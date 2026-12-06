// Radar map of the coast around Tel Aviv on a canvas; city names are HTML on top.
import { MAP, COAST, CITIES, CLASSES, TLV } from "./config.js";
import { toPx, SIZE } from "./nowcast.js";

const FILL = { light: [120, 205, 235], moderate: [25, 140, 200], heavy: [255, 205, 0], vheavy: [225, 40, 40] };

export function drawMap(wrap, dbz, motion) {
  const [x0, y0] = toPx(MAP.latMax, MAP.lonMin).map(Math.floor);
  const [x1, y1] = toPx(MAP.latMin, MAP.lonMax).map(Math.ceil);
  const s = MAP.scale, w = (x1 - x0) * s, h = (y1 - y0) * s;
  let cv = wrap.querySelector("canvas");
  if (!cv) { cv = document.createElement("canvas"); wrap.prepend(cv); }
  cv.width = w; cv.height = h;
  const ctx = cv.getContext("2d");
  const P = (lat, lon) => { const [x, y] = toPx(lat, lon); return [(x - x0) * s, (y - y0) * s]; };

  ctx.fillStyle = "#cee6f2"; ctx.fillRect(0, 0, w, h);
  ctx.beginPath();
  COAST.forEach(([la, lo], i) => { const [x, y] = P(la, lo); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
  ctx.lineTo(...P(COAST.at(-1)[0], 36.5)); ctx.lineTo(...P(COAST[0][0], 36.5)); ctx.closePath();
  ctx.fillStyle = "#f7f4ec"; ctx.fill();

  const img = ctx.getImageData(0, 0, w, h);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    if (x < 0 || y < 0 || x >= SIZE || y >= SIZE) continue;
    const v = dbz[y * SIZE + x];
    const cls = CLASSES.find(([lo]) => v >= lo);
    if (!cls) continue;
    const c = FILL[cls[2]];
    for (let dy = 0; dy < s; dy++) for (let dx = 0; dx < s; dx++) {
      const p = (((y - y0) * s + dy) * w + (x - x0) * s + dx) * 4;
      img.data[p] = c[0]; img.data[p + 1] = c[1]; img.data[p + 2] = c[2]; img.data[p + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  ctx.strokeStyle = "#465f6e"; ctx.lineWidth = 2; ctx.beginPath();
  COAST.forEach(([la, lo], i) => { const [x, y] = P(la, lo); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
  ctx.stroke();
  for (const [key, , la, lo] of CITIES) {
    const [x, y] = P(la, lo), r = key === "tlv" ? 7 : 4;
    ctx.beginPath(); ctx.arc(x, y, r, 0, 2 * Math.PI);
    ctx.fillStyle = key === "tlv" ? "#0d1b26" : "#5a6973"; ctx.fill();
    ctx.lineWidth = 2; ctx.strokeStyle = "#fff"; ctx.stroke();
  }
  if (motion && motion.speedKmh >= 3) { // where rain now west of the city will be in 30 minutes
    const [tx, ty] = P(...TLV);
    const dx = motion.vx * 30 * s, dy = motion.vy * 30 * s;
    const ex = tx - 40 * s, ey = ty, sx = ex - dx, sy = ey - dy;
    ctx.strokeStyle = "#0d1b26"; ctx.lineWidth = 4; ctx.lineCap = "round";
    ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(ex, ey);
    const a = Math.atan2(ey - sy, ex - sx);
    for (const k of [-0.5, 0.5]) { ctx.moveTo(ex, ey); ctx.lineTo(ex - 16 * Math.cos(a + k), ey - 16 * Math.sin(a + k)); }
    ctx.stroke();
  }
  wrap.querySelectorAll("span").forEach(e => e.remove());
  for (const [key, name, la, lo] of CITIES) {
    const [x, y] = P(la, lo);
    const el = document.createElement("span");
    el.textContent = name;
    if (key === "tlv") el.className = "tlv";
    el.style.left = (100 * x / w) + "%"; el.style.top = (100 * y / h) + "%";
    wrap.appendChild(el);
  }
}
