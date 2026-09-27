import test from 'node:test';
import assert from 'node:assert/strict';

import { OrbitController } from './orbit.js';

function createViewer() {
  const listeners = new Set();
  const frames = [];
  let transformResets = 0;
  return {
    viewer: {
      camera: {
        heading: 0,
        lookAt(target, hpr) {
          frames.push({ target, hpr });
        },
        lookAtTransform() {
          transformResets += 1;
        },
      },
      scene: {
        preRender: {
          addEventListener(listener) {
            listeners.add(listener);
            return () => listeners.delete(listener);
          },
        },
      },
    },
    listeners,
    frames,
    get transformResets() {
      return transformResets;
    },
  };
}

test('finite orbit completes its requested degrees and removes its listener', async () => {
  const harness = createViewer();
  const target = { id: 'taipei-101' };
  const controller = new OrbitController(harness.viewer);
  const originalNow = Date.now;
  let now = 1_000;
  Date.now = () => now;
  try {
    const resultPromise = controller.startFiniteOrbit({
      target,
      degrees: 360,
      duration: 8,
    });
    assert.equal(controller.active, true);
    assert.equal(harness.listeners.size, 1);

    for (const elapsed of [0, 4_000, 8_000]) {
      now = 1_000 + elapsed;
      for (const listener of [...harness.listeners]) listener();
    }

    assert.deepEqual(await resultPromise, {
      completed: true,
      degrees: 360,
      duration: 8,
    });
    assert.equal(controller.active, false);
    assert.equal(harness.listeners.size, 0);
    assert.equal(harness.transformResets, 1);
    assert.equal(harness.frames.at(-1).target, target);
    assert.equal(harness.frames.at(-1).hpr.heading, 2 * Math.PI);
  } finally {
    Date.now = originalNow;
    controller.stop();
  }
});

test('finite orbit cancellation resolves and leaves no listener', async () => {
  const harness = createViewer();
  const controller = new OrbitController(harness.viewer);
  const resultPromise = controller.startFiniteOrbit({
    target: { id: 'selected-target' },
    degrees: 180,
    duration: 8,
  });

  controller.stop();

  assert.deepEqual(await resultPromise, {
    completed: false,
    cancelled: true,
  });
  assert.equal(controller.active, false);
  assert.equal(harness.listeners.size, 0);
});

test('continuous orbit keeps its existing toggle behavior', () => {
  const harness = createViewer();
  const controller = new OrbitController(harness.viewer);
  const target = { id: 'selected-target' };

  controller.start(target, { speed: 6 });

  assert.equal(controller.active, true);
  assert.equal(harness.listeners.size, 1);
  controller.stop();
  assert.equal(controller.active, false);
  assert.equal(harness.listeners.size, 0);
});
