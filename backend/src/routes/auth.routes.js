const express = require('express');
const bcrypt = require('bcryptjs');
const { z } = require('zod');
const db = require('../db');
const { signToken } = require('../middleware/auth');
const { logAction } = require('../audit-log');
const { userRowToApi } = require('../mappers/user');
const { passwordProblems, BCRYPT_COST } = require('../lib/password-policy');

const router = express.Router();

const MAX_FAILED_ATTEMPTS = 5;
const LOCK_MINUTES = 30;

// Compared against when the username does not exist, so a wrong username and a
// wrong password take the same time and the response can't reveal which accounts exist.
const DUMMY_HASH = bcrypt.hashSync('timing-equaliser-not-a-password', BCRYPT_COST);

const USER_COLUMNS = `
  u.id, u.employee_id, u.username, u.password_hash, u.full_name, u.role, u.email,
  u.is_active, u.must_change_password, u.failed_login_attempts, u.locked_until,
  u.last_login_at, u.token_version,
  COALESCE((SELECT json_agg(json_build_object('id', un.id, 'code', un.code, 'name', un.name) ORDER BY un.name)
              FROM user_units uu JOIN units un ON un.id = uu.unit_id
             WHERE uu.user_id = u.id AND un.active), '[]') AS units
`;

const loginBody = z.object({
  username: z.string().trim().min(1, 'Username is required').max(50),
  password: z.string().min(1, 'Password is required').max(128),
});

// POST /api/auth/login (public; rate-limited in server.js)
router.post('/login', async (req, res, next) => {
  try {
    const body = loginBody.safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: body.error.issues[0].message });
    const { username, password } = body.data;

    const { rows } = await db.query(`SELECT ${USER_COLUMNS} FROM users u WHERE LOWER(u.username) = LOWER($1)`, [username]);
    const user = rows[0];
    const generic = { error: 'Invalid username or password' };

    if (!user) {
      await bcrypt.compare(password, DUMMY_HASH);
      await logAction({ action: 'LOGIN_FAILED', details: { reason: 'unknown_user' }, req });
      return res.status(401).json(generic);
    }
    if (!user.is_active) {
      await bcrypt.compare(password, DUMMY_HASH);
      await logAction({ targetUserId: user.id, action: 'LOGIN_FAILED', details: { reason: 'inactive' }, req });
      return res.status(401).json(generic);
    }
    const ok = await bcrypt.compare(password, user.password_hash);
    if (user.locked_until && new Date(user.locked_until) > new Date()) {
      await logAction({ targetUserId: user.id, action: 'LOGIN_FAILED', details: { reason: 'account_locked' }, req });
      // Only the account's owner (right password) learns that it is locked; anyone guessing gets the usual
      // answer, so the lock does not reveal which user names exist.
      if (!ok) return res.status(401).json(generic);
      return res.status(423).json({ error: `Account locked after ${MAX_FAILED_ATTEMPTS} failed attempts. Try again later or contact your administrator.` });
    }
    if (!ok) {
      const { rows: updated } = await db.query(
        `UPDATE users
            SET failed_login_attempts = failed_login_attempts + 1,
                locked_until = CASE WHEN failed_login_attempts + 1 >= $2
                                    THEN now() + make_interval(mins => $3) ELSE locked_until END,
                updated_at = now()
          WHERE id = $1
      RETURNING locked_until`,
        [user.id, MAX_FAILED_ATTEMPTS, LOCK_MINUTES],
      );
      await logAction({ targetUserId: user.id, action: 'LOGIN_FAILED', details: { reason: 'bad_password' }, req });
      if (updated[0]?.locked_until) {
        await logAction({ targetUserId: user.id, action: 'ACCOUNT_LOCKED', details: { reason: 'too_many_failed_attempts' }, req });
      }
      return res.status(401).json(generic);
    }

    await db.query(
      `UPDATE users SET last_login_at = now(), failed_login_attempts = 0, locked_until = NULL WHERE id = $1`,
      [user.id],
    );
    await logAction({ actorUserId: user.id, targetUserId: user.id, action: 'LOGIN_SUCCESS', req });

    res.json({ token: signToken(user), user: userRowToApi(user) });
  } catch (err) {
    next(err);
  }
});

// GET /api/auth/me — fresh from the database, so role and unit changes show at once.
router.get('/me', async (req, res, next) => {
  try {
    const { rows } = await db.query(`SELECT ${USER_COLUMNS} FROM users u WHERE u.id = $1`, [req.user.id]);
    if (!rows[0]) return res.status(401).json({ error: 'User no longer exists' });
    res.json(userRowToApi(rows[0]));
  } catch (err) {
    next(err);
  }
});

const changePasswordBody = z.object({
  currentPassword: z.string().min(1, 'Current password is required').max(128),
  newPassword: z.string().min(1, 'New password is required').max(128),
});

// PUT /api/auth/change-password — also clears must_change_password and signs out other sessions.
router.put('/change-password', async (req, res, next) => {
  try {
    const body = changePasswordBody.safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: body.error.issues[0].message });
    const { currentPassword, newPassword } = body.data;

    const { rows } = await db.query(
      `SELECT id, username, employee_id, password_hash, token_version FROM users WHERE id = $1`,
      [req.user.id],
    );
    const user = rows[0];
    if (!user) return res.status(404).json({ error: 'User not found' });

    if (!(await bcrypt.compare(currentPassword, user.password_hash))) {
      await logAction({ actorUserId: user.id, targetUserId: user.id, action: 'PASSWORD_CHANGE_FAILED', req });
      return res.status(400).json({ error: 'Current password is incorrect' });
    }
    if (currentPassword === newPassword) {
      return res.status(400).json({ error: 'New password must be different from the current one' });
    }
    const problems = passwordProblems(newPassword, { username: user.username, employeeId: user.employee_id });
    if (problems.length) return res.status(400).json({ error: `Password must have ${problems.join(', ')}` });

    const hash = await bcrypt.hash(newPassword, BCRYPT_COST);
    const { rows: updated } = await db.query(
      `UPDATE users
          SET password_hash = $1, must_change_password = false, password_changed_at = now(),
              token_version = token_version + 1, updated_at = now()
        WHERE id = $2
    RETURNING id, role, token_version`,
      [hash, user.id],
    );
    await logAction({ actorUserId: user.id, targetUserId: user.id, action: 'PASSWORD_CHANGED', req });

    // Old tokens are now invalid; hand back a fresh one so this session continues.
    res.json({ ok: true, token: signToken(updated[0]) });
  } catch (err) {
    next(err);
  }
});

// POST /api/auth/logout — invalidates every token this user holds.
router.post('/logout', async (req, res, next) => {
  try {
    await db.query(`UPDATE users SET token_version = token_version + 1 WHERE id = $1`, [req.user.id]);
    await logAction({ actorUserId: req.user.id, targetUserId: req.user.id, action: 'LOGOUT', req });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
