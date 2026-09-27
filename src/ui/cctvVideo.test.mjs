import test from 'node:test';
import assert from 'node:assert/strict';
import {
  attachCctvMjpegImageToViewer,
  createCctvVideoSurface,
} from './cctvVideo.js';

test('MJPEG uses its existing image element directly in the CCTV viewer', () => {
  const classes = new Set();
  let appends = 0;
  const frameWrap = {
    appendChild(image) {
      appends += 1;
      image.parentElement = this;
    },
  };
  const image = {
    classList: { add: (value) => classes.add(value) },
    hidden: true,
    parentElement: null,
  };

  assert.equal(attachCctvMjpegImageToViewer(image, frameWrap), true);
  assert.equal(attachCctvMjpegImageToViewer(image, frameWrap), true);
  assert.equal(image.hidden, false);
  assert.equal(classes.has('cctv-live-mjpeg'), true);
  assert.equal(appends, 1, 'reuses the same upstream image element');
});
test('second surface uses shared decoder, caps draws, clears switch and cancels teardown', () => {
  let callback;
  let draws = 0;
  let clears = 0;
  let cancelled = 0;
  const canvas = {
    width: 1,
    height: 1,
    getContext: () => ({ drawImage: () => draws++, clearRect: () => clears++ }),
  };
  let v = {
    readyState: 2,
    videoWidth: 1920,
    videoHeight: 1080,
    currentTime: 1,
  };
  const surface = createCctvVideoSurface(canvas, () => v, {
    requestFrame: (fn) => {
      callback = fn;
      return 1;
    },
    cancelFrame: () => cancelled++,
  });
  callback(0);
  callback(20);
  callback(80);
  assert.equal(draws, 1);
  assert.equal(canvas.width, 640);
  v = { ...v };
  callback(160);
  assert.equal(draws, 2);
  assert.equal(clears, 2);
  surface.stop();
  callback(200);
  assert.equal(cancelled, 1);
  assert.equal(draws, 2);
});

test('second surface repaints an MJPEG image as its decoded multipart frame changes', () => {
  let callback;
  let draws = 0;
  const canvas = {
    width: 1,
    height: 1,
    getContext: () => ({ drawImage: () => draws++, clearRect: () => {} }),
  };
  const image = {
    complete: true,
    naturalWidth: 640,
    naturalHeight: 360,
  };
  const surface = createCctvVideoSurface(canvas, () => image, {
    requestFrame: (fn) => {
      callback = fn;
      return 1;
    },
    cancelFrame: () => {},
  });

  callback(0);
  callback(20);
  callback(80);
  assert.equal(
    draws,
    2,
    'the same img element is sampled at the existing 15 fps panel cap',
  );
  assert.equal(canvas.width, 640);
  assert.equal(canvas.height, 360);
  surface.stop();
});
