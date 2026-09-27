import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  loadTaiwanHighwaySourcesFromOpenData,
  TAIWAN_HIGHWAY_FEED_URL,
} from './taiwanHighway.js';

const xml = `<?xml version="1.0"?>
<CCTVList xmlns="http://traffic.transportdata.tw/standard/traffic/schema/">
  <UpdateTime>2026-09-27T21:10:06+08:00</UpdateTime>
  <CCTVs>
    <CCTV>
      <CCTVID>CCTV-12-0640-027-002</CCTVID>
      <VideoStreamURL>https://cctv-ss08.thb.gov.tw:443/T64-27K+961</VideoStreamURL>
      <VideoImageURL>https://cctv-ss08.thb.gov.tw:443/T64-27K+961/snapshot</VideoImageURL>
      <PositionLon>121.51860</PositionLon>
      <PositionLat>24.99188</PositionLat>
      <RoadName>台64線</RoadName>
      <RoadDirection>W</RoadDirection>
      <LocationMile>27K+961</LocationMile>
    </CCTV>
    <CCTV>
      <CCTVID>CCTV-12-0640-027-002</CCTVID>
      <VideoStreamURL>https://cctv-ss08.thb.gov.tw:443/T64-27K+961</VideoStreamURL>
      <VideoImageURL>https://cctv-ss08.thb.gov.tw:443/T64-27K+961/snapshot</VideoImageURL>
      <PositionLon>121.51860</PositionLon>
      <PositionLat>24.99188</PositionLat>
      <RoadName>台64線</RoadName>
      <RoadDirection>W</RoadDirection>
      <LocationMile>27K+961</LocationMile>
    </CCTV>
    <CCTV>
      <CCTVID>CCTV-UNSAFE</CCTVID>
      <VideoStreamURL>https://example.com/camera.mjpg</VideoStreamURL>
      <PositionLon>121.5654</PositionLon>
      <PositionLat>25.0330</PositionLat>
      <RoadName>不應註冊</RoadName>
      <RoadDirection>N</RoadDirection>
      <LocationMile>0K+000</LocationMile>
    </CCTV>
    <CCTV>
      <CCTVID>CCTV-BAD-COORDS</CCTVID>
      <VideoStreamURL>https://cctv-ss08.thb.gov.tw:443/bad</VideoStreamURL>
      <PositionLon>181</PositionLon>
      <PositionLat>25</PositionLat>
      <RoadName>不應註冊</RoadName>
      <RoadDirection>N</RoadDirection>
      <LocationMile>0K+000</LocationMile>
    </CCTV>
  </CCTVs>
</CCTVList>`;

test('Taiwan Highway loader normalizes official MJPEG sources with namespaced IDs and road metadata', async () => {
  const calls = [];
  const sources = await loadTaiwanHighwaySourcesFromOpenData({
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return new Response(xml, {
        status: 200,
        headers: { 'Content-Type': 'application/xml' },
      });
    },
  });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, TAIWAN_HIGHWAY_FEED_URL);
  assert.equal(calls[0].options.headers.Accept, 'application/xml');
  assert.deepEqual(sources, [
    {
      id: 'thb:CCTV-12-0640-027-002',
      code: 'CCTV-12-0640-027-002',
      name: '台64線 · W · 27K+961',
      city: '台灣',
      cityId: 'taiwan',
      provider: '交通部公路局',
      lat: 24.99188,
      lon: 121.5186,
      headingDeg: 270,
      headingConfidence: 'high',
      pitchDeg: -18,
      fovDeg: 56,
      rangeM: 210,
      mountHeightM: 8,
      groundElevationM: 0,
      feedType: 'mjpeg',
      url: 'https://cctv-ss08.thb.gov.tw/T64-27K+961',
      snapshotUrl: 'https://cctv-ss08.thb.gov.tw/T64-27K+961/snapshot',
      sourceKind: 'taiwan-highway',
      license: '交通部公路局公開道路 CCTV',
      roadName: '台64線',
      roadDirection: 'W',
      locationMile: '27K+961',
    },
  ]);
});

test('Taiwan Highway loader returns an empty catalog on upstream failure', async () => {
  const sources = await loadTaiwanHighwaySourcesFromOpenData({
    fetchImpl: async () => new Response('upstream unavailable', { status: 503 }),
  });
  assert.deepEqual(sources, []);
});
