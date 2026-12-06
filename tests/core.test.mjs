import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as NC from "../web/js/nowcast.js";
import * as F from "../web/js/forecast.js";
import { headline, summarizeZone } from "../web/js/words.js";

const LUT = JSON.parse(readFileSync(new URL("../web/js/rv_lut.json", import.meta.url)));

function blobs(centers, r = 6, shift = [0, 0]) {
  const dbz = new Int8Array(NC.SIZE * NC.SIZE).fill(NC.NONE);
  for (const [cy, cx] of centers) {
    const y0 = cy + shift[0], x0 = cx + shift[1];
    for (let y = y0 - r; y <= y0 + r; y++) for (let x = x0 - r; x <= x0 + r; x++) {
      if ((y - y0) ** 2 + (x - x0) ** 2 <= r * r && y >= 0 && x >= 0 && y < NC.SIZE && x < NC.SIZE) dbz[y * NC.SIZE + x] = 30;
    }
  }
  return dbz;
}

function field(seed = 3) {
  let s = seed;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const [cx, cy] = NC.toPx(32.08, 34.78);
  return Array.from({ length: 60 }, () => [Math.round(cy - 220 + rnd() * 440), Math.round(cx - 220 + rnd() * 440)]);
}

test("decode maps opaque colours to dBZ and translucent ones below the rain threshold", () => {
  const [k, v] = Object.entries(LUT).find(([, d]) => d === 30);
  const n = +k;
  const rgba = new Uint8ClampedArray([n >> 16, (n >> 8) & 255, n & 255, 255, 200, 190, 130, 140, 0, 0, 0, 0, (n >> 16) + 1, (n >> 8) & 255, n & 255, 255]);
  const out = NC.decode(rgba, LUT);
  assert.deepEqual([...out], [v, 5, NC.NONE, v]);
});

test("motion: cells moving east at 1.2 px/min are measured as east", () => {
  const c = field();
  const t0 = 1_800_000_000;
  const frames = [0, 10, 20, 30, 40].map(m => ({ time: t0 + m * 60, dbz: blobs(c, 6, [0, Math.round(1.2 * m)]) }));
  const mv = NC.measureMotion(frames);
  assert.ok(mv, "motion found");
  assert.ok(Math.abs(mv.vx - 1.2) < 0.15, `vx ${mv.vx}`);
  assert.ok(Math.abs(mv.vy) < 0.15, `vy ${mv.vy}`);
  assert.ok(mv.bearing > 80 && mv.bearing < 100);
});

test("outlook: a cell 20 km west of the centre reaches it after ~30 minutes at 40 km/h", () => {
  const kmpp = NC.kmPerPx();
  const [cx, cy] = NC.toPx(32.078, 34.775);
  const dbz = blobs([[Math.round(cy), Math.round(cx - 20 / kmpp)]], Math.round(3 / kmpp));
  const vx = 40 / 60 / kmpp;
  const t0 = 1_800_000_000;
  const out = NC.zoneOutlook(dbz, t0, { vx, vy: 0 }, t0);
  const center = out.find(z => z.id === "center");
  const first = center.steps.find(s => s.p >= 0.3);
  assert.ok(first, "rain reaches the centre");
  const lead = (first.t - t0) / 60;
  assert.ok(lead >= 15 && lead <= 30, `lead ${lead}`);
  const s = summarizeZone(center, t0);
  assert.equal(s.state, "soon");
});

test("headline says 'בכל העיר' when every zone has rain now", () => {
  const t = 1_800_000_000;
  const zs = ["a", "b"].map(n => [{ name: n }, { state: "now", end: t + 600, start: t, word: "צפוי", intensity: { label: "קל" } }]);
  assert.match(headline(zs, t, { bearing: 90 })[0], /בכל העיר/);
});

function fakeModels(nowTs) {
  const today = F.todayIL(nowTs);
  const time = [];
  const [y, m, d] = today.split("-").map(Number);
  for (let h = 0; h < 96; h++) {
    const dt = new Date(Date.UTC(y, m - 1, d, h));
    time.push(dt.toISOString().slice(0, 13) + ":00");
  }
  const mk = (name, off, weight = 1) => ({
    name, weight, time,
    temperature_2m: time.map((t, i) => 15 + off + 5 * Math.sin(((+t.slice(11, 13)) - 9) / 24 * 2 * Math.PI)),
    dew_point_2m: time.map(() => 11), cloud_cover: time.map(() => 80), wind_speed_10m: time.map(() => 12),
    wind_direction_10m: time.map(() => 260), precipitation: time.map((_, i) => (i % 24 > 18 ? 0.4 : 0)),
  });
  return [mk("ECMWF", 0), mk("ICON-EU", 0.5), mk("GFS", -0.5, 0.7), mk("AIFS", 6, 0.7)];
}

test("temperature: blend leaves out a model far from the rest", () => {
  const models = fakeModels(Date.now());
  const i = 12;
  const b = F.blend(models, i);
  const others = models.slice(0, 3).map(m => m.temperature_2m[i]);
  assert.ok(b >= Math.min(...others) - 0.01 && b <= Math.max(...others) + 0.01);
});

test("temperature: cards for tonight, tomorrow and the day after", () => {
  const now = Date.now();
  const cards = F.temperaturePeriods(fakeModels(now), null, now);
  const titles = cards.map(c => c.title);
  assert.ok(titles.includes("מחר") && titles.includes("מחרתיים"), titles.join(","));
  const tm = cards.find(c => c.title === "מחר");
  assert.ok(tm.value >= 19 && tm.value <= 21, `max ${tm.value}`);
  assert.ok(tm.night && tm.night.value <= 12, "night min");
  assert.ok(tm.drivers.some(d => d.includes("מערבית")), tm.drivers.join("|"));
});

test("rain comparison: blocks and agreement sentence", () => {
  const now = Date.now();
  const r = F.rainCompare(fakeModels(now), now);
  assert.ok(r.blocks.length >= 12);
  assert.ok(r.agree.startsWith("כל המודלים") || r.agree.startsWith("אין"));
});

function fakeCape(nowTs, val) {
  const time = fakeModels(nowTs)[0].time;
  return { time, series: [0, 1, 2].map(k => time.map(() => val + k * 10)) };
}

test("convection: CAPE level and words for the next hours", () => {
  const now = Date.now();
  assert.equal(F.convection(fakeCape(now, 30), now).key, "low");
  const c = F.convection(fakeCape(now, 450), now);
  assert.equal(c.key, "high");
  assert.equal(c.peak, 460);
  assert.equal(c.n, 3);
  const blocks = F.capeByBlock(fakeCape(now, 150));
  assert.ok(Object.values(blocks).every(b => b.key === "mid"));
});

test("sea: onshore night wind brings in the sea temperature, and a far-too-cold minimum is flagged", () => {
  const now = Date.now();
  const models = fakeModels(now);
  const sea = { time: models[0].time, sst: models[0].time.map(() => 23) };
  const cards = F.temperaturePeriods(models, null, now, sea);
  const tm = cards.find(c => c.title === "מחר");
  assert.ok(tm.drivers.some(d => d.startsWith("בלילה: רוח מהים") && d.includes("23°")), tm.drivers.join("|"));
  assert.ok(tm.drivers.some(d => d.includes("מגזימים בקירור")), "flag cold minimum");
  assert.equal(F.seaAt(sea, null), 23);
});

test("model runs: fresh, a skipped run, and metadata that is not maintained", () => {
  const now = 1_800_000_000;
  assert.equal(F.runState({ init: now - 8 * 3600, avail: now - 3 * 3600, every: 21600 }, now), "ok");
  assert.equal(F.runState({ init: now - 20 * 3600, avail: now - 14 * 3600, every: 21600 }, now), "stale");
  assert.equal(F.runState({ init: now - 60 * 86400, avail: now - 60 * 86400, every: 21600 }, now), "unknown");
  assert.equal(F.runState(null, now), "unknown");
});

test("feels like: humidity from dew point and apparent temperature", () => {
  assert.equal(Math.round(F.humidity(20, 20)), 100);
  assert.ok(Math.abs(F.humidity(20, 10) - 52.6) < 0.5);
  assert.ok(Math.abs(F.apparent(15, 70, 20) - 11.0) < 0.2, `${F.apparent(15, 70, 20)}`);
  assert.ok(F.apparent(15, 70, 40) < F.apparent(15, 70, 10), "more wind feels colder");
  assert.equal(F.dirName(270), "מערבית");
  const now = Date.now(), models = fakeModels(now);
  const k = F.nowConditions(models, now);
  assert.ok(k && k.rh > 0 && k.wind === 12 && k.dir === "מערבית" && k.feels !== null, JSON.stringify(k));
  const tm = F.temperaturePeriods(models, null, now).find(c => c.title === "מחר");
  assert.ok(tm.cond?.feels != null && tm.night?.cond?.feels != null);
});

import * as S from "../web/js/simple.js";

test("plain layer: chance of rain from ensemble members, words and tips", () => {
  const now = Date.now(), models = fakeModels(now);
  const time = models[0].time;
  // 20 members, 12 of them wet tomorrow afternoon
  const members = Array.from({ length: 20 }, (_, k) => time.map(t => (k < 12 && t.slice(0, 10) === F.addDays(F.todayIL(now), 1) && +t.slice(11, 13) === 15 ? 2 : 0)));
  const er = { time, members };
  const d1 = F.addDays(F.todayIL(now), 1);
  assert.equal(F.rainChance(er, F.at(d1, 7), F.at(F.addDays(d1, 1), 0)), 60);
  assert.equal(F.chanceText(60).word, "צפוי גשם");
  assert.equal(F.chanceText(3).shown, "פחות מ־10%");
  const card = F.temperaturePeriods(models, null, now).find(c => c.title === "מחר");
  const sc = S.simpleCard(card, models, er);
  assert.equal(sc.word, "גשום");
  assert.ok(sc.tips.some(t => t.includes("מטרייה")), sc.tips.join("|"));
  assert.ok(sc.tips.some(t => t.startsWith("👕 ביום:")));
  assert.equal(S.clothing(10), "מעיל");
  assert.equal(S.skyWord(10, 5).word, "בהיר");
});
