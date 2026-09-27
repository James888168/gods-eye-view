import test from 'node:test';
import assert from 'node:assert/strict';

import { createGeminiAudioPipeline } from './geminiAudio.js';

test('Gemini capture worklet ignores a late message after audio shutdown', async () => {
  const previousAudioWorkletNode = globalThis.AudioWorkletNode;
  let captureNode;

  class MockAudioWorkletNode {
    constructor() {
      captureNode = this;
      this.port = { onmessage: null };
    }

    connect() {}
    disconnect() {}
  }

  class MockAudioContext {
    constructor({ sampleRate }) {
      this.sampleRate = sampleRate;
      this.currentTime = 0;
      this.audioWorklet = { addModule: async () => {} };
    }

    createMediaStreamSource() {
      return { connect() {}, disconnect() {} };
    }

    createGain() {
      return { gain: { value: 0 }, connect() {}, disconnect() {} };
    }

    async resume() {}
    async close() {}
  }

  globalThis.AudioWorkletNode = MockAudioWorkletNode;
  try {
    const chunks = [];
    const pipeline = createGeminiAudioPipeline({
      audioContextClass: MockAudioContext,
      onInputChunk: (chunk) => chunks.push(chunk),
    });

    await pipeline.start({});
    const lateMessage = captureNode.port.onmessage;
    pipeline.stop();
    lateMessage({ data: new Int16Array([0]).buffer });

    assert.deepEqual(chunks, []);
  } finally {
    globalThis.AudioWorkletNode = previousAudioWorkletNode;
  }
});
