import * as THREE from 'three';
import { makeCanvas } from '../world/Materials.js';

/**
 * Visual effects: CPU-simulated particles drawn as GPU point sprites (one draw
 * call per blend mode), bullet-hole / scorch decals, tracers and pooled lights.
 * Lights are created up front with zero intensity so shaders never recompile
 * mid-game when an explosion happens.
 */
const PARTICLE_VERT = /* glsl */ `
  attribute float aSize; attribute vec4 aColor; varying vec4 vColor; uniform float uScale;
  void main() {
    vColor = aColor;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = aSize * uScale / max(-mv.z, 0.1);
    gl_Position = projectionMatrix * mv;
  }`;
const PARTICLE_FRAG = /* glsl */ `
  uniform sampler2D map; varying vec4 vColor;
  void main() {
    vec4 t = texture2D(map, gl_PointCoord);
    gl_FragColor = vec4(vColor.rgb * t.rgb, vColor.a * t.a);
    if (gl_FragColor.a < 0.003) discard;
  }`;

function softTexture(kind) {
  return new THREE.CanvasTexture(makeCanvas(128, (g, s) => {
    if (kind === 'smoke') {
      for (let k = 0; k < 14; k++) {
        const x = s / 2 + (Math.random() - 0.5) * s * 0.35, y = s / 2 + (Math.random() - 0.5) * s * 0.35, r = s * (0.18 + Math.random() * 0.22);
        const gr = g.createRadialGradient(x, y, 0, x, y, r);
        gr.addColorStop(0, 'rgba(255,255,255,0.32)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = gr; g.fillRect(0, 0, s, s);
      }
    } else {
      const gr = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
      gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(255,255,255,0.75)');
      gr.addColorStop(0.6, 'rgba(255,255,255,0.18)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.fillRect(0, 0, s, s);
    }
  }));
}

class Particles {
  constructor(scene, max, blending, map) {
    this.max = max;
    this.pos = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.size = new Float32Array(max);
    this.color = new Float32Array(max * 4);
    this.life = new Float32Array(max);
    this.maxLife = new Float32Array(max);
    this.s0 = new Float32Array(max); this.s1 = new Float32Array(max);
    this.c0 = new Float32Array(max * 4); this.c1 = new Float32Array(max * 4);
    this.drag = new Float32Array(max); this.grav = new Float32Array(max);
    this.next = 0;
    const g = new THREE.BufferGeometry();
    this.aPos = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.aSize = new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage);
    this.aColor = new THREE.BufferAttribute(this.color, 4).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.aPos);
    g.setAttribute('aSize', this.aSize);
    g.setAttribute('aColor', this.aColor);
    this.uniforms = { map: { value: map }, uScale: { value: 500 } };
    this.points = new THREE.Points(g, new THREE.ShaderMaterial({
      uniforms: this.uniforms, vertexShader: PARTICLE_VERT, fragmentShader: PARTICLE_FRAG,
      transparent: true, depthWrite: false, blending,
    }));
    this.points.frustumCulled = false;
    this.points.renderOrder = 10;
    scene.add(this.points);
    this.alive = 0;
  }

  /** p: {x,y,z, vx,vy,vz, life, s0, s1, c0:[r,g,b,a], c1:[r,g,b,a], drag, grav} */
  emit(p) {
    const i = this.next;
    this.next = (this.next + 1) % this.max;
    this.pos[i * 3] = p.x; this.pos[i * 3 + 1] = p.y; this.pos[i * 3 + 2] = p.z;
    this.vel[i * 3] = p.vx || 0; this.vel[i * 3 + 1] = p.vy || 0; this.vel[i * 3 + 2] = p.vz || 0;
    this.life[i] = 0; this.maxLife[i] = p.life;
    this.s0[i] = p.s0; this.s1[i] = p.s1 ?? p.s0;
    this.c0.set(p.c0, i * 4); this.c1.set(p.c1 || p.c0, i * 4);
    this.drag[i] = p.drag || 0; this.grav[i] = p.grav || 0;
  }

  update(dt) {
    let alive = 0;
    for (let i = 0; i < this.max; i++) {
      const ml = this.maxLife[i];
      if (ml <= 0) continue;
      const l = (this.life[i] += dt);
      if (l >= ml) { this.maxLife[i] = 0; this.size[i] = 0; this.color[i * 4 + 3] = 0; continue; }
      alive++;
      const t = l / ml, d = Math.exp(-this.drag[i] * dt);
      const k = i * 3;
      this.vel[k] *= d; this.vel[k + 1] = this.vel[k + 1] * d - this.grav[i] * dt; this.vel[k + 2] *= d;
      this.pos[k] += this.vel[k] * dt; this.pos[k + 1] += this.vel[k + 1] * dt; this.pos[k + 2] += this.vel[k + 2] * dt;
      if (this.pos[k + 1] < 0.02 && this.grav[i] > 0) { this.pos[k + 1] = 0.02; this.vel[k + 1] *= -0.3; this.vel[k] *= 0.6; this.vel[k + 2] *= 0.6; }
      this.size[i] = this.s0[i] + (this.s1[i] - this.s0[i]) * t;
      const c = i * 4;
      for (let q = 0; q < 4; q++) this.color[c + q] = this.c0[c + q] + (this.c1[c + q] - this.c0[c + q]) * t;
      this.color[c + 3] *= Math.min(1, l * 20);   // quick fade-in avoids popping
    }
    this.alive = alive;
    this.aPos.needsUpdate = this.aSize.needsUpdate = this.aColor.needsUpdate = true;
  }
}

class DecalPool {
  constructor(scene, max, map, roughness = 0.9) {
    this.mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshStandardMaterial({
      map, transparent: true, depthWrite: false, roughness, polygonOffset: true, polygonOffsetFactor: -4,
    }), max);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.max = max;
    this.next = 0;
    scene.add(this.mesh);
    this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._z = new THREE.Vector3(0, 0, 1);
    this._n = new THREE.Vector3(); this._p = new THREE.Vector3(); this._s = new THREE.Vector3(); this._r = new THREE.Quaternion();
  }
  place(x, y, z, nx, ny, nz, size) {
    this._n.set(nx, ny, nz);
    this._q.setFromUnitVectors(this._z, this._n).multiply(this._r.setFromAxisAngle(this._z, Math.random() * 6.28));
    this._m.compose(this._p.set(x + nx * 0.015, y + ny * 0.015, z + nz * 0.015), this._q, this._s.set(size, size, size));
    this.mesh.setMatrixAt(this.next, this._m);
    this.next = (this.next + 1) % this.max;
    this.mesh.count = Math.min(this.max, this.mesh.count + 1);
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

export class Effects {
  constructor(scene) {
    const glow = softTexture('glow'), smoke = softTexture('smoke');
    this.add = new Particles(scene, 2500, THREE.AdditiveBlending, glow);
    this.smoke = new Particles(scene, 2000, THREE.NormalBlending, smoke);
    const hole = new THREE.CanvasTexture(makeCanvas(64, (g, s) => {
      const gr = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
      gr.addColorStop(0, 'rgba(5,5,5,1)'); gr.addColorStop(0.25, 'rgba(20,18,16,0.95)');
      gr.addColorStop(0.45, 'rgba(60,55,50,0.5)'); gr.addColorStop(1, 'rgba(60,55,50,0)');
      g.fillStyle = gr; g.fillRect(0, 0, s, s);
    }));
    hole.colorSpace = THREE.SRGBColorSpace;
    const scorch = new THREE.CanvasTexture(makeCanvas(256, (g, s) => {
      for (let k = 0; k < 20; k++) {
        const x = s / 2 + (Math.random() - 0.5) * s * 0.3, y = s / 2 + (Math.random() - 0.5) * s * 0.3, r = s * (0.2 + Math.random() * 0.3);
        const gr = g.createRadialGradient(x, y, 0, x, y, r);
        gr.addColorStop(0, 'rgba(8,7,6,0.35)'); gr.addColorStop(1, 'rgba(8,7,6,0)');
        g.fillStyle = gr; g.fillRect(0, 0, s, s);
      }
    }));
    scorch.colorSpace = THREE.SRGBColorSpace;
    this.holes = new DecalPool(scene, 300, hole);
    this.scorch = new DecalPool(scene, 24, scorch, 1);

    // tracers
    const N = 48;
    this.tr = { pos: new Float32Array(N * 6), col: new Float32Array(N * 6), life: new Float32Array(N), next: 0, N };
    const tg = new THREE.BufferGeometry();
    this.trPos = new THREE.BufferAttribute(this.tr.pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.trCol = new THREE.BufferAttribute(this.tr.col, 3).setUsage(THREE.DynamicDrawUsage);
    tg.setAttribute('position', this.trPos);
    tg.setAttribute('color', this.trCol);
    this.tracers = new THREE.LineSegments(tg, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.tracers.frustumCulled = false;
    scene.add(this.tracers);

    // pooled lights
    this.flash = new THREE.PointLight(0xffc27a, 0, 14, 2);
    this.boom = new THREE.PointLight(0xff8a3a, 0, 70, 1.6);
    this.fireLight = this.boom;   // every extra light costs every pixel, so fires share the explosion light
    scene.add(this.flash, this.boom);
    this.light = 1;   // ambient brightness for smoke shading (set from time of day)
    this.fireAccum = 0;
  }

  setScale(camera, renderer) {
    const h = renderer.domElement.height;
    const s = h / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
    this.add.uniforms.uScale.value = s;
    this.smoke.uniforms.uScale.value = s;
  }

  muzzle(x, y, z, dx, dy, dz, big = false) {
    const k = big ? 1.5 : 1;
    for (let i = 0; i < 4; i++) {
      const f = i * 0.07;
      this.add.emit({ x: x + dx * f, y: y + dy * f, z: z + dz * f, vx: dx * 3, vy: dy * 3, vz: dz * 3, life: 0.05, s0: (0.32 - i * 0.05) * k, s1: 0.05, c0: [6, 4.2, 2, 1], c1: [3, 1, 0.2, 0] });
    }
    this.smoke.emit({ x, y, z, vx: dx * 0.8, vy: 0.4, vz: dz * 0.8, life: 0.9, s0: 0.1, s1: 0.6 * k, c0: [0.7 * this.light, 0.7 * this.light, 0.7 * this.light, 0.25], c1: [0.6, 0.6, 0.6, 0], drag: 2 });
    this.flash.position.set(x, y, z);
    this.flash.intensity = 25 * k;
  }

  tracer(x0, y0, z0, x1, y1, z1) {
    const t = this.tr, i = t.next;
    t.next = (t.next + 1) % t.N;
    // draw only the last ~40% of the path so it reads as a streak, not a laser
    const s = 0.6;
    t.pos.set([x0 + (x1 - x0) * s, y0 + (y1 - y0) * s, z0 + (z1 - z0) * s, x1, y1, z1], i * 6);
    t.life[i] = 0.06;
  }

  impact(x, y, z, nx, ny, nz, kind) {
    const metal = kind === 'car' || kind === 'parked' || kind === 'prop';
    const n = metal ? 10 : 6;
    for (let k = 0; k < n; k++) {
      const s = 4 + Math.random() * 6;
      this.add.emit({
        x, y, z, vx: (nx + (Math.random() - 0.5) * 1.6) * s, vy: (ny + Math.random() * 0.8) * s, vz: (nz + (Math.random() - 0.5) * 1.6) * s,
        life: 0.18 + Math.random() * 0.2, s0: 0.07, s1: 0.02, c0: [5, 3.2, 1.2, 1], c1: [2, 0.6, 0.1, 0], grav: 9.8, drag: 1,
      });
    }
    if (kind === 'ped') return;
    const L = this.light, dust = kind === 'ground' ? [0.42, 0.4, 0.38] : [0.55, 0.53, 0.5];
    for (let k = 0; k < (metal ? 1 : 3); k++) {
      this.smoke.emit({
        x, y, z, vx: nx * (1 + Math.random()), vy: ny * (1 + Math.random()) + 0.3, vz: nz * (1 + Math.random()),
        life: 0.8 + Math.random() * 0.6, s0: 0.15, s1: 0.9, c0: [dust[0] * L, dust[1] * L, dust[2] * L, 0.5], c1: [dust[0] * L, dust[1] * L, dust[2] * L, 0], drag: 3,
      });
    }
    if (kind === 'building' || kind === 'ground' || kind === 'prop') this.holes.place(x, y, z, nx, ny, nz, 0.09 + Math.random() * 0.05);
  }

  explosion(x, y, z, scale = 1) {
    const L = this.light;
    for (let k = 0; k < 46; k++) {
      const a = Math.random() * Math.PI * 2, e = Math.random() * 0.9, s = (4 + Math.random() * 7) * scale;
      this.add.emit({
        x: x + (Math.random() - 0.5) * 1.5, y: y + 0.5 + Math.random(), z: z + (Math.random() - 0.5) * 1.5,
        vx: Math.cos(a) * Math.cos(e) * s, vy: Math.sin(e) * s + 2, vz: Math.sin(a) * Math.cos(e) * s,
        life: 0.5 + Math.random() * 0.6, s0: (1.4 + Math.random() * 1.6) * scale, s1: (3.5 + Math.random() * 2) * scale,
        c0: [8, 5, 2.2, 1], c1: [1.5, 0.25, 0.05, 0], drag: 3.2, grav: -1.5,
      });
    }
    for (let k = 0; k < 40; k++) {
      const a = Math.random() * Math.PI * 2, s = 9 + Math.random() * 16;
      this.add.emit({
        x, y: y + 0.8, z, vx: Math.cos(a) * s, vy: 4 + Math.random() * 12, vz: Math.sin(a) * s,
        life: 0.6 + Math.random() * 0.9, s0: 0.12, s1: 0.05, c0: [6, 3.5, 1.2, 1], c1: [2, 0.5, 0.1, 0], grav: 14, drag: 0.4,
      });
    }
    for (let k = 0; k < 34; k++) {
      const a = Math.random() * Math.PI * 2, s = 1 + Math.random() * 4;
      const v = (0.08 + Math.random() * 0.06) * L;
      this.smoke.emit({
        x: x + (Math.random() - 0.5) * 2, y: y + 1 + Math.random() * 2, z: z + (Math.random() - 0.5) * 2,
        vx: Math.cos(a) * s, vy: 2 + Math.random() * 4, vz: Math.sin(a) * s,
        life: 3 + Math.random() * 3, s0: 2 * scale, s1: (8 + Math.random() * 5) * scale, c0: [v, v, v, 0.75], c1: [v * 1.5, v * 1.5, v * 1.5, 0], drag: 0.9, grav: -0.3,
      });
    }
    this.scorch.place(x, 0.03, z, 0, 1, 0, 6 * scale);
    this.boom.position.set(x, y + 2, z);
    this.boom.intensity = 2500 * scale;
  }

  /** Continuous fire + smoke on a burning wreck. Call every frame with dt. */
  burn(x, y, z, dt, strength = 1) {
    this.fireAccum += dt * 40 * strength;
    const L = this.light;
    while (this.fireAccum > 1) {
      this.fireAccum--;
      this.add.emit({
        x: x + (Math.random() - 0.5) * 1.6, y: y + Math.random() * 0.5, z: z + (Math.random() - 0.5) * 1.6,
        vx: (Math.random() - 0.5) * 0.6, vy: 2 + Math.random() * 2.5, vz: (Math.random() - 0.5) * 0.6,
        life: 0.45 + Math.random() * 0.4, s0: 0.9 + Math.random() * 0.8, s1: 0.2, c0: [6, 2.8, 0.8, 0.9], c1: [1.6, 0.25, 0.05, 0], drag: 1,
      });
      if (Math.random() < 0.35) {
        const v = 0.07 * L;
        this.smoke.emit({
          x: x + (Math.random() - 0.5), y: y + 1.5, z: z + (Math.random() - 0.5),
          vx: (Math.random() - 0.5) * 0.8 + 0.6, vy: 2.5 + Math.random() * 1.5, vz: (Math.random() - 0.5) * 0.8,
          life: 4 + Math.random() * 2, s0: 1.2, s1: 7, c0: [v, v, v, 0.6], c1: [v * 1.6, v * 1.6, v * 1.6, 0], drag: 0.5,
        });
      }
    }
    this.fireLight.position.set(x, y + 1.5, z);
    this.fireLight.intensity = Math.max(this.fireLight.intensity, (60 + Math.random() * 40) * strength);
  }

  /** Engine smoke from a damaged car. */
  engineSmoke(x, y, z, dt, dark) {
    if (Math.random() > dt * (dark ? 16 : 9)) return;
    const v = (dark ? 0.08 : 0.5) * this.light;
    this.smoke.emit({
      x, y, z, vx: (Math.random() - 0.5) * 0.5, vy: 1.2 + Math.random(), vz: (Math.random() - 0.5) * 0.5,
      life: 1.8 + Math.random(), s0: 0.4, s1: dark ? 3 : 2.2, c0: [v, v, v, dark ? 0.55 : 0.35], c1: [v, v, v, 0], drag: 0.8,
    });
  }

  update(dt) {
    this.add.update(dt);
    this.smoke.update(dt);
    const t = this.tr;
    for (let i = 0; i < t.N; i++) {
      t.life[i] = Math.max(0, t.life[i] - dt);
      const k = (t.life[i] / 0.06) * 2.5;
      t.col.set([k * 1.0, k * 0.8, k * 0.45, k * 1.0, k * 0.85, k * 0.55], i * 6);
    }
    this.trPos.needsUpdate = this.trCol.needsUpdate = true;
    this.flash.intensity *= Math.exp(-40 * dt);
    this.boom.intensity *= Math.exp(-3.5 * dt);
  }
}
