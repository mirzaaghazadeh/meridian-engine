import * as THREE from 'three';
import { CELL } from './CityGen.js';
import { addWetness, makeCanvas, colorTex, normalTex, speckle, blotches } from './Materials.js';

/**
 * Road surface: one large plane that re-centres on the player in whole-cell steps,
 * so a single draw call covers the visible street grid. The albedo tile (one cell)
 * carries markings, tyre wear, patches and stains; a finer tiling normal map adds
 * aggregate detail. Puddles appear in low spots when it rains (see addWetness).
 */
function roadAlbedo() {
  const N = 2048, S = N / CELL;
  return makeCanvas(N, (g) => {
    g.fillStyle = '#34353a'; g.fillRect(0, 0, N, N);
    // per-cell rect helper that wraps across tile edges
    const rect = (x, y, w, h) => {
      for (const ox of [-CELL, 0, CELL]) for (const oy of [-CELL, 0, CELL]) g.fillRect((x + ox) * S, (y + oy) * S, w * S, h * S);
    };
    blotches(g, N, 60, 40, 220, 'rgba(15,15,18,A)', 0.35);
    blotches(g, N, 30, 60, 260, 'rgba(90,90,95,A)', 0.12);
    speckle(g, N, 120000, 2.0, 0.12, 0.25);

    // asphalt repair patches
    for (let k = 0; k < 10; k++) {
      g.fillStyle = `rgba(${Math.random() < 0.5 ? '25,25,28' : '70,70,74'},0.5)`;
      const x = Math.random() < 0.5 ? -8 + Math.random() * 10 : 12 + Math.random() * 70;
      const y = x < 10 ? 12 + Math.random() * 70 : -8 + Math.random() * 10;
      rect(x, y, 1.5 + Math.random() * 4, 1.5 + Math.random() * 4);
    }
    // tyre wear: two darker, smoother tracks per lane
    g.fillStyle = 'rgba(10,10,12,0.22)';
    for (const c of [-5, 5]) for (const o of [-0.9, 0.9]) {
      rect(c + o - 0.35, 0, 0.7, CELL);
      rect(0, c + o - 0.35, CELL, 0.7);
    }
    // oil drips in lane centres near stop lines
    for (const [x, y] of [[5, 18], [-5, 82], [82, 5], [18, -5]]) {
      for (let k = 0; k < 6; k++) {
        const px = (((x + (Math.random() - 0.5) * 2) % CELL) + CELL) % CELL, py = (((y + (Math.random() - 0.5) * 3) % CELL) + CELL) % CELL;
        const gr = g.createRadialGradient(px * S, py * S, 0, px * S, py * S, 14 + Math.random() * 14);
        gr.addColorStop(0, 'rgba(8,8,10,0.35)'); gr.addColorStop(1, 'rgba(8,8,10,0)');
        g.fillStyle = gr; g.fillRect(px * S - 30, py * S - 30, 60, 60);
      }
    }
    // paint gets a worn look: draw markings with slight alpha noise
    const paint = (col, fn) => { g.fillStyle = col; fn(); };
    paint('rgba(214,170,48,0.92)', () => {
      rect(-0.45, 15, 0.2, 70); rect(0.25, 15, 0.2, 70);
      rect(15, -0.45, 70, 0.2); rect(15, 0.25, 70, 0.2);
    });
    paint('rgba(225,225,220,0.85)', () => {
      rect(-9.25, 15, 0.18, 70); rect(9.07, 15, 0.18, 70); rect(15, -9.25, 70, 0.18); rect(15, 9.07, 70, 0.18);
      for (let x = -9; x < 9; x += 1.25) {
        rect(x, 11, 0.6, 3.4); rect(x, 85.6, 0.6, 3.4); rect(11, x, 3.4, 0.6); rect(85.6, x, 3.4, 0.6);
      }
      rect(0.4, 15.0, 9.2, 0.45); rect(-9.6, 84.55, 9.2, 0.45); rect(84.55, 0.4, 0.45, 9.2); rect(15.0, -9.6, 0.45, 9.2);
    });
    // grime over everything, paint included, so markings look worn
    speckle(g, N, 60000, 2.5, 0.35, 0);
    // manholes
    for (const [x, y] of [[4, 40], [-4, 63], [40, -4], [63, 4]]) {
      const px = ((x % CELL) + CELL) % CELL, py = ((y % CELL) + CELL) % CELL;
      g.fillStyle = '#26272a'; g.beginPath(); g.arc(px * S, py * S, 0.38 * S, 0, 7); g.fill();
      g.strokeStyle = '#4a4b4f'; g.lineWidth = 3; g.stroke();
    }
  });
}

export class Ground {
  constructor(scene, maxAniso) {
    const tiles = 14;
    const aniso = Math.min(16, maxAniso);
    const map = colorTex(roadAlbedo(), tiles, aniso);
    const h = makeCanvas(512, (g, s) => { g.fillStyle = '#808080'; g.fillRect(0, 0, s, s); speckle(g, s, 30000, 2.2, 0.55); });
    const normalMap = normalTex(h, 2.5, tiles * 30, aniso);
    this.mat = addWetness(new THREE.MeshStandardMaterial({
      map, normalMap, normalScale: new THREE.Vector2(0.6, 0.6), roughness: 0.9,
    }), { puddles: true, key: 'road' });
    const geo = new THREE.PlaneGeometry(CELL * tiles, CELL * tiles);
    geo.rotateX(-Math.PI / 2);
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.receiveShadow = true;
    scene.add(this.mesh);
  }

  update(x, z) {
    this.mesh.position.set(Math.round(x / CELL) * CELL, 0, Math.round(z / CELL) * CELL);
  }
}
