// Model data from Open-Meteo: temperature blend, ensemble spread, 15-day trend and the 72-hour rain comparison.
import { TLV, TZ, MODELS, RAIN_MODELS, CAPE_POINT, CAPE_MODELS, CAPE_LEVELS, SEA_POINT, ENSEMBLES, BLOCK_RAIN_MM, BLOCK_DRY_MM } from "./config.js";
import { joinHe } from "./words.js";

const API = "https://api.open-meteo.com/v1/forecast";
const ENS = "https://ensemble-api.open-meteo.com/v1/ensemble";
const MARINE = "https://marine-api.open-meteo.com/v1/marine";
const VARS = ["temperature_2m", "dew_point_2m", "cloud_cover", "wind_speed_10m", "wind_direction_10m", "precipitation"];
const DAYS = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];
const SHORT = ["א׳", "ב׳", "ג׳", "ד׳", "ה׳", "ו׳", "ש׳"];

const q = (o, [lat, lon] = TLV) => new URLSearchParams({ latitude: lat, longitude: lon, timezone: TZ, ...o }).toString();

async function getJson(url) {
  const r = await fetch(url);
  const d = await r.json();
  if (!r.ok || d.error) throw new Error(d.reason || `HTTP ${r.status}`);
  return d;
}

export async function fetchModels() {
  const res = await Promise.allSettled(MODELS.map(m =>
    getJson(`${API}?${q({ hourly: VARS.join(","), models: m.key, forecast_days: 4 })}`).then(d => ({ ...m, data: d }))));
  const ok = res.filter(r => r.status === "fulfilled").map(r => r.value);
  const failed = MODELS.filter((m, i) => res[i].status === "rejected").map(m => m.name);
  const status = MODELS.map((m, i) => res[i].status === "rejected"
    ? { name: m.name, ok: false, error: res[i].reason?.message || "error" }
    : { name: m.name, ok: true, missing: missingVars(pick(res[i].value.data.hourly, m.key)) });
  if (!ok.length) { const e = new Error(res[0].reason?.message || "no model answered"); e.status = status; throw e; }
  return { models: ok.map(m => ({ name: m.name, weight: m.weight, km: m.km, ...pick(m.data.hourly, m.key) })), failed, status };
}

// Variables a model left empty over the next 72 hours.
function missingVars(o) {
  return VARS.filter(v => !o[v].slice(0, 72).some(x => x != null));
}

function pick(h, key) { // single-model answers name variables plainly; tolerate the suffixed form too
  const o = { time: h.time };
  for (const v of VARS) o[v] = h[v] ?? h[`${v}_${key}`] ?? [];
  return o;
}

export async function fetchEnsemble() {
  const d = await getJson(`${ENS}?${q({ hourly: "temperature_2m", models: ENSEMBLES.map(e => e.key).join(","), forecast_days: 15 })}`);
  const keys = Object.keys(d.hourly).filter(k => k.startsWith("temperature_2m") && d.hourly[k].some(x => x != null));
  const members = keys.map(k => d.hourly[k]);
  const perModel = ENSEMBLES.map(e => ({ ...e, got: keys.filter(k => k.includes(e.match)).length }));
  return { time: d.hourly.time, members, perModel };
}

// Ensemble precipitation for the chance of rain (8 days, 122 members).
export async function fetchEnsembleRain() {
  const d = await getJson(`${ENS}?${q({ hourly: "precipitation", models: ENSEMBLES.map(e => e.key).join(","), forecast_days: 8 })}`);
  const keys = Object.keys(d.hourly).filter(k => k.startsWith("precipitation") && d.hourly[k].some(x => x != null));
  if (keys.length < 10) throw new Error("too few members");
  return { time: d.hourly.time, members: keys.map(k => d.hourly[k]) };
}

// Share of ensemble members with at least 0.5 mm in [from, to). Null when the window is not covered.
export function rainChance(er, from, to) {
  if (!er) return null;
  const idx = windowIdx(er.time, from, to);
  if (idx.length < 3) return null;
  const tot = er.members.map(m => { const v = idx.map(i => m[i]); return v.filter(x => x != null).length >= idx.length * 0.8 ? v.reduce((a, x) => a + (x || 0), 0) : null; })
    .filter(x => x !== null);
  if (tot.length < 10) return null;
  return Math.round(100 * tot.filter(x => x >= BLOCK_RAIN_MM).length / tot.length);
}
// Words for a chance; extremes are capped because ensembles are over-confident.
export function chanceText(p) {
  if (p == null) return null;
  const shown = p < 10 ? "פחות מ־10%" : p > 90 ? "מעל 90%" : `${Math.round(p / 10) * 10}%`;
  const word = p < 10 ? "לא צפוי גשם" : p < 30 ? "סיכוי נמוך לגשם" : p < 60 ? "ייתכן גשם" : "צפוי גשם";
  return { shown, word };
}

// When each model last ran, from Open-Meteo's per-model metadata (not rate-limited, CORS-enabled).
export async function fetchRuns() {
  const list = [...MODELS.map(m => [m.name, `https://api.open-meteo.com/data/${m.meta}/static/meta.json`]),
    ...ENSEMBLES.map(e => [e.name, `https://ensemble-api.open-meteo.com/data/${e.meta}/static/meta.json`])];
  const res = await Promise.allSettled(list.map(([, u]) => getJson(u)));
  return Object.fromEntries(list.map(([name], i) => [name, res[i].status === "fulfilled" ? {
    init: res[i].value.last_run_initialisation_time, avail: res[i].value.last_run_availability_time,
    every: res[i].value.update_interval_seconds || 21600 } : null]));
}

// Run freshness: "ok", "stale" (a run was skipped), or "unknown" (metadata missing or clearly not maintained).
export function runState(run, nowSec = Date.now() / 1000) {
  if (!run?.init || !run?.avail) return "unknown";
  const age = nowSec - run.avail;
  if (age > 3 * 86400) return "unknown";
  return age > run.every + 6 * 3600 ? "stale" : "ok";
}

// Sea surface temperature off Tel Aviv: on onshore nights it caps how far the coast cools.
export async function fetchSea() {
  const d = await getJson(`${MARINE}?${q({ hourly: "sea_surface_temperature", forecast_days: 4 }, SEA_POINT)}`);
  if (!d.hourly.sea_surface_temperature?.some(x => x != null)) throw new Error("no sea temperature");
  return { time: d.hourly.time, sst: d.hourly.sea_surface_temperature };
}
export function seaAt(sea, iso) {
  if (!sea) return null;
  const i = sea.time.indexOf(iso);
  const v = i >= 0 ? sea.sst[i] : sea.sst.find(x => x != null);
  return v == null ? null : r1(v);
}

// CAPE (energy available to rising air) over the sea upwind, per model.
export async function fetchCape() {
  const d = await getJson(`${API}?${q({ hourly: "cape", models: CAPE_MODELS.join(","), forecast_days: 4 }, CAPE_POINT)}`);
  const keys = Object.keys(d.hourly).filter(k => k.startsWith("cape") && d.hourly[k].some(x => x != null));
  if (!keys.length) throw new Error("no CAPE");
  const got = CAPE_MODELS.filter(m => keys.some(k => k.endsWith(m)));
  return { time: d.hourly.time, series: keys.map(k => d.hourly[k]), got, missing: CAPE_MODELS.filter(m => !got.includes(m)) };
}
const capeMedian = (cape, i) => { const v = cape.series.map(s => s[i]).filter(x => x != null).sort((a, b) => a - b); return v.length ? pct(v, 0.5) : null; };
export const capeLevel = v => { const [, label, key] = CAPE_LEVELS.find(([lo]) => v > lo); return { label, key }; };

// Chance of new cells over the next hours, in words.
export function convection(cape, nowTs = Date.now(), hours = 6) {
  const i0 = cape.time.indexOf(at(todayIL(nowTs), hourIL(nowTs)));
  if (i0 < 0) return null;
  const vals = [];
  for (let i = i0; i < Math.min(cape.time.length, i0 + hours); i++) { const m = capeMedian(cape, i); if (m !== null) vals.push(m); }
  if (!vals.length) return null;
  const peak = Math.max(...vals), lv = capeLevel(peak);
  const say = {
    low: "האוויר יציב יחסית: לא צפויים להתפתח תאי גשם חדשים, ומה שקיים יחלש בדרך.",
    mid: "יש מספיק אנרגיה לממטרים: תאים חדשים יכולים להתפתח מעל הים בדרך לעיר.",
    high: "תנאים טובים להתפתחות תאים חדשים מעל הים, חלקם עם רעמים וממטרים חזקים.",
    vhigh: "תנאים לסופות רעמים חזקות: תאים יכולים להתפתח ולהתחזק במהירות.",
  }[lv.key];
  return { ...lv, peak: Math.round(peak / 10) * 10, n: cape.series.length, text: say };
}
export function capeByBlock(cape) { // "YYYY-MM-DD|H" -> level, H in 0/6/12/18
  const out = {};
  cape.time.forEach((t, i) => {
    const hr = +t.slice(11, 13), key = `${t.slice(0, 10)}|${hr - hr % 6}`, m = capeMedian(cape, i);
    if (m !== null) out[key] = Math.max(out[key] ?? 0, m);
  });
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, capeLevel(v)]));
}

// --- time helpers: Open-Meteo returns local times like "2026-12-06T21:00" ---
export const todayIL = (ts = Date.now()) => new Date(ts).toLocaleDateString("en-CA", { timeZone: TZ });
export const hourIL = (ts = Date.now()) => +new Date(ts).toLocaleTimeString("en-GB", { hour: "2-digit", hour12: false, timeZone: TZ }).slice(0, 2);
export const addDays = (date, n) => { const [y, m, d] = date.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
const weekday = date => { const [y, m, d] = date.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); };
export const dayName = (date, today) => date === today ? "היום" : date === addDays(today, 1) ? "מחר" : date === addDays(today, 2) ? "מחרתיים" : `יום ${DAYS[weekday(date)]}`;
export const at = (date, h) => `${date}T${String(h).padStart(2, "0")}:00`;

function pct(sorted, p) {
  if (!sorted.length) return null;
  const i = (sorted.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
}
const r1 = v => v === null || v === undefined ? null : Math.round(v * 10) / 10;

// Weighted blend per hour: median first, models more than 3 degrees from it are left out.
export function blend(models, i, v = "temperature_2m") {
  const pts = models.map(m => [m[v][i], m.weight]).filter(([x]) => x !== null && x !== undefined);
  if (!pts.length) return null;
  const sorted = pts.map(p => p[0]).sort((a, b) => a - b);
  const med = pct(sorted, 0.5);
  const keep = v === "temperature_2m" ? pts.filter(([x]) => Math.abs(x - med) <= 3) : pts;
  const w = keep.reduce((s, p) => s + p[1], 0);
  return keep.reduce((s, p) => s + p[0] * p[1], 0) / w;
}

function windDir(models, idx) { // mean direction from u/v
  let u = 0, v = 0, n = 0;
  for (const m of models) for (const i of idx) {
    const s = m.wind_speed_10m[i], d = m.wind_direction_10m[i];
    if (s == null || d == null) continue;
    u += s * Math.sin(d * Math.PI / 180); v += s * Math.cos(d * Math.PI / 180); n++;
  }
  return n ? (Math.atan2(u, v) * 180 / Math.PI + 360) % 360 : null;
}

function windowIdx(time, from, to) {
  const out = [];
  time.forEach((t, i) => { if (t >= from && t < to) out.push(i); });
  return out;
}

// --- how it feels: humidity from dew point, and apparent temperature ---
// Relative humidity from temperature and dew point (Magnus formula).
export function humidity(t, td) {
  if (t == null || td == null) return null;
  const f = x => Math.exp(17.625 * x / (243.04 + x));
  return Math.min(100, 100 * f(td) / f(t));
}
// Apparent temperature (Steadman, as used by the Australian Bureau of Meteorology):
// AT = T + 0.33·e − 0.70·v − 4.00, e = vapour pressure (hPa), v = wind at 10 m (m/s).
// Unlike the wind-chill index (defined only at 10°C and below) it covers Tel Aviv's whole range.
export function apparent(t, rh, windKmh) {
  if (t == null || rh == null || windKmh == null) return null;
  const e = rh / 100 * 6.105 * Math.exp(17.27 * t / (237.7 + t));
  return t + 0.33 * e - 0.70 * (windKmh / 3.6) - 4.0;
}
const DIRS = ["צפונית", "צפון־מזרחית", "מזרחית", "דרום־מזרחית", "דרומית", "דרום־מערבית", "מערבית", "צפון־מערבית"];
export const dirName = d => d == null ? "" : DIRS[Math.round(d / 45) % 8];

// Blended conditions at one hour: temperature, humidity, wind and how it feels.
export function conditionsAt(models, i) {
  if (i < 0) return null;
  const t = blend(models, i), td = blend(models, i, "dew_point_2m"), wind = blend(models, i, "wind_speed_10m");
  const rh = humidity(t, td);
  const feels = apparent(t, rh, wind);
  return { t: r1(t), rh: rh == null ? null : Math.round(rh), wind: wind == null ? null : Math.round(wind),
    dir: dirName(windDir(models, [i])), feels: feels == null ? null : r1(feels) };
}
export function nowConditions(models, nowTs = Date.now()) {
  return conditionsAt(models, models[0].time.indexOf(at(todayIL(nowTs), hourIL(nowTs))));
}

// One extreme (min or max) over a window, from the blend, from each model, and from each ensemble member.
function extreme(models, ens, from, to, kind) {
  const time = models[0].time;
  const idx = windowIdx(time, from, to);
  if (idx.length < 3) return null;
  const f = kind === "min" ? Math.min : Math.max;
  let best = null, bestT = null;
  for (const i of idx) {
    const b = blend(models, i);
    if (b === null) continue;
    if (best === null || (kind === "min" ? b < best : b > best)) { best = b; bestT = time[i]; }
  }
  const perModel = models.map(m => {
    const vals = idx.map(i => m.temperature_2m[i]).filter(x => x != null);
    return vals.length ? f(...vals) : null;
  }).filter(x => x !== null);
  let ensP = null;
  if (ens) {
    const eidx = windowIdx(ens.time, from, to);
    const per = ens.members.map(s => { const v = eidx.map(i => s[i]).filter(x => x != null); return v.length >= eidx.length * 0.8 ? f(...v) : null; })
      .filter(x => x !== null).sort((a, b) => a - b);
    if (per.length >= 10) ensP = [r1(pct(per, 0.1)), r1(pct(per, 0.9)), per.length];
  }
  const width = ensP ? ensP[1] - ensP[0] : Math.max(...perModel) - Math.min(...perModel);
  return {
    value: Math.round(best), exact: r1(best), at: bestT?.slice(11, 16), atISO: bestT,
    models: [r1(Math.min(...perModel)), r1(Math.max(...perModel))], ens: ensP,
    confidence: width <= 2 ? "גבוה" : width <= 4 ? "בינוני" : "נמוך", width: r1(width), idx,
    cond: conditionsAt(models, time.indexOf(bestT)),
  };
}

function drivers(models, idx, kind, ext, sea = null) {
  const mean = v => { const a = []; for (const m of models) for (const i of idx) if (m[v][i] != null) a.push(m[v][i]); return a.length ? a.reduce((s, x) => s + x, 0) / a.length : null; };
  const cloud = mean("cloud_cover"), wind = mean("wind_speed_10m");
  const rain = models.length ? models.map(m => idx.reduce((s, i) => s + (m.precipitation[i] || 0), 0)).sort((a, b) => a - b)[Math.floor(models.length / 2)] : 0;
  const dir = windDir(models, idx);
  const out = [];
  if (kind === "min") {
    if (cloud !== null && cloud < 30 && wind !== null && wind < 10) out.push("שמיים בהירים ורוח חלשה: תנאים לקירור חזק בלילה.");
    else if (cloud !== null && cloud > 70) out.push(`עננות של כ־${Math.round(cloud)}%: העננים שומרים על החום ומונעים קירור חזק.`);
    else if (cloud !== null) out.push(`עננות חלקית (כ־${Math.round(cloud)}%).`);
    if (wind !== null && wind >= 18) out.push(`רוח ערה (כ־${Math.round(wind)} קמ״ש) מערבבת את האוויר ומונעת קירור חזק ליד הקרקע.`);
    const di = ext ? models[0].time.indexOf(ext.atISO) : -1;
    const dew = di >= 0 ? blend(models, di, "dew_point_2m") : null;
    const sst = ext ? seaAt(sea, ext.atISO) : null;
    if (dir !== null && wind !== null && wind >= 8 && dir >= 200 && dir < 340) {
      out.push(sst !== null ? `רוח מהים, והים חם (כ־${Math.round(sst)}°): האוויר שמגיע לחוף התחמם מעל הים, ולכן העיר לא תתקרר הרבה.`
        : "רוח מהים: האוויר שמגיע לחוף התחמם מעל הים, ולכן העיר לא תתקרר הרבה.");
      if (sst !== null && ext && sst - ext.exact >= 8) out.push("המינימום של המודלים נמוך מאוד ביחס לים. עם רוח מהים, ייתכן שהם מגזימים בקירור ברצועת החוף.");
    } else if (dir !== null && dir >= 45 && dir < 160) {
      out.push("רוח יבשתית: האוויר מגיע מהיבשה הקרירה, ולכן בשכונות הצמודות לים יהיה מעט חם יותר.");
    }
    if (dew !== null && ext && ext.exact - dew <= 3) out.push(`נקודת הטל כ־${Math.round(dew)}°: באוויר לח כזה הטמפרטורה מתקשה לרדת הרבה מתחתיה.`);
  } else {
    if (dir !== null && wind !== null && wind >= 6) {
      if (dir >= 45 && dir < 160) out.push("רוח מזרחית מהיבשה: אוויר יבש, יום חמים יחסית ולילה קריר יותר.");
      else if (dir >= 200 && dir < 320) out.push("רוח מערבית מהים: הים ממתן את הטמפרטורה והלחות גבוהה.");
      else if (dir >= 320 || dir < 45) out.push("רוח צפונית: אוויר קריר יחסית.");
      else out.push("רוח דרומית.");
    }
    if (cloud !== null && cloud > 70) out.push(`עננות של כ־${Math.round(cloud)}% תגביל את החימום של השמש.`);
    else if (cloud !== null && cloud < 25) out.push("שמיים בהירים ברובם: השמש תחמם היטב.");
  }
  if (rain >= 1) out.push(`צפוי גשם (כ־${Math.round(rain)} מ״מ לפי המודל האמצעי), שמקרר את האוויר.`);
  return out;
}

function skyMean(models, from, to) {
  const idx = windowIdx(models[0].time, from, to);
  const v = idx.map(i => blend(models, i, "cloud_cover")).filter(x => x != null);
  return v.length ? Math.round(v.reduce((a, x) => a + x, 0) / v.length) : null;
}
const WIND_KEY = "wind_speed_10m";
export function windMax(models, from, to) {
  const v = windowIdx(models[0].time, from, to).map(i => blend(models, i, WIND_KEY)).filter(x => x != null);
  return v.length ? Math.round(Math.max(...v)) : null;
}

// Cards for tonight, tomorrow and the day after.
export function temperaturePeriods(models, ens, nowTs = Date.now(), sea = null) {
  const today = todayIL(nowTs), h = hourIL(nowTs);
  const nowStr = at(today, h);
  const d1 = addDays(today, 1), d2 = addDays(today, 2);
  const cards = [];
  const card = (title, sub, from, to, kind, win) => {
    const e = extreme(models, ens, from, to, kind);
    if (e) cards.push({ title, sub, kind, ...e, win, sky: skyMean(models, win[0], win[1]), drivers: drivers(models, e.idx, kind, e, sea) });
  };
  if (h < 15) card("היום", "המקסימום עד הערב", nowStr, at(today, 18), "max", [nowStr, at(today, 18)]);
  const nightFrom = h < 18 ? at(today, 18) : (h < 23 ? at(today, h + 1) : at(d1, 0));
  card(h < 18 ? "הערב והלילה" : "הלילה", "המינימום עד הבוקר", nightFrom, at(d1, 9), "min", [h < 15 ? at(today, 18) : nowStr, at(d1, 7)]);
  for (const [date, title] of [[d1, "מחר"], [d2, "מחרתיים"]]) {
    const hi = extreme(models, ens, at(date, 9), at(date, 18), "max");
    const lo = extreme(models, ens, at(date, 18), at(addDays(date, 1), 9), "min");
    if (!hi) continue;
    const nightDrv = lo ? drivers(models, lo.idx, "min", lo, sea).filter(d => /^(רוח מהים|רוח יבשתית|המינימום של המודלים)/.test(d)).map(d => "בלילה: " + d) : [];
    cards.push({ title, sub: `יום ${DAYS[weekday(date)]}`, kind: "day", ...hi, night: lo,
      win: [at(date, 7), at(addDays(date, 1), 0)], sky: skyMean(models, at(date, 7), at(date, 18)), drivers: [...drivers(models, hi.idx, "max", hi), ...nightDrv] });
  }
  return cards.map(({ idx, night, ...c }) => ({ ...c, night: night ? (({ idx, ...n }) => n)(night) : null }));
}

// Hourly series for the 72-hour temperature chart.
export function temperatureSeries(models, ens, nowTs = Date.now()) {
  const time = models[0].time;
  const start = at(todayIL(nowTs), hourIL(nowTs));
  const i0 = Math.max(0, time.indexOf(start));
  const out = [];
  for (let i = i0; i < Math.min(time.length, i0 + 72); i++) {
    const vals = models.map(m => m.temperature_2m[i]).filter(x => x != null);
    let p10 = null, p90 = null;
    if (ens) {
      const j = ens.time.indexOf(time[i]);
      const e = j >= 0 ? ens.members.map(s => s[j]).filter(x => x != null).sort((a, b) => a - b) : [];
      if (e.length >= 10) { p10 = r1(pct(e, 0.1)); p90 = r1(pct(e, 0.9)); }
    }
    out.push({ t: time[i], blend: r1(blend(models, i)), lo: r1(Math.min(...vals)), hi: r1(Math.max(...vals)), p10, p90, feels: conditionsAt(models, i)?.feels ?? null });
  }
  return out;
}

// 15-day daily max/min from the ensemble, against the 1991-2020 normal.
export function trend(ens, climo, nowTs = Date.now()) {
  const today = todayIL(nowTs);
  const days = [];
  for (let k = 0; k < 15; k++) {
    const date = addDays(today, k);
    const idx = windowIdx(ens.time, at(date, 0), at(addDays(date, 1), 0));
    if (idx.length < 20) continue;
    const mx = [], mn = [];
    for (const s of ens.members) {
      const v = idx.map(i => s[i]).filter(x => x != null);
      if (v.length >= 20) { mx.push(Math.max(...v)); mn.push(Math.min(...v)); }
    }
    if (mx.length < 10) continue;
    mx.sort((a, b) => a - b); mn.sort((a, b) => a - b);
    const norm = climo?.[date.slice(5)] || null;
    days.push({ date, label: dayName(date, today), dow: SHORT[weekday(date)],
      max: [r1(pct(mx, 0.1)), r1(pct(mx, 0.5)), r1(pct(mx, 0.9))], min: [r1(pct(mn, 0.1)), r1(pct(mn, 0.5)), r1(pct(mn, 0.9))],
      normal: norm, n: mx.length });
  }
  let text = [];
  const mid = days.slice(3, 10).filter(d => d.normal);
  if (mid.length >= 3) {
    const a = mid.reduce((s, d) => s + d.max[1] - d.normal[0], 0) / mid.length;
    text.push(Math.abs(a) < 1 ? "בימים 4–10 הטמפרטורות קרובות לממוצע הרב־שנתי לעונה."
      : `בימים 4–10 צפוי ${a > 0 ? "חם" : "קר"} מהממוצע לעונה בכ־${Math.round(Math.abs(a))}° בשעות היום.`);
  }
  if (days.length >= 8) {
    const avg = arr => arr.reduce((s, d) => s + d.max[1], 0) / arr.length;
    const diff = avg(days.slice(5, 10)) - avg(days.slice(0, 3));
    text.push(diff > 1.5 ? `מגמת התחממות: המקסימום עולה בכ־${Math.round(diff)}° במהלך השבוע הקרוב.`
      : diff < -1.5 ? `מגמת התקררות: המקסימום יורד בכ־${Math.round(-diff)}° במהלך השבוע הקרוב.`
      : "אין מגמה ברורה של התחממות או התקררות בשבוע הקרוב.");
  }
  const late = days.find((d, i) => i >= 9);
  if (late) text.push(`מעבר ל־10 ימים הטווח בין תרחישי האנסמבל מגיע לכ־${Math.round(late.max[2] - late.max[0])}°, ולכן זו רק מגמה.`);
  return { days, text };
}

// --- 72-hour rain comparison ---
const PARTS = { 0: "בלילה", 6: "בבוקר", 12: "בצהריים", 18: "בערב" };
function blockLabel(date, hour, today) {
  const d = dayName(date, today);
  return d.startsWith("יום") ? `ב${d} ${PARTS[hour]}` : `${d} ${PARTS[hour]}`;
}

// Consecutive 6-hour blocks -> "מהיום בערב עד מחר בצהריים".
function ranges(blocks, today) {
  const runs = [];
  for (const b of blocks) {
    const last = runs.at(-1)?.at(-1);
    const next = last && (last[1] === 18 ? [addDays(last[0], 1), 0] : [last[0], last[1] + 6]);
    if (next && next[0] === b[0] && next[1] === b[1]) runs.at(-1).push(b); else runs.push([b]);
  }
  return runs.map(r => {
    const [a, z] = [r[0], r.at(-1)];
    const da = dayName(a[0], today), dz = dayName(z[0], today);
    const pa = PARTS[a[1]].slice(1), pz = PARTS[z[1]].slice(1);
    if (r.length === 1) return blockLabel(a[0], a[1], today);
    if (a[0] === z[0]) return `${da.startsWith("יום") ? "ב" : ""}${da}, מה${pa} עד ה${pz}`;
    return `מ${da} ב${pa} עד ${dz} ב${pz}`;
  });
}

export function rainCompare(models, nowTs = Date.now()) {
  const today = todayIL(nowTs);
  const sel = RAIN_MODELS.map(n => models.find(m => m.name === n)).filter(Boolean);
  if (!sel.length) return null;
  const time = sel[0].time;
  const i0 = Math.max(0, time.indexOf(at(today, hourIL(nowTs))));
  const idx = [...Array(Math.min(72, time.length - i0)).keys()].map(k => i0 + k);
  const series = sel.map(m => {
    let tot = 0;
    const cum = idx.map(i => (tot += m.precipitation[i] || 0, r1(tot)));
    return { name: m.name, cum, total: r1(tot) };
  });
  const blocks = new Map();
  for (const i of idx) {
    const t = time[i], hr = +t.slice(11, 13), key = `${t.slice(0, 10)}|${hr - hr % 6}`;
    if (!blocks.has(key)) blocks.set(key, Object.fromEntries(sel.map(m => [m.name, 0])));
    const b = blocks.get(key);
    for (const m of sel) b[m.name] += m.precipitation[i] || 0;
  }
  const out = [], wet = [], open = [];
  for (const [key, mm0] of blocks) {
    const [date, hr] = key.split("|");
    const mm = Object.fromEntries(Object.entries(mm0).map(([k, v]) => [k, r1(v)]));
    const vals = Object.values(mm), nWet = vals.filter(v => v >= BLOCK_RAIN_MM).length;
    const state = nWet === vals.length ? "wet" : nWet === 0 ? "dry" : "open";
    const label = blockLabel(date, +hr, today);
    out.push({ key, label, mm, state });
    if (state === "wet") wet.push([date, +hr]);
    if (state === "open") open.push(`${label} (${nWet} מתוך ${vals.length} מודלים, ${Math.min(...vals)}–${Math.max(...vals)} מ״מ)`);
  }
  return {
    times: idx.map(i => time[i]), series, blocks: out,
    agree: wet.length ? "כל המודלים צופים גשם " + joinHe(ranges(wet, today)) + "." : "אין חלון אחד שבו כל המודלים מסכימים על גשם.",
    open: open.length ? "עדיין פתוח: " + joinHe(open.slice(0, 3)) + "." : "אין מחלוקת משמעותית בין המודלים ב־72 השעות הקרובות.",
  };
}
