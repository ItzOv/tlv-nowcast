"""Fixed settings for the Tel Aviv nowcast."""
from zoneinfo import ZoneInfo

TZ = ZoneInfo("Asia/Jerusalem")

# RainViewer free tier serves zoom 7 at most. Tiles x 75-76, y 51-52 cover
# lon 30.9-36.6, lat 29.5-34.3: Israel plus ~350 km of sea to the west.
ZOOM = 7
TILE_SIZE = 512
TILES_X = (75, 76)
TILES_Y = (51, 52)
FRAMES_FOR_MOTION = 7          # latest hour of 10-minute frames

RAIN_DBZ = 15                  # light rain and above (~0.3 mm/h); weaker echoes rarely reach the ground
CLASSES = [                    # (min dBZ, Hebrew label, key)
    (45, "חזק מאוד", "vheavy"),
    (35, "חזק", "heavy"),
    (25, "בינוני", "moderate"),
    (15, "קל", "light"),
]

LEAD_STEP_MIN = 5
LEAD_MAX_MIN = 120
BASE_RADIUS_KM = 2.5           # neighbourhood radius at lead 0
RADIUS_GROWTH_KM_PER_MIN = 0.1  # uncertainty grows with lead time
P_POSSIBLE = 0.3
P_LIKELY = 0.6
MAX_SPEED_KMH = 100

# Areas of the city, west to east is irrelevant here: cells move with the wind.
ZONES = [
    {"id": "north", "name": "צפון העיר", "detail": "רמת אביב, הדר יוסף", "lat": 32.118, "lon": 34.800},
    {"id": "center", "name": "מרכז העיר", "detail": "הלב, רוטשילד, הצפון הישן", "lat": 32.078, "lon": 34.775},
    {"id": "south", "name": "יפו ודרום העיר", "detail": "יפו, פלורנטין, נווה צדק", "lat": 32.050, "lon": 34.760},
    {"id": "batyam", "name": "בת ים וחולון", "detail": "", "lat": 32.020, "lon": 34.765},
]
TLV = (32.08, 34.78)

# Map shown on the page
MAP_BOUNDS = {"lat_min": 31.35, "lat_max": 32.85, "lon_min": 33.55, "lon_max": 35.65}

# Rough Mediterranean coastline, south to north, for orientation only.
COAST = [
    (31.13, 33.55), (31.13, 33.80), (31.24, 34.10), (31.32, 34.22), (31.52, 34.43), (31.67, 34.55),
    (31.80, 34.63), (31.93, 34.70), (32.02, 34.74), (32.05, 34.75), (32.08, 34.765), (32.17, 34.80),
    (32.33, 34.85), (32.45, 34.87), (32.50, 34.89), (32.61, 34.91), (32.69, 34.94), (32.83, 34.96),
    (32.82, 35.03), (32.92, 35.07), (33.01, 35.09), (33.09, 35.10),
]
CITIES = [
    ("haifa", 32.80, 34.99), ("netanya", 32.33, 34.86), ("tlv", 32.08, 34.78),
    ("ashdod", 31.80, 34.65), ("ashkelon", 31.67, 34.57), ("jerusalem", 31.78, 35.22),
]

# Open-Meteo models for the 72-hour comparison
MODELS = [
    ("ecmwf_ifs", "ECMWF"),
    ("icon_eu", "ICON-EU"),
    ("gfs_global", "GFS"),
    ("ecmwf_aifs025_single", "AIFS"),
]
BLOCK_RAIN_MM = 0.5   # a 6-hour block counts as rainy at 0.5 mm or more
BLOCK_DRY_MM = 0.1
