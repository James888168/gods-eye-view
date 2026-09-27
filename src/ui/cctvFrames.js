export function _clearCctvFrame() {
  this._cctvFrameRequestToken += 1;
  if (this._cctvFramePreloader) {
    this._cctvFramePreloader.onload = null;
    this._cctvFramePreloader.onerror = null;
  }
  this._cctvFramePreloader = null;
  if (this._cctvFrame) {
    this._cctvFrame.classList.remove('active');
    this._cctvFrame.removeAttribute('src');
    this._cctvFrame.dataset.cameraId = '';
    this._cctvFrame.dataset.currentSrc = '';
    this._cctvFrame.dataset.loading = '';
    this._cctvFrame.dataset.error = '';
  }
  this._cctvFrameWrap?.classList.remove('loading', 'has-frame');
}

export function _queueCctvFrame(src, cameraId, cameraChanged) {
  if (this.destroyed || !this._cctvFrame || !src) return;

  if (cameraChanged) {
    // A different camera gets an honest acquisition state. Never retain
    // the prior camera's pixels under the newly selected metadata.
    this._cctvFrame.classList.remove('active');
    this._cctvFrame.removeAttribute('src');
    this._cctvFrameWrap?.classList.remove('has-frame');
  }

  if (this._cctvFramePreloader) {
    this._cctvFramePreloader.onload = null;
    this._cctvFramePreloader.onerror = null;
  }
  const token = ++this._cctvFrameRequestToken;
  this._cctvFrame.dataset.cameraId = cameraId;
  this._cctvFrame.dataset.currentSrc = src;
  this._cctvFrame.dataset.loading = 'true';
  this._cctvFrame.dataset.error = '';
  this._cctvFrameWrap?.classList.toggle(
    'loading',
    !this._cctvFrameWrap?.classList.contains('has-frame'),
  );

  const preloader = new Image();
  this._cctvFramePreloader = preloader;
  preloader.onload = () => this._settleCctvFrame(token, src, true);
  preloader.onerror = () => this._settleCctvFrame(token, src, false);
  preloader.src = src;
}

export function _settleCctvFrame(token, src, ok) {
  if (
    this.destroyed ||
    !this._cctvFrame ||
    token !== this._cctvFrameRequestToken
  )
    return;
  if (this._cctvFramePreloader) {
    this._cctvFramePreloader.onload = null;
    this._cctvFramePreloader.onerror = null;
  }
  this._cctvFramePreloader = null;
  this._cctvFrame.dataset.loading = '';
  this._cctvFrameWrap?.classList.remove('loading');

  const syncBadge = () =>
    this._syncCctvSourceBadge(
      this._cctvState?.activeCamera,
      !!this._cctvState?.enabled && !!this.actions.isEnabled(),
    );

  if (!ok) {
    // Leave the element untouched — a settled frame stays on screen.
    this._cctvFrame.dataset.error = 'true';
    syncBadge();
    return;
  }

  this._cctvFrame.dataset.error = '';
  this._cctvFrame.src = src;
  this._cctvFrame.classList.add('active');
  this._cctvFrameWrap?.classList.add('has-frame');
  syncBadge();
}

export function formatCctvSourceBadge(
  activeCamera,
  enabled,
  { loading = false, error = false, hasDisplayedFrame = false } = {},
) {
  if (!enabled || !activeCamera) return 'SOURCE · UNKNOWN';
  const kind = String(activeCamera.sourceKind || '').toLowerCase();
  const status = String(activeCamera.sourceStatus || 'unknown').toLowerCase();
  const feedType = String(activeCamera.feedType || '').toLowerCase();
  if (feedType === 'mjpeg') {
    if (['streetview', 'synthetic', 'fallback'].includes(kind))
      return 'FALLBACK · LIVE UNAVAILABLE';
    if (kind === 'live-mjpeg' && status === 'ok') return 'LIVE MJPEG';
    if (kind === 'offline' || status === 'degraded')
      return 'OFFLINE · LIVE UNAVAILABLE';
    if (error && !hasDisplayedFrame) return 'OFFLINE · LIVE UNAVAILABLE';
    return 'LIVE MJPEG · CONNECTING';
  }
  if (loading && !hasDisplayedFrame) return 'FRAME · LOADING';
  if (error && !hasDisplayedFrame) return 'FRAME · UNAVAILABLE';
  if (kind === 'snapshot' && status === 'ok') return 'SNAPSHOT';
  if (['streetview', 'synthetic', 'fallback'].includes(kind)) return 'FALLBACK';
  if (kind === 'offline' || status === 'degraded') return 'OFFLINE';
  const source = String(
    activeCamera.sourceKind || activeCamera.feedType || 'unknown',
  ).toUpperCase();
  return `${source} · ${status.toUpperCase()}`;
}

export function _syncCctvSourceBadge(activeCamera, enabled) {
  if (!this._cctvSourceBadge) return;
  const hasDisplayedFrame =
    this._cctvFrameWrap?.classList.contains('has-frame') || false;
  const loading = this._cctvFrame?.dataset.loading === 'true';
  const error = this._cctvFrame?.dataset.error === 'true';
  const text = formatCctvSourceBadge(activeCamera, enabled, {
    loading,
    error,
    hasDisplayedFrame,
  });
  this._cctvSourceBadge.textContent = text;
  this._cctvSourceBadge.dataset.frameState =
    text === 'SOURCE · UNKNOWN'
      ? 'idle'
      : text.startsWith('FRAME · LOADING')
        ? 'loading'
        : text.startsWith('OFFLINE') || text.startsWith('FRAME · UNAVAILABLE')
          ? 'error'
          : 'ready';
}
