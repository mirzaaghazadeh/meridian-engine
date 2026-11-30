import { hash2, rng, valueNoise, clamp } from '../core/math.js';

/**
 * Deterministic procedural city.
 *
 * The world is an infinite grid of CELL x CELL blocks. Roads run along every grid line
 * (|x - i*CELL| < ROAD_HALF), so each cell owns half of the four roads around it plus
 * one raised block in the middle. Everything about a cell is derived from hash(i, j),
 * which means any system (renderer, physics, AI, minimap) can ask for any cell at any
 * time and always get the same answer. Nothing is stored on disk.
 */
export const CELL = 100;
export const ROAD_HALF = 10;
export const CURB_H = 0.15;
export const LANE = 5;         // lane centre offset from the road centre line
export const WALK_OFF = 12;    // pedestrian walk line, measured from the cell edge
export const PARK_OFF = ROAD_HALF - 1.55;   // parked cars, from the road centre line

/** Parked-car spots that have been turned into real vehicles (stolen, shot, blown up). */
export const claimedSpots = new Set();

const LOT0 = ROAD_HALF + 3.5;  // lots start after the sidewalk
const LOT_SPAN = CELL - 2 * LOT0;

const PALETTE = {
  tower: ['#8d99a6', '#6f7e8c', '#a4adb5', '#5d6d7e', '#b9c0c4', '#7a8794', '#9c968c'],
  mid: ['#b3a48f', '#a7735a', '#c8bfae', '#8e6e5c', '#9da3a6', '#d2c7b4', '#7f5a4a', '#b08d6e'],
  house: ['#d8cbb3', '#c9a27e', '#e0d6c3', '#a9b8a0', '#c4b5a5', '#b88f72', '#9fb2c0'],
  roof: ['#5b4038', '#4a4f57', '#6b3a2e', '#3f4a3c'],
};
const LEAVES = ['#3f6b2f', '#4d7d34', '#5a8a3a', '#355e2a', '#6b8f3a', '#46753a'];
const AWNINGS = ['#7a1f1f', '#1f3f6a', '#2f5a34', '#5a4630', '#6a2a50', '#2a2a2a', '#8a6a1a'];
export const PARK_TYPES = ['sedan', 'sedan', 'hatch', 'hatch', 'suv'];
export const SHOP_COUNT = 16;
export const AD_COUNT = 8;

const cache = new Map();
export const cacheSize = () => cache.size;

/** 0 = suburbs, 1 = downtown. Smooth so districts form naturally. */
export function districtDensity(i, j) {
  const n = valueNoise(i * 0.13 + 100, j * 0.13 - 50, 7);
  const n2 = valueNoise(i * 0.4, j * 0.4, 11);
  const center = Math.exp(-(i * i + j * j) / 300);
  return clamp(center * 0.8 + n * 0.55 + n2 * 0.15 - 0.25, 0, 1);
}

export function getCell(i, j) {
  const key = i + ',' + j;
  let c = cache.get(key);
  if (!c) {
    c = generateCell(i, j);
    cache.set(key, c);
    if (cache.size > 4000) {
      let n = 0;
      for (const k of cache.keys()) { cache.delete(k); if (++n > 1500) break; }
    }
  }
  return c;
}

// Edge helpers. Edge 0 = south (z = z0 side), 1 = north, 2 = west, 3 = east.
// `rot` turns local +z toward the road; along(t) walks the edge at offset `off` from the cell edge.
const EDGE_ROT = [Math.PI, 0, -Math.PI / 2, Math.PI / 2];
function edgePoint(x0, z0, e, t, off) {
  switch (e) {
    case 0: return [x0 + t, z0 + off];
    case 1: return [x0 + t, z0 + CELL - off];
    case 2: return [x0 + off, z0 + t];
    default: return [x0 + CELL - off, z0 + t];
  }
}

function generateCell(i, j) {
  const r = rng((hash2(i, j, 1) * 4294967296) >>> 0);
  const pick = (arr) => arr[Math.floor(r() * arr.length)];
  const density = districtDensity(i, j);
  const x0 = i * CELL, z0 = j * CELL;
  const cell = {
    i, j, x0, z0, density, type: 'city',
    boxes: [], buildings: [], trees: [], bushes: [], lamps: [], obstacles: [], fountain: null,
    props: [], parked: [], towers: [], billboards: [], signs: [], awnings: [], escapes: [],
  };

  const roll = hash2(i, j, 2);
  if (i === 0 && j === 0) cell.type = 'plaza';
  else if (roll < 0.05 + (1 - density) * 0.07) cell.type = 'park';
  else if (density > 0.5 && roll < 0.14) cell.type = 'plaza';

  const box = (x, z, w, d, y, h, color, style) => cell.boxes.push({ x, z, w, d, y, h, color, style });
  const obstacle = (x, z, rad, h, spot) => cell.obstacles.push({ x, z, r: rad, h, spot });
  const tree = (x, z, s) => {
    cell.trees.push({ x, z, s, r: r() * Math.PI * 2, c: pick(LEAVES) });
    obstacle(x, z, 0.35 * s, 4 * s);
  };
  const prop = (kind, x, z, rot, rad, h) => {
    cell.props.push({ kind, x, z, rot });
    if (rad) obstacle(x, z, rad, h);
  };

  // street lamps along all four edges, heads pointing over the road
  const e = ROAD_HALF + 0.7;
  for (const t of [22, 50, 78]) for (let k = 0; k < 4; k++) {
    const [x, z] = edgePoint(x0, z0, k, t, e);
    cell.lamps.push({ x, z, rot: EDGE_ROT[k] });
    obstacle(x, z, 0.25, 8);
  }
  // traffic signal pole at this cell's min-corner intersection
  obstacle(x0 + ROAD_HALF + 0.8, z0 + ROAD_HALF + 0.8, 0.2, 6);

  if (cell.type === 'city' && density < 0.85) {
    for (const t of [36, 64]) for (let k = 0; k < 4; k++) {
      const [x, z] = edgePoint(x0, z0, k, t, ROAD_HALF + 0.9);
      tree(x, z, 0.8 + r() * 0.3);
    }
  }

  // ---- street furniture (curb line only, the pedestrian walk line stays clear)
  const curbOff = ROAD_HALF + 0.95;
  const hydrantEdge = Math.floor(r() * 4), hydrantT = r() < 0.5 ? 29 : 71;
  {
    const [x, z] = edgePoint(x0, z0, hydrantEdge, hydrantT, ROAD_HALF + 0.55);
    prop('hydrant', x, z, EDGE_ROT[hydrantEdge], 0.2, 0.8);
  }
  const busEdge = r() < 0.3 && cell.type !== 'park' ? Math.floor(r() * 4) : -1;
  for (let k = 0; k < 4; k++) {
    const rot = EDGE_ROT[k];
    if (k === busEdge) {
      const [x, z] = edgePoint(x0, z0, k, 60, ROAD_HALF + 1.0);
      prop('busstop', x, z, rot);
      for (const o of [-1.6, 0, 1.6]) {
        const [ox, oz] = edgePoint(x0, z0, k, 60 + o, ROAD_HALF + 1.0);
        obstacle(ox, oz, 0.55, 2.6);
      }
    } else if (r() < 0.45) {
      const t = r() < 0.5 ? 43 : 57;
      const [x, z] = edgePoint(x0, z0, k, t, curbOff);
      prop('bench', x, z, rot);
      for (const o of [-0.55, 0.55]) {
        const [ox, oz] = edgePoint(x0, z0, k, t + o, curbOff);
        obstacle(ox, oz, 0.35, 0.9);
      }
    }
    for (const t of [16, 84]) {
      const q = r();
      const [x, z] = edgePoint(x0, z0, k, t, curbOff);
      if (q < 0.35) prop('bin', x, z, rot, 0.3, 1.0);
      else if (q < 0.5) prop('newsbox', x, z, rot, 0.3, 1.0);
      else if (q < 0.58) prop('mailbox', x, z, rot, 0.3, 1.1);
    }
  }

  // ---- parked cars on the block-side lane of each surrounding road
  if (cell.type !== 'park') {
    const HEAD = [Math.PI / 2, -Math.PI / 2, Math.PI, 0];
    const occ = 0.28 + density * 0.22;
    for (let k = 0; k < 4; k++) {
      if (i === 0 && j === 0 && k === 2) continue;   // keep the spawn kerb free for the player's car
      for (let s = 0; s < 10; s++) {
        const t = 22 + s * 6.2;
        if (r() > occ) continue;
        if (k === hydrantEdge && Math.abs(t - hydrantT) < 4) continue;
        if (k === busEdge && t > 54 && t < 67) continue;
        const [x, z] = edgePoint(x0, z0, k, t, ROAD_HALF - PARK_OFF);
        const id = `${i},${j},${k},${s}`;
        const type = pick(PARK_TYPES);
        const h = HEAD[k] + (r() - 0.5) * 0.04;
        cell.parked.push({ id, x, z, h, type, paint: Math.floor(r() * 12), cell });
        const sh = Math.sin(h), ch = Math.cos(h);
        for (const o of [-1.35, 0, 1.35]) obstacle(x + sh * o, z + ch * o, 0.98, 1.45, id);
      }
    }
  }

  if (cell.type === 'park') {
    const n = 18 + Math.floor(r() * 14);
    for (let k = 0; k < n; k++) tree(x0 + 18 + r() * 64, z0 + 18 + r() * 64, 0.9 + r() * 0.8);
    for (let k = 0; k < 26; k++) cell.bushes.push({ x: x0 + 16 + r() * 68, z: z0 + 16 + r() * 68, s: 0.3 + r() * 0.25, r: r() * 6, c: pick(LEAVES) });
    for (let k = 0; k < 6; k++) {
      const a = r() * Math.PI * 2, d = 12 + r() * 20;
      const x = x0 + CELL / 2 + Math.cos(a) * d, z = z0 + CELL / 2 + Math.sin(a) * d;
      prop('bench', x, z, a + Math.PI / 2, 0.6, 0.9);
    }
  } else if (cell.type === 'plaza') {
    const cx = x0 + CELL / 2, cz = z0 + CELL / 2;
    cell.fountain = { x: cx, z: cz };
    obstacle(cx, cz, 5.6, 1.0);
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2 + Math.PI / 8;
      tree(cx + Math.cos(a) * 26, cz + Math.sin(a) * 26, 1.1);
    }
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2;
      // benches around the fountain, facing it
      prop('bench', cx + Math.cos(a) * 9.5, cz + Math.sin(a) * 9.5, Math.atan2(-Math.cos(a), -Math.sin(a)), 0.6, 0.9);
    }
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI * 2 + Math.PI / 4;
      prop('planter', cx + Math.cos(a) * 18, cz + Math.sin(a) * 18, 0, 1.1, 1.2);
    }
  } else {
    let nx, nz;
    if (density > 0.72) { nx = r() < 0.55 ? 1 : 2; nz = r() < 0.55 ? 1 : 2; }
    else if (density > 0.42) { nx = 2 + (r() < 0.4 ? 1 : 0); nz = 2 + (r() < 0.4 ? 1 : 0); }
    else { nx = 3 + (r() < 0.5 ? 1 : 0); nz = 3 + (r() < 0.5 ? 1 : 0); }
    const lw = LOT_SPAN / nx, ld = LOT_SPAN / nz;

    for (let ix = 0; ix < nx; ix++) for (let iz = 0; iz < nz; iz++) {
      const cx = x0 + LOT0 + lw * (ix + 0.5), cz = z0 + LOT0 + ld * (iz + 0.5);
      if (density < 0.42 && r() < 0.15) { tree(cx, cz, 1 + r() * 0.6); continue; }

      const kind = density > 0.72 ? 'tower' : density > 0.42 ? 'mid' : 'house';
      const margin = kind === 'house' ? 2 + r() * 2.5 : 0.8 + r() * 1.8;
      const w = lw - margin * 2, d = ld - margin * 2;
      let h;
      if (kind === 'tower') h = 35 + Math.pow(r(), 1.5) * 150 * (0.4 + density * 0.6);
      else if (kind === 'mid') h = 12 + r() * 30 + density * 20;
      else h = 4.5 + r() * 7;
      const color = pick(PALETTE[kind]);
      // facade styles: 1 office grid, 2 residential, 3 glass curtain wall
      const style = kind === 'tower' ? (r() < 0.5 ? 3 : 1) : kind === 'mid' ? (r() < 0.6 ? 2 : 1) : 2;

      box(cx, cz, w, d, CURB_H, h, color, style);
      const footprint = { minX: cx - w / 2, maxX: cx + w / 2, minZ: cz - d / 2, maxZ: cz + d / 2, h: CURB_H + h };
      cell.buildings.push(footprint);
      let top = CURB_H + h;

      // faces that look onto a street: [outward rot, face centre x, z, face width]
      const faces = [];
      if (iz === 0) faces.push([Math.PI, cx, cz - d / 2, w]);
      if (iz === nz - 1) faces.push([0, cx, cz + d / 2, w]);
      if (ix === 0) faces.push([-Math.PI / 2, cx - w / 2, cz, d]);
      if (ix === nx - 1) faces.push([Math.PI / 2, cx + w / 2, cz, d]);

      // shop fronts: neon signs + awnings (matches the facade shader's shop condition)
      if (style !== 2 && h > 8) {
        for (const [rot, fx, fz, fw] of faces) {
          const n = clamp(Math.floor(fw / 9), 1, 3), seg = fw / n;
          for (let s = 0; s < n; s++) {
            if (r() < 0.25) continue;
            const along = -fw / 2 + seg * (s + 0.5) + (r() - 0.5) * (seg - 6) * 0.5;
            const sw = Math.min(seg - 1.2, 3.5 + r() * 2.5);
            cell.signs.push({ fx, fz, rot, along, w: sw, name: Math.floor(r() * SHOP_COUNT) });
            if (r() < 0.45) cell.awnings.push({ fx, fz, rot, along, w: sw + 0.6, c: pick(AWNINGS) });
          }
        }
      }
      // fire escapes on residential mid-rises
      if (kind === 'mid' && style === 2 && h > 12 && faces.length && r() < 0.55) {
        const [rot, fx, fz, fw] = faces[Math.floor(r() * faces.length)];
        cell.escapes.push({ fx, fz, rot, along: (r() - 0.5) * Math.max(0, fw - 7), floors: Math.floor((h - 3) / 3.0) });
      }

      if (kind === 'tower' && r() < 0.65) {
        const s = 0.55 + r() * 0.25, h2 = 10 + r() * h * 0.35;
        box(cx, cz, w * s, d * s, top, h2, color, style);
        top += h2;
        if (r() < 0.5) {
          const s2 = s * 0.6, h3 = 6 + r() * 12;
          box(cx, cz, w * s2, d * s2, top, h3, color, style);
          top += h3;
        }
        if (r() < 0.6) box(cx, cz, 0.5, 0.5, top, 8 + r() * 18, '#3a3d42', 0);
      } else if (kind !== 'house') {
        // parapet + rooftop plant
        const pc = '#6f6c66', pt = 0.3, ph = 1.0;
        box(cx, cz - d / 2 + pt / 2, w, pt, top, ph, pc, 0);
        box(cx, cz + d / 2 - pt / 2, w, pt, top, ph, pc, 0);
        box(cx - w / 2 + pt / 2, cz, pt, d - pt * 2, top, ph, pc, 0);
        box(cx + w / 2 - pt / 2, cz, pt, d - pt * 2, top, ph, pc, 0);
        const n = 1 + Math.floor(r() * 3);
        for (let k = 0; k < n; k++) {
          box(cx + (r() - 0.5) * w * 0.5, cz + (r() - 0.5) * d * 0.5, 2 + r() * 3, 2 + r() * 3, top, 1.2 + r() * 1.8, '#8a8c8f', 0);
        }
        if (style === 2 && r() < 0.45 && w > 10 && d > 10) {
          cell.towers.push({ x: cx + (r() - 0.5) * (w - 8), y: top, z: cz + (r() - 0.5) * (d - 8), s: 0.85 + r() * 0.3 });
        }
        if (faces.length && r() < 0.3 && w > 12) {
          const [rot, fx, fz] = faces[Math.floor(r() * faces.length)];
          cell.billboards.push({ fx, fz, rot, y: top, ad: Math.floor(r() * AD_COUNT) });
        }
      } else {
        box(cx, cz, w * 0.9, d * 0.9, top, 1.2, pick(PALETTE.roof), 0);
        top += 1.2;
      }
      footprint.h = top;
    }
  }
  return cell;
}
