import test from 'node:test';
import assert from 'node:assert/strict';

import { createI18n, detectLocale } from './i18n/index.js';

class FakeElement {
  constructor(attributes = {}) {
    this.attributes = { ...attributes };
    this.textContent = '';
    this.value = attributes.value || '';
    this.listeners = new Map();
  }

  getAttribute(name) {
    return this.attributes[name] ?? null;
  }

  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }

  addEventListener(type, listener) {
    this.listeners.set(type, listener);
  }

  dispatch(type) {
    this.listeners.get(type)?.({ currentTarget: this });
  }
}

class FakeRoot {
  constructor(elements = []) {
    this.elements = elements;
  }

  querySelectorAll(selector) {
    if (selector === '[data-i18n]')
      return this.elements.filter((element) => element.getAttribute('data-i18n'));
    if (selector === '[data-i18n-attr]')
      return this.elements.filter((element) => element.getAttribute('data-i18n-attr'));
    if (selector === '[data-locale-selector]')
      return this.elements.filter((element) => element.getAttribute('data-locale-selector') !== null);
    return [];
  }
}

test('locale detection only treats Taiwan and Hant tags as Traditional Chinese', () => {
  assert.equal(detectLocale('zh-TW'), 'zh-TW');
  assert.equal(detectLocale('zh-Hant'), 'zh-TW');
  assert.equal(detectLocale('zh-Hant-TW'), 'zh-TW');
  assert.equal(detectLocale('zh-CN'), 'en');
  assert.equal(detectLocale('zh'), 'en');
  assert.equal(detectLocale('ja-JP'), 'en');
});

test('stored manual locale wins over browser language', () => {
  const storage = new Map([['godsEyeView.locale', 'en']]);
  const i18n = createI18n({
    storage,
    navigatorRef: { language: 'zh-TW' },
  });

  assert.equal(i18n.locale, 'en');
  i18n.setLocale('zh-TW');
  assert.equal(storage.get('godsEyeView.locale'), 'zh-TW');
});

test('English is the fallback for missing Traditional Chinese entries', () => {
  const i18n = createI18n({ navigatorRef: { language: 'zh-TW' } });

  assert.equal(i18n.t('ui.settings'), '設定');
  assert.equal(i18n.t('ui.englishOnlyFallback'), 'English only fallback');
});

test('applyTranslations updates text, attributes, and dynamically mounted roots', () => {
  const title = new FakeElement({ 'data-i18n': 'ui.settings' });
  const button = new FakeElement({
    'data-i18n': 'ui.search',
    'data-i18n-attr': 'title,aria-label',
  });
  const root = new FakeRoot([title, button]);
  const i18n = createI18n({ navigatorRef: { language: 'zh-TW' } });

  i18n.applyTranslations(root);

  assert.equal(title.textContent, '設定');
  assert.equal(button.textContent, '搜尋');
  assert.equal(button.getAttribute('title'), '搜尋');
  assert.equal(button.getAttribute('aria-label'), '搜尋');

  const dynamic = new FakeElement({ 'data-i18n': 'ui.flights' });
  const dynamicRoot = new FakeRoot([dynamic]);
  i18n.applyTranslations(dynamicRoot);
  assert.equal(dynamic.textContent, '航班');
});

test('locale selector follows the active locale and changes it explicitly', () => {
  const selector = new FakeElement({
    'data-locale-selector': '',
    value: 'en',
  });
  const root = new FakeRoot([selector]);
  const i18n = createI18n({ navigatorRef: { language: 'en-US' } });

  i18n.bindLocaleSelectors(root);
  selector.value = 'zh-TW';
  selector.dispatch('change');

  assert.equal(i18n.locale, 'zh-TW');
  assert.equal(selector.value, 'zh-TW');
});
