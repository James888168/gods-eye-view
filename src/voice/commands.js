import { createVoiceCommands as bindVoiceCommands } from './sessionCommands.js';
import { createGeminiSession } from './geminiSession.js';
import { createRealtimeSession } from './realtimeSession.js';
import {
  VOICE_PROVIDERS,
  normalizeVoiceProvider,
  readStoredVoiceProvider,
} from './voiceProviderPreferences.js';

export function resolveVoiceSessionFactory(
  provider,
  factories = {
    [VOICE_PROVIDERS.OPENAI]: createRealtimeSession,
    [VOICE_PROVIDERS.GEMINI]: createGeminiSession,
  },
) {
  return (
    factories[normalizeVoiceProvider(provider)] ||
    factories[VOICE_PROVIDERS.OPENAI]
  );
}

/** Default composition; callers may supply another session adapter factory. */
export function createVoiceCommands(options) {
  const resolvedOptions = options || {};
  const voiceProvider = normalizeVoiceProvider(
    resolvedOptions.voiceProvider || readStoredVoiceProvider(),
  );
  return bindVoiceCommands({
    ...resolvedOptions,
    voiceProvider,
    createSession:
      resolvedOptions.createSession ||
      resolveVoiceSessionFactory(voiceProvider),
  });
}
