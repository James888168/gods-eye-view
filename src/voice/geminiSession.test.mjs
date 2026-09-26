import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createGeminiSession,
  createGeminiToolCallHandler,
} from './geminiSession.js';
import { createGevActionRunner } from './gevActions.js';

test('Gemini duplicate function calls execute the GEV action once', async () => {
  let runs = 0;
  const responses = [];
  const handler = createGeminiToolCallHandler({
    isActive: () => true,
    runAction: async () => {
      runs++;
      return { ok: true, action: 'zoom_to_globe' };
    },
    sendToolResponse: (response) => responses.push(response),
  });

  await handler.handle([
    { id: 'call-1', name: 'zoom_to_globe', args: {} },
    { id: 'call-1', name: 'zoom_to_globe', args: {} },
  ]);

  assert.equal(runs, 1);
  assert.equal(responses.length, 1);
  assert.equal(responses[0].id, 'call-1');
});

test('Gemini function calls dispatch into the existing GEV action runner', async () => {
  const expected = { ok: true, action: 'zoom_to_globe' };
  const runner = createGevActionRunner({
    viewer: {
      clock: { onTick: { addEventListener: () => () => {} } },
      scene: { canvas: { addEventListener() {}, removeEventListener() {} } },
      camera: { moveEnd: { addEventListener() {} } },
    },
    styleManager: { resetToGlobeView: async () => expected },
    dataManager: { layers: new Map(), getAll: () => [] },
  });
  const responses = [];
  const handler = createGeminiToolCallHandler({
    isActive: () => true,
    runAction: runner,
    sendToolResponse: (response) => responses.push(response),
  });

  await handler.handle([{ id: 'gev-call', name: 'zoom_to_globe', args: {} }]);

  assert.deepEqual(responses, [
    {
      id: 'gev-call',
      name: 'zoom_to_globe',
      response: { output: expected },
    },
  ]);
});

test('Gemini stale function calls do not execute after the session stops', async () => {
  let active = true;
  let runs = 0;
  let sent = 0;
  const handler = createGeminiToolCallHandler({
    isActive: () => active,
    runAction: async () => {
      runs++;
      return { ok: true };
    },
    sendToolResponse: () => {
      sent++;
    },
  });

  active = false;
  await handler.handle([{ id: 'stale', name: 'zoom_to_globe', args: {} }]);

  assert.equal(runs, 0);
  assert.equal(sent, 0);
});

test('Gemini in-flight function results are dropped after interruption', async () => {
  let active = true;
  let release;
  const responses = [];
  const pending = new Promise((resolve) => {
    release = resolve;
  });
  const handler = createGeminiToolCallHandler({
    isActive: () => active,
    runAction: async () => pending,
    sendToolResponse: (response) => responses.push(response),
  });

  const call = handler.handle([{ id: 'late', name: 'zoom_to_globe', args: {} }]);
  await Promise.resolve();
  active = false;
  release({ ok: true });
  await call;

  assert.deepEqual(responses, []);
});

test('Gemini stop closes a connection that resolves after the session stops', async () => {
  let resolveConnect;
  let connectStarted;
  const streamTrack = { stopCalls: 0, stop() { this.stopCalls += 1; } };
  const audio = { start: async () => {}, stopCalls: 0, stop() { this.stopCalls += 1; } };
  const lateSession = { closeCalls: 0, close() { this.closeCalls += 1; } };
  const backend = {
    requestToken: async () => ({ token: 'ephemeral', model: 'gemini-test-live' }),
    connect: async () => {
      connectStarted?.();
      return new Promise((resolve) => { resolveConnect = resolve; });
    },
  };
  const session = createGeminiSession({
    backend,
    runAction: async () => ({ ok: true }),
    mediaDevices: { getUserMedia: async () => ({ getTracks: () => [streamTrack] }) },
    createAudioPipeline: () => audio,
  });
  const started = new Promise((resolve) => { connectStarted = resolve; });
  const startPromise = session.start();
  await started;
  session.stop();
  resolveConnect(lateSession);
  await startPromise;

  assert.equal(lateSession.closeCalls, 1);
  assert.equal(streamTrack.stopCalls, 1);
  assert.equal(audio.stopCalls, 1);
});
