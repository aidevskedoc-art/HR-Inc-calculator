/** Tests for the "who is this policy for?" help shown on unlinked documents (no database needed). Names are made up. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { searchWords, personOf, rankCandidates, whyNotLinked } = require('../src/modules/documents/link-hints');

const POLICY = {
  policyholderName: 'MR RAVI KUMAR TESTER',
  members: [
    { name: 'Ravi Kumar Tester', relation: 'SELF', dob: '1980-04-12' },
    { name: 'Sita Tester', relation: 'SPOUSE', dob: '1984-01-02' },
  ],
};

test('link help: the person is the Self member, else the policyholder', () => {
  assert.deepEqual(personOf(POLICY), { name: 'Ravi Kumar Tester', dob: '1980-04-12', names: ['Ravi Kumar Tester', 'MR RAVI KUMAR TESTER'] });
  assert.deepEqual(personOf({ policyholderName: 'A. Example', members: [] }), { name: 'A. Example', dob: null, names: ['A. Example'] });
  assert.deepEqual(personOf(null), { name: null, dob: null, names: [] });
});

test('link help: search words skip titles, initials and short words', () => {
  assert.deepEqual(searchWords('MR RAVI KUMAR TESTER', 'Ravi Kumar Tester'), ['RAVI', 'KUMAR', 'TESTER']);
  assert.deepEqual(searchWords('Dr. N. Om Example'), ['EXAMPLE']);
  assert.deepEqual(searchWords(null), []);
});

test('link help: same name and date of birth comes first; unrelated people are left out', () => {
  const employees = [
    { id: 1, employee_id: 'ZZ0001', full_name: 'Kumar Prasad Other', dob: '1990-01-01' },
    { id: 2, employee_id: 'ZZ0002', full_name: 'Ravi Kumar Tester', dob: '1980-04-12' },
    { id: 3, employee_id: 'ZZ0003', full_name: 'Ravi Kumar Testar', dob: '1979-05-05' },
    { id: 4, employee_id: 'ZZ0004', full_name: 'Someone Else', dob: '1980-04-12' },
  ];
  const r = rankCandidates(employees, personOf(POLICY));
  assert.deepEqual(r.map((c) => c.employee.employee_id), ['ZZ0002', 'ZZ0003']);
  assert.deepEqual(r[0].reasons, ['Same name', 'Same date of birth']);
  assert.deepEqual(r[1].reasons, ['Similar name']);
});

test('link help: same date of birth with one shared name word is still suggested', () => {
  const r = rankCandidates([{ id: 9, employee_id: 'ZZ0009', full_name: 'Tester Mohan Lal Varma', dob: '1980-04-12' }],
    { names: ['Ravi Kumar Tester'], dob: '1980-04-12' });
  assert.equal(r.length, 1);
  assert.deepEqual(r[0].reasons, ['Similar name', 'Same date of birth']);
});

test('link help: one shared common word (a surname) is not a suggestion without the same date of birth', () => {
  const people = [
    { id: 5, employee_id: 'ZZ0005', full_name: 'Suresh Kumar', dob: '1975-03-03' },
    { id: 6, employee_id: 'ZZ0006', full_name: 'Mohan Kumar', dob: '1980-04-12' },
  ];
  const r = rankCandidates(people, { names: ['Ravi Kumar'], dob: '1980-04-12' });
  assert.deepEqual(r.map((c) => c.employee.employee_id), ['ZZ0006'], 'only the one with the same date of birth');
});

test('link help: at most 5 suggestions', () => {
  const many = Array.from({ length: 9 }, (_, i) => ({ id: i, employee_id: `ZZ${i}`, full_name: 'Ravi Kumar Tester', dob: null }));
  assert.equal(rankCandidates(many, personOf(POLICY)).length, 5);
});

test('link help: why it did not link, in plain words', () => {
  assert.deepEqual(whyNotLinked({ fileId: null, fileIdInMaster: false, personName: 'X Y', dob: '1980-04-12', exactMatches: 0 }), [
    'The file name does not start with an employee ID (like AD7234_Nov26.pdf).',
    'No employee in the master has this name and date of birth.',
  ]);
  assert.deepEqual(whyNotLinked({ fileId: 'ZZ0007', fileIdInMaster: false, personName: 'X Y', dob: null, exactMatches: 0 }), [
    'The file name starts with ZZ0007, but ZZ0007 is not in the employee master.',
    'The date of birth of the "Self" person was not read, so name + date of birth could not be checked.',
  ]);
  assert.match(whyNotLinked({ fileId: 'ZZ0007', fileIdInMaster: true, personName: null, dob: null, exactMatches: 0 })[0], /in the employee master now. Press "Read again"/);
  assert.match(whyNotLinked({ fileId: null, fileIdInMaster: false, personName: null, dob: null, exactMatches: 0 })[1], /No policyholder or "Self" name/);
  assert.match(whyNotLinked({ fileId: null, fileIdInMaster: false, personName: 'X Y', dob: '1980-04-12', exactMatches: 2 })[1], /2 employees have this name and date of birth/);
});
