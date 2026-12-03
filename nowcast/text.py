"""Hebrew wording of the nowcast."""
from datetime import datetime

from . import config as C
from .motion import intensity


def hhmm(ts):
    return datetime.fromtimestamp(ts, C.TZ).strftime("%H:%M")


def summarize_zone(zone, now_ts):
    steps = [s for s in zone["steps"] if s["p"] is not None]
    if not steps:
        return {"state": "unknown"}
    first = steps[0]
    if first["t"] <= now_ts + C.LEAD_STEP_MIN * 60 and first["p"] >= C.P_LIKELY:
        run = _run(steps, 0)
        return {"state": "now", **run}
    for i, s in enumerate(steps):
        if s["p"] >= C.P_POSSIBLE:
            return {"state": "soon", **_run(steps, i)}
    return {"state": "dry"}


def _run(steps, i):
    j = i
    while j + 1 < len(steps) and steps[j + 1]["p"] >= C.P_POSSIBLE:
        j += 1
    part = steps[i:j + 1]
    pmax = max(s["p"] for s in part)
    dmax = max((s["dbz"] for s in part if s["dbz"] is not None), default=None)
    inten = intensity(dmax) or {"label": "קל", "key": "light"}
    return {
        "start": part[0]["t"], "end": part[-1]["t"] + C.LEAD_STEP_MIN * 60,
        "p": pmax, "word": "צפוי" if pmax >= C.P_LIKELY else "ייתכן",
        "intensity": inten,
    }


def zone_line(z, s):
    if s["state"] == "dry":
        return "יבש בשעתיים הקרובות"
    if s["state"] == "unknown":
        return "אין מספיק נתונים"
    rain = f"גשם {s['intensity']['label']}"
    window = f"בין {hhmm(s['start'])} ל־{hhmm(s['end'])}"
    if s["state"] == "now":
        return f"יורד {rain} עכשיו, עד כ־{hhmm(s['end'])}"
    return f"{s['word']} {rain} {window}"


def headline(zsum, now_ts, motion, frame_time):
    soon = [(z, s) for z, s in zsum if s["state"] == "soon"]
    now = [z["name"] for z, s in zsum if s["state"] == "now"]
    if now:
        return f"יורד גשם עכשיו: {_join(now)}", _sub(soon)
    within_hour = [(z, s) for z, s in soon if s["start"] - now_ts <= 60 * 60]
    if within_hour:
        start = min(s["start"] for _, s in within_hour)
        word = "צפוי" if any(s["word"] == "צפוי" for _, s in within_hour) else "ייתכן"
        names = _join([z["name"] for z, _ in within_hour])
        if len(within_hour) == len(zsum):
            names = "בכל העיר"
        else:
            names = "ב" + names
        return f"{word} גשם {names} בסביבות {hhmm(start)}", _sub([x for x in soon if x not in within_hour])
    if not motion:
        return "אין גשם במכ״ם סביב תל אביב", ""
    if soon:
        return "בשעה הקרובה: יבש בתל אביב", _sub(soon)
    return "בשעתיים הקרובות: יבש בתל אביב", ""


def _sub(items):
    if not items:
        return ""
    z, s = min(items, key=lambda x: x[1]["start"])
    return f"אחר כך {s['word']} גשם {s['intensity']['label']} ב{z['name']} בסביבות {hhmm(s['start'])}."


def _join(items):
    items = list(items)
    if len(items) <= 1:
        return "".join(items)
    return ", ".join(items[:-1]) + " ו" + items[-1]


def motion_line(motion):
    if not motion:
        return "אין מספיק גשם באזור כדי למדוד תנועה."
    dirs = ["צפונה", "צפון־מזרחה", "מזרחה", "דרום־מזרחה", "דרומה", "דרום־מערבה", "מערבה", "צפון־מערבה"]
    d = dirs[round(motion["bearing_deg"] / 45) % 8]
    return f"ענני הגשם נעים {d} במהירות של כ־{motion['speed_kmh']:.0f} קמ״ש."
