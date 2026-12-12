import { directionToHeading } from '../../../src/data/directionText.js';
import { CCTV_SOURCE_FETCH_TIMEOUT_MS } from './constants.js';

/**
 * Shared helpers for Taiwan city-government CCTV open-data packs
 * (tainanCity.js, taichungCity.js, keelungCity.js).
 *
 * Each pack reads one free, no-application catalog published under the
 * 政府資料開放授權條款－第1版 and accepts camera URLs only when they are
 * HTTPS on that city's own government host. Nothing here embeds or proxies
 * an official web player: a city whose catalog only links to a viewer page
 * registers the camera as a position plus an outbound official-page link.
 */

export const OPEN_GOVERNMENT_DATA_LICENSE = '政府資料開放授權條款－第1版';

/** TDX / MOTC RoadDirection codes (the road's travel direction). */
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

/** Heading for a road-direction code, or NaN when it is unknown. */
export function roadDirectionHeading(code) {
  const value = String(code || '')
    .trim()
    .toUpperCase();
  if (!value) return NaN;
  return ROAD_DIRECTION_HEADINGS[value] ?? directionToHeading(value, true);
}

/**
 * Return a canonical HTTPS URL when `value` is on an allowed host, else ''.
 * The host must satisfy `isAllowedHost(lowercaseHostname)`; user info and
 * non-default ports are rejected (":443" on https is normalised away).
 *
 * @param {unknown} value
 * @param {(hostname: string) => boolean} isAllowedHost
 */
export function officialHttpsUrl(value, isAllowedHost) {
  if (typeof value !== 'string' || !value.trim()) return '';
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:') return '';
    if (url.username || url.password || url.port) return '';
    if (!isAllowedHost(url.hostname.toLowerCase())) return '';
    return url.toString();
  } catch {
    return '';
  }
}

/** Case-insensitive field read; the first non-empty match wins. */
export function pickField(record, ...names) {
  if (!record || typeof record !== 'object') return '';
  const lower = new Map(
    Object.keys(record).map((key) => [key.trim().toLowerCase(), key]),
  );
  for (const name of names) {
    const key = lower.get(name.toLowerCase());
    if (key === undefined) continue;
    const value = record[key];
    if (value !== undefined && value !== null && String(value).trim() !== '')
      return String(value).trim();
  }
  return '';
}

/**
 * Find the record array in a catalog body: the body itself, or the first
 * array of objects under a common wrapper key (or any top-level key).
 */
export function findRecordArray(json) {
  if (Array.isArray(json)) return json;
  if (!json || typeof json !== 'object') return [];
  const preferred = ['data', 'result', 'records', 'CCTVs', 'items', 'value'];
  for (const key of preferred) {
    const value = json[key];
    if (Array.isArray(value)) return value;
    if (value && typeof value === 'object') {
      const nested = findRecordArray(value);
      if (nested.length) return nested;
    }
  }
  for (const value of Object.values(json)) {
    if (
      Array.isArray(value) &&
      value.some((item) => item && typeof item === 'object')
    )
      return value;
  }
  return [];
}

/**
 * Decode a response body as UTF-8 (BOM stripped); fall back to Big5 when
 * UTF-8 decoding produces replacement characters and Big5 is available.
 *
 * @param {ArrayBuffer|Uint8Array} bytes
 */
export function decodeCatalogText(bytes) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let text = new TextDecoder('utf-8').decode(view);
  if (text.includes('�')) {
    try {
      text = new TextDecoder('big5').decode(view);
    } catch {
      // No Big5 decoder in this runtime: keep the UTF-8 text.
    }
  }
  return text.replace(/^﻿/, '');
}

/**
 * Minimal RFC 4180 CSV parser: quoted fields, doubled quotes, CRLF/LF.
 * Returns objects keyed by the header row (headers trimmed).
 *
 * @param {string} text
 * @returns {Array<Record<string,string>>}
 */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  const source = String(text || '').replace(/^﻿/, '');
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    if (quoted) {
      if (char === '"') {
        if (source[i + 1] === '"') {
          field += '"';
          i += 1;
        } else quoted = false;
      } else field += char;
    } else if (char === '"' && field === '') quoted = true;
    else if (char === ',') {
      row.push(field);
      field = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && source[i + 1] === '\n') i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += char;
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  const nonEmpty = rows.filter((cells) => cells.some((cell) => cell.trim()));
  if (!nonEmpty.length) return [];
  const headers = nonEmpty[0].map((header) => header.trim());
  return nonEmpty.slice(1).map((cells) => {
    const record = {};
    headers.forEach((header, index) => {
      if (header) record[header] = (cells[index] ?? '').trim();
    });
    return record;
  });
}

/** True when lat/lon are finite and inside the [minLat,maxLat,minLon,maxLon] box. */
export function insideBox(lat, lon, [minLat, maxLat, minLon, maxLon]) {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= minLat &&
    lat <= maxLat &&
    lon >= minLon &&
    lon <= maxLon
  );
}

/**
 * Fetch an official catalog. Returns the raw bytes or null on any failure
 * (each pack fails independently and returns [] on null).
 */
export async function fetchCatalogBytes(url, { fetchImpl = fetch, accept }) {
  try {
    const response = await fetchImpl(url, {
      headers: { Accept: accept },
      signal: AbortSignal.timeout(CCTV_SOURCE_FETCH_TIMEOUT_MS),
    });
    if (!response.ok) return null;
    return new Uint8Array(await response.arrayBuffer());
  } catch {
    return null;
  }
}

/** Keep the first source per id. */
export function dedupeById(sources) {
  const byId = new Map();
  for (const source of sources) {
    if (source && !byId.has(source.id)) byId.set(source.id, source);
  }
  return Array.from(byId.values());
}
