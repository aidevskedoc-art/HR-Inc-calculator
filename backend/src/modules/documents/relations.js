/** Members' relation text from any insurer → one word the engine understands. */
function normaliseRelation(rel) {
  const r = String(rel || '').toUpperCase().replace(/[^A-Z ]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!r) return null;
  // Grandparents are not parents: "Grand Father" must not reach the with-parents slab.
  if (/GRAND/.test(r)) return /FATHER|MOTHER|PARENT/.test(r) ? 'GRANDPARENT' : r.slice(0, 32);
  if (/IN LAW/.test(r)) return r.includes('FATHER') ? 'FATHER-IN-LAW' : r.includes('MOTHER') ? 'MOTHER-IN-LAW' : r.slice(0, 32);
  // "Spouse's father", "Wife's mother", "Husband father": the spouse's parents are in-laws, not the spouse.
  if (/SPOUSE|WIFE|HUSBAND/.test(r) && /FATHER/.test(r)) return 'FATHER-IN-LAW';
  if (/SPOUSE|WIFE|HUSBAND/.test(r) && /MOTHER/.test(r)) return 'MOTHER-IN-LAW';
  if (/^(SELF|PROPOSER|PRIMARY|INSURED|EMPLOYEE)/.test(r)) return 'SELF';
  if (/SPOUSE|WIFE|HUSBAND/.test(r)) return 'SPOUSE';
  if (/FATHER/.test(r)) return 'FATHER';
  if (/MOTHER/.test(r)) return 'MOTHER';
  if (/\b(SON|DAUGHTER|CHILD|KID)/.test(r)) return 'CHILD';
  return r.slice(0, 32);
}

module.exports = { normaliseRelation };
