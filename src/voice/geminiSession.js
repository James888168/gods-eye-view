import { Modality } from '@google/genai';

import { t } from '../i18n/index.js';
import { createGeminiAudioPipeline } from './geminiAudio.js';
import { createGeminiBackend } from './geminiBackend.js';
import { GEMINI_SYSTEM_INSTRUCTION } from './geminiInstructions.js';
import { GEMINI_ACTION_NAMES } from './geminiTools.js';

function callKey(call) {
  if (call?.id) return String(call.id);
  return `${call?.name || ''}:${JSON.stringify(call?.args || {})}`;
}

function callArguments(call) {
  return call?.args && typeof call.args === 'object' ? call.args : {};
}

const SECRET_DEBUG_KEY =
  /api[_-]?key|token|secret|password|credential|authorization|bearer/i;

function safeDebugValue(value, key, seen = new WeakSet()) {
  if (key && SECRET_DEBUG_KEY.test(key)) return '[redacted]';
  if (value === null || typeof value === 'string' || typeof value === 'boolean')
    return value;
  if (typeof value === 'number')
    return Number.isFinite(value) ? value : '[non-finite]';
  if (typeof value !== 'object') return `[${typeof value}]`;
  if (seen.has(value)) return '[circular]';
  seen.add(value);
  if (Array.isArray(value))
    return value.map((item) => safeDebugValue(item, '', seen));
  return Object.fromEntries(
    Object.entries(value).map(([entryKey, entryValue]) => [
      entryKey,
      safeDebugValue(entryValue, entryKey, seen),
    ]),
  );
}

function safeDebugArgs(args) {
  try {
    return JSON.stringify(safeDebugValue(args));
  } catch {
    return '[unserializable]';
  }
}

function emitDebugLog(debugLogFn, message) {
  try {
    debugLogFn?.(message);
  } catch {
    // Debug logging must never affect voice control.
  }
}

/** Dispatch Gemini calls while preventing duplicate and stale side effects. */
export function createGeminiToolCallHandler({
  isActive,
  runAction,
  sendToolResponse,
  debugLog = (message) => console.debug(message),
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
      emitDebugLog(debugLog, `[Gemini Tool] name: ${call.name}`);
      emitDebugLog(
        debugLog,
        `[Gemini Tool] args: ${safeDebugArgs(callArguments(call))}`,
      );
      emitDebugLog(debugLog, '[GEV Action] start');

      const sendResponse = (response) => {
        if (!isActive()) return;
        try {
          if (sendToolResponse(response) !== false)
            emitDebugLog(debugLog, '[Gemini ToolResponse] sent');
        } catch {
          // A closed session cannot receive a response.
        }
      };

      try {
        const result = await runAction(call.name, callArguments(call), {
          signal: controller.signal,
          isCurrent: () => isActive() && !controller.signal.aborted,
        });
        emitDebugLog(
          debugLog,
          `[GEV Action] ${result?.ok === false ? 'failed' : 'success'}`,
        );
        sendResponse({
          id: call.id,
          name: call.name,
          response: { output: result },
        });
      } catch (error) {
        emitDebugLog(debugLog, '[GEV Action] failed');
        sendResponse({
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
  debugLog = (message) => console.debug(message),
  commandEndpoint = '/api/gemini/command',
  commandTransport = (...args) => fetch(...args),
} = {}) {
  let liveSession = null;
  let stream = null;
  let audio = null;
  let connectionAbort = null;
  let active = false;
  let commandGeneration = 0;
  let lastFinalTranscript = '';
  let sawInterimSinceFinal = false;

  const isActive = () =>
    active && !lifetimeSignal?.aborted && Boolean(liveSession);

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

  async function routeCommand(transcript, generation = commandGeneration) {
    emitDebugLog(debugLog, `[Command Router] request: ${transcript}`);
    const response = await commandTransport(commandEndpoint, {
      method: 'POST',
      signal: lifetimeSignal,
      cache: 'no-store',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ transcript }),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok)
      throw new Error(data?.error || 'Gemini command routing failed');
    if (!active || generation !== commandGeneration) return false;
    if (data?.name === 'unsupported_action') {
      const message = t('voice.unsupportedAction');
      emit?.({ type: 'transcript', speaker: 'ai', text: message });
      emitState('listening', message);
      return true;
    }
    if (!GEMINI_ACTION_NAMES.includes(data?.name))
      throw new Error('Gemini command returned an unsupported action');
    emitDebugLog(debugLog, `[Command Router] result: ${data.name}`);
    const args =
      data?.args && typeof data.args === 'object' && !Array.isArray(data.args)
        ? data.args
        : {};
    emitDebugLog(debugLog, `[GEV Action] start: ${data.name}`);
    try {
      const result = await runAction(data.name, args);
      emitDebugLog(
        debugLog,
        `[GEV Action] ${result?.ok === false ? 'failed' : 'success'}: ${data.name}`,
      );
    } catch (error) {
      emitDebugLog(debugLog, `[GEV Action] failed: ${data.name}`);
      throw error;
    }
    return true;
  }

  function routeCommandSafely(transcript) {
    const generation = commandGeneration;
    void routeCommand(transcript, generation).catch(() => {
      emitState('error', 'Gemini command failed');
    });
  }

  async function start({ pushToTalk = false } = {}) {
    if (active || lifetimeSignal?.aborted) return;
    if (!mediaDevices?.getUserMedia)
      throw new Error('Microphone permission is unavailable');
    active = true;
    commandGeneration++;
    lastFinalTranscript = '';
    sawInterimSinceFinal = false;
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
      const config = {
        responseModalities: [Modality.AUDIO],
        systemInstruction: { parts: [{ text: GEMINI_SYSTEM_INSTRUCTION }] },
        sessionResumption: {},
        inputAudioTranscription: {},
        outputAudioTranscription: {},
      };
      liveSession = await backend.connect({
        credential,
        config,
        callbacks: {
          onopen: () => emitState('listening', 'Ask or command'),
          onmessage: (message) => {
            const content = message?.serverContent;
            if (content?.interrupted) {
              audio?.interrupt();
              emit?.({ type: 'interruption' });
            }
            for (const part of content?.modelTurn?.parts || []) {
              if (part.inlineData?.data) audio?.play(part.inlineData.data);
            }
            const interimText =
              content?.interimInputTranscription?.text?.trim();
            if (interimText) {
              sawInterimSinceFinal = true;
              emitDebugLog(
                debugLog,
                `[Gemini Transcript] interim: ${interimText}`,
              );
            }
            if (content?.inputTranscription?.text) {
              emit?.({
                type: 'transcript',
                speaker: 'user',
                text: content.inputTranscription.text,
              });
            }
            if (content?.outputTranscription?.text) {
              emitDebugLog(
                debugLog,
                `[Gemini] output transcript: ${content.outputTranscription.text}`,
              );
              emit?.({
                type: 'transcript',
                speaker: 'ai',
                text: content.outputTranscription.text,
              });
            }
            const inputTranscription = content?.inputTranscription;
            const finalText = inputTranscription?.text?.trim();
            if (inputTranscription?.finished !== false && finalText) {
              const duplicate =
                finalText === lastFinalTranscript && !sawInterimSinceFinal;
              if (!duplicate) {
                lastFinalTranscript = finalText;
                sawInterimSinceFinal = false;
                emitDebugLog(
                  debugLog,
                  `[Gemini Transcript] final: ${finalText}`,
                );
                routeCommandSafely(finalText);
              }
            }
          },
          onerror: () => {
            if (active) emitState('error', 'Gemini Live connection failed');
          },
          onclose: () => {
            if (!active) return;
            active = false;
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
      closeLiveSession();
      stopMedia();
      throw error;
    }
  }

  function stop({ preserveStatus = false } = {}) {
    active = false;
    commandGeneration++;
    connectionAbort?.abort();
    connectionAbort = null;
    closeLiveSession();
    stopMedia();
    if (!preserveStatus) emitState('idle', 'Voice off');
  }

  function sendText(text) {
    if (!isActive() || !String(text || '').trim()) return false;
    routeCommandSafely(String(text).trim());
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
