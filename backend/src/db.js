const fs = require('fs');
const path = require('path');
const { Pool, types } = require('pg');
const config = require('./config');

// DATE columns come back as plain 'YYYY-MM-DD' strings. Building a JS Date at
// local midnight shifts the day backwards in IST when converted to ISO, which
// would move policy dates (and therefore proration months) by one day.
// OID 1082 = DATE.
types.setTypeParser(1082, (value) => value);

// NUMERIC stays a string so money is never squeezed through a float.
// Convert with decimal.js where arithmetic is needed. OID 1700 = NUMERIC.
types.setTypeParser(1700, (value) => value);

const pool = new Pool(config.db);

function query(text, params) {
  return pool.query(text, params);
}

async function withTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Applies sql/schema.sql. Every statement is safe to repeat. The database and
 * the application login are created once by a DBA (sql/00-create-database.sql):
 * the app itself never needs CREATE DATABASE or superuser rights.
 */
async function ensureSchema() {
  const schemaSql = fs.readFileSync(path.join(__dirname, '..', 'sql', 'schema.sql'), 'utf8');
  await pool.query(schemaSql);
}

module.exports = { pool, query, withTransaction, ensureSchema };
