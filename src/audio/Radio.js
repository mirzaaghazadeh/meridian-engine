/**
 * Car radio: three generative music stations synthesised live with WebAudio
 * (drums from filtered noise and pitched sines, bass and chords from detuned
 * oscillators). A look-ahead scheduler queues notes slightly in advance so
 * timing stays tight even when the frame rate wobbles.
 */
const NOTE = (n) => 440 * Math.pow(2, (n - 69) / 12);

const STATIONS = [
  {
    name: 'MERIDIAN FM', tag: 'synthwave', bpm: 100, swing: 0,
    chords: [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]],   // Am F C G
    kick: [0, 8], snare: [4, 12], hat: [0, 2, 4, 6, 8, 10, 12, 14], bassPat: [0, 2, 4, 6, 8, 10, 12, 14], bassOct: [0, 12],
    padType: 'sawtooth', padCut: 1400, lead: true,
  },
  {
    name: 'NIGHTSHIFT 124', tag: 'techno', bpm: 124, swing: 0,
    chords: [[50, 53, 57], [50, 53, 57], [48, 51, 55], [46, 50, 53]],
    kick: [0, 4, 8, 12], snare: [4, 12], hat: [2, 6, 10, 14], bassPat: [1, 3, 5, 7, 9, 11, 13, 15], bassOct: [0, 0, 12, 0],
    padType: 'square', padCut: 700, lead: false,
  },
  {
    name: 'LO-FI 88.1', tag: 'chill', bpm: 78, swing: 0.18,
    chords: [[62, 65, 69, 72], [55, 59, 62, 65], [60, 64, 67, 71], [57, 60, 64, 67]],
    kick: [0, 7, 10], snare: [4, 12], hat: [0, 2, 4, 6, 8, 10, 12, 14], bassPat: [0, 7, 10], bassOct: [0],
    padType: 'triangle', padCut: 1800, lead: false, crackle: true,
  },
];

export class Radio {
  constructor(audio) {
    this.audio = audio;
    this.index = -1;            // -1 = off
    this.step = 0;
    this.nextTime = 0;
    this.timer = null;
    this.out = null;
  }

  get station() { return STATIONS[this.index] || null; }

  ensure() {
    const ctx = this.audio.ctx;
    if (!ctx || this.out) return !!ctx;
    this.out = ctx.createGain();
    this.out.gain.value = 0;
    this.filter = ctx.createBiquadFilter();
    this.filter.type = 'lowpass';
    this.filter.frequency.value = 18000;
    this.out.connect(this.filter);
    this.filter.connect(this.audio.master);
    return true;
  }

  /** Cycle stations; returns the new station name (or 'Radio off'). */
  next() {
    if (!this.ensure()) return 'Radio off';
    this.index = this.index + 1 >= STATIONS.length ? -1 : this.index + 1;
    this.step = 0;
    this.nextTime = this.audio.ctx.currentTime + 0.05;
    if (!this.timer && this.index >= 0) this.timer = setInterval(() => this.schedule(), 25);
    if (this.index < 0 && this.timer) { clearInterval(this.timer); this.timer = null; }
    return this.station ? `${this.station.name} · ${this.station.tag}` : 'Radio off';
  }

  /** Volume follows whether you're in a car; muffled briefly when switching. */
  update(inCar) {
    if (!this.out) return;
    const t = this.audio.ctx.currentTime;
    this.out.gain.setTargetAtTime(inCar && this.index >= 0 ? 0.55 : 0, t, 0.25);
  }

  schedule() {
    const ctx = this.audio.ctx, s = this.station;
    if (!s) return;
    const spb = 60 / s.bpm / 4;   // seconds per 16th
    while (this.nextTime < ctx.currentTime + 0.12) {
      const st = this.step % 16, bar = Math.floor(this.step / 16) % s.chords.length;
      const t = this.nextTime + (st % 2 ? s.swing * spb : 0);
      const chord = s.chords[bar];
      if (s.kick.includes(st)) this.kick(t);
      if (s.snare.includes(st)) this.snare(t, s.tag === 'chill' ? 0.5 : 1);
      if (s.hat.includes(st)) this.hat(t, st % 4 === 2 ? 0.7 : 0.4);
      if (s.bassPat.includes(st)) {
        const oct = s.bassOct[(this.step >> 1) % s.bassOct.length];
        this.bass(t, NOTE(chord[0] - 24 + oct), spb * 1.8);
      }
      if (st === 0) this.pad(t, chord, spb * 16, s.padType, s.padCut);
      if (s.lead && (st === 3 || st === 6 || st === 11) && Math.random() < 0.7) this.lead(t, NOTE(chord[Math.floor(Math.random() * chord.length)] + 12), spb * 2);
      if (s.crackle && st % 4 === 0) this.crackle(t, spb * 4);
      this.nextTime += spb;
      this.step++;
    }
  }

  env(t, g, a, d, peak) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
  }

  kick(t) {
    const ctx = this.audio.ctx, o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.12);
    this.env(t, g, 0.003, 0.28, 0.9);
    o.connect(g); g.connect(this.out); o.start(t); o.stop(t + 0.32);
  }

  noise(t, len, type, freq, peak) {
    const ctx = this.audio.ctx, src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    src.buffer = this.audio.noise; f.type = type; f.frequency.value = freq;
    this.env(t, g, 0.002, len, peak);
    src.connect(f); f.connect(g); g.connect(this.out);
    src.start(t, Math.random()); src.stop(t + len + 0.02);
  }

  snare(t, k) { this.noise(t, 0.18, 'bandpass', 1800, 0.35 * k); this.noise(t, 0.08, 'highpass', 5000, 0.12 * k); }
  hat(t, k) { this.noise(t, 0.04, 'highpass', 8000, 0.1 * k); }
  crackle(t, len) { this.noise(t, len, 'highpass', 3000, 0.012); }

  bass(t, f, len) {
    const ctx = this.audio.ctx, o = ctx.createOscillator(), lp = ctx.createBiquadFilter(), g = ctx.createGain();
    o.type = 'sawtooth'; o.frequency.value = f;
    lp.type = 'lowpass'; lp.frequency.setValueAtTime(900, t); lp.frequency.exponentialRampToValueAtTime(180, t + len);
    this.env(t, g, 0.005, len, 0.28);
    o.connect(lp); lp.connect(g); g.connect(this.out); o.start(t); o.stop(t + len + 0.05);
  }

  pad(t, chord, len, type, cut) {
    const ctx = this.audio.ctx, lp = ctx.createBiquadFilter(), g = ctx.createGain();
    lp.type = 'lowpass'; lp.frequency.value = cut;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.06, t + len * 0.2);
    g.gain.linearRampToValueAtTime(0.0001, t + len);
    lp.connect(g); g.connect(this.out);
    for (const n of chord) for (const det of [-7, 7]) {
      const o = ctx.createOscillator();
      o.type = type; o.frequency.value = NOTE(n); o.detune.value = det;
      o.connect(lp); o.start(t); o.stop(t + len + 0.05);
    }
  }

  lead(t, f, len) {
    const ctx = this.audio.ctx, o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'square'; o.frequency.value = f;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2400;
    this.env(t, g, 0.01, len, 0.05);
    o.connect(lp); lp.connect(g); g.connect(this.out); o.start(t); o.stop(t + len + 0.05);
  }
}
