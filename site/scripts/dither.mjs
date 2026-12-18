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
import { readdirSync, mkdirSync, statSync, writeFileSync } from "node:fs";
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

  const clamp = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);
  const ditherInto = (out, src, w, h) => {
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 3;
        const t = BAYER[y & 7][x & 7] * SPREAD;
        const p = nearest(clamp(src[i] + t), clamp(src[i + 1] + t), clamp(src[i + 2] + t));
        out[i] = p[0]; out[i + 1] = p[1]; out[i + 2] = p[2];
      }
  };
  const out = Buffer.alloc(data.length);
  ditherInto(out, data, width, height);

  // Sky fill: an 8-row strip, dithered the same way, that tiles upward above the picture.
  // Sections taller than the picture fill with this, so the pixels stay the same size and the horizon stays at the bottom.
  // Per column: the median of the top 6 rows, then smoothed sideways, so the fill matches the sky above each part of
  // the picture (darker at the edges, lighter in the middle) and a cloud at the top edge doesn't leave a streak.
  const ROWS = 6, BLUR = 24;
  const col = [];
  for (let x = 0; x < width; x++) {
    const px = [];
    for (let y = 0; y < ROWS; y++) { const i = (y * width + x) * 3; px.push([data[i], data[i + 1], data[i + 2]]); }
    px.sort((p, q) => p[0] + p[1] + p[2] - (q[0] + q[1] + q[2]));
    col.push(px[ROWS >> 1]);
  }
  const smooth = col.map((_, x) => {
    const acc = [0, 0, 0];
    let n = 0;
    for (let k = Math.max(0, x - BLUR); k <= Math.min(width - 1, x + BLUR); k++, n++) for (let c = 0; c < 3; c++) acc[c] += col[k][c];
    return acc.map((v) => Math.round(v / n));
  });
  const sky = [0, 1, 2].map((c) => Math.round(smooth.reduce((t, p) => t + p[c], 0) / width));
  const flat = Buffer.alloc(width * 8 * 3);
  for (let y = 0; y < 8; y++) for (let x = 0; x < width; x++) { const i = (y * width + x) * 3; flat[i] = smooth[x][0]; flat[i + 1] = smooth[x][1]; flat[i + 2] = smooth[x][2]; }
  const strip = Buffer.alloc(flat.length);
  ditherInto(strip, flat, width, 8);
  await sharp(strip, { raw: { width, height: 8, channels: 3 } }).webp({ lossless: true }).toFile(join(OUT, `land-${name}-sky.webp`));
  css.push(`.land-${name} { background-color: #${sky.map((v) => v.toString(16).padStart(2, "0")).join("")}; background-image: url(/img/land-${name}.webp), url(/img/land-${name}-sky.webp); }`);

  const dest = join(OUT, `land-${name}.webp`);
  await sharp(out, { raw: { width, height, channels: 3 } }).webp({ lossless: true, effort: 6 }).toFile(dest);
  console.log(`${file} → img/land-${name}.webp  ${width}×${height}  ${COLORS} colors  ${(statSync(dest).size / 1024).toFixed(0)} KB`);
}

mkdirSync(OUT, { recursive: true });
const files = readdirSync(SRC).filter((f) => /\.(jpe?g|png|webp)$/i.test(f));
if (!files.length) console.log(`No photos in ${SRC}`);
const css = ["/* Generated by scripts/dither.mjs. Don't edit by hand. */"];
for (const f of files) await process1(f);
writeFileSync(join(OUT, "..", "land.css"), css.join("\n") + "\n");
console.log("wrote land.css");
