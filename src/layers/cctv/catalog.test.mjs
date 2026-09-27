import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCatalog } from './catalog.js';
import { createModel } from './model.js';

test('camera catalog preserves Taiwan Highway road metadata', () => {
  const calibration = {
    normalizeCalibration: (value) => ({
      offsetNorthM: 0,
      offsetEastM: 0,
      headingDeg: 0,
      pitchDeg: 0,
      fovDeg: 0,
      rangeScale: 1,
      heightM: 0,
      ...value,
    }),
  };
  const model = createModel({
    state: {},
    services: { focus: {} },
    parts: { calibration },
  });
  const catalog = createCatalog({
    state: {},
    services: { locations: { CITY_POIS: {} } },
    parts: { model, calibration },
    source: {},
  });

  const [camera] = catalog.buildCatalogFromSources([
    {
      id: 'thb:CCTV-12-0640-027-002',
      name: '台64線 · W · 27K+961',
      city: '台灣',
      provider: '交通部公路局',
      lat: 24.99188,
      lon: 121.5186,
      headingDeg: 270,
      pitchDeg: -18,
      fovDeg: 56,
      rangeM: 210,
      mountHeightM: 8,
      feedType: 'mjpeg',
      url: 'https://cctv-ss08.thb.gov.tw/T64-27K+961',
      sourceKind: 'taiwan-highway',
      code: 'CCTV-12-0640-027-002',
      roadName: '台64線',
      roadDirection: 'W',
      locationMile: '27K+961',
    },
  ]);

  assert.equal(camera.id, 'thb:CCTV-12-0640-027-002');
  assert.equal(camera.roadName, '台64線');
  assert.equal(camera.roadDirection, 'W');
  assert.equal(camera.locationMile, '27K+961');
  assert.equal(camera.feedType, 'mjpeg');
});
