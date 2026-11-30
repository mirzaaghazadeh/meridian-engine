import * as THREE from 'three';
import { clamp, damp, dampAngle } from './math.js';
import { pointBlocked, groundHeight } from '../physics/Collision.js';

/**
 * Third-person orbit camera: mouse orbit, auto-follow behind vehicles when the
 * mouse is idle, speed-based distance + FOV, wall avoidance and impact shake.
 */
export class CameraRig {
  constructor(camera) {
    this.camera = camera;
    this.yaw = 0;
    this.pitch = 0.18;
    this.dist = 4.2;
    this.colDist = 4.2;
    this.focus = new THREE.Vector3();
    this.init = false;
    this.shake = 0;
    this.dir = new THREE.Vector3();
  }

  update(dt, input, target, vehicle, aiming = false) {
    const now = performance.now() / 1000;
    const sens = aiming ? 0.0013 : 0.0021;
    if (input.mouseDX || input.mouseDY) {
      this.yaw -= input.mouseDX * sens;
      this.pitch = clamp(this.pitch + input.mouseDY * sens, -0.6, 1.25);
    }
    let want = 3.6, height = 1.55, follow = 22, side = 0.45, fovT = 58;
    if (aiming && !vehicle) { want = 1.75; side = 0.62; height = 1.52; follow = 30; fovT = 44; }
    if (vehicle) {
      const sp = Math.abs(vehicle.vf);
      want = 7.2 + Math.min(sp, 45) * 0.06;
      height = 1.9; follow = 14; side = 0;
      if (now - input.lastMouse > 1.3 && sp > 1.5) {
        this.yaw = dampAngle(this.yaw, vehicle.heading, 2.5, dt);
        this.pitch = damp(this.pitch, 0.16, 1.5, dt);
      }
      this.shake = Math.max(this.shake, Math.min(vehicle.impact * 0.025, 0.5));
      vehicle.impact = 0;
    }
    this.dist = damp(this.dist, want, aiming ? 12 : 3, dt);
    this.side = damp(this.side ?? side, side, 10, dt);
    side = this.side;
    // over-the-shoulder offset on foot
    const sx = -Math.cos(this.yaw) * side, sz = Math.sin(this.yaw) * side;
    const tx = target.x + sx, ty = (vehicle ? vehicle.y : target.y) + height, tz = target.z + sz;
    if (!this.init) { this.focus.set(tx, ty, tz); this.init = true; }
    else {
      this.focus.x = damp(this.focus.x, tx, follow, dt);
      this.focus.y = damp(this.focus.y, ty, follow * 0.6, dt);
      this.focus.z = damp(this.focus.z, tz, follow, dt);
    }
    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    const d = this.dir.set(Math.sin(this.yaw) * cp, -sp, Math.cos(this.yaw) * cp);

    let free = this.dist;
    for (let t = 0.6; t <= this.dist; t += 0.35) {
      if (pointBlocked(this.focus.x - d.x * t, this.focus.y - d.y * t, this.focus.z - d.z * t, 0.35)) {
        free = Math.max(0.6, t - 0.45);
        break;
      }
    }
    this.colDist = free < this.colDist ? free : damp(this.colDist, free, 4, dt);

    const cam = this.camera;
    cam.position.set(this.focus.x - d.x * this.colDist, this.focus.y - d.y * this.colDist, this.focus.z - d.z * this.colDist);
    cam.position.y = Math.max(cam.position.y, groundHeight(cam.position.x, cam.position.z) + 0.3);
    if (this.shake > 0.001) {
      cam.position.x += (Math.random() - 0.5) * this.shake;
      cam.position.y += (Math.random() - 0.5) * this.shake;
      cam.position.z += (Math.random() - 0.5) * this.shake;
      this.shake = damp(this.shake, 0, 7, dt);
    }
    cam.lookAt(this.focus);
    const fov = vehicle ? 60 + Math.min(Math.abs(vehicle.vf), 50) * 0.3 : fovT;
    if (Math.abs(cam.fov - fov) > 0.05) {
      cam.fov = damp(cam.fov, fov, aiming ? 10 : 3, dt);
      cam.updateProjectionMatrix();
    }
  }
}
