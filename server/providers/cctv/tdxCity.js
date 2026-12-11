import { directionToHeading } from '../../../src/data/directionText.js';
import { officialCameraPageUrl } from '../../../src/sources/cctvOfficialPage.js';
import { CCTV_SOURCE_FETCH_TIMEOUT_MS } from './constants.js';

/**
 * TDX (交通部運輸資料流通服務) city CCTV catalog — New Taipei only.
 *
 * TDX publishes city CCTV at /v2/Road/Traffic/CCTV/City/{City} for members
 * only (OIDC client_credentials). For New Taipei the VideoStreamURL is an
 * HTML viewer page on atis.ntpc.gov.tw, not a stream or a snapshot, so this
 * pack registers each camera as a position with an outbound link to that
 * official page. `url` and `snapshotUrl` stay empty: nothing here is ever
 * embedded or proxied by the CCTV media/frame routes.
 *
 * Taipei City is deliberately NOT loaded: every TDX Taipei VideoStreamURL is
 * the Traffic Engineering Office's (交工處) hls.bote.gov.taipei player, whose
 * video falls under the office's separate value-added-use contract.
 *
 * Credentials come only from TDX_CLIENT_ID / TDX_CLIENT_SECRET; without both
 * the pack is disabled and makes no network request.
 */

export const TDX_TOKEN_URL =
  'https://tdx.transportdata.tw/auth/realms/TDXConnect/protocol/openid-connect/token';
export const TDX_NEW_TAIPEI_CCTV_URL =
  'https://tdx.transportdata.tw/api/basic/v2/Road/Traffic/CCTV/City/NewTaipei?%24format=JSON';
export const TDX_NEW_TAIPEI_ID_PREFIX = 'tdx-ntpc:';

/** TDX SampleCode README: the token endpoint allows 20 calls/min per IP. */
export const TDX_TOKEN_MAX_PER_MINUTE = 20;
/** Our own budget stays well under the published limit. */
export const TDX_TOKEN_BUDGET_PER_MINUTE = 4;
/** Renew this long before `expires_in` runs out. */
const TOKEN_REFRESH_MARGIN_MS = 10 * 60 * 1000;
/** After a failed token request, wait before asking again. */
const TOKEN_FAILURE_BACKOFF_MS = 60 * 1000;
/** TDX lists UpdateInterval 21600 s for city CCTV; re-read at most hourly. */
export const TDX_CCTV_CACHE_MS = 60 * 60 * 1000;

/** TDX RoadDirection codes (the road's travel direction, not the lens). */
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

const NEW_TAIPEI_PROVIDER = '新北市政府交通局';
const TDX_CREDIT = '資料介接「交通部TDX平臺」';
const TDX_LICENSE = '政府資料開放授權條款－第1版（經交通部 TDX）';

/** Read TDX credentials from the environment; null when either is missing. */
export function tdxCredentialsFromEnv(env = process.env) {
  const clientId = String(env?.TDX_CLIENT_ID || '').trim();
  const clientSecret = String(env?.TDX_CLIENT_SECRET || '').trim();
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

/**
 * Cached OIDC client-credentials token with a per-minute request budget,
 * single-flight renewal and a back-off after failures.
 */
export function createTdxTokenProvider({
  clientId,
  clientSecret,
  fetchImpl = fetch,
  now = () => Date.now(),
  budgetPerMinute = TDX_TOKEN_BUDGET_PER_MINUTE,
} = {}) {
  let token = '';
  let expiresAt = 0;
  let inflight = null;
  let blockedUntil = 0;
  const requestTimes = [];

  const withinBudget = () => {
    const cutoff = now() - 60 * 1000;
    while (requestTimes.length && requestTimes[0] <= cutoff)
      requestTimes.shift();
    return (
      requestTimes.length < Math.min(budgetPerMinute, TDX_TOKEN_MAX_PER_MINUTE)
    );
  };

  async function requestToken() {
    requestTimes.push(now());
    try {
      const body = new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: clientId,
        client_secret: clientSecret,
      });
      const response = await fetchImpl(TDX_TOKEN_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body: body.toString(),
        signal: AbortSignal.timeout(CCTV_SOURCE_FETCH_TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`TDX token HTTP ${response.status}`);
      const json = await response.json();
      const accessToken = String(json?.access_token || '');
      const expiresInS = Number(json?.expires_in);
      if (!accessToken)
        throw new Error('TDX token response had no access_token');
      token = accessToken;
      const lifetimeMs =
        Number.isFinite(expiresInS) && expiresInS > 0
          ? expiresInS * 1000
          : 6 * 60 * 60 * 1000;
      expiresAt =
        now() + Math.max(lifetimeMs - TOKEN_REFRESH_MARGIN_MS, lifetimeMs / 2);
      return token;
    } catch (error) {
      blockedUntil = now() + TOKEN_FAILURE_BACKOFF_MS;
      throw error;
    }
  }

  return {
    /** Resolve a valid token, renewing only when needed and allowed. */
    async getToken() {
      if (token && now() < expiresAt) return token;
      if (inflight) return inflight;
      if (now() < blockedUntil)
        throw new Error('TDX token request backing off');
      if (!withinBudget()) throw new Error('TDX token request budget spent');
      inflight = requestToken().finally(() => {
        inflight = null;
      });
      return inflight;
    },
    /** Drop the cached token (e.g. after a 401). */
    invalidate() {
      token = '';
      expiresAt = 0;
    },
    /** Test/diagnostic view; never exposes the token itself. */
    stats() {
      return {
        hasToken: !!token,
        expiresAt,
        tokenRequests: requestTimes.length,
      };
    },
  };
}

function cameraFromRecord(record) {
  const rawId = String(record?.CCTVID || '').trim();
  if (!rawId) return null;
  const officialPageUrl = officialCameraPageUrl(record?.VideoStreamURL);
  if (!officialPageUrl) return null;

  const lat = Number(record?.PositionLat);
  const lon = Number(record?.PositionLon);
  if (
    !Number.isFinite(lat) ||
    lat < 24.6 ||
    lat > 25.4 ||
    !Number.isFinite(lon) ||
    lon < 121.2 ||
    lon > 122.1
  )
    return null;

  const roadName = String(record?.RoadName || '').trim();
  const roadDirection = String(record?.RoadDirection || '')
    .trim()
    .toUpperCase();
  const description = String(record?.SurveillanceDescription || '').trim();
  const headingDeg = roadDirection
    ? (ROAD_DIRECTION_HEADINGS[roadDirection] ??
      directionToHeading(roadDirection, true))
    : NaN;
  return {
    id: `${TDX_NEW_TAIPEI_ID_PREFIX}${rawId}`,
    code: rawId,
    name: description || roadName || rawId,
    city: '新北市',
    cityId: 'taiwan',
    provider: NEW_TAIPEI_PROVIDER,
    lat,
    lon,
    headingDeg: Number.isFinite(headingDeg) ? headingDeg : undefined,
    headingConfidence: Number.isFinite(headingDeg) ? 'medium' : 'low',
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
    sourceKind: 'tdx-official-page',
    license: TDX_LICENSE,
    credit: TDX_CREDIT,
    roadName,
    roadDirection,
  };
}

/** Parse a TDX City CCTV response body into camera sources. */
export function parseTdxNewTaipeiCctv(json) {
  const records = Array.isArray(json?.CCTVs)
    ? json.CCTVs
    : Array.isArray(json)
      ? json
      : [];
  // First occurrence of a CCTVID wins.
  const byId = new Map();
  for (const record of records) {
    const source = cameraFromRecord(record);
    if (source && !byId.has(source.id)) byId.set(source.id, source);
  }
  return Array.from(byId.values());
}

/** Build a loader with its own token and catalog cache. */
export function createTdxNewTaipeiLoader({
  env = process.env,
  fetchImpl = fetch,
  now = () => Date.now(),
  cacheMs = TDX_CCTV_CACHE_MS,
} = {}) {
  let tokens = null;
  let tokenKey = '';
  let cached = [];
  let cachedAt = 0;

  async function fetchCatalog(token) {
    return fetchImpl(TDX_NEW_TAIPEI_CCTV_URL, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        'Accept-Encoding': 'gzip',
      },
      signal: AbortSignal.timeout(CCTV_SOURCE_FETCH_TIMEOUT_MS),
    });
  }

  return async function loadTdxNewTaipeiSources() {
    const credentials = tdxCredentialsFromEnv(env);
    if (!credentials) return [];
    if (cached.length && now() - cachedAt < cacheMs) return cached;
    const key = credentials.clientId;
    if (!tokens || tokenKey !== key) {
      tokens = createTdxTokenProvider({ ...credentials, fetchImpl, now });
      tokenKey = key;
    }
    try {
      let response = await fetchCatalog(await tokens.getToken());
      if (response.status === 401) {
        tokens.invalidate();
        response = await fetchCatalog(await tokens.getToken());
      }
      if (!response.ok) return cached;
      const sources = parseTdxNewTaipeiCctv(await response.json());
      if (sources.length) {
        cached = sources;
        cachedAt = now();
      }
      return sources.length ? sources : cached;
    } catch {
      return cached;
    }
  };
}

/** Default loader used by the catalog (shares one token cache per process). */
export const loadTdxNewTaipeiSources = createTdxNewTaipeiLoader();
