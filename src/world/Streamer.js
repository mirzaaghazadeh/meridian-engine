import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { CELL, ROAD_HALF, CURB_H, getCell } from './CityGen.js';
import { mats } from './Materials.js';
import { signalState } from './Signals.js';
import { buildPropsMesh, buildExtras } from './Props.js';
import { ParkedCars } from './ParkedCars.js';

const _m = new THREE.Matrix4();
const _c = new THREE.Color();
const _o = new THREE.Object3D();

/** One InstancedMesh shared by every loaded chunk; slots are recycled as chunks stream. */
class InstancePool {
  constructor(scene, geo, mat, cap) {
    this.cap = cap;
    this.mesh = new THREE.InstancedMesh(geo, mat, cap);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.keys = [];
    this.index = new Map();
    scene.add(this.mesh);
  }
  add(key, matrix) {
    if (this.index.has(key) || this.mesh.count >= this.cap) return;
    const i = this.mesh.count++;
    this.mesh.setMatrixAt(i, matrix);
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
      const lk = this.keys[last];
      this.keys[i] = lk;
      this.index.set(lk, i);
    }
    this.index.delete(key);
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

function crownGeometry() {
  const blobs = [[0, 5.0, 0, 1.9], [1.1, 4.4, 0.5, 1.45], [-1.0, 4.6, -0.6, 1.55], [0.2, 6.1, -0.2, 1.35], [-0.3, 4.1, 1.0, 1.35], [0.6, 5.4, -1.1, 1.3]];
  const parts = blobs.map(([x, y, z, r]) => {
    const g = new THREE.IcosahedronGeometry(r, 1);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const vx = p.getX(i), vy = p.getY(i), vz = p.getZ(i);
      const n = 1 + 0.16 * Math.sin(vx * 3.1 + vy * 1.7) * Math.sin(vz * 2.3 - vy * 2.9) + 0.07 * Math.sin(vx * 7.3 + vz * 5.1);
      p.setXYZ(i, vx * n + x, vy * n * 0.88 + y, vz * n + z);
    }
    return g;
  });
  const g = mergeVertices(mergeGeometries(parts), 1e-3);
  g.computeVertexNormals();
  return g;
}

/**
 * World streaming + level of detail, the heart of an open-world engine.
 *
 *  - Chunks (one city cell each) load inside `radius` cells of the player and unload
 *    beyond radius + hysteresis, so crossing a boundary never thrashes.
 *  - Building work is budgeted: at most `buildBudget` chunks and `detailBudget`
 *    detail sets per frame, nearest first, so streaming never causes a frame spike.
 *  - LOD 0 (near): trees, street lights, signals, fountains, shadow casting.
 *    LOD 1 (far): just the block and its buildings.
 *  - Ground slabs and curbs for all chunks share global instance pools (1 draw call each).
 */
export class Streamer {
  constructor(scene) {
    this.scene = scene;
    this.chunks = new Map();
    this.radius = 5.4;
    this.detailRadius = 2.2;
    this.shadowRadius = 2.6;
    this.extrasRadius = 3.6;
    this.buildBudget = 2;
    this.detailBudget = 2;
    this.extrasBudget = 1;
    this.stats = { loaded: 0, detailed: 0, extras: 0, pending: 0, parked: 0 };
    this.parked = new ParkedCars(scene);

    const inner = CELL - 2 * ROAD_HALF;
    const curbs = [
      new THREE.BoxGeometry(inner, 0.2, 0.28).translate(0, 0.1, inner / 2 - 0.14),
      new THREE.BoxGeometry(inner, 0.2, 0.28).translate(0, 0.1, -inner / 2 + 0.14),
      new THREE.BoxGeometry(0.28, 0.2, inner).translate(inner / 2 - 0.14, 0.1, 0),
      new THREE.BoxGeometry(0.28, 0.2, inner).translate(-inner / 2 + 0.14, 0.1, 0),
    ];
    const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
    this.G = {
      slab: new THREE.BoxGeometry(inner, CURB_H, inner).translate(0, CURB_H / 2, 0),
      lawn: new THREE.BoxGeometry(inner - 7, 0.04, inner - 7).translate(0, CURB_H + 0.02, 0),
      curb: mergeGeometries(curbs),
      box,
      trunk: new THREE.CylinderGeometry(0.14, 0.26, 4.4, 8).translate(0, 2.2, 0),
      crown: crownGeometry(),
      lampPole: mergeGeometries([
        new THREE.CylinderGeometry(0.07, 0.13, 8, 10).translate(0, 4, 0),
        new THREE.CylinderGeometry(0.05, 0.05, 2.3, 6).rotateX(Math.PI / 2).translate(0, 7.92, 1.1),
      ]),
      lampHead: new THREE.BoxGeometry(0.34, 0.1, 0.85).translate(0, 7.88, 2.15),
      pool: new THREE.CircleGeometry(9, 28).rotateX(-Math.PI / 2),
      sigFrame: mergeGeometries([
        new THREE.CylinderGeometry(0.11, 0.15, 6, 10).translate(0, 3, 0),
        new THREE.BoxGeometry(7, 0.14, 0.14).translate(-3.5, 5.8, 0),
        new THREE.BoxGeometry(0.14, 0.14, 7).translate(0, 5.8, -3.5),
        new THREE.BoxGeometry(0.36, 1.1, 0.36).translate(-6.6, 5.15, 0),
        new THREE.BoxGeometry(0.36, 1.1, 0.36).translate(0, 5.15, -6.6),
      ]),
      lens: new THREE.BoxGeometry(0.4, 0.26, 0.4),
      basin: new THREE.CylinderGeometry(5.2, 5.5, 0.7, 40).translate(0, 0.35, 0),
      water: new THREE.CylinderGeometry(4.85, 4.85, 0.06, 40).translate(0, 0.6, 0),
      pillar: new THREE.CylinderGeometry(0.45, 0.85, 2.8, 16).translate(0, 1.4, 0),
    };
    this.pools = {
      sidewalk: new InstancePool(scene, this.G.slab, mats.sidewalk, 200),
      grass: new InstancePool(scene, this.G.slab, mats.grass, 120),
      plaza: new InstancePool(scene, this.G.slab, mats.plaza, 120),
      lawn: new InstancePool(scene, this.G.lawn, mats.grass, 200),
      curb: new InstancePool(scene, this.G.curb, mats.concrete, 260),
    };
  }

  update(px, pz, unlimited = false) {
    const pi = px / CELL - 0.5, pj = pz / CELL - 0.5;
    const ci = Math.floor(px / CELL), cj = Math.floor(pz / CELL);

    for (const [k, ch] of this.chunks) {
      if (Math.hypot(ch.i - pi, ch.j - pj) > this.radius + 1.2) {
        this.unload(ch);
        this.chunks.delete(k);
      }
    }

    const R = Math.ceil(this.radius);
    const missing = [];
    for (let di = -R; di <= R; di++) for (let dj = -R; dj <= R; dj++) {
      const i = ci + di, j = cj + dj;
      const d = Math.hypot(i - pi, j - pj);
      if (d <= this.radius && !this.chunks.has(i + ',' + j)) missing.push({ i, j, d });
    }
    missing.sort((a, b) => a.d - b.d);
    const n = unlimited ? missing.length : Math.min(this.buildBudget, missing.length);
    for (let k = 0; k < n; k++) {
      const ch = this.build(missing[k].i, missing[k].j);
      this.chunks.set(ch.key, ch);
    }

    let built = 0, detailed = 0, ex = 0, exBuilt = 0;
    for (const ch of this.chunks.values()) {
      const d = Math.hypot(ch.i - pi, ch.j - pj);
      if (d <= this.detailRadius && !ch.detail && (unlimited || built < this.detailBudget)) { this.buildDetail(ch); built++; }
      else if (ch.detail && d > this.detailRadius + 0.8) this.removeDetail(ch);
      if (d <= this.extrasRadius && !ch.extras && (unlimited || exBuilt < this.extrasBudget)) { this.buildExtras(ch); exBuilt++; }
      else if (ch.extras && d > this.extrasRadius + 0.8) this.removeExtras(ch);
      if (ch.bmesh) ch.bmesh.castShadow = d <= this.shadowRadius;
      if (ch.detail) detailed++;
      if (ch.extras) ex++;
    }
    this.stats.loaded = this.chunks.size;
    this.stats.detailed = detailed;
    this.stats.extras = ex;
    this.stats.parked = this.parked.count;
    this.stats.pending = missing.length - n;
  }

  build(i, j) {
    const cell = getCell(i, j);
    const key = i + ',' + j;
    _m.makeTranslation(cell.x0 + CELL / 2, 0, cell.z0 + CELL / 2);
    const pool = cell.type === 'park' ? this.pools.grass : cell.type === 'plaza' ? this.pools.plaza : this.pools.sidewalk;
    pool.add(key, _m);
    this.pools.curb.add(key, _m);
    if (cell.type === 'city' && cell.density < 0.42) this.pools.lawn.add(key, _m);

    let bmesh = null;
    if (cell.boxes.length) {
      const n = cell.boxes.length;
      const geo = this.G.box.clone();
      const styles = new Float32Array(n);
      bmesh = new THREE.InstancedMesh(geo, mats.building, n);
      cell.boxes.forEach((b, k) => {
        _m.makeScale(b.w, b.h, b.d);
        _m.setPosition(b.x, b.y, b.z);
        bmesh.setMatrixAt(k, _m);
        bmesh.setColorAt(k, _c.set(b.color));
        styles[k] = b.style;
      });
      geo.setAttribute('aStyle', new THREE.InstancedBufferAttribute(styles, 1));
      bmesh.castShadow = true;
      bmesh.receiveShadow = true;
      this.scene.add(bmesh);
    }
    return { key, i, j, cell, pool, bmesh, detail: null, extras: null };
  }

  buildExtras(ch) {
    ch.extras = buildExtras(ch.cell);
    for (const m of ch.extras) this.scene.add(m);
  }

  removeExtras(ch) {
    if (!ch.extras) return;
    for (const m of ch.extras) { this.scene.remove(m); m.geometry.dispose(); }
    ch.extras = null;
  }

  buildDetail(ch) {
    const cell = ch.cell, G = this.G;
    const group = new THREE.Group();
    const disposables = [];
    const inst = (geo, mat, items, place, { shadow = true, color } = {}) => {
      const m = new THREE.InstancedMesh(geo, mat, items.length);
      items.forEach((it, k) => {
        _o.position.set(0, 0, 0); _o.rotation.set(0, 0, 0); _o.scale.set(1, 1, 1);
        place(it, _o);
        _o.updateMatrix();
        m.setMatrixAt(k, _o.matrix);
        if (color) m.setColorAt(k, _c.set(color(it)));
      });
      m.castShadow = shadow;
      m.receiveShadow = true;
      group.add(m);
      disposables.push(m);
      return m;
    };

    if (cell.trees.length) {
      const place = (t, o) => { o.position.set(t.x, CURB_H, t.z); o.rotation.y = t.r; o.scale.setScalar(t.s); };
      inst(G.trunk, mats.trunk, cell.trees, place);
      inst(G.crown, mats.leaf, cell.trees, place, { color: (t) => t.c });
    }
    if (cell.bushes.length) {
      inst(G.crown, mats.leaf, cell.bushes, (b, o) => { o.position.set(b.x, CURB_H - 2.7 * b.s, b.z); o.rotation.y = b.r; o.scale.setScalar(b.s); }, { color: (b) => b.c });
    }
    const geos = [];
    const props = buildPropsMesh(cell);
    if (props) { group.add(props); geos.push(props.geometry); }
    this.parked.addCell(cell);
    const lampPlace = (l, o) => { o.position.set(l.x, CURB_H, l.z); o.rotation.y = l.rot; };
    inst(G.lampPole, mats.metal, cell.lamps, lampPlace);
    inst(G.lampHead, mats.lampHead, cell.lamps, lampPlace, { shadow: false });
    inst(G.pool, mats.pool, cell.lamps, (l, o) => {
      o.position.set(l.x + Math.sin(l.rot) * 2.8, 0.02, l.z + Math.cos(l.rot) * 2.8);
    }, { shadow: false });

    // traffic signal at this cell's min-corner intersection
    const sx = cell.x0 + ROAD_HALF + 0.8, sz = cell.z0 + ROAD_HALF + 0.8;
    const frame = new THREE.Mesh(G.sigFrame, mats.metal);
    frame.position.set(sx, CURB_H, sz);
    frame.castShadow = true;
    const ns = new THREE.Mesh(G.lens, mats.sigRed);
    ns.position.set(sx - 6.6, CURB_H + 5.15, sz);
    const ew = new THREE.Mesh(G.lens, mats.sigRed);
    ew.position.set(sx, CURB_H + 5.15, sz - 6.6);
    group.add(frame, ns, ew);

    if (cell.fountain) {
      const { x, z } = cell.fountain;
      for (const [geo, mat] of [[G.basin, mats.concrete], [G.water, mats.water], [G.pillar, mats.concrete]]) {
        const m = new THREE.Mesh(geo, mat);
        m.position.set(x, CURB_H, z);
        m.castShadow = m.receiveShadow = true;
        group.add(m);
      }
    }
    this.scene.add(group);
    ch.detail = { group, disposables, geos, ns, ew };
  }

  removeDetail(ch) {
    if (!ch.detail) return;
    this.scene.remove(ch.detail.group);
    for (const m of ch.detail.disposables) m.dispose();
    for (const g of ch.detail.geos) g.dispose();
    this.parked.removeCell(ch.cell);
    ch.detail = null;
  }

  unload(ch) {
    this.removeDetail(ch);
    this.removeExtras(ch);
    ch.pool.remove(ch.key);
    this.pools.curb.remove(ch.key);
    this.pools.lawn.remove(ch.key);
    if (ch.bmesh) {
      this.scene.remove(ch.bmesh);
      ch.bmesh.geometry.dispose();
      ch.bmesh.dispose();
    }
  }

  updateSignals(t) {
    const OFF = { r: 0.35, y: 0, g: -0.35 };
    const MAT = { r: mats.sigRed, y: mats.sigYellow, g: mats.sigGreen };
    for (const ch of this.chunks.values()) {
      const d = ch.detail;
      if (!d) continue;
      const st = signalState(ch.i, ch.j, t);
      d.ns.material = MAT[st.ns]; d.ns.position.y = CURB_H + 5.15 + OFF[st.ns];
      d.ew.material = MAT[st.ew]; d.ew.position.y = CURB_H + 5.15 + OFF[st.ew];
    }
  }
}
