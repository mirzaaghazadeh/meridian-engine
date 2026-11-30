import * as THREE from 'three';
import { Vehicle } from '../entities/Vehicle.js';
import { CELL, LANE } from '../world/CityGen.js';
import { collideCircle, groundHeight } from '../physics/Collision.js';
import { raycast } from '../physics/Raycast.js';
import { buildModel, pointArm } from './Weapons.js';
import { angleDiff, clamp, damp, dampAngle } from '../core/math.js';

/**
 * Wanted level + police response.
 *
 * Crimes add "heat"; stars = ceil(heat). Police cars spawn out of sight and drive
 * the road grid toward you (choosing, at every intersection, the road that gets
 * them closer), switch to direct pursuit when close, and ram you if you drive.
 * When they reach you on foot, armed officers get out and shoot. Break line of
 * sight long enough and the stars flash, then drop one at a time.
 */
const CRIME = { gunfire: 0.35, assault: 0.6, kill: 1.1, vandalism: 0.12, carjack: 0.45, explosion: 1.3, copkill: 1.6, copassault: 0.9 };
const _v = new THREE.Vector3(), _d = new THREE.Vector3();

export class Police {
  constructor(game, characters) {
    this.game = game;
    this.characters = characters;
    this.heat = 0;
    this.level = 0;
    this.lastSeen = 99;
    this.searching = false;
    this.cars = [];
    this.cops = [];
    this.spawnCd = 0;
    this.bust = 0;
    this.sirenNear = 999;
    this.gunCd = 0;
  }

  clear() {
    this.heat = 0; this.level = 0; this.searching = false; this.bust = 0;
    for (const c of this.cops) this.removeCop(c);
    this.cops = [];
    for (const v of this.cars) { v.sirenOn = false; v.isPoliceUnit = false; v.keep = false; v.mode = 'physics'; Object.assign(v.controls, { throttle: 0, brake: 0, steer: 0, handbrake: true }); }
    this.cars = [];
  }

  /** Feed crimes from the combat event log. */
  ingest(events) {
    for (const e of events) {
      let w = CRIME[e.type] || 0;
      if (!w) continue;
      // with no stars yet, minor crimes need witnesses (any pedestrian close by)
      if (this.level === 0 && (e.type === 'gunfire' || e.type === 'vandalism' || e.type === 'carjack')) {
        const g = this.game;
        const seen = g.peds.list.some((p) => p.state !== 'dead' && Math.hypot(p.pos.x - (e.x ?? g.player.pos.x), p.pos.z - (e.z ?? g.player.pos.z)) < 35);
        if (!seen) continue;
      }
      if (e.type === 'gunfire' && this.level >= 2) w *= 0.25;
      this.heat = Math.min(5.4, this.heat + w);
      this.lastSeen = 0;
    }
    const lvl = clamp(Math.ceil(this.heat - 0.05), 0, 5);
    if (lvl > this.level) { this.level = lvl; this.searching = false; }
  }

  // ------------------------------------------------------------------ spawning

  spawnCar() {
    const g = this.game, f = g.focus;
    for (let tries = 0; tries < 12; tries++) {
      const a = Math.random() * Math.PI * 2, d = 130 + Math.random() * 70;
      const nx = Math.round((f.x + Math.cos(a) * d) / CELL) * CELL, nz = Math.round((f.z + Math.sin(a) * d) / CELL) * CELL;
      // face the player along the road axis
      const dx = f.x - nx, dz = f.z - nz;
      const axisX = Math.abs(dx) > Math.abs(dz);
      const dirx = axisX ? Math.sign(dx) : 0, dirz = axisX ? 0 : Math.sign(dz);
      const x = nx + dirx * 14 - dirz * LANE, z = nz + dirz * 14 + dirx * LANE;
      if (g.traffic.cars.some((c) => Math.hypot(c.pos.x - x, c.pos.z - z) < 8)) continue;
      const v = new Vehicle(g.scene, x, z, Math.atan2(dirx, dirz), { type: Math.random() < 0.7 ? 'sedan' : 'suv', police: true });
      v.mode = 'physics';
      v.keep = true;
      v.isPoliceUnit = true;
      v.sirenOn = true;
      v.vel.set(dirx * 12, 0, dirz * 12);
      v.ai2 = { node: null, prev: null, stuck: 0, reverse: 0, crew: 2, deployed: false };
      g.traffic.cars.push(v);
      this.cars.push(v);
      return v;
    }
    return null;
  }

  spawnCop(x, z, car) {
    const char = this.characters.create('soldier', { scale: 1.0 });
    this.game.scene.add(char.root);
    const gun = buildModel('pistol');
    this.game.scene.add(gun);
    const cop = {
      char, gun, pos: new THREE.Vector3(x, groundHeight(x, z), z), vel: new THREE.Vector3(), yaw: 0, speed: 0,
      health: 100, state: 'chase', fireCd: 1 + Math.random(), fall: 0, timer: 0, strafe: Math.random() < 0.5 ? 1 : -1, car,
    };
    this.cops.push(cop);
    return cop;
  }

  removeCop(c) {
    this.game.scene.remove(c.char.root);
    this.game.scene.remove(c.gun);
    c.char.mixer?.uncacheRoot(c.char.model);
  }

  // ------------------------------------------------------------------ AI

  /** Next intersection toward the target, never doubling straight back. */
  nextNode(v, tx, tz) {
    const ai = v.ai2;
    const cx = Math.round(v.pos.x / CELL) * CELL, cz = Math.round(v.pos.z / CELL) * CELL;
    const here = ai.node && Math.hypot(v.pos.x - ai.node.x, v.pos.z - ai.node.z) < 14 ? ai.node : { x: cx, z: cz };
    const tnx = Math.round(tx / CELL) * CELL, tnz = Math.round(tz / CELL) * CELL;
    let best = null, bd = Infinity;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const n = { x: here.x + dx * CELL, z: here.z + dz * CELL };
      if (ai.prev && n.x === ai.prev.x && n.z === ai.prev.z) continue;
      const d = Math.abs(n.x - tnx) + Math.abs(n.z - tnz) + Math.random() * 5;
      if (d < bd) { bd = d; best = n; }
    }
    ai.prev = here;
    ai.node = best;
  }

  driveCar(v, dt) {
    const g = this.game, p = g.player, ai = v.ai2;
    if (v.burnt || v.isPlayer) return;
    const target = p.vehicle ? p.vehicle.pos : p.pos;
    const dist = Math.hypot(target.x - v.pos.x, target.z - v.pos.z);
    let wx, wz;
    if (dist < 50) {
      // direct pursuit; lead a moving target a little
      const lead = p.vehicle ? Math.min(1.2, dist / 25) : 0;
      wx = target.x + (p.vehicle ? p.vehicle.vel.x * lead : 0);
      wz = target.z + (p.vehicle ? p.vehicle.vel.z * lead : 0);
    } else {
      if (!ai.node || Math.hypot(v.pos.x - ai.node.x, v.pos.z - ai.node.z) < 11) this.nextNode(v, target.x, target.z);
      wx = ai.node.x; wz = ai.node.z;
    }
    const want = Math.atan2(wx - v.pos.x, wz - v.pos.z);
    const diff = angleDiff(v.heading, want);
    const c = v.controls;
    c.handbrake = false;
    if (ai.reverse > 0) {
      ai.reverse -= dt;
      c.throttle = 0; c.brake = 1; c.steer = clamp(diff * 2, -1, 1);
      return;
    }
    c.steer = clamp(-diff * 2.4, -1, 1);
    let targetSpeed = dist < 50 ? 26 : 30;
    if (Math.abs(diff) > 0.6) targetSpeed = 9;
    if (!p.vehicle && dist < 22) targetSpeed = 0;            // pull up and let the crew out
    const sp = v.vf;
    c.throttle = sp < targetSpeed ? 1 : 0;
    c.brake = sp > targetSpeed + 2 ? 1 : 0;
    if (!p.vehicle && dist < 22 && Math.abs(sp) < 3 && ai.crew > 0 && this.level > 0) {
      c.handbrake = true;
      const lx = Math.cos(v.heading), lz = -Math.sin(v.heading);
      for (let k = 0; k < ai.crew; k++) this.spawnCop(v.pos.x + lx * (k ? -2 : 2), v.pos.z + lz * (k ? -2 : 2), v);
      ai.crew = 0;
    }
    // unstick: throttle held but not moving
    if (c.throttle > 0 && Math.abs(sp) < 1) { ai.stuck += dt; if (ai.stuck > 1.4) { ai.reverse = 1.2; ai.stuck = 0; } }
    else ai.stuck = 0;
  }

  updateCop(cop, dt) {
    const g = this.game, p = g.player;
    if (cop.state === 'dead') {
      cop.vel.y -= 18 * dt;
      cop.pos.addScaledVector(cop.vel, dt);
      const gh = groundHeight(cop.pos.x, cop.pos.z);
      if (cop.pos.y < gh) { cop.pos.y = gh; cop.vel.multiplyScalar(0.8); cop.vel.y = 0; }
      cop.fall = damp(cop.fall, 1, 6, dt);
      cop.timer -= dt;
      return;
    }
    const target = p.vehicle ? p.vehicle.pos : p.pos;
    const dx = target.x - cop.pos.x, dz = target.z - cop.pos.z, d = Math.hypot(dx, dz);
    const face = Math.atan2(dx, dz);
    cop.yaw = dampAngle(cop.yaw, face, 8, dt);
    // keep a fighting distance; strafe a little; rush in to arrest at low wanted levels
    let want = 0, mx = 0, mz = 0;
    const arrest = this.level <= 2 && !p.vehicle && !p.dead;
    const ideal = arrest ? 1.2 : 11;
    if (d > ideal + 3) { want = d > 25 ? 4.8 : 3.2; mx = dx / d; mz = dz / d; }
    else if (!arrest && d < ideal - 4) { want = 1.6; mx = -dx / d; mz = -dz / d; }
    else if (!arrest) { want = 1.2; mx = (-dz / d) * cop.strafe; mz = (dx / d) * cop.strafe; }
    cop.vel.x = damp(cop.vel.x, mx * want, 6, dt);
    cop.vel.z = damp(cop.vel.z, mz * want, 6, dt);
    cop.pos.x += cop.vel.x * dt; cop.pos.z += cop.vel.z * dt;
    collideCircle(cop.pos, 0.32);
    cop.pos.y = damp(cop.pos.y, groundHeight(cop.pos.x, cop.pos.z), 15, dt);
    cop.speed = Math.hypot(cop.vel.x, cop.vel.z);
    if (Math.random() < dt * 0.3) cop.strafe *= -1;

    // busted: an officer reaches you while you're not fighting back
    if (arrest && d < 1.8 && !g.weapons.combatPose && p.speed < 2.5) {
      this.bust += dt;
      if (this.bust > 1.2) { g.killPlayer('BUSTED'); this.bust = 0; }
    }

    // shoot when there's line of sight
    cop.fireCd -= dt;
    if (cop.fireCd <= 0 && !p.dead && (!arrest || this.level >= 2) && d < 55) {
      cop.fireCd = 0.55 + Math.random() * 0.6;
      const ox = cop.pos.x + Math.sin(cop.yaw) * 0.4, oy = cop.pos.y + 1.45, oz = cop.pos.z + Math.cos(cop.yaw) * 0.4;
      const ty = (p.vehicle ? p.vehicle.y + 1.0 : p.pos.y + 1.2);
      _d.set(target.x - ox, ty - oy, target.z - oz);
      const len = _d.length();
      _d.divideScalar(len);
      const los = raycast(ox, oy, oz, _d.x, _d.y, _d.z, len - 1.2, { cars: g.traffic.cars.filter((c) => c !== p.vehicle && c !== cop.car) });
      if (!los) {
        const moving = p.vehicle ? Math.abs(p.vehicle.vf) : p.speed;
        const chance = clamp(0.5 - d * 0.007 - moving * 0.025 + this.level * 0.03, 0.06, 0.62);
        const hitIt = Math.random() < chance;
        const spread = hitIt ? 0 : 1.2 + Math.random() * 2;
        const ex = target.x + (Math.random() - 0.5) * spread, ez = target.z + (Math.random() - 0.5) * spread;
        g.effects.tracer(ox, oy, oz, ex, ty + (Math.random() - 0.5) * spread * 0.5, ez);
        g.effects.muzzle(ox, oy, oz, _d.x, _d.y, _d.z);
        if (hitIt) {
          if (p.vehicle) { p.vehicle.health -= 6; g.effects.impact(ex, ty, ez, -_d.x, 0, -_d.z, 'car'); }
          else g.combat.damagePlayer(6 + Math.random() * 4);
        }
        if (d < 120 && this.gunCd <= 0) { g.audio?.gunshot('pistol'); this.gunCd = 0.08; }
        g.peds.panic({ x: ox, z: oz }, 35);
      }
    }
  }

  /** Bullet hit on an officer (from the raycaster's 'cop' kind). */
  damageCop(cop, dmg, dir) {
    if (cop.state === 'dead') return;
    cop.health -= dmg;
    this.game.combat.emit('copassault', {});
    if (cop.health <= 0) {
      cop.state = 'dead'; cop.timer = 30; cop.char.frozen = true;
      cop.vel.set(dir.x * 2.5, 1.2, dir.z * 2.5);
      this.game.combat.emit('copkill', {});
    }
  }

  // ------------------------------------------------------------------ per frame

  update(dt) {
    const g = this.game, p = g.player;
    this.gunCd -= dt;
    this.ingest(g.combat.events);
    g.combat.events.length = 0;
    if (p.dead) return;

    // can any unit see the player?
    let seen = false;
    const fx = g.focus.x, fz = g.focus.z;
    this.sirenNear = 999;
    for (const v of this.cars) {
      const d = Math.hypot(v.pos.x - fx, v.pos.z - fz);
      if (!v.burnt) this.sirenNear = Math.min(this.sirenNear, d);
      if (!v.burnt && d < 60) seen = true;
    }
    for (const c of this.cops) if (c.state !== 'dead' && Math.hypot(c.pos.x - fx, c.pos.z - fz) < 70) seen = true;
    if (this.level > 0) {
      if (seen) { this.lastSeen = 0; this.searching = false; } else this.lastSeen += dt;
      if (this.lastSeen > 4) this.searching = true;
      if (this.lastSeen > 9 + this.level * 3) {
        this.level--;
        this.heat = this.level;
        this.lastSeen = 4;
        if (this.level === 0) { g.toast('You lost the cops.'); this.clear(); }
      }
    }

    // keep the right number of units in play
    const wantCars = this.level === 0 ? 0 : Math.min(1 + this.level, 5);
    this.cars = this.cars.filter((v) => g.traffic.cars.includes(v));
    const active = this.cars.filter((v) => !v.burnt);
    this.spawnCd -= dt;
    if (active.length < wantCars && this.spawnCd <= 0) { this.spawnCar(); this.spawnCd = 3.5 - this.level * 0.4; }
    for (const v of active) this.driveCar(v, dt);

    for (const c of this.cops) this.updateCop(c, dt);
    // remove the dead after a while and stragglers far away
    this.cops = this.cops.filter((c) => {
      const far = Math.hypot(c.pos.x - fx, c.pos.z - fz) > 260;
      if ((c.state === 'dead' && c.timer <= 0) || far) { this.removeCop(c); return false; }
      return true;
    });
    // cops on foot get run over too
    if (p.vehicle && Math.abs(p.vehicle.vf) > 4) {
      const v = p.vehicle, s = Math.sin(v.heading), co = Math.cos(v.heading);
      for (const c of this.cops) {
        if (c.state === 'dead') continue;
        for (const e of v.offsets) {
          if (Math.hypot(c.pos.x - (v.pos.x + s * e), c.pos.z - (v.pos.z + co * e)) < v.radius + 0.35) {
            this.damageCop(c, Math.abs(v.vf) * 10, _v.set(s, 0, co));
            break;
          }
        }
      }
    }
  }

  render(dt) {
    for (const c of this.cops) {
      const r = c.char.root;
      r.position.set(c.pos.x, c.pos.y + c.fall * 0.15, c.pos.z);
      r.rotation.set(-c.fall * Math.PI * 0.47, c.yaw, 0, 'YXZ');
      c.char.update(dt, c.speed);
      c.gun.visible = c.state !== 'dead';
      const B = c.char.bones;
      if (B && c.state !== 'dead') {
        const g = this.game, t = g.player.vehicle ? g.player.vehicle.pos : g.player.pos;
        const sh = B.RightArm.getWorldPosition(_v);
        const dir = _d.set(t.x - sh.x, (g.player.vehicle ? 0.9 : 1.2) + t.y - sh.y, t.z - sh.z).normalize();
        pointArm(B.RightArm, B.RightForeArm, B.RightHand, c.char.tpose.get(B.RightForeArm.name), dir);
        const hp = B.RightHand.getWorldPosition(new THREE.Vector3());
        c.gun.position.copy(hp);
        c.gun.quaternion.setFromRotationMatrix(new THREE.Matrix4().lookAt(new THREE.Vector3(), dir.clone().negate(), new THREE.Vector3(0, 1, 0)));
      } else if (c.state !== 'dead') {
        c.gun.position.set(c.pos.x, c.pos.y + 1.3, c.pos.z);
      }
    }
  }
}
