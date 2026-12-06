// Plain-language layer: what the sky does, the chance of rain, what to wear and what to take.
// Rules are deliberately simple and written out here so they can be checked and changed in one place.
import { rainChance, chanceText, windMax, at, addDays } from "./forecast.js";

// Sky picture from mean cloud cover and the chance of rain.
export function skyWord(cloud, chance) {
  if (chance != null && chance >= 60) return { icon: "🌧️", word: "גשום" };
  if (chance != null && chance >= 30) return { icon: "🌦️", word: "ייתכנו ממטרים" };
  if (cloud == null) return { icon: "🌡️", word: "" };
  if (cloud < 25) return { icon: "☀️", word: "בהיר" };
  if (cloud < 65) return { icon: "⛅", word: "מעונן חלקית" };
  return { icon: "☁️", word: "מעונן" };
}

// Clothing by how warm it feels (°C). A general guide, not a rule.
export function clothing(feels) {
  if (feels == null) return null;
  if (feels <= 7) return "מעיל חם, ואפשר גם כובע וצעיף";
  if (feels <= 12) return "מעיל";
  if (feels <= 16) return "ג׳קט או סווטשירט";
  if (feels <= 20) return "שכבה קלה עם שרוול ארוך";
  if (feels <= 26) return "חולצה קצרה";
  return "לבוש קיצי, ולשתות הרבה מים";
}

// Short practical tips for one card.
export function tips(card, chance, wind) {
  const out = [];
  if (chance != null && chance >= 50) out.push("☂️ לקחת מטרייה");
  else if (chance != null && chance >= 25) out.push("☂️ כדאי מטרייה קטנה בתיק");
  const day = card.kind === "min" ? null : card.cond?.feels;
  const night = card.kind === "min" ? card.cond?.feels : card.night?.cond?.feels;
  if (day != null) out.push(`👕 ביום: ${clothing(day)}`);
  if (night != null) out.push(`🧥 ${card.kind === "min" ? "בערב ובלילה" : "בערב"}: ${clothing(night)}`);
  if (wind != null && wind >= 35) out.push("💨 רוח חזקה: להיזהר ליד הים ולקשור חפצים במרפסת");
  return out;
}

// One plain card from an expert temperature card.
export function simpleCard(card, models, er) {
  const chance = card.win ? rainChance(er, card.win[0], card.win[1]) : null;
  const wind = card.win ? windMax(models, card.win[0], card.win[1]) : null;
  const sky = skyWord(card.sky, chance);
  return {
    title: card.title, sub: card.sub, ...sky,
    hi: card.kind === "min" ? null : card.value,
    lo: card.kind === "min" ? card.value : card.night?.value ?? null,
    feels: card.kind === "min" ? card.cond?.feels : card.cond?.feels,
    feelsNight: card.kind === "day" ? card.night?.cond?.feels ?? null : null,
    chance: chanceText(chance), certain: card.confidence,
    tips: tips(card, chance, wind),
  };
}

// The coming week, one line a day, from the 15-day ensemble trend plus the chance of rain where covered.
export function week(days, er, n = 7) {
  return days.slice(1, 1 + n).map(d => {
    const p = rainChance(er, at(d.date, 7), at(addDays(d.date, 1), 0)); // same window as the day cards
    return { label: d.label, dow: d.dow, date: d.date, hi: Math.round(d.max[1]), lo: Math.round(d.min[1]),
      chance: chanceText(p), icon: p == null ? "" : p >= 60 ? "🌧️" : p >= 30 ? "🌦️" : "",
      vsNormal: d.normal ? Math.round(d.max[1] - d.normal[0]) : null };
  });
}

// Plain words for model confidence.
export const certainText = c => c === "גבוה" ? "התחזית יציבה" : c === "בינוני" ? "עשויה להשתנות מעט" : "עלולה להשתנות";
