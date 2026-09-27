import { directionToHeading } from '../../../src/data/directionText.js';
import { CCTV_SOURCE_FETCH_TIMEOUT_MS } from './constants.js';

export const TAIWAN_HIGHWAY_FEED_URL =
  'https://cctv-maintain.thb.gov.tw/opendataCCTVs.xml';
export const TAIWAN_HIGHWAY_ID_PREFIX = 'thb:';

const ROAD_DIRECTION_HEADINGS = Object.freeze({
  N: 0,
  NE: 45,
  E: 90,
  SE: 135,
  S: 180,
  SW: 225,
  W: 270,
  NW: 315,
});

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

function officialThbUrl(value) {
  try {
    const url = new URL(value);
    if (
      url.protocol === 'https:' &&
      (url.hostname === 'thb.gov.tw' || url.hostname.endsWith('.thb.gov.tw'))
    )
      return url.toString();
  } catch {
    // A malformed or non-official URL is not a camera source.
  }
  return '';
}

function cameraFromBlock(block) {
  const rawId = xmlText(block, 'CCTVID');
  const url = officialThbUrl(xmlText(block, 'VideoStreamURL'));
  if (!rawId || !url) return null;

  const lat = Number(xmlText(block, 'PositionLat'));
  const lon = Number(xmlText(block, 'PositionLon'));
  if (
    !Number.isFinite(lat) ||
    lat < 20 ||
    lat > 27 ||
    !Number.isFinite(lon) ||
    lon < 118 ||
    lon > 123.5
  )
    return null;

  const roadName = xmlText(block, 'RoadName');
  const roadDirection = xmlText(block, 'RoadDirection').toUpperCase();
  const locationMile = xmlText(block, 'LocationMile');
  const headingDeg =
    ROAD_DIRECTION_HEADINGS[roadDirection] ??
    directionToHeading(roadDirection, true);
  const imageUrl = officialThbUrl(xmlText(block, 'VideoImageURL'));
  return {
    id: `${TAIWAN_HIGHWAY_ID_PREFIX}${rawId}`,
    code: rawId,
    name:
      [roadName, roadDirection, locationMile].filter(Boolean).join(' · ') ||
      rawId,
    city: '台灣',
    cityId: 'taiwan',
    provider: '交通部公路局',
    lat,
    lon,
    headingDeg: Number.isFinite(headingDeg) ? headingDeg : 0,
    headingConfidence: Number.isFinite(headingDeg) ? 'high' : 'low',
    pitchDeg: -18,
    fovDeg: 56,
    rangeM: 210,
    mountHeightM: 8,
    groundElevationM: 0,
    feedType: 'mjpeg',
    url,
    snapshotUrl: imageUrl,
    sourceKind: 'taiwan-highway',
    license: '交通部公路局公開道路 CCTV',
    roadName,
    roadDirection,
    locationMile,
  };
}

/** Load the official Taiwan Highway Bureau provincial-road CCTV catalog. */
export async function loadTaiwanHighwaySourcesFromOpenData({
  fetchImpl = fetch,
} = {}) {
  try {
    const response = await fetchImpl(TAIWAN_HIGHWAY_FEED_URL, {
      headers: { Accept: 'application/xml' },
      signal: AbortSignal.timeout(CCTV_SOURCE_FETCH_TIMEOUT_MS),
    });
    if (!response.ok) return [];
    const sources = [];
    for (const match of String(await response.text()).matchAll(
      /<CCTV(?:\s[^>]*)?>([\s\S]*?)<\/CCTV\s*>/gi,
    )) {
      const source = cameraFromBlock(match[1]);
      if (source) sources.push(source);
    }
    return Array.from(
      new Map(sources.map((source) => [source.id, source])).values(),
    );
  } catch {
    return [];
  }
}
