import { CELL, CURB_H, getCell, claimedSpots } from '../world/CityGen.js';
import { TYPES } from '../entities/Vehicle.js';

/**
 * Bullet / line-of-sight queries against the whole world:
 * ground, buildings (AABBs), props (vertical cylinders), parked dummies (OBBs),
 * live vehicles (OBBs) and characters (vertical cylinders).
 * Cells along the ray are visited front-to-back with a 2D grid walk (DDA).
 */

const hit = { t: 0, x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0, kind: '', ref: null };

function slab(o, d, mn, mx) {
  if (Math.abs(d) < 1e-9) return o < mn || o > mx ? null : [-Infinity, Infinity, 0];
  let t1 = (mn - o) / d, t2 = (mx - o) / d, s = -1;
  if (t1 > t2) { const k = t1; t1 = t2; t2 = k; s = 1; }
  return [t1, t2, s];
}

/** Ray vs axis-aligned box. Returns entry t and the face normal axis/sign. */
function rayBox(ox, oy, oz, dx, dy, dz, x0, y0, z0, x1, y1, z1, out) {
  const a = slab(ox, dx, x0, x1); if (!a) return false;
  const b = slab(oy, dy, y0, y1); if (!b) return false;
  const c = slab(oz, dz, z0, z1); if (!c) return false;
  let tn = a[0], axis = 0, sign = a[2];
  if (b[0] > tn) { tn = b[0]; axis = 1; sign = b[2]; }
  if (c[0] > tn) { tn = c[0]; axis = 2; sign = c[2]; }
  const tf = Math.min(a[1], b[1], c[1]);
  if (tn > tf || tf < 0 || tn < 0) return false;
  out.t = tn; out.axis = axis; out.sign = sign;
  return true;
}

const box = { t: 0, axis: 0, sign: 0 };

/** Ray vs oriented box (rotation about Y by `h`, centred at (cx, cz)). */
function rayOBB(ox, oy, oz, dx, dy, dz, cx, cz, h, hw, hl, y0, y1, best, kind, ref) {
  const s = Math.sin(h), c = Math.cos(h);
  const rx = ox - cx, rz = oz - cz;
  const lx = rx * c - rz * s, lz = rx * s + rz * c;
  const ldx = dx * c - dz * s, ldz = dx * s + dz * c;
  if (!rayBox(lx, oy, lz, ldx, dy, ldz, -hw, y0, -hl, hw, y1, hl, box) || box.t >= best.t) return;
  best.t = box.t; best.kind = kind; best.ref = ref;
  // local normal -> world (local x axis = (c, 0, -s), local z axis = (s, 0, c))
  if (box.axis === 0) { best.nx = c * box.sign; best.ny = 0; best.nz = -s * box.sign; }
  else if (box.axis === 1) { best.nx = 0; best.ny = box.sign; best.nz = 0; }
  else { best.nx = s * box.sign; best.ny = 0; best.nz = c * box.sign; }
}

function rayCylinder(ox, oy, oz, dx, dy, dz, cx, cz, r, y0, y1, best, kind, ref) {
  const fx = ox - cx, fz = oz - cz;
  const a = dx * dx + dz * dz;
  if (a < 1e-9) return;
  const b = 2 * (fx * dx + fz * dz), c = fx * fx + fz * fz - r * r;
  const disc = b * b - 4 * a * c;
  if (disc < 0) return;
  const t = (-b - Math.sqrt(disc)) / (2 * a);
  if (t < 0 || t >= best.t) return;
  const y = oy + dy * t;
  if (y < y0 || y > y1) return;
  best.t = t; best.kind = kind; best.ref = ref;
  const px = fx + dx * t, pz = fz + dz * t, l = Math.hypot(px, pz) || 1;
  best.nx = px / l; best.ny = 0; best.nz = pz / l;
}

function testCell(i, j, ox, oy, oz, dx, dy, dz, best) {
  const c = getCell(i, j);
  for (const b of c.buildings) {
    if (rayBox(ox, oy, oz, dx, dy, dz, b.minX, 0, b.minZ, b.maxX, b.h, b.maxZ, box) && box.t < best.t) {
      best.t = box.t; best.kind = 'building'; best.ref = null;
      best.nx = box.axis === 0 ? box.sign : 0; best.ny = box.axis === 1 ? box.sign : 0; best.nz = box.axis === 2 ? box.sign : 0;
    }
  }
  for (const o of c.obstacles) {
    if (o.spot) continue;
    rayCylinder(ox, oy, oz, dx, dy, dz, o.x, o.z, o.r, 0, o.h || 2, best, 'prop', null);
  }
  for (const p of c.parked) {
    if (claimedSpots.has(p.id)) continue;
    const t = TYPES[p.type];
    rayOBB(ox, oy, oz, dx, dy, dz, p.x, p.z, p.h, t.width / 2, t.len / 2, 0.25, 1.45, best, 'parked', p);
  }
}

/**
 * Cast a ray (unit direction) up to maxT. `cars` / `chars` are dynamic objects;
 * `ignore` is skipped (the shooter). Returns a shared hit object or null.
 */
export function raycast(ox, oy, oz, dx, dy, dz, maxT, { cars = [], peds = [], cops = [], player = null, ignore = null } = {}) {
  const best = hit;
  best.t = maxT; best.kind = ''; best.ref = null;

  // ground (road at 0, blocks at curb height)
  if (dy < -1e-6) {
    let t = -oy / dy;
    const gx = ox + dx * t, gz = oz + dz * t;
    const lx = gx - Math.floor(gx / CELL) * CELL, lz = gz - Math.floor(gz / CELL) * CELL;
    if (lx > 10 && lx < 90 && lz > 10 && lz < 90) t = (CURB_H - oy) / dy;
    if (t > 0 && t < best.t) { best.t = t; best.kind = 'ground'; best.nx = 0; best.ny = 1; best.nz = 0; best.ref = null; }
  }

  // static world: walk the grid cells the ray crosses, front to back
  let i = Math.floor(ox / CELL), j = Math.floor(oz / CELL);
  const stepI = dx > 0 ? 1 : -1, stepJ = dz > 0 ? 1 : -1;
  const tdx = Math.abs(dx) > 1e-9 ? CELL / Math.abs(dx) : Infinity;
  const tdz = Math.abs(dz) > 1e-9 ? CELL / Math.abs(dz) : Infinity;
  let tmx = Math.abs(dx) > 1e-9 ? ((dx > 0 ? (i + 1) * CELL - ox : ox - i * CELL) / Math.abs(dx)) : Infinity;
  let tmz = Math.abs(dz) > 1e-9 ? ((dz > 0 ? (j + 1) * CELL - oz : oz - j * CELL) / Math.abs(dz)) : Infinity;
  for (let k = 0; k < 12; k++) {
    testCell(i, j, ox, oy, oz, dx, dy, dz, best);
    const tExit = Math.min(tmx, tmz);
    if (best.t <= tExit || tExit > maxT) break;
    if (tmx < tmz) { i += stepI; tmx += tdx; } else { j += stepJ; tmz += tdz; }
  }

  for (const v of cars) {
    if (v === ignore) continue;
    const ddx = v.pos.x - ox, ddz = v.pos.z - oz;
    if (ddx * ddx + ddz * ddz > (best.t + 8) ** 2) continue;
    rayOBB(ox, oy, oz, dx, dy, dz, v.pos.x, v.pos.z, v.heading, v.spec.width / 2, v.spec.len / 2, v.y + 0.25, v.y + v.height, best, 'car', v);
  }
  for (const p of peds) {
    if (p.state === 'dead' || p.state === 'down') continue;
    rayCylinder(ox, oy, oz, dx, dy, dz, p.pos.x, p.pos.z, 0.32, p.pos.y, p.pos.y + 1.75, best, 'ped', p);
  }
  for (const c of cops) {
    if (c.state === 'dead') continue;
    rayCylinder(ox, oy, oz, dx, dy, dz, c.pos.x, c.pos.z, 0.34, c.pos.y, c.pos.y + 1.8, best, 'cop', c);
  }
  if (player && player !== ignore && !player.vehicle && !player.dead) {
    rayCylinder(ox, oy, oz, dx, dy, dz, player.pos.x, player.pos.z, 0.32, player.pos.y, player.pos.y + 1.75, best, 'player', player);
  }

  if (!best.kind) return null;
  best.x = ox + dx * best.t; best.y = oy + dy * best.t; best.z = oz + dz * best.t;
  return best;
}
