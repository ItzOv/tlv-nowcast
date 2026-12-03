"""72-hour model comparison for Tel Aviv from Open-Meteo."""
import json
import urllib.parse
import urllib.request
from datetime import datetime

from . import config as C

URL = "https://api.open-meteo.com/v1/forecast"
DAYS = ["שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת", "ראשון"]  # Monday first, as datetime.weekday()
BLOCKS = [(0, "בלילה"), (6, "בבוקר"), (12, "בצהריים"), (18, "בערב")]


def fetch(lat=C.TLV[0], lon=C.TLV[1]):
    q = {
        "latitude": lat, "longitude": lon, "hourly": "precipitation",
        "models": ",".join(m for m, _ in C.MODELS), "forecast_hours": 72, "past_hours": 0,
        "timezone": C.TZ.key,
    }
    req = urllib.request.Request(URL + "?" + urllib.parse.urlencode(q),
                                 headers={"User-Agent": "tlv-nowcast (personal weather page)"})
    with urllib.request.urlopen(req, timeout=30) as r:
        data = json.loads(r.read())
    if data.get("error"):
        raise RuntimeError(data.get("reason", "Open-Meteo error"))
    return data


def _day(dt, today):
    day = (dt.date() - today).days
    return "היום" if day == 0 else "מחר" if day == 1 else f"יום {DAYS[dt.weekday()]}"


def block_label(dt, today):
    day = _day(dt, today)
    part = dict(BLOCKS)[dt.hour - dt.hour % 6]
    return f"{day} {part}" if not day.startswith("יום") else f"ב{day} {part}"


def _ranges(starts, today):
    """Merge consecutive 6-hour blocks into readable Hebrew ranges."""
    out, run = [], []
    for s in starts:
        if run and (s - run[-1]).total_seconds() != 6 * 3600:
            out.append(run)
            run = []
        run.append(s)
    if run:
        out.append(run)
    text = []
    for r in out:
        a, b = r[0], r[-1]
        pa, pb = dict(BLOCKS)[a.hour].removeprefix("ב"), dict(BLOCKS)[b.hour].removeprefix("ב")
        if len(r) == 1:
            text.append(block_label(a, today))
        elif a.date() == b.date():
            text.append(f"{'ב' if _day(a, today).startswith('יום') else ''}{_day(a, today)}, מה{pa} עד ה{pb}")
        else:
            text.append(f"מ{_day(a, today)} ב{pa} עד {_day(b, today)} ב{pb}")
    return text


def summarize(data, now):
    """Cumulative series per model, 6-hour blocks and two plain sentences."""
    h = data["hourly"]
    times = [datetime.fromisoformat(t).replace(tzinfo=C.TZ) for t in h["time"]]
    series = []
    for key, name in C.MODELS:
        vals = h.get(f"precipitation_{key}") or (h.get("precipitation") if len(C.MODELS) == 1 else None)
        if not vals or all(v is None for v in vals):
            continue
        cum, total = [], 0.0
        for v in vals:
            total += v or 0
            cum.append(round(total, 2))
        series.append({"key": key, "name": name, "hourly": vals, "cum": cum, "total": round(total, 1)})

    blocks = {}
    for i, t in enumerate(times):
        start = t.replace(hour=t.hour - t.hour % 6)
        b = blocks.setdefault(start, {"start": start, "mm": {s["name"]: 0.0 for s in series}})
        for s in series:
            b["mm"][s["name"]] += s["hourly"][i] or 0
    out_blocks = []
    agree_wet, agree_dry, open_ = [], [], []
    for start in sorted(blocks):
        mm = {k: round(v, 1) for k, v in blocks[start]["mm"].items()}
        wet = [k for k, v in mm.items() if v >= C.BLOCK_RAIN_MM]
        dry = [k for k, v in mm.items() if v < C.BLOCK_DRY_MM]
        label = block_label(start, now.date())
        state = "wet" if len(wet) == len(mm) else "dry" if len(wet) == 0 else "open"
        out_blocks.append({"start": start.isoformat(), "label": label, "mm": mm, "state": state})
        if state == "wet":
            agree_wet.append(start)
        elif state == "open":
            open_.append((label, min(mm.values()), max(mm.values()), len(wet), len(mm)))
        if len(dry) == len(mm):
            agree_dry.append(label)

    if agree_wet:
        agree = "כל המודלים צופים גשם " + _join(_ranges(agree_wet, now.date())) + "."
    else:
        agree = "אין חלון אחד שבו כל המודלים מסכימים על גשם."
    if open_:
        parts = [f"{lbl} ({w} מתוך {n} מודלים, {lo:g}–{hi:g} מ״מ)" for lbl, lo, hi, w, n in open_[:3]]
        pending = "עדיין פתוח: " + _join(parts) + "."
    else:
        pending = "אין מחלוקת משמעותית בין המודלים ב־72 השעות הקרובות."
    return {
        "times": [t.isoformat() for t in times],
        "series": [{k: s[k] for k in ("key", "name", "cum", "total")} for s in series],
        "blocks": out_blocks,
        "agree": agree,
        "open": pending,
    }


def _join(items):
    items = list(items)
    if len(items) <= 1:
        return "".join(items)
    return ", ".join(items[:-1]) + " ו" + items[-1]
