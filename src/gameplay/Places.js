import { CELL, LANE, WALK_OFF, getCell, districtDensity } from '../world/CityGen.js';
import { hash2 } from '../core/math.js';

/** Helpers for picking believable spots in the city, and naming districts. */

const DOWNTOWN = ['Downtown', 'Financial District', 'Midtown', 'Union Square', 'The Exchange'];
const MID = ['Harbor Heights', 'Eastgate', 'Ironworks', 'Old Town', 'Northside', 'Little Brook', 'Canal Row', 'Westfield'];
const SUBURB = ['Willow Park', 'Cedar Hills', 'Pinecrest', 'Maple Grove', 'Sunset Flats', 'Briar Glen', 'Oak Hollow'];

/** Districts are 4x4-block regions; their names depend on how built-up they are. */
export function districtAt(x, z) {
  const ri = Math.floor(Math.floor(x / CELL) / 4), rj = Math.floor(Math.floor(z / CELL) / 4);
  const d = districtDensity(ri * 4 + 2, rj * 4 + 2);
  const list = d > 0.7 ? DOWNTOWN : d > 0.4 ? MID : SUBURB;
  const name = list[Math.floor(hash2(ri, rj, 31) * list.length)];
  return { id: ri + ',' + rj, name, kind: d > 0.7 ? 'Central Meridian' : d > 0.4 ? 'Meridian City' : 'Outer Meridian' };
}

/** A point on a sidewalk, rMin..rMax from (cx, cz). */
export function sidewalkPoint(cx, cz, rMin, rMax) {
  for (let k = 0; k < 20; k++) {
    const a = Math.random() * Math.PI * 2, d = rMin + Math.random() * (rMax - rMin);
    const x = cx + Math.cos(a) * d, z = cz + Math.sin(a) * d;
    const i = Math.floor(x / CELL), j = Math.floor(z / CELL);
    if (getCell(i, j).type === 'park' && k < 15) continue;
    const e = Math.floor(Math.random() * 4), t = 25 + Math.random() * 50;
    const lo = WALK_OFF - 0.6, hi = CELL - lo;
    const px = e === 0 || e === 1 ? t : e === 2 ? lo : hi;
    const pz = e === 0 ? lo : e === 1 ? hi : t;
    return { x: i * CELL + px, z: j * CELL + pz, i, j };
  }
  return { x: cx + rMin, z: cz };
}

/** A point in a traffic lane mid-block, rMin..rMax from (cx, cz). */
export function roadPoint(cx, cz, rMin, rMax) {
  const a = Math.random() * Math.PI * 2, d = rMin + Math.random() * (rMax - rMin);
  const nx = Math.round((cx + Math.cos(a) * d) / CELL) * CELL, nz = Math.round((cz + Math.sin(a) * d) / CELL) * CELL;
  const alongX = Math.random() < 0.5;
  const off = (Math.random() < 0.5 ? 1 : -1) * LANE;
  return alongX ? { x: nx + CELL / 2, z: nz + off } : { x: nx + off, z: nz + CELL / 2 };
}

export function placeName() {
  const P = ['the airport', 'the stadium', 'Union Station', 'the docks', 'city hall', 'the museum', 'the hospital', 'the casino', 'the mall', 'the university', 'the courthouse', 'the marina'];
  return P[Math.floor(Math.random() * P.length)];
}
