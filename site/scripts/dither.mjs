// Turns landscape photos into small ordered-dither (Bayer) images for the site backgrounds.
//
//   node scripts/dither.mjs                 # every photo in ../assets/landscapes
//   node scripts/dither.mjs --width 480 --colors 20 --spread 52
//
// Input:  ../assets/landscapes/*.{jpg,jpeg,png,webp}  (originals, committed)
// Output: public/img/land-<name>.webp                 (lossless WebP, scaled up in CSS with image-rendering: pixelated)
//
// Steps: downscale → pick a limited palette (median cut) → Bayer 8×8 ordered dither to that palette → save.
// To add a photo: drop it in assets/landscapes/, run this script, then use /img/land-<name>.webp in index.html.

import sharp from "sharp";
import { readdirSync, mkdirSync, statSync } from "node:fs";
import { dirname, join, parse } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const SRC = join(here, "../../assets/landscapes");
const OUT = join(here, "../public/img");

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith("--") ? [...acc, [a.slice(2), all[i + 1]]] : acc), [])
);
const WIDTH = Number(args.width || 480);
const COLORS = Number(args.colors || 20);
const SPREAD = Number(args.spread || 52); // how far the Bayer threshold pushes each channel (0–255 scale)
const SATURATION = Number(args.saturation || 1.12);

// Classic 8×8 Bayer matrix, normalised to -0.5…0.5.
const BAYER = (() => {
  const m = [[0]];
  let size = 1;
  let mat = m;
  while (size < 8) {
    const next = Array.from({ length: size * 2 }, () => new Array(size * 2));
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const v = mat[y][x] * 4;
        next[y][x] = v;
        next[y][x + size] = v + 2;
        next[y + size][x] = v + 3;
        next[y + size][x + size] = v + 1;
      }
    mat = next;
    size *= 2;
  }
  return mat.map((row) => row.map((v) => (v + 0.5) / 64 - 0.5));
})();

// Median-cut palette from a sample of pixels.
function medianCut(pixels, k) {
  let boxes = [pixels];
  while (boxes.length < k) {
    let bi = -1, bestRange = -1, bestCh = 0;
    boxes.forEach((box, i) => {
      if (box.length < 2) return;
      for (let ch = 0; ch < 3; ch++) {
        let lo = 255, hi = 0;
        for (const p of box) { if (p[ch] < lo) lo = p[ch]; if (p[ch] > hi) hi = p[ch]; }
        if (hi - lo > bestRange) { bestRange = hi - lo; bi = i; bestCh = ch; }
      }
    });
    if (bi < 0) break;
    const box = boxes[bi].sort((a, b) => a[bestCh] - b[bestCh]);
    const mid = box.length >> 1;
    boxes.splice(bi, 1, box.slice(0, mid), box.slice(mid));
  }
  return boxes.map((box) => {
    const s = [0, 0, 0];
    for (const p of box) { s[0] += p[0]; s[1] += p[1]; s[2] += p[2]; }
    return s.map((v) => Math.round(v / box.length));
  });
}

async function process1(file) {
  const { name } = parse(file);
  const { data, info } = await sharp(join(SRC, file))
    .rotate()
    .resize({ width: WIDTH })
    .modulate({ saturation: SATURATION })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height } = info;

  const sample = [];
  for (let i = 0; i < data.length; i += 3 * 7) sample.push([data[i], data[i + 1], data[i + 2]]);
  const palette = medianCut(sample, COLORS);

  const cache = new Map();
  const nearest = (r, g, b) => {
    const key = ((r >> 2) << 12) | ((g >> 2) << 6) | (b >> 2);
    let hit = cache.get(key);
    if (hit) return hit;
    let best = palette[0], bd = Infinity;
    for (const p of palette) {
      // Weighted distance (eyes are most sensitive to green).
      const d = 2 * (p[0] - r) ** 2 + 4 * (p[1] - g) ** 2 + 3 * (p[2] - b) ** 2;
      if (d < bd) { bd = d; best = p; }
    }
    cache.set(key, best);
    return best;
  };

  const out = Buffer.alloc(data.length);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3;
      const t = BAYER[y & 7][x & 7] * SPREAD;
      const clamp = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);
      const p = nearest(clamp(data[i] + t), clamp(data[i + 1] + t), clamp(data[i + 2] + t));
      out[i] = p[0]; out[i + 1] = p[1]; out[i + 2] = p[2];
    }

  const dest = join(OUT, `land-${name}.webp`);
  await sharp(out, { raw: { width, height, channels: 3 } }).webp({ lossless: true, effort: 6 }).toFile(dest);
  console.log(`${file} → img/land-${name}.webp  ${width}×${height}  ${COLORS} colors  ${(statSync(dest).size / 1024).toFixed(0)} KB`);
}

mkdirSync(OUT, { recursive: true });
const files = readdirSync(SRC).filter((f) => /\.(jpe?g|png|webp)$/i.test(f));
if (!files.length) console.log(`No photos in ${SRC}`);
for (const f of files) await process1(f);
