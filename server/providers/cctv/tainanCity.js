import {
  OPEN_GOVERNMENT_DATA_LICENSE,
  decodeCatalogText,
  dedupeById,
  fetchCatalogBytes,
  findRecordArray,
  insideBox,
  officialHttpsUrl,
  pickField,
} from './taiwanCityOpenData.js';

/**
 * 臺南市路況攝影機(CCTV)位置資料 — 臺南市政府交通局.
 *
 * Catalog: https://data.gov.tw/dataset/166140 (政府資料開放授權條款－第1版,
 * free, no application). Fields: Location, wgsx (longitude), wgsy
 * (latitude), url. The url is the camera's live MJPEG on a
 * trafficvideo*.tainan.gov.tw host; only HTTPS URLs on such a host are
 * accepted. The MJPEG relay checks the upstream Content-Type on every
 * request, so an HTML page on that host is never passed through.
 */

export const TAINAN_CCTV_FEED_URL =
  'https://soa.tainan.gov.tw/Api/Service/Get/4cabeb5d-f234-4cdc-a724-0f5fac90b1de';
export const TAINAN_CCTV_DATASET_URL = 'https://data.gov.tw/dataset/166140';
export const TAINAN_ID_PREFIX = 'tainan:';

/** trafficvideo.tainan.gov.tw, trafficvideo2.tainan.gov.tw, ... */
const TAINAN_VIDEO_HOST = /^trafficvideo\d*\.tainan\.gov\.tw$/;
/** Tainan City bounding box: [minLat, maxLat, minLon, maxLon]. */
const TAINAN_BOX = [22.85, 23.45, 119.95, 120.7];

/** Canonical Tainan camera URL, or '' when not HTTPS on a trafficvideo host. */
export function tainanVideoUrl(value) {
  return officialHttpsUrl(value, (host) => TAINAN_VIDEO_HOST.test(host));
}

function coordinates(record) {
  const x = Number(pickField(record, 'wgsx', 'lon', 'longitude', 'px'));
  const y = Number(pickField(record, 'wgsy', 'lat', 'latitude', 'py'));
  if (insideBox(y, x, TAINAN_BOX)) return { lat: y, lon: x };
  // Tolerate a catalog that swaps the two columns.
  if (insideBox(x, y, TAINAN_BOX)) return { lat: x, lon: y };
  return null;
}

function cameraFromRecord(record) {
  const url = tainanVideoUrl(pickField(record, 'url', 'videostreamurl'));
  if (!url) return null;
  const position = coordinates(record);
  if (!position) return null;
  const parsed = new URL(url);
  const pathId = parsed.pathname.replace(/^\/+|\/+$/g, '');
  const rawId =
    pickField(record, 'cctvid', 'id') ||
    `${parsed.hostname.split('.')[0]}-${pathId}`;
  if (!rawId || !pathId) return null;
  const location = pickField(record, 'Location', 'name');
  return {
    id: `${TAINAN_ID_PREFIX}${rawId}`,
    code: rawId,
    name: location || rawId,
    city: '臺南市',
    cityId: 'taiwan',
    provider: '臺南市政府交通局',
    lat: position.lat,
    lon: position.lon,
    headingDeg: undefined,
    headingConfidence: 'low',
    pitchDeg: -18,
    fovDeg: 56,
    rangeM: 160,
    mountHeightM: 8,
    groundElevationM: 0,
    feedType: 'mjpeg',
    url,
    snapshotUrl: '',
    sourceKind: 'tainan-city',
    license: OPEN_GOVERNMENT_DATA_LICENSE,
    credit: '臺南市政府交通局',
    roadName: location,
  };
}

/** Parse the Tainan catalog body (JSON value) into camera sources. */
export function parseTainanCctv(json) {
  return dedupeById(findRecordArray(json).map(cameraFromRecord));
}

/** Load the Tainan City traffic CCTV catalog; [] on any failure. */
export async function loadTainanSourcesFromOpenData({ fetchImpl = fetch } = {}) {
  const bytes = await fetchCatalogBytes(TAINAN_CCTV_FEED_URL, {
    fetchImpl,
    accept: 'application/json',
  });
  if (!bytes) return [];
  try {
    return parseTainanCctv(JSON.parse(decodeCatalogText(bytes)));
  } catch {
    return [];
  }
}
