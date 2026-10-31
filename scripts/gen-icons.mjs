// Generates the toolbar/store icons (no dependencies): a slate rounded square with a light keyline, three tabs and a page,
// anti-aliased by 4x4 supersampling, RGBA PNG. Run: node scripts/gen-icons.mjs
import { mkdirSync, writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = (crcTable[(c ^ b) & 0xff] ?? 0) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
};

// Shapes: [x0, y0, x1, y1, radius, colour] in a design grid, painted in order (later on top).
const inRoundRect = (x, y, [x0, y0, x1, y1, r]) => {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false;
  const cx = Math.min(Math.max(x, x0 + r), x1 - r);
  const cy = Math.min(Math.max(y, y0 + r), y1 - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
};
const hex = (h) => [h >> 16, (h >> 8) & 255, h & 255];
const KEYLINE = hex(0xe3e5e9);
const BODY = hex(0x5f6672);
const TAB_DIM = hex(0xa7abb1); // white at 45% over BODY
const WHITE = hex(0xffffff);
const rr = (x, y, w, h, r, c) => [x, y, x + w, y + h, r, c];

// 128 geometry (sizes 32, 48, 128 are scaled from this).
const SHAPES_128 = {
  size: 128,
  shapes: [
    rr(14, 14, 100, 100, 20, KEYLINE),
    rr(16, 16, 96, 96, 18, BODY),
    rr(28, 28, 20, 12, 3, TAB_DIM),
    rr(54, 28, 20, 12, 3, WHITE),
    rr(80, 28, 20, 12, 3, TAB_DIM),
    rr(28, 48, 72, 52, 8, WHITE),
  ],
};
// Dedicated pixel-snapped 16 px master (1 px light rim, 2x1 tabs).
const SHAPES_16 = {
  size: 16,
  shapes: [
    rr(1, 1, 14, 14, 2.5, KEYLINE),
    rr(2, 2, 12, 12, 1.5, BODY),
    rr(4, 4, 2, 1, 0, TAB_DIM),
    rr(7, 4, 2, 1, 0, WHITE),
    rr(10, 4, 2, 1, 0, TAB_DIM),
    rr(4, 7, 8, 5, 1, WHITE),
  ],
};

/** Colour of one sample point (design-grid coordinates), or null if transparent. */
const sample = (geo, x, y) => {
  for (let i = geo.shapes.length - 1; i >= 0; i--) {
    const s = geo.shapes[i];
    if (inRoundRect(x, y, s)) return s[5];
  }
  return null;
};

const png = (size) => {
  const geo = size === 16 ? SHAPES_16 : SHAPES_128;
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6; // RGBA
  const SS = 8;
  const rows = [];
  for (let py = 0; py < size; py++) {
    const row = [0];
    for (let px = 0; px < size; px++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const c = sample(
            geo,
            ((px + (sx + 0.5) / SS) / size) * geo.size,
            ((py + (sy + 0.5) / SS) / size) * geo.size,
          );
          if (!c) continue;
          r += c[0];
          g += c[1];
          b += c[2];
          a++;
        }
      }
      // Colour averaged over covered samples (straight alpha), alpha = coverage.
      row.push(a ? Math.round(r / a) : 0, a ? Math.round(g / a) : 0, a ? Math.round(b / a) : 0);
      row.push(Math.round((a / (SS * SS)) * 255));
    }
    rows.push(Buffer.from(row));
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(Buffer.concat(rows))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
};

mkdirSync("public/icon", { recursive: true });
for (const size of [16, 32, 48, 128]) {
  writeFileSync(`public/icon/${size}.png`, png(size));
}
