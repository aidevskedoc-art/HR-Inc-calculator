const test = require('node:test');
const assert = require('node:assert/strict');
const { passwordProblems } = require('../src/lib/password-policy');

test('accepts a strong password', () => {
  assert.deepEqual(passwordProblems('Teal#Claims2026'), []);
});

test('lists every missing rule', () => {
  const problems = passwordProblems('short');
  for (const p of ['at least 10 characters', 'an uppercase letter', 'a number', 'a symbol']) {
    assert.ok(problems.includes(p), p);
  }
});

test('rejects passwords containing the username or employee ID', () => {
  assert.ok(passwordProblems('Ravi@Strong2026', { username: 'ravi' }).includes('not contain your username'));
  assert.ok(passwordProblems('HR9014@Strong', { employeeId: 'hr9014' }).includes('not contain your employee ID'));
});
