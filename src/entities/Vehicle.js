import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mats } from '../world/Materials.js';
import { collideCircle, groundHeight } from '../physics/Collision.js';
import { clamp, damp } from '../core/math.js';

/**
 * Vehicles: procedural car models + an arcade "bicycle model" physics step.
 *
 * Bodies are extruded from side profiles (x = length, y = height) with bevelled
 * edges, a narrower glass greenhouse on top (real cars taper above the belt line),
 * a roof skin, trim, lights and five-spoke wheels. Geometry is built once per
 * body type and shared by every car of that type.
 */

// Side profiles. Points run from the rear bumper over the roof to the nose.
const TYPES = {
  sedan: {
    len: 4.75, width: 1.84, wheelR: 0.34, wf: 1.42, wr: -1.36, track: 0.8,
    lower: [[-2.37, 0.34], [-2.40, 0.62], [-2.32, 0.92], [-1.75, 0.99], [-1.15, 1.02], [1.05, 1.02], [1.95, 0.92], [2.33, 0.74], [2.37, 0.36]],
    cabin: [[-1.25, 0.99], [-0.55, 1.40], [0.40, 1.42], [1.15, 0.99]], cabinW: 1.52,
  },
  hatch: {
    len: 4.2, width: 1.78, wheelR: 0.32, wf: 1.3, wr: -1.25, track: 0.78,
    lower: [[-2.08, 0.36], [-2.12, 0.66], [-2.06, 1.0], [-1.85, 1.02], [0.95, 1.0], [1.75, 0.9], [2.08, 0.72], [2.1, 0.38]],
    cabin: [[-2.0, 1.0], [-1.85, 1.45], [0.30, 1.47], [1.05, 0.99]], cabinW: 1.5,
  },
  suv: {
    len: 4.85, width: 1.96, wheelR: 0.4, wf: 1.48, wr: -1.42, track: 0.86,
    lower: [[-2.42, 0.45], [-2.45, 0.8], [-2.38, 1.12], [-2.2, 1.16], [1.1, 1.16], [2.0, 1.06], [2.42, 0.88], [2.44, 0.48]],
    cabin: [[-2.3, 1.14], [-2.2, 1.78], [0.45, 1.8], [1.18, 1.15]], cabinW: 1.66,
  },
  van: {
    len: 5.3, width: 2.02, wheelR: 0.38, wf: 1.75, wr: -1.7, track: 0.88, health: 140,
    lower: [[-2.62, 0.42], [-2.65, 0.8], [-2.63, 1.22], [-2.45, 1.25], [1.55, 1.25], [2.3, 1.12], [2.6, 0.9], [2.62, 0.45]],
    cabin: [[-2.58, 1.22], [-2.52, 2.3], [1.3, 2.3], [2.08, 1.23]], cabinW: 1.94,
  },
  bus: {
    len: 11.2, width: 2.5, wheelR: 0.5, wf: 3.7, wr: -3.5, track: 1.08, health: 260, maxSpeed: 22,
    lower: [[-5.6, 0.42], [-5.62, 0.9], [-5.6, 1.32], [-5.4, 1.34], [5.1, 1.34], [5.52, 1.26], [5.6, 0.9], [5.58, 0.46]],
    cabin: [[-5.55, 1.32], [-5.5, 3.0], [5.35, 3.0], [5.56, 1.33]], cabinW: 2.44,
  },
};
export { TYPES };
const WEIGHTS = [['sedan', 0.38], ['hatch', 0.25], ['suv', 0.2], ['van', 0.11], ['bus', 0.06]];
export function pickType() {
  let r = Math.random();
  for (const [n, w] of WEIGHTS) { if ((r -= w) < 0) return n; }
  return 'sedan';
}

function extrudeProfile(points, width, bevel, arches, wheelR) {
  const s = new THREE.Shape();
  const [x0, y0] = points[points.length - 1];
  s.moveTo(x0, y0);
  if (arches) {
    // underside from nose to tail, cutting wheel arches
    const archR = wheelR + 0.07, bottom = points[points.length - 1][1];
    for (const wx of arches) {
      s.lineTo(wx + archR, bottom);
      s.absarc(wx, wheelR, archR, 0, Math.PI, false);
      s.lineTo(wx - archR, bottom);
    }
    s.lineTo(points[0][0], points[0][1]);
  } else s.lineTo(points[0][0], points[0][1]);
  // smooth Catmull-Rom contour through the profile points
  s.splineThru(points.slice(1).map(([x, y]) => new THREE.Vector2(x, y)));
  const depth = width - 2 * bevel;
  const g = new THREE.ExtrudeGeometry(s, {
    depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel * 0.7, bevelSegments: 5, curveSegments: 10,
  });
  g.translate(0, 0, -depth / 2);
  g.rotateY(-Math.PI / 2);   // shape x (length) -> world z, extrusion -> width (x)
  return g;
}

function colored(geo, hex) {
  const c = new THREE.Color(hex);
  const n = geo.attributes.position.count, arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}

function wheelGeometry(r) {
  const tire = colored(new THREE.CylinderGeometry(r, r, 0.25, 20, 1).rotateZ(Math.PI / 2), 0x141414);
  const sidewall = colored(new THREE.TorusGeometry(r * 0.82, r * 0.16, 5, 20).rotateY(Math.PI / 2), 0x1b1b1b);
  const rim = colored(new THREE.CylinderGeometry(r * 0.66, r * 0.66, 0.255, 16, 1).rotateZ(Math.PI / 2), 0x9a9da0);
  const hub = colored(new THREE.CylinderGeometry(r * 0.16, r * 0.16, 0.27, 12, 1).rotateZ(Math.PI / 2), 0xc8cacc);
  const parts = [tire, rim, hub];
  for (const side of [-1, 1]) {
    const sw = sidewall.clone().translate(side * 0.11, 0, 0);
    parts.push(sw);
    for (let k = 0; k < 5; k++) {
      const spoke = colored(new THREE.BoxGeometry(0.03, r * 1.15, r * 0.16), 0xd0d2d4);
      spoke.rotateX((k / 5) * Math.PI * 2).translate(side * 0.128, 0, 0);
      parts.push(spoke);
    }
  }
  for (const p of parts) if (p.index === null) p.setIndex([...Array(p.attributes.position.count).keys()]);
  return mergeGeometries(parts.map((p) => { const q = p.toNonIndexed(); q.deleteAttribute('uv'); return q; }));
}

const GEO = {};
export function geometryFor(name) {
  if (GEO[name]) return GEO[name];
  const t = TYPES[name];
  const body = extrudeProfile(t.lower, t.width, 0.15, [t.wf, t.wr], t.wheelR);
  const cabin = extrudeProfile(t.cabin, t.cabinW, 0.1);
  // roof skin: a thin paint-coloured cap following the cabin top
  const ra = t.cabin[1], rb = t.cabin[2];
  const roof = new THREE.BoxGeometry(t.cabinW - 0.16, 0.04, rb[0] - ra[0] - 0.1)
    .translate(0, Math.max(ra[1], rb[1]) + 0.05, (ra[0] + rb[0]) / 2);

  // lights, grille and plates sit on the nose / tail faces of the profile
  const pts = t.lower, n = pts.length;
  const [noseX, noseY] = pts[n - 2], botY = pts[n - 1][1];
  const tailX = (pts[1][0] + pts[2][0]) / 2, tailY = (pts[1][1] + pts[2][1]) / 2;
  const beltY = pts[4][1];
  const lx = t.width / 2 - 0.34;
  const lamp = (w, h, d, x, y, z) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
  const head = mergeGeometries([
    lamp(0.44, 0.12, 0.1, lx, noseY - 0.07, noseX + 0.07),
    lamp(0.44, 0.12, 0.1, -lx, noseY - 0.07, noseX + 0.07),
  ]);
  const tail = mergeGeometries([
    lamp(0.44, 0.13, 0.1, lx, tailY + 0.04, tailX - 0.09),
    lamp(0.44, 0.13, 0.1, -lx, tailY + 0.04, tailX - 0.09),
    lamp(t.width - 1.2, 0.035, 0.08, 0, tailY + 0.06, tailX - 0.09),
  ]);
  const trimParts = [
    colored(lamp(t.width - 0.95, 0.16, 0.08, 0, (noseY + botY) / 2 - 0.02, noseX + 0.08), 0x0b0b0c),  // grille
    colored(lamp(0.52, 0.11, 0.03, 0, botY + 0.1, pts[n - 1][0] + 0.13), 0xe8e8e2),                   // front plate
    colored(lamp(0.52, 0.11, 0.03, 0, pts[1][1] - 0.08, pts[1][0] - 0.12), 0xe8e8e2),                 // rear plate
    colored(lamp(t.width + 0.02, 0.14, t.wf - t.wr - 2 * (t.wheelR + 0.12), 0, t.wheelR + 0.1, (t.wf + t.wr) / 2), 0x111112), // sills
    colored(lamp(0.08, 0.1, 0.22, t.width / 2 + 0.03, beltY + 0.06, t.cabin[3][0] - 0.25), 0x0e0e0f), // mirrors
    colored(lamp(0.08, 0.1, 0.22, -t.width / 2 - 0.03, beltY + 0.06, t.cabin[3][0] - 0.25), 0x0e0e0f),
    colored(lamp(t.cabinW + 0.01, Math.max(ra[1], rb[1]) - beltY - 0.04, 0.09, 0, (beltY + Math.max(ra[1], rb[1])) / 2, (ra[0] + rb[0]) / 2 - 0.15), 0x0c0c0d), // B-pillar
  ];
  const trim = mergeGeometries(trimParts.map((p) => { p.deleteAttribute('uv'); return p; }));
  GEO[name] = {
    body: mergeGeometries([body, roof.toNonIndexed()].map((g) => { const q = g.index ? g.toNonIndexed() : g; q.deleteAttribute('uv'); return q; })),
    cabin, head, tail, trim,
    wheel: wheelGeometry(t.wheelR),
    taxiSign: new THREE.BoxGeometry(0.75, 0.22, 0.28).translate(0, Math.max(ra[1], rb[1]) + 0.17, (ra[0] + rb[0]) / 2),
  };
  return GEO[name];
}

export const WHEELBASE = 2.75;
const _n = { x: 0, z: 0 };

export class Vehicle {
  constructor(scene, x, z, heading, { type, paint, taxi = false, spotId = null, police = false } = {}) {
    this.scene = scene;
    this.typeName = type || pickType();
    if (taxi && this.typeName !== 'sedan' && this.typeName !== 'hatch') taxi = false;
    const t = (this.spec = TYPES[this.typeName]);
    const g = geometryFor(this.typeName);
    this.paint = paint ?? Math.floor(Math.random() * mats.paints.length);
    const paintMat = police ? mats.policePaint : taxi ? mats.taxiPaint : mats.paints[this.paint];
    this.spotId = spotId;
    this.police = police;

    this.mesh = new THREE.Group();
    this.body = new THREE.Group();
    this.mesh.add(this.body);
    const add = (geo, mat, parent, shadow = true) => {
      const m = new THREE.Mesh(geo, mat);
      m.castShadow = shadow; m.receiveShadow = true;
      parent.add(m);
      return m;
    };
    this.bodyMesh = add(g.body, paintMat, this.body);
    this.cabinMesh = add(g.cabin, mats.carGlass, this.body);
    this.head = null;
    this.head = add(g.head, mats.headlight, this.body, false);
    this.detailParts = [add(g.trim, mats.trim, this.body), this.head];
    this.tail = add(g.tail, mats.taillight, this.body, false);
    this.detailParts.push(this.tail);
    if (taxi) this.detailParts.push(add(g.taxiSign, mats.taxiSign, this.body, false));
    if (police) {
      // light bar: dark housing with a red and a blue lens that alternate
      const roofY = Math.max(t.cabin[1][1], t.cabin[2][1]) + 0.1, rz = (t.cabin[1][0] + t.cabin[2][0]) / 2 + 0.2;
      add(new THREE.BoxGeometry(1.2, 0.1, 0.3).translate(0, roofY + 0.02, rz), mats.trim, this.body, false);
      this.sirenR = add(new THREE.BoxGeometry(0.5, 0.11, 0.26).translate(0.3, roofY + 0.09, rz), mats.sirenOff, this.body, false);
      this.sirenB = add(new THREE.BoxGeometry(0.5, 0.11, 0.26).translate(-0.3, roofY + 0.09, rz), mats.sirenOff, this.body, false);
      this.sirenOn = false;
    }
    this.wheels = [];
    this.frontPivots = [];
    for (const [x, zz, front] of [[t.track, t.wf, true], [-t.track, t.wf, true], [t.track, t.wr, false], [-t.track, t.wr, false]]) {
      const pivot = new THREE.Group();
      pivot.position.set(x, t.wheelR, zz);
      this.mesh.add(pivot);
      const w = add(g.wheel, mats.wheel, pivot);
      if (x < 0) w.rotation.y = Math.PI;   // spokes face outward on both sides
      this.wheels.push(w);
      if (front) this.frontPivots.push(pivot);
    }
    scene.add(this.mesh);

    this.pos = new THREE.Vector3(x, 0, z);
    this.vel = new THREE.Vector3();
    this.heading = heading;
    this.vf = 0;
    this.slip = 0;
    this.steerAngle = 0;
    this.yawRate = 0;
    this.mode = 'ai';   // 'ai' (kinematic, driven by Traffic) or 'physics'
    this.ai = null;
    this.isPlayer = false;
    this.controls = { throttle: 0, brake: 0, steer: 0, handbrake: false };
    this.y = 0; this.roll = 0; this.pitch = 0; this.prevVf = 0;
    this.spin = 0; this.impact = 0;
    this.radius = t.width / 2 + 0.08;
    this.halfLen = t.len / 2 - this.radius;
    // collision circles spaced along the body (long vehicles get more of them)
    const n = Math.max(2, Math.ceil((this.halfLen * 2) / (this.radius * 1.4)));
    this.offsets = Array.from({ length: n + 1 }, (_, k) => -this.halfLen + (2 * this.halfLen * k) / n);
    this.height = Math.max(t.cabin[1][1], t.cabin[2][1]) + 0.12;
    this.maxHealth = this.health = t.health || 100;
    this.burnt = false;
    this.onFire = 0;
    this.disabled = false;
    this.lod = 0;
  }

  /** After an explosion: charred shell, no lights, can't be driven. */
  setBurnt() {
    this.burnt = true;
    this.disabled = true;
    this.health = 0;
    this.bodyMesh.material = mats.burnt;
    this.cabinMesh.material = mats.burntGlass;
    this.head.material = mats.burntGlass;
    this.tail.material = mats.burntGlass;
    Object.assign(this.controls, { throttle: 0, brake: 0, steer: 0, handbrake: true });
  }

  /** Arcade bicycle model: engine/brake/drag along the heading, lateral grip decays slip. */
  physics(dt) {
    const c = this.controls;
    if (this.disabled) Object.assign(c, { throttle: 0, brake: 0, steer: 0, handbrake: true });
    const sh = Math.sin(this.heading), ch = Math.cos(this.heading);
    let vf = this.vel.x * sh + this.vel.z * ch;
    const vr = -this.vel.x * ch + this.vel.z * sh;
    const speed = Math.abs(vf);
    const MAX_F = this.spec.maxSpeed || 58, MAX_R = 11;

    if (c.throttle > 0) {
      if (vf < -0.5) vf += 18 * dt;
      else vf += c.throttle * 6.8 * (1 - Math.min(1, Math.max(0, vf) / MAX_F) ** 2) * dt;
    }
    if (c.brake > 0) {
      if (vf > 0.5) vf -= 24 * c.brake * dt;
      else vf = Math.max(vf - 6 * c.brake * dt, -MAX_R);
    }
    const coast = c.throttle === 0 && c.brake === 0 ? 1.2 : 0.25;
    vf -= Math.sign(vf) * Math.min(Math.abs(vf), (coast + 0.0009 * vf * vf) * dt);
    if (c.handbrake) vf -= Math.sign(vf) * Math.min(Math.abs(vf), 7 * dt);

    const steerMax = 0.56 / (1 + speed * 0.055);
    this.steerAngle = damp(this.steerAngle, c.steer * steerMax, 9, dt);
    let yawRate = -(vf / WHEELBASE) * Math.tan(this.steerAngle);
    if (c.handbrake && speed > 4) yawRate *= 1.55;
    this.yawRate = yawRate;
    this.heading += yawRate * dt;

    // world velocity stays put while the body rotates; grip bleeds off the slip
    const vx = sh * vf - ch * vr, vz = ch * vf + sh * vr;
    const nsh = Math.sin(this.heading), nch = Math.cos(this.heading);
    const nvf = vx * nsh + vz * nch;
    let nvr = -vx * nch + vz * nsh;
    const grip = c.handbrake ? 1.6 : speed > 30 ? 10 : 14;
    nvr *= Math.exp(-grip * dt);
    this.vel.set(nsh * nvf - nch * nvr, 0, nch * nvf + nsh * nvr);
    this.vf = nvf;
    this.slip = nvr;

    this.pos.x += this.vel.x * dt;
    this.pos.z += this.vel.z * dt;
    this.collideWorld();
  }

  /** Two circles (front/rear) against the static world, with a damped bounce. */
  collideWorld() {
    const sh = Math.sin(this.heading), ch = Math.cos(this.heading);
    let hit = false, nx = 0, nz = 0;
    for (const o of this.offsets) {
      const p = { x: this.pos.x + sh * o, z: this.pos.z + ch * o };
      const ox = p.x, oz = p.z;
      if (collideCircle(p, this.radius, _n)) {
        this.pos.x += p.x - ox;
        this.pos.z += p.z - oz;
        nx += _n.x; nz += _n.z;
        hit = true;
      }
    }
    if (!hit) return;
    const l = Math.hypot(nx, nz) || 1;
    nx /= l; nz /= l;
    const vn = this.vel.x * nx + this.vel.z * nz;
    if (vn < 0) {
      this.vel.x -= nx * vn * 1.25;
      this.vel.z -= nz * vn * 1.25;
      this.vel.multiplyScalar(1 - 0.35 * Math.min(1, -vn / 25));
      this.impact = Math.max(this.impact, -vn);
      if (-vn > 9) this.health -= (-vn - 9) * 2.2;   // hard crashes wear the car down
    }
  }

  sync(dt, camPos) {
    this.y = damp(this.y, groundHeight(this.pos.x, this.pos.z), 14, dt);
    // airborne after an explosion: simple ballistic hop with a tumble
    if (this.vy || this.air > 0) {
      this.vy -= 20 * dt;
      this.air = Math.max(0, (this.air || 0) + this.vy * dt);
      if (this.air === 0) { if (this.vy < -4) this.vy *= -0.25; else this.vy = 0; }
      this.tumble = (this.tumble || 0) + dt * (this.air > 0 ? 1.6 : -3);
      this.tumble = Math.max(0, Math.min(this.tumble, 0.35));
    }
    const accel = (this.vf - this.prevVf) / Math.max(dt, 1e-4);
    this.prevVf = this.vf;
    this.pitch = damp(this.pitch, clamp(-accel * 0.0045, -0.05, 0.05), 6, dt);
    this.roll = damp(this.roll, clamp(this.yawRate * this.vf * 0.0035, -0.07, 0.07), 6, dt);
    this.mesh.position.set(this.pos.x, this.y + (this.air || 0), this.pos.z);
    this.mesh.rotation.set(0, this.heading, 0);
    this.body.rotation.set(this.pitch + (this.tumble || 0) * 0.6, 0, this.roll + (this.tumble || 0));

    this.spin += (this.vf * dt) / this.spec.wheelR;
    for (const w of this.wheels) w.rotation.x = this.spin;
    for (const p of this.frontPivots) p.rotation.y = -this.steerAngle;

    if (!this.burnt) {
      const braking = (this.isPlayer || this.police) && ((this.controls.brake > 0 && this.vf > 0.5) || this.controls.handbrake);
      this.tail.material = braking ? mats.brakelight : mats.taillight;
    }
    if (this.police) {
      const ph = this.sirenOn && !this.burnt ? Math.floor(performance.now() / 160) % 2 : -1;
      this.sirenR.material = ph === 0 ? mats.sirenRed : mats.sirenOff;
      this.sirenB.material = ph === 1 ? mats.sirenBlue : mats.sirenOff;
    }

    // vehicle LOD: distant cars drop trim, lights and wheels
    if (camPos) {
      const dx = this.pos.x - camPos.x, dz = this.pos.z - camPos.z;
      const lod = dx * dx + dz * dz > 110 * 110 ? 1 : 0;
      if (lod !== this.lod) {
        this.lod = lod;
        for (const p of this.detailParts) p.visible = lod === 0;
        for (const w of this.wheels) w.visible = lod === 0;
      }
    }
  }

  dispose() { this.scene.remove(this.mesh); }
}
