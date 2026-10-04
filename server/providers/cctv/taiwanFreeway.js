import { CCTV_SOURCE_FETCH_TIMEOUT_MS } from './constants.js';

export const TAIWAN_FREEWAY_FEED_URL =
  'https://tisvcloud.freeway.gov.tw/history/motc20/CCTV.xml';
// Official NFB catalog camera nearest the verified Yonghe district anchor.
export const TAIWAN_FREEWAY_CAMERA_ID = 'CCTV-N3A-W-0.180-M';

function xmlText(block, name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(
    `<(?:[\\w.-]+:)?${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[\\w.-]+:)?${escaped}\\s*>`,
    'i',
  ).exec(block);
  if (!match) return '';
  return match[1]
    .replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, '$1')
    .replace(/&#x([0-9a-f]+);/gi, (_all, code) =>
      String.fromCodePoint(Number.parseInt(code, 16)),
    )
    .replace(/&#(\d+);/g, (_all, code) =>
      String.fromCodePoint(Number.parseInt(code, 10)),
    )
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .trim();
}

function officialStreamUrl(value) {
  try {
    const url = new URL(value);
    if (
      url.protocol === 'https:' &&
      (url.hostname === 'freeway.gov.tw' ||
        url.hostname.endsWith('.freeway.gov.tw'))
    )
      return url.toString();
  } catch {
    // A malformed or non-official URL is not a camera source.
  }
  return '';
}

function cameraFromXml(xml, cameraId) {
  const blocks = String(xml || '').matchAll(
    /<CCTV(?:\s[^>]*)?>([\s\S]*?)<\/CCTV\s*>/gi,
  );
  for (const match of blocks) {
    const block = match[1];
    if (xmlText(block, 'CCTVID') !== cameraId) continue;
    const lat = Number(xmlText(block, 'PositionLat'));
    const lon = Number(xmlText(block, 'PositionLon'));
    const url = officialStreamUrl(xmlText(block, 'VideoStreamURL'));
    if (
      !Number.isFinite(lat) ||
      lat < 20 ||
      lat > 27 ||
      !Number.isFinite(lon) ||
      lon < 118 ||
      lon > 123.5 ||
      !url
    )
      return null;

    const roadName = xmlText(block, 'RoadName') || '國道';
    const direction = xmlText(block, 'RoadDirection').toUpperCase();
    const mile = xmlText(block, 'LocationMile');
    const headingDeg = { N: 0, E: 90, S: 180, W: 270 }[direction] ?? 0;
    return {
      id: cameraId,
      name: [roadName, direction, mile].filter(Boolean).join(' · '),
      city: '台灣',
      cityId: 'taiwan',
      provider: '交通部高速公路局',
      lat,
      lon,
      headingDeg,
      headingConfidence: 'high',
      pitchDeg: -18,
      fovDeg: 56,
      rangeM: 210,
      mountHeightM: 8,
      groundElevationM: 20,
      feedType: 'mjpeg',
      url,
      sourceKind: 'taiwan-freeway',
      license: '交通部高速公路局公開道路 CCTV',
    };
  }
  return null;
}

/** Load one selected official camera for the single-camera MJPEG smoke path. */
export async function loadTaiwanFreewaySourcesFromOpenData({
  fetchImpl = fetch,
  cameraId = process.env.CCTV_TAIWAN_FREEWAY_CAMERA_ID ||
    TAIWAN_FREEWAY_CAMERA_ID,
} = {}) {
  try {
    const response = await fetchImpl(TAIWAN_FREEWAY_FEED_URL, {
      headers: { Accept: 'application/xml' },
      signal: AbortSignal.timeout(CCTV_SOURCE_FETCH_TIMEOUT_MS),
    });
    if (!response.ok) return [];
    const source = cameraFromXml(
      await response.text(),
      String(cameraId).trim(),
    );
    return source ? [source] : [];
  } catch {
    return [];
  }
}
