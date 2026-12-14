/**
 * Fallback reader for insurers without a dedicated reader (and for OCR text).
 * Looks for the labels almost every Indian health-policy schedule prints.
 * Values found this way are marked "medium" confidence: HR must verify them.
 */
const dates = require('../engine/dates');

const DATE = String.raw`(\d{1,2}[-/.](?:\d{1,2}|[A-Za-z]{3,9})[-/.]\d{2,4})`;
const AMOUNT = String.raw`(?:Rs\.?|INR|₹)?\s*([0-9][0-9,]*(?:\.\d{1,2})?)`;

function first(text, patterns) {
  for (const re of patterns) {
    const m = re.exec(text);
    if (m) return m[1].trim();
  }
  return null;
}

function amount(s) {
  if (!s) return null;
  const n = Number(s.replace(/,/g, ''));
  return Number.isFinite(n) && n > 0 ? n : null;
}

const INSURERS = [
  ['NEW INDIA ASSURANCE', 'The New India Assurance Co. Ltd.'],
  ['UNITED INDIA INSURANCE', 'United India Insurance Co. Ltd.'],
  ['ORIENTAL INSURANCE', 'The Oriental Insurance Co. Ltd.'],
  ['NATIONAL INSURANCE', 'National Insurance Co. Ltd.'],
  ['SBI GENERAL', 'SBI General Insurance Co. Ltd.'],
  ['INDUSIND GENERAL', 'IndusInd General Insurance Co. Ltd.'],
  ['TATA AIA', 'Tata AIA Life Insurance Co. Ltd.'],
  ['TATA AIG', 'Tata AIG General Insurance Co. Ltd.'],
  ['HDFC ERGO', 'HDFC ERGO General Insurance Co. Ltd.'],
  ['ICICI LOMBARD', 'ICICI Lombard General Insurance Co. Ltd.'],
  ['STAR HEALTH', 'Star Health and Allied Insurance Co. Ltd.'],
  ['CARE HEALTH', 'Care Health Insurance Ltd.'],
  ['NIVA BUPA', 'Niva Bupa Health Insurance Co. Ltd.'],
  ['ADITYA BIRLA', 'Aditya Birla Health Insurance Co. Ltd.'],
  ['BAJAJ ALLIANZ', 'Bajaj Allianz General Insurance Co. Ltd.'],
  ['MANIPALCIGNA', 'ManipalCigna Health Insurance Co. Ltd.'],
  ['GALAXY HEALTH', 'Galaxy Health Insurance Co. Ltd.'],
  ['ACKO', 'Acko General Insurance Ltd.'],
  ['GO DIGIT', 'Go Digit General Insurance Ltd.'],
  ['RELIANCE GENERAL', 'Reliance General Insurance Co. Ltd.'],
  ['ROYAL SUNDARAM', 'Royal Sundaram General Insurance Co. Ltd.'],
  ['MAGMA', 'Magma General Insurance Ltd.'],
  ['ZUNO', 'Zuno General Insurance Ltd.'],
];

const RELATIONS = 'SELF|SPOUSE|WIFE|HUSBAND|SON|DAUGHTER|FATHER|MOTHER|FATHER[- ]IN[- ]LAW|MOTHER[- ]IN[- ]LAW|CHILD';

/** Rows like "1 Kasani Monika Sasi Priya(POC4078827) 15/04/2001 25 Female SELF". */
function readMembers(text) {
  const flat = text.replace(/\s+/g, ' ');
  const re = new RegExp(String.raw`\b\d{1,2}\s+([A-Z][A-Za-z. ]{2,60}?)(?:\([A-Z0-9]+\))?\s+(\d{1,2}[/-]\d{1,2}[/-]\d{2,4})\s+(\d{1,3})\s+(Male|Female|M|F)\s+(${RELATIONS})\b`, 'gi');
  const members = [];
  let m;
  while ((m = re.exec(flat)) && members.length < 10) {
    members.push({
      name: m[1].trim(),
      dateOfBirth: dates.toIso(m[2]),
      age: Number(m[3]),
      gender: /^f/i.test(m[4]) ? 'Female' : 'Male',
      relationWithPolicyHolder: m[5].toUpperCase().replace(/\s+/g, '-'),
    });
  }
  return members;
}

function readGeneric({ fullText }) {
  const t = fullText.replace(/\r/g, '');
  const flat = t.replace(/\s+/g, ' ');
  const upper = flat.toUpperCase();

  const insurer = INSURERS.find(([needle]) => upper.includes(needle));
  const policyNumber = first(flat, [
    /Policy\s*(?:No\.?|Number)\s*[:.]?\s*([A-Z0-9/-]{6,30})/i,
    /Certificate\s*(?:No\.?|Number)\s*[:.]?\s*([A-Z0-9/-]{6,30})/i,
  ]);
  const start = first(flat, [
    new RegExp(String.raw`(?:Period|Policy Period|Period of Insurance)[^0-9]{0,40}?From\s*[:.]?\s*(?:\d{2}:\d{2}\s*(?:Hrs)?\s*(?:on|of)?\s*)?${DATE}`, 'i'),
    new RegExp(String.raw`From\s*[:.]?\s*(?:00:00\s*hrs\s*(?:on|of)?\s*)?${DATE}`, 'i'),
    new RegExp(String.raw`Start\s*Date\s*[:.]?\s*${DATE}`, 'i'),
  ]);
  const end = first(flat, [
    new RegExp(String.raw`\bTo\s*[:.]?\s*(?:Midnight\s*(?:on|of)?\s*)?${DATE}`, 'i'),
    new RegExp(String.raw`(?:End|Expiry)\s*Date\s*[:.]?\s*${DATE}`, 'i'),
  ]);
  const holder = first(t, [
    /Policy\s*holder(?:'s)?\s*Name\s*[:.]?\s*([A-Z][A-Za-z. ]{2,60})/i,
    /Name\s*of\s*(?:the\s*)?(?:Policy\s*holder|Proposer|Insured)\s*[:.]?\s*([A-Z][A-Za-z. ]{2,60})/i,
    /Policyholder\s*\n\s*([A-Z][A-Za-z. ]{2,60})/,
  ]);
  const total = amount(first(flat, [
    new RegExp(String.raw`Net\s*Premium\s*\(?With\s*GST\)?\s*[:.]?\s*${AMOUNT}`, 'i'),
    new RegExp(String.raw`Total\s*Premium(?:\s*\(.*?\))?\s*[:.]?\s*${AMOUNT}`, 'i'),
    new RegExp(String.raw`Total\s*Amount\s*Paid\s*[:.]?\s*${AMOUNT}`, 'i'),
    new RegExp(String.raw`(?:^|\s)Total\s*:?\s*${AMOUNT}`, 'i'),
  ]));
  const gst = amount(first(flat, [new RegExp(String.raw`Total\s*GST\s*[:.]?\s*${AMOUNT}`, 'i')]));
  const sumInsured = amount(first(flat, [
    new RegExp(String.raw`Sum\s*Insured\s*(?:\(.*?\))?\s*[:.]?\s*${AMOUNT}`, 'i'),
  ]));
  const address = first(t, [/address\s*[:.]?\s*([^\n]{5,150})/i]);
  const customerId = first(flat, [/Customer\s*ID\s*[:.]?\s*([A-Z0-9]{5,20})/i]);

  return {
    format: 'GENERIC',
    insuranceCompany: insurer ? insurer[1] : null,
    policyNumber,
    policyStartDate: dates.toIso(start),
    policyEndDate: dates.toIso(end),
    policyholderName: holder ? holder.replace(/\s+(Customer|Policy|Mobile|Address).*$/i, '').trim() : null,
    policyholderAddress: address,
    customerId,
    sumInsured,
    gst,
    totalPremium: total,
    members: readMembers(t),
  };
}

module.exports = { readGeneric, readMembers };
