/**
 * Damage model: bullets, vehicle fires, explosions (with chain reactions),
 * pedestrian panic, and player health.
 */
export class Combat {
  constructor(game, effects, audio) {
    this.game = game;
    this.fx = effects;
    this.audio = audio;
    this.kills = 0;
    this.events = [];   // recent combat events for other systems (wanted level, missions)
  }

  emit(type, data) { this.events.push({ type, ...data }); }

  /** A bullet landed. Returns true when it hit something that can take damage. */
  hit(h, dmg, dir, from) {
    const g = this.game;
    switch (h.kind) {
      case 'ped': this.damagePed(h.ref, dmg, dir); return true;
      case 'car': this.damageCar(h.ref, dmg); return true;
      case 'parked': this.damageCar(g.activateParked(h.ref), dmg); return true;
      case 'player': this.damagePlayer(dmg); return true;
      case 'cop': g.police.damageCop(h.ref, dmg, dir); return true;
      default: return false;
    }
  }

  damagePed(ped, dmg, dir) {
    if (ped.state === 'dead') return;
    ped.health -= dmg;
    if (ped.health <= 0) {
      this.game.peds.kill(ped, dir.x * 2.5, 1.2, dir.z * 2.5);
      this.kills++;
      this.emit('kill', { x: ped.pos.x, z: ped.pos.z });
    } else {
      this.game.peds.panic(this.game.player.pos, 1, ped);
    }
    this.emit('assault', { x: ped.pos.x, z: ped.pos.z });
  }

  damageCar(v, dmg) {
    if (!v || v.burnt) return;
    v.health -= dmg;
    if (v.mode === 'ai' && v.health < v.maxHealth * 0.6) this.game.traffic.convert(v);
    this.emit('vandalism', { x: v.pos.x, z: v.pos.z });
  }

  damagePlayer(dmg) {
    const p = this.game.player;
    if (p.dead || p.invulnerable > 0) return;
    // armour soaks up most of the damage until it runs out
    if (p.armor > 0) {
      const soak = Math.min(p.armor, dmg * 0.7);
      p.armor -= soak;
      dmg -= soak;
    }
    p.health -= dmg;
    this.game.hurtFlash = 1;
    if (p.health <= 0) this.game.killPlayer();
  }

  /** Loud event: nearby pedestrians flee. */
  noise(pos, radius) {
    this.game.peds.panic(pos, radius);
    this.emit('gunfire', { x: pos.x, z: pos.z });
  }

  explode(x, y, z, scale = 1, source = null) {
    const g = this.game, R = 9 * scale;
    this.fx.explosion(x, y, z, scale);
    this.audio?.explosion(Math.hypot(x - g.camera.position.x, z - g.camera.position.z));
    g.rig.shake = Math.max(g.rig.shake, 1.4 * scale * Math.max(0.2, 1 - Math.hypot(x - g.camera.position.x, z - g.camera.position.z) / 80));
    this.emit('explosion', { x, z });
    for (const ped of g.peds.list) {
      const dx = ped.pos.x - x, dz = ped.pos.z - z, d = Math.hypot(dx, dz);
      if (d < R && ped.state !== 'dead') {
        const k = (1 - d / R) * 9 + 3;
        g.peds.kill(ped, (dx / (d || 1)) * k, 4 + k * 0.5, (dz / (d || 1)) * k);
        this.kills++;
      }
    }
    g.peds.panic({ x, z }, 60);
    for (const c of g.police.cops) {
      const d = Math.hypot(c.pos.x - x, c.pos.z - z);
      if (d < R) g.police.damageCop(c, 200, { x: (c.pos.x - x) / (d || 1), z: (c.pos.z - z) / (d || 1) });
    }
    for (const v of g.traffic.cars) {
      if (v === source) continue;
      const dx = v.pos.x - x, dz = v.pos.z - z, d = Math.hypot(dx, dz);
      if (d > R + 2) continue;
      const k = 1 - Math.min(1, d / (R + 2));
      g.traffic.convert(v);
      v.vel.x += (dx / (d || 1)) * k * 12;
      v.vel.z += (dz / (d || 1)) * k * 12;
      v.vy = Math.max(v.vy || 0, k * 7);
      if (!v.burnt) v.health -= 120 * k;
    }
    for (const s of g.parked.within(x, z, R)) {
      const v = g.activateParked(s);
      const dx = v.pos.x - x, dz = v.pos.z - z, d = Math.hypot(dx, dz);
      const k = 1 - Math.min(1, d / R);
      v.vel.x += (dx / (d || 1)) * k * 8; v.vel.z += (dz / (d || 1)) * k * 8;
      v.vy = k * 6;
      v.health -= 120 * k;
    }
    const p = g.player, pd = Math.hypot(p.pos.x - x, p.pos.z - z);
    if (pd < R * 1.4) this.damagePlayer(Math.round(130 * (1 - pd / (R * 1.4))));
  }

  update(dt) {
    const g = this.game;
    for (const v of g.traffic.cars) {
      if (v.burnt) {
        if (v.burnTime > 0) {
          v.burnTime -= dt;
          this.fx.burn(v.pos.x, v.y + 0.8, v.pos.z, dt, Math.min(1, v.burnTime / 4));
        }
        continue;
      }
      const sh = Math.sin(v.heading), ch = Math.cos(v.heading);
      const hx = v.pos.x + sh * (v.spec.len / 2 - 0.9), hz = v.pos.z + ch * (v.spec.len / 2 - 0.9);
      const frac = v.health / v.maxHealth;
      if (frac < 0.45 && frac > 0) this.fx.engineSmoke(hx, v.y + 1.1, hz, dt, frac < 0.22);
      if (v.health <= 0) {
        if (!v.onFire) {
          v.onFire = 2.5;   // seconds of fire before it goes up
          if (v.isPlayer) g.toast('Your vehicle is on fire, get out!');
        }
        v.onFire -= dt;
        this.fx.burn(hx, v.y + 0.9, hz, dt, 0.6);
        if (v.onFire <= 0) {
          v.setBurnt();
          v.burnTime = 14;
          if (v.isPlayer) { g.exitVehicle(true); }
          this.explode(v.pos.x, v.y + 0.5, v.pos.z, v.typeName === 'bus' ? 1.4 : 1, v);
        }
      }
    }
  }
}
