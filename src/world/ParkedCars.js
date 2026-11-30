import * as THREE from 'three';
import { geometryFor, TYPES } from '../entities/Vehicle.js';
import { mats } from './Materials.js';
import { CELL, PARK_TYPES, claimedSpots, getCell } from './CityGen.js';

const _m = new THREE.Matrix4(), _w = new THREE.Matrix4(), _c = new THREE.Color();

/** Instance pool with per-instance colour and keyed slot recycling. */
class Pool {
  constructor(scene, geo, mat, cap, shadow = true) {
    this.cap = cap;
    this.mesh = new THREE.InstancedMesh(geo, mat, cap);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = shadow;
    this.mesh.receiveShadow = true;
    this.keys = [];
    this.index = new Map();
    this.colored = false;
    scene.add(this.mesh);
  }
  add(key, matrix, color) {
    if (this.index.has(key) || this.mesh.count >= this.cap) return;
    const i = this.mesh.count++;
    this.mesh.setMatrixAt(i, matrix);
    if (color) { this.mesh.setColorAt(i, color); this.colored = true; this.mesh.instanceColor.needsUpdate = true; }
    this.keys[i] = key;
    this.index.set(key, i);
    this.mesh.instanceMatrix.needsUpdate = true;
  }
  remove(key) {
    const i = this.index.get(key);
    if (i === undefined) return;
    const last = --this.mesh.count;
    if (i !== last) {
      this.mesh.getMatrixAt(last, _m);
      this.mesh.setMatrixAt(i, _m);
      if (this.colored) { this.mesh.getColorAt(last, _c); this.mesh.setColorAt(i, _c); this.mesh.instanceColor.needsUpdate = true; }
      const lk = this.keys[last];
      this.keys[i] = lk;
      this.index.set(lk, i);
    }
    this.index.delete(key);
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

/**
 * Parked cars are "dummies": hundreds of them render through a few instanced
 * meshes and collide as static obstacles. The moment one matters (you steal it,
 * shoot it, or an explosion reaches it) it is swapped for a real simulated
 * Vehicle in the same spot, and the spot is marked as claimed.
 */
export class ParkedCars {
  constructor(scene) {
    this.pools = {};
    const paintMat = new THREE.MeshPhysicalMaterial({ color: 0xffffff, metalness: 0.55, roughness: 0.38, clearcoat: 1, clearcoatRoughness: 0.04 });
    for (const type of new Set(PARK_TYPES)) {
      const g = geometryFor(type);
      this.pools[type] = {
        body: new Pool(scene, g.body, paintMat, 400),
        cabin: new Pool(scene, g.cabin, mats.carGlass, 400),
        trim: new Pool(scene, g.trim, mats.trim, 400),
        head: new Pool(scene, g.head, mats.headlight, 400, false),
        tail: new Pool(scene, g.tail, mats.taillight, 400, false),
        wheel: new Pool(scene, g.wheel, mats.wheel, 1600),
      };
    }
    this.count = 0;
  }

  addCell(cell) {
    for (const s of cell.parked) {
      if (claimedSpots.has(s.id)) continue;
      const P = this.pools[s.type], t = TYPES[s.type];
      _w.makeRotationY(s.h).setPosition(s.x, 0, s.z);
      _c.copy(mats.paints[s.paint].color);
      P.body.add(s.id, _w, _c);
      for (const part of ['cabin', 'trim', 'head', 'tail']) P[part].add(s.id, _w);
      const wheels = [[t.track, t.wf, 0], [-t.track, t.wf, Math.PI], [t.track, t.wr, 0], [-t.track, t.wr, Math.PI]];
      wheels.forEach(([x, z, ry], k) => {
        _m.makeRotationY(ry).setPosition(x, t.wheelR, z);
        P.wheel.add(s.id + '#' + k, _m.premultiply(_w));
      });
      this.count++;
    }
  }

  removeSpot(s) {
    const P = this.pools[s.type];
    if (!P.body.index.has(s.id)) return;
    for (const part of ['body', 'cabin', 'trim', 'head', 'tail']) P[part].remove(s.id);
    for (let k = 0; k < 4; k++) P.wheel.remove(s.id + '#' + k);
    this.count--;
  }

  removeCell(cell) { for (const s of cell.parked) this.removeSpot(s); }

  /** Mark a spot as taken and hide its dummy; the caller spawns the real vehicle. */
  claim(spot) {
    claimedSpots.add(spot.id);
    this.removeSpot(spot);
  }

  /** Nearest unclaimed parked car within maxD of (x, z). */
  nearest(x, z, maxD) {
    let best = null, bd = maxD * maxD;
    const i0 = Math.floor((x - maxD) / CELL), i1 = Math.floor((x + maxD) / CELL);
    const j0 = Math.floor((z - maxD) / CELL), j1 = Math.floor((z + maxD) / CELL);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      for (const s of getCell(i, j).parked) {
        if (claimedSpots.has(s.id)) continue;
        const d = (s.x - x) ** 2 + (s.z - z) ** 2;
        if (d < bd) { bd = d; best = s; }
      }
    }
    return best;
  }

  /** All unclaimed parked cars within radius r. */
  within(x, z, r) {
    const out = [];
    const i0 = Math.floor((x - r) / CELL), i1 = Math.floor((x + r) / CELL);
    const j0 = Math.floor((z - r) / CELL), j1 = Math.floor((z + r) / CELL);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      for (const s of getCell(i, j).parked) {
        if (!claimedSpots.has(s.id) && (s.x - x) ** 2 + (s.z - z) ** 2 < r * r) out.push(s);
      }
    }
    return out;
  }
}
