import { hash2 } from '../core/math.js';

/**
 * Traffic signal timing for the intersection at node (ni, nj) = world (ni*CELL, nj*CELL).
 * Pure function of time, so cars, pedestrians and the light meshes always agree
 * without sharing any state. Each node gets its own phase offset.
 */
export const SIGNAL_PERIOD = 18;
const PHASES = [
  { ns: 'g', ew: 'r' },
  { ns: 'y', ew: 'r' },
  { ns: 'r', ew: 'g' },
  { ns: 'r', ew: 'y' },
];

export function signalState(ni, nj, t) {
  const p = SIGNAL_PERIOD;
  let ph = (t + hash2(ni, nj, 5) * p) % p;
  if (ph < 0) ph += p;
  return ph < 7.5 ? PHASES[0] : ph < 9 ? PHASES[1] : ph < 16.5 ? PHASES[2] : PHASES[3];
}
