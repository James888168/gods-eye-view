/** Paint a second surface from the projection decoder, bounded to 640px/15 fps. */
/** Render the existing MJPEG image itself in the CCTV viewer container. */
export function attachCctvMjpegImageToViewer(image, frameWrap) {
  if (!image || !frameWrap) return false;
  image.classList.add('cctv-live-mjpeg');
  image.hidden = false;
  if (image.parentElement !== frameWrap) frameWrap.appendChild(image);
  return true;
}

export function createCctvVideoSurface(
  canvas,
  getVideo,
  {
    requestFrame = requestAnimationFrame,
    cancelFrame = cancelAnimationFrame,
  } = {},
) {
  const ctx = canvas.getContext('2d');
  let handle = 0;
  let stopped = false;
  let previous = null;
  let previousTime = -1;
  let paintedAt = -Infinity;
  const paint = (now) => {
    if (stopped) return;
    const media = getVideo();
    if (media !== previous) {
      ctx?.clearRect(0, 0, canvas.width, canvas.height);
      previous = media;
      previousTime = -1;
    }
    const isVideo = typeof media?.currentTime === 'number';
    const sourceWidth = isVideo ? media.videoWidth : media?.naturalWidth;
    const sourceHeight = isVideo ? media.videoHeight : media?.naturalHeight;
    if (
      ctx &&
      (isVideo ? media.readyState >= 2 : media?.complete !== false) &&
      sourceWidth > 0 &&
      sourceHeight > 0 &&
      now - paintedAt >= 1000 / 15 &&
      (!isVideo || media.currentTime !== previousTime)
    ) {
      const width = Math.min(640, sourceWidth);
      const height = Math.max(
        1,
        Math.round((width * sourceHeight) / sourceWidth),
      );
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      try {
        ctx.drawImage(media, 0, 0, width, height);
        previousTime = isVideo ? media.currentTime : now;
        paintedAt = now;
      } catch {
        /* A resolution/decode transition retries on the next frame. */
      }
    }
    handle = requestFrame(paint);
  };
  handle = requestFrame(paint);
  return {
    stop() {
      stopped = true;
      cancelFrame(handle);
      ctx?.clearRect(0, 0, canvas.width, canvas.height);
    },
  };
}
