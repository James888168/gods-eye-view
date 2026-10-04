import assert from 'node:assert/strict';
import { test } from 'node:test';
import { haversineKm, selectNearbyCameras } from './nearby.js';

const camera = (id, lat, lon, provider = 'provider') => ({
  id,
  lat,
  lon,
  provider,
});

test('nearby cameras sort by Haversine distance across providers and keep the distance', () => {
  const result = selectNearbyCameras(
    [
      camera('freeway-far', 25.05, 121.565, 'Taiwan Freeway'),
      camera('highway-near', 25.034, 121.566, 'Taiwan Highway'),
      camera('freeway-near', 25.032, 121.565, 'Taiwan Freeway'),
    ],
    { lat: 25.033, lon: 121.5654 },
  );

  assert.deepEqual(
    result.map(({ camera: item }) => item.id),
    ['freeway-near', 'highway-near', 'freeway-far'],
  );
  assert.ok(result[0].distanceKm < result[1].distanceKm);
  assert.ok(result[0].distanceKm > 0);
});

test('nearby selection deduplicates IDs and caps the result at twenty', () => {
  const cameras = Array.from({ length: 24 }, (_, index) =>
    camera(`camera-${index}`, 25.033 + index * 0.001, 121.5654),
  );
  cameras.push(camera('camera-0', 25.033, 121.5654, 'duplicate provider'));

  const result = selectNearbyCameras(cameras, { lat: 25.033, lon: 121.5654 });

  assert.equal(result.length, 20);
  assert.equal(new Set(result.map(({ camera: item }) => item.id)).size, 20);
  assert.equal(result[0].camera.id, 'camera-0');
});

test('nearby selection returns an empty list for an invalid center or empty catalog', () => {
  assert.deepEqual(selectNearbyCameras([], { lat: 25, lon: 121 }), []);
  assert.deepEqual(
    selectNearbyCameras([camera('a', 25, 121)], { lat: NaN, lon: 121 }),
    [],
  );
});

test('Yonghe nearby selection keeps official road cameras inside the bounded radius', () => {
  const result = selectNearbyCameras(
    [
      camera('thb-yonghe-road', 24.99188, 121.5186, '交通部公路局'),
      camera('freeway-yonghe-road', 25.0160514467741, 121.550486461248, '交通部高速公路局'),
      camera('taipei-far', 25.0471904482179, 121.622958178959, '交通部高速公路局'),
    ],
    { lat: 25.009235, lon: 121.5200703 },
    { maxDistanceKm: 10 },
  );

  assert.deepEqual(
    result.map(({ camera: item }) => item.id),
    ['thb-yonghe-road', 'freeway-yonghe-road'],
  );
  assert.ok(result.every(({ distanceKm }) => distanceKm <= 10));
});

test('a second nearby query replaces the first subset instead of accumulating markers', () => {
  const cameras = [
    camera('taipei', 25.033, 121.5654),
    camera('taoyuan', 24.993, 121.301),
    camera('tainan', 22.997, 120.211),
  ];
  const first = selectNearbyCameras(cameras, { lat: 25.033, lon: 121.5654 });
  const second = selectNearbyCameras(cameras, { lat: 22.997, lon: 120.211 });

  assert.deepEqual(first.map(({ camera: item }) => item.id), ['taipei', 'taoyuan', 'tainan']);
  assert.deepEqual(second.map(({ camera: item }) => item.id), ['tainan', 'taoyuan', 'taipei']);
  assert.equal(new Set(second.map(({ camera: item }) => item.id)).size, second.length);
});

test('haversine distance is approximately one kilometer for one latitude degree fraction', () => {
  const distance = haversineKm(25, 121, 25.009, 121);
  assert.ok(distance > 0.9 && distance < 1.1, `distance=${distance}`);
});
