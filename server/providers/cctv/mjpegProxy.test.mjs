import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { cctvProxy } from '../cctv.js';

const id = 'CCTV-N1-N-10.550-O-汐止南下交流道-1';
const upstreamUrl = 'https://cctvn.freeway.gov.tw/abs2mjpg/bmjpg?camera=11050';
const sources = [
  {
    id,
    name: '國道1號 · N · 10K+550',
    city: '汐止',
    provider: '交通部高速公路局',
    lat: 25.0738,
    lon: 121.6539,
    headingDeg: 0,
    pitchDeg: -18,
    fovDeg: 56,
    rangeM: 210,
    mountHeightM: 8,
    groundElevationM: 20,
    feedType: 'mjpeg',
    url: upstreamUrl,
    sourceKind: 'taiwan-freeway',
    roadName: '國道1號',
    roadDirection: 'N',
    locationMile: '10K+550',
  },
  {
    id: 'hls-camera',
    name: 'HLS regression camera',
    lat: 25,
    lon: 121,
    feedType: 'hls',
    url: 'https://camera.example/live/index.m3u8',
  },
  {
    id: 'snapshot-camera',
    name: 'Snapshot regression camera',
    lat: 25,
    lon: 121,
    feedType: 'image',
    url: 'https://camera.example/frame.jpg',
    snapshotUrl: 'https://camera.example/frame.jpg',
  },
];

function withProxy(t, fetchImpl) {
  const previousEnv = {
    CCTV_SOURCES_JSON: process.env.CCTV_SOURCES_JSON,
    CCTV_PREFER_AUSTIN: process.env.CCTV_PREFER_AUSTIN,
  };
  const previousFetch = globalThis.fetch;
  process.env.CCTV_SOURCES_JSON = JSON.stringify(sources);
  process.env.CCTV_PREFER_AUSTIN = '0';
  globalThis.fetch = fetchImpl;

  const plugin = cctvProxy({ sourceRoot: '/cctv-mjpeg-test-empty' });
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

  return async (path, method = 'GET', { untilFirstChunk = false } = {}) => {
    const req = new EventEmitter();
    Object.assign(req, { url: path, method, headers: {} });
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
    const firstChunk = once(res, 'data');
    const finished = once(res, 'finish');
    await middleware(req, res);
    if (untilFirstChunk) {
      await firstChunk;
      res.destroy();
    } else {
      await finished;
    }
    return {
      statusCode,
      headers,
      body: Buffer.concat(chunks),
      text: Buffer.concat(chunks).toString('utf8'),
    };
  };
}

test('MJPEG is served through same-origin media proxy without exposing the upstream URL', async (t) => {
  const multipart = Buffer.from('--frame\r\nContent-Type: image/jpeg\r\n\r\nframe-data\r\n');
  let requestedUrl = '';
  const dispatch = withProxy(t, async (url) => {
    requestedUrl = url;
    if (url === 'https://camera.example/frame.jpg')
      return new Response('jpeg-frame', {
        headers: { 'Content-Type': 'image/jpeg' },
      });
    return new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(multipart);
      },
    }), {
      headers: { 'Content-Type': 'multipart/x-mixed-replace; boundary=frame' },
    });
  });

  const sourcesResponse = await dispatch('/sources');
  const sourcesPayload = JSON.parse(sourcesResponse.text);
  assert.equal(sourcesPayload.sources.length, 3);
  assert.equal(sourcesPayload.sources[0].feedType, 'mjpeg');
  assert.deepEqual(
    {
      roadName: sourcesPayload.sources[0].roadName,
      roadDirection: sourcesPayload.sources[0].roadDirection,
      locationMile: sourcesPayload.sources[0].locationMile,
    },
    { roadName: '國道1號', roadDirection: 'N', locationMile: '10K+550' },
  );
  assert.doesNotMatch(sourcesResponse.text, /cctvn\.freeway\.gov\.tw|bmjpg/);

  const streamResponse = await dispatch(`/stream/${encodeURIComponent(id)}`);
  const streamPayload = JSON.parse(streamResponse.text);
  assert.equal(streamPayload.feedType, 'mjpeg');
  assert.equal(streamPayload.mediaUrl, `/api/cctv/media/${encodeURIComponent(id)}`);
  assert.doesNotMatch(streamResponse.text, /cctvn\.freeway\.gov\.tw|bmjpg/);

  const mediaResponse = await dispatch(
    `/media/${encodeURIComponent(id)}`,
    'GET',
    { untilFirstChunk: true },
  );
  assert.equal(requestedUrl, upstreamUrl, 'only the server contacts the official camera host');
  assert.equal(mediaResponse.statusCode, 200);
  assert.match(mediaResponse.headers['Content-Type'], /^multipart\/x-mixed-replace/);
  assert.equal(mediaResponse.headers['X-CCTV-Source'], 'live-mjpeg');
  assert.deepEqual(mediaResponse.body, multipart);
  assert.equal(JSON.parse((await dispatch('/health')).text).cameras[0].sourceKind, 'live-mjpeg');

  const hlsPayload = JSON.parse((await dispatch('/stream/hls-camera')).text);
  assert.equal(hlsPayload.feedType, 'hls');
  assert.equal(hlsPayload.mediaUrl, '/api/cctv/media/hls-camera');
  const snapshotResponse = await dispatch('/frame/snapshot-camera');
  assert.equal(snapshotResponse.statusCode, 200);
  assert.equal(snapshotResponse.headers['X-CCTV-Source'], 'upstream-image');
  assert.equal(snapshotResponse.headers['Content-Type'], 'image/jpeg');
  assert.equal(snapshotResponse.text, 'jpeg-frame');
});

test('non-MJPEG responses mark the camera offline and are not relayed as live', async (t) => {
  const dispatch = withProxy(t, async () =>
    new Response('not a multipart stream', {
      headers: { 'Content-Type': 'text/html' },
    }),
  );

  const mediaResponse = await dispatch(`/media/${encodeURIComponent(id)}`);
  assert.equal(mediaResponse.statusCode, 502);
  assert.equal(mediaResponse.headers['Content-Type'], 'application/json');
  assert.match(mediaResponse.text, /Live MJPEG unavailable/);
  const health = JSON.parse((await dispatch('/health')).text).cameras[0];
  assert.equal(health.status, 'degraded');
  assert.equal(health.sourceKind, 'offline');
  assert.equal(health.message, 'Live MJPEG unavailable');
});

test('an upstream MJPEG connection that closes is no longer reported as live', async (t) => {
  const multipart = Buffer.from('--frame\r\nContent-Type: image/jpeg\r\n\r\nframe-data\r\n');
  const dispatch = withProxy(t, async () =>
    new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(multipart);
        controller.close();
      },
    }), {
      headers: { 'Content-Type': 'multipart/x-mixed-replace; boundary=frame' },
    }),
  );

  const mediaResponse = await dispatch(`/media/${encodeURIComponent(id)}`);
  assert.equal(mediaResponse.statusCode, 200);
  assert.equal(mediaResponse.headers['X-CCTV-Source'], 'live-mjpeg');
  assert.deepEqual(mediaResponse.body, multipart);
  const health = JSON.parse((await dispatch('/health')).text).cameras[0];
  assert.equal(health.status, 'degraded');
  assert.equal(health.sourceKind, 'offline');
});

test('upstream 404 is reported as offline for an MJPEG camera', async (t) => {
  const dispatch = withProxy(t, async () =>
    new Response('offline', {
      status: 404,
      headers: { 'Content-Type': 'multipart/x-mixed-replace; boundary=frame' },
    }),
  );

  const mediaResponse = await dispatch(`/media/${encodeURIComponent(id)}`);
  assert.equal(mediaResponse.statusCode, 404);
  const health = JSON.parse((await dispatch('/health')).text).cameras[0];
  assert.equal(health.status, 'degraded');
  assert.equal(health.sourceKind, 'offline');
  assert.equal(health.message, 'Live MJPEG unavailable');
});
