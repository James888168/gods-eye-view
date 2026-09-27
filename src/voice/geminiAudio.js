const CAPTURE_PROCESSOR_NAME = 'gev-gemini-pcm-capture';

const CAPTURE_PROCESSOR_SOURCE = `
class GevGeminiPcmCapture extends AudioWorkletProcessor {
  process(inputs) {
    const channel = inputs[0]?.[0];
    if (!channel?.length) return true;
    const pcm = new Int16Array(channel.length);
    for (let index = 0; index < channel.length; index += 1) {
      const sample = Math.max(-1, Math.min(1, channel[index]));
      pcm[index] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
    }
    this.port.postMessage(pcm.buffer, [pcm.buffer]);
    return true;
  }
}
registerProcessor('${CAPTURE_PROCESSOR_NAME}', GevGeminiPcmCapture);
`;

function toBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(
      ...bytes.subarray(offset, Math.min(bytes.length, offset + chunkSize)),
    );
  }
  return btoa(binary);
}

function fromBase64(value) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1)
    bytes[index] = binary.charCodeAt(index);
  return bytes.buffer;
}

export function createGeminiAudioPipeline({
  audioContextClass = globalThis.AudioContext || globalThis.webkitAudioContext,
  onInputChunk,
  inputSampleRate = 16_000,
  outputSampleRate = 24_000,
} = {}) {
  let inputContext;
  let outputContext;
  let source;
  let captureNode;
  let silenceGain;
  let nextOutputTime = 0;
  const outputSources = new Set();

  async function start(stream) {
    if (!audioContextClass || !globalThis.AudioWorkletNode)
      throw new Error('Gemini Live requires Web Audio AudioWorklet support');
    inputContext = new audioContextClass({ sampleRate: inputSampleRate });
    outputContext = new audioContextClass({ sampleRate: outputSampleRate });
    if (!inputContext.audioWorklet?.addModule)
      throw new Error('Gemini Live requires AudioWorklet support');

    const moduleUrl = URL.createObjectURL(
      new Blob([CAPTURE_PROCESSOR_SOURCE], {
        type: 'application/javascript',
      }),
    );
    try {
      await inputContext.audioWorklet.addModule(moduleUrl);
    } finally {
      URL.revokeObjectURL(moduleUrl);
    }

    source = inputContext.createMediaStreamSource(stream);
    captureNode = new AudioWorkletNode(inputContext, CAPTURE_PROCESSOR_NAME);
    const captureContext = inputContext;
    captureNode.port.onmessage = ({ data }) => {
      if (inputContext !== captureContext || captureContext.state === 'closed')
        return;
      onInputChunk?.({
        data: toBase64(data),
        mimeType: `audio/pcm;rate=${captureContext.sampleRate}`,
      });
    };
    silenceGain = inputContext.createGain();
    silenceGain.gain.value = 0;
    source.connect(captureNode);
    captureNode.connect(silenceGain);
    silenceGain.connect(inputContext.destination);
    await inputContext.resume();
    await outputContext.resume();
    nextOutputTime = outputContext.currentTime;
  }

  function play(base64) {
    if (!outputContext || typeof base64 !== 'string') return false;
    const bytes = new Int16Array(fromBase64(base64));
    if (!bytes.length) return false;
    const buffer = outputContext.createBuffer(
      1,
      bytes.length,
      outputSampleRate,
    );
    const channel = buffer.getChannelData(0);
    for (let index = 0; index < bytes.length; index += 1)
      channel[index] = bytes[index] / 0x8000;
    const playback = outputContext.createBufferSource();
    playback.buffer = buffer;
    playback.connect(outputContext.destination);
    nextOutputTime = Math.max(nextOutputTime, outputContext.currentTime);
    playback.start(nextOutputTime);
    nextOutputTime += buffer.duration;
    outputSources.add(playback);
    playback.addEventListener('ended', () => outputSources.delete(playback), {
      once: true,
    });
    return true;
  }

  function interrupt() {
    for (const playback of outputSources) {
      try {
        playback.stop();
      } catch {
        // Already-ended sources are harmless.
      }
      playback.disconnect();
    }
    outputSources.clear();
    if (outputContext) nextOutputTime = outputContext.currentTime;
  }

  function stop() {
    interrupt();
    source?.disconnect();
    captureNode?.disconnect();
    silenceGain?.disconnect();
    inputContext?.close().catch(() => {});
    outputContext?.close().catch(() => {});
    inputContext = null;
    outputContext = null;
    source = null;
    captureNode = null;
    silenceGain = null;
  }

  return Object.freeze({ start, play, interrupt, stop });
}
