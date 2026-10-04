import { FunctionCallingConfigMode, GoogleGenAI } from '@google/genai';

import {
  GEMINI_ACTION_NAMES,
  createGeminiTools,
} from '../../../src/voice/geminiTools.js';
import { readRequestBody } from '../common/request.js';

const DEFAULT_GEMINI_COMMAND_MODEL = 'gemini-2.5-flash';
const MAX_COMMAND_BODY_BYTES = 64 * 1024;
const MAX_TRANSCRIPT_LENGTH = 4_000;

const COMMAND_ROUTER_INSTRUCTION = [
  "You are the God's Eye View command router, not a navigation route planner.",
  'For every finalized user transcript, call exactly one provided function.',
  'When the user asks to go to, fly to, or move the map to a place, call fly_to_location.',
  'When the user asks to open or close a data layer, call set_layer_visibility.',
  'When the user asks to return to the whole-Earth view, call zoom_to_globe.',
  'When the user asks to orbit, circle, or rotate around a current target or place, call orbit_around_target.',
  'For 「顯示這附近的 CCTV」, 「顯示附近的道路攝影機」, 「顯示永和附近的省道 CCTV」, or 「顯示附近監視器」, call control_cctv with mode "nearby". For 「打開最近的 CCTV」, 「打開最近的道路攝影機」, or 「打開永和最近的公路 CCTV」, call control_cctv with mode "nearest". When the CCTV request names a place, also set locationQuery to that place (for example, 「永和」 becomes 「新北市永和區」). Do not create a second CCTV action or calculate distances in the router.',
  'If no provided function can safely complete the request, call unsupported_action with a short reason.',
  'Never force an unsupported request into the closest action and never claim that an unsupported action was completed.',
  'Understand Taiwan Traditional Chinese (zh-TW) commands.',
  'Never answer with route directions and never describe an action instead of calling a function.',
].join(' ');

function sendJson(res, statusCode, payload) {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

function functionCallsFrom(response) {
  if (Array.isArray(response?.functionCalls)) return response.functionCalls;
  return (response?.candidates || []).flatMap((candidate) =>
    (candidate?.content?.parts || [])
      .map((part) => part?.functionCall)
      .filter(Boolean),
  );
}

function isArgsObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value);
}

/** Route one finalized transcript to exactly one allowlisted GEV action. */
export function createGeminiCommandHandler({
  model = process.env.GEMINI_COMMAND_MODEL || DEFAULT_GEMINI_COMMAND_MODEL,
  resolveApiKey = () => process.env.GEMINI_API_KEY,
  createClient = (apiKey) => new GoogleGenAI({ apiKey }),
} = {}) {
  const tools = createGeminiTools();
  const toolConfig = {
    functionCallingConfig: {
      mode: FunctionCallingConfigMode.ANY,
      allowedFunctionNames: [...GEMINI_ACTION_NAMES],
    },
  };

  return async (req, res) => {
    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'Method not allowed' });
      return;
    }

    const apiKey = resolveApiKey();
    if (!apiKey) {
      sendJson(res, 503, { error: 'GEMINI_API_KEY is not set' });
      return;
    }

    let payload;
    try {
      const body = await readRequestBody(req, MAX_COMMAND_BODY_BYTES);
      payload = JSON.parse(body || '{}');
    } catch (error) {
      sendJson(res, error?.code === 'BODY_TOO_LARGE' ? 413 : 400, {
        error: 'Invalid command request',
      });
      return;
    }

    const transcript =
      typeof payload?.transcript === 'string' ? payload.transcript.trim() : '';
    if (!transcript || transcript.length > MAX_TRANSCRIPT_LENGTH) {
      sendJson(res, 400, { error: 'A finalized transcript is required' });
      return;
    }

    try {
      const response = await createClient(apiKey).models.generateContent({
        model,
        contents: transcript,
        config: {
          systemInstruction: COMMAND_ROUTER_INSTRUCTION,
          tools,
          toolConfig,
          maxOutputTokens: 256,
        },
      });
      const calls = functionCallsFrom(response);
      if (calls.length !== 1) {
        sendJson(res, 422, {
          error: 'Gemini did not return one command action',
        });
        return;
      }
      const call = calls[0];
      if (!GEMINI_ACTION_NAMES.includes(call?.name)) {
        sendJson(res, 422, {
          error: 'Gemini returned an unsupported command action',
        });
        return;
      }
      sendJson(res, 200, {
        name: call.name,
        args: isArgsObject(call.args) ? call.args : {},
      });
    } catch {
      console.warn('[gemini-command] request failed');
      sendJson(res, 502, { error: 'Gemini command routing failed' });
    }
  };
}

export { DEFAULT_GEMINI_COMMAND_MODEL };
