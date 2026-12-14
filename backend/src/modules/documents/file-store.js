/**
 * Encrypted document storage (PROJECT-PLAN §12). Each file is encrypted with
 * AES-256-GCM under FILE_ENCRYPTION_KEY and saved under a random name outside
 * the web root. Plain bytes exist only in memory while a request is handled.
 */
const crypto = require('crypto');
const fs = require('fs/promises');
const path = require('path');
const config = require('../../config');

function key() {
  if (!config.files.encryptionKey) {
    const err = new Error('FILE_ENCRYPTION_KEY is not set in backend/.env, so documents cannot be stored');
    err.status = 503;
    throw err;
  }
  return config.files.encryptionKey;
}

function filePath(storageKey) {
  if (!/^[a-f0-9]{48}$/.test(storageKey)) throw new Error('Bad storage key');
  return path.join(config.files.storageDir, storageKey.slice(0, 2), storageKey);
}

async function saveEncrypted(buffer) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const encrypted = Buffer.concat([cipher.update(buffer), cipher.final()]);
  const tag = cipher.getAuthTag();
  const storageKey = crypto.randomBytes(24).toString('hex');
  const target = filePath(storageKey);
  await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
  await fs.writeFile(target, encrypted, { mode: 0o600, flag: 'wx' });
  return { storageKey, iv: iv.toString('hex'), tag: tag.toString('hex') };
}

/** Decrypts and verifies; a tampered file fails the GCM tag check and throws. */
async function readDecrypted({ storageKey, iv, tag }) {
  const encrypted = await fs.readFile(filePath(storageKey));
  const decipher = crypto.createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'hex'));
  decipher.setAuthTag(Buffer.from(tag, 'hex'));
  return Buffer.concat([decipher.update(encrypted), decipher.final()]);
}

/** Erases a stored file for good. A file that is already gone counts as erased. */
async function removeStored(storageKey) {
  try {
    await fs.unlink(filePath(storageKey));
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
}

module.exports = { saveEncrypted, readDecrypted, removeStored };
