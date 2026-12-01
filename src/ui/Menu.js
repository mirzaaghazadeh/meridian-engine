/**
 * Front-end menus: title screen (over a live flyover of the city), pause menu,
 * settings, controls and stats. Settings persist in localStorage.
 */
const SKEY = 'meridian-settings-v1';
const REPO_URL = 'https://github.com/mirzaaghazadeh/meridian-engine';
const openRepo = () => window.open(REPO_URL, '_blank', 'noopener');
export const DEFAULT_SETTINGS = { quality: 'high', sensitivity: 1, invertY: false, volume: 0.6 };

export function loadSettings() {
  try { return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem(SKEY) || '{}') }; } catch { return { ...DEFAULT_SETTINGS }; }
}
function storeSettings(s) { try { localStorage.setItem(SKEY, JSON.stringify(s)); } catch { /* storage unavailable */ } }

const CONTROLS = [
  ['W A S D', 'Move / drive'], ['Mouse', 'Look around'], ['Shift', 'Sprint'], ['Space', 'Jump / handbrake'],
  ['F', 'Get in / out of vehicles (steal any car)'], ['Right mouse', 'Aim'], ['Left mouse', 'Shoot / punch'],
  ['1 – 5 / wheel', 'Fists, pistol, SMG, rifle, shotgun'], ['R', 'Reload'], ['Q', 'Change radio station (in a car)'],
  ['T (hold)', 'Fast-forward time'], ['Y', 'Change weather'], ['P / Esc', 'Pause'], ['I', 'Engine stats'], ['H', 'Toggle help bar'],
];

export class Menu {
  constructor({ onPlay, onNew, onResume, onQuit, onSettings, getStats, hasSave }) {
    this.cb = { onPlay, onNew, onResume, onQuit, onSettings, getStats, hasSave };
    this.root = document.getElementById('menu');
    this.title = document.getElementById('mtitle');
    this.sub = document.getElementById('msub');
    this.body = document.getElementById('mbody');
    this.settings = loadSettings();
    this.mode = 'title';
    this.show('title');
  }

  get visible() { return this.root.style.display !== 'none'; }
  hide() { this.root.style.display = 'none'; }

  button(label, fn, cls = '') {
    const b = document.createElement('button');
    b.className = 'mbtn ' + cls;
    b.textContent = label;
    b.addEventListener('click', (e) => { e.stopPropagation(); fn(); });
    this.body.appendChild(b);
    return b;
  }

  show(screen) {
    this.root.style.display = 'grid';
    this.root.className = screen === 'title' ? 'title' : 'pause';
    this.body.innerHTML = '';
    if (screen === 'title' || screen === 'pause') this.mode = screen;
    const back = () => this.show(this.mode);
    switch (screen) {
      case 'title':
        this.title.textContent = 'MERIDIAN';
        this.sub.textContent = 'an open-world game engine';
        if (this.cb.hasSave()) {
          this.button('Continue', () => this.cb.onPlay(), 'primary');
          this.button('New game', () => this.cb.onNew());
        } else this.button('Play', () => this.cb.onNew(), 'primary');
        this.button('Settings', () => this.show('settings'));
        this.button('Controls', () => this.show('controls'));
        this.button('Source code ↗', openRepo);
        break;
      case 'pause':
        this.title.textContent = 'PAUSED';
        this.sub.textContent = '';
        this.button('Resume', () => this.cb.onResume(), 'primary');
        this.button('Settings', () => this.show('settings'));
        this.button('Controls', () => this.show('controls'));
        this.button('Stats', () => this.show('stats'));
        this.button('Source code ↗', openRepo);
        this.button('Quit to title', () => this.cb.onQuit());
        break;
      case 'controls': {
        this.title.textContent = 'CONTROLS';
        this.sub.textContent = '';
        const t = document.createElement('div');
        t.className = 'mtable';
        t.innerHTML = CONTROLS.map(([k, v]) => `<div><kbd>${k}</kbd><span>${v}</span></div>`).join('');
        this.body.appendChild(t);
        this.button('Back', back);
        break;
      }
      case 'stats': {
        this.title.textContent = 'STATS';
        this.sub.textContent = '';
        const t = document.createElement('div');
        t.className = 'mtable';
        t.innerHTML = this.cb.getStats().map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join('');
        this.body.appendChild(t);
        this.button('Back', back);
        break;
      }
      case 'settings': {
        this.title.textContent = 'SETTINGS';
        this.sub.textContent = '';
        const s = this.settings;
        const wrap = document.createElement('div');
        wrap.className = 'mtable settings';
        wrap.innerHTML = `
          <label><span>Graphics</span><select id="sq">
            ${['low', 'medium', 'high', 'ultra'].map((q) => `<option value="${q}" ${s.quality === q ? 'selected' : ''}>${q[0].toUpperCase() + q.slice(1)}</option>`).join('')}
          </select></label>
          <label><span>Mouse sensitivity</span><input id="ss" type="range" min="0.3" max="2.5" step="0.05" value="${s.sensitivity}"></label>
          <label><span>Invert mouse Y</span><input id="si" type="checkbox" ${s.invertY ? 'checked' : ''}></label>
          <label><span>Volume</span><input id="sv" type="range" min="0" max="1" step="0.05" value="${s.volume}"></label>`;
        this.body.appendChild(wrap);
        const upd = () => {
          s.quality = wrap.querySelector('#sq').value;
          s.sensitivity = +wrap.querySelector('#ss').value;
          s.invertY = wrap.querySelector('#si').checked;
          s.volume = +wrap.querySelector('#sv').value;
          storeSettings(s);
          this.cb.onSettings(s);
        };
        wrap.querySelectorAll('select, input').forEach((el) => el.addEventListener('input', upd));
        wrap.addEventListener('click', (e) => e.stopPropagation());
        this.button('Back', back);
        break;
      }
    }
  }
}
