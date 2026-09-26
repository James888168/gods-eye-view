import test from 'node:test';
import assert from 'node:assert/strict';

import {
  VOICE_PROVIDER_STORAGE_KEY,
  VOICE_PROVIDERS,
  readStoredVoiceProvider,
  writeStoredVoiceProvider,
} from './voiceProviderPreferences.js';

test('voice provider preference defaults to OpenAI and rejects unknown values', () => {
  const storage = new Map();

  assert.equal(readStoredVoiceProvider(storage), VOICE_PROVIDERS.OPENAI);
  storage.set(VOICE_PROVIDER_STORAGE_KEY, 'unknown');
  assert.equal(readStoredVoiceProvider(storage), VOICE_PROVIDERS.OPENAI);
});

test('voice provider preference persists Gemini Live', () => {
  const storage = new Map();

  assert.equal(
    writeStoredVoiceProvider(VOICE_PROVIDERS.GEMINI, storage),
    VOICE_PROVIDERS.GEMINI,
  );
  assert.equal(
    storage.get(VOICE_PROVIDER_STORAGE_KEY),
    VOICE_PROVIDERS.GEMINI,
  );
  assert.equal(
    readStoredVoiceProvider(storage),
    VOICE_PROVIDERS.GEMINI,
  );
});
