import { CELL, ROAD_HALF, getCell } from '../world/CityGen.js';

/** DOM overlay: clock, money, wanted level, weapon, health, minimap, objectives, notifications. */
export class HUD {
  constructor() {
    const $ = (id) => document.getElementById(id);
    this.el = {
      clock: $('clock'), weather: $('weather'), speedo: $('speedo'), speed: $('speed'), prompt: $('prompt'), debug: $('debug'), help: $('help'),
      money: $('money'), wanted: $('wanted'), wname: $('wname'), ammo: $('ammo'), area: $('area'), hp: $('hp'), ap: $('ap'),
      crosshair: $('crosshair'), objective: $('objective'), timer: $('timer'), toasts: $('toasts'), big: $('big'),
      bigtitle: $('bigtitle'), bigsub: $('bigsub'), hurt: $('hurt'),
    };
    this.mm = $('minimap').getContext('2d');
    this.debugOn = false;
    this.cache = {};
    this.shownMoney = 0;
    this.areaTimer = 0;
  }

  toggleDebug() { this.debugOn = !this.debugOn; this.el.debug.style.display = this.debugOn ? 'block' : 'none'; }
  toggleHelp() { const h = this.el.help; h.style.display = h.style.display === 'none' ? 'block' : 'none'; }

  /** Only touch the DOM when a value actually changes. */
  set(key, el, prop, value) {
    if (this.cache[key] === value) return;
    this.cache[key] = value;
    if (prop === 'html') el.innerHTML = value;
    else if (prop === 'text') el.textContent = value;
    else el.style[prop] = value;
  }

  showArea(name, sub) {
    this.el.area.innerHTML = `${name}<small>${sub}</small>`;
    this.el.area.style.opacity = 1;
    this.areaTimer = 4;
  }

  update(dt, s) {
    const E = this.el;
    this.set('clock', E.clock, 'text', s.clock);
    this.set('weather', E.weather, 'text', s.weather);
    // money counts up/down smoothly like a slot machine
    this.shownMoney += (s.money - this.shownMoney) * Math.min(1, dt * 6);
    if (Math.abs(s.money - this.shownMoney) < 1) this.shownMoney = s.money;
    this.set('money', E.money, 'text', '$' + Math.round(this.shownMoney).toLocaleString('en-US'));
    const stars = '<b>' + '★'.repeat(s.wanted) + '</b>' + '★'.repeat(5 - s.wanted);
    this.set('wanted', E.wanted, 'html', s.wanted ? stars : '');
    E.wanted.classList.toggle('flash', s.wantedFlash);

    const w = s.weapon;
    this.set('wname', E.wname, 'text', w.name);
    this.set('ammo', E.ammo, 'html', w.id === 'unarmed' ? '' : s.reloading ? 'RELOADING' : `${s.ammo.mag} <small>/ ${s.ammo.reserve}</small>`);
    this.set('hp', E.hp, 'width', Math.max(0, s.health) + '%');
    this.set('ap', E.ap, 'width', Math.max(0, s.armor) + '%');

    if (s.vehicle) {
      this.set('speedo', E.speedo, 'display', 'block');
      this.set('speed', E.speed, 'text', String(Math.round(Math.abs(s.vehicle.vf) * 3.6)));
    } else this.set('speedo', E.speedo, 'display', 'none');

    const ch = s.crosshair ? 'block' : 'none';
    this.set('ch', E.crosshair, 'display', ch);
    E.crosshair.classList.toggle('hit', s.hitMarker);
    E.crosshair.classList.toggle('dot', !s.aiming);
    this.set('prompt', E.prompt, 'html', s.prompt);
    this.set('promptd', E.prompt, 'display', s.prompt ? 'block' : 'none');
    this.set('obj', E.objective, 'html', s.objective || '');
    this.set('timer', E.timer, 'text', s.timer || '');
    this.set('toasts', E.toasts, 'html', s.toasts.map((t) => `<div>${t.text}</div>`).join(''));
    this.set('bigt', E.bigtitle, 'text', s.big?.title || '');
    this.set('bigs', E.bigsub, 'text', s.big?.sub || '');
    if (E.big.className !== (s.big ? s.big.kind : '')) E.big.className = s.big ? s.big.kind : '';
    this.set('bigo', E.big, 'opacity', s.big ? '1' : '0');
    this.set('hurt', E.hurt, 'opacity', String(Math.min(1, s.hurt + (s.health < 25 && s.health > 0 ? 0.25 + 0.15 * Math.sin(performance.now() / 200) : 0)).toFixed(2)));

    if (this.areaTimer > 0) { this.areaTimer -= dt; if (this.areaTimer <= 0) E.area.style.opacity = 0; }
    if (this.debugOn) E.debug.textContent = s.debug().join('\n');
    this.minimap(s);
  }

  minimap({ focus: f, camYaw: yaw, facing, cars, peds, blips = [], police = [] }) {
    const g = this.mm, W = 400, R = 200, scale = 1.0;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, W, W);
    g.save();
    g.beginPath(); g.arc(R, R, R, 0, Math.PI * 2); g.clip();
    g.fillStyle = '#23272c'; g.fillRect(0, 0, W, W);
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    g.setTransform(-fz * scale, -fx * scale, fx * scale, -fz * scale, R, R);
    const range = R / scale + 20;
    const i0 = Math.floor((f.x - range) / CELL), i1 = Math.floor((f.x + range) / CELL);
    const j0 = Math.floor((f.z - range) / CELL), j1 = Math.floor((f.z + range) / CELL);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const c = getCell(i, j);
      g.fillStyle = c.type === 'park' ? '#34503a' : c.type === 'plaza' ? '#5d5a52' : '#474c53';
      g.fillRect(c.x0 + ROAD_HALF - f.x, c.z0 + ROAD_HALF - f.z, CELL - 2 * ROAD_HALF, CELL - 2 * ROAD_HALF);
      g.fillStyle = '#6d747c';
      for (const b of c.buildings) g.fillRect(b.minX - f.x, b.minZ - f.z, b.maxX - b.minX, b.maxZ - b.minZ);
    }
    g.fillStyle = 'rgba(200,200,200,0.5)';
    for (const p of peds) if (p.state !== 'dead') g.fillRect(p.pos.x - f.x - 0.9, p.pos.z - f.z - 0.9, 1.8, 1.8);
    for (const c of cars) {
      if (c.isPlayer) continue;
      g.fillStyle = c.police ? (Math.floor(performance.now() / 250) % 2 ? '#ff3a3a' : '#3a7aff') : c.burnt ? '#333' : c.mode === 'ai' ? '#d9dde2' : '#e8b440';
      const s = c.police ? 3.2 : 2;
      g.fillRect(c.pos.x - f.x - s, c.pos.z - f.z - s, s * 2, s * 2);
    }
    for (const p of police) {
      g.fillStyle = Math.floor(performance.now() / 250) % 2 ? '#ff3a3a' : '#3a7aff';
      g.fillRect(p.pos.x - f.x - 2, p.pos.z - f.z - 2, 4, 4);
    }
    g.restore();
    // blips (missions, pickups): clamped to the map edge when far away
    for (const b of blips) {
      const rx = b.x - f.x, rz = b.z - f.z;
      let sx = (-rx * fz + rz * fx) * scale, sy = -(rx * fx + rz * fz) * scale;
      const d = Math.hypot(sx, sy), lim = R - 14;
      if (d > lim) { if (b.size) continue; sx *= lim / d; sy *= lim / d; }
      g.fillStyle = b.color; g.strokeStyle = 'rgba(0,0,0,.7)'; g.lineWidth = 3;
      g.beginPath();
      if (b.shape === 'square') g.rect(R + sx - 9, R + sy - 9, 18, 18);
      else g.arc(R + sx, R + sy, b.size || 10, 0, Math.PI * 2);
      g.stroke(); g.fill();
      if (b.label) { g.fillStyle = '#111'; g.font = 'bold 15px Inter, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(b.label, R + sx, R + sy + 1); }
    }
    // player arrow
    const sx = -Math.sin(facing) * fz + Math.cos(facing) * fx, sy = -(Math.sin(facing) * fx + Math.cos(facing) * fz);
    const px = -sy, py = sx;
    g.fillStyle = '#fff'; g.strokeStyle = 'rgba(0,0,0,.6)'; g.lineWidth = 3;
    g.beginPath();
    g.moveTo(R + sx * 16, R + sy * 16);
    g.lineTo(R - sx * 9 + px * 9, R - sy * 9 + py * 9);
    g.lineTo(R - sx * 4, R - sy * 4);
    g.lineTo(R - sx * 9 - px * 9, R - sy * 9 - py * 9);
    g.closePath(); g.stroke(); g.fill();
    g.fillStyle = '#fff'; g.font = 'bold 22px Inter, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('N', R - fx * (R - 20), R + fz * (R - 20));
  }
}
