import { en } from './en.js';
import { zhTW } from './zh-TW.js';

export const LOCALE_STORAGE_KEY = 'godsEyeView.locale';
export const SUPPORTED_LOCALES = ['en', 'zh-TW'];

const CATALOGS = { en, 'zh-TW': zhTW };

function storageGet(storage, key) {
  try {
    return storage?.getItem?.(key) ?? storage?.get?.(key) ?? null;
  } catch {
    return null;
  }
}

function storageSet(storage, key, value) {
  try {
    if (typeof storage?.setItem === 'function') storage.setItem(key, value);
    else storage?.set?.(key, value);
  } catch {
    // Private browsing and blocked storage are allowed; the locale still works
    // for this page session.
  }
}

function languageValue(languages) {
  if (Array.isArray(languages)) return languages[0] || '';
  return languages || '';
}

export function detectLocale(languages) {
  const language = String(languageValue(languages)).trim();
  return /^(?:zh-TW|zh-Hant)(?:-|$)/i.test(language) ? 'zh-TW' : 'en';
}

function isSupportedLocale(locale) {
  return SUPPORTED_LOCALES.includes(locale);
}

function queryAll(root, selector) {
  return [...(root?.querySelectorAll?.(selector) || [])];
}

function setDocumentLocale(documentRef, locale) {
  documentRef?.documentElement?.setAttribute?.('lang', locale);
}

function syncPanelLabels(root, locale, translate) {
  const documentRef = root?.getElementById ? root : root?.ownerDocument;
  const getById = documentRef?.getElementById?.bind(documentRef);
  for (const button of queryAll(root, 'button[data-collapse-target]')) {
    const panel = getById?.(button.getAttribute('data-collapse-target'));
    if (!panel) continue;
    const panelName = panel
      .querySelector?.(
        '.panel-title, .pp-header-label, .location-toolbar-label',
      )
      ?.textContent?.trim();
    if (!panelName) continue;
    const collapsed = panel.classList?.contains?.('collapsed');
    const isRadio = panel.id === 'radio-panel';
    const key = isRadio
      ? collapsed
        ? 'panel.expandRadioSection'
        : 'panel.collapseRadioSection'
      : collapsed
        ? 'panel.expand'
        : 'panel.collapse';
    const label = isRadio ? translate(key) : `${translate(key)} ${panelName}`;
    button.title = label;
    button.setAttribute('aria-label', label);
  }
  for (const button of queryAll(root, 'button[data-dock-toggle-target]')) {
    const panel = getById?.(button.getAttribute('data-dock-toggle-target'));
    if (!panel) continue;
    const panelName = panel
      .querySelector?.(
        '.panel-title, .pp-header-label, .location-toolbar-label',
      )
      ?.textContent?.trim();
    if (!panelName) continue;
    const key = panel.classList?.contains?.('collapsed')
      ? 'panel.expand'
      : 'panel.collapse';
    const label = `${translate(key)} ${panelName}`;
    button.title = label;
    button.setAttribute('aria-label', label);
  }
}

export function createI18n({
  storage = globalThis.localStorage,
  navigatorRef = globalThis.navigator,
  documentRef = globalThis.document,
} = {}) {
  const storedLocale = storageGet(storage, LOCALE_STORAGE_KEY);
  let locale = isSupportedLocale(storedLocale)
    ? storedLocale
    : detectLocale(navigatorRef?.languages || navigatorRef?.language);
  const boundSelectors = new WeakSet();

  const translate = (key, fallback = key) =>
    CATALOGS[locale]?.[key] ?? CATALOGS.en[key] ?? fallback;

  const updateSelectors = (root = documentRef) => {
    for (const selector of queryAll(root, '[data-locale-selector]'))
      selector.value = locale;
  };

  const applyTranslations = (root = documentRef) => {
    for (const element of queryAll(root, '[data-i18n]')) {
      const key = element.getAttribute('data-i18n');
      if (key) element.textContent = translate(key, element.textContent || key);
    }
    for (const element of queryAll(root, '[data-i18n-attr]')) {
      const key = element.getAttribute('data-i18n');
      for (const attribute of String(
        element.getAttribute('data-i18n-attr') || '',
      )
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean)) {
        const attributeKey =
          element.getAttribute(`data-i18n-${attribute}`) || key;
        if (!attributeKey) continue;
        const current = element.getAttribute(attribute) || attributeKey;
        element.setAttribute(attribute, translate(attributeKey, current));
      }
    }
    for (const select of queryAll(root, '[data-i18n-options]')) {
      for (const entry of String(select.getAttribute('data-i18n-options') || '')
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean)) {
        const [value, key] = entry.split(':');
        const option = select.querySelector?.(`option[value="${value}"]`);
        if (option && key)
          option.textContent = translate(key, option.textContent);
      }
    }
    syncPanelLabels(root, locale, translate);
    updateSelectors(root);
    return root;
  };

  const bindLocaleSelectors = (root = documentRef) => {
    for (const selector of queryAll(root, '[data-locale-selector]')) {
      if (!boundSelectors.has(selector)) {
        selector.addEventListener?.('change', (event) => {
          setLocale(event.currentTarget?.value);
        });
        boundSelectors.add(selector);
      }
      selector.value = locale;
    }
    return root;
  };

  const setLocale = (nextLocale) => {
    if (!isSupportedLocale(nextLocale)) return locale;
    locale = nextLocale;
    storageSet(storage, LOCALE_STORAGE_KEY, locale);
    setDocumentLocale(documentRef, locale);
    applyTranslations(documentRef);
    bindLocaleSelectors(documentRef);
    documentRef?.dispatchEvent?.(
      typeof globalThis.CustomEvent === 'function'
        ? new CustomEvent('gev:locale-change', { detail: { locale } })
        : { type: 'gev:locale-change', detail: { locale } },
    );
    return locale;
  };

  const i18n = {
    get locale() {
      return locale;
    },
    t: translate,
    setLocale,
    applyTranslations,
    bindLocaleSelectors,
    detectLocale,
  };
  setDocumentLocale(documentRef, locale);
  return i18n;
}

let activeI18n;

export function initLocalization(options = {}) {
  if (!activeI18n) activeI18n = createI18n(options);
  activeI18n.applyTranslations(options.documentRef || globalThis.document);
  activeI18n.bindLocaleSelectors(options.documentRef || globalThis.document);
  return activeI18n;
}

export function getI18n() {
  return activeI18n || (activeI18n = createI18n());
}

export function t(key, fallback) {
  return getI18n().t(key, fallback);
}

export function applyTranslations(root) {
  return getI18n().applyTranslations(root);
}
