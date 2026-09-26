import test from 'node:test';
import assert from 'node:assert/strict';

import { createGeminiLiveTokenHandler } from '../../server/providers/gemini/live-token.js';

function responseRecorder() {
  const headers = new Map();
  let body = '';
  return {
    headers,
    get body() {
      return body;
    },
    statusCode: 200,
    setHeader(name, value) {
      headers.set(name.toLowerCase(), value);
    },
    end(value = '') {
      body += value;
    },
  };
}

test('Gemini token endpoint refuses an unset server key without calling Google', async () => {
  let calls = 0;
  const handler = createGeminiLiveTokenHandler({
    resolveApiKey: () => '',
    createClient: () => {
      calls++;
      return {};
    },
  });
  const response = responseRecorder();

  await handler({ method: 'POST' }, response);

  assert.equal(response.statusCode, 503);
  assert.match(response.body, /GEMINI_API_KEY is not set/);
  assert.equal(calls, 0);
});

test('Gemini token endpoint returns only ephemeral credential metadata', async () => {
  let receivedKey = null;
  const handler = createGeminiLiveTokenHandler({
    resolveApiKey: () => 'server-secret-for-test',
    model: 'gemini-test-live',
    now: () => 1_700_000_000_000,
    createClient: (apiKey) => {
      receivedKey = apiKey;
      return {
        authTokens: {
          async create({ config }) {
            assert.equal(config.uses, 1);
            assert.equal(config.liveConnectConstraints.model, 'gemini-test-live');
            assert.deepEqual(
              config.liveConnectConstraints.config.responseModalities,
              ['AUDIO'],
            );
            assert.deepEqual(
              config.liveConnectConstraints.config.sessionResumption,
              {},
            );
            return {
              name: 'ephemeral-test-token',
              expireTime: '2023-11-14T22:30:00.000Z',
              newSessionExpireTime: '2023-11-14T22:14:00.000Z',
            };
          },
        },
      };
    },
  });
  const response = responseRecorder();

  await handler({ method: 'POST' }, response);

  assert.equal(response.statusCode, 200);
  assert.equal(receivedKey, 'server-secret-for-test');
  assert.deepEqual(JSON.parse(response.body), {
    token: 'ephemeral-test-token',
    model: 'gemini-test-live',
    expiresAt: '2023-11-14T22:30:00.000Z',
    newSessionExpiresAt: '2023-11-14T22:14:00.000Z',
  });
  assert.equal(response.body.includes('server-secret-for-test'), false);
});

test('Gemini token endpoint sanitizes upstream failures', async () => {
  const handler = createGeminiLiveTokenHandler({
    resolveApiKey: () => 'server-secret-for-test',
    createClient: () => ({
      authTokens: {
        create: async () => {
          throw new Error('upstream request id and secret details');
        },
      },
    }),
  });
  const response = responseRecorder();

  await handler({ method: 'POST' }, response);

  assert.equal(response.statusCode, 502);
  assert.deepEqual(JSON.parse(response.body), {
    error: 'Failed to create Gemini Live token',
  });
  assert.equal(response.body.includes('upstream request id'), false);
});
