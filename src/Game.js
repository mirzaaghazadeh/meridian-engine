import * as THREE from 'three';
import { Player, SPAWN } from './entities/Player.js';
import { Traffic } from './ai/Traffic.js';
import { Pedestrians } from './ai/Pedestrians.js';
import { CameraRig } from './core/CameraRig.js';
import { collideCircle, groundHeight } from './physics/Collision.js';
import { Vehicle } from './entities/Vehicle.js';
import { PARK_OFF } from './world/CityGen.js';
import { Effects } from './render/Effects.js';
import { Combat } from './gameplay/Combat.js';
import { PlayerWeapons } from './gameplay/Weapons.js';
import { Police } from './gameplay/Police.js';
import { Markers } from './gameplay/Markers.js';
import { Missions } from './gameplay/Missions.js';
import { Pickups } from './gameplay/Pickups.js';
import { loadSave, writeSave } from './gameplay/Save.js';
import { WEAPONS } from './gameplay/Weapons.js';

/** Gameplay layer: owns the player, vehicles, pedestrians, combat and the camera. */
export class Game {
  constructor({ scene, camera, input, audio, characters, streamer }) {
    this.scene = scene;
    this.camera = camera;
    this.input = input;
    this.audio = audio;
    this.parked = streamer.parked;
    this.player = new Player(scene, characters);
    this.traffic = new Traffic(scene);
    this.peds = new Pedestrians(scene, characters);
    this.rig = new CameraRig(camera);
    this.rig.yaw = this.player.yaw;
    this.effects = new Effects(scene);
    this.combat = new Combat(this, this.effects, audio);
    this.weapons = new PlayerWeapons(scene, this.effects, audio);
    this.police = new Police(this, characters);
    this.wanted = this.police;
    this.markers = new Markers(scene);
    this.missions = new Missions(this, this.markers);
    this.pickups = new Pickups(this);
    this.money = 250;
    this.big = null;
    this.playTime = 0;
    this.applySave(loadSave());
    this.peds.onDeath = (ped) => { if (Math.random() < 0.45) this.pickups.drop(ped.pos.x, ped.pos.z, 10 + Math.floor(Math.random() * 8) * 10); };
    this.simTime = 0;
    this.prompt = '';
    this.toasts = [];
    this.hurtFlash = 0;
    this.deathTimer = 0;
    this.deathText = '';
    this.punch = 0;
    this.obs = [];
    this.onRespawn = null;
    this.headlights = [0.62, -0.62].map(() => {
      const l = new THREE.SpotLight(0xf4f2ff, 0, 60, 0.36, 0.6, 1.7);
      scene.add(l, l.target);
      return l;
    });
    // only the player's driving counts as a crime (police and traffic hitting people doesn't)
    this.peds.onKill = (ped, car) => {
      if (!car?.isPlayer) return;
      this.combat.kills++;
      this.combat.emit('kill', { x: ped.pos.x, z: ped.pos.z });
    };
  }

  get focus() { return this.player.vehicle ? this.player.vehicle.pos : this.player.pos; }
  get objective() { return this.missions.objective; }
  get timerText() { return this.missions.timerText; }
  get blips() { return [...this.pickups.blips, ...this.missions.blips]; }

  applySave(s) {
    if (!s) return;
    this.money = s.money ?? this.money;
    this.missions.passed = s.passed ?? 0;
    this.combat.kills = s.kills ?? 0;
    this.playTime = s.playTime ?? 0;
    if (Array.isArray(s.ammo)) s.ammo.forEach((a, k) => { if (this.weapons.ammo[k] && a) Object.assign(this.weapons.ammo[k], a); });
    this.savedHour = s.hour;
  }

  save(extra = {}) {
    writeSave({
      money: this.money, passed: this.missions.passed, kills: this.combat.kills, playTime: this.playTime,
      ammo: this.weapons.ammo, hour: this.hourRef?.() ?? 12, ...extra,
    });
  }

  toast(text, secs = 3.5) { this.toasts.push({ text, t: secs }); }

  populate() {
    this.traffic.spawnParked(PARK_OFF, 38, Math.PI, { type: 'sedan', paint: 0 });
    this.traffic.fill(this.focus);
    this.peds.fill(this.focus);
  }

  /** Swap a parked dummy for a real, simulated vehicle. */
  activateParked(spot) {
    this.parked.claim(spot);
    const v = new Vehicle(this.scene, spot.x, spot.z, spot.h, { type: spot.type, paint: spot.paint, spotId: spot.id });
    v.mode = 'physics';
    v.controls.handbrake = true;
    this.traffic.cars.push(v);
    return v;
  }

  /** Fresh start: default money and gear, back at the spawn point. */
  newGame() {
    this.money = 250;
    this.missions.passed = 0;
    this.combat.kills = 0;
    this.playTime = 0;
    WEAPONS.forEach((w, k) => Object.assign(this.weapons.ammo[k], { mag: w.mag || 0, reserve: w.reserve || 0 }));
    this.weapons.select(0);
    if (this.player.vehicle) this.exitVehicle(true);
    this.player.respawn(SPAWN.x, SPAWN.z, SPAWN.yaw);
    this.player.armor = 0;
    this.police.clear();
    this.missions.active?.cleanup();
    this.missions.active = null;
    this.rig.yaw = SPAWN.yaw;
    this.save();
  }

  preStep() {
    const inp = this.input, p = this.player;
    if (p.dead || !inp.enabled) {
      this.prompt = '';
      if (p.vehicle) Object.assign(p.vehicle.controls, { throttle: 0, brake: 0, steer: 0 });
      return;
    }
    const near = p.vehicle ? null : this.traffic.nearest(p.pos, 3.6);
    const spot = p.vehicle || near ? null : this.parked.nearest(p.pos.x, p.pos.z, 3.4);
    if (inp.hit('KeyF')) {
      if (p.vehicle) this.exitVehicle();
      else if (near && !near.burnt) this.enterVehicle(near);
      else if (spot) this.enterVehicle(this.activateParked(spot));
    }
    if (p.vehicle) {
      const c = p.vehicle.controls;
      const k = (a, b) => inp.key(a) || inp.key(b);
      if (!p.vehicle.disabled) {
        c.throttle = k('KeyW', 'ArrowUp') ? 1 : 0;
        c.brake = k('KeyS', 'ArrowDown') ? 1 : 0;
        c.steer = (k('KeyD', 'ArrowRight') ? 1 : 0) - (k('KeyA', 'ArrowLeft') ? 1 : 0);
        c.handbrake = inp.key('Space');
      }
    } else if (!this.weapons.armed && inp.clicked(0)) this.melee();
    this.prompt = !p.vehicle && ((near && !near.burnt) || spot) ? 'Press <b>F</b> to get in' : '';
  }

  enterVehicle(v) {
    if (v.mode === 'ai') {
      const lx = Math.cos(v.heading), lz = -Math.sin(v.heading);
      this.peds.spawnDriver(v.pos.x + lx * 1.8, v.pos.z + lz * 1.8);
      this.traffic.convert(v);
      this.combat.emit('carjack', { x: v.pos.x, z: v.pos.z });
    }
    v.isPlayer = true;
    v.keep = true;
    v.controls.handbrake = false;
    this.player.vehicle = v;
    this.player.vel.set(0, 0, 0);
  }

  exitVehicle(force = false) {
    const p = this.player, v = p.vehicle;
    if (!v || (!force && Math.abs(v.vf) > 7)) return;
    const lx = Math.cos(v.heading), lz = -Math.sin(v.heading);
    const side = v.spec.width / 2 + 0.9;
    p.pos.set(v.pos.x + lx * side, 0, v.pos.z + lz * side);
    collideCircle(p.pos, p.radius);
    p.pos.y = groundHeight(p.pos.x, p.pos.z);
    p.yaw = v.heading;
    v.isPlayer = false;
    v.keep = false;
    if (!v.disabled) Object.assign(v.controls, { throttle: 0, brake: 0, steer: 0, handbrake: true });
    p.vehicle = null;
  }

  /** Unarmed attack: a shove/punch that knocks down whoever is in front. */
  melee() {
    if (this.punch > 0) return;
    this.punch = 0.45;
    const p = this.player, fx = Math.sin(p.yaw), fz = Math.cos(p.yaw);
    for (const ped of this.peds.list) {
      if (ped.state !== 'walk' && ped.state !== 'wait') continue;
      const dx = ped.pos.x - p.pos.x, dz = ped.pos.z - p.pos.z, d = Math.hypot(dx, dz);
      if (d > 1.7 || (dx * fx + dz * fz) / (d || 1) < 0.5) continue;
      ped.health -= 34;
      this.audio?.impact(4);
      if (ped.health <= 0) this.peds.kill(ped, fx * 3, 1.5, fz * 3);
      else {
        ped.state = 'down'; ped.timer = 2.5; ped.cross = null;
        ped.vel.set(fx * 3.5, 2, fz * 3.5); ped.spin = (Math.random() - 0.5) * 4; ped.char.frozen = true;
      }
      this.combat.emit('assault', { x: ped.pos.x, z: ped.pos.z });
      this.peds.panic(p.pos, 20);
      break;
    }
  }

  killPlayer(text = 'WASTED') {
    const p = this.player;
    if (p.dead) return;
    if (p.vehicle) this.exitVehicle(true);
    p.dead = true;
    p.health = 0;
    p.char.frozen = true;
    this.deathTimer = 5;
    this.deathText = text;
    this.deathSub = text === 'BUSTED' ? 'The police took you in' : '';
    this.audio?.sting('fail');
  }

  respawn() {
    const p = this.player;
    const busted = this.deathText === 'BUSTED';
    // hospital bill / bail, and the police keep some of your gear
    const fee = busted ? Math.round(this.money * 0.1) : Math.min(this.money, 200);
    this.money -= fee;
    if (busted) for (let k = 1; k < WEAPONS.length; k++) this.weapons.ammo[k].reserve = Math.floor(this.weapons.ammo[k].reserve / 2);
    p.respawn(SPAWN.x, SPAWN.z, SPAWN.yaw);
    p.armor = 0;
    this.rig.yaw = SPAWN.yaw;
    this.rig.init = false;
    this.police.clear();
    this.deathText = '';
    this.toast(busted ? `Bail: <b>$${fee}</b>. Some of your ammo was confiscated.` : `Hospital bill: <b>$${fee}</b>`, 5);
    this.save();
    this.onRespawn?.();
  }

  step(h) {
    this.simTime += h;
    const p = this.player, cars = this.traffic.cars, obs = this.obs;
    let n = 0;
    const push = (x, z, r, car, ref, len) => {
      const o = obs[n] || (obs[n] = {});
      o.x = x; o.z = z; o.r = r; o.car = car; o.ref = ref; o.len = len;
      n++;
    };
    for (const c of cars) push(c.pos.x, c.pos.z, c.radius, true, c, c.spec.len / 2);
    for (const ped of this.peds.list) if (ped.state === 'walk' || ped.state === 'wait') push(ped.pos.x, ped.pos.z, 0.45, false, ped, 0.3);
    if (!p.vehicle && !p.dead) push(p.pos.x, p.pos.z, 0.5, false, p, 0.3);

    this.traffic.stepAI(h, obs, n, this.simTime);
    if (!p.vehicle) p.step(h, this.input, this.rig.yaw, this.weapons.combatPose);
    for (const c of cars) if (c.mode === 'physics') c.physics(h);
    this.traffic.resolveCollisions(this.audio);
    this.peds.step(h, this.simTime, cars, p, this.audio);
    if (p.vehicle) p.pos.copy(p.vehicle.pos);
    else if (!p.dead) this.pushPlayerFromCars(cars);
  }

  pushPlayerFromCars(cars) {
    const p = this.player;
    for (const c of cars) {
      const dx = p.pos.x - c.pos.x, dz = p.pos.z - c.pos.z;
      if (dx * dx + dz * dz > (c.spec.len / 2 + 1.5) ** 2) continue;
      const s = Math.sin(c.heading), co = Math.cos(c.heading);
      const sp = Math.hypot(c.vel.x, c.vel.z);
      for (const e of c.offsets) {
        const cx = c.pos.x + s * e, cz = c.pos.z + co * e;
        const ex = p.pos.x - cx, ez = p.pos.z - cz, d = Math.hypot(ex, ez), min = c.radius + p.radius;
        if (d < min && d > 1e-4) {
          p.pos.x += (ex / d) * (min - d); p.pos.z += (ez / d) * (min - d);
          if (sp > 9 && !c.isPlayer) this.combat.damagePlayer(sp * 2.5);   // run over
        }
      }
    }
  }

  postStep(dt, night) {
    const p = this.player, cam = this.camera.position;
    for (const c of this.traffic.cars) c.sync(dt, cam);
    p.sync(dt);
    this.peds.render(dt, cam);
    this.rig.update(dt, this.input, this.focus, p.vehicle, this.weapons.aiming);
    this.weapons.update(dt, this.input, this);
    this.weapons.pose(p);
    if (this.punch > 0) {
      this.punch -= dt;
      const B = p.char.bones;
      if (B && this.punch > 0.15) {
        const fwd = new THREE.Vector3(Math.sin(p.yaw), 0.05, Math.cos(p.yaw));
        B.RightForeArm.quaternion.copy(p.char.tpose.get(B.RightForeArm.name));
        p.char.model.updateMatrixWorld(true);
        const s = B.RightArm.getWorldPosition(new THREE.Vector3()), h = B.RightHand.getWorldPosition(new THREE.Vector3());
        const q = new THREE.Quaternion().setFromUnitVectors(h.sub(s).normalize(), fwd);
        const pw = B.RightArm.parent.getWorldQuaternion(new THREE.Quaternion());
        B.RightArm.quaternion.premultiply(pw.clone().invert().multiply(q).multiply(pw));
      }
    }
    this.combat.update(dt);
    this.police.update(dt);
    this.police.render(dt);
    this.missions.update(dt);
    this.pickups.update(dt);
    this.markers.update(dt);
    this.effects.update(dt);
    this.playTime += dt;
    this.hurtFlash = Math.max(0, this.hurtFlash - dt * 1.5);
    for (const t of this.toasts) t.t -= dt;
    this.toasts = this.toasts.filter((t) => t.t > 0);
    if (p.dead) {
      this.deathTimer -= dt;
      if (this.deathTimer <= 0) this.respawn();
    }

    const v = p.vehicle;
    this.headlights.forEach((l, k) => {
      if (v && night > 0.05 && !v.burnt) {
        const s = Math.sin(v.heading), c = Math.cos(v.heading), side = k === 0 ? 0.62 : -0.62;
        const ox = c * side, oz = -s * side;
        const f = v.spec.len / 2;
        l.position.set(v.pos.x + s * f + ox, v.y + 0.8, v.pos.z + c * f + oz);
        l.target.position.set(v.pos.x + s * 30 + ox, 0, v.pos.z + c * 30 + oz);
        l.intensity = night * 38;
      } else l.intensity = 0;
    });
    this.traffic.manage(this.focus);
    this.peds.manage(this.focus);
  }
}
