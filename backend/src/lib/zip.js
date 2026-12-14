/**
 * Minimal streaming ZIP writer (no extra package). Files are added one at a time, so only one
 * file is in memory; each is deflated when that makes it smaller, otherwise stored as is
 * (PDFs and photos are usually compressed already). UTF-8 names, no ZIP64: callers keep the
 * total under 4 GB and fewer than 65,535 entries.
 */
const zlib = require('zlib');
const { once } = require('events');
const { promisify } = require('util');

const deflateRaw = promisify(zlib.deflateRaw);
const MAX_ZIP32 = 0xffffffff;

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buffer) {
  if (typeof zlib.crc32 === 'function') return zlib.crc32(buffer) >>> 0; // Node >= 22.2
  let c = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) c = CRC_TABLE[(c ^ buffer[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function dosDateTime(d) {
  const year = Math.max(1980, d.getFullYear());
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

/**
 * @param {import('stream').Writable} out  e.g. an Express response
 * @returns {{ add(name: string, data: Buffer, modified?: Date): Promise<void>, finish(): Promise<void>, readonly count: number }}
 */
function createZipWriter(out) {
  const entries = [];
  const names = new Set();
  let offset = 0;

  async function write(chunk) {
    if (out.destroyed) throw new Error('The download was cancelled');
    offset += chunk.length;
    if (!out.write(chunk)) await once(out, 'drain');
  }

  return {
    get count() { return entries.length; },

    async add(name, data, modified = new Date()) {
      if (names.has(name)) throw new Error(`Duplicate name in zip: ${name}`);
      if (entries.length >= 0xfffe) throw new Error('Too many files for one zip');
      names.add(name);
      const nameBytes = Buffer.from(name, 'utf8');
      const crc = crc32(data);
      const packed = await deflateRaw(data);
      const deflated = packed.length < data.length;
      const body = deflated ? packed : data;
      if (offset + 30 + nameBytes.length + body.length > MAX_ZIP32) throw new Error('The zip would be larger than 4 GB');
      const { time, date } = dosDateTime(modified);
      const entry = { nameBytes, crc, method: deflated ? 8 : 0, size: data.length, packedSize: body.length, time, date, offset };

      const head = Buffer.alloc(30);
      head.writeUInt32LE(0x04034b50, 0);
      head.writeUInt16LE(20, 4); // version needed
      head.writeUInt16LE(0x0800, 6); // UTF-8 file name
      head.writeUInt16LE(entry.method, 8);
      head.writeUInt16LE(time, 10);
      head.writeUInt16LE(date, 12);
      head.writeUInt32LE(crc, 14);
      head.writeUInt32LE(entry.packedSize, 18);
      head.writeUInt32LE(entry.size, 22);
      head.writeUInt16LE(nameBytes.length, 26);
      head.writeUInt16LE(0, 28);
      await write(head);
      await write(nameBytes);
      await write(body);
      entries.push(entry);
    },

    async finish() {
      const start = offset;
      for (const e of entries) {
        const h = Buffer.alloc(46);
        h.writeUInt32LE(0x02014b50, 0);
        h.writeUInt16LE(20, 4); // made by
        h.writeUInt16LE(20, 6); // needed
        h.writeUInt16LE(0x0800, 8);
        h.writeUInt16LE(e.method, 10);
        h.writeUInt16LE(e.time, 12);
        h.writeUInt16LE(e.date, 14);
        h.writeUInt32LE(e.crc, 16);
        h.writeUInt32LE(e.packedSize, 20);
        h.writeUInt32LE(e.size, 24);
        h.writeUInt16LE(e.nameBytes.length, 28);
        // extra length, comment length, disk number, internal attributes: 0
        h.writeUInt32LE(0, 38); // external attributes
        h.writeUInt32LE(e.offset, 42);
        await write(h);
        await write(e.nameBytes);
      }
      const size = offset - start; // `start` fits: add() keeps every file below 4 GB
      const end = Buffer.alloc(22);
      end.writeUInt32LE(0x06054b50, 0);
      end.writeUInt16LE(entries.length, 8);
      end.writeUInt16LE(entries.length, 10);
      end.writeUInt32LE(size, 12);
      end.writeUInt32LE(start, 16);
      await write(end);
      out.end();
    },
  };
}

module.exports = { createZipWriter, crc32 };
