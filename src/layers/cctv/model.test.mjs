import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createModel } from './model.js';

test('MJPEG is a live CCTV feed but keeps the image transport classification', () => {
  const model = createModel({ state: {}, services: { focus: {} }, parts: {} });
  assert.equal(model.normalizeFeedType('mjpeg'), 'mjpeg');
  assert.equal(model.isLiveFeedType('mjpeg'), true);
  assert.equal(model.isVideoFeedType('mjpeg'), false);
  assert.equal(model.isLiveFeedType('hls'), true);
  assert.equal(model.isLiveFeedType('image'), false);
});
