'use strict';
/**
 * Draws the "Клевер" app icon (256×256) from scratch and writes icon.png + icon.ico.
 * No external dependencies — tiny PNG/ICO encoders are inlined below.
 */
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const SIZE = 256;
const SS = 3; // supersampling factor for smooth edges

/* ------------------------------------------------------------- geometry */

function roundedRect(x, y, x0, y0, w, h, r) {
  const cx = Math.min(Math.max(x, x0 + r), x0 + w - r);
  const cy = Math.min(Math.max(y, y0 + r), y0 + h - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}

const leaves = [
  [128 - 32, 116 - 32],
  [128 + 32, 116 - 32],
  [128 - 32, 116 + 32],
  [128 + 32, 116 + 32]
];

function cloverCoverage(x, y) {
  const LEAF_R = 35;
  for (const [cx, cy] of leaves) {
    if ((x - cx) ** 2 + (y - cy) ** 2 <= LEAF_R ** 2) return true;
  }
  // stem: slightly tapered bar
  if (y >= 138 && y <= 206) {
    const t = (y - 138) / (206 - 138);
    const half = 7 - 2.4 * t;
    if (Math.abs(x - 128) <= half) return true;
  }
  return false;
}

function mix(a, b, t) {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t
  ];
}

const LEAF_TOP = [157, 255, 214];
const LEAF_MID = [60, 227, 154];
const LEAF_BOT = [14, 158, 110];
const BG_TOP = [17, 29, 25];
const BG_BOT = [7, 12, 10];

function leafColor(x, y) {
  const t = Math.min(1, Math.max(0, ((x - 60) + (y - 60)) / 300));
  return t < 0.5 ? mix(LEAF_TOP, LEAF_MID, t * 2) : mix(LEAF_MID, LEAF_BOT, (t - 0.5) * 2);
}

function bgColor(x, y) {
  const base = mix(BG_TOP, BG_BOT, y / SIZE);
  const dx = (x - 128) / 128;
  const dy = (y - 118) / 128;
  const glow = Math.max(0, 1 - Math.sqrt(dx * dx + dy * dy)) ** 2 * 0.55;
  return [
    base[0] + 18 * glow,
    base[1] + 60 * glow,
    base[2] + 42 * glow
  ];
}

/* --------------------------------------------------------------- raster */

function render() {
  const px = Buffer.alloc(SIZE * SIZE * 4);

  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      let r = 0, g = 0, b = 0, a = 0;

      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const fx = x + (sx + 0.5) / SS;
          const fy = y + (sy + 0.5) / SS;

          if (!roundedRect(fx, fy, 6, 6, SIZE - 12, SIZE - 12, 54)) continue;

          let c;
          if (cloverCoverage(fx, fy)) {
            c = leafColor(fx, fy);
          } else {
            c = bgColor(fx, fy);
          }
          r += c[0]; g += c[1]; b += c[2]; a += 255;
        }
      }

      const n = SS * SS;
      const i = (y * SIZE + x) * 4;
      if (a === 0) { px[i + 3] = 0; continue; }
      px[i] = Math.round(r / n);
      px[i + 1] = Math.round(g / n);
      px[i + 2] = Math.round(b / n);
      px[i + 3] = Math.round(a / n);
    }
  }
  return px;
}

/* ------------------------------------------------------------ png writer */

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function encodePng(rgba, w, h) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0; // filter: none
    rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;   // bit depth
  ihdr[9] = 6;   // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

/* ------------------------------------------------------------ ico writer */

function encodeIco(png, w, h) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(1, 4);

  const entry = Buffer.alloc(16);
  entry[0] = w >= 256 ? 0 : w;
  entry[1] = h >= 256 ? 0 : h;
  entry[2] = 0;
  entry[3] = 0;
  entry.writeUInt16LE(1, 4);
  entry.writeUInt16LE(32, 6);
  entry.writeUInt32LE(png.length, 8);
  entry.writeUInt32LE(6 + 16, 12);

  return Buffer.concat([header, entry, png]);
}

/* ------------------------------------------------------------------ main */

const rgba = render();
const png = encodePng(rgba, SIZE, SIZE);
const out = __dirname;

fs.writeFileSync(path.join(out, 'icon.png'), png);
fs.writeFileSync(path.join(out, 'icon.ico'), encodeIco(png, SIZE, SIZE));

console.log('icon.png', png.length, 'bytes');
console.log('icon.ico written');
