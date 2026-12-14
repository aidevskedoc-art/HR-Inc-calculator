/**
 * Fills empty JWT_SECRET and FILE_ENCRYPTION_KEY in backend/.env with fresh
 * random values. Values that are already set are never replaced (replacing
 * FILE_ENCRYPTION_KEY would make stored documents unreadable).
 * Secrets are written to the file only, never printed.
 *
 *   node scripts/fill-secrets.js
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const envPath = path.join(__dirname, '..', '.env');
if (!fs.existsSync(envPath)) {
  console.error('backend/.env not found. Copy .env.example to .env first.');
  process.exit(1);
}

const generators = {
  JWT_SECRET: () => crypto.randomBytes(48).toString('base64'),
  FILE_ENCRYPTION_KEY: () => crypto.randomBytes(32).toString('base64'),
};

let text = fs.readFileSync(envPath, 'utf8');
for (const [name, make] of Object.entries(generators)) {
  const line = new RegExp(`^${name}=(.*)$`, 'm');
  const match = text.match(line);
  if (!match) {
    text += `${text.endsWith('\n') ? '' : '\n'}${name}=${make()}\n`;
    console.log(`${name}: added`);
  } else if (match[1].trim() === '') {
    text = text.replace(line, `${name}=${make()}`);
    console.log(`${name}: filled`);
  } else {
    console.log(`${name}: already set, kept`);
  }
}
fs.writeFileSync(envPath, text, 'utf8');
