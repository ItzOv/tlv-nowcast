// Daily max/min normals for Tel Aviv, 1991-2020, from ERA5-Land via Open-Meteo.
// Each calendar day averages a 7-day window across 30 years. Run once at deploy.
import { writeFileSync, mkdirSync } from "node:fs";

const url = "https://archive-api.open-meteo.com/v1/archive?" + new URLSearchParams({
  latitude: 32.08, longitude: 34.78, start_date: "1991-01-01", end_date: "2020-12-31",
  daily: "temperature_2m_max,temperature_2m_min", models: "era5_land", timezone: "Asia/Jerusalem",
});
const d = await (await fetch(url)).json();
if (d.error || !d.daily) throw new Error(d.reason || "no data");
const byDay = {};
d.daily.time.forEach((t, i) => {
  const mx = d.daily.temperature_2m_max[i], mn = d.daily.temperature_2m_min[i];
  if (mx == null || mn == null) return;
  const base = new Date(t + "T00:00:00Z");
  for (let k = -3; k <= 3; k++) {
    const key = new Date(base.getTime() + k * 864e5).toISOString().slice(5, 10);
    (byDay[key] ??= []).push([mx, mn]);
  }
});
const out = {};
for (const [k, v] of Object.entries(byDay).sort()) {
  out[k] = [0, 1].map(j => Math.round(v.reduce((s, x) => s + x[j], 0) / v.length * 10) / 10);
}
mkdirSync(new URL("../web/data/", import.meta.url), { recursive: true });
writeFileSync(new URL("../web/data/climo.json", import.meta.url), JSON.stringify(out));
console.log("normals written:", Object.keys(out).length, "days; Dec 10:", out["12-10"]);
