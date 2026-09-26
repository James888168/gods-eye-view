import { GoogleGenAI } from '@google/genai';

const DEFAULT_GEMINI_LIVE_MODEL = 'gemini-3.8-live';
const NEW_SESSION_WINDOW_MS = 60_000;
const SESSION_WINDOW_MS = 30 * 60_000;

function sendJson(res, statusCode, payload) {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

/** Create the server-only Gemini Live ephemeral-token endpoint. */
export function createGeminiLiveTokenHandler({
  model = process.env.GEMINI_LIVE_MODEL || DEFAULT_GEMINI_LIVE_MODEL,
  resolveApiKey = () => process.env.GEMINI_API_KEY,
  createClient = (apiKey) => new GoogleGenAI({ apiKey }),
  now = () => Date.now(),
} = {}) {
  return async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'Method not allowed' });
      return;
    }

    const apiKey = resolveApiKey();
    if (!apiKey) {
      sendJson(res, 503, { error: 'GEMINI_API_KEY is not set' });
      return;
    }

    const issuedAt = now();
    try {
      const client = createClient(apiKey);
      const token = await client.authTokens.create({
        config: {
          uses: 1,
          expireTime: new Date(issuedAt + SESSION_WINDOW_MS).toISOString(),
          newSessionExpireTime: new Date(
            issuedAt + NEW_SESSION_WINDOW_MS,
          ).toISOString(),
          liveConnectConstraints: {
            model,
            config: {
              responseModalities: ['AUDIO'],
              sessionResumption: {},
            },
          },
        },
      });

      if (!token?.name) throw new Error('Gemini token response was incomplete');
      sendJson(res, 200, {
        token: token.name,
        model,
        expiresAt: token.expireTime || null,
        newSessionExpiresAt: token.newSessionExpireTime || null,
      });
    } catch {
      console.warn('[gemini-live-token] mint failed');
      sendJson(res, 502, { error: 'Failed to create Gemini Live token' });
    }
  };
}

export { DEFAULT_GEMINI_LIVE_MODEL };
