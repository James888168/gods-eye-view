import test from 'node:test';
import assert from 'node:assert/strict';

import { resolveVoiceSessionFactory } from './commands.js';
import { VOICE_PROVIDERS } from './voiceProviderPreferences.js';

test('voice provider selector resolves Gemini or OpenAI without changing the adapters', () => {
  const openai = () => 'openai';
  const gemini = () => 'gemini';
  const factories = {
    [VOICE_PROVIDERS.OPENAI]: openai,
    [VOICE_PROVIDERS.GEMINI]: gemini,
  };

  assert.equal(
    resolveVoiceSessionFactory(VOICE_PROVIDERS.OPENAI, factories),
    openai,
  );
  assert.equal(
    resolveVoiceSessionFactory(VOICE_PROVIDERS.GEMINI, factories),
    gemini,
  );
  assert.equal(resolveVoiceSessionFactory('unknown', factories), openai);
});
