// Radar nowcast: decode RainViewer frames, measure how the rain moves, push it forward over the city.
import { RADAR, RAIN_DBZ, CLASSES, NOWCAST as N, ZONES, TLV } from "./config.js";
import { fft2d } from "./fft.js";

export const NONE = -128;           // no echo
export const SIZE = RADAR.tile * 2; // mosaic is 2 x 2 tiles

// --- geometry (Web Mercator pixels of the mosaic) ---
export function toPx(lat, lon) {
  const n = 2 ** RADAR.zoom;
  const x = (lon + 180) / 360 * n;
  const y = (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * n;
  return [(x - RADAR.tilesX[0]) * RADAR.tile, (y - RADAR.tilesY[0]) * RADAR.tile];
}
export const kmPerPx = (lat = TLV[0]) => 40075.016 * Math.cos(lat * Math.PI / 180) / (2 ** RADAR.zoom * RADAR.tile);

// --- decoding ---
// rgba: Uint8ClampedArray of the whole mosaic. lut: {"rgbInt": dBZ} for opaque colours.
export function decode(rgba, lut) {
  const out = new Int8Array(rgba.length / 4).fill(NONE);
  const keys = Object.keys(lut).map(Number);
  const near = new Map();
  for (let i = 0, p = 0; i < out.length; i++, p += 4) {
    const a = rgba[p + 3];
    if (a === 0) continue;
    if (a < 250) { out[i] = 5; continue; } // translucent colours are all below 15 dBZ
    const key = (rgba[p] << 16) | (rgba[p + 1] << 8) | rgba[p + 2];
    let v = lut[key];
    if (v === undefined) {          // tolerate colour-management rounding
      v = near.get(key);
      if (v === undefined) {
        let best = Infinity;
        for (const k of keys) {
          const d = ((k >> 16) - rgba[p]) ** 2 + (((k >> 8) & 255) - rgba[p + 1]) ** 2 + ((k & 255) - rgba[p + 2]) ** 2;
          if (d < best) { best = d; v = lut[k]; }
        }
        near.set(key, v);
      }
    }
    out[i] = v;
  }
  return out;
}

export async function fetchFrames(lut, n = RADAR.frames) {
  const idx = await (await fetch(RADAR.index, { cache: "no-store" })).json();
  const past = idx.radar.past.slice(-n);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  const ctx = canvas.getContext("2d", { willReadFrequently: true, colorSpace: "srgb" });
  const frames = [];
  for (const f of past) {
    ctx.clearRect(0, 0, SIZE, SIZE);
    await Promise.all(RADAR.tilesX.flatMap((x, i) => RADAR.tilesY.map(async (y, j) => {
      const url = `${idx.host}${f.path}/${RADAR.tile}/${RADAR.zoom}/${x}/${y}/2/0_0.png`;
      const blob = await (await fetch(url)).blob();
      const bmp = await createImageBitmap(blob, { colorSpaceConversion: "none", premultiplyAlpha: "none" });
      ctx.drawImage(bmp, i * RADAR.tile, j * RADAR.tile);
    })));
    frames.push({ time: f.time, dbz: decode(ctx.getImageData(0, 0, SIZE, SIZE).data, lut) });
  }
  return frames;
}

// --- motion ---
const W = N.window * 2; // 512, a power of two for the FFT

function windowMask(dbz) {
  const [cx, cy] = toPx(...TLV).map(Math.round);
  const m = new Float64Array(W * W);
  let count = 0;
  for (let y = 0; y < W; y++) {
    const sy = cy - N.window + y;
    if (sy < 0 || sy >= SIZE) continue;
    for (let x = 0; x < W; x++) {
      const sx = cx - N.window + x;
      if (sx < 0 || sx >= SIZE) continue;
      if (dbz[sy * SIZE + sx] >= RAIN_DBZ) { m[y * W + x] = 1; count++; }
    }
  }
  return { m, count };
}

function boxBlur(a, n, r) { // separable, three passes ~ Gaussian
  const tmp = new Float64Array(a.length);
  for (let pass = 0; pass < 3; pass++) {
    for (let y = 0; y < n; y++) {
      let s = 0; const o = y * n;
      for (let x = -r; x <= r; x++) s += a[o + Math.min(n - 1, Math.max(0, x))];
      for (let x = 0; x < n; x++) {
        tmp[o + x] = s / (2 * r + 1);
        s += a[o + Math.min(n - 1, x + r + 1)] - a[o + Math.max(0, x - r)];
      }
    }
    for (let x = 0; x < n; x++) {
      let s = 0;
      for (let y = -r; y <= r; y++) s += tmp[Math.min(n - 1, Math.max(0, y)) * n + x];
      for (let y = 0; y < n; y++) {
        a[y * n + x] = s / (2 * r + 1);
        s += tmp[Math.min(n - 1, y + r + 1) * n + x] - tmp[Math.max(0, y - r) * n + x];
      }
    }
  }
  return a;
}

let HANN = null;
function spectrum(mask, n) {
  if (!HANN || HANN.length !== n) HANN = Float64Array.from({ length: n }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (n - 1)));
  const a = boxBlur(Float64Array.from(mask), n, 2);
  let mean = 0;
  for (const v of a) mean += v;
  mean /= a.length;
  const re = new Float64Array(n * n), im = new Float64Array(n * n);
  let energy = 0;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const v = (a[y * n + x] - mean) * HANN[y] * HANN[x];
    re[y * n + x] = v; energy += v * v;
  }
  fft2d(re, im, n);
  return { re, im, energy };
}

// Displacement [dy, dx] in px that moves field A onto field B, plus a 0-1 quality.
export function shiftBetween(A, B, n, maxShift) {
  const re = new Float64Array(n * n), im = new Float64Array(n * n);
  for (let i = 0; i < n * n; i++) { // conj(A) * B
    re[i] = A.re[i] * B.re[i] + A.im[i] * B.im[i];
    im[i] = A.re[i] * B.im[i] - A.im[i] * B.re[i];
  }
  fft2d(re, im, n, true);
  const m = Math.min(Math.floor(maxShift), n / 2 - 1);
  let best = -Infinity, by = 0, bx = 0;
  for (let dy = -m; dy <= m; dy++) for (let dx = -m; dx <= m; dx++) {
    const v = re[((dy + n) % n) * n + ((dx + n) % n)];
    if (v > best) { best = v; by = dy; bx = dx; }
  }
  return [by, bx, best / (Math.sqrt(A.energy * B.energy) || 1)];
}
export const spectrumOf = spectrum;

function wmedian(values, weights) {
  const idx = values.map((_, i) => i).sort((a, b) => values[a] - values[b]);
  const total = weights.reduce((s, w) => s + w, 0);
  let c = 0;
  for (const i of idx) { c += weights[i]; if (c >= total / 2) return values[i]; }
  return values[idx.at(-1)];
}

// Robust velocity from every pair of frames 10-30 minutes apart.
export function measureMotion(frames) {
  const kmpp = kmPerPx();
  const usable = [];
  for (const f of frames) {
    const { m, count } = windowMask(f.dbz);
    const prev = usable.at(-1);
    if (prev && prev.count === count && prev.m.every((v, i) => v === m[i])) continue; // repeated frame
    usable.push({ time: f.time, m, count });
  }
  if (usable.length < 2 || usable.at(-1).count < 150) return null;
  const specs = usable.map(u => u.count >= 150 ? spectrum(u.m, W) : null);
  const vx = [], vy = [], w = [];
  for (let i = 0; i < usable.length; i++) for (let j = i + 1; j < usable.length; j++) {
    const dt = (usable[j].time - usable[i].time) / 60;
    if (dt > N.maxLagMin || !specs[i] || !specs[j]) continue;
    const [dy, dx, q] = shiftBetween(specs[i], specs[j], W, N.maxSpeedKmh / 60 * dt / kmpp);
    if (q < 0.3) continue;
    vx.push(dx / dt); vy.push(dy / dt); w.push(q);
  }
  if (w.length < 2) return null;
  const mx = wmedian(vx, w), my = wmedian(vy, w);
  const dev = vx.map((v, i) => Math.hypot(v - mx, vy[i] - my) * kmpp * 60);
  const speed = Math.hypot(mx, my) * kmpp * 60;
  return {
    vx: mx, vy: my, speedKmh: +speed.toFixed(1),
    bearing: Math.round((Math.atan2(mx, -my) * 180 / Math.PI + 360) % 360),
    spreadKmh: +wmedian(dev, w).toFixed(1), pairs: w.length,
  };
}

// For each zone: chance of rain (share of the neighbourhood that is wet) and 90th-percentile dBZ per lead time.
export function zoneOutlook(dbz, frameTime, motion, nowTs) {
  const kmpp = kmPerPx();
  const vx = motion ? motion.vx : 0, vy = motion ? motion.vy : 0;
  return ZONES.map(z => {
    const [px, py] = toPx(z.lat, z.lon);
    const steps = [];
    for (let lead = 0; lead <= N.maxMin; lead += N.stepMin) {
      const t = frameTime + lead * 60;
      if (t < nowTs - N.stepMin * 60) continue;
      const sx = px - vx * lead, sy = py - vy * lead;
      const r = (N.baseRadiusKm + N.radiusGrowthKmPerMin * lead) / kmpp;
      if (sx < r || sy < r || sx >= SIZE - r || sy >= SIZE - r) { steps.push({ t, p: null, dbz: null }); continue; }
      let n = 0, wet = 0;
      const vals = [];
      for (let y = Math.floor(sy - r); y <= Math.ceil(sy + r); y++) {
        for (let x = Math.floor(sx - r); x <= Math.ceil(sx + r); x++) {
          if ((y - sy) ** 2 + (x - sx) ** 2 > r * r) continue;
          n++;
          const v = dbz[y * SIZE + x];
          if (v >= RAIN_DBZ) { wet++; vals.push(v); }
        }
      }
      vals.sort((a, b) => a - b);
      steps.push({ t, p: n ? +(wet / n).toFixed(2) : 0, dbz: vals.length ? vals[Math.floor(0.9 * (vals.length - 1))] : null });
    }
    return { ...z, steps };
  });
}

export function intensity(dbz) {
  if (dbz === null || dbz === undefined) return null;
  for (const [lo, label, key] of CLASSES) if (dbz >= lo) return { label, key };
  return null;
}
