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

test('Gemini Live leaves app command function calling to the command router', async () => {
  let callbacks;
  let config;
  const streamTrack = { stop() {} };
  const audio = { start: async () => {}, stop() {} };
  const live = {
    sendToolResponse() {},
    sendRealtimeInput() {},
    close() {},
  };
  const backend = {
    requestToken: async () => ({ token: 'ephemeral', model: 'gemini-test-live' }),
    connect: async (options) => {
      ({ config, callbacks } = options);
      return live;
    },
  };
  const session = createGeminiSession({
    backend,
    runAction: async () => ({ ok: true }),
    mediaDevices: { getUserMedia: async () => ({ getTracks: () => [streamTrack] }) },
    createAudioPipeline: () => audio,
  });

  await session.start();

  assert.equal(config.tools, undefined);
  assert.equal(config.toolConfig, undefined);
  assert.deepEqual(config.inputAudioTranscription, {});

  session.stop();
});

test('Gemini Live tracing records transcripts without native app tool calls', async () => {
  let callbacks;
  const responses = [];
  const logs = [];
  const live = {
    sendToolResponse: (response) => responses.push(response),
    sendRealtimeInput() {},
    close() {},
  };
  const backend = {
    requestToken: async () => ({ token: 'ephemeral', model: 'gemini-test-live' }),
    connect: async ({ callbacks: nextCallbacks }) => {
      callbacks = nextCallbacks;
      return live;
    },
  };
  const session = createGeminiSession({
    backend,
    runAction: async (name) => ({ ok: true, action: name }),
    debugLog: (message) => logs.push(message),
    mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) },
    createAudioPipeline: () => ({ start: async () => {}, stop() {} }),
  });

  await session.start();
  callbacks.onmessage({
    serverContent: {
      interimInputTranscription: { text: '把地圖視角移動到台北 101' },
      outputTranscription: { text: '好的，正在移動地圖視角。' },
    },
  });
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(responses, []);
  assert.deepEqual(logs, [
    '[Gemini Transcript] interim: 把地圖視角移動到台北 101',
    '[Gemini] output transcript: 好的，正在移動地圖視角。',
  ]);

  session.stop();
});

test('Gemini Live tracing records zero tool calls for ordinary messages', async () => {
  let callbacks;
  const logs = [];
  const live = { sendRealtimeInput() {}, sendToolResponse() {}, close() {} };
  const backend = {
    requestToken: async () => ({ token: 'ephemeral', model: 'gemini-test-live' }),
    connect: async ({ callbacks: nextCallbacks }) => {
      callbacks = nextCallbacks;
      return live;
    },
  };
  const session = createGeminiSession({
    backend,
    runAction: async () => ({ ok: true }),
    debugLog: (message) => logs.push(message),
    mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) },
    createAudioPipeline: () => ({ start: async () => {}, stop() {} }),
  });

  await session.start();
  callbacks.onmessage({ serverContent: { outputTranscription: { text: '一般回答' } } });

  assert.deepEqual(logs, [
    '[Gemini] output transcript: 一般回答',
  ]);
  session.stop();
});

test('Gemini interim transcripts do not reach the command router', async () => {
  let callbacks;
  let requests = 0;
  const live = { sendRealtimeInput() {}, sendToolResponse() {}, close() {} };
  const backend = {
    requestToken: async () => ({ token: 'ephemeral', model: 'gemini-test-live' }),
    connect: async ({ callbacks: nextCallbacks }) => {
      callbacks = nextCallbacks;
      return live;
    },
  };
  const session = createGeminiSession({
    backend,
    commandTransport: async () => {
      requests++;
      return { ok: true, async json() { return { name: 'zoom_to_globe', args: {} }; } };
    },
    runAction: async () => ({ ok: true }),
    mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) },
    createAudioPipeline: () => ({ start: async () => {}, stop() {} }),
  });

  await session.start();
  callbacks.onmessage({
    serverContent: {
      interimInputTranscription: { text: '回到地球全景' },
    },
  });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(requests, 0);
  session.stop();
});

test('Gemini finalized transcript routes one command to the existing GEV runner', async () => {
  let callbacks;
  const requests = [];
  const actions = [];
  const live = { sendRealtimeInput() {}, sendToolResponse() {}, close() {} };
  const backend = {
    requestToken: async () => ({ token: 'ephemeral', model: 'gemini-test-live' }),
    connect: async ({ callbacks: nextCallbacks }) => {
      callbacks = nextCallbacks;
      return live;
    },
  };
  const commandTransport = async (url, options) => {
    requests.push({ url, options });
    return {
      ok: true,
      async json() {
        return { name: 'fly_to_location', args: { query: '台北 101' } };
      },
    };
  };
  const session = createGeminiSession({
    backend,
    commandTransport,
    runAction: async (name, args) => {
      actions.push({ name, args });
      return { ok: true };
    },
    mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) },
    createAudioPipeline: () => ({ start: async () => {}, stop() {} }),
  });

  await session.start();
  callbacks.onmessage({
    serverContent: {
      inputTranscription: {
        text: '帶我去台北 101',
      },
    },
  });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, '/api/gemini/command');
  assert.deepEqual(JSON.parse(requests[0].options.body), {
    transcript: '帶我去台北 101',
  });
  assert.deepEqual(actions, [
    { name: 'fly_to_location', args: { query: '台北 101' } },
  ]);
  session.stop();
});

test('Gemini finalized transcript traces the router and action chain once', async () => {
  let callbacks;
  const logs = [];
  let requests = 0;
  const live = { sendRealtimeInput() {}, sendToolResponse() {}, close() {} };
  const backend = {
    requestToken: async () => ({ token: 'ephemeral', model: 'gemini-test-live' }),
    connect: async ({ callbacks: nextCallbacks }) => {
      callbacks = nextCallbacks;
      return live;
    },
  };
  const session = createGeminiSession({
    backend,
    commandTransport: async () => {
      requests++;
      return {
        ok: true,
        async json() {
          return { name: 'zoom_to_globe', args: {} };
        },
      };
    },
    runAction: async () => ({ ok: true }),
    debugLog: (message) => logs.push(message),
    mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) },
    createAudioPipeline: () => ({ start: async () => {}, stop() {} }),
  });

  await session.start();
  callbacks.onmessage({
    serverContent: {
      interimInputTranscription: { text: '返回地球全景' },
    },
  });
  callbacks.onmessage({
    serverContent: {
      inputTranscription: { text: '返回地球全景', finished: true },
    },
  });
  callbacks.onmessage({
    serverContent: {
      inputTranscription: { text: '返回地球全景', finished: true },
    },
  });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(requests, 1);
  assert.deepEqual(logs, [
    '[Gemini Transcript] interim: 返回地球全景',
    '[Gemini Transcript] final: 返回地球全景',
    '[Command Router] request: 返回地球全景',
    '[Command Router] result: zoom_to_globe',
    '[GEV Action] start: zoom_to_globe',
    '[GEV Action] success: zoom_to_globe',
  ]);
  session.stop();
});

test('Gemini text smoke commands use the command router instead of Live tools', async () => {
  const requests = [];
  const actions = [];
  const live = { sendRealtimeInput() {}, sendToolResponse() {}, close() {} };
  const backend = {
    requestToken: async () => ({ token: 'ephemeral', model: 'gemini-test-live' }),
    connect: async () => live,
  };
  const commandTransport = async (_url, options) => {
    requests.push(JSON.parse(options.body));
    return {
      ok: true,
      async json() {
        return { name: 'zoom_to_globe', args: {} };
      },
    };
  };
  const session = createGeminiSession({
    backend,
    commandTransport,
    runAction: async (name, args) => {
      actions.push({ name, args });
      return { ok: true };
    },
    mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) },
    createAudioPipeline: () => ({ start: async () => {}, stop() {} }),
  });

  await session.start();
  assert.equal(session.sendText('回到地球全景'), true);
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(requests, [{ transcript: '回到地球全景' }]);
  assert.deepEqual(actions, [{ name: 'zoom_to_globe', args: {} }]);
  session.stop();
});

test('Gemini command router dispatches the three Phase 1 commands independently', async () => {
  const actions = [];
  const commands = new Map([
    ['帶我去台北 101', { name: 'fly_to_location', args: { query: '台北 101' } }],
    [
      '打開 Live Flights',
      { name: 'set_layer_visibility', args: { layerId: 'flights', enabled: true } },
    ],
    ['回到地球全景', { name: 'zoom_to_globe', args: {} }],
  ]);
  const live = { sendRealtimeInput() {}, sendToolResponse() {}, close() {} };
  const backend = {
    requestToken: async () => ({ token: 'ephemeral', model: 'gemini-test-live' }),
    connect: async () => live,
  };
  const session = createGeminiSession({
    backend,
    commandTransport: async (_url, options) => ({
      ok: true,
      async json() {
        return commands.get(JSON.parse(options.body).transcript);
      },
    }),
    runAction: async (name, args) => {
      actions.push({ name, args });
      return { ok: true };
    },
    mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) },
    createAudioPipeline: () => ({ start: async () => {}, stop() {} }),
  });

  await session.start();
  for (const transcript of commands.keys()) assert.equal(session.sendText(transcript), true);
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(actions, [
    { name: 'fly_to_location', args: { query: '台北 101' } },
    { name: 'set_layer_visibility', args: { layerId: 'flights', enabled: true } },
    { name: 'zoom_to_globe', args: {} },
  ]);
  session.stop();
});

test('Gemini unsupported_action is displayed without calling the GEV runner', async () => {
  const events = [];
  const actions = [];
  const live = { sendRealtimeInput() {}, sendToolResponse() {}, close() {} };
  const session = createGeminiSession({
    emit: (event) => events.push(event),
    mediaDevices: { getUserMedia: async () => ({ getTracks: () => [] }) },
    backend: {
      requestToken: async () => ({ token: 'ephemeral', model: 'gemini-test-live' }),
      connect: async () => live,
    },
    createAudioPipeline: () => ({ start: async () => {}, stop() {} }),
    commandTransport: async () => ({
      ok: true,
      async json() {
        return { name: 'unsupported_action', args: { reason: 'weather control' } };
      },
    }),
    runAction: async (...args) => actions.push(args),
  });

  await session.start();
  session.sendText('幫我讓天空下雪');
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.deepEqual(actions, []);
  assert.equal(
    events.some(
      (event) =>
        event.type === 'transcript' &&
        event.speaker === 'ai' &&
        ['目前這個操作尚未支援。', 'This action is not supported yet.'].includes(
          event.text,
        ),
    ),
    true,
  );
  session.stop();
});
