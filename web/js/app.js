import { CLASSES } from "./config.js";
import * as NC from "./nowcast.js";
import * as F from "./forecast.js";
import { drawMap } from "./map.js";
import { hhmm, summarizeZone, zoneLine, headline, motionLine } from "./words.js";

const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const COL = { light: "var(--c-light)", moderate: "var(--c-moderate)", heavy: "var(--c-heavy)", vheavy: "var(--c-vheavy)" };
const MODEL_COL = { "ECMWF": "#0b6fa4", "ICON-EU": "#17a985", "GFS": "#e07b00", "AIFS": "#7a8a96" };
const state = { lut: null, climo: null, radar: null, models: null, ens: null };
const charts = {};

// ---------- radar nowcast ----------
async function runRadar() {
  try {
    state.lut ??= await (await fetch("js/rv_lut.json")).json();
    const frames = await NC.fetchFrames(state.lut);
    await new Promise(r => setTimeout(r, 0)); // let the page paint before the heavy part
    const latest = frames.at(-1), nowTs = Date.now() / 1000;
    const motion = NC.measureMotion(frames);
    const zones = NC.zoneOutlook(latest.dbz, latest.time, motion, nowTs);
    const zsum = zones.map(z => [z, summarizeZone(z, nowTs)]);
    const [title, sub] = headline(zsum, nowTs, motion);
    state.radar = { latest, motion, zones, zsum };
    $("title").textContent = title;
    $("sub").textContent = sub;
    $("meta").textContent = `תל אביב · מכ״ם ${hhmm(latest.time)}`;
    $("valid").textContent = `לפי המכ״ם של ${hhmm(latest.time)}. אמין בעיקר עד ${hhmm(latest.time + 3600)}.`;
    $("lanes").innerHTML = zsum.map(([z, s], zi) => {
      const ticks = z.steps.filter((_, i) => i % 6 === 0).map(st => `<span>${hhmm(st.t)}</span>`).join("");
      return `<div><div class="lane-h"><b>${esc(z.name)}</b><span class="${s.state === "dry" ? "" : "wet"}">${esc(zoneLine(s))}</span></div>
        <div class="strip" aria-label="${esc(z.name)}: ${esc(zoneLine(s))}">${z.steps.map(cell).join("")}</div>
        ${zi === zsum.length - 1 ? `<div class="axis">${ticks}</div>` : ""}</div>`;
    }).join("");
    $("maptime").textContent = `תמונת המכ״ם של ${hhmm(latest.time)}. החץ מראה לאן יזוז הגשם בחצי השעה הקרובה.`;
    $("move").textContent = motionLine(motion);
    drawMap($("map"), latest.dbz, motion);
  } catch (e) {
    console.error(e);
    $("title").textContent = "המכ״ם לא זמין כרגע";
    $("sub").textContent = "ננסה שוב בעוד כמה דקות.";
    $("valid").innerHTML = `<span class="err">${esc(e.message)}</span>`;
  }
}

function cell(s) {
  if (s.p === null) return '<i title="מחוץ לטווח המכ״ם" style="opacity:.4"></i>';
  const it = NC.intensity(s.dbz);
  if (s.p < 0.3 || !it) return `<i title="${hhmm(s.t)}"></i>`;
  return `<i title="${hhmm(s.t)} · ${Math.round(s.p * 100)}%" style="background:${COL[it.key]};opacity:${s.p >= 0.6 ? 1 : .45}"></i>`;
}

// ---------- models ----------
async function runModels() {
  const [m, e] = await Promise.allSettled([F.fetchModels(), F.fetchEnsemble()]);
  state.models = m.status === "fulfilled" ? m.value : null;
  state.ens = e.status === "fulfilled" ? e.value : null;
  if (!state.models) {
    $("cards").innerHTML = `<p class="err">המודלים לא זמינים כרגע (${esc(m.reason?.message)}). ננסה שוב בעוד שעה.</p>`;
    $("agree").innerHTML = `<span class="err">המודלים לא זמינים כרגע.</span>`;
  } else {
    renderTemp();
    renderRain();
  }
  if (state.ens) renderTrend();
  else $("ttext").innerHTML = `<li class="err">האנסמבל לא זמין כרגע (${esc(e.reason?.message)}).</li>`;
}

function renderTemp() {
  const { models, failed } = state.models;
  const cards = F.temperaturePeriods(models, state.ens);
  const rng = c => `טווח המודלים ${c.models[0]}°–${c.models[1]}°` + (c.ens ? ` · אנסמבל ${c.ens[0]}°–${c.ens[1]}°` : "");
  $("cards").innerHTML = cards.map(c => {
    const big = c.kind === "max" ? `<span class="hi">${c.value}°</span>`
      : c.kind === "min" ? `<span class="lo">${c.value}°</span>`
      : `<span class="hi">${c.value}°</span>${c.night ? ` <small>לילה</small> <span class="lo">${c.night.value}°</span>` : ""}`;
    const when = c.kind === "min" ? `בסביבות ${c.at}` : c.kind === "max" ? `בסביבות ${c.at}` : `מקסימום בסביבות ${c.at}`;
    return `<div class="card"><h3>${esc(c.title)}</h3><div class="s">${esc(c.sub)}</div>
      <div class="big">${big}</div>
      <p class="range">${when}</p><p class="range">${rng(c)}</p>
      <span class="conf c-${c.confidence}">ביטחון ${c.confidence}</span>
      <ul>${c.drivers.map(d => `<li>${esc(d)}</li>`).join("")}</ul></div>`;
  }).join("") + (failed.length ? `<p class="note">לא ענו כרגע: ${esc(failed.join(", "))}.</p>` : "");
  charts.t = () => drawTemp(F.temperatureSeries(models, state.ens));
  charts.t();
}

function renderRain() {
  const r = F.rainCompare(state.models.models);
  if (!r) return;
  $("agree").textContent = "על מה יש הסכמה: " + r.agree;
  $("agree").classList.remove("wait");
  $("open").textContent = r.open;
  $("rkeys").innerHTML = r.series.map(s => `<span><i style="background:${MODEL_COL[s.name]};height:3px"></i>${esc(s.name)} · ${s.total} מ״מ</span>`).join("");
  const names = r.series.map(s => s.name);
  const shade = v => v >= 5 ? "var(--c-moderate);color:#fff" : v >= 0.5 ? "var(--c-light)" : "transparent";
  const badge = { wet: '<span class="badge b-wet">גשם</span>', open: '<span class="badge b-open">פתוח</span>', dry: '<span class="badge b-dry">יבש</span>' };
  $("blocks").innerHTML = `<thead><tr><th>מתי</th>${names.map(n => `<th style="text-align:center">${esc(n)}</th>`).join("")}<th>הסכמה</th></tr></thead><tbody>` +
    r.blocks.map(b => `<tr><td>${esc(b.label)}</td>${names.map(n => `<td class="n" style="background:${shade(b.mm[n])}">${b.mm[n]}</td>`).join("")}<td>${badge[b.state]}</td></tr>`).join("") + "</tbody>";
  charts.r = () => drawRain(r);
  charts.r();
}

function renderTrend() {
  const t = F.trend(state.ens, state.climo);
  $("ttext").innerHTML = t.text.map(x => `<li>${esc(x)}</li>`).join("") || "<li>אין מספיק נתונים.</li>";
  charts.tr = () => drawTrend(t.days);
  charts.tr();
}

// ---------- charts ----------
function frame(svg, pad = { l: 34, r: 10, t: 14, b: 26 }) {
  const W = svg.clientWidth, H = svg.clientHeight;
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  return { W, H, pad, iw: W - pad.l - pad.r, ih: H - pad.t - pad.b };
}
const poly = (pts, attrs) => `<polyline points="${pts.map(p => p.map(v => v.toFixed(1)).join(",")).join(" ")}" fill="none" ${attrs}/>`;
const band = (top, bot, fill) => `<polygon points="${[...top, ...bot.reverse()].map(p => p.map(v => v.toFixed(1)).join(",")).join(" ")}" fill="${fill}" stroke="none"/>`;
function yAxis(f, Y, lo, hi, unit) {
  const span = hi - lo, step = span > 24 ? 5 : span > 10 ? 2 : 1;
  let g = "";
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step)
    g += `<line x1="${f.pad.l}" x2="${f.W - f.pad.r}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line)"/><text x="${f.pad.l - 6}" y="${Y(v) + 4}" font-size="12" fill="var(--soft)" text-anchor="end">${v}${unit}</text>`;
  return g;
}

function drawTemp(s) {
  const svg = $("tchart"); if (!s.length) return;
  const f = frame(svg);
  const all = s.flatMap(p => [p.lo, p.hi, p.p10, p.p90, p.blend]).filter(v => v !== null);
  const lo = Math.floor(Math.min(...all) - 1), hi = Math.ceil(Math.max(...all) + 1);
  const X = i => f.pad.l + f.iw * i / (s.length - 1), Y = v => f.pad.t + f.ih * (1 - (v - lo) / (hi - lo));
  let g = yAxis(f, Y, lo, hi, "°");
  s.forEach((p, i) => {
    if (p.t.slice(11, 13) === "00" && i > 0) {
      const [y, m, d] = p.t.slice(0, 10).split("-").map(Number);
      const name = new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("he-IL", { weekday: "long", timeZone: "UTC" });
      g += `<line x1="${X(i)}" x2="${X(i)}" y1="${f.pad.t}" y2="${f.H - f.pad.b}" stroke="var(--line)" stroke-dasharray="3 3"/><text x="${X(i) - 4}" y="${f.H - 8}" font-size="12" fill="var(--soft)" text-anchor="start">${name}</text>`;
    }
  });
  const ens = s.map((p, i) => [i, p]).filter(([, p]) => p.p10 !== null);
  if (ens.length > 2) g += band(ens.map(([i, p]) => [X(i), Y(p.p90)]), ens.map(([i, p]) => [X(i), Y(p.p10)]), "color-mix(in srgb,var(--hot) 14%,transparent)");
  g += band(s.map((p, i) => [X(i), Y(p.hi)]), s.map((p, i) => [X(i), Y(p.lo)]), "color-mix(in srgb,var(--hot) 35%,transparent)");
  g += poly(s.map((p, i) => [X(i), Y(p.blend)]), 'stroke="var(--ink)" stroke-width="2.5"');
  // label each day's high and low on the blend
  const byDay = {};
  s.forEach((p, i) => { (byDay[p.t.slice(0, 10)] ??= []).push([i, p.blend]); });
  for (const pts of Object.values(byDay)) {
    if (pts.length < 6) continue;
    const mx = pts.reduce((a, b) => (b[1] > a[1] ? b : a)), mn = pts.reduce((a, b) => (b[1] < a[1] ? b : a));
    g += `<circle cx="${X(mx[0])}" cy="${Y(mx[1])}" r="3.5" fill="var(--hot)"/><text x="${X(mx[0])}" y="${Y(mx[1]) - 8}" font-size="12.5" font-weight="700" fill="var(--hot)" text-anchor="middle">${Math.round(mx[1])}°</text>`;
    g += `<circle cx="${X(mn[0])}" cy="${Y(mn[1])}" r="3.5" fill="var(--cold)"/><text x="${X(mn[0])}" y="${Y(mn[1]) + 18}" font-size="12.5" font-weight="700" fill="var(--cold)" text-anchor="middle">${Math.round(mn[1])}°</text>`;
  }
  g += `<text x="${X(0)}" y="${f.pad.t - 3}" font-size="12" fill="var(--soft)">עכשיו</text>`;
  svg.innerHTML = g;
}

function drawRain(r) {
  const svg = $("rchart"); const f = frame(svg);
  const n = r.times.length, max = Math.max(1, ...r.series.map(s => s.total)) * 1.1;
  const X = i => f.pad.l + f.iw * i / (n - 1), Y = v => f.pad.t + f.ih * (1 - v / max);
  let g = yAxis(f, Y, 0, max, "");
  r.times.forEach((t, i) => {
    if (t.slice(11, 13) === "00" && i > 0) {
      const [y, m, d] = t.slice(0, 10).split("-").map(Number);
      g += `<line x1="${X(i)}" x2="${X(i)}" y1="${f.pad.t}" y2="${f.H - f.pad.b}" stroke="var(--line)" stroke-dasharray="3 3"/><text x="${X(i) - 4}" y="${f.H - 8}" font-size="12" fill="var(--soft)">${new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("he-IL", { weekday: "long", timeZone: "UTC" })}</text>`;
    }
  });
  for (const s of r.series) g += poly(s.cum.map((v, i) => [X(i), Y(v)]), `stroke="${MODEL_COL[s.name]}" stroke-width="2.5" ${s.name === "AIFS" ? 'stroke-dasharray="6 4"' : ""}`);
  g += `<text x="${f.pad.l}" y="${f.pad.t - 3}" font-size="12" fill="var(--soft)">מ״מ</text>`;
  svg.innerHTML = g;
}

function drawTrend(days) {
  const svg = $("trchart"); if (days.length < 2) return;
  const f = frame(svg, { l: 34, r: 10, t: 14, b: 40 });
  const all = days.flatMap(d => [...d.max, ...d.min, ...(d.normal || [])]).filter(v => v !== null);
  const lo = Math.floor(Math.min(...all) - 1), hi = Math.ceil(Math.max(...all) + 1);
  const X = i => f.pad.l + f.iw * i / (days.length - 1), Y = v => f.pad.t + f.ih * (1 - (v - lo) / (hi - lo));
  let g = yAxis(f, Y, lo, hi, "°");
  g += band(days.map((d, i) => [X(i), Y(d.max[2])]), days.map((d, i) => [X(i), Y(d.max[0])]), "color-mix(in srgb,var(--hot) 18%,transparent)");
  g += band(days.map((d, i) => [X(i), Y(d.min[2])]), days.map((d, i) => [X(i), Y(d.min[0])]), "color-mix(in srgb,var(--cold) 18%,transparent)");
  const nm = days.map((d, i) => [i, d.normal]).filter(([, n]) => n);
  if (nm.length > 1) {
    g += poly(nm.map(([i, n]) => [X(i), Y(n[0])]), 'stroke="var(--hot)" stroke-width="1.5" stroke-dasharray="5 4" opacity=".8"');
    g += poly(nm.map(([i, n]) => [X(i), Y(n[1])]), 'stroke="var(--cold)" stroke-width="1.5" stroke-dasharray="5 4" opacity=".8"');
  }
  g += poly(days.map((d, i) => [X(i), Y(d.max[1])]), 'stroke="var(--hot)" stroke-width="2.5"');
  g += poly(days.map((d, i) => [X(i), Y(d.min[1])]), 'stroke="var(--cold)" stroke-width="2.5"');
  const every = f.W < 520 ? 2 : 1;
  days.forEach((d, i) => {
    if (i % every) return;
    g += `<text x="${X(i)}" y="${f.H - 22}" font-size="12" fill="var(--soft)" text-anchor="middle">${esc(d.dow)}</text><text x="${X(i)}" y="${f.H - 7}" font-size="11" fill="var(--soft)" text-anchor="middle">${+d.date.slice(8)}.${+d.date.slice(5, 7)}</text>`;
  });
  svg.innerHTML = g;
}

const ro = new ResizeObserver(() => Object.values(charts).forEach(fn => fn()));
["tchart", "rchart", "trchart"].forEach(id => ro.observe($(id)));

async function start() {
  try { state.climo = await (await fetch("data/climo.json")).json(); } catch { state.climo = null; }
  runModels();
  await runRadar();
}
start();
setInterval(runRadar, 10 * 60 * 1000);
setInterval(runModels, 60 * 60 * 1000);
