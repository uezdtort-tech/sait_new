// Генерация PNG-фикстур для e2e-галереи (минимальный валидный PNG без внешних зависимостей)
const { writeFileSync, mkdirSync } = require('fs');
const zlib = require('zlib');

mkdirSync('/tmp/e2e-fixtures', { recursive: true });
const w = 1200, h = 900;
function crc32(buf) {
  let c; const table = [];
  for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[n] = c; }
  let crc = 0xffffffff;
  for (const b of buf) crc = table[(crc ^ b) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
const raw = Buffer.alloc(h * (1 + w * 3));
for (let y = 0; y < h; y++) {
  const off = y * (1 + w * 3); raw[off] = 0;
  for (let x = 0; x < w; x++) {
    const dx = x - w / 2, dy = y - h / 2, inCake = dx * dx + dy * dy < 200 * 200;
    const o = off + 1 + x * 3;
    raw[o] = inCake ? 0xa5 : 0xfa; raw[o + 1] = inCake ? 0x2e : 0xf7; raw[o + 2] = inCake ? 0x50 : 0xf2;
  }
}
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
]);
for (const n of ['cake-a', 'cake-b', 'cake-c']) writeFileSync(`/tmp/e2e-fixtures/${n}.png`, png);
console.log('fixtures созданы');
