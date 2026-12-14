// Search boxes: one rule for names and employee IDs (lib/search.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const { idKey, searchCondition } = require('../src/lib/search');

test('employee ID key ignores case, spaces, dashes and dots', () => {
  assert.equal(idKey(' ga 9560 '), 'GA9560');
  assert.equal(idKey('GA-9560'), 'GA9560');
  assert.equal(idKey('g.a.9560'), 'GA9560');
  assert.equal(idKey(''), '');
  assert.equal(idKey(null), '');
});

test('empty search adds nothing', () => {
  const params = [];
  assert.equal(searchCondition('   ', { idCol: 'e.employee_id', textCols: ['e.full_name'] }, params), null);
  assert.deepEqual(params, []);
});

test('name and ID search: text as typed (lower case), ID as a key, exact ID first', () => {
  const params = ['unit'];
  const s = searchCondition('Ga 9560', { idCol: 'e.employee_id', textCols: ['e.full_name', 'c.claim_no'] }, params);
  assert.deepEqual(params, ['unit', '%ga 9560%', '%GA9560%']);
  assert.match(s.where, /LOWER\(e\.full_name\) LIKE \$2 OR LOWER\(c\.claim_no\) LIKE \$2/);
  assert.match(s.where, /regexp_replace\(upper\(COALESCE\(e\.employee_id, ''\)\), '\[\^A-Z0-9\]', '', 'g'\) LIKE \$3/);
  // the exact-first term holds no parameter, so a count query can share `params`
  assert.equal(s.exactFirst, `(regexp_replace(upper(COALESCE(e.employee_id, '')), '[^A-Z0-9]', '', 'g') = 'GA9560') DESC`);
});

test('% and _ typed by the user are literal; text with no letters or digits searches text only', () => {
  const params = [];
  const s = searchCondition('50%_', { idCol: 'e.employee_id', textCols: ['e.full_name'] }, params);
  assert.equal(params[0], '%50\\%\\_%');
  assert.equal(params[1], '%50%');
  const p2 = [];
  const s2 = searchCondition('---', { idCol: 'e.employee_id', textCols: ['e.full_name'] }, p2);
  assert.equal(s2.exactFirst, null);
  assert.deepEqual(p2, ['%---%']);
  assert.ok(s.where.includes('OR'));
});

test('quotes cannot reach the SQL text through the exact-first term', () => {
  const s = searchCondition("GA9560' OR '1'='1", { idCol: 'e.employee_id', textCols: [] }, []);
  assert.equal(s.exactFirst.includes("'GA9560OR11'"), true);
});
