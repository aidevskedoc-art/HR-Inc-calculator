/** Download names ("AD7234_Nov26.pdf") and the zip writer (no database needed, made-up IDs only). */
const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('zlib');
const { PassThrough } = require('stream');
const { downloadNames, monthTag, monthFromFileName } = require('../src/modules/documents/download-name');
const { createZipWriter, crc32 } = require('../src/lib/zip');

const doc = (over) => ({ id: 1, employeeCode: null, originalName: 'scan.pdf', mimeType: 'application/pdf', claimDate: null, uploadedOn: '2026-12-09', ...over });

test('download name: month tags', () => {
  assert.equal(monthTag('2026-11-30'), 'Nov26');
  assert.equal(monthTag('2027-01'), 'Jan27');
  assert.equal(monthTag(null), null);
  assert.equal(monthTag('2026-13-01'), null);
  assert.equal(monthFromFileName('ZZ9001_Nov26.pdf'), 'Nov26');
  assert.equal(monthFromFileName('zz9001-november-2026.JPG'), 'Nov26');
  assert.equal(monthFromFileName("ZZ9001_Dec'26 (1).pdf"), 'Dec26');
  assert.equal(monthFromFileName('ZZ9001_policy.pdf'), null);
  assert.equal(monthFromFileName('ZZ9001_Jan.pdf'), null);
});

test('download name: employee ID and month, in the HR file convention', () => {
  const names = downloadNames([
    // linked; month from the file name wins over claim and upload dates
    doc({ id: 1, employeeCode: 'ZZ9001', originalName: 'ZZ9001_Nov26.pdf', claimDate: '2026-10-05' }),
    // linked by OCR; no month in the name -> Darwinbox claim month
    doc({ id: 2, employeeCode: 'zz9002', originalName: 'IMG_2231.jpeg', mimeType: 'image/jpeg', claimDate: '2026-10-05' }),
    // linked, no claim yet -> upload month
    doc({ id: 3, employeeCode: 'ZZ9003', originalName: 'policy copy.png', mimeType: 'image/png' }),
    // not linked yet: the ID in the file name
    doc({ id: 4, originalName: 'ZZ9004_Nov26.pdf' }),
    // not linked, no ID anywhere
    doc({ id: 5, originalName: 'scan 7.pdf' }),
  ]);
  assert.equal(names.get(1), 'ZZ9001_Nov26.pdf');
  assert.equal(names.get(2), 'ZZ9002_Oct26.jpg');
  assert.equal(names.get(3), 'ZZ9003_Dec26.png');
  assert.equal(names.get(4), 'ZZ9004_Nov26.pdf');
  assert.equal(names.get(5), 'Unlinked-5_Dec26.pdf');
});

test('download name: the linked employee wins over a wrong ID in the file name', () => {
  const names = downloadNames([doc({ id: 9, employeeCode: 'ZZ9010', originalName: 'ZZ9999_Nov26.pdf' })]);
  assert.equal(names.get(9), 'ZZ9010_Nov26.pdf');
});

test('download name: same employee and month get _2, _3 in document order', () => {
  const names = downloadNames([
    doc({ id: 12, employeeCode: 'ZZ9001', originalName: 'parents.pdf', claimDate: '2026-11-02' }),
    doc({ id: 10, employeeCode: 'ZZ9001', originalName: 'ZZ9001_Nov26.pdf' }),
    doc({ id: 11, employeeCode: 'ZZ9001', originalName: 'ZZ9001_Nov26_receipt.png', mimeType: 'image/png' }),
  ]);
  assert.equal(names.get(10), 'ZZ9001_Nov26.pdf');
  assert.equal(names.get(11), 'ZZ9001_Nov26_2.png');
  assert.equal(names.get(12), 'ZZ9001_Nov26_3.pdf');
  assert.equal(new Set(names.values()).size, 3);
});

test('download name: only safe characters reach the file name', () => {
  const names = downloadNames([doc({ id: 7, employeeCode: 'ZZ/90"01', originalName: '../x.pdf' })]);
  assert.equal(names.get(7), 'ZZ9001_Dec26.pdf');
});

/** Reads a zip back with nothing but the format: names, sizes, CRC and contents. */
function readZip(buf) {
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(eocd >= 0, 'end record present');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const files = [];
  for (let i = 0; i < count; i++) {
    assert.equal(buf.readUInt32LE(p), 0x02014b50);
    const method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const packed = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    assert.equal(buf.readUInt32LE(local), 0x04034b50);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const body = buf.subarray(start, start + packed);
    const data = method === 8 ? zlib.inflateRawSync(body) : Buffer.from(body);
    assert.equal(data.length, size);
    assert.equal(crc32(data), crc);
    files.push({ name, method, data });
    p += 46 + nameLen;
  }
  return files;
}

test('zip: stored and deflated files come back byte for byte', async () => {
  const out = new PassThrough();
  const chunks = [];
  out.on('data', (c) => chunks.push(c));
  const ended = new Promise((resolve) => out.on('end', resolve));
  const zip = createZipWriter(out);
  const text = Buffer.from('policy text '.repeat(500)); // compresses
  const random = require('crypto').randomBytes(4000); // does not compress -> stored
  await zip.add('ZZ9001_Nov26.pdf', text, new Date(2026, 10, 30, 10, 20, 30));
  await zip.add('ZZ9001_Nov26_2.jpg', random);
  await assert.rejects(zip.add('ZZ9001_Nov26.pdf', text), /Duplicate name/);
  await zip.finish();
  await ended;
  const files = readZip(Buffer.concat(chunks));
  assert.deepEqual(files.map((f) => f.name), ['ZZ9001_Nov26.pdf', 'ZZ9001_Nov26_2.jpg']);
  assert.equal(files[0].method, 8);
  assert.equal(files[1].method, 0);
  assert.ok(files[0].data.equals(text));
  assert.ok(files[1].data.equals(random));
});

test('zip: crc32 matches the known value', () => {
  assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926);
});
