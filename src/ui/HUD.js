import { CELL, ROAD_HALF, getCell } from '../world/CityGen.js';

/** DOM overlay: clock, weather, speedometer, prompts, rotating minimap and engine stats. */
export class HUD {
  constructor() {
    const $ = (id) => document.getElementById(id);
    this.el = { clock: $('clock'), weather: $('weather'), speedo: $('speedo'), speed: $('speed'), prompt: $('prompt'), debug: $('debug'), help: $('help') };
    this.mm = $('minimap').getContext('2d');
    this.debugOn = false;
    this.lastPrompt = null;
  }

  toggleDebug() { this.debugOn = !this.debugOn; this.el.debug.style.display = this.debugOn ? 'block' : 'none'; }
  toggleHelp() { const h = this.el.help; h.style.display = h.style.display === 'none' ? 'block' : 'none'; }

  update(s) {
    this.el.clock.textContent = s.clock;
    this.el.weather.textContent = s.weather;
    if (s.vehicle) {
      this.el.speedo.style.display = 'block';
      this.el.speed.textContent = Math.round(Math.abs(s.vehicle.vf) * 3.6);
    } else this.el.speedo.style.display = 'none';
    if (s.prompt !== this.lastPrompt) {
      this.lastPrompt = s.prompt;
      this.el.prompt.innerHTML = s.prompt;
      this.el.prompt.style.display = s.prompt ? 'block' : 'none';
    }
    if (this.debugOn) this.el.debug.textContent = s.debug().join('\n');
    this.minimap(s);
  }

  minimap({ focus: f, camYaw: yaw, facing, cars, peds }) {
    const g = this.mm, W = 400, R = 200, scale = 1.0;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, W, W);
    g.save();
    g.beginPath(); g.arc(R, R, R, 0, Math.PI * 2); g.clip();
    g.fillStyle = '#23272c'; g.fillRect(0, 0, W, W);
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    // world-relative (x, z) -> screen: x along camera-right, z along camera-forward (up)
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
    g.fillStyle = 'rgba(200,200,200,0.55)';
    for (const p of peds) g.fillRect(p.pos.x - f.x - 0.9, p.pos.z - f.z - 0.9, 1.8, 1.8);
    for (const c of cars) {
      if (c.isPlayer) continue;
      g.fillStyle = c.mode === 'ai' ? '#d9dde2' : '#e8b440';
      g.fillRect(c.pos.x - f.x - 2, c.pos.z - f.z - 2, 4, 4);
    }
    g.restore();
    // player arrow, in screen space
    const sx = -Math.sin(facing) * fz + Math.cos(facing) * fx, sy = -(Math.sin(facing) * fx + Math.cos(facing) * fz);
    const px = -sy, py = sx;
    g.fillStyle = '#fff'; g.strokeStyle = 'rgba(0,0,0,.6)'; g.lineWidth = 3;
    g.beginPath();
    g.moveTo(R + sx * 16, R + sy * 16);
    g.lineTo(R - sx * 9 + px * 9, R - sy * 9 + py * 9);
    g.lineTo(R - sx * 4, R - sy * 4);
    g.lineTo(R - sx * 9 - px * 9, R - sy * 9 - py * 9);
    g.closePath(); g.stroke(); g.fill();
    // north marker (world -z)
    g.fillStyle = '#fff'; g.font = 'bold 22px ui-sans-serif, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('N', R - fx * (R - 20), R + fz * (R - 20));
  }
}
