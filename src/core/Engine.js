/**
 * Frame scheduler + lightweight profiler.
 * Renders at the display's rate; simulation is sub-stepped at <= maxStep so
 * vehicle physics behaves the same at 30, 60 or 120 Hz.
 */
export class Engine {
  constructor({ maxStep = 1 / 60 } = {}) {
    this.maxStep = maxStep;
    this.timings = {};
    this.frameMs = 16.7;
    this.fps = 60;
    this.frame = 0;
    this._last = 0;
  }

  /** Time a block of work; keeps an exponential moving average per name. */
  profile(name, fn) {
    const t0 = performance.now();
    const r = fn();
    const ms = performance.now() - t0;
    const prev = this.timings[name];
    this.timings[name] = prev === undefined ? ms : prev + (ms - prev) * 0.1;
    return r;
  }

  substeps(dt, fn) {
    const n = Math.max(1, Math.ceil(dt / this.maxStep - 1e-6));
    const h = dt / n;
    for (let k = 0; k < n; k++) fn(h);
  }

  run(onFrame) {
    const loop = (t) => {
      requestAnimationFrame(loop);
      const now = t / 1000;
      const raw = this._last ? now - this._last : 1 / 60;
      this._last = now;
      this.frameMs += (raw * 1000 - this.frameMs) * 0.05;
      this.fps = 1000 / this.frameMs;
      this.frame++;
      onFrame(Math.min(Math.max(raw, 0), 0.1));
    };
    requestAnimationFrame(loop);
  }
}
