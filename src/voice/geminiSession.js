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

const CONTROL_TRANSCRIPT_PREFIXES = [
  /^(?:顯示|显示|打開|打开|開啟|开启|關閉|关闭|隱藏|隐藏|啟用|启用|停用|回到|返回|重設|重设|帶我|带我|帶到|带到|前往|飛到|飞到|移動到|移动到|繞著|绕着|繞行|绕行|環繞|环绕)/u,
  /^(?:幫我|帮我|請幫我|请帮我|請|请|我要|讓|让|把|將|将)\s*(?:顯示|显示|打開|打开|開啟|开启|關閉|关闭|隱藏|隐藏|啟用|启用|停用|回到|返回|重設|重设|帶我|带我|帶到|带到|前往|飛到|飞到|移動到|移动到|繞著|绕着|繞行|绕行|環繞|环绕|讓|让)/u,
  /^(?:please|take me|go to|fly to|move to|show|open|close|enable|disable|reset|zoom|orbit|circle|make|set)\b/i,
];

const CONVERSATIONAL_TRANSCRIPT_PREFIXES = [
  /^(?:你好|嗨|哈囉|您好|謝謝|感謝|你是誰|請問你是誰|你叫什麼|今天過得如何)/u,
  /^(?:hello|hi|hey|thanks|thank you|who are you|how are you)\b/i,
];

function isControlTranscript(text) {
  const cleanText = String(text || '').trim();
  if (!cleanText) return false;
  if (
    CONVERSATIONAL_TRANSCRIPT_PREFIXES.some((pattern) =>
      pattern.test(cleanText),
    )
  )
    return false;
  return CONTROL_TRANSCRIPT_PREFIXES.some((pattern) => pattern.test(cleanText));
}

function acknowledgementForResult(action, result) {
  if (result?.ok !== true) {
    if (action === 'control_cctv' && result?.mode === 'nearby')
      return '這附近目前沒有找到可用的道路攝影機。';
    if (action === 'control_cctv' && result?.mode === 'nearest')
      return '目前沒有可開啟的道路攝影機。';
    return '目前這個操作沒有完成。';
  }
  if (action === 'control_cctv' && result.mode === 'nearby') {
    return result.nearbyCount > 0
      ? '好的，已顯示附近的道路攝影機。'
      : '這附近目前沒有找到可用的道路攝影機。';
  }
  if (action === 'control_cctv' && result.mode === 'nearest')
    return '好的，已打開最近的道路攝影機。';
  if (action === 'fly_to_location') return '好的，已移動地圖視角。';
  if (action === 'zoom_to_globe') return '好的，已回到地球全景。';
  if (action === 'orbit_around_target') return '好的，已開始繞行。';
  if (action === 'set_layer_visibility')
    return result.enabled === false
      ? '好的，已關閉圖層。'
      : '好的，已開啟圖層。';
  return '好的，操作已完成。';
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
  let suppressLiveResponse = false;
  let liveTurnComplete = true;
  let observedTurnCompletion = false;
  let pendingAcknowledgement = null;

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

  function suppressCurrentLiveResponse() {
    suppressLiveResponse = true;
    liveTurnComplete = false;
    observedTurnCompletion = false;
    audio?.interrupt?.();
  }

  function sendLiveText(text) {
    if (!liveSession) return false;
    if (typeof liveSession.sendClientContent === 'function') {
      liveSession.sendClientContent({
        turns: [{ role: 'user', parts: [{ text }] }],
        turnComplete: true,
      });
      return true;
    }
    liveSession.sendRealtimeInput?.({ text });
    return true;
  }

  function sendAcknowledgement(text, generation = commandGeneration) {
    if (!active || generation !== commandGeneration || !liveSession)
      return false;
    if (!liveTurnComplete && observedTurnCompletion) {
      pendingAcknowledgement = { text, generation };
      return true;
    }
    return deliverAcknowledgement(text, generation);
  }

  function deliverAcknowledgement(text, generation) {
    if (!active || generation !== commandGeneration || !liveSession)
      return false;
    const prompt = `請只用台灣繁體中文朗讀以下固定回覆，不要增加、改寫或評論：${text}`;
    suppressLiveResponse = false;
    try {
      return sendLiveText(prompt);
    } catch {
      return false;
    }
  }

  function flushPendingAcknowledgement() {
    if (!pendingAcknowledgement || !liveTurnComplete) return;
    const pending = pendingAcknowledgement;
    pendingAcknowledgement = null;
    deliverAcknowledgement(pending.text, pending.generation);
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
      sendAcknowledgement(message, generation);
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
    let result;
    try {
      result = await runAction(data.name, args);
      emitDebugLog(
        debugLog,
        `[GEV Action] ${result?.ok === false ? 'failed' : 'success'}: ${data.name}`,
      );
    } catch (error) {
      emitDebugLog(debugLog, `[GEV Action] failed: ${data.name}`);
      result = { ok: false, action: data.name, error: error?.message };
    }
    sendAcknowledgement(
      acknowledgementForResult(data.name, result),
      generation,
    );
    return true;
  }

  function routeCommandSafely(transcript) {
    const generation = commandGeneration;
    void routeCommand(transcript, generation).catch(() => {
      sendAcknowledgement('目前這個操作沒有完成。', generation);
      emitState('error', 'Gemini command failed');
    });
  }

  async function start({ pushToTalk = false } = {}) {
    if (active || lifetimeSignal?.aborted) return;
    if (!mediaDevices?.getUserMedia)
      throw new Error('Microphone permission is unavailable');
    active = true;
    commandGeneration++;
    suppressLiveResponse = false;
    liveTurnComplete = true;
    observedTurnCompletion = false;
    pendingAcknowledgement = null;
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
            const interimText =
              content?.interimInputTranscription?.text?.trim();
            const inputTranscription = content?.inputTranscription;
            const finalText = inputTranscription?.text?.trim();
            const duplicateFinal =
              finalText === lastFinalTranscript && !sawInterimSinceFinal;
            const newFinalText =
              inputTranscription?.finished !== false &&
              finalText &&
              !duplicateFinal;
            if (
              (interimText && isControlTranscript(interimText)) ||
              (newFinalText && isControlTranscript(finalText))
            )
              suppressCurrentLiveResponse();
            if (content?.turnComplete === false) {
              observedTurnCompletion = true;
              liveTurnComplete = false;
            } else if (content?.turnComplete === true) {
              observedTurnCompletion = true;
              liveTurnComplete = true;
            }
            if (content?.interrupted) {
              audio?.interrupt();
              emit?.({ type: 'interruption' });
            }
            if (!suppressLiveResponse) {
              for (const part of content?.modelTurn?.parts || []) {
                if (part.inlineData?.data) audio?.play(part.inlineData.data);
              }
            }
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
            if (!suppressLiveResponse && content?.outputTranscription?.text) {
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
            if (newFinalText) {
              lastFinalTranscript = finalText;
              sawInterimSinceFinal = false;
              emitDebugLog(debugLog, `[Gemini Transcript] final: ${finalText}`);
              if (isControlTranscript(finalText)) routeCommandSafely(finalText);
            }
            if (content?.turnComplete === true) flushPendingAcknowledgement();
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
    suppressLiveResponse = false;
    liveTurnComplete = true;
    observedTurnCompletion = false;
    pendingAcknowledgement = null;
    connectionAbort?.abort();
    connectionAbort = null;
    closeLiveSession();
    stopMedia();
    if (!preserveStatus) emitState('idle', 'Voice off');
  }

  function sendText(text) {
    if (!isActive() || !String(text || '').trim()) return false;
    const cleanText = String(text).trim();
    if (!isControlTranscript(cleanText)) {
      try {
        sendLiveText(cleanText);
      } catch {
        return false;
      }
      return true;
    }
    suppressCurrentLiveResponse();
    routeCommandSafely(cleanText);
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
