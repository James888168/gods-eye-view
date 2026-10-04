import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';

import * as geminiProvider from '../../server/providers/gemini.js';

function responseRecorder() {
  let body = '';
  return {
    get body() {
      return body;
    },
    statusCode: 200,
    setHeader() {},
    end(value = '') {
      body += value;
    },
  };
}

function request(body) {
  const stream = Readable.from([Buffer.from(body)]);
  stream.method = 'POST';
  return stream;
}

test('Gemini command endpoint returns one allowlisted function call', async () => {
  let receivedKey;
  let requestConfig;
  const handler = geminiProvider.createGeminiCommandHandler({
    resolveApiKey: () => 'server-gemini-secret',
    model: 'gemini-test-text',
    createClient: (apiKey) => {
      receivedKey = apiKey;
      return {
        models: {
          generateContent: async (options) => {
            requestConfig = options;
            return {
              functionCalls: [
                {
                  name: 'fly_to_location',
                  args: { query: '台北 101' },
                },
              ],
            };
          },
        },
      };
    },
  });
  const response = responseRecorder();

  await handler(request(JSON.stringify({ transcript: '帶我去台北 101' })), response);

  assert.equal(response.statusCode, 200);
  assert.equal(receivedKey, 'server-gemini-secret');
  assert.deepEqual(JSON.parse(response.body), {
    name: 'fly_to_location',
    args: { query: '台北 101' },
  });
  assert.equal(response.body.includes('server-gemini-secret'), false);
  assert.equal(requestConfig.model, 'gemini-test-text');
  assert.equal(requestConfig.contents, '帶我去台北 101');
  assert.equal(
    requestConfig.config.toolConfig.functionCallingConfig.mode,
    'ANY',
  );
  assert.deepEqual(
    requestConfig.config.toolConfig.functionCallingConfig.allowedFunctionNames,
    [
      'fly_to_location',
      'zoom_to_globe',
      'set_layer_visibility',
      'orbit_around_target',
      'control_cctv',
      'unsupported_action',
    ],
  );
  assert.deepEqual(
    requestConfig.config.tools[0].functionDeclarations.map(({ name }) => name),
    [
      'fly_to_location',
      'zoom_to_globe',
      'set_layer_visibility',
      'orbit_around_target',
      'control_cctv',
      'unsupported_action',
    ],
  );
});

test('Gemini command endpoint maps nearby and nearest CCTV language to one action', async () => {
  const calls = new Map([
    [
      '顯示這附近的 CCTV',
      { name: 'control_cctv', args: { mode: 'nearby' } },
    ],
    [
      '顯示附近的道路攝影機',
      { name: 'control_cctv', args: { mode: 'nearby' } },
    ],
    [
      '顯示附近監視器',
      { name: 'control_cctv', args: { mode: 'nearby' } },
    ],
    [
      '打開最近的 CCTV',
      { name: 'control_cctv', args: { mode: 'nearest' } },
    ],
    [
      '打開最近的道路攝影機',
      { name: 'control_cctv', args: { mode: 'nearest' } },
    ],
    [
      '顯示永和附近的省道 CCTV',
      {
        name: 'control_cctv',
        args: { mode: 'nearby', locationQuery: '新北市永和區' },
      },
    ],
    [
      '打開永和最近的公路 CCTV',
      {
        name: 'control_cctv',
        args: { mode: 'nearest', locationQuery: '新北市永和區' },
      },
    ],
  ]);
  const handler = geminiProvider.createGeminiCommandHandler({
    resolveApiKey: () => 'server-gemini-secret',
    createClient: () => ({
      models: {
        generateContent: async ({ contents }) => ({
          functionCalls: [calls.get(contents)],
        }),
      },
    }),
  });

  for (const [transcript, expected] of calls) {
    const response = responseRecorder();
    await handler(request(JSON.stringify({ transcript })), response);
    assert.equal(response.statusCode, 200);
    assert.deepEqual(JSON.parse(response.body), expected);
  }
});

test('Gemini command endpoint returns unsupported_action without a GEV action', async () => {
  let requestConfig;
  const handler = geminiProvider.createGeminiCommandHandler({
    resolveApiKey: () => 'server-gemini-secret',
    createClient: () => ({
      models: {
        generateContent: async (options) => {
          requestConfig = options;
          return {
            functionCalls: [
              { name: 'unsupported_action', args: { reason: 'weather control' } },
            ],
          };
        },
      },
    }),
  });
  const response = responseRecorder();

  await handler(request(JSON.stringify({ transcript: '幫我讓天空下雪' })), response);

  assert.equal(response.statusCode, 200);
  assert.deepEqual(JSON.parse(response.body), {
    name: 'unsupported_action',
    args: { reason: 'weather control' },
  });
  assert.equal(
    requestConfig.config.toolConfig.functionCallingConfig.mode,
    'ANY',
  );
});

test('Gemini command endpoint preserves orbit query, degrees, and duration arguments', async () => {
  const calls = new Map([
    [
      '繞著台北 101 轉一圈',
      { name: 'orbit_around_target', args: { query: '台北 101', degrees: 360 } },
    ],
    [
      '用 10 秒繞台北 101 一圈',
      {
        name: 'orbit_around_target',
        args: { query: '台北 101', degrees: 360, duration: 10 },
      },
    ],
    [
      '環繞目前目標 180 度',
      { name: 'orbit_around_target', args: { degrees: 180 } },
    ],
  ]);
  const handler = geminiProvider.createGeminiCommandHandler({
    resolveApiKey: () => 'server-gemini-secret',
    createClient: () => ({
      models: {
        generateContent: async ({ contents }) => ({
          functionCalls: [calls.get(contents)],
        }),
      },
    }),
  });

  for (const [transcript, expected] of calls) {
    const response = responseRecorder();
    await handler(request(JSON.stringify({ transcript })), response);
    assert.equal(response.statusCode, 200);
    assert.deepEqual(JSON.parse(response.body), expected);
  }
});

test('Gemini command endpoint refuses an unset key without calling Google', async () => {
  let calls = 0;
  const handler = geminiProvider.createGeminiCommandHandler({
    resolveApiKey: () => '',
    createClient: () => {
      calls++;
      return {};
    },
  });
  const response = responseRecorder();

  await handler(request(JSON.stringify({ transcript: '回到地球全景' })), response);

  assert.equal(response.statusCode, 503);
  assert.equal(calls, 0);
});

test('Gemini provider mounts the live token and command endpoints', () => {
  const mounted = [];
  const plugin = geminiProvider.geminiLiveProxy({
    liveToken: { resolveApiKey: () => '' },
    command: { resolveApiKey: () => '' },
  });

  plugin.configureServer({
    middlewares: {
      use(path) {
        mounted.push(path);
      },
    },
  });

  assert.deepEqual(mounted, [
    '/api/gemini/live-token',
    '/api/gemini/command',
  ]);
});
