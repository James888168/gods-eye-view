import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createTdxNewTaipeiLoader,
  createTdxTokenProvider,
  parseTdxNewTaipeiCctv,
  tdxCredentialsFromEnv,
  TDX_NEW_TAIPEI_CCTV_URL,
  TDX_TOKEN_URL,
} from './tdxCity.js';
import { normalizeSourceItem } from './normalize.js';
import { officialCameraPageUrl } from '../../../src/sources/cctvOfficialPage.js';

const ENV = { TDX_CLIENT_ID: 'test-id', TDX_CLIENT_SECRET: 'test-secret' };

const catalog = {
  UpdateTime: '2026-12-11T18:31:01+08:00',
  UpdateInterval: 21600,
  AuthorityCode: 'NWT',
  CCTVs: [
    {
      CCTVID: 'C000002',
      VideoStreamURL: 'https://atis.ntpc.gov.tw/ATIS/ShowFrame4CCTV/C000002',
      PositionLon: 121.46794,
      PositionLat: 25.02261,
      SurveillanceDescription: '板橋文化路1段民生路',
      RoadName: '文化路一段',
      RoadDirection: 'N',
    },
    {
      CCTVID: 'C000002',
      VideoStreamURL: 'https://atis.ntpc.gov.tw/ATIS/ShowFrame4CCTV/C000002',
      PositionLon: 121.46794,
      PositionLat: 25.02261,
      SurveillanceDescription: 'duplicate',
    },
    {
      CCTVID: 'C000005',
      VideoStreamURL: 'https://atis.ntpc.gov.tw/ATIS/ShowFrame4CCTV/C000005',
      PositionLon: 121.50607,
      PositionLat: 25.06361,
      SurveillanceDescription: '台北橋',
    },
    {
      CCTVID: 'T000001',
      VideoStreamURL: 'https://hls.bote.gov.taipei/live/index.html?id=001',
      PositionLon: 121.5164,
      PositionLat: 25.04865,
      SurveillanceDescription: '交工處影像不應註冊',
    },
    {
      CCTVID: 'C-HTTP',
      VideoStreamURL: 'http://atis.ntpc.gov.tw/ATIS/ShowFrame4CCTV/C9',
      PositionLon: 121.5,
      PositionLat: 25.0,
    },
    {
      CCTVID: 'C-LOOKALIKE',
      VideoStreamURL: 'https://atis.ntpc.gov.tw.example.com/x',
      PositionLon: 121.5,
      PositionLat: 25.0,
    },
    {
      CCTVID: 'C-BAD-COORDS',
      VideoStreamURL: 'https://atis.ntpc.gov.tw/ATIS/ShowFrame4CCTV/C7',
      PositionLon: 0,
      PositionLat: 0,
    },
  ],
};

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function fakeTdx({ tokenStatus = 200, catalogStatuses = [200] } = {}) {
  const calls = [];
  let catalogCall = 0;
  let tokenCount = 0;
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (String(url) === TDX_TOKEN_URL) {
      tokenCount += 1;
      if (tokenStatus !== 200) return json({ error: 'nope' }, tokenStatus);
      return json({
        access_token: `token-${tokenCount}`,
        expires_in: 86400,
        token_type: 'Bearer',
      });
    }
    if (String(url) === TDX_NEW_TAIPEI_CCTV_URL) {
      const status =
        catalogStatuses[Math.min(catalogCall, catalogStatuses.length - 1)];
      catalogCall += 1;
      return status === 200 ? json(catalog) : json({ message: 'x' }, status);
    }
    throw new Error(`unexpected fetch ${url}`);
  };
  return {
    calls,
    fetchImpl,
    tokenCalls: () => calls.filter((c) => c.url === TDX_TOKEN_URL),
    catalogCalls: () => calls.filter((c) => c.url === TDX_NEW_TAIPEI_CCTV_URL),
  };
}

test('TDX pack is disabled and makes no request without both credentials', async () => {
  assert.equal(tdxCredentialsFromEnv({}), null);
  assert.equal(tdxCredentialsFromEnv({ TDX_CLIENT_ID: 'a' }), null);
  assert.equal(tdxCredentialsFromEnv({ TDX_CLIENT_SECRET: 'b' }), null);
  const tdx = fakeTdx();
  const load = createTdxNewTaipeiLoader({
    env: { TDX_CLIENT_ID: 'only-id' },
    fetchImpl: tdx.fetchImpl,
  });
  assert.deepEqual(await load(), []);
  assert.equal(tdx.calls.length, 0);
});

test('New Taipei records become positions with an official-page link and no proxied media URL', async () => {
  const sources = parseTdxNewTaipeiCctv(catalog);
  assert.deepEqual(
    sources.map((s) => s.id),
    ['tdx-ntpc:C000002', 'tdx-ntpc:C000005'],
  );
  const first = sources[0];
  assert.equal(first.url, '');
  assert.equal(first.snapshotUrl, '');
  assert.equal(
    first.officialPageUrl,
    'https://atis.ntpc.gov.tw/ATIS/ShowFrame4CCTV/C000002',
  );
  assert.equal(first.name, '板橋文化路1段民生路');
  assert.equal(first.city, '新北市');
  assert.equal(first.sourceKind, 'tdx-official-page');
  assert.equal(first.credit, '資料介接「交通部TDX平臺」');
  assert.equal(first.headingDeg, 0);
  // Taipei (交工處) player pages and non-official hosts are never registered.
  assert.ok(!sources.some((s) => /bote\.gov\.taipei/.test(JSON.stringify(s))));

  const normalized = normalizeSourceItem(first);
  assert.equal(normalized.url, '');
  assert.equal(normalized.snapshotUrl, '');
  assert.equal(normalized.feedType, 'image');
  assert.equal(normalized.officialPageUrl, first.officialPageUrl);
});

test('official-page allowlist accepts only HTTPS atis.ntpc.gov.tw', () => {
  assert.equal(
    officialCameraPageUrl('https://atis.ntpc.gov.tw/ATIS/ShowFrame4CCTV/C1'),
    'https://atis.ntpc.gov.tw/ATIS/ShowFrame4CCTV/C1',
  );
  for (const bad of [
    'http://atis.ntpc.gov.tw/x',
    'https://hls.bote.gov.taipei/live/index.html?id=001',
    'https://atis.ntpc.gov.tw.evil.example/x',
    'https://user:pw@atis.ntpc.gov.tw/x',
    'https://atis.ntpc.gov.tw:8443/x',
    'javascript:alert(1)',
    '',
    null,
  ])
    assert.equal(officialCameraPageUrl(bad), '', String(bad));
  assert.equal(
    normalizeSourceItem({ id: 'x', officialPageUrl: 'https://evil.example/' })
      .officialPageUrl,
    '',
  );
});

test('token is requested with client credentials and cached across loads', async () => {
  const tdx = fakeTdx();
  let clock = 1_000_000;
  const load = createTdxNewTaipeiLoader({
    env: ENV,
    fetchImpl: tdx.fetchImpl,
    now: () => clock,
    cacheMs: 0,
  });
  assert.equal((await load()).length, 2);
  clock += 60 * 60 * 1000;
  assert.equal((await load()).length, 2);
  assert.equal(tdx.tokenCalls().length, 1);
  assert.equal(tdx.catalogCalls().length, 2);

  const tokenCall = tdx.tokenCalls()[0];
  assert.equal(tokenCall.options.method, 'POST');
  const body = new URLSearchParams(tokenCall.options.body);
  assert.equal(body.get('grant_type'), 'client_credentials');
  assert.equal(body.get('client_id'), 'test-id');
  assert.equal(body.get('client_secret'), 'test-secret');
  assert.equal(
    tdx.catalogCalls()[0].options.headers.Authorization,
    'Bearer token-1',
  );
});

test('catalog responses are cached so repeated loads do not refetch', async () => {
  const tdx = fakeTdx();
  const load = createTdxNewTaipeiLoader({ env: ENV, fetchImpl: tdx.fetchImpl });
  await load();
  await load();
  await load();
  assert.equal(tdx.catalogCalls().length, 1);
  assert.equal(tdx.tokenCalls().length, 1);
});

test('a 401 drops the cached token and retries once', async () => {
  const tdx = fakeTdx({ catalogStatuses: [401, 200] });
  const load = createTdxNewTaipeiLoader({ env: ENV, fetchImpl: tdx.fetchImpl });
  assert.equal((await load()).length, 2);
  assert.equal(tdx.tokenCalls().length, 2);
  assert.equal(
    tdx.catalogCalls()[1].options.headers.Authorization,
    'Bearer token-2',
  );
});

test('token requests stay within the per-minute budget and back off after failure', async () => {
  let clock = 0;
  const tdx = fakeTdx({ tokenStatus: 500 });
  const provider = createTdxTokenProvider({
    clientId: 'a',
    clientSecret: 'b',
    fetchImpl: tdx.fetchImpl,
    now: () => clock,
  });
  await assert.rejects(provider.getToken());
  await assert.rejects(provider.getToken(), /backing off/);
  assert.equal(tdx.tokenCalls().length, 1);

  // A healthy provider that keeps losing its token still never exceeds the
  // per-minute budget, which is far below TDX's 20 calls/min/IP limit.
  const ok = fakeTdx();
  const budgeted = createTdxTokenProvider({
    clientId: 'a',
    clientSecret: 'b',
    fetchImpl: ok.fetchImpl,
    now: () => clock,
  });
  let issued = 0;
  for (let i = 0; i < 30; i += 1) {
    budgeted.invalidate();
    try {
      await budgeted.getToken();
      issued += 1;
    } catch {
      // budget spent
    }
  }
  assert.ok(issued <= 20, `issued ${issued}`);
  assert.equal(ok.tokenCalls().length, issued);
  clock += 61 * 1000;
  budgeted.invalidate();
  await budgeted.getToken();
  assert.equal(ok.tokenCalls().length, issued + 1);
});

test('upstream failures keep the last good catalog', async () => {
  let clock = 0;
  let fail = false;
  const tdx = fakeTdx();
  const load = createTdxNewTaipeiLoader({
    env: ENV,
    fetchImpl: async (url, options) => {
      if (fail && String(url) === TDX_NEW_TAIPEI_CCTV_URL) return json({}, 503);
      return tdx.fetchImpl(url, options);
    },
    now: () => clock,
    cacheMs: 1000,
  });
  assert.equal((await load()).length, 2);
  fail = true;
  clock += 5000;
  assert.equal((await load()).length, 2);
});
