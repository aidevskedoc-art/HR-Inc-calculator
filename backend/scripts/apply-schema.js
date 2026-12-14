// Applies sql/schema.sql without starting the server:  npm run db:schema
const db = require('../src/db');

db.ensureSchema()
  .then(() => {
    console.log('Schema applied.');
    return db.pool.end();
  })
  .catch((err) => {
    console.error('Schema failed:', err.message);
    process.exit(1);
  });
