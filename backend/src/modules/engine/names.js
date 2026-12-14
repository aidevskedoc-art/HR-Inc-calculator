/**
 * Person-name matching for "employee's name must be in the policy" (rule R3)
 * and for linking documents to employees. Policy schedules print names in
 * many shapes: "MS DEVI MAALE", "Maale Devi", "Dr.N Geeta", "N. MADHU".
 */
const TITLES = new Set(['MR', 'MRS', 'MS', 'MISS', 'DR', 'SMT', 'SRI', 'SHRI', 'KUM', 'KUMARI', 'MASTER', 'BABY', 'PROF']);

function tokens(name) {
  return String(name || '')
    .toUpperCase()
    .replace(/\(.*?\)/g, ' ') // "(POC4078827)" member IDs
    .replace(/[^A-Z\s.]/g, ' ')
    .replace(/\./g, ' ')
    .split(/\s+/)
    .filter((t) => t && !TITLES.has(t));
}

/** Common spelling drift in Indian names: doubled letters, TH/T, EE/I, OO/U, trailing A/H. */
function canon(token) {
  return token
    .replace(/(.)\1+/g, '$1')
    .replace(/TH/g, 'T')
    .replace(/EE/g, 'I')
    .replace(/OO/g, 'U')
    .replace(/[AH]$/, '');
}

/**
 * One letter added, dropped or changed, in words of 5+ letters ("RAMESH" / "RAMESHU", "MAHESH" / "MAHESX").
 * Only ever a POSSIBLE match: HR confirms it. ("PRAVEEN" / "PRAVIN" is already handled by canon().)
 */
function nearSpelling(a, b) {
  if (a === b) return false;
  const [s, l] = a.length <= b.length ? [a, b] : [b, a];
  if (s.length < 5 || l.length - s.length > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < s.length && j < l.length) {
    if (s[i] === l[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (s.length === l.length) i++; // changed letter
    j++; // extra letter in the longer word
  }
  return edits + (l.length - j) + (s.length - i) <= 1;
}

/**
 * Scores how well two names refer to the same person.
 *   1.0   every full word of the shorter name appears in the longer one, and initials agree
 *   0.5+  partial overlap, or a word spelled one letter apart ("possible match": HR should confirm)
 *   0     no shared or nearly shared full word
 */
function nameMatchScore(a, b) {
  const ta = tokens(a);
  const tb = tokens(b);
  const wordsA = ta.filter((t) => t.length > 1);
  const wordsB = tb.filter((t) => t.length > 1);
  const fullA = wordsA.map(canon);
  const fullB = wordsB.map(canon);
  if (!fullA.length || !fullB.length) return 0;

  const swap = fullA.length > fullB.length;
  const [short, long] = swap ? [fullB, fullA] : [fullA, fullB];
  const [shortRaw, longRaw] = swap ? [wordsB, wordsA] : [wordsA, wordsB];
  const longSet = new Set(long);
  const shared = short.filter((t) => longSet.has(t)).length;
  // near spelling is checked on the cleaned words and on the words as written (canon() drops a final H or A)
  const near = short.filter((t, k) => !longSet.has(t)
    && long.some((u, m) => nearSpelling(t, u) || nearSpelling(shortRaw[k], longRaw[m]))).length;
  if (shared === 0 && near === 0) return 0;

  let score = (shared + near) / short.length;
  if (near) score = Math.min(score, 0.75); // never a sure match on a spelling guess
  // Initials on one side ("N" in "Dr.N Geeta") should match the first letter of a word on the other.
  const initialsA = ta.filter((t) => t.length === 1);
  const initialsB = tb.filter((t) => t.length === 1);
  const lettersA = new Set(ta.map((t) => t[0]));
  const lettersB = new Set(tb.map((t) => t[0]));
  const badInitial = initialsA.some((i) => !lettersB.has(i)) || initialsB.some((i) => !lettersA.has(i));
  if (badInitial) score = Math.min(score, 0.75);
  return score;
}

function sameName(a, b) {
  return nameMatchScore(a, b) >= 1;
}

module.exports = { tokens, nameMatchScore, sameName };
