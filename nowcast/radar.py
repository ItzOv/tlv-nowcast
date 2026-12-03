"""Download RainViewer radar frames over Israel and decode them to dBZ."""
import csv
import io
import json
import math
import urllib.request
from pathlib import Path

import numpy as np
from PIL import Image

from . import config as C

INDEX_URL = "https://api.rainviewer.com/public/weather-maps.json"
UA = {"User-Agent": "tlv-nowcast (personal weather page)"}
COLOR_TABLE = Path(__file__).with_name("rainviewer_colors.csv")


def _get(url, timeout=30):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


def load_lut():
    """RGBA colour of the 'Universal Blue' scheme -> dBZ."""
    rows = list(csv.reader(COLOR_TABLE.open()))
    col = rows[0].index("Universal Blue")
    lut = {}
    for r in rows[1:]:
        h = r[col].lstrip("#")
        rgba = tuple(int(h[i:i + 2], 16) for i in (0, 2, 4, 6))
        if rgba[3]:
            lut.setdefault(rgba, int(r[0]))
    return lut


def decode(img, lut):
    """RGBA tile mosaic -> float dBZ array, NaN where no echo."""
    a = np.asarray(img.convert("RGBA"))
    packed = (a[..., 0].astype(np.uint32) << 24) | (a[..., 1].astype(np.uint32) << 16) \
        | (a[..., 2].astype(np.uint32) << 8) | a[..., 3]
    out = np.full(packed.shape, np.nan, dtype=np.float32)
    keys = np.array([(r << 24) | (g << 16) | (b << 8) | al for (r, g, b, al) in lut], dtype=np.uint32)
    vals = np.array(list(lut.values()), dtype=np.float32)
    order = np.argsort(keys)
    keys, vals = keys[order], vals[order]
    idx = np.searchsorted(keys, packed)
    idx = np.clip(idx, 0, len(keys) - 1)
    hit = keys[idx] == packed
    out[hit] = vals[idx[hit]]
    # Unknown non-transparent colours (should not happen) count as weakest echo.
    out[(~hit) & (a[..., 3] > 0)] = C.RAIN_DBZ - 1
    return out


def fetch_frames(n=C.FRAMES_FOR_MOTION):
    """Latest n radar frames: list of {'time': unix_utc, 'dbz': array}."""
    index = json.loads(_get(INDEX_URL))
    host = index["host"]
    past = index["radar"]["past"][-n:]
    lut = load_lut()
    frames = []
    for f in past:
        mosaic = Image.new("RGBA", (C.TILE_SIZE * len(C.TILES_X), C.TILE_SIZE * len(C.TILES_Y)))
        for i, x in enumerate(C.TILES_X):
            for j, y in enumerate(C.TILES_Y):
                url = f"{host}{f['path']}/{C.TILE_SIZE}/{C.ZOOM}/{x}/{y}/2/0_0.png"
                tile = Image.open(io.BytesIO(_get(url)))
                mosaic.paste(tile.convert("RGBA"), (i * C.TILE_SIZE, j * C.TILE_SIZE))
        frames.append({"time": f["time"], "dbz": decode(mosaic, lut)})
    return frames


# --- geometry: Web Mercator pixels of the mosaic ---------------------------------
def latlon_to_px(lat, lon):
    n = 2 ** C.ZOOM
    x = (lon + 180) / 360 * n
    y = (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n
    return (x - C.TILES_X[0]) * C.TILE_SIZE, (y - C.TILES_Y[0]) * C.TILE_SIZE


def km_per_px(lat=C.TLV[0]):
    return 40075.016 * math.cos(math.radians(lat)) / (2 ** C.ZOOM * C.TILE_SIZE)
