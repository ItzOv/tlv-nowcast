// Hebrew wording.
import { NOWCAST as N, TZ } from "./config.js";
import { intensity } from "./nowcast.js";

export const hhmm = ts => new Date(ts * 1000).toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit", timeZone: TZ, hour12: false });

export function joinHe(items) {
  items = [...items];
  if (items.length <= 1) return items.join("");
  return items.slice(0, -1).join(", ") + " ו" + items.at(-1);
}

function run(steps, i) {
  let j = i;
  while (j + 1 < steps.length && steps[j + 1].p >= N.pPossible) j++;
  const part = steps.slice(i, j + 1);
  const p = Math.max(...part.map(s => s.p));
  const dz = Math.max(...part.map(s => s.dbz ?? -99));
  return {
    start: part[0].t, end: part.at(-1).t + N.stepMin * 60, p,
    word: p >= N.pLikely ? "צפוי" : "ייתכן",
    intensity: intensity(dz) || { label: "קל", key: "light" },
  };
}

export function summarizeZone(zone, nowTs) {
  const steps = zone.steps.filter(s => s.p !== null);
  if (!steps.length) return { state: "unknown" };
  if (steps[0].t <= nowTs + N.stepMin * 60 && steps[0].p >= N.pLikely) return { state: "now", ...run(steps, 0) };
  const i = steps.findIndex(s => s.p >= N.pPossible);
  return i < 0 ? { state: "dry" } : { state: "soon", ...run(steps, i) };
}

export function zoneLine(s) {
  if (s.state === "dry") return "יבש בשעתיים הקרובות";
  if (s.state === "unknown") return "אין מספיק נתונים";
  const rain = `גשם ${s.intensity.label}`;
  if (s.state === "now") return `יורד ${rain} עכשיו, עד כ־${hhmm(s.end)}`;
  return `${s.word} ${rain} בין ${hhmm(s.start)} ל־${hhmm(s.end)}`;
}

export function headline(zsum, nowTs, motion) {
  const soon = zsum.filter(([, s]) => s.state === "soon");
  const now = zsum.filter(([, s]) => s.state === "now");
  const where = list => list.length === zsum.length ? "בכל העיר" : "ב" + joinHe(list.map(([z]) => z.name));
  const later = items => {
    if (!items.length) return "";
    const [z, s] = items.reduce((a, b) => (b[1].start < a[1].start ? b : a));
    return `אחר כך ${s.word} גשם ${s.intensity.label} ב${z.name} בסביבות ${hhmm(s.start)}.`;
  };
  if (now.length) {
    const end = Math.max(...now.map(([, s]) => s.end));
    return [`יורד גשם עכשיו ${where(now)}`, `צפוי להימשך עד כ־${hhmm(end)}. ${later(soon)}`.trim()];
  }
  const hour = soon.filter(([, s]) => s.start - nowTs <= 3600);
  if (hour.length) {
    const start = Math.min(...hour.map(([, s]) => s.start));
    const word = hour.some(([, s]) => s.word === "צפוי") ? "צפוי" : "ייתכן";
    return [`${word} גשם ${where(hour)} בסביבות ${hhmm(start)}`, later(soon.filter(x => !hour.includes(x)))];
  }
  if (!motion) return ["אין גשם במכ״ם סביב תל אביב", ""];
  if (soon.length) return ["בשעה הקרובה: יבש בתל אביב", later(soon)];
  return ["בשעתיים הקרובות: יבש בתל אביב", ""];
}

export function motionLine(m) {
  if (!m) return "אין מספיק גשם באזור כדי למדוד תנועה.";
  const dirs = ["צפונה", "צפון־מזרחה", "מזרחה", "דרום־מזרחה", "דרומה", "דרום־מערבה", "מערבה", "צפון־מערבה"];
  return `ענני הגשם נעים ${dirs[Math.round(m.bearing / 45) % 8]} במהירות של כ־${Math.round(m.speedKmh)} קמ״ש.`;
}
