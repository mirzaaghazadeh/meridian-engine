/** Synthesised audio: engine note with simulated gears, rain bed, impact thuds, city ambience. */
export class AudioSys {
  constructor() {
    this.ctx = null;
    this.lastImpact = 0;
    this.volume = 0.6;
  }

  setVolume(v) {
    this.volume = v;
    if (this.master) this.master.gain.value = v;
  }

  init() {
    if (this.ctx) { this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = (this.ctx = new AC());
    this.master = ctx.createGain();
    this.master.gain.value = this.volume;
    this.master.connect(ctx.destination);

    this.filter = ctx.createBiquadFilter();
    this.filter.type = 'lowpass'; this.filter.frequency.value = 400; this.filter.Q.value = 1.5;
    this.engineGain = ctx.createGain(); this.engineGain.gain.value = 0;
    this.osc1 = ctx.createOscillator(); this.osc1.type = 'sawtooth';
    this.osc2 = ctx.createOscillator(); this.osc2.type = 'square';
    const o2 = ctx.createGain(); o2.gain.value = 0.3;
    this.osc1.connect(this.filter); this.osc2.connect(o2); o2.connect(this.filter);
    this.filter.connect(this.engineGain); this.engineGain.connect(this.master);
    this.osc1.start(); this.osc2.start();

    const buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let k = 0; k < d.length; k++) d[k] = Math.random() * 2 - 1;
    this.noise = buf;
    const loop = (type, freq, gain) => {
      const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
      const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq;
      const g = ctx.createGain(); g.gain.value = gain;
      src.connect(f); f.connect(g); g.connect(this.master); src.start();
      return g;
    };
    this.rainGain = loop('highpass', 1400, 0);
    // siren: a wailing tone (LFO sweeping the pitch)
    this.siren = ctx.createOscillator(); this.siren.type = 'sawtooth'; this.siren.frequency.value = 950;
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.42;
    const lfoGain = ctx.createGain(); lfoGain.gain.value = 380;
    lfo.connect(lfoGain); lfoGain.connect(this.siren.frequency);
    const sf = ctx.createBiquadFilter(); sf.type = 'lowpass'; sf.frequency.value = 2200;
    this.sirenGain = ctx.createGain(); this.sirenGain.gain.value = 0;
    this.siren.connect(sf); sf.connect(this.sirenGain); this.sirenGain.connect(this.master);
    this.siren.start(); lfo.start();
    this.cityGain = loop('lowpass', 300, 0.035);   // distant traffic rumble
  }

  update({ vehicle, rain, sirenDist = 999 }) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.sirenGain.gain.setTargetAtTime(Math.max(0, 1 - sirenDist / 200) * 0.05, t, 0.3);
    if (vehicle) {
      const sp = Math.abs(vehicle.vf);
      const gears = [0, 8, 15, 23, 32, 43, 60];
      let gi = 1;
      while (gi < gears.length - 1 && sp > gears[gi]) gi++;
      const frac = Math.min(1, (sp - gears[gi - 1]) / (gears[gi] - gears[gi - 1]));
      const rpm = gi === 1 ? 850 + frac * 4600 : 2700 + frac * 3000;
      const thr = vehicle.controls.throttle;
      const f = (rpm / 60) * 2;
      this.osc1.frequency.setTargetAtTime(f, t, 0.04);
      this.osc2.frequency.setTargetAtTime(f * 0.5, t, 0.04);
      this.filter.frequency.setTargetAtTime(220 + rpm * 0.11 + thr * 650, t, 0.08);
      this.engineGain.gain.setTargetAtTime(0.045 + thr * 0.055, t, 0.1);
    } else this.engineGain.gain.setTargetAtTime(0, t, 0.2);
    this.rainGain.gain.setTargetAtTime(rain * 0.12, t, 0.6);
  }

  /** Gunshot: sharp filtered-noise crack plus a pitched-down body thump. */
  gunshot(type) {
    if (!this.ctx) return;
    const P = {
      pistol: { f: 2400, len: 0.16, vol: 0.55, thump: 150 },
      smg: { f: 2900, len: 0.11, vol: 0.42, thump: 170 },
      rifle: { f: 2000, len: 0.22, vol: 0.65, thump: 120 },
      shotgun: { f: 1100, len: 0.42, vol: 0.85, thump: 80 },
    }[type] || { f: 2400, len: 0.16, vol: 0.5, thump: 150 };
    const ctx = this.ctx, t = ctx.currentTime;
    const src = ctx.createBufferSource(); src.buffer = this.noise;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = P.f; bp.Q.value = 0.7;
    const g = ctx.createGain();
    g.gain.setValueAtTime(P.vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + P.len);
    src.connect(bp); bp.connect(g); g.connect(this.master);
    src.start(t, Math.random() * 1.5); src.stop(t + P.len + 0.05);
    const o = ctx.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(P.thump, t);
    o.frequency.exponentialRampToValueAtTime(35, t + P.len);
    const og = ctx.createGain();
    og.gain.setValueAtTime(P.vol * 0.9, t);
    og.gain.exponentialRampToValueAtTime(0.001, t + P.len * 0.9);
    o.connect(og); og.connect(this.master);
    o.start(t); o.stop(t + P.len);
  }

  /** Explosion: long low rumble, quieter with distance. */
  explosion(dist = 0) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const vol = Math.max(0.08, 1 - dist / 220);
    const src = ctx.createBufferSource(); src.buffer = this.noise; src.loop = true;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1800, t);
    lp.frequency.exponentialRampToValueAtTime(90, t + 2.2);
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 2.6);
    src.connect(lp); lp.connect(g); g.connect(this.master);
    src.start(t); src.stop(t + 2.7);
    const o = ctx.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(70, t);
    o.frequency.exponentialRampToValueAtTime(25, t + 1.4);
    const og = ctx.createGain();
    og.gain.setValueAtTime(vol * 1.2, t);
    og.gain.exponentialRampToValueAtTime(0.001, t + 1.5);
    o.connect(og); og.connect(this.master);
    o.start(t); o.stop(t + 1.6);
  }

  /** UI / mechanical click (weapon switch, reload, empty mag). */
  click(v = 1) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator(); o.type = 'square';
    o.frequency.setValueAtTime(1800 * v + 400, t);
    o.frequency.exponentialRampToValueAtTime(300, t + 0.04);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.08, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
    o.connect(g); g.connect(this.master);
    o.start(t); o.stop(t + 0.06);
  }

  /** Short melodic sting for mission passed / failed and pickups. */
  sting(kind) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const notes = { pass: [523, 659, 784, 1047], fail: [392, 330, 262], pickup: [880, 1320], cash: [1200, 1600] }[kind] || [660];
    notes.forEach((f, k) => {
      const o = ctx.createOscillator(); o.type = kind === 'fail' ? 'sawtooth' : 'triangle';
      o.frequency.value = f;
      const g = ctx.createGain();
      const s = t + k * (kind === 'pickup' || kind === 'cash' ? 0.06 : 0.14);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.setValueAtTime(0.12, s);
      g.gain.exponentialRampToValueAtTime(0.001, s + 0.35);
      o.connect(g); g.connect(this.master);
      o.start(t); o.stop(s + 0.4);
    });
  }

  impact(strength) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    if (t - this.lastImpact < 0.15) return;
    this.lastImpact = t;
    const src = this.ctx.createBufferSource(); src.buffer = this.noise;
    const lp = this.ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 400 + strength * 50;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(Math.min(0.7, strength * 0.05), t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.4);
    src.connect(lp); lp.connect(g); g.connect(this.master);
    src.start(t, Math.random()); src.stop(t + 0.45);
  }
}
