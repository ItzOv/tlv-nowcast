"""Small radar map of the coast around Tel Aviv, drawn without text (labels live in the HTML)."""
import math

import numpy as np
from PIL import Image, ImageDraw

from . import config as C
from .radar import latlon_to_px

# colours per class, matched to the page
FILL = {"light": (120, 205, 235), "moderate": (25, 140, 200), "heavy": (255, 205, 0), "vheavy": (225, 40, 40)}
SEA = (206, 230, 242)
LAND = (247, 244, 236)
COASTLINE = (70, 95, 110)


def _bbox():
    b = C.MAP_BOUNDS
    x0, y0 = latlon_to_px(b["lat_max"], b["lon_min"])
    x1, y1 = latlon_to_px(b["lat_min"], b["lon_max"])
    return int(x0), int(y0), int(x1), int(y1)


def draw_map(dbz, motion, path, scale=2):
    x0, y0, x1, y1 = _bbox()
    w, h = (x1 - x0) * scale, (y1 - y0) * scale
    img = Image.new("RGB", (w, h), SEA)
    d = ImageDraw.Draw(img)

    def P(lat, lon):
        x, y = latlon_to_px(lat, lon)
        return ((x - x0) * scale, (y - y0) * scale)

    land = [P(lat, lon) for lat, lon in C.COAST]
    land += [P(C.COAST[-1][0], 36.5), P(C.COAST[0][0], 36.5)]
    d.polygon(land, fill=LAND)

    crop = np.nan_to_num(dbz[y0:y1, x0:x1], nan=-99)
    layer = np.zeros((y1 - y0, x1 - x0, 4), dtype=np.uint8)
    for lo, _, key in reversed(C.CLASSES):
        m = crop >= lo
        layer[m] = (*FILL[key], 235)
    rain = Image.fromarray(layer, "RGBA").resize((w, h), Image.NEAREST)
    img.paste(rain, (0, 0), rain)

    d.line([P(lat, lon) for lat, lon in C.COAST], fill=COASTLINE, width=2)
    for name, lat, lon in C.CITIES:
        x, y = P(lat, lon)
        r = 7 if name == "tlv" else 4
        d.ellipse((x - r, y - r, x + r, y + r), fill=(13, 27, 38) if name == "tlv" else (90, 105, 115),
                  outline="white", width=2)

    if motion and motion["speed_kmh"] >= 3:
        # arrow showing where rain now west of the city will be in 30 minutes
        tx, ty = P(*C.TLV)
        dx, dy = motion["vx"] * 30 * scale, motion["vy"] * 30 * scale
        sx, sy = tx - dx - 40 * scale, ty - dy
        ex, ey = sx + dx, sy + dy
        d.line((sx, sy, ex, ey), fill=(13, 27, 38), width=4)
        ang = math.atan2(ey - sy, ex - sx)
        for s in (-0.5, 0.5):
            d.line((ex, ey, ex - 16 * math.cos(ang + s), ey - 16 * math.sin(ang + s)), fill=(13, 27, 38), width=4)
    img.save(path, optimize=True)
    # positions (in %) for HTML labels over the image
    pos = {}
    for name, lat, lon in C.CITIES:
        x, y = P(lat, lon)
        pos[name] = [round(100 * x / w, 2), round(100 * y / h, 2)]
    return {"w": w, "h": h, "labels": pos}
