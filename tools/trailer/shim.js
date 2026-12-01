// Injected before any page script: virtual clock, seeded RNG, manual animation frames.
// The capture driver advances time explicitly, so every frame is rendered at full
// quality no matter how slow capture is, and takes are reproducible.
(() => {
  const qs = new URLSearchParams(location.search);
  let s = (Number(qs.get('seed')) || 1234) >>> 0;
  Math.random = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const cap = (window.__cap = { vt: 1000, queue: [], errors: [] });
  performance.now = () => cap.vt;
  const d0 = Date.now();
  Date.now = () => d0 + cap.vt;
  window.requestAnimationFrame = (cb) => { cap.queue.push(cb); return cap.queue.length; };
  window.cancelAnimationFrame = () => {};
  cap.tick = (ms) => {
    cap.vt += ms;
    const q = cap.queue;
    cap.queue = [];
    for (const cb of q) {
      try { cb(cap.vt); } catch (e) { cap.errors.push(String(e && e.stack || e)); }
    }
    // CSS transitions/animations follow the virtual clock too
    for (const a of document.getAnimations()) {
      try {
        if (!a.__v) { a.__v = 1; a.pause(); a.currentTime = 0; }
        a.currentTime = (a.currentTime || 0) + ms;
        const end = a.effect && a.effect.getComputedTiming().endTime;
        if (isFinite(end) && a.currentTime >= end) a.finish();
      } catch {}
    }
  };
  try {
    localStorage.setItem('meridian-settings-v1', JSON.stringify({ quality: 'ultra', sensitivity: 1, invertY: false, volume: 0.6 }));
    localStorage.removeItem('meridian-save-v1');
  } catch {}
})();
