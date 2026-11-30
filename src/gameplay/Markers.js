import * as THREE from 'three';

/**
 * Glowing world markers: mission contacts, destinations, checkpoints and
 * target arrows. A translucent banded cylinder plus a faint sky beam so you can
 * spot them from blocks away.
 */
const VERT = /* glsl */ `
  varying float vY; varying vec2 vUv;
  void main() { vUv = uv; vY = position.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const FRAG = /* glsl */ `
  uniform vec3 uColor; uniform float uTime; uniform float uBeam; varying float vY; varying vec2 vUv;
  void main() {
    float a;
    if (uBeam > 0.5) a = 0.22 * (1.0 - vUv.y);
    else {
      float bands = 0.55 + 0.45 * sin(vUv.y * 18.0 - uTime * 4.0);
      a = (1.0 - vUv.y) * 0.75 * bands + 0.08;
    }
    gl_FragColor = vec4(uColor * 2.2, a);
  }`;

export const MARKER_COLORS = { contact: 0xffc83a, dest: 0x3aa8ff, check: 0xffd23a, target: 0xff3a3a, shop: 0x6fe06a };

export class Markers {
  constructor(scene) {
    this.scene = scene;
    this.ring = new THREE.CylinderGeometry(1, 1, 1, 40, 1, true).translate(0, 0.5, 0);
    this.beamGeo = new THREE.CylinderGeometry(0.3, 0.3, 1, 12, 1, true).translate(0, 0.5, 0);
    this.arrowGeo = new THREE.ConeGeometry(0.45, 0.9, 4).rotateX(Math.PI);
    this.time = { value: 0 };
    this.list = new Set();
  }

  material(color, beam) {
    return new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color(color) }, uTime: this.time, uBeam: { value: beam ? 1 : 0 } },
      vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
  }

  /** kind: contact | dest | check | target. Returns a handle with .set(x, y, z) and .remove(). */
  add(kind, x, z, radius = 1.4, height = 2.4) {
    const color = MARKER_COLORS[kind] ?? 0xffffff;
    const g = new THREE.Group();
    const ring = new THREE.Mesh(this.ring, this.material(color, false));
    ring.scale.set(radius, height, radius);
    const beam = new THREE.Mesh(this.beamGeo, this.material(color, true));
    beam.scale.set(1, 70, 1);
    g.add(ring, beam);
    if (kind === 'target') {
      ring.visible = false;
      const arrow = new THREE.Mesh(this.arrowGeo, new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(3) }));
      arrow.position.y = 4;
      g.add(arrow);
      g.userData.arrow = arrow;
    }
    g.position.set(x, 0.05, z);
    g.renderOrder = 5;
    this.scene.add(g);
    this.list.add(g);
    const handle = {
      kind, x, z, radius, group: g,
      set: (nx, ny, nz) => { handle.x = nx; handle.z = nz; g.position.set(nx, ny ?? 0.05, nz); },
      remove: () => { this.scene.remove(g); this.list.delete(g); g.traverse((o) => o.material?.dispose?.()); },
    };
    return handle;
  }

  update(dt) {
    this.time.value += dt;
    for (const g of this.list) {
      const a = g.userData.arrow;
      if (a) { a.rotation.y += dt * 2; a.position.y = 4 + Math.sin(this.time.value * 3) * 0.3; }
    }
  }
}
