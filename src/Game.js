import * as THREE from 'three';
import { Player } from './entities/Player.js';
import { Traffic } from './ai/Traffic.js';
import { Pedestrians } from './ai/Pedestrians.js';
import { CameraRig } from './core/CameraRig.js';
import { collideCircle, groundHeight } from './physics/Collision.js';
import { Vehicle } from './entities/Vehicle.js';
import { PARK_OFF } from './world/CityGen.js';

/** Gameplay layer: owns the player, vehicles, pedestrians and the camera. */
export class Game {
  constructor({ scene, camera, input, audio, characters, streamer }) {
    this.scene = scene;
    this.parked = streamer.parked;
    this.camera = camera;
    this.input = input;
    this.audio = audio;
    this.player = new Player(scene, characters);
    this.traffic = new Traffic(scene);
    this.peds = new Pedestrians(scene, characters);
    this.rig = new CameraRig(camera);
    this.rig.yaw = this.player.yaw;
    this.simTime = 0;
    this.prompt = '';
    this.obs = [];
    this.headlights = [0.62, -0.62].map(() => {
      const l = new THREE.SpotLight(0xf4f2ff, 0, 60, 0.36, 0.6, 1.7);
      scene.add(l, l.target);
      return l;
    });
  }

  get focus() { return this.player.vehicle ? this.player.vehicle.pos : this.player.pos; }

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

  preStep() {
    const inp = this.input, p = this.player;
    const near = p.vehicle ? null : this.traffic.nearest(p.pos, 3.6);
    const spot = p.vehicle || near ? null : this.parked.nearest(p.pos.x, p.pos.z, 3.4);
    if (inp.hit('KeyF')) {
      if (p.vehicle) this.exitVehicle();
      else if (near) this.enterVehicle(near);
      else if (spot) this.enterVehicle(this.activateParked(spot));
    }
    if (p.vehicle) {
      const c = p.vehicle.controls;
      const k = (a, b) => inp.key(a) || inp.key(b);
      c.throttle = k('KeyW', 'ArrowUp') ? 1 : 0;
      c.brake = k('KeyS', 'ArrowDown') ? 1 : 0;
      c.steer = (k('KeyD', 'ArrowRight') ? 1 : 0) - (k('KeyA', 'ArrowLeft') ? 1 : 0);
      c.handbrake = inp.key('Space');
    }
    this.prompt = !p.vehicle && (near || spot) ? 'Press <b>F</b> to get in' : '';
  }

  enterVehicle(v) {
    if (v.mode === 'ai') {
      const lx = Math.cos(v.heading), lz = -Math.sin(v.heading);
      this.peds.spawnDriver(v.pos.x + lx * 1.8, v.pos.z + lz * 1.8);
      this.traffic.convert(v);
    }
    v.isPlayer = true;
    v.keep = true;
    v.controls.handbrake = false;
    this.player.vehicle = v;
    this.player.vel.set(0, 0, 0);
  }

  exitVehicle() {
    const p = this.player, v = p.vehicle;
    if (Math.abs(v.vf) > 7) return;
    const lx = Math.cos(v.heading), lz = -Math.sin(v.heading);
    p.pos.set(v.pos.x + lx * 1.9, 0, v.pos.z + lz * 1.9);
    collideCircle(p.pos, p.radius);
    p.pos.y = groundHeight(p.pos.x, p.pos.z);
    p.yaw = v.heading;
    v.isPlayer = false;
    v.keep = false;
    Object.assign(v.controls, { throttle: 0, brake: 0, steer: 0, handbrake: true });
    p.vehicle = null;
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
    if (!p.vehicle) p.step(h, this.input, this.rig.yaw);
    for (const c of cars) if (c.mode === 'physics') c.physics(h);
    this.traffic.resolveCollisions(this.audio);
    this.peds.step(h, this.simTime, cars, p, this.audio);
    if (p.vehicle) p.pos.copy(p.vehicle.pos);
    else this.pushPlayerFromCars(cars);
  }

  pushPlayerFromCars(cars) {
    const p = this.player;
    for (const c of cars) {
      const dx = p.pos.x - c.pos.x, dz = p.pos.z - c.pos.z;
      if (dx * dx + dz * dz > (c.spec.len / 2 + 1.5) ** 2) continue;
      const s = Math.sin(c.heading), co = Math.cos(c.heading);
      for (const e of c.offsets) {
        const cx = c.pos.x + s * e, cz = c.pos.z + co * e;
        const ex = p.pos.x - cx, ez = p.pos.z - cz, d = Math.hypot(ex, ez), min = c.radius + p.radius;
        if (d < min && d > 1e-4) { p.pos.x += (ex / d) * (min - d); p.pos.z += (ez / d) * (min - d); }
      }
    }
  }

  postStep(dt, night) {
    const p = this.player, cam = this.camera.position;
    for (const c of this.traffic.cars) c.sync(dt, cam);
    p.sync(dt);
    this.peds.render(dt, cam);
    this.rig.update(dt, this.input, this.focus, p.vehicle);

    const v = p.vehicle;
    this.headlights.forEach((l, k) => {
      if (v && night > 0.05) {
        const s = Math.sin(v.heading), c = Math.cos(v.heading), side = k === 0 ? 0.62 : -0.62;
        const ox = -c * -side, oz = s * -side;  // left/right of the bonnet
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
