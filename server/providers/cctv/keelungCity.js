import {
  OPEN_GOVERNMENT_DATA_LICENSE,
  decodeCatalogText,
  dedupeById,
  fetchCatalogBytes,
  insideBox,
  officialHttpsUrl,
  parseCsv,
  pickField,
  roadDirectionHeading,
} from './taiwanCityOpenData.js';

/**
 * CCTV靜態資訊 — 基隆市政府交通處.
 *
 * Catalog: https://data.gov.tw/dataset/59458 (政府資料開放授權條款－第1版,
 * free, no application), a CSV in the MOTC/TDX CCTV layout (CCTVID,
 * VideoStreamURL, PositionLon, PositionLat, SurveillanceDescription,
 * RoadName, RoadDirection, ...). VideoStreamURL is the camera's live MJPEG
 * on https://cctv.klcg.gov.tw; only HTTPS URLs on that exact host are
 * accepted. No snapshot URL is derived: the catalog publishes none. The
 * MJPEG relay checks the upstream Content-Type on every request.
 */

export const KEELUNG_CCTV_FEED_URL =
  'https://www.klcg.gov.tw/wSite/public/Attachment/016/f1728008895657.csv';
export const KEELUNG_CCTV_DATASET_URL = 'https://data.gov.tw/dataset/59458';
export const KEELUNG_ID_PREFIX = 'keelung:';

const KEELUNG_VIDEO_HOST = 'cctv.klcg.gov.tw';
/** Keelung City bounding box: [minLat, maxLat, minLon, maxLon]. */
const KEELUNG_BOX = [25.0, 25.25, 121.6, 121.85];

/** Canonical Keelung camera URL, or '' when not HTTPS on cctv.klcg.gov.tw. */
export function keelungVideoUrl(value) {
  return officialHttpsUrl(value, (host) => host === KEELUNG_VIDEO_HOST);
}

function cameraFromRecord(record) {
  const rawId = pickField(record, 'CCTVID');
  const url = keelungVideoUrl(pickField(record, 'VideoStreamURL'));
  if (!rawId || !url) return null;
  const lat = Number(pickField(record, 'PositionLat'));
  const lon = Number(pickField(record, 'PositionLon'));
  if (!insideBox(lat, lon, KEELUNG_BOX)) return null;

  const description = pickField(record, 'SurveillanceDescription');
  const roadName = pickField(record, 'RoadName');
  const roadDirection = pickField(record, 'RoadDirection').toUpperCase();
  const headingDeg = roadDirectionHeading(roadDirection);
  return {
    id: `${KEELUNG_ID_PREFIX}${rawId}`,
    code: rawId,
    name: description || roadName || rawId,
    city: '基隆市',
    cityId: 'taiwan',
    provider: '基隆市政府交通處',
    lat,
    lon,
    headingDeg: Number.isFinite(headingDeg) ? headingDeg : undefined,
    headingConfidence: Number.isFinite(headingDeg) ? 'medium' : 'low',
    pitchDeg: -18,
    fovDeg: 56,
    rangeM: 160,
    mountHeightM: 8,
    groundElevationM: 0,
    feedType: 'mjpeg',
    url,
    snapshotUrl: '',
    sourceKind: 'keelung-city',
    license: OPEN_GOVERNMENT_DATA_LICENSE,
    credit: '基隆市政府交通處',
    roadName,
    roadDirection,
  };
}

/** Parse the Keelung CSV text into camera sources. */
export function parseKeelungCctv(csvText) {
  return dedupeById(parseCsv(csvText).map(cameraFromRecord));
}

/** Load the Keelung City CCTV catalog; [] on any failure. */
export async function loadKeelungSourcesFromOpenData({
  fetchImpl = fetch,
} = {}) {
  const bytes = await fetchCatalogBytes(KEELUNG_CCTV_FEED_URL, {
    fetchImpl,
    accept: 'text/csv',
  });
  if (!bytes) return [];
  try {
    return parseKeelungCctv(decodeCatalogText(bytes));
  } catch {
    return [];
  }
}
