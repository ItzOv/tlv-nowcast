import { CLASSES } from "./config.js";
import * as NC from "./nowcast.js";
import * as F from "./forecast.js";
import { drawMap } from "./map.js";
import * as S from "./simple.js";
import { hhmm, summarizeZone, zoneLine, headline, motionLine } from "./words.js";

const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const COL = { light: "var(--c-light)", moderate: "var(--c-moderate)", heavy: "var(--c-heavy)", vheavy: "var(--c-vheavy)" };
const MODEL_COL = { "ECMWF": "#0b6fa4", "ICON-EU": "#17a985", "GFS": "#e07b00", "AIFS": "#7a8a96" };
const state = { lut: null, climo: null, radar: null, models: null, ens: null, sea: null, cape: null, er: null, st: {} };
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
    state.st.radar = { n: frames.length, latest: latest.time };
    $("title").textContent = title;
    state.radar.sub = sub;
    updateSub();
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
    state.st.radar = { error: e.message };
  }
  renderStatus();
}

function cell(s) {
  if (s.p === null) return '<i title="מחוץ לטווח המכ״ם" style="opacity:.4"></i>';
  const it = NC.intensity(s.dbz);
  if (s.p < 0.3 || !it) return `<i title="${hhmm(s.t)}"></i>`;
  return `<i title="${hhmm(s.t)} · ${Math.round(s.p * 100)}%" style="background:${COL[it.key]};opacity:${s.p >= 0.6 ? 1 : .45}"></i>`;
}

// ---------- models ----------
async function runModels() {
  const [m, e, sea, cape, runs, er] = await Promise.allSettled([F.fetchModels(), F.fetchEnsemble(), F.fetchSea(), F.fetchCape(), F.fetchRuns(), F.fetchEnsembleRain()]);
  state.er = er.status === "fulfilled" ? er.value : null;
  state.st.er = state.er ? { n: state.er.members.length } : { error: er.reason?.message };
  state.st.runs = runs.status === "fulfilled" ? runs.value : {};
  state.models = m.status === "fulfilled" ? m.value : null;
  state.ens = e.status === "fulfilled" ? e.value : null;
  state.sea = sea.status === "fulfilled" ? sea.value : null;
  state.cape = cape.status === "fulfilled" ? cape.value : null;
  state.st.models = m.status === "fulfilled" ? m.value.status : (m.reason?.status || [{ name: "כל המודלים", ok: false, error: m.reason?.message }]);
  state.st.ens = state.ens ? state.ens.perModel : { error: e.reason?.message };
  state.st.sea = state.sea ? { sst: F.seaAt(state.sea, null) } : { error: sea.reason?.message };
  state.st.cape = state.cape ? { got: state.cape.got, missing: state.cape.missing } : { error: cape.reason?.message };
  state.st.checked = Date.now() / 1000;
  renderStatus();
  renderDev();
  if (!state.models) {
    $("cards").innerHTML = `<p class="err">המודלים לא זמינים כרגע (${esc(m.reason?.message)}). ננסה שוב בעוד שעה.</p>`;
    $("scards").innerHTML = `<p class="err">התחזית לא זמינה כרגע. ננסה שוב בעוד שעה.</p>`;
    $("agree").innerHTML = `<span class="err">המודלים לא זמינים כרגע.</span>`;
  } else {
    renderTemp();
    renderRain();
  }
  if (state.ens) renderTrend();
  else $("ttext").innerHTML = `<li class="err">האנסמבל לא זמין כרגע (${esc(e.reason?.message)}).</li>`;
}

function renderDev() {
  const el = $("dev"), c = state.cape && F.convection(state.cape);
  el.hidden = !c;
  if (c) el.innerHTML = `<b>גשם חדש שהמכ״ם עוד לא רואה:</b> <span class="lv lv-${c.key}">סיכוי ${esc(c.label)}</span> ${esc(c.text)}`;
  $("devx").textContent = c ? `CAPE מעל הים בשש השעות הקרובות: עד כ־${c.peak} J/kg, לפי ${c.n} מודלים (רמה: ${c.label}).` : "";
}

// "מרגיש כמו 11° · רוח מערבית 20 קמ״ש · לחות 70%"
function feelLine(k, prefix = "") {
  if (!k || k.feels == null) return "";
  const parts = [`${prefix ? prefix + " " : ""}מרגיש כמו <b>${Math.round(k.feels)}°</b>`];
  if (k.wind != null) parts.push(`רוח ${esc(k.dir)} ${k.wind} קמ״ש`);
  if (k.rh != null) parts.push(`לחות ${k.rh}%`);
  return `<p class="feel">${parts.join(" · ")}</p>`;
}
function feelWord(k) {
  const d = Math.round(k.feels) - Math.round(k.t), why = k.wind >= 12 ? ", בגלל הרוח" : k.rh != null && k.rh < 40 ? ", בגלל האוויר היבש" : "";
  return d <= -4 ? `מרגיש קר בהרבה מהמדחום${why}` : d <= -2 ? `מרגיש קר יותר מהמדחום${why}` : d >= 2 ? "מרגיש חם יותר מהמדחום, בגלל הלחות" : "מרגיש בערך כמו המדחום";
}
// Chance of rain over the next six hours, with the end time spelled out.
function sixHours() {
  const h = F.hourIL(), d = F.todayIL();
  const from = F.at(d, h), to = h + 6 <= 23 ? F.at(d, h + 6) : F.at(F.addDays(d, 1), h + 6 - 24);
  const p = F.rainChance(state.er, from, to);
  return p == null ? null : { p, c: F.chanceText(p), until: to.slice(11, 16) };
}
function nowChance() {
  const x = sixHours();
  return x ? `סיכוי לגשם עד ${x.until}: ${x.c.shown}<br>` : "";
}
// Radar says the next two hours; when it is dry there but the models expect rain later, say so.
function updateSub() {
  if (!state.radar) return;
  let sub = state.radar.sub || "";
  const dry = state.radar.zsum.every(([, z]) => z.state === "dry"), x = sixHours();
  if (dry && x && x.p >= 30) sub = `${x.p >= 60 ? "אבל בהמשך צפוי גשם" : "בהמשך ייתכן גשם"}: סיכוי ${x.c.shown} עד ${x.until}.`;
  $("sub").textContent = sub;
}
function renderNow(models) {
  const k = F.nowConditions(models), el = $("nowc");
  el.hidden = !k || k.t == null;
  if (el.hidden) return;
  el.innerHTML = `<div class="now-t"><span class="lbl">טמפרטורה</span><span class="v">${Math.round(k.t)}°</span></div>` +
    (k.feels != null ? `<div class="now-t"><span class="lbl">מרגיש כמו</span><span class="v feelv">${Math.round(k.feels)}°</span></div>` : "") +
    `<div class="now-d">${k.feels != null ? `<b>${esc(feelWord(k))}.</b><br>` : ""}${nowChance()}${k.wind != null ? `רוח ${esc(k.dir)} ${k.wind} קמ״ש` : ""}${k.rh != null ? ` · לחות ${k.rh}%` : ""}<br><span class="note">לפי המודלים לשעה הנוכחית, לא מדידה</span></div>`;
}

function renderSimple(cards, models) {
  $("scards").innerHTML = cards.map(c => S.simpleCard(c, models, state.er)).map(c => {
    const temps = [c.hi != null ? `<span class="hi">${c.hi}°</span>` : "", c.lo != null ? `<span class="lo">${c.lo}°</span>` : ""].filter(Boolean);
    const say = c.hi != null && c.lo != null ? `מקסימום ${c.hi} מעלות, בלילה ${c.lo} מעלות` : c.lo != null ? `מינימום ${c.lo} מעלות` : `מקסימום ${c.hi} מעלות`;
    return `<article class="sc" aria-label="${esc(c.title)}"><h3>${esc(c.title)}</h3><div class="s">${esc(c.sub)}</div>
      <div class="row"><span class="ic" aria-hidden="true">${c.icon}</span><div><div class="temps" aria-label="${esc(say)}">${temps.join(" <small aria-hidden=\"true\">/</small> ")}</div><div class="sky">${esc(c.word)}</div></div></div>
      ${c.feels != null ? `<p>מרגיש כמו <b>${Math.round(c.feels)}°</b>${c.feelsNight != null ? `, ובלילה <b>${Math.round(c.feelsNight)}°</b>` : ""}</p>` : ""}
      ${c.chance ? `<p class="ch">${esc(c.chance.word)} · ${esc(c.chance.shown)}</p>` : ""}
      <p class="s">${esc(S.certainText(c.certain))}</p>
      <ul>${c.tips.map(t => `<li>${esc(t)}</li>`).join("")}</ul></article>`;
  }).join("");
}

function renderTemp() {
  const { models, failed } = state.models;
  renderNow(models);
  updateSub();
  const cards = F.temperaturePeriods(models, state.ens, Date.now(), state.sea);
  renderSimple(cards, models);
  const sst = F.seaAt(state.sea, null);
  $("sea").hidden = sst === null;
  if (sst !== null) $("sea").textContent = `טמפרטורת הים מול תל אביב: ${sst}°.`;
  const rng = c => `טווח המודלים ${c.models[0]}°–${c.models[1]}°` + (c.ens ? ` · אנסמבל ${c.ens[0]}°–${c.ens[1]}°` : "");
  $("cards").innerHTML = cards.map(c => {
    const big = c.kind === "max" ? `<span class="hi">${c.value}°</span>`
      : c.kind === "min" ? `<span class="lo">${c.value}°</span>`
      : `<span class="hi">${c.value}°</span>${c.night ? ` <small>לילה</small> <span class="lo">${c.night.value}°</span>` : ""}`;
    const when = c.kind === "min" ? `בסביבות ${c.at}` : c.kind === "max" ? `בסביבות ${c.at}` : `מקסימום בסביבות ${c.at}`;
    return `<div class="card"><h3>${esc(c.title)}</h3><div class="s">${esc(c.sub)}</div>
      <div class="big">${big}</div>
      <p class="range">${when}</p>${feelLine(c.cond, c.kind === "day" ? "באותה שעה" : "")}${c.night ? feelLine(c.night.cond, "בלילה") : ""}<p class="range">${rng(c)}</p>
      <span class="conf c-${c.confidence}">ביטחון ${c.confidence}</span>
      <ul>${c.drivers.map(d => `<li>${esc(d)}</li>`).join("")}</ul></div>`;
  }).join("") + (failed.length ? `<p class="note">לא ענו כרגע: ${esc(failed.join(", "))}. החישוב נעשה בלעדיהם.</p>` : "");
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
  const shade = v => v >= 5 ? "#0b6fa4;color:#fff" : v >= 0.5 ? "var(--c-light);color:#0d1b26" : "transparent";
  const cb = state.cape ? F.capeByBlock(state.cape) : null;
  const badge = { wet: '<span class="badge b-wet">גשם</span>', open: '<span class="badge b-open">פתוח</span>', dry: '<span class="badge b-dry">יבש</span>' };
  $("blocks").innerHTML = `<thead><tr><th>מתי</th>${names.map(n => `<th style="text-align:center">${esc(n)}</th>`).join("")}<th>הסכמה</th>${cb ? "<th>תאים</th>" : ""}</tr></thead><tbody>` +
    r.blocks.map(b => `<tr><td>${esc(b.label)}</td>${names.map(n => `<td class="n" style="background:${shade(b.mm[n])}">${b.mm[n]}</td>`).join("")}<td>${badge[b.state]}</td>${cb ? `<td>${cb[b.key] ? `<span class="lv lv-${cb[b.key].key}">${esc(cb[b.key].label)}</span>` : ""}</td>` : ""}</tr>`).join("") + "</tbody>";
  charts.r = () => drawRain(r);
  charts.r();
}

function renderTrend() {
  const t = F.trend(state.ens, state.climo);
  $("week").innerHTML = S.week(t.days, state.er).map(d => `<li><span class="d">${esc(d.label === "מחר" || d.label === "מחרתיים" ? d.label : d.label.replace("יום ", ""))}</span>
    <span aria-hidden="true">${d.icon}</span><span class="c">${!d.chance ? "" : d.chance.word === "לא צפוי גשם" ? "יבש" : `${esc(d.chance.word)} (${esc(d.chance.shown)})`}</span>
    <span class="t"><span class="hi">${d.hi}°</span> / <span class="lo">${d.lo}°</span></span></li>`).join("") || "<li>אין מספיק נתונים.</li>";
  $("ttext").innerHTML = t.text.map(x => `<li>${esc(x)}</li>`).join("") || "<li>אין מספיק נתונים.</li>";
  charts.tr = () => drawTrend(t.days);
  charts.tr();
}

// ---------- data status ----------
const VAR_HE = { temperature_2m: "טמפרטורה", dew_point_2m: "נקודת טל", cloud_cover: "עננות", wind_speed_10m: "מהירות רוח", wind_direction_10m: "כיוון רוח", precipitation: "משקעים" };
const CAPE_HE = { ecmwf_ifs: "ECMWF", icon_seamless: "ICON", gfs_seamless: "GFS", ukmo_global_deterministic_10km: "UKMO", meteofrance_arpege_europe: "ARPEGE" };
const errHe = m => /limit exceeded|429|Too Many/i.test(m || "") ? "חסום זמנית: מוצתה המכסה היומית של Open‑Meteo מהרשת הזו"
  : /Failed to fetch|NetworkError|Load failed/i.test(m || "") ? "אין חיבור למקור" : (m || "שגיאה");
function runText(run) {
  const k = F.runState(run);
  if (k === "unknown") return [k, "זמן הריצה לא מתפרסם"];
  const z = new Date(run.init * 1000).toISOString().slice(11, 13);
  const when = F.todayIL(run.init * 1000) === F.todayIL() ? "" : "אתמול, ";
  const hours = Math.round((Date.now() / 1000 - run.avail) / 3600);
  return [k, `ריצת ${z}Z (${when}${hhmm(run.init)} שעון ישראל), פורסמה ב־${hhmm(run.avail)}` + (k === "stale" ? ` · לא התעדכן ${hours} שעות` : "")];
}
function renderStatus() {
  const st = state.st, rows = [], gaps = [], runs = st.runs || {};
  const row = (src, what, level, detail) => {
    rows.push(`<tr><td><b>${esc(src)}</b></td><td>${esc(what)}</td><td class="st-${level}">${{ ok: "✓ תקין", part: "◐ חלקי", bad: "✗ חסר" }[level]}</td><td>${esc(detail)}</td></tr>`);
    if (level !== "ok") gaps.push(src);
  };
  const ago = t => Math.round((Date.now() / 1000 - t) / 60);
  if (st.radar) {
    if (st.radar.error) row("RainViewer", "מכ״ם", "bad", errHe(st.radar.error));
    else {
      const age = ago(st.radar.latest), lvl = st.radar.n >= 5 && age <= 30 ? "ok" : "part";
      row("RainViewer", "מכ״ם", lvl, `${st.radar.n} מתוך 7 תמונות · האחרונה מ־${hhmm(st.radar.latest)} (לפני ${age} דק׳)`);
    }
  }
  if (st.models) for (const m of st.models) {
    const [rk, rt] = runText(runs[m.name]);
    if (!m.ok) row(m.name, "מודל", "bad", errHe(m.error));
    else if (m.missing.length) row(m.name, "מודל", "part", `${rt} · חסר: ${m.missing.map(v => VAR_HE[v]).join(", ")}`);
    else row(m.name, "מודל", rk === "stale" ? "part" : "ok", `${rt} · כל 6 הפרמטרים`);
  }
  if (st.ens) {
    if (st.ens.error) row("אנסמבל", "טמפרטורה ל־15 יום", "bad", errHe(st.ens.error));
    else for (const e of st.ens) {
      const [rk, rt] = runText(runs[e.name]);
      row(e.name, "אנסמבל", e.got >= e.expect ? (rk === "stale" ? "part" : "ok") : e.got ? "part" : "bad", `${rt} · ${e.got} מתוך ${e.expect} תרחישים`);
    }
  }
  if (st.er) row("סיכוי לגשם", "אנסמבל משקעים", st.er.error ? "bad" : st.er.n >= 100 ? "ok" : "part", st.er.error ? errHe(st.er.error) : `${st.er.n} מתוך 122 תרחישים`);
  if (st.cape) {
    if (st.cape.error) row("CAPE", "התפתחות תאים", "bad", errHe(st.cape.error));
    else row("CAPE", "התפתחות תאים", st.cape.missing.length ? "part" : "ok",
      `${st.cape.got.length} מתוך 5 מודלים` + (st.cape.missing.length ? ` · חסר: ${st.cape.missing.map(k => CAPE_HE[k]).join(", ")}` : ""));
  }
  if (st.sea) row("ים", "טמפרטורת פני הים", st.sea.error ? "bad" : "ok", st.sea.error ? errHe(st.sea.error) : `${st.sea.sst}°`);
  row("ERA5‑Land", "ממוצע רב־שנתי", state.climo ? "ok" : "bad", state.climo ? "1991–2020" : "לא נטען");
  $("stab").innerHTML = `<thead><tr><th>מקור</th><th>מה</th><th>מצב</th><th>פירוט</th></tr></thead><tbody>${rows.join("")}</tbody>`;
  if (!st.models || !st.radar) return; // wait for both before the summary line
  const when = st.checked ? ` · נבדק ב־${hhmm(st.checked)}` : "";
  $("health").innerHTML = gaps.length
    ? `<a href="#status">⚠ חלק מהנתונים חסרים כרגע, והתחזית פחות מדויקת${when}</a>`
    : `<a href="#status">✓ הנתונים עדכניים${when}</a>`;
  $("status-sum").innerHTML = gaps.length
    ? `${rows.length - gaps.length} מתוך ${rows.length} מקורות תקינים. חסר או חלקי: ${gaps.map(g => `<bdi>${esc(g)}</bdi>`).join(", ")}.`
    : `כל ${rows.length} המקורות ענו במלואם.`;
}

// ---------- charts ----------
function frame(svg, pad = { l: 34, r: 10, t: 14, b: 26 }) {
  if (!svg.clientWidth) return null; // inside a closed "behind the scenes" section: drawn when opened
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
  const f = frame(svg); if (!f) return;
  const all = s.flatMap(p => [p.lo, p.hi, p.p10, p.p90, p.blend, p.feels]).filter(v => v !== null);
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
  const fl = s.map((p, i) => [i, p.feels]).filter(([, v]) => v !== null);
  if (fl.length > 2) g += poly(fl.map(([i, v]) => [X(i), Y(v)]), 'stroke="var(--cold)" stroke-width="2" stroke-dasharray="6 4"');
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
  const svg = $("rchart"); const f = frame(svg); if (!f) return;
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
  const f = frame(svg, { l: 34, r: 10, t: 14, b: 40 }); if (!f) return;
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

// "מצב מתקדם": opens every behind-the-scenes section, remembered for the next visit.
function setMode(expert) {
  $("mode").setAttribute("aria-pressed", String(expert));
  document.querySelectorAll("details.deep").forEach(d => { d.open = expert; });
  try { localStorage.setItem("tlv-mode", expert ? "expert" : "simple"); } catch {}
}
$("mode").addEventListener("click", () => setMode($("mode").getAttribute("aria-pressed") !== "true"));
document.querySelectorAll("details.deep").forEach(d => d.addEventListener("toggle", () => {
  if (d.open) requestAnimationFrame(() => { Object.values(charts).forEach(fn => fn()); if (state.radar) drawMap($("map"), state.radar.latest.dbz, state.radar.motion); });
}));
try { if (localStorage.getItem("tlv-mode") === "expert") setMode(true); } catch {}

async function start() {
  try { state.climo = await (await fetch("data/climo.json")).json(); } catch { state.climo = null; }
  runModels();
  await runRadar();
}
start();
setInterval(runRadar, 10 * 60 * 1000);
setInterval(runModels, 60 * 60 * 1000);
