import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  loadTaiwanFreewaySourcesFromOpenData,
  TAIWAN_FREEWAY_CAMERA_ID,
  TAIWAN_FREEWAY_FEED_URL,
} from './taiwanFreeway.js';

const xml = `<?xml version="1.0"?>
<CCTVList>
  <CCTV>
    <CCTVID>${TAIWAN_FREEWAY_CAMERA_ID}</CCTVID>
    <VideoStreamURL>https://cctvn.freeway.gov.tw/abs2mjpg/bmjpg?camera=91010</VideoStreamURL>
    <PositionLon>121.550486461248</PositionLon>
    <PositionLat>25.0160514467741</PositionLat>
    <RoadName>國道3甲</RoadName>
    <RoadDirection>W</RoadDirection>
    <LocationMile>0K+180</LocationMile>
  </CCTV>
  <CCTV>
    <CCTVID>CCTV-N3-N-11.000-C</CCTVID>
    <VideoStreamURL>https://cctvn.freeway.gov.tw/abs2mjpg/bmjpg?camera=31100</VideoStreamURL>
    <PositionLon>121.645524063402</PositionLon>
    <PositionLat>25.0714206550595</PositionLat>
    <RoadName>國道3號</RoadName>
    <RoadDirection>N</RoadDirection>
    <LocationMile>11K+000</LocationMile>
  </CCTV>
</CCTVList>`;

test('Freeway Bureau XML loader returns only the selected official MJPEG camera', async () => {
  const calls = [];
  const sources = await loadTaiwanFreewaySourcesFromOpenData({
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return new Response(xml, {
        headers: { 'Content-Type': 'application/xml' },
      });
    },
  });

  assert.equal(calls.length, 1, 'one feed metadata request selects the smoke-test camera');
  assert.equal(calls[0].url, TAIWAN_FREEWAY_FEED_URL);
  assert.equal(calls[0].options.headers.Accept, 'application/xml');
  assert.equal(sources.length, 1, 'the full national catalog is not sent to Cesium');
  assert.deepEqual(sources[0], {
    id: TAIWAN_FREEWAY_CAMERA_ID,
    name: '國道3甲 · W · 0K+180',
    city: '台灣',
    cityId: 'taiwan',
    provider: '交通部高速公路局',
    lat: 25.0160514467741,
    lon: 121.550486461248,
    headingDeg: 270,
    headingConfidence: 'high',
    pitchDeg: -18,
    fovDeg: 56,
    rangeM: 210,
    mountHeightM: 8,
    groundElevationM: 20,
    feedType: 'mjpeg',
    url: 'https://cctvn.freeway.gov.tw/abs2mjpg/bmjpg?camera=91010',
    sourceKind: 'taiwan-freeway',
    license: '交通部高速公路局公開道路 CCTV',
  });
});

test('Freeway Bureau loader ignores non-official stream hosts and malformed coordinates', async () => {
  const unsafe = xml
    .replace('https://cctvn.freeway.gov.tw/', 'https://example.com/')
    .replace('<PositionLat>25.0160514467741</PositionLat>', '<PositionLat>91</PositionLat>');
  const sources = await loadTaiwanFreewaySourcesFromOpenData({
    fetchImpl: async () => new Response(unsafe),
  });
  assert.deepEqual(sources, []);
});
