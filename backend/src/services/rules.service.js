const db = require('../db');
const { MEDICLAIM_POLICY_V1 } = require('../modules/engine/default-rules');

function rowToRuleSet(r) {
  return {
    id: r.id,
    code: r.code,
    name: r.name,
    effectiveFrom: r.effective_from,
    effectiveTo: r.effective_to,
    status: r.status,
    notes: r.notes,
    settings: r.settings,
    slabs: r.slabs,
    createdAt: r.created_at,
  };
}

/** Inserts Mediclaim Policy v1.0 on a fresh database. */
async function seedDefaultRuleSet() {
  const p = MEDICLAIM_POLICY_V1;
  await db.query(
    `INSERT INTO rule_sets (code, name, effective_from, effective_to, settings, slabs, status, notes)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, 'ACTIVE', 'Seeded from the HR policy document v1.0 (01-Apr-2026)')
     ON CONFLICT (code) DO NOTHING`,
    [p.code, p.name, p.effectiveFrom, p.effectiveTo, JSON.stringify(p.settings), JSON.stringify(p.slabs)],
  );
}

/**
 * The rule set in force on a date (normally the policy start date). Policies
 * that started before the first rule set use the earliest one.
 */
async function ruleSetFor(dateIso, client = db) {
  const { rows } = await client.query(
    `SELECT * FROM rule_sets
      WHERE status = 'ACTIVE' AND effective_from <= $1 AND (effective_to IS NULL OR effective_to >= $1)
      ORDER BY effective_from DESC LIMIT 1`,
    [dateIso],
  );
  if (rows[0]) return rowToRuleSet(rows[0]);
  const { rows: earliest } = await client.query(
    `SELECT * FROM rule_sets WHERE status = 'ACTIVE' ORDER BY effective_from ASC LIMIT 1`,
  );
  if (!earliest[0]) throw new Error('No active rule set. Seed or create one first.');
  return rowToRuleSet(earliest[0]);
}

module.exports = { seedDefaultRuleSet, ruleSetFor, rowToRuleSet };
