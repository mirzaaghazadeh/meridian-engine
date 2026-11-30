import * as THREE from 'three';
import { GeoBuilder } from '../world/Props.js';
import { raycast } from '../physics/Raycast.js';

/**
 * Player weapons: definitions, procedural models, firing, recoil, reloading and
 * aim IK. When aiming, the right arm (and left arm for long guns) is rotated
 * after the animation pass so the gun points where the crosshair points.
 */
export const WEAPONS = [
  { id: 'unarmed', name: 'Unarmed' },
  { id: 'pistol', name: 'Pistol', dmg: 30, rpm: 320, auto: false, mag: 12, reserve: 120, spread: 0.008, pellets: 1, reload: 1.3, range: 160, kick: 0.018, twoHand: false, muzzle: 0.2, sound: 'pistol' },
  { id: 'smg', name: 'SMG', dmg: 17, rpm: 780, auto: true, mag: 30, reserve: 300, spread: 0.026, pellets: 1, reload: 1.8, range: 120, kick: 0.009, twoHand: true, muzzle: 0.36, sound: 'smg' },
  { id: 'rifle', name: 'Assault Rifle', dmg: 32, rpm: 600, auto: true, mag: 30, reserve: 270, spread: 0.012, pellets: 1, reload: 2.1, range: 220, kick: 0.014, twoHand: true, muzzle: 0.68, sound: 'rifle' },
  { id: 'shotgun', name: 'Pump Shotgun', dmg: 13, rpm: 72, auto: false, mag: 8, reserve: 64, spread: 0.065, pellets: 9, reload: 2.4, range: 60, kick: 0.05, twoHand: true, muzzle: 0.72, sound: 'shotgun' },
];

const STEEL = 0x24262a, POLY = 0x141516, WOOD = 0x5a3a22, BRIGHT = 0x6a6d72;

export function buildModel(id) {
  const b = new GeoBuilder();
  // origin = grip / hand point, barrel along +z
  if (id === 'pistol') {
    b.box(0.03, 0.034, 0.19, STEEL, 0, 0.045, 0.07);
    b.box(0.028, 0.022, 0.15, POLY, 0, 0.018, 0.055);
    b.box(0.028, 0.11, 0.046, POLY, 0, -0.035, -0.005, -0.28, 0, 0);
    b.box(0.008, 0.008, 0.04, POLY, 0, -0.005, 0.04);
    b.cyl(0.007, 0.007, 0.02, 8, BRIGHT, 0, 0.045, 0.17, Math.PI / 2, 0, 0);
  } else if (id === 'smg') {
    b.box(0.045, 0.065, 0.3, STEEL, 0, 0.035, 0.1);
    b.cyl(0.009, 0.009, 0.12, 8, STEEL, 0, 0.045, 0.3, Math.PI / 2, 0, 0);
    b.box(0.026, 0.17, 0.038, POLY, 0, -0.07, 0.14, -0.1, 0, 0);
    b.box(0.03, 0.1, 0.042, POLY, 0, -0.035, 0.0, -0.25, 0, 0);
    b.box(0.022, 0.05, 0.2, POLY, 0, 0.025, -0.14);
    b.box(0.018, 0.02, 0.06, STEEL, 0, 0.078, 0.08);
  } else if (id === 'rifle') {
    b.box(0.048, 0.072, 0.34, STEEL, 0, 0.035, 0.1);
    b.box(0.054, 0.058, 0.26, POLY, 0, 0.038, 0.4);
    b.cyl(0.01, 0.01, 0.16, 8, STEEL, 0, 0.04, 0.6, Math.PI / 2, 0, 0);
    b.cyl(0.014, 0.014, 0.05, 8, STEEL, 0, 0.04, 0.68, Math.PI / 2, 0, 0);
    b.box(0.03, 0.17, 0.065, POLY, 0, -0.07, 0.15, -0.28, 0, 0);
    b.box(0.03, 0.1, 0.042, POLY, 0, -0.035, 0.0, -0.25, 0, 0);
    b.box(0.042, 0.095, 0.26, POLY, 0, 0.015, -0.19);
    b.box(0.022, 0.034, 0.1, STEEL, 0, 0.088, 0.1);
    b.box(0.032, 0.04, 0.06, POLY, 0, 0.095, 0.17);
  } else if (id === 'shotgun') {
    b.cyl(0.012, 0.012, 0.56, 10, STEEL, 0, 0.045, 0.42, Math.PI / 2, 0, 0);
    b.cyl(0.011, 0.011, 0.44, 10, STEEL, 0, 0.018, 0.36, Math.PI / 2, 0, 0);
    b.box(0.048, 0.044, 0.17, WOOD, 0, 0.02, 0.36);
    b.box(0.046, 0.065, 0.2, STEEL, 0, 0.03, 0.06);
    b.box(0.042, 0.11, 0.34, WOOD, 0, -0.01, -0.2, 0.08, 0, 0);
    b.box(0.03, 0.09, 0.04, WOOD, 0, -0.03, -0.01, -0.3, 0, 0);
  }
  const m = new THREE.Mesh(b.build(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.65 }));
  m.castShadow = true;
  return m;
}

const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3();
const _q1 = new THREE.Quaternion(), _q2 = new THREE.Quaternion();
const _m = new THREE.Matrix4(), _up = new THREE.Vector3(0, 1, 0);

/** Rotate `arm` so the shoulder->hand line points along `dir` (elbow straightened first). */
export function pointArm(arm, fore, hand, tposeFore, dir, bend = 0) {
  fore.quaternion.copy(tposeFore);
  if (bend) fore.quaternion.multiply(_q2.setFromAxisAngle(_up, bend));
  arm.updateMatrixWorld(true);
  const s = arm.getWorldPosition(_v1), h = hand.getWorldPosition(_v2);
  const cur = h.sub(s).normalize();
  _q1.setFromUnitVectors(cur, dir);
  const pw = arm.parent.getWorldQuaternion(_q2);
  const pwInv = pw.clone().invert();
  arm.quaternion.premultiply(pwInv.multiply(_q1).multiply(pw));
  arm.updateMatrixWorld(true);
}

export class PlayerWeapons {
  constructor(scene, effects, audio) {
    this.fx = effects;
    this.audio = audio;
    this.models = WEAPONS.map((w) => (w.id === 'unarmed' ? null : buildModel(w.id)));
    for (const m of this.models) if (m) { m.visible = false; scene.add(m); }
    this.ammo = WEAPONS.map((w) => ({ mag: w.mag || 0, reserve: w.reserve || 0 }));
    this.current = 0;
    this.cooldown = 0;
    this.reloading = 0;
    this.aiming = false;
    this.firedRecently = 0;
    this.aimPoint = new THREE.Vector3();
    this.aimDir = new THREE.Vector3(0, 0, 1);
    this.muzzle = new THREE.Vector3();
    this.hitMarker = 0;
    this.camDir = new THREE.Vector3();
  }

  get weapon() { return WEAPONS[this.current]; }
  get armed() { return this.current !== 0; }
  get combatPose() { return this.armed && (this.aiming || this.firedRecently > 0); }

  select(i) {
    if (i < 0 || i >= WEAPONS.length || i === this.current) return;
    this.current = i;
    this.reloading = 0;
    this.cooldown = 0.25;
    this.audio?.click(0.6);
  }

  reload() {
    const w = this.weapon, a = this.ammo[this.current];
    if (!this.armed || this.reloading > 0 || a.mag >= w.mag || a.reserve <= 0) return;
    this.reloading = w.reload;
    this.audio?.click(1);
  }

  /** Called once per frame after the camera has moved. */
  update(dt, input, game) {
    const p = game.player;
    this.cooldown -= dt;
    this.firedRecently -= dt;
    this.hitMarker -= dt;
    if (this.reloading > 0) {
      this.reloading -= dt;
      if (this.reloading <= 0) {
        const w = this.weapon, a = this.ammo[this.current];
        const take = Math.min(w.mag - a.mag, a.reserve);
        a.mag += take; a.reserve -= take;
      }
    }
    if (!input.enabled) { this.aiming = false; return; }
    // 1 = fists, 2 = pistol, 3 = SMG, 4 = rifle, 5 = shotgun
    for (let k = 0; k < WEAPONS.length; k++) if (input.hit('Digit' + (k + 1))) this.select(k);
    if (input.wheel) this.select((this.current + Math.sign(input.wheel) + WEAPONS.length) % WEAPONS.length);
    if (input.hit('KeyR')) this.reload();

    const canFight = !p.vehicle && !p.dead;
    this.aiming = canFight && this.armed && input.button(2);

    // where is the crosshair pointing? ray from the camera, skipping the player
    const cam = game.camera;
    cam.getWorldDirection(this.camDir);
    const start = _v3.copy(cam.position).addScaledVector(this.camDir, game.rig.colDist * 0.9);
    const r = raycast(start.x, start.y, start.z, this.camDir.x, this.camDir.y, this.camDir.z, 400,
      { cars: game.traffic.cars, peds: game.peds.list, cops: game.police.cops, player: p, ignore: p });
    if (r) this.aimPoint.set(r.x, r.y, r.z); else this.aimPoint.copy(start).addScaledVector(this.camDir, 400);

    if (!canFight || !this.armed) return;
    const w = this.weapon, a = this.ammo[this.current];
    const trigger = w.auto ? input.button(0) : input.clicked(0);
    if (trigger && this.reloading <= 0 && this.cooldown <= 0) {
      if (a.mag <= 0) {
        if (input.clicked(0)) this.audio?.click(0.3);
        this.reload();
      } else {
        this.fire(game, w);
        a.mag--;
        this.cooldown = 60 / w.rpm;
        if (a.mag === 0) this.reload();
      }
    }
  }

  fire(game, w) {
    this.firedRecently = 1.2;
    const m = this.models[this.current];
    // muzzle position from the weapon model (placed on the hand last frame)
    this.muzzle.set(0, 0.045, w.muzzle).applyMatrix4(m.matrixWorld);
    const base = _v1.copy(this.aimPoint).sub(this.muzzle);
    if (base.lengthSq() < 0.01) base.copy(this.camDir);
    base.normalize();
    const moving = game.player.speed > 0.5 ? 1.8 : 1;
    const spread = w.spread * (this.aiming ? 1 : 2.2) * moving;
    for (let k = 0; k < w.pellets; k++) {
      const d = _v2.set(base.x + (Math.random() - 0.5) * 2 * spread, base.y + (Math.random() - 0.5) * 2 * spread, base.z + (Math.random() - 0.5) * 2 * spread).normalize();
      const hit = raycast(this.muzzle.x, this.muzzle.y, this.muzzle.z, d.x, d.y, d.z, w.range,
        { cars: game.traffic.cars, peds: game.peds.list, cops: game.police.cops, player: game.player, ignore: game.player });
      const ex = hit ? hit.x : this.muzzle.x + d.x * w.range, ey = hit ? hit.y : this.muzzle.y + d.y * w.range, ez = hit ? hit.z : this.muzzle.z + d.z * w.range;
      if (k === 0 || Math.random() < 0.3) this.fx.tracer(this.muzzle.x, this.muzzle.y, this.muzzle.z, ex, ey, ez);
      if (hit) {
        this.fx.impact(hit.x, hit.y, hit.z, hit.nx, hit.ny, hit.nz, hit.kind);
        const res = game.combat.hit(hit, w.dmg, d, game.player.pos);
        if (res) this.hitMarker = 0.18;
      }
    }
    this.fx.muzzle(this.muzzle.x, this.muzzle.y, this.muzzle.z, base.x, base.y, base.z, w.id === 'shotgun');
    this.audio?.gunshot(w.sound);
    game.rig.pitch -= w.kick * (0.7 + Math.random() * 0.6);
    game.rig.yaw += (Math.random() - 0.5) * w.kick * 0.6;
    game.rig.shake = Math.max(game.rig.shake, w.kick * 2);
    game.combat.noise(game.player.pos, 70);
  }

  /** After the character animation: aim IK and gun placement. */
  pose(player) {
    for (const [k, m] of this.models.entries()) if (m) m.visible = k === this.current && !player.vehicle && !player.dead;
    const m = this.models[this.current];
    if (!m || !m.visible) return;
    const ch = player.char, w = this.weapon;
    this.aimDir.copy(this.aimPoint);
    if (ch.bones) {
      const B = ch.bones;
      if (this.combatPose) {
        const shoulder = B.RightArm.getWorldPosition(_v3);
        const dir = this.aimDir.sub(shoulder).normalize();
        pointArm(B.RightArm, B.RightForeArm, B.RightHand, ch.tpose.get(B.RightForeArm.name), dir);
        if (w.twoHand) {
          const hand = B.RightHand.getWorldPosition(_v3).clone();
          const grip = hand.addScaledVector(dir, w.id === 'smg' ? 0.2 : 0.34);
          const ls = B.LeftArm.getWorldPosition(new THREE.Vector3());
          pointArm(B.LeftArm, B.LeftForeArm, B.LeftHand, ch.tpose.get(B.LeftForeArm.name), grip.sub(ls).normalize());
        }
        const hp = B.RightHand.getWorldPosition(_v1);
        m.position.copy(hp).addScaledVector(dir, 0.02);
        m.quaternion.setFromRotationMatrix(_m.lookAt(_v2.set(0, 0, 0), dir.clone().negate(), _up));
      } else {
        // relaxed: gun follows the forearm, barrel pointing down-forward
        const hp = B.RightHand.getWorldPosition(_v1).clone();
        const fa = B.RightForeArm.getWorldPosition(_v2);
        const dir = hp.clone().sub(fa).normalize();
        const fwd = _v3.set(Math.sin(player.yaw), 0, Math.cos(player.yaw));
        dir.lerp(fwd, 0.5).normalize();
        m.position.copy(hp);
        m.quaternion.setFromRotationMatrix(_m.lookAt(new THREE.Vector3(), dir.negate(), _up));
      }
    } else {
      // fallback mannequin: hold at chest height
      const fwd = _v3.set(Math.sin(player.yaw), 0, Math.cos(player.yaw));
      m.position.set(player.pos.x - fwd.z * 0.25 + fwd.x * 0.35, player.pos.y + 1.3, player.pos.z + fwd.x * 0.25 + fwd.z * 0.35);
      const dir = this.combatPose ? this.aimDir.clone().sub(m.position).normalize() : fwd;
      m.quaternion.setFromRotationMatrix(_m.lookAt(new THREE.Vector3(), dir.clone().negate(), _up));
    }
    m.updateMatrixWorld(true);
  }
}
