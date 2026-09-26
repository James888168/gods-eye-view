import { Modality } from '@google/genai';

import { createGeminiAudioPipeline } from './geminiAudio.js';
import { createGeminiBackend } from './geminiBackend.js';
import { GEMINI_SYSTEM_INSTRUCTION } from './geminiInstructions.js';
import { createGeminiTools } from './geminiTools.js';

function callKey(call) {
  if (call?.id) return String(call.id);
  return `${call?.name || ''}:${JSON.stringify(call?.args || {})}`;
}

function callArguments(call) {
  return call?.args && typeof call.args === 'object' ? call.args : {};
}

/** Dispatch Gemini calls while preventing duplicate and stale side effects. */
export function createGeminiToolCallHandler({
  isActive,
  runAction,
  sendToolResponse,
}) {
  const processed = new Set();
  const controllers = new Map();

  async function handle(functionCalls = []) {
    for (const call of functionCalls) {
      const key = callKey(call);
      if (processed.has(key) || !isActive()) continue;
      processed.add(key);
      const controller = new AbortController();
      controllers.set(key, controller);
      try {
        const result = await runAction(call.name, callArguments(call), {
          signal: controller.signal,
          isCurrent: () => isActive() && !controller.signal.aborted,
        });
        if (isActive())
          sendToolResponse({
            id: call.id,
            name: call.name,
            response: { output: result },
          });
      } catch (error) {
        if (isActive())
          sendToolResponse({
            id: call.id,
            name: call.name,
            response: { error: error?.message || 'GEV action failed' },
          });
      } finally {
        controllers.delete(key);
      }
    }
  }

  function cancel(ids = []) {
    const wanted = new Set(ids.map(String));
    for (const [key, controller] of controllers) {
      if (wanted.has(key)) controller.abort();
    }
  }

  function reset() {
    for (const controller of controllers.values()) controller.abort();
    controllers.clear();
    processed.clear();
  }

  return Object.freeze({ handle, cancel, reset });
}

export function createGeminiSession({
  emit,
  runAction,
  backend = createGeminiBackend(),
  createAudioPipeline = createGeminiAudioPipeline,
  mediaDevices = globalThis.navigator?.mediaDevices,
  signal: lifetimeSignal,
} = {}) {
  let liveSession = null;
  let stream = null;
  let audio = null;
  let connectionAbort = null;
  let active = false;

  const isActive = () =>
    active && !lifetimeSignal?.aborted && Boolean(liveSession);

  const toolCalls = createGeminiToolCallHandler({
    isActive: () => active && !lifetimeSignal?.aborted,
    runAction,
    sendToolResponse: (functionResponse) => {
      if (!isActive()) return false;
      liveSession.sendToolResponse({ functionResponses: functionResponse });
      return true;
    },
  });

  function emitState(state, detail) {
    emit?.({ type: 'state', state, ...(detail ? { detail } : {}) });
  }

  function stopMedia() {
    audio?.stop();
    audio = null;
    stream?.getTracks?.().forEach((track) => track.stop());
    stream = null;
  }

  function closeLiveSession() {
    try {
      liveSession?.close?.();
    } catch {
      // Closing an already-closed WebSocket is harmless.
    }
    liveSession = null;
  }

  async function start({ pushToTalk = false } = {}) {
    if (active || lifetimeSignal?.aborted) return;
    if (!mediaDevices?.getUserMedia)
      throw new Error('Microphone permission is unavailable');
    active = true;
    connectionAbort?.abort();
    connectionAbort = new AbortController();
    emitState('connecting', 'Requesting microphone');
    try {
      const credential = await backend.requestToken({
        signal: AbortSignal.any(
          [connectionAbort.signal, lifetimeSignal].filter(Boolean),
        ),
      });
      if (!active) return;
      stream = await mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
          sampleRate: 16_000,
        },
      });
      if (!active) {
        stream.getTracks?.().forEach((track) => track.stop());
        stream = null;
        return;
      }
      audio = createAudioPipeline({
        onInputChunk: (chunk) => {
          if (isActive()) liveSession.sendRealtimeInput({ audio: chunk });
        },
      });
      await audio.start(stream);
      if (!active) {
        stopMedia();
        return;
      }
      liveSession = await backend.connect({
        credential,
        config: {
          responseModalities: [Modality.AUDIO],
          systemInstruction: { parts: [{ text: GEMINI_SYSTEM_INSTRUCTION }] },
          tools: createGeminiTools(),
          sessionResumption: {},
          inputAudioTranscription: {},
          outputAudioTranscription: {},
        },
        callbacks: {
          onopen: () => emitState('listening', 'Ask or command'),
          onmessage: (message) => {
            const content = message.serverContent;
            if (content?.interrupted) {
              audio?.interrupt();
              emit?.({ type: 'interruption' });
            }
            for (const part of content?.modelTurn?.parts || []) {
              if (part.inlineData?.data) audio?.play(part.inlineData.data);
            }
            if (message.toolCall?.functionCalls)
              void toolCalls.handle(message.toolCall.functionCalls);
            if (message.toolCallCancellation?.ids)
              toolCalls.cancel(message.toolCallCancellation.ids);
            if (content?.inputTranscription?.text)
              emit?.({
                type: 'transcript',
                speaker: 'user',
                text: content.inputTranscription.text,
              });
            if (content?.outputTranscription?.text)
              emit?.({
                type: 'transcript',
                speaker: 'ai',
                text: content.outputTranscription.text,
              });
          },
          onerror: () => {
            if (active) emitState('error', 'Gemini Live connection failed');
          },
          onclose: () => {
            if (!active) return;
            active = false;
            toolCalls.reset();
            stopMedia();
            liveSession = null;
            emitState('error', 'Gemini Live connection closed');
          },
        },
      });
      if (!active) {
        closeLiveSession();
        stopMedia();
        return;
      }
      emitState('listening', pushToTalk ? 'Voice active' : 'Ask or command');
    } catch (error) {
      active = false;
      toolCalls.reset();
      closeLiveSession();
      stopMedia();
      throw error;
    }
  }

  function stop({ preserveStatus = false } = {}) {
    active = false;
    connectionAbort?.abort();
    connectionAbort = null;
    toolCalls.reset();
    closeLiveSession();
    stopMedia();
    if (!preserveStatus) emitState('idle', 'Voice off');
  }

  function sendText(text) {
    if (!isActive() || !String(text || '').trim()) return false;
    liveSession.sendClientContent({
      turns: [{ role: 'user', parts: [{ text: String(text) }] }],
      turnComplete: true,
    });
    return true;
  }

  return {
    controller: { provider: 'gemini-live' },
    capabilities: { costControls: false, pushToTalk: false },
    start,
    stop,
    sendText,
    sendMapEvent: () => false,
    ignoreButtonClick: () => false,
    bindControls: () => {},
  };
}
