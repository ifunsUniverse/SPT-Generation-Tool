const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

// Generate the app's own geometric mark without an image or build dependency.
const size = 256;
const raw = Buffer.alloc((size * 4 + 1) * size);
for (let y = 0; y < size; y++) {
  for (let x = 0; x < size; x++) {
    const border = ((x >= 42 && x <= 49) || (x >= 207 && x <= 214)) && ((y >= 42 && y <= 91) || (y >= 165 && y <= 214)) ||
      ((y >= 42 && y <= 49) || (y >= 207 && y <= 214)) && ((x >= 42 && x <= 91) || (x >= 165 && x <= 214));
    const diamond = Math.abs(x - 128) + Math.abs(y - 128) <= 51;
    const cross = (Math.abs(x - 128) <= 4 && Math.abs(y - 128) <= 19) || (Math.abs(y - 128) <= 4 && Math.abs(x - 128) <= 19);
    const color = border || (diamond && !cross) ? [189, 206, 138, 255] : [24, 30, 21, 255];
    const i = y * (size * 4 + 1) + 1 + x * 4;
    color.forEach((value, channel) => { raw[i + channel] = value; });
  }
}
function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const name = Buffer.from(type);
  const result = Buffer.alloc(data.length + 12);
  result.writeUInt32BE(data.length, 0); name.copy(result, 4); data.copy(result, 8);
  result.writeUInt32BE(crc32(Buffer.concat([name, data])), data.length + 8);
  return result;
}
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
const png = Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
const header = Buffer.alloc(22);
header.writeUInt16LE(1, 2); header.writeUInt16LE(1, 4); header.writeUInt16LE(1, 10); header.writeUInt16LE(32, 12);
header.writeUInt32LE(png.length, 14); header.writeUInt32LE(22, 18);
const output = path.join(__dirname, '..', 'build');
fs.mkdirSync(output, { recursive: true });
fs.writeFileSync(path.join(output, 'icon.ico'), Buffer.concat([header, png]));
fs.writeFileSync(path.join(output, 'icon.png'), png);
