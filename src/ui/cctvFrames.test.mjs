import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatCctvSourceBadge } from './cctvFrames.js';

test('CCTV source badge distinguishes live MJPEG, still snapshots, fallbacks and offline', () => {
  const camera = { feedType: 'mjpeg' };
  assert.equal(
    formatCctvSourceBadge(
      { ...camera, sourceKind: 'live-mjpeg', sourceStatus: 'ok' },
      true,
    ),
    'LIVE MJPEG',
  );
  assert.equal(
    formatCctvSourceBadge(
      { feedType: 'image', sourceKind: 'snapshot', sourceStatus: 'ok' },
      true,
    ),
    'SNAPSHOT',
  );
  assert.equal(
    formatCctvSourceBadge(
      { ...camera, sourceKind: 'synthetic', sourceStatus: 'degraded' },
      true,
    ),
    'FALLBACK · LIVE UNAVAILABLE',
  );
  assert.equal(
    formatCctvSourceBadge(
      { ...camera, sourceKind: 'offline', sourceStatus: 'degraded' },
      true,
    ),
    'OFFLINE · LIVE UNAVAILABLE',
  );
});
