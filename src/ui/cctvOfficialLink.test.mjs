import assert from 'node:assert/strict';
import { test } from 'node:test';
import { _syncCctvOfficialLink } from './cctvPresentation.js';
import { officialCameraPageUrl } from '../sources/cctvOfficialPage.js';

function fakeLink() {
  const attrs = new Map();
  return {
    hidden: true,
    getAttribute: (name) => (attrs.has(name) ? attrs.get(name) : null),
    setAttribute: (name, value) => attrs.set(name, String(value)),
    removeAttribute: (name) => attrs.delete(name),
  };
}

test('official camera page link shows only for allowed HTTPS pages', () => {
  const link = fakeLink();
  const host = { _cctvOfficialLink: link };
  _syncCctvOfficialLink.call(host, {
    officialPageUrl: 'https://atis.ntpc.gov.tw/ATIS/ShowFrame4CCTV/C000002',
  });
  assert.equal(link.hidden, false);
  assert.equal(
    link.getAttribute('href'),
    'https://atis.ntpc.gov.tw/ATIS/ShowFrame4CCTV/C000002',
  );

  _syncCctvOfficialLink.call(host, {
    officialPageUrl: 'https://hls.bote.gov.taipei/live/index.html?id=001',
  });
  assert.equal(link.hidden, true);
  assert.equal(link.getAttribute('href'), null);

  _syncCctvOfficialLink.call(host, {
    officialPageUrl: 'javascript:alert(1)',
  });
  assert.equal(link.hidden, true);

  _syncCctvOfficialLink.call(host, null);
  assert.equal(link.hidden, true);
});

test('a panel without the link element is left alone', () => {
  assert.doesNotThrow(() =>
    _syncCctvOfficialLink.call(
      {},
      { officialPageUrl: 'https://atis.ntpc.gov.tw/x' },
    ),
  );
});

test('official page helper rejects look-alike and non-HTTPS hosts', () => {
  assert.equal(
    officialCameraPageUrl('https://ATIS.ntpc.gov.tw/ATIS/ShowFrame4CCTV/C1'),
    'https://atis.ntpc.gov.tw/ATIS/ShowFrame4CCTV/C1',
  );
  assert.equal(officialCameraPageUrl('https://ntpc.gov.tw/x'), '');
  assert.equal(officialCameraPageUrl('http://atis.ntpc.gov.tw/x'), '');
});

test('Taichung ATIS viewer pages are accepted as official links', () => {
  const link = fakeLink();
  _syncCctvOfficialLink.call(
    { _cctvOfficialLink: link },
    {
      officialPageUrl:
        'https://motoretag.taichung.gov.tw/ATIS_TCC/Device/Showcctv?id=C000001',
    },
  );
  assert.equal(link.hidden, false);
  assert.equal(
    link.getAttribute('href'),
    'https://motoretag.taichung.gov.tw/ATIS_TCC/Device/Showcctv?id=C000001',
  );
  assert.equal(officialCameraPageUrl('https://taichung.gov.tw/x'), '');
});
