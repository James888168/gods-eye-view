/**
 * Official camera web pages the CCTV panel may link out to.
 *
 * Some official catalogs publish a camera only as an HTML viewer page (for
 * example New Taipei's ATIS "ShowFrame4CCTV" component), not as an HLS,
 * MJPEG or JPEG URL, and Taichung's ATIS_TCC "Showcctv" viewer page). Those
 * pages are offered as a plain outbound link: the
 * app never embeds them in an iframe and the server never fetches or proxies
 * them. Only HTTPS pages on these exact hosts are accepted.
 */
export const CCTV_OFFICIAL_PAGE_HOSTS = Object.freeze([
  'atis.ntpc.gov.tw',
  'motoretag.taichung.gov.tw',
  'e-traffic.taichung.gov.tw',
]);

/**
 * Return a canonical official camera-page URL, or '' when the value is not an
 * HTTPS URL on an allowed host (no credentials, no non-default port).
 *
 * @param {unknown} value
 * @returns {string}
 */
export function officialCameraPageUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return '';
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:') return '';
    if (url.username || url.password || url.port) return '';
    if (!CCTV_OFFICIAL_PAGE_HOSTS.includes(url.hostname.toLowerCase()))
      return '';
    return url.toString();
  } catch {
    return '';
  }
}
