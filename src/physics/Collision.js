import { CELL, ROAD_HALF, CURB_H, getCell, claimedSpots } from '../world/CityGen.js';

/**
 * Static-world collision queries. The world is a grid, so a query only has to
 * look at the 1-4 cells its bounds overlap; no spatial index is needed.
 */

/** Push a circle (pos.x, pos.z, radius r) out of buildings and props. Returns true on contact. */
export function collideCircle(pos, r, outN) {
  let hit = false, nx = 0, nz = 0;
  const i0 = Math.floor((pos.x - r) / CELL), i1 = Math.floor((pos.x + r) / CELL);
  const j0 = Math.floor((pos.z - r) / CELL), j1 = Math.floor((pos.z + r) / CELL);
  for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
    const c = getCell(i, j);
    for (const b of c.buildings) {
      if (pos.x < b.minX - r || pos.x > b.maxX + r || pos.z < b.minZ - r || pos.z > b.maxZ + r) continue;
      const cx = Math.max(b.minX, Math.min(pos.x, b.maxX));
      const cz = Math.max(b.minZ, Math.min(pos.z, b.maxZ));
      let dx = pos.x - cx, dz = pos.z - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 >= r * r) continue;
      if (d2 > 1e-10) {
        const d = Math.sqrt(d2);
        dx /= d; dz /= d;
        pos.x = cx + dx * r; pos.z = cz + dz * r;
        nx += dx; nz += dz;
      } else {
        // centre is inside the box: leave through the nearest face
        const l = pos.x - b.minX, rr = b.maxX - pos.x, bk = pos.z - b.minZ, f = b.maxZ - pos.z;
        const m = Math.min(l, rr, bk, f);
        if (m === l) { pos.x = b.minX - r; nx -= 1; }
        else if (m === rr) { pos.x = b.maxX + r; nx += 1; }
        else if (m === bk) { pos.z = b.minZ - r; nz -= 1; }
        else { pos.z = b.maxZ + r; nz += 1; }
      }
      hit = true;
    }
    for (const o of c.obstacles) {
      if (o.spot && claimedSpots.has(o.spot)) continue;
      const dx = pos.x - o.x, dz = pos.z - o.z, min = r + o.r;
      const d2 = dx * dx + dz * dz;
      if (d2 >= min * min || d2 < 1e-10) continue;
      const d = Math.sqrt(d2), ux = dx / d, uz = dz / d;
      pos.x = o.x + ux * min; pos.z = o.z + uz * min;
      nx += ux; nz += uz;
      hit = true;
    }
  }
  if (outN) {
    const l = Math.hypot(nx, nz) || 1;
    outN.x = nx / l; outN.z = nz / l;
  }
  return hit;
}

/** Height of the walkable surface: curbs/blocks are raised, roads are at 0. */
export function groundHeight(x, z) {
  const lx = x - Math.floor(x / CELL) * CELL, lz = z - Math.floor(z / CELL) * CELL;
  return lx > ROAD_HALF && lx < CELL - ROAD_HALF && lz > ROAD_HALF && lz < CELL - ROAD_HALF ? CURB_H : 0;
}

/** Is a point inside (or within m of) a building volume? Used by the camera. */
export function pointBlocked(x, y, z, m) {
  const c = getCell(Math.floor(x / CELL), Math.floor(z / CELL));
  for (const b of c.buildings) {
    if (y < b.h + m && x > b.minX - m && x < b.maxX + m && z > b.minZ - m && z < b.maxZ + m) return true;
  }
  return false;
}
