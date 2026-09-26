export const VOICE_PROVIDER_STORAGE_KEY = 'godsEyeView.voiceProvider';

export const VOICE_PROVIDERS = Object.freeze({
  OPENAI: 'openai-realtime',
  GEMINI: 'gemini-live',
});

const KNOWN_PROVIDERS = new Set(Object.values(VOICE_PROVIDERS));

function storageHandle(storage) {
  if (storage) return storage;
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function readValue(storage, key) {
  try {
    return storage?.getItem?.(key) ?? storage?.get?.(key) ?? null;
  } catch {
    return null;
  }
}

function writeValue(storage, key, value) {
  try {
    if (typeof storage?.setItem === 'function') storage.setItem(key, value);
    else storage?.set?.(key, value);
  } catch {
    // Private browsing and blocked storage are allowed.
  }
}

export function normalizeVoiceProvider(provider) {
  return KNOWN_PROVIDERS.has(provider) ? provider : VOICE_PROVIDERS.OPENAI;
}

export function readStoredVoiceProvider(storage) {
  return normalizeVoiceProvider(
    readValue(storageHandle(storage), VOICE_PROVIDER_STORAGE_KEY),
  );
}

export function writeStoredVoiceProvider(provider, storage) {
  const normalized = normalizeVoiceProvider(provider);
  writeValue(storageHandle(storage), VOICE_PROVIDER_STORAGE_KEY, normalized);
  return normalized;
}
