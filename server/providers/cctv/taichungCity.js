import { officialCameraPageUrl } from '../../../src/sources/cctvOfficialPage.js';
import {
  OPEN_GOVERNMENT_DATA_LICENSE,
  decodeCatalogText,
  dedupeById,
  fetchCatalogBytes,
  findRecordArray,
  insideBox,
  pickField,
} from './taiwanCityOpenData.js';

/**
 * 臺中市交通即時道路影像 — 臺中市政府交通局.
 *
 * Catalog: https://data.gov.tw/dataset/83750 (政府資料開放授權條款－第1版,
 * free, no application, "no-auth" download). Fields: cctvid, roadsection,
 * px (longitude), py (latitude), url, status. The url is the city's
 * ATIS_TCC "Showcctv" viewer page, not a stream or a snapshot, so — like
 * New Taipei — each camera is a position with an outbound link to that
 * official page. `url` and `snapshotUrl` stay empty: the page is never
 * embedded, framed or proxied, and the frame/media routes never fetch it.
 * Accepted page hosts are listed in src/sources/cctvOfficialPage.js.
 */

export const TAICHUNG_CCTV_FEED_URL =
  'https://newdatacenter.taichung.gov.tw/api/v1/no-auth/resource.download?rid=6c9f5fd5-d74c-4450-9339-1a00e6cda2e6';
export const TAICHUNG_CCTV_DATASET_URL = 'https://data.gov.tw/dataset/83750';
export const TAICHUNG_ID_PREFIX = 'taichung:';

/** Taichung City bounding box: [minLat, maxLat, minLon, maxLon]. */
const TAICHUNG_BOX = [23.95, 24.45, 120.45, 121.45];

/** Chinese part of "中文名稱,English name". */
function chineseName(roadSection) {
  const text = String(roadSection || '').trim();
  const comma = text.search(/,\s*[A-Za-z]/);
  return (comma > 0 ? text.slice(0, comma) : text).trim();
}

function cameraFromRecord(record) {
  const rawId = pickField(record, 'cctvid', 'CCTVID');
  if (!rawId) return null;
  const officialPageUrl = officialCameraPageUrl(
    pickField(record, 'url', 'VideoStreamURL'),
  );
  if (!officialPageUrl) return null;
  const lat = Number(pickField(record, 'py', 'PositionLat'));
  const lon = Number(pickField(record, 'px', 'PositionLon'));
  if (!insideBox(lat, lon, TAICHUNG_BOX)) return null;

  const roadSection = pickField(record, 'roadsection');
  const name = chineseName(roadSection);
  return {
    id: `${TAICHUNG_ID_PREFIX}${rawId}`,
    code: rawId,
    name: name || rawId,
    city: '臺中市',
    cityId: 'taiwan',
    provider: '臺中市政府交通局',
    lat,
    lon,
    headingDeg: undefined,
    headingConfidence: 'low',
    pitchDeg: -18,
    fovDeg: 56,
    rangeM: 160,
    mountHeightM: 8,
    groundElevationM: 0,
    feedType: 'image',
    // Never proxied: the official page is an outbound link only.
    url: '',
    snapshotUrl: '',
    officialPageUrl,
    sourceKind: 'taichung-official-page',
    license: OPEN_GOVERNMENT_DATA_LICENSE,
    credit: '臺中市政府交通局',
    roadName: name,
    status: pickField(record, 'status'),
  };
}

/** Parse the Taichung catalog body (JSON value) into camera sources. */
export function parseTaichungCctv(json) {
  return dedupeById(findRecordArray(json).map(cameraFromRecord));
}

/** Load the Taichung City CCTV catalog; [] on any failure. */
export async function loadTaichungSourcesFromOpenData({
  fetchImpl = fetch,
} = {}) {
  const bytes = await fetchCatalogBytes(TAICHUNG_CCTV_FEED_URL, {
    fetchImpl,
    accept: 'application/json',
  });
  if (!bytes) return [];
  try {
    return parseTaichungCctv(JSON.parse(decodeCatalogText(bytes)));
  } catch {
    return [];
  }
}
