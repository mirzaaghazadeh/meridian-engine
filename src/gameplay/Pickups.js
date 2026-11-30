import * as THREE from 'three';
import { CELL, WALK_OFF } from '../world/CityGen.js';
import { hash2 } from '../core/math.js';
import { WEAPONS } from './Weapons.js';

/**
 * Pickups: health, armour, ammo and cash. Some blocks always have one at the same
 * corner (deterministic per cell, respawns a few minutes after you take it), and
 * pedestrians sometimes drop cash when they go down.
 */
const KINDS = ['health', 'health', 'armor', 'ammo', 'ammo', 'ammo', 'cash'];

function model(kind) {
  const g = new THREE.Group();
  const glow = (hex, k = 2.5) => new THREE.MeshStandardMaterial({ color: hex, emissive: hex, emissiveIntensity: k, roughness: 0.4 });
  if (kind === 'health') {
    const m = glow(0x2fd14a);
    g.add(new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.16, 0.16), m), new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.5, 0.16), m));
  } else if (kind === 'armor') {
    const s = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.2, 0.42, 6), glow(0x2f7ad8));
    s.scale.z = 0.4;
    g.add(s);
  } else if (kind === 'ammo') {
    g.add(new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.26, 0.26), new THREE.MeshStandardMaterial({ color: 0x4a5230, roughness: 0.6 })));
    const band = new THREE.Mesh(new THREE.BoxGeometry(0.43, 0.06, 0.27), glow(0xffb020));
    g.add(band);
  } else {
    const m = glow(0x7fd36e, 1.4);
    for (let k = 0; k < 3; k++) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.04, 0.16), m);
      b.position.y = k * 0.045; b.rotation.y = k * 0.3;
      g.add(b);
    }
  }
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  return g;
}

export class Pickups {
  constructor(game) {
    this.game = game;
    this.taken = new Map();   // id -> sim time when it respawns
    this.live = new Map();    // id -> { kind, x, z, mesh, amount, ttl }
    this.drops = 0;
    this.t = 0;
  }

  cellPickup(i, j) {
    if (hash2(i, j, 41) > 0.33) return null;
    const kind = KINDS[Math.floor(hash2(i, j, 42) * KINDS.length)];
    const e = Math.floor(hash2(i, j, 43) * 4), lo = WALK_OFF + 0.8, hi = CELL - lo;
    const t = 30 + hash2(i, j, 44) * 40;
    const lx = e < 2 ? t : e === 2 ? lo : hi, lz = e === 0 ? lo : e === 1 ? hi : t;
    return { id: `c${i},${j}`, kind, x: i * CELL + lx, z: j * CELL + lz, amount: kind === 'cash' ? 100 + Math.floor(hash2(i, j, 45) * 4) * 50 : 0 };
  }

  spawn(p, ttl = Infinity) {
    const mesh = model(p.kind);
    mesh.position.set(p.x, 0.9, p.z);
    this.game.scene.add(mesh);
    this.live.set(p.id, { ...p, mesh, ttl });
  }

  /** Cash dropped by a pedestrian. */
  drop(x, z, amount) {
    this.spawn({ id: `d${this.drops++}`, kind: 'cash', x, z, amount }, 40);
  }

  collect(p) {
    const g = this.game, pl = g.player, W = g.weapons;
    switch (p.kind) {
      case 'health':
        if (pl.health >= 100) return false;
        pl.health = Math.min(100, pl.health + 50); g.toast('<b>+50</b> health'); break;
      case 'armor':
        if (pl.armor >= 100) return false;
        pl.armor = 100; g.toast('Body <b>armour</b>'); break;
      case 'ammo': {
        // ammo for the current gun, or a random one when unarmed
        const k = W.current || 1 + Math.floor(Math.random() * (WEAPONS.length - 1));
        const w = WEAPONS[k];
        W.ammo[k].reserve += w.mag * 2;
        g.toast(`<b>${w.name}</b> ammo +${w.mag * 2}`);
        break;
      }
      default:
        g.money += p.amount; g.toast(`<b>$${p.amount}</b>`, 1.5);
    }
    g.audio?.sting(p.kind === 'cash' ? 'cash' : 'pickup');
    return true;
  }

  update(dt) {
    const g = this.game, f = g.focus;
    this.t += dt;
    const ci = Math.floor(f.x / CELL), cj = Math.floor(f.z / CELL);
    // keep fixed pickups alive in the 5x5 cells around the player
    const want = new Set();
    for (let i = ci - 2; i <= ci + 2; i++) for (let j = cj - 2; j <= cj + 2; j++) {
      const p = this.cellPickup(i, j);
      if (!p) continue;
      want.add(p.id);
      if (!this.live.has(p.id) && (this.taken.get(p.id) ?? 0) <= this.t) this.spawn(p);
    }
    const pl = g.player, reach = pl.vehicle ? 2.6 : 1.3;
    for (const [id, p] of this.live) {
      p.ttl -= dt;
      const isCell = id[0] === 'c';
      if ((isCell && !want.has(id)) || p.ttl <= 0) { this.remove(id); continue; }
      p.mesh.rotation.y += dt * 2;
      p.mesh.position.y = 0.9 + Math.sin(this.t * 2.5 + p.x) * 0.12;
      if (!pl.dead && Math.hypot(p.x - f.x, p.z - f.z) < reach && this.collect(p)) {
        this.remove(id);
        if (isCell) this.taken.set(id, this.t + 180);
      }
    }
  }

  remove(id) {
    const p = this.live.get(id);
    if (!p) return;
    this.game.scene.remove(p.mesh);
    p.mesh.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } });
    this.live.delete(id);
  }

  get blips() {
    const out = [];
    for (const p of this.live.values()) {
      if (p.kind === 'cash' && p.id[0] === 'd') continue;
      out.push({ x: p.x, z: p.z, color: p.kind === 'health' ? '#2fd14a' : p.kind === 'armor' ? '#2f7ad8' : p.kind === 'ammo' ? '#ffb020' : '#7fd36e', size: 5 });
    }
    return out;
  }
}
