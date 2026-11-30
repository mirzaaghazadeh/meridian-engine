import * as THREE from 'three';
import { collideCircle, groundHeight } from '../physics/Collision.js';
import { damp, dampAngle } from '../core/math.js';
import { CURB_H } from '../world/CityGen.js';

export const SPAWN = { x: 12, z: 46, yaw: -Math.PI / 2 };

/** On-foot player: camera-relative movement, sprint with stamina, jump, strafe while aiming. */
export class Player {
  constructor(scene, characters) {
    this.char = characters.create('michelle');
    this.mesh = this.char.root;
    scene.add(this.mesh);
    this.pos = new THREE.Vector3(SPAWN.x, CURB_H, SPAWN.z);
    this.vel = new THREE.Vector3();
    this.yaw = SPAWN.yaw;
    this.onGround = true;
    this.speed = 0;
    this.vehicle = null;
    this.radius = 0.32;
    this.health = 100;
    this.armor = 0;
    this.stamina = 1;
    this.dead = false;
    this.fall = 0;
    this.invulnerable = 0;
  }

  respawn(x, z, yaw) {
    this.pos.set(x, groundHeight(x, z), z);
    this.vel.set(0, 0, 0);
    this.yaw = yaw;
    this.health = 100;
    this.dead = false;
    this.fall = 0;
    this.invulnerable = 3;
    this.char.frozen = false;
  }

  step(dt, input, camYaw, strafe) {
    this.invulnerable -= dt;
    if (this.dead) {
      this.fall = damp(this.fall, 1, 5, dt);
      return;
    }
    const k = (c) => input.key(c);
    const ix = (k('KeyD') || k('ArrowRight') ? 1 : 0) - (k('KeyA') || k('ArrowLeft') ? 1 : 0);
    const iz = (k('KeyW') || k('ArrowUp') ? 1 : 0) - (k('KeyS') || k('ArrowDown') ? 1 : 0);
    const fx = Math.sin(camYaw), fz = Math.cos(camYaw);
    let mx = fx * iz - fz * ix, mz = fz * iz + fx * ix;
    const ml = Math.hypot(mx, mz);
    const wantRun = (k('ShiftLeft') || k('ShiftRight')) && !strafe;
    const run = wantRun && this.stamina > 0.05 && ml > 0;
    this.stamina = Math.min(1, Math.max(0, this.stamina + (run ? -0.12 : 0.18) * dt));
    const target = ml > 0 ? (run ? 5.8 : strafe ? 1.5 : 1.7) : 0;
    if (ml > 0) { mx /= ml; mz /= ml; }
    if (strafe) this.yaw = dampAngle(this.yaw, camYaw, 20, dt);
    else if (ml > 0) this.yaw = dampAngle(this.yaw, Math.atan2(mx, mz), 10, dt);
    const acc = this.onGround ? 8 : 2;
    this.vel.x = damp(this.vel.x, mx * target, acc, dt);
    this.vel.z = damp(this.vel.z, mz * target, acc, dt);
    if (this.onGround && input.hit('Space')) { this.vel.y = 5.2; this.onGround = false; }
    this.vel.y -= 20 * dt;
    this.pos.addScaledVector(this.vel, dt);
    collideCircle(this.pos, this.radius);
    const g = groundHeight(this.pos.x, this.pos.z);
    if (this.pos.y <= g) { this.pos.y = g; this.vel.y = Math.max(0, this.vel.y); this.onGround = true; }
    else this.onGround = this.pos.y - g < 0.03;
    this.speed = Math.hypot(this.vel.x, this.vel.z);
  }

  sync(dt) {
    this.mesh.visible = !this.vehicle;
    if (this.vehicle) return;
    this.mesh.position.set(this.pos.x, this.pos.y + this.fall * 0.15, this.pos.z);
    this.mesh.rotation.set(-this.fall * Math.PI * 0.47, this.yaw, 0, 'YXZ');
    if (!this.dead) this.char.update(dt, this.onGround ? this.speed : this.speed * 0.3);
  }
}
