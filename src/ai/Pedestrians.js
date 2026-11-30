import * as THREE from 'three';
import { CELL, WALK_OFF } from '../world/CityGen.js';
import { signalState } from '../world/Signals.js';
import { collideCircle, groundHeight } from '../physics/Collision.js';
import { clamp, damp, dampAngle } from '../core/math.js';

/**
 * Ambient pedestrian population.
 *
 * Peds walk the sidewalk loop around their block, and at corners may decide to
 * cross. They wait at the kerb until the signal for the road they are crossing
 * is red, then walk the zebra crossing. Population is managed around the player
 * like traffic (spawn out of sight-ish, despawn when far). Animation is LOD'd:
 * distant peds evaluate their skeletons less often.
 */
const TINTS = ['#3a4a6b', '#6b2a2a', '#2f5a3c', '#7a6a4a', '#4a4a4a', '#8a8f96', '#2a2f3a', '#6a4a7a', '#9a6a3a', '#3a6a7a', '#b0a89a', '#1f2a44']
  .map((c) => new THREE.Color(c));
const _a = { x: 0, z: 0 };

function cornerPos(i, j, k, out) {
  out.x = i * CELL + (k === 1 || k === 2 ? CELL - WALK_OFF : WALK_OFF);
  out.z = j * CELL + (k === 2 || k === 3 ? CELL - WALK_OFF : WALK_OFF);
  return out;
}

export class Pedestrians {
  constructor(scene, characters) {
    this.scene = scene;
    this.characters = characters;
    this.list = [];
    this.max = 42;
    this.frame = 0;
  }

  makePed(x, z, opts = {}) {
    const soldier = opts.kind ? opts.kind === 'soldier' : Math.random() < 0.2;
    const char = this.characters.create(soldier ? 'soldier' : 'michelle', {
      tint: soldier ? null : opts.tint || TINTS[Math.floor(Math.random() * TINTS.length)],
      scale: 0.94 + Math.random() * 0.1,
    });
    this.scene.add(char.root);
    const ped = {
      char, pos: new THREE.Vector3(x, 0.15, z), vel: new THREE.Vector3(), yaw: 0,
      speed: 1.15 + Math.random() * 0.45, anim: 0, state: 'walk', timer: 0, fall: 0, spin: 0,
      i: 0, j: 0, k: 0, dir: Math.random() < 0.5 ? 1 : -1, target: new THREE.Vector3(),
      cross: null, joining: false, flee: 0, health: 100, soldier,
    };
    this.list.push(ped);
    return ped;
  }

  remove(idx) {
    const p = this.list[idx];
    this.scene.remove(p.char.root);
    p.char.mixer?.uncacheRoot(p.char.model);
    this.list.splice(idx, 1);
  }

  spawn(center, rMin, rMax) {
    const ang = Math.random() * Math.PI * 2, dist = rMin + Math.random() * (rMax - rMin);
    const x = center.x + Math.cos(ang) * dist, z = center.z + Math.sin(ang) * dist;
    const i = Math.floor(x / CELL), j = Math.floor(z / CELL);
    const ped = this.makePed(0, 0);
    ped.i = i; ped.j = j;
    const k = Math.floor(Math.random() * 4), next = (k + ped.dir + 4) % 4;
    const a = cornerPos(i, j, k, { x: 0, z: 0 }), b = cornerPos(i, j, next, { x: 0, z: 0 });
    const t = Math.random();
    ped.pos.set(a.x + (b.x - a.x) * t, 0.15, a.z + (b.z - a.z) * t);
    ped.k = next;
    ped.target.set(b.x, 0, b.z);
    ped.yaw = Math.atan2(b.x - a.x, b.z - a.z);
  }

  /** A driver pulled out of a car: walks to the nearest sidewalk and runs. */
  spawnDriver(x, z) {
    const ped = this.makePed(x, z);
    ped.pos.y = 0;
    this.joinPerimeter(ped);
    ped.flee = 6;
  }

  joinPerimeter(ped) {
    const i = Math.floor(ped.pos.x / CELL), j = Math.floor(ped.pos.z / CELL);
    const lo = WALK_OFF, hi = CELL - WALK_OFF;
    let px = clamp(ped.pos.x - i * CELL, lo, hi), pz = clamp(ped.pos.z - j * CELL, lo, hi);
    const dS = pz - lo, dE = hi - px, dN = hi - pz, dW = px - lo;
    const m = Math.min(dS, dE, dN, dW);
    let edge;
    if (m === dS) { pz = lo; edge = 0; } else if (m === dE) { px = hi; edge = 1; } else if (m === dN) { pz = hi; edge = 2; } else { px = lo; edge = 3; }
    ped.i = i; ped.j = j;
    ped.k = ped.dir > 0 ? (edge + 1) % 4 : edge;
    ped.target.set(i * CELL + px, 0, j * CELL + pz);
    ped.joining = true;
    ped.cross = null;
    ped.state = 'walk';
  }

  fill(center) { while (this.list.length < this.max) this.spawn(center, 14, 160); }

  manage(center) {
    for (let k = this.list.length - 1; k >= 0; k--) {
      const p = this.list[k];
      const dx = p.pos.x - center.x, dz = p.pos.z - center.z;
      const lim = p.keep ? 600 : 190;
      if (dx * dx + dz * dz > lim * lim || (p.state === 'dead' && p.timer < 0 && !p.keep)) this.remove(k);
    }
    if (this.list.length < this.max) this.spawn(center, 70, 160);
  }

  arrive(ped) {
    if (ped.joining) {
      ped.joining = false;
      cornerPos(ped.i, ped.j, ped.k, _a);
      ped.target.set(_a.x, 0, _a.z);
      return;
    }
    if (ped.cross) {
      ped.i = ped.cross.i; ped.j = ped.cross.j; ped.k = ped.cross.k;
      ped.cross = null;
    } else if (Math.random() < 0.3) {
      const k = ped.k, alongX = Math.random() < 0.5;
      const ni = ped.i + (k === 1 || k === 2 ? 1 : 0), nj = ped.j + (k === 2 || k === 3 ? 1 : 0);
      let i2 = ped.i, j2 = ped.j, k2;
      if (alongX) { i2 += k === 1 || k === 2 ? 1 : -1; k2 = [1, 0, 3, 2][k]; }
      else { j2 += k === 2 || k === 3 ? 1 : -1; k2 = [3, 2, 1, 0][k]; }
      ped.cross = { i: i2, j: j2, k: k2, ni, nj, alongX };
      ped.state = 'wait';
      ped.timer = 0;
      cornerPos(i2, j2, k2, _a);
      ped.target.set(_a.x, 0, _a.z);
      return;
    }
    const next = (ped.k + ped.dir + 4) % 4;
    cornerPos(ped.i, ped.j, next, _a);
    ped.target.set(_a.x, 0, _a.z);
    ped.k = next;
  }

  knock(ped, car, audio) {
    const sp = Math.hypot(car.vel.x, car.vel.z);
    const dx = ped.pos.x - car.pos.x, dz = ped.pos.z - car.pos.z, d = Math.hypot(dx, dz) || 1;
    const vx = car.vel.x * 0.75 + (dx / d) * 2, vy = 1.5 + sp * 0.16, vz = car.vel.z * 0.75 + (dz / d) * 2;
    car.vel.multiplyScalar(0.94);
    audio?.impact(Math.min(sp, 12) * 0.6);
    ped.health -= sp * 7;
    if (ped.health <= 0) { this.kill(ped, vx, vy, vz); this.onKill?.(ped, car); return; }
    ped.state = 'down';
    ped.timer = 3 + Math.random() * 1.5;
    ped.cross = null;
    ped.vel.set(vx, vy, vz);
    ped.spin = (Math.random() - 0.5) * 8;
    ped.char.frozen = true;
  }

  /** Ped is killed: falls with the given velocity and stays down until cleaned up. */
  kill(ped, vx, vy, vz) {
    if (ped.state === 'dead') return;
    ped.state = 'dead';
    ped.health = 0;
    ped.timer = 45;
    ped.cross = null;
    ped.vel.set(vx, vy, vz);
    ped.spin = (Math.random() - 0.5) * 6;
    ped.char.frozen = true;
    this.onDeath?.(ped);
  }

  /** Everyone within `radius` of `pos` (or just `only`) runs away from it. */
  panic(pos, radius, only = null) {
    for (const ped of only ? [only] : this.list) {
      if (ped.state !== 'walk' && ped.state !== 'wait') continue;
      const dx = ped.pos.x - pos.x, dz = ped.pos.z - pos.z;
      if (!only && dx * dx + dz * dz > radius * radius) continue;
      ped.flee = 9 + Math.random() * 5;
      if (ped.state === 'wait') { ped.state = 'walk'; ped.cross = null; this.arrive(ped); }
      if (ped.cross || ped.joining) continue;
      // heading toward the danger? turn around and run the other way round the block
      const tx = ped.target.x - ped.pos.x, tz = ped.target.z - ped.pos.z;
      if (tx * -dx + tz * -dz > 0) {
        const prev = (ped.k - ped.dir + 4) % 4;
        ped.dir = -ped.dir;
        ped.k = prev;
        cornerPos(ped.i, ped.j, prev, _a);
        ped.target.set(_a.x, 0, _a.z);
      }
    }
  }

  step(dt, time, cars, player, audio) {
    for (const ped of this.list) {
      switch (ped.state) {
        case 'walk': {
          const dx = ped.target.x - ped.pos.x, dz = ped.target.z - ped.pos.z, d = Math.hypot(dx, dz);
          const sp = ped.flee > 0 ? 4.6 + ped.speed * 0.4 : ped.speed;
          if (d < 0.3) { this.arrive(ped); ped.anim = sp; break; }
          const s = Math.min(d, sp * dt);
          ped.pos.x += (dx / d) * s; ped.pos.z += (dz / d) * s;
          ped.yaw = dampAngle(ped.yaw, Math.atan2(dx, dz), 8, dt);
          ped.anim = sp;
          break;
        }
        case 'wait': {
          ped.anim = 0;
          ped.timer += dt;
          const st = signalState(ped.cross.ni, ped.cross.nj, time);
          if (ped.cross.alongX ? st.ns === 'r' : st.ew === 'r') ped.state = 'walk';
          else if (ped.timer > 30) { ped.cross = null; ped.state = 'walk'; this.arrive(ped); }
          break;
        }
        case 'dead':
        case 'down': {
          ped.vel.y -= 18 * dt;
          ped.pos.addScaledVector(ped.vel, dt);
          const g = groundHeight(ped.pos.x, ped.pos.z);
          if (ped.pos.y <= g) {
            ped.pos.y = g;
            ped.vel.y = ped.vel.y < -3 ? -ped.vel.y * 0.25 : 0;
            const f = Math.exp(-5 * dt);
            ped.vel.x *= f; ped.vel.z *= f; ped.spin *= f;
          }
          ped.yaw += ped.spin * dt;
          ped.fall = damp(ped.fall, 1, 7, dt);
          collideCircle(ped.pos, 0.3);
          ped.timer -= dt;
          if (ped.state === 'down' && ped.timer <= 0) { ped.state = 'getup'; ped.timer = 0.9; }
          ped.anim = 0;
          break;
        }
        case 'getup': {
          ped.fall = damp(ped.fall, 0, 6, dt);
          ped.timer -= dt;
          if (ped.timer <= 0) {
            ped.fall = 0;
            ped.char.frozen = false;
            this.joinPerimeter(ped);
            ped.flee = 6;
          }
          break;
        }
      }
      if (ped.flee > 0) ped.flee -= dt;
      if (ped.state === 'walk' || ped.state === 'wait' || ped.state === 'getup') {
        ped.pos.y = damp(ped.pos.y, groundHeight(ped.pos.x, ped.pos.z), 15, dt);
      }

      if (ped.state === 'walk' || ped.state === 'wait') {
        // hit by a driven / crashing car?
        for (const c of cars) {
          if (c.mode !== 'physics') continue;
          const sp = Math.hypot(c.vel.x, c.vel.z);
          if (sp < 2.5) continue;
          const s = Math.sin(c.heading), co = Math.cos(c.heading);
          let hit = false;
          for (const e of c.offsets) {
            const cx = c.pos.x + s * e, cz = c.pos.z + co * e;
            const ddx = ped.pos.x - cx, ddz = ped.pos.z - cz, r = c.radius + 0.3;
            if (ddx * ddx + ddz * ddz < r * r) { hit = true; break; }
          }
          if (hit) { this.knock(ped, c, audio); break; }
        }
        // gentle push against the player
        if (!player.vehicle) {
          const dx = ped.pos.x - player.pos.x, dz = ped.pos.z - player.pos.z, d = Math.hypot(dx, dz);
          if (d < 0.65 && d > 1e-4) {
            const push = (0.65 - d) * 0.5;
            ped.pos.x += (dx / d) * push; ped.pos.z += (dz / d) * push;
            player.pos.x -= (dx / d) * push; player.pos.z -= (dz / d) * push;
          }
        }
      }
    }
  }

  render(dt, camPos) {
    this.frame++;
    for (const p of this.list) {
      const r = p.char.root;
      r.position.set(p.pos.x, p.pos.y + p.fall * 0.15, p.pos.z);
      r.rotation.set(-p.fall * Math.PI * 0.47, p.yaw, 0, 'YXZ');
      const dx = p.pos.x - camPos.x, dz = p.pos.z - camPos.z, d2 = dx * dx + dz * dz;
      r.visible = d2 < 150 * 150 || p.keep;
      if (!r.visible) continue;
      const skip = d2 < 35 * 35 ? 1 : d2 < 80 * 80 ? 2 : 4;
      p.char.update(dt, p.anim, skip);
    }
  }
}
