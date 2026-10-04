const EARTH_RADIUS_KM = 6371;
export const CCTV_NEARBY_LIMIT = 20;
export const CCTV_NEARBY_RADIUS_KM = 10;

function finiteCoordinate(value) {
  return Number.isFinite(Number(value));
}

/** Return great-circle distance in kilometres between two latitude/longitude pairs. */
export function haversineKm(lat1, lon1, lat2, lon2) {
  const firstLat = Number(lat1);
  const firstLon = Number(lon1);
  const secondLat = Number(lat2);
  const secondLon = Number(lon2);
  if (![firstLat, firstLon, secondLat, secondLon].every(Number.isFinite))
    return Number.POSITIVE_INFINITY;
  const toRadians = (value) => (value * Math.PI) / 180;
  const dLat = toRadians(secondLat - firstLat);
  const dLon = toRadians(secondLon - firstLon);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(firstLat)) *
      Math.cos(toRadians(secondLat)) *
      Math.sin(dLon / 2) ** 2;
  return EARTH_RADIUS_KM * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Select and sort a bounded set of cameras around a viewport center.
 * Duplicate IDs are kept once, with the first catalog entry winning.
 */
export function selectNearbyCameras(
  cameras,
  center,
  {
    limit = CCTV_NEARBY_LIMIT,
    maxDistanceKm = Number.POSITIVE_INFINITY,
    distanceFor = haversineKm,
  } = {},
) {
  const centerLat = Number(center?.lat);
  const centerLon = Number(center?.lon);
  const max = Number.isFinite(Number(limit))
    ? Math.max(0, Math.floor(Number(limit)))
    : CCTV_NEARBY_LIMIT;
  const radiusKm = Number.isFinite(Number(maxDistanceKm))
    ? Math.max(0, Number(maxDistanceKm))
    : Number.POSITIVE_INFINITY;
  if (
    max === 0 ||
    !finiteCoordinate(centerLat) ||
    !finiteCoordinate(centerLon) ||
    !Array.isArray(cameras)
  )
    return [];

  const seen = new Set();
  const candidates = [];
  for (const item of cameras) {
    if (!item || typeof item !== 'object') continue;
    const id = String(item.id || '').trim();
    const lat = Number(item.lat);
    const lon = Number(item.lon);
    if (!id || seen.has(id) || !finiteCoordinate(lat) || !finiteCoordinate(lon))
      continue;
    const distanceKm = Number(distanceFor(centerLat, centerLon, lat, lon));
    if (!Number.isFinite(distanceKm) || distanceKm > radiusKm) continue;
    seen.add(id);
    candidates.push({ camera: item, distanceKm });
  }

  candidates.sort(
    (a, b) =>
      a.distanceKm - b.distanceKm || a.camera.id.localeCompare(b.camera.id),
  );
  return candidates.slice(0, max);
}
