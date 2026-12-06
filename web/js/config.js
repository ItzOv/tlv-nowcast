// Fixed settings for the Tel Aviv forecast page.
export const TZ = "Asia/Jerusalem";
export const TLV = [32.08, 34.78];

// RainViewer free tier: zoom 7 only. Tiles x 75-76, y 51-52 cover Israel plus ~350 km of sea to the west.
export const RADAR = {
  index: "https://api.rainviewer.com/public/weather-maps.json",
  zoom: 7, tile: 512, tilesX: [75, 76], tilesY: [51, 52],
  frames: 7,               // the latest hour, one frame per 10 minutes
};
export const RAIN_DBZ = 15; // light rain and above (~0.3 mm/h); weaker echoes rarely reach the ground
export const CLASSES = [     // [min dBZ, Hebrew label, key]
  [45, "חזק מאוד", "vheavy"], [35, "חזק", "heavy"], [25, "בינוני", "moderate"], [15, "קל", "light"],
];
export const NOWCAST = {
  stepMin: 5, maxMin: 120, baseRadiusKm: 2.5, radiusGrowthKmPerMin: 0.1,
  pPossible: 0.3, pLikely: 0.6, maxSpeedKmh: 100, maxLagMin: 30, window: 256,
};
export const ZONES = [
  { id: "north", name: "צפון העיר", lat: 32.118, lon: 34.800 },
  { id: "center", name: "מרכז העיר", lat: 32.078, lon: 34.775 },
  { id: "south", name: "יפו ודרום העיר", lat: 32.050, lon: 34.760 },
  { id: "batyam", name: "בת ים וחולון", lat: 32.020, lon: 34.765 },
];
export const MAP = { latMin: 31.35, latMax: 32.85, lonMin: 33.55, lonMax: 35.65, scale: 2 };
export const COAST = [
  [31.13, 33.55], [31.13, 33.80], [31.24, 34.10], [31.32, 34.22], [31.52, 34.43], [31.67, 34.55],
  [31.80, 34.63], [31.93, 34.70], [32.02, 34.74], [32.05, 34.75], [32.08, 34.765], [32.17, 34.80],
  [32.33, 34.85], [32.45, 34.87], [32.50, 34.89], [32.61, 34.91], [32.69, 34.94], [32.83, 34.96],
  [32.82, 35.03], [32.92, 35.07], [33.01, 35.09], [33.09, 35.10],
];
export const CITIES = [
  ["haifa", "חיפה", 32.80, 34.99], ["netanya", "נתניה", 32.33, 34.86], ["tlv", "תל אביב", 32.08, 34.78],
  ["ashdod", "אשדוד", 31.80, 34.65], ["ashkelon", "אשקלון", 31.67, 34.57], ["jerusalem", "ירושלים", 31.78, 35.22],
];

// Deterministic models, one request each so a model that is down does not sink the others.
// weight: finer grids describe the coast better.
export const MODELS = [
  { key: "icon_eu", meta: "dwd_icon_eu_native", name: "ICON-EU", km: 7, weight: 1 },
  { key: "ecmwf_ifs", meta: "ecmwf_ifs", name: "ECMWF", km: 9, weight: 1 },
  { key: "ukmo_global_deterministic_10km", meta: "ukmo_global_deterministic_10km", name: "UKMO", km: 10, weight: 1 },
  { key: "meteofrance_arpege_europe", meta: "meteofrance_arpege_europe", name: "ARPEGE", km: 11, weight: 1 },
  { key: "gfs_global", meta: "ncep_gfs013", name: "GFS", km: 13, weight: 0.7 },
  { key: "ecmwf_aifs025_single", meta: "ecmwf_aifs025_single", name: "AIFS", km: 25, weight: 0.7 },
];
// Convection: CAPE over the sea ~30 km west of the city, where winter cells form on their way in.
export const CAPE_POINT = [32.08, 34.45];
export const CAPE_MODELS = ["ecmwf_ifs", "icon_seamless", "gfs_seamless", "ukmo_global_deterministic_10km", "meteofrance_arpege_europe"];
// J/kg thresholds: rules of thumb for winter showers in the eastern Mediterranean, not calibrated.
export const CAPE_LEVELS = [[1000, "גבוה מאוד", "vhigh"], [400, "גבוה", "high"], [100, "בינוני", "mid"], [-1, "נמוך", "low"]];
export const SEA_POINT = [32.08, 34.70];
export const RAIN_MODELS = ["ECMWF", "ICON-EU", "GFS", "AIFS"]; // the 72-hour rain comparison
export const ENSEMBLES = [ // meta: Open-Meteo run-metadata name; match: text in the answer's variable names; expect: full member count
  { key: "ecmwf_ifs025", meta: "ecmwf_ifs025_ensemble", name: "ECMWF ENS", match: "ecmwf", expect: 51 },
  { key: "icon_seamless", meta: "dwd_icon_eu_eps", name: "ICON EPS", match: "icon", expect: 40 },
  { key: "gfs_seamless", meta: "ncep_gefs025", name: "GEFS", match: "gefs", expect: 31 },
];
export const BLOCK_RAIN_MM = 0.5;
export const BLOCK_DRY_MM = 0.1;
