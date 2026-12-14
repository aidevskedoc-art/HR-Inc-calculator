/**
 * Creates the first ADMIN account on a fresh database.
 *
 *   npm run create-admin -- <employeeId> <username> "<Full Name>"
 *
 * The password is asked for on the terminal (hidden) so it never lands in
 * shell history. The account is granted every unit.
 */
const readline = require('readline');
const bcrypt = require('bcryptjs');
const db = require('../src/db');
const { passwordProblems, BCRYPT_COST } = require('../src/lib/password-policy');

function askHidden(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (s) => rl.output.write(s.includes(question) ? s : '*');
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write('\n');
      resolve(answer);
    });
  });
}

async function main() {
  const [employeeId, username, fullName] = process.argv.slice(2);
  if (!employeeId || !username || !fullName) {
    console.error('Usage: npm run create-admin -- <employeeId> <username> "<Full Name>"');
    process.exit(1);
  }

  const password = await askHidden('Password: ');
  const again = await askHidden('Repeat password: ');
  if (password !== again) throw new Error('Passwords do not match');
  const problems = passwordProblems(password, { username, employeeId });
  if (problems.length) throw new Error(`Password must have ${problems.join(', ')}`);

  await db.ensureSchema();
  const hash = await bcrypt.hash(password, BCRYPT_COST);

  await db.withTransaction(async (client) => {
    const { rows } = await client.query(
      `INSERT INTO users (employee_id, username, password_hash, full_name, role, must_change_password, password_changed_at)
       VALUES ($1, $2, $3, $4, 'ADMIN', false, now())
       RETURNING id`,
      [employeeId, username, hash, fullName],
    );
    await client.query(
      `INSERT INTO user_units (user_id, unit_id) SELECT $1, id FROM units WHERE active ON CONFLICT DO NOTHING`,
      [rows[0].id],
    );
    await client.query(
      `INSERT INTO audit_logs (actor_user_id, target_user_id, action, details) VALUES ($1, $1, 'USER_CREATED', $2::jsonb)`,
      [rows[0].id, JSON.stringify({ via: 'create-admin script', role: 'ADMIN' })],
    );
  });

  console.log(`Admin "${username}" created.`);
  await db.pool.end();
}

main().catch(async (err) => {
  console.error(err.code === '23505' ? 'That username or employee ID already exists.' : err.message);
  await db.pool.end().catch(() => {});
  process.exit(1);
});
