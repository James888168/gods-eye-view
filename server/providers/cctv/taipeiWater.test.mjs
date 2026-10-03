import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { createCctvCatalog } from './catalog.js';
import * as cctvSources from './sources.js';
import { cctvProxy } from '../cctv.js';

const catalogUrl =
  'https://wic.gov.taipei/OpenData/API/Image/Get?stationNo=&loginId=cctv&dataKey=03BA6786';
const positionsUrl =
  'https://data.taipei/api/dataset/1b061a94-a811-424f-aa97-bd0a4e5697c1/resource/5f05dda5-a952-428b-920e-a21d6468611b/download';

test('Taipei Water CCTV joins official station positions and rejects non-official snapshot hosts', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    if (url === catalogUrl) {
      return new Response(
        JSON.stringify({
          count: 4,
          data: [
            {
              stationNo: 'PB124',
              stationName: '四維路44巷26號',
              url: 'https://heocctv2.gov.taipei/channel9/snapshot',
            },
            {
              stationNo: 'PB055',
              stationName: '彩虹橋(松山分局)',
              url: 'https://heocctv3.gov.taipei/channel55//snapshot',
            },
            {
              stationNo: 'UNSAFE',
              stationName: '非官方來源',
              url: 'https://example.com/not-a-taipei-snapshot',
            },
            {
              stationNo: 'NOLOC',
              stationName: '缺少座標',
              url: 'https://heocctv2.gov.taipei/channel99/snapshot',
            },
          ],
        }),
        { headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url === positionsUrl) {
      return new Response(
        'NO,站碼,站名,經度,緯度\n' +
          '1,PB124,四維路44巷26號,121.546463,25.035558\n' +
          '2,PB055,彩虹橋(松山分局),121.576518,25.05142\n',
        { headers: { 'Content-Type': 'text/csv;charset=UTF-8' } },
      );
    }
    throw new Error(`unexpected fixture URL: ${url}`);
  };

  assert.equal(
    typeof cctvSources.loadTaipeiWaterSourcesFromOpenData,
    'function',
    'the Taipei Water source loader must exist',
  );
  const sources = await cctvSources.loadTaipeiWaterSourcesFromOpenData({
    fetchImpl,
  });

  assert.deepEqual(
    sources.map(({ id, name, lat, lon, feedType, url, snapshotUrl }) => ({
      id,
      name,
      lat,
      lon,
      feedType,
      url,
      snapshotUrl,
    })),
    [
      {
        id: 'taipei-water-pb124',
        name: 'PB124 · 四維路44巷26號',
        lat: 25.035558,
        lon: 121.546463,
        feedType: 'image',
        url: 'https://heocctv2.gov.taipei/channel9/snapshot',
        snapshotUrl: 'https://heocctv2.gov.taipei/channel9/snapshot',
      },
      {
        id: 'taipei-water-pb055',
        name: 'PB055 · 彩虹橋(松山分局)',
        lat: 25.05142,
        lon: 121.576518,
        feedType: 'image',
        url: 'https://heocctv3.gov.taipei/channel55//snapshot',
        snapshotUrl: 'https://heocctv3.gov.taipei/channel55//snapshot',
      },
    ],
  );
  assert.equal(sources[0].provider, '臺北市政府工務局水利工程處');
  assert.equal(sources[0].credit, '資料來源：臺北市政府工務局水利工程處');
  assert.equal(sources[0].sourceKind, 'taipei-water-cctv');
  assert.deepEqual(new Set(calls), new Set([catalogUrl, positionsUrl]));
});

function withWaterProxy(t, fetchImpl) {
  const previousEnv = {
    CCTV_SOURCES_JSON: process.env.CCTV_SOURCES_JSON,
    CCTV_PREFER_AUSTIN: process.env.CCTV_PREFER_AUSTIN,
  };
  const previousFetch = globalThis.fetch;
  process.env.CCTV_SOURCES_JSON = JSON.stringify([
    {
      id: 'taipei-water-pb124',
      name: 'PB124 · 四維路44巷26號',
      city: '臺北市',
      cityId: 'taipei',
      provider: '臺北市政府工務局水利工程處',
      lat: 25.035558,
      lon: 121.546463,
      feedType: 'image',
      url: 'https://heocctv2.gov.taipei/channel9/snapshot',
      snapshotUrl: 'https://heocctv2.gov.taipei/channel9/snapshot',
      sourceKind: 'taipei-water-cctv',
      license: '臺北市資料大平台政府資料開放授權條款',
      credit: '資料來源：臺北市政府工務局水利工程處',
    },
  ]);
  process.env.CCTV_PREFER_AUSTIN = '0';
  globalThis.fetch = fetchImpl;

  const plugin = cctvProxy({ sourceRoot: '/cctv-water-test-empty' });
  let middleware;
  const server = {
    httpServer: new EventEmitter(),
    middlewares: { use: (_path, handler) => (middleware = handler) },
  };
  plugin.configureServer(server);

  t.after(() => {
    server.httpServer.emit('close');
    globalThis.fetch = previousFetch;
    for (const [key, value] of Object.entries(previousEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  return async (path) => {
    const req = new EventEmitter();
    Object.assign(req, { url: path, method: 'GET', headers: {} });
    const res = new PassThrough();
    let statusCode = null;
    let headers = {};
    res.writeHead = (status, nextHeaders = {}) => {
      statusCode = status;
      headers = nextHeaders;
      return res;
    };
    const chunks = [];
    res.on('data', (chunk) => chunks.push(chunk));
    const finished = once(res, 'finish');
    await middleware(req, res);
    await finished;
    const body = Buffer.concat(chunks);
    return { statusCode, headers, body, text: body.toString('utf8') };
  };
}

test('Taipei Water snapshot uses the existing frame path and preserves attribution', async (t) => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
  let requestedUrl = '';
  const dispatch = withWaterProxy(t, async (url) => {
    requestedUrl = url;
    return new Response(jpeg, { headers: { 'Content-Type': 'image/jpeg' } });
  });

  const sourcesResponse = await dispatch('/sources');
  const source = JSON.parse(sourcesResponse.text).sources[0];
  assert.equal(source.provider, '臺北市政府工務局水利工程處');
  assert.equal(source.credit, '資料來源：臺北市政府工務局水利工程處');
  assert.equal(source.feedType, 'image');
  assert.equal(source.sourceKind, 'taipei-water-cctv');
  assert.doesNotMatch(sourcesResponse.text, /heocctv2\.gov\.taipei/);

  const frameResponse = await dispatch('/frame/taipei-water-pb124');
  assert.equal(requestedUrl, 'https://heocctv2.gov.taipei/channel9/snapshot');
  assert.equal(frameResponse.statusCode, 200);
  assert.equal(frameResponse.headers['Content-Type'], 'image/jpeg');
  assert.equal(frameResponse.headers['X-CCTV-Source'], 'upstream-image');
  assert.deepEqual(frameResponse.body, jpeg);
});

test('Taipei Water attribution survives catalog cap, cache, and single-flight', async (t) => {
  const previousEnv = {
    CCTV_SOURCES_JSON: process.env.CCTV_SOURCES_JSON,
    CCTV_PREFER_AUSTIN: process.env.CCTV_PREFER_AUSTIN,
    CCTV_MAX_SOURCES: process.env.CCTV_MAX_SOURCES,
  };
  t.after(() => {
    for (const [key, value] of Object.entries(previousEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  process.env.CCTV_SOURCES_JSON = JSON.stringify([
    {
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
    },
    {
      id: 'taipei-water-pb055',
      name: 'PB055 · 彩虹橋(松山分局)',
      city: '臺北市',
      cityId: 'taipei',
      provider: '臺北市政府工務局水利工程處',
      lat: 25.05142,
      lon: 121.576518,
      feedType: 'image',
      sourceKind: 'taipei-water-cctv',
      license: '臺北市資料大平台政府資料開放授權條款',
      credit: '資料來源：臺北市政府工務局水利工程處',
      url: 'https://heocctv3.gov.taipei/channel55/snapshot',
    },
    ...Array.from({ length: 7 }, (_, index) => ({
      id: `taipei-water-test-${index}`,
      name: `測試站 ${index}`,
      city: '臺北市',
      cityId: 'taipei',
      provider: '臺北市政府工務局水利工程處',
      lat: 25.06 + index * 0.001,
      lon: 121.58 + index * 0.001,
      feedType: 'image',
      sourceKind: 'taipei-water-cctv',
      license: '臺北市資料大平台政府資料開放授權條款',
      credit: '資料來源：臺北市政府工務局水利工程處',
      url: 'https://heocctv2.gov.taipei/channel9/snapshot',
    })),
  ]);
  process.env.CCTV_PREFER_AUSTIN = '0';
  process.env.CCTV_MAX_SOURCES = '8';

  const getSources = createCctvCatalog({
    sourceRoot: '/cctv-water-test-empty',
  });
  const [first, second] = await Promise.all([getSources(), getSources()]);

  assert.strictEqual(first, second);
  assert.equal(first.length, 8);
  assert.equal(first[0].id, 'taipei-water-pb124');
  assert.equal(first[0].provider, '臺北市政府工務局水利工程處');
  assert.equal(first[0].credit, '資料來源：臺北市政府工務局水利工程處');
  assert.equal(first[0].sourceKind, 'taipei-water-cctv');
  assert.equal(first[0].feedType, 'image');

  process.env.CCTV_SOURCES_JSON = JSON.stringify([
    { id: 'changed-after-cache', sourceKind: 'not-taipei-water' },
  ]);
  const cached = await getSources();
  assert.strictEqual(cached, first);
  assert.equal(cached[0].id, 'taipei-water-pb124');
});
