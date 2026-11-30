import * as THREE from 'three';
import { collideCircle, groundHeight } from '../physics/Collision.js';
import { damp, dampAngle } from '../core/math.js';
import { CURB_H } from '../world/CityGen.js';

/** On-foot player: camera-relative movement, sprint, jump, collision. */
export class Player {
  constructor(scene, characters) {
    this.char = characters.create('michelle');
    this.mesh = this.char.root;
    scene.add(this.mesh);
    this.pos = new THREE.Vector3(12, CURB_H, 46);
    this.vel = new THREE.Vector3();
    this.yaw = -Math.PI / 2;
    this.onGround = true;
    this.speed = 0;
    this.vehicle = null;
    this.radius = 0.32;
  }

  step(dt, input, camYaw) {
    const k = (c) => input.key(c);
    const ix = (k('KeyD') || k('ArrowRight') ? 1 : 0) - (k('KeyA') || k('ArrowLeft') ? 1 : 0);
    const iz = (k('KeyW') || k('ArrowUp') ? 1 : 0) - (k('KeyS') || k('ArrowDown') ? 1 : 0);
    const fx = Math.sin(camYaw), fz = Math.cos(camYaw);
    let mx = fx * iz - fz * ix, mz = fz * iz + fx * ix;
    const ml = Math.hypot(mx, mz);
    const run = k('ShiftLeft') || k('ShiftRight');
    const target = ml > 0 ? (run ? 5.6 : 1.7) : 0;
    if (ml > 0) {
      mx /= ml; mz /= ml;
      this.yaw = dampAngle(this.yaw, Math.atan2(mx, mz), 10, dt);
    }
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
    this.mesh.position.copy(this.pos);
    this.mesh.rotation.y = this.yaw;
    this.char.update(dt, this.onGround ? this.speed : this.speed * 0.3);
  }
}
