import * as THREE from 'three';
import { sidewalkPoint, roadPoint, placeName } from './Places.js';
import { CELL } from '../world/CityGen.js';

/**
 * Mission system. Yellow contact markers appear around the city; step into one to
 * start a job. Each mission is a small state machine that sets the objective text,
 * the timer, map blips and world markers, and ends in PASSED (cash) or FAILED.
 */
const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const dist2 = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const roundTo = (v, n) => Math.round(v / n) * n;

class Mission {
  constructor(m) { this.m = m; this.g = m.game; this.markers = []; this.blips = []; this.timer = null; this.objective = ''; }
  marker(kind, x, z, r, h) { const k = this.m.markers.add(kind, x, z, r, h); this.markers.push(k); return k; }
  clearMarkers() { for (const k of this.markers) k.remove(); this.markers = []; }
  cleanup() { this.clearMarkers(); }
  get player() { return this.g.player; }
  /** Common: on-foot players must find a car first. Returns true while waiting. */
  needCar() {
    if (this.player.vehicle && !this.player.vehicle.disabled) return false;
    this.objective = 'Get a <b>vehicle</b>. Any car will do: press F next to one.';
    this.blips = [];
    return true;
  }
}

class Delivery extends Mission {
  static title = 'Hot Wheels';
  static intro = 'A buyer is waiting. Grab a car and get it to the garage without wrecking it.';
  start() { this.step = 0; }
  update(dt) {
    if (this.step === 0) {
      if (this.needCar()) return;
      const f = this.g.focus;
      this.dest = roadPoint(f.x, f.z, 350, 600);
      this.dropMarker = this.marker('dest', this.dest.x, this.dest.z, 3, 2.5);
      this.timer = dist2(f, this.dest) / 11 + 30;
      this.reward = roundTo(400 + dist2(f, this.dest) * 2, 50);
      this.step = 1;
    }
    const v = this.player.vehicle;
    if (v && v.burnt) return this.m.fail('The car was destroyed.');
    this.timer -= dt;
    if (this.timer <= 0) return this.m.fail('The buyer gave up waiting.');
    this.blips = [{ x: this.dest.x, z: this.dest.z, color: '#3aa8ff' }];
    if (!v) { this.objective = 'Get back in a <b>vehicle</b>.'; return; }
    this.objective = `Deliver the car to the <b>drop-off</b>. Condition: ${Math.max(0, Math.round((v.health / v.maxHealth) * 100))}%`;
    if (dist2(v.pos, this.dest) < 6 && Math.abs(v.vf) < 6) {
      if (v.health < v.maxHealth * 0.25) return this.m.fail('The buyer won\'t take that wreck.');
      const condition = v.health / v.maxHealth;
      this.m.pass(roundTo(this.reward * (0.5 + condition * 0.5), 10));
    }
  }
}

class Taxi extends Mission {
  static title = 'Fare Game';
  static intro = 'Someone needs a ride across town. Pick them up and drive fast; tips depend on it.';
  start() { this.step = 0; }
  update(dt) {
    const f = this.g.focus;
    if (this.step === 0) {
      if (this.needCar()) return;
      const p = sidewalkPoint(f.x, f.z, 120, 220);
      this.pick = p;
      this.client = this.g.peds.makePed(p.x, p.z, { kind: 'michelle', tint: new THREE.Color('#d8b84a') });
      this.client.state = 'idle'; this.client.anim = 0; this.client.keep = true; this.client.pos.y = 0.15;
      this.pickMarker = this.marker('dest', p.x, p.z, 2.2, 2.2);
      this.step = 1;
      this.timer = null;
    }
    if (this.step === 1) {
      const c = this.client;
      if (c.state === 'dead') return this.m.fail('The client is dead.');
      this.blips = [{ x: c.pos.x, z: c.pos.z, color: '#3aa8ff' }];
      const v = this.player.vehicle;
      if (!v) { this.objective = 'Get back in a <b>vehicle</b>.'; return; }
      this.objective = 'Pick up the <b>client</b>. Stop right next to them.';
      // face the car while waiting
      c.yaw = Math.atan2(v.pos.x - c.pos.x, v.pos.z - c.pos.z);
      if (dist2(v.pos, c.pos) < 7 && Math.abs(v.vf) < 2.5) {
        this.g.peds.remove(this.g.peds.list.indexOf(c));
        this.clearMarkers();
        this.place = placeName();
        this.dest = roadPoint(f.x, f.z, 320, 520);
        this.marker('dest', this.dest.x, this.dest.z, 3, 2.5);
        const d = dist2(f, this.dest);
        this.timer = d / 12 + 25;
        this.total = this.timer;
        this.reward = roundTo(250 + d * 1.6, 10);
        this.g.toast(`Client: "To <b>${this.place}</b>, and step on it!"`, 4);
        this.step = 2;
      }
      return;
    }
    const v = this.player.vehicle;
    this.timer -= dt;
    if (this.timer <= 0) return this.m.fail('The client jumped out. Too slow.');
    if (!v) return this.m.fail('You abandoned the client.');
    this.blips = [{ x: this.dest.x, z: this.dest.z, color: '#3aa8ff' }];
    this.objective = `Take the client to <b>${this.place}</b>.`;
    if (dist2(v.pos, this.dest) < 7 && Math.abs(v.vf) < 5) {
      const tip = Math.round((this.timer / this.total) * this.reward * 0.6);
      this.m.pass(this.reward + tip, tip > 0 ? `Tip: $${tip}` : '');
    }
  }
}

class Hit extends Mission {
  static title = 'Loose Ends';
  static intro = 'A man in a yellow jacket knows too much. Find him and make sure he stops talking.';
  start() {
    const f = this.g.focus;
    const p = sidewalkPoint(f.x, f.z, 150, 280);
    this.target = this.g.peds.makePed(p.x, p.z, { kind: 'michelle', tint: new THREE.Color('#e8c020') });
    this.target.keep = true;
    this.target.health = 140;
    this.target.i = Math.floor(p.x / CELL); this.target.j = Math.floor(p.z / CELL);
    this.g.peds.joinPerimeter(this.target);
    this.arrow = this.marker('target', p.x, p.z);
    this.timer = 180;
  }
  update(dt) {
    const t = this.target;
    this.timer -= dt;
    if (t.state === 'dead') return this.m.pass(2000, 'Expect the police to be interested.');
    if (this.timer <= 0) return this.m.fail('The target slipped away.');
    if (!this.g.peds.list.includes(t) || dist2(t.pos, this.g.focus) > 500) return this.m.fail('The target got away.');
    this.arrow.set(t.pos.x, t.pos.y, t.pos.z);
    this.blips = [{ x: t.pos.x, z: t.pos.z, color: '#ff3a3a' }];
    const d = dist2(t.pos, this.g.focus);
    if (d < 30 && !this.spooked) { this.spooked = true; this.g.peds.panic(this.g.focus, 1, t); this.g.toast('The target spotted you and is running!'); }
    if (this.spooked && t.flee < 2 && t.state === 'walk') this.g.peds.panic(this.g.focus, 1, t);
    this.objective = 'Eliminate the <b>target</b> in the yellow jacket.';
  }
  cleanup() { super.cleanup(); if (this.target) this.target.keep = false; }
}

class Wreck extends Mission {
  static title = 'Insurance Job';
  static intro = 'A client wants a certain car to have an "accident". Make it burn.';
  start() {
    const f = this.g.focus;
    const cands = this.g.traffic.cars.filter((c) => c.mode === 'ai' && c.typeName !== 'bus' && dist2(c.pos, f) > 80 && dist2(c.pos, f) < 300);
    this.car = cands[Math.floor(Math.random() * cands.length)] || this.g.traffic.cars.find((c) => c.mode === 'ai');
    if (!this.car) return this.m.fail('No target found.');
    this.car.keep = true;
    this.car.ai && (this.car.ai.cruise += 3);
    this.arrow = this.marker('target', this.car.pos.x, this.car.pos.z);
    this.timer = 240;
  }
  update(dt) {
    const c = this.car;
    if (!c) return;
    this.timer -= dt;
    if (c.burnt) return this.m.pass(1500);
    if (this.timer <= 0) return this.m.fail('Out of time.');
    if (!this.g.traffic.cars.includes(c)) return this.m.fail('The car got away.');
    this.arrow.set(c.pos.x, c.y + c.height - 1.5, c.pos.z);
    this.blips = [{ x: c.pos.x, z: c.pos.z, color: '#ff3a3a' }];
    this.objective = 'Destroy the marked <b>vehicle</b>.';
  }
  cleanup() { super.cleanup(); if (this.car) this.car.keep = false; }
}

class Race extends Mission {
  static title = 'Street Race';
  static intro = 'Checkpoints across the city against the clock. Don\'t stop for red lights.';
  start() { this.step = 0; }
  update(dt) {
    if (this.step === 0) {
      if (this.needCar()) return;
      // random walk over the road grid without backtracking
      const f = this.g.focus;
      let nx = Math.round(f.x / CELL), nz = Math.round(f.z / CELL), pd = null;
      this.points = [];
      let total = 0, px = f.x, pz = f.z;
      for (let k = 0; k < 7; k++) {
        const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]].filter((d) => !pd || d[0] !== -pd[0] || d[1] !== -pd[1]);
        const d = dirs[Math.floor(Math.random() * dirs.length)];
        const steps = 1 + Math.floor(Math.random() * 2);
        nx += d[0] * steps; nz += d[1] * steps; pd = d;
        const p = { x: nx * CELL, z: nz * CELL };
        total += Math.hypot(p.x - px, p.z - pz); px = p.x; pz = p.z;
        this.points.push(p);
      }
      this.idx = 0;
      this.timer = total / 15 + 12;
      this.cur = this.marker('check', this.points[0].x, this.points[0].z, 6, 3.5);
      this.step = 1;
      this.g.toast('Go go go!');
    }
    this.timer -= dt;
    if (this.timer <= 0) return this.m.fail('Out of time.');
    const v = this.player.vehicle;
    if (!v) { this.objective = 'Get back in a <b>vehicle</b>!'; }
    else this.objective = `Checkpoint <b>${this.idx + 1} / ${this.points.length}</b>`;
    const p = this.points[this.idx];
    this.blips = [{ x: p.x, z: p.z, color: '#ffd23a', label: String(this.idx + 1) }];
    if (v && dist2(v.pos, p) < 9) {
      this.g.audio?.sting('pickup');
      this.idx++;
      this.cur.remove();
      this.markers = [];
      if (this.idx >= this.points.length) return this.m.pass(roundTo(900 + this.timer * 30, 10), `${Math.round(this.timer)}s to spare`);
      this.cur = this.marker('check', this.points[this.idx].x, this.points[this.idx].z, 6, 3.5);
    }
  }
}

const TYPES = [Delivery, Taxi, Hit, Wreck, Race];

export class Missions {
  constructor(game, markers) {
    this.game = game;
    this.markers = markers;
    this.contacts = [];
    this.active = null;
    this.result = null;
    this.passed = 0;
    this.cooldown = 3;
  }

  get objective() { return this.active ? this.active.objective : ''; }
  get timerText() { return this.active && this.active.timer != null ? fmt(Math.max(0, this.active.timer)) : ''; }
  get blips() {
    if (this.active) return this.active.blips;
    return this.contacts.map((c) => ({ x: c.x, z: c.z, color: '#ffc83a', shape: 'square', label: c.type.title[0] }));
  }

  spawnContacts() {
    const f = this.game.focus;
    while (this.contacts.length < 3) {
      const used = new Set(this.contacts.map((c) => c.type));
      const free = TYPES.filter((t) => !used.has(t));
      const type = free[Math.floor(Math.random() * free.length)];
      const p = sidewalkPoint(f.x, f.z, 90, 260);
      this.contacts.push({ type, x: p.x, z: p.z, marker: this.markers.add('contact', p.x, p.z, 1.3, 2.2) });
    }
  }

  start(contact) {
    for (const c of this.contacts) c.marker.remove();
    this.contacts = [];
    const M = contact.type;
    this.active = new M(this);
    this.game.big = { title: M.title, sub: '', kind: 'intro' };
    this.bigTimer = 2.5;
    this.game.toast(M.intro, 7);
    this.active.start();
  }

  pass(reward, note = '') {
    const g = this.game;
    g.money += reward;
    this.passed++;
    g.big = { title: 'Mission passed', sub: `+ $${reward.toLocaleString('en-US')}${note ? '   ·   ' + note : ''}`, kind: 'passed' };
    this.bigTimer = 4.5;
    g.audio?.sting('pass');
    this.end();
    g.save?.();
  }

  fail(reason) {
    const g = this.game;
    g.big = { title: 'Mission failed', sub: reason, kind: 'wasted' };
    this.bigTimer = 4;
    g.audio?.sting('fail');
    this.end();
  }

  end() {
    this.active?.cleanup();
    this.active = null;
    this.cooldown = 6;
  }

  update(dt) {
    const g = this.game;
    if (this.bigTimer > 0) { this.bigTimer -= dt; if (this.bigTimer <= 0) g.big = null; }
    if (g.player.dead) { if (this.active) this.fail(g.deathText === 'BUSTED' ? 'You were busted.' : 'You died.'); return; }
    if (this.active) { this.active.update(dt); return; }
    // contacts: drop far ones, refill, and start one when the player walks/drives in
    this.cooldown -= dt;
    const f = g.focus;
    this.contacts = this.contacts.filter((c) => {
      if (dist2(c, f) > 450) { c.marker.remove(); return false; }
      return true;
    });
    if (this.cooldown <= 0) this.spawnContacts();
    for (const c of this.contacts) {
      if (dist2(c, f) < (g.player.vehicle ? 3.2 : 1.6)) { this.start(c); break; }
    }
  }
}
