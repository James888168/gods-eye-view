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

test('Gemini finalized transcripts route existing fly and orbit actions to the GEV runner', async () => {
  let callbacks;
  const requests = [];
  const actions = [];
  const commandResults = new Map([
    ['帶我去台北 101', { name: 'fly_to_location', args: { query: '台北 101' } }],
    ['繞著台北 101 轉一圈', { name: 'orbit_around_target', args: { query: '台北 101' } }],
  ]);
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
    const transcript = JSON.parse(options.body).transcript;
    return {
      ok: true,
      async json() {
        return commandResults.get(transcript);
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
  for (const transcript of commandResults.keys()) {
    callbacks.onmessage({
      serverContent: { inputTranscription: { text: transcript } },
    });
    await new Promise((resolve) => setImmediate(resolve));
  }

  assert.deepEqual(
    requests.map(({ url, options }) => ({
      url,
      transcript: JSON.parse(options.body).transcript,
    })),
    [
      { url: '/api/gemini/command', transcript: '帶我去台北 101' },
      { url: '/api/gemini/command', transcript: '繞著台北 101 轉一圈' },
    ],
  );
  assert.deepEqual(actions, [
    { name: 'fly_to_location', args: { query: '台北 101' } },
    { name: 'orbit_around_target', args: { query: '台北 101' } },
  ]);
  session.stop();
});

test('Gemini simplified Chinese control transcripts still reach the command router', async () => {
  let callbacks;
  const requests = [];
  const actions = [];
  const live = {
    sendRealtimeInput() {},
    sendClientContent() {},
    close() {},
  };
  const commandResults = new Map([
    ['显示这附近的 CCTV。', { name: 'control_cctv', args: { mode: 'nearby' } }],
    ['打开最近的的 CCTV。', { name: 'control_cctv', args: { mode: 'nearest' } }],
    ['带我去台北 101。', { name: 'fly_to_location', args: { query: '台北 101' } }],
    ['帮我让天空下雪。', { name: 'unsupported_action', args: {} }],
  ]);
  const session = createGeminiSession({
    backend: {
      requestToken: async () => ({ token: 'ephemeral', model: 'gemini-test-live' }),
      connect: async ({ callbacks: nextCallbacks }) => {
        callbacks = nextCallbacks;
        return live;
      },
    },
    commandTransport: async (_url, options) => {
      const transcript = JSON.parse(options.body).transcript;
      requests.push(transcript);
      return {
        ok: true,
        async json() {
          return commandResults.get(transcript);
        },
      };
    },
    runAction: async (name, args) => {
      actions.push({ name, args });
      return { ok: true, action: name, mode: args.mode, nearbyCount: 1 };
    },
    mediaDevices: { getUserMedia: async () => ({ getTracks: () => [] }) },
    createAudioPipeline: () => ({ start: async () => {}, stop() {}, interrupt() {}, play() {} }),
  });

  await session.start();
  for (const transcript of commandResults.keys()) {
    callbacks.onmessage({
      serverContent: { inputTranscription: { text: transcript, finished: true } },
    });
    await new Promise((resolve) => setImmediate(resolve));
  }

  assert.deepEqual(requests, [...commandResults.keys()]);
  assert.deepEqual(actions, [
    { name: 'control_cctv', args: { mode: 'nearby' } },
    { name: 'control_cctv', args: { mode: 'nearest' } },
    { name: 'fly_to_location', args: { query: '台北 101' } },
  ]);
  session.stop();
});

test('Gemini finalized transcript traces the router and action chain once', async () => {
  let callbacks;
  const logs = [];
  let requests = 0;
  const acknowledgements = [];
  const live = {
    sendRealtimeInput() {},
    sendClientContent: (message) => acknowledgements.push(message),
    sendToolResponse() {},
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
  assert.equal(acknowledgements.length, 1);
  assert.match(
    acknowledgements[0].turns[0].parts[0].text,
    /已回到地球全景/,
  );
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

test('Gemini fly acknowledgement follows the executed result for success, invalid args, and throws', async () => {
  const cases = [
    {
      label: 'success',
      args: { query: '台北 101' },
      result: { ok: true, action: 'fly_to_location' },
      expected: /已移動地圖視角/,
      success: true,
    },
    {
      label: 'invalid args',
      args: {},
      result: {
        ok: false,
        action: 'fly_to_location',
        error: 'fly_to_location needs a location',
      },
      expected: /目前這個操作沒有完成/,
      success: false,
    },
    {
      label: 'execution error',
      args: { query: '台北 101' },
      error: new Error('navigation failed'),
      expected: /目前這個操作沒有完成/,
      success: false,
    },
  ];

  for (const testCase of cases) {
    let callbacks;
    const actions = [];
    const clientContent = [];
    const live = {
      sendRealtimeInput() {},
      sendClientContent: (message) => clientContent.push(message),
      close() {},
    };
    const session = createGeminiSession({
      backend: {
        requestToken: async () => ({ token: 'ephemeral', model: 'gemini-test-live' }),
        connect: async ({ callbacks: nextCallbacks }) => {
          callbacks = nextCallbacks;
          return live;
        },
      },
      commandTransport: async () => ({
        ok: true,
        async json() {
          return { name: 'fly_to_location', args: testCase.args };
        },
      }),
      runAction: async (name, args) => {
        actions.push({ name, args });
        if (testCase.error) throw testCase.error;
        return testCase.result;
      },
      mediaDevices: { getUserMedia: async () => ({ getTracks: () => [] }) },
      createAudioPipeline: () => ({ start: async () => {}, stop() {}, interrupt() {}, play() {} }),
    });

    await session.start();
    callbacks.onmessage({
      serverContent: {
        inputTranscription: { text: '帶我去台北 101', finished: true },
      },
    });
    await new Promise((resolve) => setImmediate(resolve));

    assert.equal(clientContent.length, 1, testCase.label);
    const acknowledgement = clientContent[0].turns[0].parts[0].text;
    assert.match(acknowledgement, testCase.expected, testCase.label);
    if (testCase.success)
      assert.doesNotMatch(acknowledgement, /沒有完成/, testCase.label);
    else assert.doesNotMatch(acknowledgement, /已移動地圖視角/, testCase.label);
    assert.deepEqual(actions, [
      { name: 'fly_to_location', args: testCase.args },
    ]);
    session.stop();
  }
});

test('Gemini zh-TW Yonghe text hooks route exact transcripts once without camera claims', async () => {
  let callbacks;
  const logs = [];
  const requests = [];
  const actions = [];
  const clientContent = [];
  const live = {
    sendRealtimeInput() {},
    sendClientContent: (message) => clientContent.push(message),
    sendToolResponse() {},
    close() {},
  };
  const commandResults = new Map([
    [
      '帶我去新北市永和區',
      { name: 'fly_to_location', args: { query: '新北市永和區' } },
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
  const session = createGeminiSession({
    backend: {
      requestToken: async () => ({ token: 'ephemeral', model: 'gemini-test-live' }),
      connect: async ({ callbacks: nextCallbacks }) => {
        callbacks = nextCallbacks;
        return live;
      },
    },
    commandTransport: async (_endpoint, options) => {
      const transcript = JSON.parse(options.body).transcript;
      requests.push(transcript);
      return {
        ok: true,
        async json() {
          return commandResults.get(transcript);
        },
      };
    },
    runAction: async (name, args) => {
      actions.push({ name, args });
      if (name === 'fly_to_location') return { ok: true, action: name };
      return { ok: false, action: name, mode: args.mode, nearbyCount: 0 };
    },
    debugLog: (message) => logs.push(message),
    mediaDevices: { getUserMedia: async () => ({ getTracks: () => [] }) },
    createAudioPipeline: () => ({ start: async () => {}, stop() {}, interrupt() {}, play() {} }),
  });

  await session.start();
  for (const transcript of commandResults.keys()) {
    for (let index = 0; index < 2; index++) {
      callbacks.onmessage({
        serverContent: {
          inputTranscription: { text: transcript, finished: true },
        },
      });
    }
    await new Promise((resolve) => setImmediate(resolve));
  }

  assert.deepEqual(requests, [...commandResults.keys()]);
  assert.deepEqual(actions, [
    { name: 'fly_to_location', args: { query: '新北市永和區' } },
    {
      name: 'control_cctv',
      args: { mode: 'nearby', locationQuery: '新北市永和區' },
    },
    {
      name: 'control_cctv',
      args: { mode: 'nearest', locationQuery: '新北市永和區' },
    },
  ]);
  assert.equal(clientContent.length, 3);
  assert.match(clientContent[0].turns[0].parts[0].text, /已移動地圖視角/);
  assert.doesNotMatch(clientContent[0].turns[0].parts[0].text, /攝影機/);
  assert.match(clientContent[1].turns[0].parts[0].text, /沒有找到可用的道路攝影機/);
  assert.match(clientContent[2].turns[0].parts[0].text, /沒有可開啟的道路攝影機/);
  assert.equal(logs.filter((message) => message.startsWith('[Gemini Transcript] final:')).length, 3);
  assert.equal(logs.filter((message) => message.startsWith('[Command Router] request:')).length, 3);
  assert.equal(logs.filter((message) => message.startsWith('[GEV Action] start:')).length, 3);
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
  const liveMessages = [];
  const live = {
    sendRealtimeInput: (message) => liveMessages.push(message),
    sendToolResponse() {},
    close() {},
  };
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
  assert.equal(events.some((event) => event.speaker === 'ai'), false);
  assert.match(liveMessages[0].text, /目前這個操作尚未支援|This action is not supported yet/);
  assert.doesNotMatch(liveMessages[0].text, /已完成|已移動/);
  session.stop();
});

test('Gemini control command speaks the successful nearby CCTV result once', async () => {
  let callbacks;
  const events = [];
  const clientContent = [];
  let requests = 0;
  const live = {
    sendRealtimeInput() {},
    sendClientContent: (message) => clientContent.push(message),
    close() {},
  };
  const session = createGeminiSession({
    emit: (event) => events.push(event),
    backend: {
      requestToken: async () => ({ token: 'ephemeral', model: 'gemini-test-live' }),
      connect: async ({ callbacks: nextCallbacks }) => {
        callbacks = nextCallbacks;
        return live;
      },
    },
    commandTransport: async () => {
      requests++;
      return {
        ok: true,
        async json() {
          return { name: 'control_cctv', args: { mode: 'nearby' } };
        },
      };
    },
    runAction: async () => ({
      ok: true,
      action: 'control_cctv',
      mode: 'nearby',
      nearbyCount: 20,
    }),
    mediaDevices: { getUserMedia: async () => ({ getTracks: () => [] }) },
    createAudioPipeline: () => ({ start: async () => {}, stop() {}, interrupt() {}, play() {} }),
  });

  await session.start();
  callbacks.onmessage({
    serverContent: {
      inputTranscription: { text: '顯示這附近的 CCTV', finished: true },
      outputTranscription: { text: '不能幫你顯示。' },
      modelTurn: { parts: [{ inlineData: { data: 'should-not-play' } }] },
    },
  });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(requests, 1);
  assert.equal(clientContent.length, 1);
  assert.match(clientContent[0].turns[0].parts[0].text, /已顯示附近的道路攝影機/);
  assert.equal(
    events.some((event) => event.speaker === 'ai' && event.text === '不能幫你顯示。'),
    false,
  );
  session.stop();
});

test('Gemini control command speaks the successful nearest CCTV result once', async () => {
  let callbacks;
  const clientContent = [];
  const live = {
    sendRealtimeInput() {},
    sendClientContent: (message) => clientContent.push(message),
    close() {},
  };
  const session = createGeminiSession({
    backend: {
      requestToken: async () => ({ token: 'ephemeral', model: 'gemini-test-live' }),
      connect: async ({ callbacks: nextCallbacks }) => {
        callbacks = nextCallbacks;
        return live;
      },
    },
    commandTransport: async () => ({
      ok: true,
      async json() {
        return { name: 'control_cctv', args: { mode: 'nearest' } };
      },
    }),
    runAction: async () => ({
      ok: true,
      action: 'control_cctv',
      mode: 'nearest',
      activeCameraId: 'thb:CCTV-12-0640-027-002',
    }),
    mediaDevices: { getUserMedia: async () => ({ getTracks: () => [] }) },
    createAudioPipeline: () => ({ start: async () => {}, stop() {}, interrupt() {}, play() {} }),
  });

  await session.start();
  callbacks.onmessage({
    serverContent: {
      inputTranscription: { text: '打開最近的 CCTV', finished: true },
    },
  });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(clientContent.length, 1);
  assert.match(clientContent[0].turns[0].parts[0].text, /已打開最近的道路攝影機/);
  session.stop();
});

test('Gemini control acknowledgement waits for the suppressed Live turn to finish', async () => {
  let callbacks;
  const clientContent = [];
  const live = {
    sendRealtimeInput() {},
    sendClientContent: (message) => clientContent.push(message),
    close() {},
  };
  const session = createGeminiSession({
    backend: {
      requestToken: async () => ({ token: 'ephemeral', model: 'gemini-test-live' }),
      connect: async ({ callbacks: nextCallbacks }) => {
        callbacks = nextCallbacks;
        return live;
      },
    },
    commandTransport: async () => ({
      ok: true,
      async json() {
        return { name: 'fly_to_location', args: { query: '台北 101' } };
      },
    }),
    runAction: async () => ({ ok: true, action: 'fly_to_location' }),
    mediaDevices: { getUserMedia: async () => ({ getTracks: () => [] }) },
    createAudioPipeline: () => ({ start: async () => {}, stop() {}, interrupt() {}, play() {} }),
  });

  await session.start();
  callbacks.onmessage({
    serverContent: {
      turnComplete: false,
      inputTranscription: { text: '帶我去台北 101', finished: true },
    },
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(clientContent.length, 0);

  callbacks.onmessage({ serverContent: { turnComplete: true } });
  assert.equal(clientContent.length, 1);
  assert.match(clientContent[0].turns[0].parts[0].text, /已移動地圖視角/);
  session.stop();
});

test('Gemini control acknowledgement reports no nearby camera when the action finds none', async () => {
  let callbacks;
  const clientContent = [];
  const live = {
    sendRealtimeInput() {},
    sendClientContent: (message) => clientContent.push(message),
    close() {},
  };
  const session = createGeminiSession({
    backend: {
      requestToken: async () => ({ token: 'ephemeral', model: 'gemini-test-live' }),
      connect: async ({ callbacks: nextCallbacks }) => {
        callbacks = nextCallbacks;
        return live;
      },
    },
    commandTransport: async () => ({
      ok: true,
      async json() {
        return { name: 'control_cctv', args: { mode: 'nearby' } };
      },
    }),
    runAction: async () => ({
      ok: true,
      action: 'control_cctv',
      mode: 'nearby',
      nearbyCount: 0,
    }),
    mediaDevices: { getUserMedia: async () => ({ getTracks: () => [] }) },
    createAudioPipeline: () => ({ start: async () => {}, stop() {}, interrupt() {}, play() {} }),
  });

  await session.start();
  callbacks.onmessage({
    serverContent: {
      inputTranscription: { text: '顯示這附近的 CCTV', finished: true },
    },
  });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(clientContent.length, 1);
  assert.match(clientContent[0].turns[0].parts[0].text, /沒有找到可用的道路攝影機/);
  assert.doesNotMatch(clientContent[0].turns[0].parts[0].text, /已顯示附近/);
  session.stop();
});

test('Gemini control acknowledgement reports unsupported actions without claiming success', async () => {
  let callbacks;
  const clientContent = [];
  const live = {
    sendRealtimeInput() {},
    sendClientContent: (message) => clientContent.push(message),
    close() {},
  };
  const session = createGeminiSession({
    backend: {
      requestToken: async () => ({ token: 'ephemeral', model: 'gemini-test-live' }),
      connect: async ({ callbacks: nextCallbacks }) => {
        callbacks = nextCallbacks;
        return live;
      },
    },
    commandTransport: async () => ({
      ok: true,
      async json() {
        return { name: 'unsupported_action', args: { reason: 'weather control' } };
      },
    }),
    runAction: async () => {
      throw new Error('unsupported action must not reach GEV');
    },
    mediaDevices: { getUserMedia: async () => ({ getTracks: () => [] }) },
    createAudioPipeline: () => ({ start: async () => {}, stop() {}, interrupt() {}, play() {} }),
  });

  await session.start();
  callbacks.onmessage({
    serverContent: {
      inputTranscription: { text: '幫我讓天空下雪', finished: true },
    },
  });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(clientContent.length, 1);
  assert.match(
    clientContent[0].turns[0].parts[0].text,
    /目前這個操作尚未支援|This action is not supported yet/,
  );
  session.stop();
});

test('Gemini control command does not claim failure before a successful fly action', async () => {
  let callbacks;
  const events = [];
  const clientContent = [];
  const live = {
    sendRealtimeInput() {},
    sendClientContent: (message) => clientContent.push(message),
    close() {},
  };
  const session = createGeminiSession({
    emit: (event) => events.push(event),
    backend: {
      requestToken: async () => ({ token: 'ephemeral', model: 'gemini-test-live' }),
      connect: async ({ callbacks: nextCallbacks }) => {
        callbacks = nextCallbacks;
        return live;
      },
    },
    commandTransport: async () => ({
      ok: true,
      async json() {
        return { name: 'fly_to_location', args: { query: '台北 101' } };
      },
    }),
    runAction: async () => ({ ok: true, action: 'fly_to_location' }),
    mediaDevices: { getUserMedia: async () => ({ getTracks: () => [] }) },
    createAudioPipeline: () => ({ start: async () => {}, stop() {}, interrupt() {}, play() {} }),
  });

  await session.start();
  callbacks.onmessage({
    serverContent: {
      inputTranscription: { text: '帶我去台北 101', finished: true },
      outputTranscription: { text: '我做不到。' },
    },
  });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(clientContent.length, 1);
  assert.match(clientContent[0].turns[0].parts[0].text, /已移動地圖視角/);
  assert.equal(
    events.some((event) => event.speaker === 'ai' && event.text === '我做不到。'),
    false,
  );
  session.stop();
});

test('Gemini ordinary chat keeps Live response and does not call the command router', async () => {
  let callbacks;
  let requests = 0;
  const events = [];
  const live = { sendRealtimeInput() {}, sendClientContent() {}, close() {} };
  const session = createGeminiSession({
    emit: (event) => events.push(event),
    backend: {
      requestToken: async () => ({ token: 'ephemeral', model: 'gemini-test-live' }),
      connect: async ({ callbacks: nextCallbacks }) => {
        callbacks = nextCallbacks;
        return live;
      },
    },
    commandTransport: async () => {
      requests++;
      return { ok: true, async json() { return { name: 'zoom_to_globe', args: {} }; } };
    },
    runAction: async () => ({ ok: true, action: 'zoom_to_globe' }),
    mediaDevices: { getUserMedia: async () => ({ getTracks: () => [] }) },
    createAudioPipeline: () => ({ start: async () => {}, stop() {}, interrupt() {}, play() {} }),
  });

  await session.start();
  callbacks.onmessage({
    serverContent: {
      inputTranscription: { text: '你好', finished: true },
      outputTranscription: { text: '你好，有什麼可以幫忙？' },
    },
  });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(requests, 0);
  assert.equal(
    events.some(
      (event) => event.speaker === 'ai' && event.text === '你好，有什麼可以幫忙？',
    ),
    true,
  );
  session.stop();
});
