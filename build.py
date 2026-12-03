"""Build the forecast page: radar nowcast + 72-hour model comparison -> public/."""
import json
import shutil
import sys
import time
import traceback
from datetime import datetime
from pathlib import Path

from nowcast import config as C
from nowcast import models, motion, radar, render, text

ROOT = Path(__file__).parent
OUT = ROOT / "public"


def build_nowcast(now_ts):
    frames = radar.fetch_frames()
    latest = frames[-1]
    mv = motion.measure_motion(frames)
    zones = motion.zone_outlook(latest["dbz"], latest["time"], mv, now_ts)
    zsum = [(z, text.summarize_zone(z, now_ts)) for z in zones]
    title, sub = text.headline(zsum, now_ts, mv, latest["time"])
    mapinfo = render.draw_map(latest["dbz"], mv, OUT / "radar.png")
    return {
        "radar_time": latest["time"],
        "radar_hhmm": text.hhmm(latest["time"]),
        "frames": len(frames),
        "valid_until_hhmm": text.hhmm(latest["time"] + 60 * 60),
        "title": title,
        "sub": sub,
        "motion": mv,
        "motion_line": text.motion_line(mv),
        "zones": [
            {**{k: z[k] for k in ("id", "name", "detail")},
             "line": text.zone_line(z, s), "state": s["state"],
             "steps": [{"t": st["t"], "p": st["p"],
                        "key": (motion.intensity(st["dbz"]) or {}).get("key") if st["p"] else None}
                       for st in z["steps"]]}
            for z, s in zsum
        ],
        "map": mapinfo,
    }


def main():
    OUT.mkdir(exist_ok=True)
    now_ts = int(time.time())
    data = {"generated": now_ts, "generated_hhmm": text.hhmm(now_ts),
            "date_he": datetime.fromtimestamp(now_ts, C.TZ).strftime("%d.%m.%Y")}
    ok = False
    try:
        data["nowcast"] = build_nowcast(now_ts)
        ok = True
    except Exception as e:  # keep the page up with what we have
        traceback.print_exc()
        data["nowcast_error"] = f"{type(e).__name__}: {e}"
    try:
        now = datetime.fromtimestamp(now_ts, C.TZ)
        data["models"] = models.summarize(models.fetch(), now)
        ok = True
    except Exception as e:
        traceback.print_exc()
        data["models_error"] = f"{type(e).__name__}: {e}"
    (OUT / "data.json").write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")))
    shutil.copy(ROOT / "web" / "index.html", OUT / "index.html")
    print(json.dumps({k: data.get(k) for k in ("generated_hhmm", "nowcast_error", "models_error")}, ensure_ascii=False))
    if data.get("nowcast"):
        n = data["nowcast"]
        print(n["title"], "|", n["sub"], "|", n["motion_line"])
        for z in n["zones"]:
            print(" ", z["name"], ":", z["line"])
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
