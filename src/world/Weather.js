import * as THREE from 'three';
import { damp } from '../core/math.js';
import { U } from './Materials.js';

/**
 * Weather states blend smoothly into each other; every system reads the
 * blended values (cloud cover, light, visibility, rain, wetness).
 * Roads stay wet for a while after rain stops.
 */
const PRESETS = {
  clear:  { cloud: 0.18, fogFar: 1.0,  light: 1.0,  rain: 0, wet: 0 },
  cloudy: { cloud: 0.7,  fogFar: 0.8,  light: 0.5,  rain: 0, wet: 0 },
  rain:   { cloud: 0.95, fogFar: 0.5,  light: 0.28, rain: 1, wet: 1 },
  fog:    { cloud: 0.6,  fogFar: 0.22, light: 0.45, rain: 0, wet: 0.35 },
};

export class Weather {
  constructor(scene) {
    this.names = Object.keys(PRESETS);
    this.idx = 0;
    this.cur = { ...PRESETS.clear };

    const N = (this.N = 9000);
    this.drops = new Float32Array(N * 3);
    for (let k = 0; k < N; k++) {
      this.drops[k * 3] = (Math.random() - 0.5) * 70;
      this.drops[k * 3 + 1] = Math.random() * 40 - 10;
      this.drops[k * 3 + 2] = (Math.random() - 0.5) * 70;
    }
    this.attr = new THREE.BufferAttribute(new Float32Array(N * 6), 3).setUsage(THREE.DynamicDrawUsage);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', this.attr);
    this.lines = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({
      color: 0x8a96a3, transparent: true, opacity: 0.32, depthWrite: false,
    }));
    this.lines.frustumCulled = false;
    this.lines.visible = false;
    scene.add(this.lines);
  }

  get name() { return this.names[this.idx]; }
  cycle() { this.idx = (this.idx + 1) % this.names.length; }

  update(dt, cam) {
    const target = PRESETS[this.name];
    for (const k in target) {
      // roads dry much more slowly than they get wet
      const rate = k === 'wet' && target.wet < this.cur.wet ? 0.08 : 0.5;
      this.cur[k] = damp(this.cur[k], target[k], rate, dt);
    }
    U.wet.value = this.cur.wet;

    const n = Math.floor(this.N * this.cur.rain);
    this.lines.visible = n > 20;
    if (!this.lines.visible) return;
    const d = this.drops, p = this.attr.array;
    const vx = 1.8, vy = -26, len = 0.035;
    for (let k = 0; k < n; k++) {
      let x = d[k * 3] + vx * dt, y = d[k * 3 + 1] + vy * dt, z = d[k * 3 + 2];
      if (y < -12) y += 40;
      // keep drops in a box that travels with the camera
      x = ((((x + 35) % 70) + 70) % 70) - 35;
      z = ((((z + 35) % 70) + 70) % 70) - 35;
      d[k * 3] = x; d[k * 3 + 1] = y; d[k * 3 + 2] = z;
      const wx = cam.x + x, wy = cam.y + y, wz = cam.z + z;
      p.set([wx, wy, wz, wx - vx * len, wy - vy * len, wz], k * 6);
    }
    this.attr.needsUpdate = true;
    this.lines.geometry.setDrawRange(0, n * 2);
  }
}
