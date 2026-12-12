import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  findRecordArray,
  officialHttpsUrl,
  parseCsv,
  decodeCatalogText,
} from './taiwanCityOpenData.js';
import {
  loadTainanSourcesFromOpenData,
  parseTainanCctv,
  tainanVideoUrl,
  TAINAN_CCTV_FEED_URL,
} from './tainanCity.js';
import {
  loadTaichungSourcesFromOpenData,
  parseTaichungCctv,
  TAICHUNG_CCTV_FEED_URL,
} from './taichungCity.js';
import {
  keelungVideoUrl,
  loadKeelungSourcesFromOpenData,
  parseKeelungCctv,
  KEELUNG_CCTV_FEED_URL,
} from './keelungCity.js';
import { normalizeSourceItem } from './normalize.js';
import { officialCameraPageUrl } from '../../../src/sources/cctvOfficialPage.js';

const jsonResponse = (body) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });

// ---------------------------------------------------------------- helpers

test('officialHttpsUrl accepts only HTTPS on an allowed host without user info or port', () => {
  const allow = (host) => host === 'cctv.klcg.gov.tw';
  assert.equal(
    officialHttpsUrl('https://CCTV.KLCG.GOV.TW:443/9cc4ca1c', allow),
    'https://cctv.klcg.gov.tw/9cc4ca1c',
  );
  assert.equal(officialHttpsUrl('http://cctv.klcg.gov.tw/x', allow), '');
  assert.equal(officialHttpsUrl('https://cctv.klcg.gov.tw:8443/x', allow), '');
  assert.equal(officialHttpsUrl('https://u:p@cctv.klcg.gov.tw/x', allow), '');
  assert.equal(officialHttpsUrl('https://cctv.klcg.gov.tw.evil.tw/x', allow), '');
  assert.equal(officialHttpsUrl('not a url', allow), '');
  assert.equal(officialHttpsUrl(null, allow), '');
});

test('parseCsv handles BOM, quoted commas, doubled quotes and CRLF', () => {
  const rows = parseCsv(
    '﻿A,B,C\r\n1,"x, y","say ""hi"""\r\n\r\n2,,last\n',
  );
  assert.deepEqual(rows, [
    { A: '1', B: 'x, y', C: 'say "hi"' },
    { A: '2', B: '', C: 'last' },
  ]);
});

test('findRecordArray finds bare arrays and common wrappers', () => {
  assert.deepEqual(findRecordArray([{ a: 1 }]), [{ a: 1 }]);
  assert.deepEqual(findRecordArray({ data: [{ a: 1 }] }), [{ a: 1 }]);
  assert.deepEqual(findRecordArray({ result: { records: [{ a: 2 }] } }), [
    { a: 2 },
  ]);
  assert.deepEqual(findRecordArray({ other: [{ a: 3 }] }), [{ a: 3 }]);
  assert.deepEqual(findRecordArray('nope'), []);
});

test('decodeCatalogText strips a UTF-8 BOM', () => {
  const bytes = new TextEncoder().encode('﻿基隆');
  assert.equal(decodeCatalogText(bytes), '基隆');
});

// ---------------------------------------------------------------- Tainan

const tainanCatalog = [
  {
    Location: '北門路二段與北忠街口(向北)',
    wgsx: '120.2156',
    wgsy: '23.0006',
    url: 'https://trafficvideo3.tainan.gov.tw/5a295548',
  },
  {
    Location: 'duplicate',
    wgsx: '120.2156',
    wgsy: '23.0006',
    url: 'https://trafficvideo3.tainan.gov.tw/5a295548',
  },
  {
    // Swapped columns are tolerated.
    Location: '安北路',
    wgsx: '23.00284',
    wgsy: '120.16088',
    url: 'https://trafficvideo2.tainan.gov.tw/192168234005',
  },
  {
    Location: '非官方網域不應註冊',
    wgsx: '120.2',
    wgsy: '23.0',
    url: 'https://example.com/cam.mjpg',
  },
  {
    Location: 'HTTP 不應註冊',
    wgsx: '120.2',
    wgsy: '23.0',
    url: 'http://trafficvideo.tainan.gov.tw/abc',
  },
  {
    Location: '仿冒網域不應註冊',
    wgsx: '120.2',
    wgsy: '23.0',
    url: 'https://trafficvideo.tainan.gov.tw.example.com/abc',
  },
  {
    Location: '座標在台南外不應註冊',
    wgsx: '121.5',
    wgsy: '25.0',
    url: 'https://trafficvideo.tainan.gov.tw/far',
  },
];

test('tainanVideoUrl accepts only trafficvideo*.tainan.gov.tw over HTTPS', () => {
  assert.equal(
    tainanVideoUrl('https://trafficvideo.tainan.gov.tw/aed99d50'),
    'https://trafficvideo.tainan.gov.tw/aed99d50',
  );
  assert.equal(tainanVideoUrl('https://soa.tainan.gov.tw/x'), '');
  assert.equal(tainanVideoUrl('https://trafficvideoX.tainan.gov.tw/x'), '');
});

test('Tainan parser registers official MJPEG cameras only', () => {
  const sources = parseTainanCctv(tainanCatalog);
  assert.deepEqual(
    sources.map((source) => source.id),
    [
      'tainan:trafficvideo3-5a295548',
      'tainan:trafficvideo2-192168234005',
    ],
  );
  const [first, swapped] = sources;
  assert.equal(first.name, '北門路二段與北忠街口(向北)');
  assert.equal(first.city, '臺南市');
  assert.equal(first.provider, '臺南市政府交通局');
  assert.equal(first.feedType, 'mjpeg');
  assert.equal(first.url, 'https://trafficvideo3.tainan.gov.tw/5a295548');
  assert.equal(first.snapshotUrl, '');
  assert.equal(first.lat, 23.0006);
  assert.equal(first.lon, 120.2156);
  assert.equal(first.license, '政府資料開放授權條款－第1版');
  assert.equal(swapped.lat, 23.00284);
  assert.equal(swapped.lon, 120.16088);
});

test('Tainan parser accepts a wrapped catalog body', () => {
  assert.equal(parseTainanCctv({ data: tainanCatalog }).length, 2);
});

test('Tainan loader fetches the official feed and fails closed', async () => {
  const calls = [];
  const sources = await loadTainanSourcesFromOpenData({
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return jsonResponse(tainanCatalog);
    },
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, TAINAN_CCTV_FEED_URL);
  assert.equal(calls[0].options.headers.Accept, 'application/json');
  assert.equal(sources.length, 2);

  assert.deepEqual(
    await loadTainanSourcesFromOpenData({
      fetchImpl: async () => new Response('down', { status: 503 }),
    }),
    [],
  );
  assert.deepEqual(
    await loadTainanSourcesFromOpenData({
      fetchImpl: async () => new Response('<html>', { status: 200 }),
    }),
    [],
  );
  assert.deepEqual(
    await loadTainanSourcesFromOpenData({
      fetchImpl: async () => {
        throw new Error('network');
      },
    }),
    [],
  );
});

test('Tainan sources survive catalog normalization as MJPEG', () => {
  const [source] = parseTainanCctv(tainanCatalog);
  const normalized = normalizeSourceItem(source, 0);
  assert.equal(normalized.id, 'tainan:trafficvideo3-5a295548');
  assert.equal(normalized.feedType, 'mjpeg');
  assert.equal(normalized.url, 'https://trafficvideo3.tainan.gov.tw/5a295548');
});

// ---------------------------------------------------------------- Taichung

const taichungCatalog = [
  {
    cctvid: '66000C000001',
    roadsection:
      '中清路/環中路(右側車流往文心路),Zhongqing Rd./Huanzhong Rd. (Right side Traffic flow to Wenxin Rd.)',
    px: '120.6556',
    py: '24.19963',
    url: 'https://motoretag.taichung.gov.tw/ATIS_TCC/Device/Showcctv?id=C000001',
    status: '0',
  },
  {
    cctvid: '66000C000001',
    roadsection: 'duplicate',
    px: '120.6556',
    py: '24.19963',
    url: 'https://motoretag.taichung.gov.tw/ATIS_TCC/Device/Showcctv?id=C000001',
  },
  {
    cctvid: '66000C000002',
    roadsection: '中清路/經貿七路',
    px: '120.6598',
    py: '24.19304',
    url: 'https://e-traffic.taichung.gov.tw/ATIS_TCC/Device/Showcctv?id=C000002',
  },
  {
    cctvid: 'BAD-HOST',
    roadsection: '非官方網域不應註冊',
    px: '120.66',
    py: '24.19',
    url: 'https://example.com/Showcctv?id=1',
  },
  {
    cctvid: 'BAD-HTTP',
    roadsection: 'HTTP 不應註冊',
    px: '120.66',
    py: '24.19',
    url: 'http://motoretag.taichung.gov.tw/ATIS_TCC/Device/Showcctv?id=9',
  },
  {
    cctvid: 'BAD-COORDS',
    roadsection: '座標在台中外不應註冊',
    px: '121.5',
    py: '25.0',
    url: 'https://motoretag.taichung.gov.tw/ATIS_TCC/Device/Showcctv?id=8',
  },
];

test('Taichung parser registers positions with official-page links only', () => {
  const sources = parseTaichungCctv(taichungCatalog);
  assert.deepEqual(
    sources.map((source) => source.id),
    ['taichung:66000C000001', 'taichung:66000C000002'],
  );
  const [first] = sources;
  assert.equal(first.name, '中清路/環中路(右側車流往文心路)');
  assert.equal(first.city, '臺中市');
  assert.equal(first.provider, '臺中市政府交通局');
  assert.equal(first.url, '', 'the viewer page is never proxied');
  assert.equal(first.snapshotUrl, '');
  assert.equal(
    first.officialPageUrl,
    'https://motoretag.taichung.gov.tw/ATIS_TCC/Device/Showcctv?id=C000001',
  );
  assert.equal(first.sourceKind, 'taichung-official-page');
  assert.equal(first.lat, 24.19963);
  assert.equal(first.lon, 120.6556);
  assert.equal(first.status, '0');
});

test('Taichung loader fetches the no-auth feed and fails closed', async () => {
  const calls = [];
  const sources = await loadTaichungSourcesFromOpenData({
    fetchImpl: async (url) => {
      calls.push(url);
      return jsonResponse({ data: taichungCatalog });
    },
  });
  assert.deepEqual(calls, [TAICHUNG_CCTV_FEED_URL]);
  assert.equal(sources.length, 2);
  assert.deepEqual(
    await loadTaichungSourcesFromOpenData({
      fetchImpl: async () => new Response('', { status: 500 }),
    }),
    [],
  );
});

test('Taichung official page survives normalization with an empty stream URL', () => {
  const [source] = parseTaichungCctv(taichungCatalog);
  const normalized = normalizeSourceItem(source, 0);
  assert.equal(normalized.url, '');
  assert.equal(
    normalized.officialPageUrl,
    'https://motoretag.taichung.gov.tw/ATIS_TCC/Device/Showcctv?id=C000001',
  );
});

test('official page hosts include Taichung ATIS and still reject look-alikes', () => {
  assert.ok(
    officialCameraPageUrl(
      'https://e-traffic.taichung.gov.tw/ATIS_TCC/Device/Showcctv?id=C000001',
    ),
  );
  assert.equal(
    officialCameraPageUrl('https://motoretag.taichung.gov.tw.example.com/x'),
    '',
  );
  assert.equal(officialCameraPageUrl('https://trafficvideo.tainan.gov.tw/x'), '');
});

// ---------------------------------------------------------------- Keelung

const keelungCsv = [
  'CCTVID,AuthorityCode,LinkID,VideoStreamURL,LocationType,PositionLon,PositionLat,SurveillanceType,SurveillanceDescription,RoadID,RoadName,RoadClass,RoadDirection,UpdateTime',
  'T000003,KEE,6101610500020C,https://CCTV.KLCG.GOV.TW:443/41b0eff2,1,121.76052,25.14195,2,中正路 祥豐街 豐稔路,610161C,祥豐街,6,SW,2023/7/28 10:10',
  'T000003,KEE,6101610500020C,https://CCTV.KLCG.GOV.TW:443/41b0eff2,1,121.76052,25.14195,2,duplicate,610161C,祥豐街,6,SW,2023/7/28 10:10',
  'T000007,KEE,6100990200050C,https://CCTV.KLCG.GOV.TW:443/facd4662,1,121.76443,25.12823,2,"東信路, 崇法街",610099C,東明路,6,E,2023/7/28 10:10',
  'T-HTTP,KEE,x,http://cctv.klcg.gov.tw/aaaa,1,121.76,25.13,2,HTTP 不應註冊,x,x,6,N,',
  'T-HOST,KEE,x,https://cctv.klcg.gov.tw.example.com/aaaa,1,121.76,25.13,2,仿冒網域不應註冊,x,x,6,N,',
  'T-COORD,KEE,x,https://cctv.klcg.gov.tw/bbbb,1,120.2,23.0,2,座標在基隆外不應註冊,x,x,6,N,',
].join('\r\n');

test('keelungVideoUrl accepts only HTTPS on cctv.klcg.gov.tw', () => {
  assert.equal(
    keelungVideoUrl('https://CCTV.KLCG.GOV.TW:443/9cc4ca1c'),
    'https://cctv.klcg.gov.tw/9cc4ca1c',
  );
  assert.equal(keelungVideoUrl('https://www.klcg.gov.tw/9cc4ca1c'), '');
});

test('Keelung parser registers official MJPEG cameras with road headings', () => {
  const sources = parseKeelungCctv(keelungCsv);
  assert.deepEqual(
    sources.map((source) => source.id),
    ['keelung:T000003', 'keelung:T000007'],
  );
  const [first, second] = sources;
  assert.equal(first.name, '中正路 祥豐街 豐稔路');
  assert.equal(first.city, '基隆市');
  assert.equal(first.provider, '基隆市政府交通處');
  assert.equal(first.feedType, 'mjpeg');
  assert.equal(first.url, 'https://cctv.klcg.gov.tw/41b0eff2');
  assert.equal(first.snapshotUrl, '', 'no unpublished snapshot URL is derived');
  assert.equal(first.headingDeg, 225);
  assert.equal(first.roadName, '祥豐街');
  assert.equal(second.name, '東信路, 崇法街');
  assert.equal(second.headingDeg, 90);
});

test('Keelung loader fetches the official CSV and fails closed', async () => {
  const calls = [];
  const sources = await loadKeelungSourcesFromOpenData({
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return new Response(new TextEncoder().encode(`﻿${keelungCsv}`), {
        status: 200,
        headers: { 'Content-Type': 'text/csv' },
      });
    },
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, KEELUNG_CCTV_FEED_URL);
  assert.equal(calls[0].options.headers.Accept, 'text/csv');
  assert.equal(sources.length, 2);
  assert.deepEqual(
    await loadKeelungSourcesFromOpenData({
      fetchImpl: async () => {
        throw new Error('network');
      },
    }),
    [],
  );
});
