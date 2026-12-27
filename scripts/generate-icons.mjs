import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';

const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n += 1) {
  let c = n;
  for (let k = 0; k < 8; k += 1) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * stride] = 0; // filter none
    rgba.copy(raw, y * stride + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function roundedRectDist(x, y, cx, cy, hw, hh, r) {
  const dx = Math.abs(x - cx) - (hw - r);
  const dy = Math.abs(y - cy) - (hh - r);
  const ox = Math.max(dx, 0);
  const oy = Math.max(dy, 0);
  return Math.hypot(ox, oy) + Math.min(Math.max(dx, dy), 0) - r;
}

function triSignedDist(px, py, ax, ay, bx, by, cx, cy) {
  const e0x = bx - ax, e0y = by - ay;
  const e1x = cx - bx, e1y = cy - by;
  const e2x = ax - cx, e2y = ay - cy;
  const v0x = px - ax, v0y = py - ay;
  const v1x = px - bx, v1y = py - by;
  const v2x = px - cx, v2y = py - cy;
  const clamp01 = (t) => Math.max(0, Math.min(1, t));
  const pq = (vx, vy, ex, ey) => {
    const t = clamp01((vx * ex + vy * ey) / (ex * ex + ey * ey));
    return Math.hypot(vx - ex * t, vy - ey * t);
  };
  const d = Math.min(pq(v0x, v0y, e0x, e0y), pq(v1x, v1y, e1x, e1y), pq(v2x, v2y, e2x, e2y));
  const s = Math.sign(e0x * e2y - e0y * e2x);
  const c0 = s * (v0x * e0y - v0y * e0x);
  const c1 = s * (v1x * e1y - v1y * e1x);
  const c2 = s * (v2x * e2y - v2y * e2x);
  const inside = (c0 >= 0 && c1 >= 0 && c2 >= 0) || (c0 <= 0 && c1 <= 0 && c2 <= 0);
  return inside ? -d : d;
}

function renderIcon(size, maskable) {
  const rgba = Buffer.alloc(size * size * 4);
  const scale = maskable ? 0.78 : 1.0;

  const blend = (r, g, b, a, dst) => {
    const sa = Math.max(0, Math.min(1, a));
    dst[0] = r * sa + dst[0] * (1 - sa);
    dst[1] = g * sa + dst[1] * (1 - sa);
    dst[2] = b * sa + dst[2] * (1 - sa);
    dst[3] = Math.min(1, sa + dst[3] * (1 - sa));
  };

  for (let py = 0; py < size; py += 1) {
    for (let px = 0; px < size; px += 1) {
      const u = ((px + 0.5) / size) * 512;
      const v = ((py + 0.5) / size) * 512;

      const t = (u + v) / 1024;
      const bgR = 13 + (17 - 13) * t;
      const bgG = 148 + (94 - 148) * t;
      const bgB = 136 + (89 - 136) * t;

      const color = [0, 0, 0, 0];
      if (maskable) {
        blend(bgR, bgG, bgB, 1, color);
      } else {
        const dBg = roundedRectDist(u, v, 256, 256, 256, 256, 112);
        blend(bgR, bgG, bgB, 0.5 - dBg * 0.85, color);
      }

      // Map coordinates around center for maskable safe zone
      const x = 256 + (u - 256) / scale;
      const y = 256 + (v - 256) / scale;

      const dPlate = Math.hypot(x - 256, y - 256) - 154;
      const pt = Math.max(0, Math.min(1, (y - 102) / 308));
      const pR = 255 + (242 - 255) * pt;
      const pG = 253 + (236 - 253) * pt;
      const pB = 249 + (225 - 249) * pt;
      blend(pR, pG, pB, 0.5 - dPlate * 0.85, color);

      const dRing = Math.abs(Math.hypot(x - 256, y - 256) - 118) - 3;
      blend(224, 216, 204, 0.5 - dRing * 0.85, color);

      const dSplit = roundedRectDist(x, y, 256, 256, 7, 168, 7);
      blend(15, 118, 110, 0.5 - dSplit * 0.85, color);

      // Left Veg marker
      const dVegOuter = roundedRectDist(x, y, 194, 250, 30, 30, 12);
      blend(220, 252, 231, 0.5 - dVegOuter * 0.85, color);
      const dVegBorder = Math.abs(dVegOuter) - 3;
      blend(21, 128, 61, 0.5 - dVegBorder * 0.85, color);
      const dVegDot = Math.hypot(x - 194, y - 250) - 14;
      blend(21, 128, 61, 0.5 - dVegDot * 0.85, color);

      // Right Non-Veg marker
      const dNvOuter = roundedRectDist(x, y, 318, 250, 30, 30, 12);
      blend(254, 226, 226, 0.5 - dNvOuter * 0.85, color);
      const dNvBorder = Math.abs(dNvOuter) - 3;
      blend(185, 28, 28, 0.5 - dNvBorder * 0.85, color);
      const dTri = triSignedDist(x, y, 318, 233, 335, 264, 301, 264);
      blend(185, 28, 28, 0.5 - dTri * 0.85, color);

      const idx = (py * size + px) * 4;
      rgba[idx] = Math.round(color[0]);
      rgba[idx + 1] = Math.round(color[1]);
      rgba[idx + 2] = Math.round(color[2]);
      rgba[idx + 3] = Math.round(color[3] * 255);
    }
  }
  return encodePng(size, size, rgba);
}

const outDir = join(process.cwd(), 'public');
writeFileSync(join(outDir, 'icon-192.png'), renderIcon(192, false));
writeFileSync(join(outDir, 'icon-512.png'), renderIcon(512, false));
writeFileSync(join(outDir, 'maskable-512.png'), renderIcon(512, true));
writeFileSync(join(outDir, 'apple-touch-icon.png'), renderIcon(180, true));
console.log('Generated PNG icons in', outDir);
