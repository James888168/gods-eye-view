import test from 'node:test';
import assert from 'node:assert/strict';
import { attachCctvMjpegImage, attachCctvVideo } from './videoPlayback.js';
function video() {
  const v = new EventTarget();
  Object.assign(v, {
    src: '',
    pause() {},
    load() {},
    removeAttribute() {},
    play: () => Promise.resolve(),
  });
  return v;
}
test('switch during lazy import never starts the stale decoder', async () => {
  let resolve;
  let constructed = 0;
  class Hls {
    constructor() {
      constructed++;
    }
    static isSupported() {
      return true;
    }
  }
  const source = video();
  const playback = attachCctvVideo(source, '/api/cctv/media/a', 'hls', {
    loadHls: () =>
      new Promise((r) => {
        resolve = r;
      }),
  });
  playback.dispose();
  resolve({ default: Hls });
  await playback.ready;
  assert.equal(constructed, 0);
  assert.equal(source.src, '');
});
test('missing decoder uses honest failure fallback once', async () => {
  let failures = 0;
  const playback = attachCctvVideo(video(), '/api/cctv/media/a', 'hls', {
    loadHls: async () => {
      throw new Error('unavailable');
    },
    onFailure: () => failures++,
  });
  await playback.ready;
  playback.dispose();
  assert.equal(failures, 1);
});

test('native HLS releases its client lease without response-header access', async () => {
  const source = video();
  source.canPlayType = () => 'probably';
  const releases = [];
  const playback = attachCctvVideo(source, '/api/cctv/media/a', 'hls', {
    loadHls: async () => ({ default: { isSupported: () => false } }),
    fetchImpl: async (url, init) => {
      releases.push({ url, init });
    },
  });
  await playback.ready;
  assert.match(source.src, /\/api\/cctv\/media\/a\?lease=[a-f0-9-]{36}$/);
  const requested = source.src;
  playback.dispose();
  playback.dispose();
  assert.equal(releases.length, 1);
  assert.equal(releases[0].url, requested);
  assert.equal(releases[0].init.method, 'DELETE');
});

test('finite video feeds retain looping while live HLS does not loop', async () => {
  for (const feedType of ['mp4', 'webm', 'hls']) {
    const source = video();
    source.loop = feedType === 'hls';
    source.canPlayType = () => 'probably';
    let imports = 0;
    const playback = attachCctvVideo(source, '/api/cctv/media/a', feedType, {
      loadHls: async () => {
        imports++;
        return { default: { isSupported: () => false } };
      },
      fetchImpl: async () => {},
    });
    try {
      await playback.ready;
      assert.equal(source.loop, feedType !== 'hls');
      assert.equal(imports, feedType === 'hls' ? 1 : 0);
    } finally {
      playback.dispose();
    }
  }
});

test('MJPEG player binds the existing image surface to the same-origin media proxy', () => {
  const listeners = new Map();
  const image = {
    src: '',
    addEventListener: (name, handler) => listeners.set(name, handler),
    removeEventListener: (name) => listeners.delete(name),
    removeAttribute(name) {
      if (name === 'src') this.src = '';
    },
  };
  let frames = 0;
  let failures = 0;
  const playback = attachCctvMjpegImage(
    image,
    '/api/cctv/media/CCTV-N1-N-10.550-O-%E6%B1%90%E6%AD%A2%E5%8D%97%E4%B8%8B%E4%BA%A4%E6%B5%81%E9%81%93-1',
    { onFrame: () => frames++, onFailure: () => failures++, maxReconnects: 0 },
  );

  assert.match(image.src, /^\/api\/cctv\/media\//);
  assert.doesNotMatch(image.src, /freeway\.gov\.tw|bmjpg/);
  listeners.get('load')();
  assert.equal(frames, 1);
  listeners.get('error')();
  assert.equal(failures, 1);
  assert.equal(image.src, '');
  playback.dispose();
  assert.equal(failures, 1, 'disposing a failed player is idempotent');
});

test('MJPEG retries a transient stream error on the same image before offline cleanup', () => {
  const listeners = new Map();
  const image = {
    src: '',
    addEventListener: (name, handler) => listeners.set(name, handler),
    removeEventListener: (name) => listeners.delete(name),
    removeAttribute(name) {
      if (name === 'src') this.src = '';
    },
  };
  let failures = 0;
  attachCctvMjpegImage(image, '/api/cctv/media/camera', {
    onFailure: () => failures++,
  });

  const firstSrc = image.src;
  listeners.get('error')?.();
  assert.equal(failures, 0);
  assert.notEqual(image.src, firstSrc);
  assert.match(image.src, /mjpegRetry=1/);
});

test('MJPEG clears anonymous CORS mode before binding the same-origin proxy', () => {
  const listeners = new Map();
  const removed = [];
  let crossOriginAssignments = 0;
  const image = {
    src: '',
    addEventListener: (name, handler) => listeners.set(name, handler),
    removeEventListener: (name) => listeners.delete(name),
    removeAttribute(name) {
      removed.push(name);
      if (name === 'src') this.src = '';
    },
  };
  Object.defineProperty(image, 'crossOrigin', {
    configurable: true,
    get: () => 'anonymous',
    set: () => crossOriginAssignments++,
  });

  attachCctvMjpegImage(image, '/api/cctv/media/camera');

  assert.equal(removed.includes('crossorigin'), true);
  assert.equal(crossOriginAssignments, 0);
});
