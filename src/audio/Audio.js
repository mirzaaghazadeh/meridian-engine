/** Synthesised audio: engine note with simulated gears, rain bed, impact thuds, city ambience. */
export class AudioSys {
  constructor() {
    this.ctx = null;
    this.lastImpact = 0;
  }

  init() {
    if (this.ctx) { this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = (this.ctx = new AC());
    this.master = ctx.createGain();
    this.master.gain.value = 0.55;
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
    this.cityGain = loop('lowpass', 300, 0.035);   // distant traffic rumble
  }

  update({ vehicle, rain }) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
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
