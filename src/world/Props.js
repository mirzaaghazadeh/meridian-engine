import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mats } from './Materials.js';
import { CURB_H } from './CityGen.js';

/**
 * City dressing: street furniture, rooftop water towers, billboards, neon shop
 * signs, awnings and fire escapes. Everything is assembled from primitives into
 * a handful of merged meshes per chunk (one shared vertex-coloured material), so
 * a block full of detail costs only a few draw calls.
 */
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler();
const _p = new THREE.Vector3(), _s = new THREE.Vector3(1, 1, 1);

function colorize(g, hex) {
  const c = new THREE.Color(hex), n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
}

/** Collects transformed, coloured primitives and merges them into one geometry. */
export class GeoBuilder {
  constructor() { this.parts = []; }
  add(geo, color, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, parent = null) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    if (g !== geo) geo.dispose();
    _m.compose(_p.set(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz)), _s);
    if (parent) _m.premultiply(parent);
    g.applyMatrix4(_m);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    if (color !== null) colorize(g, color);
    this.parts.push(g);
    return this;
  }
  box(w, h, d, c, x, y, z, rx, ry, rz, P) { return this.add(new THREE.BoxGeometry(w, h, d), c, x, y, z, rx, ry, rz, P); }
  cyl(rt, rb, h, seg, c, x, y, z, rx, ry, rz, P) { return this.add(new THREE.CylinderGeometry(rt, rb, h, seg), c, x, y, z, rx, ry, rz, P); }
  /** A plane whose UVs point at one cell of a texture atlas. */
  panel(w, h, cols, rows, cell, x, y, z, P) {
    const g = new THREE.PlaneGeometry(w, h);
    const uv = g.attributes.uv, c = cell % cols, r = Math.floor(cell / cols);
    for (let i = 0; i < uv.count; i++) uv.setXY(i, (c + uv.getX(i)) / cols, 1 - (r + 1 - uv.getY(i)) / rows);
    return this.add(g, 0xffffff, x, y, z, 0, 0, 0, P);
  }
  build() {
    if (!this.parts.length) return null;
    const g = mergeGeometries(this.parts);
    for (const p of this.parts) p.dispose();
    this.parts = [];
    return g;
  }
}

const frame = (x, z, rot, along = 0, y = 0) =>
  new THREE.Matrix4().makeTranslation(x, 0, z).multiply(new THREE.Matrix4().makeRotationY(rot)).multiply(new THREE.Matrix4().makeTranslation(along, y, 0));

// ------------------------------------------------------------------ street furniture

const WOOD = 0x7a5a3a, DARK = 0x2b2d30;
const PROP_BUILDERS = {
  bench(b, P) {
    for (const z of [-0.12, 0, 0.12]) b.box(1.8, 0.035, 0.11, WOOD, 0, 0.45, z, 0, 0, 0, P);
    for (const y of [0.62, 0.76]) b.box(1.8, 0.11, 0.035, WOOD, 0, y, -0.24, -0.2, 0, 0, P);
    for (const x of [-0.8, 0.8]) {
      b.box(0.05, 0.45, 0.42, DARK, x, 0.225, 0, 0, 0, 0, P);
      b.box(0.05, 0.42, 0.04, DARK, x, 0.66, -0.23, -0.2, 0, 0, P);
      b.box(0.05, 0.04, 0.4, DARK, x, 0.64, 0, 0, 0, 0, P);
    }
  },
  bin(b, P) {
    b.cyl(0.27, 0.24, 0.9, 14, 0x2c3a2e, 0, 0.45, 0, 0, 0, 0, P);
    b.cyl(0.29, 0.29, 0.06, 14, 0x1d2420, 0, 0.93, 0, 0, 0, 0, P);
    b.cyl(0.275, 0.275, 0.05, 14, 0x9a9c98, 0, 0.6, 0, 0, 0, 0, P);
  },
  hydrant(b, P) {
    b.cyl(0.16, 0.16, 0.06, 12, 0x7a1812, 0, 0.03, 0, 0, 0, 0, P);
    b.cyl(0.11, 0.13, 0.5, 12, 0xa3221b, 0, 0.3, 0, 0, 0, 0, P);
    b.add(new THREE.SphereGeometry(0.11, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2), 0xa3221b, 0, 0.55, 0, 0, 0, 0, P);
    b.cyl(0.045, 0.045, 0.32, 8, 0x8a1a14, 0, 0.4, 0, 0, 0, Math.PI / 2, P);
    b.cyl(0.055, 0.055, 0.12, 8, 0x8a1a14, 0, 0.4, 0.12, Math.PI / 2, 0, 0, P);
    b.cyl(0.03, 0.03, 0.06, 6, 0xb8b8b0, 0, 0.68, 0, 0, 0, 0, P);
  },
  newsbox(b, P) {
    b.box(0.45, 0.72, 0.4, 0x1d4f8c, 0, 0.62, 0, 0, 0, 0, P);
    b.box(0.36, 0.24, 0.02, 0xd8dde2, 0, 0.78, 0.205, 0, 0, 0, P);
    b.box(0.38, 0.26, 0.34, DARK, 0, 0.13, 0, 0, 0, 0, P);
  },
  mailbox(b, P) {
    b.box(0.45, 0.6, 0.48, 0x1c2e5a, 0, 0.62, 0, 0, 0, 0, P);
    b.cyl(0.225, 0.225, 0.48, 14, 0x1c2e5a, 0, 0.92, 0, Math.PI / 2, 0, 0, P);
    b.box(0.3, 0.03, 0.02, 0x0e1830, 0, 0.82, 0.245, 0, 0, 0, P);
    for (const x of [-0.18, 0.18]) b.box(0.05, 0.32, 0.05, DARK, x, 0.16, 0, 0, 0, 0, P);
  },
  busstop(b, P) {
    b.box(4.2, 0.08, 1.45, 0x30343a, 0, 2.55, 0, 0, 0, 0, P);
    for (const x of [-1.95, 1.95]) for (const z of [-0.55, 0.55]) b.cyl(0.04, 0.04, 2.5, 8, 0x30343a, x, 1.25, z, 0, 0, 0, P);
    b.box(3.9, 1.9, 0.03, 0x4c5a62, 0, 1.25, -0.6, 0, 0, 0, P);
    b.box(0.08, 1.9, 1.1, 0xe8e2d0, 1.95, 1.25, 0, 0, 0, 0, P);
    b.box(2.4, 0.05, 0.36, 0x6a6f74, 0, 0.46, -0.35, 0, 0, 0, P);
    for (const x of [-1.0, 1.0]) b.box(0.05, 0.45, 0.3, DARK, x, 0.22, -0.35, 0, 0, 0, P);
    b.cyl(0.04, 0.04, 2.8, 6, 0x9a9c98, -2.4, 1.4, 0.5, 0, 0, 0, P);
    b.box(0.5, 0.5, 0.03, 0x1f4f8c, -2.4, 2.6, 0.5, 0, 0, 0, P);
  },
  planter(b, P) {
    b.box(2.0, 0.6, 2.0, 0x9a968c, 0, 0.3, 0, 0, 0, 0, P);
    b.box(1.8, 0.05, 1.8, 0x3a2c22, 0, 0.6, 0, 0, 0, 0, P);
    b.add(new THREE.IcosahedronGeometry(0.85, 1), 0x3d5f2e, 0, 1.15, 0, 0, 0, 0, P);
  },
};

export function buildPropsMesh(cell) {
  const b = new GeoBuilder();
  for (const p of cell.props) PROP_BUILDERS[p.kind]?.(b, frame(p.x, p.z, p.rot, 0, CURB_H));
  const g = b.build();
  if (!g) return null;
  const m = new THREE.Mesh(g, mats.prop);
  m.castShadow = m.receiveShadow = true;
  return m;
}

// ------------------------------------------------------------------ rooftop + facade dressing

function waterTower(b, P) {
  for (const x of [-1.4, 1.4]) for (const z of [-1.4, 1.4]) b.box(0.18, 3, 0.18, 0x2a2a2a, x, 1.5, z, 0, 0, 0, P);
  b.box(3.0, 0.1, 0.12, 0x2a2a2a, 0, 1.6, 1.4, 0, 0, 0.0, P);
  b.box(3.0, 0.1, 0.12, 0x2a2a2a, 0, 1.6, -1.4, 0, 0, 0, P);
  b.cyl(2.5, 2.5, 0.15, 18, 0x3a3530, 0, 3.05, 0, 0, 0, 0, P);
  b.cyl(2.2, 2.2, 4, 22, 0x6b4a32, 0, 5.1, 0, 0, 0, 0, P);
  for (const y of [3.6, 4.6, 5.6, 6.6]) b.cyl(2.235, 2.235, 0.08, 22, 0x2a2a2a, 0, y, 0, 0, 0, 0, P);
  b.add(new THREE.ConeGeometry(2.35, 1.5, 22), 0x3c2a20, 0, 7.85, 0, 0, 0, 0, P);
  b.cyl(0.05, 0.05, 0.6, 6, 0x2a2a2a, 0, 8.8, 0, 0, 0, 0, P);
}

function billboardFrame(b, P) {
  for (const x of [-3, 3]) b.box(0.2, 2.6, 0.2, 0x2c2e31, x, 1.3, -0.4, 0, 0, 0, P);
  b.box(8.6, 4.4, 0.18, 0x1c1d20, 0, 4.7, -0.14, 0, 0, 0, P);
  b.box(8.2, 0.08, 0.8, 0x2c2e31, 0, 2.5, 0.25, 0, 0, 0, P);
  for (const x of [-2.8, 0, 2.8]) {
    b.box(0.06, 0.06, 0.9, 0x2c2e31, x, 7.05, 0.35, 0, 0, 0, P);
    b.box(0.35, 0.12, 0.2, 0x3a3c40, x, 7.0, 0.8, 0, 0, 0, P);
  }
}

function fireEscape(b, P, floors) {
  const C = 0x1e2022, w = 4.4;
  for (let k = 1; k <= floors; k++) {
    const y = CURB_H + 3.0 * k;
    b.box(w, 0.06, 1.15, C, 0, y, 0.6, 0, 0, 0, P);
    b.box(w, 0.04, 0.04, C, 0, y + 0.95, 1.16, 0, 0, 0, P);
    b.box(w, 0.04, 0.04, C, 0, y + 0.5, 1.16, 0, 0, 0, P);
    for (const x of [-w / 2, w / 2]) {
      b.box(0.04, 0.04, 1.15, C, x, y + 0.95, 0.6, 0, 0, 0, P);
      b.box(0.04, 0.95, 0.04, C, x, y + 0.48, 1.16, 0, 0, 0, P);
    }
    b.box(0.04, 0.95, 0.04, C, 0, y + 0.48, 1.16, 0, 0, 0, P);
    if (k < floors) {
      const dir = k % 2 ? 1 : -1;
      b.box(Math.hypot(3, 2.6), 0.05, 0.55, C, dir * 0.2, y + 1.5, 0.82, 0, 0, dir * Math.atan2(3, 2.6), P);
    }
  }
  b.box(0.45, 1.4, 0.03, C, 1.7, CURB_H + 3.0 - 0.7, 1.1, 0, 0, 0, P);
}

/** Mid-distance dressing for one cell: returns meshes (vertex-coloured, neon signs, billboard ads). */
export function buildExtras(cell) {
  const b = new GeoBuilder(), signs = new GeoBuilder(), ads = new GeoBuilder();
  for (const t of cell.towers) {
    const P = new THREE.Matrix4().makeTranslation(t.x, t.y, t.z).multiply(new THREE.Matrix4().makeScale(t.s, t.s, t.s));
    waterTower(b, P);
  }
  for (const bb of cell.billboards) {
    const P = frame(bb.fx, bb.fz, bb.rot, 0, bb.y).multiply(new THREE.Matrix4().makeTranslation(0, 0, -1.2));
    billboardFrame(b, P);
    ads.panel(8, 4, 4, 2, bb.ad, 0, 4.7, -0.04, P);
  }
  for (const s of cell.signs) {
    const P = frame(s.fx, s.fz, s.rot, s.along, 0);
    b.box(s.w, 0.72, 0.12, 0x101114, 0, CURB_H + 4.25, 0.06, 0, 0, 0, P);
    signs.panel(s.w - 0.12, 0.6, 4, 4, s.name, 0, CURB_H + 4.25, 0.125, P);
  }
  for (const a of cell.awnings) {
    const P = frame(a.fx, a.fz, a.rot, a.along, 0);
    b.box(a.w, 0.06, 1.35, a.c, 0, CURB_H + 3.55, 0.62, 0.32, 0, 0, P);
    b.box(a.w, 0.28, 0.03, a.c, 0, CURB_H + 3.22, 1.27, 0, 0, 0, P);
  }
  for (const f of cell.escapes) fireEscape(b, frame(f.fx, f.fz, f.rot, f.along, 0), f.floors);

  const out = [];
  const gb = b.build();
  if (gb) { const m = new THREE.Mesh(gb, mats.prop); m.castShadow = m.receiveShadow = true; out.push(m); }
  const gs = signs.build();
  if (gs) out.push(new THREE.Mesh(gs, mats.signs));
  const ga = ads.build();
  if (ga) { const m = new THREE.Mesh(ga, mats.ads); m.receiveShadow = true; out.push(m); }
  return out;
}

// ------------------------------------------------------------------ atlases + materials

const SHOPS = ['PHARMACY', 'DELI', 'CAFÉ', 'PIZZA', 'BAR', 'HOTEL', 'LAUNDRY', 'SUSHI', 'BOOKS', 'FLOWERS', 'HARDWARE', '24/7 MARKET', 'DINER', 'GYM', 'NOODLES', 'JEWELRY'];
const NEON = ['#ff3b6b', '#3bd1ff', '#ffd23b', '#7dff6b', '#ff8a3b', '#c06bff', '#ffffff', '#ff5fd2'];
const ADS = [
  { name: 'VOLTIX', sub: 'ENERGY THAT LASTS', bg: ['#0d1b3d', '#1e5bd8'], fg: '#ffffff', ac: '#ffd400', art: 'can' },
  { name: 'ONYX ONE', sub: 'THE PHONE. REIMAGINED.', bg: ['#0b0b0d', '#3a3d44'], fg: '#ffffff', ac: '#7fd8ff', art: 'phone' },
  { name: 'AEROVA', sub: 'FLY FURTHER FOR LESS', bg: ['#6fbbea', '#eef8ff'], fg: '#0b2a4a', ac: '#e8402a', art: 'plane' },
  { name: 'HARBOR TRUST', sub: 'BANKING THAT LISTENS', bg: ['#0b3d2e', '#1c7a57'], fg: '#ffffff', ac: '#d4b46a', art: 'ring' },
  { name: 'ZEPHYR COLA', sub: 'ICE COLD SINCE 1952', bg: ['#8f0c16', '#e8323c'], fg: '#ffffff', ac: '#ffffff', art: 'can' },
  { name: 'NOVASTREAM', sub: 'EVERY SHOW. EVERY SCREEN.', bg: ['#22093f', '#7a2bd8'], fg: '#ffffff', ac: '#ff5fd2', art: 'play' },
  { name: 'KESTREL', sub: 'DENIM MADE TO LAST', bg: ['#c9b79a', '#efe6d6'], fg: '#1d2a44', ac: '#1d2a44', art: 'bar' },
  { name: 'MERIDIAN TIMES', sub: 'THE CITY, EVERY MORNING', bg: ['#f2efe8', '#d6d0c2'], fg: '#141414', ac: '#b3121b', art: 'bar' },
];

function signAtlas() {
  const cw = 512, ch = 128;
  const c = document.createElement('canvas');
  c.width = 2048; c.height = 512;   // 4 x 4 cells of 512 x 128
  const g = c.getContext('2d');
  {
    g.fillStyle = '#000'; g.fillRect(0, 0, 2048, 512);
    SHOPS.forEach((name, k) => {
      const x = (k % 4) * cw, y = Math.floor(k / 4) * ch, col = NEON[k % NEON.length];
      g.fillStyle = '#08080a'; g.fillRect(x, y, cw, ch);
      g.strokeStyle = col; g.lineWidth = 5; g.shadowColor = col; g.shadowBlur = 16;
      g.strokeRect(x + 10, y + 10, cw - 20, ch - 20);
      g.fillStyle = col; g.font = `bold ${name.length > 9 ? 54 : 66}px "Helvetica Neue", Arial, sans-serif`;
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(name, x + cw / 2, y + ch / 2 + 3);
      g.shadowBlur = 0;
    });
  }
  return c;
}

function adAtlas() {
  const cw = 512, ch = 256;
  const c = document.createElement('canvas');
  c.width = 2048; c.height = 512;
  const g = c.getContext('2d');
  ADS.forEach((a, k) => {
    const x = (k % 4) * cw, y = Math.floor(k / 4) * ch;
    const gr = g.createLinearGradient(x, y, x + cw, y + ch);
    gr.addColorStop(0, a.bg[0]); gr.addColorStop(1, a.bg[1]);
    g.fillStyle = gr; g.fillRect(x, y, cw, ch);
    g.save(); g.beginPath(); g.rect(x, y, cw, ch); g.clip();
    // product art on the right
    g.fillStyle = a.ac; g.globalAlpha = 0.9;
    const ax = x + cw * 0.78, ay = y + ch * 0.5;
    if (a.art === 'can') { g.fillRect(ax - 32, ay - 70, 64, 140); g.fillStyle = a.bg[0]; g.fillRect(ax - 32, ay - 20, 64, 30); }
    else if (a.art === 'phone') { g.beginPath(); g.roundRect(ax - 40, ay - 85, 80, 170, 14); g.fill(); g.fillStyle = '#111'; g.fillRect(ax - 32, ay - 72, 64, 140); }
    else if (a.art === 'plane') { g.beginPath(); g.moveTo(ax - 90, ay + 10); g.lineTo(ax + 70, ay - 30); g.lineTo(ax + 80, ay - 18); g.lineTo(ax - 80, ay + 24); g.fill(); g.fillRect(ax - 10, ay - 60, 22, 80); }
    else if (a.art === 'ring') { g.lineWidth = 18; g.strokeStyle = a.ac; g.beginPath(); g.arc(ax, ay, 62, 0, 7); g.stroke(); }
    else if (a.art === 'play') { g.beginPath(); g.moveTo(ax - 40, ay - 55); g.lineTo(ax + 55, ay); g.lineTo(ax - 40, ay + 55); g.fill(); }
    else { g.fillRect(x + cw * 0.06, y + ch * 0.8, cw * 0.5, 8); }
    g.globalAlpha = 1;
    g.fillStyle = a.fg; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
    g.font = `900 ${a.name.length > 10 ? 48 : 64}px "Helvetica Neue", Arial, sans-serif`;
    g.fillText(a.name, x + 28, y + ch * 0.52);
    g.font = '600 22px "Helvetica Neue", Arial, sans-serif';
    g.fillStyle = a.ac === a.fg ? a.fg : a.ac;
    g.fillText(a.sub, x + 30, y + ch * 0.68);
    g.restore();
  });
  return c;
}

export function initPropMaterials(renderer) {
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  mats.prop = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.62, metalness: 0.25 });
  const tex = (canvas) => {
    const t = new THREE.CanvasTexture(canvas);
    t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = aniso;
    return t;
  };
  const st = tex(signAtlas());
  mats.signs = new THREE.MeshStandardMaterial({ map: st, emissiveMap: st, emissive: 0xffffff, emissiveIntensity: 0.2, roughness: 0.4 });
  const at = tex(adAtlas());
  mats.ads = new THREE.MeshStandardMaterial({ map: at, emissiveMap: at, emissive: 0xffffff, emissiveIntensity: 0.05, roughness: 0.55 });
}
