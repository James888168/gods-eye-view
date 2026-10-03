import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCatalog } from './catalog.js';
import { createNavigation } from './navigation.js';
import { haversineKm, selectNearbyCameras } from './nearby.js';
import { createCctvSource } from './source.js';
import { createModel } from './model.js';

const waterSource = {
  id: 'taipei-water-pb124',
  name: 'PB124 · 四維路44巷26號',
  city: '臺北市',
  cityId: 'taipei',
  provider: '臺北市政府工務局水利工程處',
  lat: 25.035558,
  lon: 121.546463,
  feedType: 'image',
  sourceKind: 'taipei-water-cctv',
  license: '臺北市資料大平台政府資料開放授權條款',
  credit: '資料來源：臺北市政府工務局水利工程處',
  url: 'https://heocctv2.gov.taipei/channel9/snapshot',
};

function createCatalogParts() {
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
  return { model, calibration };
}

test('official water source reaches the existing catalog and same-origin frame path', async () => {
  const calls = [];
  const source = createCctvSource({
    fetchImpl: async (path) => {
      calls.push(path);
      assert.equal(path, '/api/cctv/sources');
      return {
        ok: true,
        async json() {
          return { sources: [waterSource] };
        },
      };
    },
  });
  const parts = createCatalogParts();
  const catalog = createCatalog({
    state: {},
    services: { locations: { CITY_POIS: {} } },
    parts,
    source,
  });

  const loadedSources = await catalog.loadCameraSources();
  const [camera] = catalog.buildCatalogFromSources(loadedSources);

  assert.deepEqual(calls, ['/api/cctv/sources']);
  assert.equal(camera.id, waterSource.id);
  assert.equal(camera.name, waterSource.name);
  assert.equal(camera.lat, waterSource.lat);
  assert.equal(camera.lon, waterSource.lon);
  assert.equal(camera.provider, waterSource.provider);
  assert.equal(camera.credit, waterSource.credit);
  assert.equal(camera.license, waterSource.license);
  assert.equal(camera.sourceKind, 'taipei-water-cctv');
  assert.equal(camera.feedType, 'image');
  assert.equal(camera.feedConfigured, true);

  const frameUrl = new URL(source.getFrameUrl(camera), 'https://app.example');
  assert.equal(frameUrl.origin, 'https://app.example');
  assert.equal(frameUrl.pathname, '/api/cctv/frame/taipei-water-pb124');
  assert.equal(frameUrl.searchParams.get('lat'), '25.035558');
  assert.equal(frameUrl.searchParams.get('lon'), '121.546463');
});

test('official water coordinates drive nearby selection and nearest-camera navigation', () => {
  const near = { ...waterSource };
  const far = {
    ...waterSource,
    id: 'taipei-water-pb055',
    name: 'PB055 · 仁愛路',
    lat: 25.0415,
    lon: 121.555,
  };
  const nearby = selectNearbyCameras([far, near], {
    lat: 25.0356,
    lon: 121.5465,
  });

  assert.deepEqual(
    nearby.map(({ camera }) => camera.id),
    ['taipei-water-pb124', 'taipei-water-pb055'],
  );
  assert.ok(nearby[0].distanceKm < nearby[1].distanceKm);
  assert.ok(nearby[0].distanceKm > 0);

  const layerState = {
    _viewer: {
      camera: {
        positionCartographic: {
          latitude: (25.035558 * Math.PI) / 180,
          longitude: (121.546463 * Math.PI) / 180,
        },
      },
    },
    _records: [{ camera: far }, { camera: near }],
  };
  const navigation = createNavigation({
    state: layerState,
    services: {},
    parts: { model: { haversineKm } },
  });

  assert.equal(navigation.nearestCameraIdToViewer(), 'taipei-water-pb124');
});
