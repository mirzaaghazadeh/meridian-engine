import { Vehicle, WHEELBASE } from '../entities/Vehicle.js';
import { CELL, ROAD_HALF, LANE } from '../world/CityGen.js';
import { signalState } from '../world/Signals.js';
import { angleDiff, clamp } from '../core/math.js';

/**
 * Ambient traffic.
 *
 * AI cars follow the road graph kinematically (robust, cheap, smooth): straight
 * lane segments between intersections, and quadratic-Bezier turns through them.
 * They obey signals, slow for turns, keep their distance from anything in a
 * forward cone (cars, peds, the player) and give up waiting on crossing traffic
 * after a while. When something hits them hard they hand over to the physics
 * step and become ordinary rigid bodies (wrecks / abandoned cars).
 */
const STRAIGHT = CELL - 2 * ROAD_HALF;
const TURN_SPEED = 6.5;
const tmp = { x: 0, z: 0, h: 0 };

const stopSpeed = (d) => (d <= 0 ? 0 : Math.sqrt(2 * 4.5 * d));

function setStraight(ai, ax, az, dx, dz) {
  ai.ax = ax; ai.az = az; ai.dx = dx; ai.dz = dz;
  ai.bx = ax + dx * CELL; ai.bz = az + dz * CELL;
  ai.piece = 'straight'; ai.s = 0; ai.len = STRAIGHT;
  const r = Math.random();
  ai.next = r < 0.55 ? [dx, dz] : r < 0.78 ? [-dz, dx] : [dz, -dx];   // straight / right / left
}

function setTurn(ai) {
  const H = ROAD_HALF, L = LANE;
  const { dx, dz, bx, bz } = ai;
  const [ndx, ndz] = ai.next;
  const rx = -dz, rz = dx, nrx = -ndz, nrz = ndx;
  ai.p0x = bx - dx * H + rx * L; ai.p0z = bz - dz * H + rz * L;
  ai.p1x = bx + ndx * H + nrx * L; ai.p1z = bz + ndz * H + nrz * L;
  if (ndx === dx && ndz === dz) { ai.cx = (ai.p0x + ai.p1x) / 2; ai.cz = (ai.p0z + ai.p1z) / 2; }
  else if (ndx === rx && ndz === rz) { ai.cx = bx - dx * L + rx * L; ai.cz = bz - dz * L + rz * L; }
  else { ai.cx = bx + dx * L + rx * L; ai.cz = bz + dz * L + rz * L; }
  let len = 0, px = ai.p0x, pz = ai.p0z;
  for (let k = 1; k <= 12; k++) {
    const t = k / 12, u = 1 - t;
    const x = u * u * ai.p0x + 2 * u * t * ai.cx + t * t * ai.p1x;
    const z = u * u * ai.p0z + 2 * u * t * ai.cz + t * t * ai.p1z;
    len += Math.hypot(x - px, z - pz); px = x; pz = z;
  }
  ai.piece = 'turn'; ai.s = 0; ai.len = len;
}

function evalPath(ai, out) {
  if (ai.piece === 'straight') {
    out.x = ai.ax + ai.dx * (ROAD_HALF + ai.s) - ai.dz * LANE;
    out.z = ai.az + ai.dz * (ROAD_HALF + ai.s) + ai.dx * LANE;
    out.h = Math.atan2(ai.dx, ai.dz);
  } else {
    const t = Math.min(1, ai.s / ai.len), u = 1 - t;
    out.x = u * u * ai.p0x + 2 * u * t * ai.cx + t * t * ai.p1x;
    out.z = u * u * ai.p0z + 2 * u * t * ai.cz + t * t * ai.p1z;
    const tx = 2 * u * (ai.cx - ai.p0x) + 2 * t * (ai.p1x - ai.cx);
    const tz = 2 * u * (ai.cz - ai.p0z) + 2 * t * (ai.p1z - ai.cz);
    out.h = Math.atan2(tx, tz);
  }
}

export class Traffic {
  constructor(scene) {
    this.scene = scene;
    this.cars = [];
    this.maxAI = 30;
  }

  get aiCount() { let n = 0; for (const c of this.cars) if (c.mode === 'ai') n++; return n; }

  fill(pos) { for (let k = 0; k < 400 && this.aiCount < this.maxAI; k++) this.trySpawn(pos, 20, 300); }

  manage(pos) {
    for (let k = this.cars.length - 1; k >= 0; k--) {
      const c = this.cars[k];
      if (c.isPlayer || c.keep) continue;
      const dx = c.pos.x - pos.x, dz = c.pos.z - pos.z;
      if (dx * dx + dz * dz > 400 * 400) { c.dispose(); this.cars.splice(k, 1); }
    }
    if (this.aiCount < this.maxAI) this.trySpawn(pos, 150, 330);
  }

  trySpawn(pos, rMin, rMax) {
    const ang = Math.random() * Math.PI * 2, dist = rMin + Math.random() * (rMax - rMin);
    const ax = Math.round((pos.x + Math.cos(ang) * dist) / CELL) * CELL;
    const az = Math.round((pos.z + Math.sin(ang) * dist) / CELL) * CELL;
    const [dx, dz] = [[1, 0], [-1, 0], [0, 1], [0, -1]][Math.floor(Math.random() * 4)];
    const ai = { speed: 0, cruise: 10.5 + Math.random() * 3.5, stuck: 0, ignore: 0 };
    setStraight(ai, ax, az, dx, dz);
    ai.s = 4 + Math.random() * (STRAIGHT - 30);
    evalPath(ai, tmp);
    const px = tmp.x - pos.x, pz = tmp.z - pos.z;
    if (px * px + pz * pz < rMin * rMin) return false;
    for (const c of this.cars) {
      const ex = c.pos.x - tmp.x, ez = c.pos.z - tmp.z;
      if (ex * ex + ez * ez < 16 * 16) return false;
    }
    const v = new Vehicle(this.scene, tmp.x, tmp.z, tmp.h, { taxi: Math.random() < 0.12 });
    ai.speed = ai.cruise * 0.7;
    v.ai = ai;
    v.mode = 'ai';
    this.cars.push(v);
    return true;
  }

  spawnParked(x, z, heading, opts) {
    const v = new Vehicle(this.scene, x, z, heading, opts);
    v.mode = 'physics';
    v.controls.handbrake = true;
    v.keep = true;
    this.cars.push(v);
    return v;
  }

  nearest(pos, maxD) {
    let best = null, bd = maxD * maxD;
    for (const c of this.cars) {
      if (c.isPlayer) continue;
      const dx = c.pos.x - pos.x, dz = c.pos.z - pos.z, d = dx * dx + dz * dz;
      if (d < bd) { bd = d; best = c; }
    }
    return best;
  }

  convert(v) {
    if (v.mode !== 'ai') return;
    v.mode = 'physics';
    v.ai = null;
    v.controls.throttle = v.controls.brake = v.controls.steer = 0;
  }

  stepAI(dt, obs, nObs, time) {
    for (const c of this.cars) if (c.mode === 'ai') this.drive(c, dt, obs, nObs, time);
  }

  drive(car, dt, obs, nObs, time) {
    const ai = car.ai;
    let target = ai.cruise;
    const turning = ai.next[0] !== ai.dx || ai.next[1] !== ai.dz;
    if (ai.piece === 'straight') {
      const remain = ai.len - ai.s;
      if (turning) target = Math.min(target, Math.sqrt(TURN_SPEED * TURN_SPEED + 2 * 3.5 * remain));
      const st = signalState(Math.round(ai.bx / CELL), Math.round(ai.bz / CELL), time);
      const light = ai.dx !== 0 ? st.ew : st.ns;
      if (light !== 'g') {
        const stopD = remain - 0.8;
        if (stopD > -0.4 && (light === 'r' || stopD > 7)) target = Math.min(target, stopSpeed(stopD));
      }
    } else if (turning) target = Math.min(target, TURN_SPEED);

    // perception: anything in a forward cone
    const sh = Math.sin(car.heading), ch = Math.cos(car.heading);
    let crossBlocked = false;
    for (let k = 0; k < nObs; k++) {
      const o = obs[k];
      if (o.ref === car) continue;
      if (o.car && ai.ignore > 0 && !o.ref.isPlayer) continue;
      const ox = o.x - car.pos.x, oz = o.z - car.pos.z;
      const fd = ox * sh + oz * ch;
      if (fd <= 0.5 || fd > 22) continue;
      if (Math.abs(-ox * ch + oz * sh) > o.r + car.radius + 0.3) continue;
      const v = stopSpeed(fd - (o.len + car.spec.len / 2 + (o.car ? 1.6 : 1.4)));
      if (v < target) {
        target = v;
        if (o.car && !o.ref.isPlayer && (o.ref.mode === 'physics' || Math.abs(angleDiff(car.heading, o.ref.heading)) > 0.5)) crossBlocked = true;
      }
    }
    if (ai.ignore > 0) ai.ignore -= dt;
    if (crossBlocked && ai.speed < 0.3) {
      ai.stuck += dt;
      if (ai.stuck > 4) { ai.ignore = 3; ai.stuck = 0; }
    } else ai.stuck = 0;

    ai.speed = target > ai.speed ? Math.min(target, ai.speed + 3.0 * dt) : Math.max(target, ai.speed - 9 * dt);
    ai.s += ai.speed * dt;
    while (ai.s >= ai.len) {
      const over = ai.s - ai.len;
      if (ai.piece === 'straight') setTurn(ai);
      else { const [nx, nz] = ai.next; setStraight(ai, ai.bx, ai.bz, nx, nz); }
      ai.s = over;
    }
    const prevH = car.heading;
    evalPath(ai, tmp);
    car.pos.x = tmp.x; car.pos.z = tmp.z; car.heading = tmp.h;
    car.vel.set(Math.sin(tmp.h) * ai.speed, 0, Math.cos(tmp.h) * ai.speed);
    car.vf = ai.speed;
    car.yawRate = dt > 0 ? angleDiff(prevH, tmp.h) / dt : 0;
    if (ai.speed > 0.5) car.steerAngle = clamp(Math.atan((-car.yawRate * WHEELBASE) / ai.speed), -0.6, 0.6);
  }

  /** Car-vs-car contacts. AI cars are immovable until a real impact knocks them into physics. */
  resolveCollisions(audio) {
    const cars = this.cars, n = cars.length;
    for (let a = 0; a < n; a++) {
      const A = cars[a];
      for (let b = a + 1; b < n; b++) {
        const B = cars[b];
        if (A.mode === 'ai' && B.mode === 'ai') continue;
        const dx = A.pos.x - B.pos.x, dz = A.pos.z - B.pos.z;
        const reach = A.spec.len / 2 + B.spec.len / 2 + 1;
        if (dx * dx + dz * dz > reach * reach) continue;
        this.collidePair(A, B, audio);
      }
    }
  }

  collidePair(A, B, audio) {
    const sa = Math.sin(A.heading), ca = Math.cos(A.heading), sb = Math.sin(B.heading), cb = Math.cos(B.heading);
    for (const oa of A.offsets) for (const ob of B.offsets) {
      const ia = Math.sign(oa), ib = Math.sign(ob);
      const ax = A.pos.x + sa * oa, az = A.pos.z + ca * oa;
      const bx = B.pos.x + sb * ob, bz = B.pos.z + cb * ob;
      let nx = ax - bx, nz = az - bz;
      const d = Math.hypot(nx, nz), min = A.radius + B.radius;
      if (d >= min || d < 1e-5) continue;
      nx /= d; nz /= d;
      const vrel = (A.vel.x - B.vel.x) * nx + (A.vel.z - B.vel.z) * nz;
      if (vrel < -2.5) { this.convert(A); this.convert(B); }
      const aDyn = A.mode === 'physics', bDyn = B.mode === 'physics';
      const wa = aDyn && bDyn ? 0.5 : aDyn ? 1 : 0, wb = aDyn && bDyn ? 0.5 : bDyn ? 1 : 0;
      const ov = min - d;
      A.pos.x += nx * ov * wa; A.pos.z += nz * ov * wa;
      B.pos.x -= nx * ov * wb; B.pos.z -= nz * ov * wb;
      if (vrel < 0) {
        const e = 0.25;
        const j = aDyn && bDyn ? (-(1 + e) * vrel) / 2 : -(1 + e) * vrel;
        if (aDyn) { A.vel.x += j * nx; A.vel.z += j * nz; A.heading += ia * 0.015 * Math.sign(vrel) * (bDyn ? 1 : 0.5); }
        if (bDyn) { B.vel.x -= j * nx; B.vel.z -= j * nz; B.heading -= ib * 0.015 * Math.sign(vrel); }
        if (-vrel > 3) {
          A.impact = Math.max(A.impact, -vrel);
          B.impact = Math.max(B.impact, -vrel);
          audio?.impact(-vrel);
          if (-vrel > 8) { const dmg = (-vrel - 8) * 2.5; A.health -= dmg; B.health -= dmg; }
        }
      }
    }
  }
}
