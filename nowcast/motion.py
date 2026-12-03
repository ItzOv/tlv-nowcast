"""Measure how the rain field moves and extrapolate it over the city."""
import math

import numpy as np
from PIL import Image, ImageFilter

from . import config as C
from .radar import km_per_px, latlon_to_px

WINDOW = 256  # half-size in px (~130 km) of the area used to measure motion, centred on Tel Aviv


def rain_mask(dbz):
    return np.nan_to_num(dbz, nan=-99) >= C.RAIN_DBZ


def _blur(mask, radius=3):
    img = Image.fromarray((mask * 255).astype(np.uint8))
    return np.asarray(img.filter(ImageFilter.GaussianBlur(radius)), dtype=np.float32) / 255


def _window(arr):
    cx, cy = latlon_to_px(*C.TLV)
    cx, cy = int(round(cx)), int(round(cy))
    h, w = arr.shape
    y0, y1 = max(cy - WINDOW, 0), min(cy + WINDOW, h)
    x0, x1 = max(cx - WINDOW, 0), min(cx + WINDOW, w)
    return arr[y0:y1, x0:x1]


def shift_between(a, b, max_shift):
    """Displacement (dy, dx) in px that moves field a onto field b, and a 0-1 quality."""
    hy = np.hanning(a.shape[0])[:, None]
    hx = np.hanning(a.shape[1])[None, :]
    wa = (a - a.mean()) * hy * hx
    wb = (b - b.mean()) * hy * hx
    corr = np.fft.ifft2(np.conj(np.fft.fft2(wa)) * np.fft.fft2(wb)).real
    corr = np.fft.fftshift(corr)
    cy, cx = corr.shape[0] // 2, corr.shape[1] // 2
    m = int(max_shift)
    sub = corr[cy - m:cy + m + 1, cx - m:cx + m + 1]
    iy, ix = np.unravel_index(np.argmax(sub), sub.shape)
    norm = math.sqrt(float((wa ** 2).sum() * (wb ** 2).sum())) or 1.0
    return iy - m, ix - m, float(sub[iy, ix] / norm)


MAX_LAG_MIN = 30  # showers change within half an hour; longer lags match the wrong cells


def _wmedian(values, weights):
    order = np.argsort(values)
    v, w = np.asarray(values)[order], np.asarray(weights)[order]
    c = np.cumsum(w)
    return float(v[np.searchsorted(c, c[-1] / 2)])


def measure_motion(frames):
    """Robust velocity from every pair of frames 10-30 minutes apart.

    Returns dict with vx, vy (px/min, x east, y south), speed_kmh, bearing_deg (direction of travel),
    spread_kmh, n_pairs - or None when there is too little rain to track.
    """
    kmpp = km_per_px()
    usable = []
    for f in frames:
        m = rain_mask(_window(f["dbz"]))
        if usable and np.array_equal(m, usable[-1][1]):
            continue  # repeated frame: the source did not update
        usable.append((f["time"], m))
    if len(usable) < 2 or usable[-1][1].sum() < 150:
        return None
    blurred = [(t, _blur(m), m.sum()) for t, m in usable]
    vx_l, vy_l, w_l = [], [], []
    for i, (ti, bi, ni) in enumerate(blurred):
        for tj, bj, nj in blurred[i + 1:]:
            dt = (tj - ti) / 60
            if dt > MAX_LAG_MIN or ni < 150 or nj < 150:
                continue
            dy, dx, q = shift_between(bi, bj, C.MAX_SPEED_KMH / 60 * dt / kmpp)
            if q < 0.3:
                continue
            vx_l.append(dx / dt)
            vy_l.append(dy / dt)
            w_l.append(q)
    if len(w_l) < 2:
        return None
    vx, vy = _wmedian(vx_l, w_l), _wmedian(vy_l, w_l)
    dev = np.hypot(np.array(vx_l) - vx, np.array(vy_l) - vy) * kmpp * 60
    spread = _wmedian(dev, w_l)
    speed = math.hypot(vx, vy) * kmpp * 60
    bearing = math.degrees(math.atan2(vx, -vy)) % 360
    return {"vx": vx, "vy": vy, "speed_kmh": round(speed, 1), "bearing_deg": round(bearing),
            "spread_kmh": round(spread, 1), "n_pairs": len(w_l)}


def zone_outlook(dbz, frame_time, motion, now_ts):
    """For each zone: rain chance and intensity per lead time, from the latest frame moved along the motion."""
    kmpp = km_per_px()
    h, w = dbz.shape
    yy, xx = np.mgrid[0:h, 0:w]
    rain = rain_mask(dbz)
    vals = np.nan_to_num(dbz, nan=-99)
    vx = motion["vx"] if motion else 0.0
    vy = motion["vy"] if motion else 0.0
    out = []
    for z in C.ZONES:
        px, py = latlon_to_px(z["lat"], z["lon"])
        steps = []
        for lead in range(0, C.LEAD_MAX_MIN + 1, C.LEAD_STEP_MIN):
            t = frame_time + lead * 60
            if t < now_ts - C.LEAD_STEP_MIN * 60:
                continue
            sx, sy = px - vx * lead, py - vy * lead
            r = (C.BASE_RADIUS_KM + C.RADIUS_GROWTH_KM_PER_MIN * lead) / kmpp
            if not (r <= sx < w - r and r <= sy < h - r):
                steps.append({"t": t, "p": None, "dbz": None})
                continue
            y0, y1 = int(sy - r), int(sy + r) + 1
            x0, x1 = int(sx - r), int(sx + r) + 1
            disc = (yy[y0:y1, x0:x1] - sy) ** 2 + (xx[y0:y1, x0:x1] - sx) ** 2 <= r * r
            wet = rain[y0:y1, x0:x1][disc]
            p = float(wet.mean()) if wet.size else 0.0
            dz = float(np.percentile(vals[y0:y1, x0:x1][disc][wet], 90)) if wet.any() else None
            steps.append({"t": t, "p": round(p, 2), "dbz": None if dz is None else round(dz)})
        out.append({**{k: z[k] for k in ("id", "name", "detail")}, "steps": steps})
    return out


def intensity(dbz):
    if dbz is None:
        return None
    for lo, label, key in C.CLASSES:
        if dbz >= lo:
            return {"label": label, "key": key}
    return None
