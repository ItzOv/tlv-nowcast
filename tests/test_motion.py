import numpy as np
from nowcast import motion

def _blobs(shape, centers, r=6):
    yy, xx = np.mgrid[0:shape[0], 0:shape[1]]
    m = np.zeros(shape, bool)
    for cy, cx in centers:
        m |= (yy - cy) ** 2 + (xx - cx) ** 2 <= r * r
    return m

def test_shift_detects_eastward_motion():
    rng = np.random.default_rng(1)
    centers = [(rng.integers(40, 216), rng.integers(40, 216)) for _ in range(25)]
    a = _blobs((256, 256), centers)
    b = _blobs((256, 256), [(y - 2, x + 15) for y, x in centers])  # 15 px east, 2 px north
    dy, dx, q = motion.shift_between(motion._blur(a), motion._blur(b), 40)
    assert (dy, dx) == (-2, 15) and q > 0.5
