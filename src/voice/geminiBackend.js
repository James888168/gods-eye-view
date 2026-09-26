import { GoogleGenAI } from '@google/genai';

export function createGeminiBackend({
  tokenEndpoint = '/api/gemini/live-token',
  tokenTransport = (...args) => fetch(...args),
  createClient = (token) => new GoogleGenAI({ apiKey: token }),
  timeoutMs = 30_000,
  signal: lifetime,
} = {}) {
  const scoped = (signal) =>
    AbortSignal.any(
      [lifetime, signal, AbortSignal.timeout(timeoutMs)].filter(Boolean),
    );

  return Object.freeze({
    protocol: 'gemini-live',
    async requestToken({ signal } = {}) {
      signal = scoped(signal);
      signal.throwIfAborted();
      const response = await tokenTransport(tokenEndpoint, {
        method: 'POST',
        signal,
        cache: 'no-store',
        redirect: 'error',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      signal.throwIfAborted();
      const data = await response.json().catch(() => null);
      signal.throwIfAborted();
      if (!response.ok) {
        const reason =
          typeof data?.error === 'string'
            ? data.error
            : 'Gemini Live token failed';
        throw new Error(reason);
      }
      if (typeof data?.token !== 'string' || !data.token)
        throw new Error('Gemini Live token response did not include a token');
      return {
        token: data.token,
        model: data.model || null,
        expiresAt: data.expiresAt || null,
        newSessionExpiresAt: data.newSessionExpiresAt || null,
      };
    },
    connect({ credential, config, callbacks }) {
      if (!credential?.token)
        throw new TypeError('Gemini Live credential is required');
      if (!credential.model)
        throw new TypeError('Gemini Live model is required');
      return createClient(credential.token).live.connect({
        model: credential.model,
        config,
        callbacks,
      });
    },
  });
}
