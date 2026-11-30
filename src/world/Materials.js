import * as THREE from 'three';

/**
 * Shared materials and procedural textures.
 * Every texture is generated at startup from canvas noise, so the project has no
 * art dependencies. Global uniforms (night, wetness, ...) are shared objects:
 * changing U.wet.value updates every material that uses it.
 */
export const U = {
  night: { value: 0 },
  day: { value: 1 },        // daylight reaching building interiors
  litFrac: { value: 0.34 }, // share of windows lit at night
  wet: { value: 0 },
  glass: { value: new THREE.Color(0x0e1418) },
  curtain: { value: new THREE.Color(0x3a4d58) },
};

export const mats = {};

// ---------------------------------------------------------------- textures

export function makeCanvas(size, draw) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d'), size);
  return c;
}

export function colorTex(canvas, repeat = 1, aniso = 8) {
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.repeat.set(repeat, repeat);
  t.anisotropy = aniso;
  return t;
}

/** Tangent-space normal map from a grayscale height canvas (Sobel). */
export function normalTex(heightCanvas, strength = 2, repeat = 1, aniso = 8) {
  const s = heightCanvas.width;
  const src = heightCanvas.getContext('2d').getImageData(0, 0, s, s).data;
  const out = document.createElement('canvas');
  out.width = out.height = s;
  const g = out.getContext('2d');
  const img = g.createImageData(s, s);
  const h = (x, y) => src[(((y + s) % s) * s + ((x + s) % s)) * 4] / 255;
  for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
    const dx = (h(x + 1, y) - h(x - 1, y)) * strength;
    const dy = (h(x, y + 1) - h(x, y - 1)) * strength;
    const l = Math.hypot(dx, dy, 1);
    const i = (y * s + x) * 4;
    img.data[i] = (-dx / l * 0.5 + 0.5) * 255;
    img.data[i + 1] = (dy / l * 0.5 + 0.5) * 255;
    img.data[i + 2] = (1 / l * 0.5 + 0.5) * 255;
    img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(out);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.anisotropy = aniso;
  return t;
}

export function speckle(g, s, n, maxSize, alpha, light = 0.5) {
  for (let k = 0; k < n; k++) {
    const a = alpha * Math.random();
    g.fillStyle = Math.random() < light ? `rgba(255,255,255,${a})` : `rgba(0,0,0,${a})`;
    const sz = 0.6 + Math.random() * maxSize;
    g.fillRect(Math.random() * s, Math.random() * s, sz, sz);
  }
}

/** Soft blotches, used for stains and colour variation. */
export function blotches(g, s, n, rMin, rMax, color, alphaMax) {
  for (let k = 0; k < n; k++) {
    const x = Math.random() * s, y = Math.random() * s, r = rMin + Math.random() * (rMax - rMin);
    for (const ox of [-s, 0, s]) for (const oy of [-s, 0, s]) {
      const gr = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
      gr.addColorStop(0, color.replace('A', (alphaMax * Math.random()).toFixed(3)));
      gr.addColorStop(1, color.replace('A', '0'));
      g.fillStyle = gr;
      g.fillRect(x + ox - r, y + oy - r, r * 2, r * 2);
    }
  }
}

// ---------------------------------------------------------------- shader helpers

const NOISE_GLSL = /* glsl */ `
  float mHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float mNoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mHash(i), mHash(i + vec2(1, 0)), f.x), mix(mHash(i + vec2(0, 1)), mHash(i + vec2(1, 1)), f.x), f.y);
  }
`;

/**
 * Rain response for ground-type materials: darker albedo, glossier surface and,
 * optionally, standing water in low spots (world-space noise mask).
 */
export function addWetness(material, { puddles = false, key = 'wet' } = {}) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uWet = U.wet;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWetPos;')
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
        vWetPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uWet; varying vec3 vWetPos; ${NOISE_GLSL}
        float wetPuddle = 0.0;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        ${puddles ? `wetPuddle = smoothstep(0.58, 0.66, mNoise(vWetPos.xz * 0.11) * 0.7 + mNoise(vWetPos.xz * 0.5) * 0.3) * smoothstep(0.3, 0.9, uWet);` : ''}
        diffuseColor.rgb *= mix(1.0, 0.55, uWet) * mix(1.0, 0.6, wetPuddle);`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, roughnessFactor * 0.35, uWet);
        roughnessFactor = mix(roughnessFactor, 0.03, wetPuddle);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        normal = normalize(mix(normal, normalize(vNormal), wetPuddle));`);
  };
  material.customProgramCacheKey = () => key + (puddles ? '-p' : '');
  return material;
}

// ---------------------------------------------------------------- building facade shader

/**
 * Facades are unit boxes scaled per instance, so the shader rebuilds facade-space
 * coordinates from the instance matrix and draws windows procedurally.
 * Behind each window it ray-marches a fake room ("interior mapping"): the view
 * ray is intersected with the room's walls, floor and ceiling, which gives real
 * parallax depth for no extra geometry. Rooms show faint daylight by day and
 * warm lamp light at night; glass reflections come from the PBR pipeline.
 */
function makeBuildingMaterial() {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.88, metalness: 0.0 });
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      uNight: U.night, uDay: U.day, uLitFrac: U.litFrac, uGlass: U.glass, uCurtain: U.curtain, uWet: U.wet,
    });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute float aStyle;
        varying vec2 vFacadeUV; varying vec2 vFace; varying vec3 vFaceN; varying vec3 vBWorld;
        varying float vStyle; varying float vSeed; varying float vBaseY; varying float vRoof;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        {
          vec3 sc = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
          vec3 lp = position * sc;
          vFacadeUV = vec2(0.0); vFace = vec2(0.0); vRoof = 0.0; vFaceN = normal;
          if (abs(normal.x) > 0.5) { vFacadeUV = vec2(lp.z + sc.z * 0.5, lp.y); vFace = vec2(sc.z, sc.y); }
          else if (abs(normal.z) > 0.5) { vFacadeUV = vec2(lp.x + sc.x * 0.5, lp.y); vFace = vec2(sc.x, sc.y); }
          else { vRoof = 1.0; }
          vStyle = aStyle;
          vSeed = fract(sin(dot(instanceMatrix[3].xz, vec2(12.9898, 78.233))) * 43758.5453);
          vBaseY = instanceMatrix[3].y;
          vBWorld = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
        }`);

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uNight; uniform float uDay; uniform float uLitFrac; uniform float uWet;
        uniform vec3 uGlass; uniform vec3 uCurtain;
        varying vec2 vFacadeUV; varying vec2 vFace; varying vec3 vFaceN; varying vec3 vBWorld;
        varying float vStyle; varying float vSeed; varying float vBaseY; varying float vRoof;
        ${NOISE_GLSL}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float winMask = 0.0, blind = 0.0, frameM = 0.0, panel = 0.0;
        vec3 room = vec3(0.0);
        bool curtain = vStyle > 2.5;
        if (vRoof > 0.5) {
          // tar / gravel roofs regardless of facade colour
          diffuseColor.rgb = vec3(0.16, 0.16, 0.155) * (0.8 + 0.25 * mNoise(vBWorld.xz * 6.0) + 0.15 * mNoise(vBWorld.xz * 0.4)) * (0.85 + 0.3 * vSeed);
        } else {
          // weathering: broad tint variation, rain streaks, grime at street level
          diffuseColor.rgb *= 0.86 + 0.18 * mNoise(vFacadeUV * 0.11 + vSeed * 13.0);
          float streak = mNoise(vec2(vFacadeUV.x * 1.3, vFacadeUV.y * 0.06) + vSeed * 50.0);
          diffuseColor.rgb *= 1.0 - 0.14 * smoothstep(0.55, 0.95, streak);
          diffuseColor.rgb *= mix(0.62, 1.0, smoothstep(0.1, 1.8, vBWorld.y));
        }
        if (vStyle > 0.5 && vRoof < 0.5) {
          vec2 cellSz = vStyle < 1.5 ? vec2(3.0, 3.5) : (vStyle < 2.5 ? vec2(3.4, 3.0) : vec2(1.6, 3.6));
          vec2 inset = vStyle < 1.5 ? vec2(0.13, 0.2) : (vStyle < 2.5 ? vec2(0.25, 0.22) : vec2(0.03, 0.07));
          bool shop = vBaseY < 1.0 && abs(vStyle - 2.0) > 0.5 && vFace.y > 8.0;
          float y0 = shop ? 4.8 : 0.9;
          float nW = floor(vFace.x / cellSz.x);
          float nH = floor((vFace.y - y0 - 0.7) / cellSz.y);
          vec2 g = vec2((vFacadeUV.x - (vFace.x - nW * cellSz.x) * 0.5) / cellSz.x, (vFacadeUV.y - y0) / cellSz.y);
          bool inWin = false; bool isShop = false;
          vec2 winId = vec2(0.0), roomP = vec2(0.0), roomSz = cellSz, fl = vec2(0.0);
          if (curtain) panel = 1.0;
          if (g.x > 0.0 && g.x < nW && g.y > 0.0 && g.y < nH) {
            vec2 f = fract(g);
            vec2 lo = inset, hi = vec2(1.0 - inset.x, 1.0 - inset.y * 0.6);
            vec2 fm = f * cellSz;
            vec2 dOut = max(lo * cellSz - fm, fm - hi * cellSz);
            float outside = max(dOut.x, dOut.y);
            if (outside < 0.0) {
              inWin = true; winId = floor(g); roomP = fm;
              fl = (f - lo) / (hi - lo);
              // mullion splitting wide office windows
              if (vStyle < 1.5 && abs(fl.x - 0.5) * (hi.x - lo.x) * cellSz.x < 0.035) { inWin = false; frameM = 1.0; }
            } else if (outside < 0.07) frameM = 1.0;
            else if (!curtain && dOut.y > 0.0 && fm.y < lo.y * cellSz.y && fm.y > lo.y * cellSz.y - 0.12 && dOut.x < 0.08) {
              diffuseColor.rgb *= 1.18;   // sill
            }
          }
          if (shop && vFacadeUV.y > 0.35 && vFacadeUV.y < 3.9) {
            float su = vFacadeUV.x / 4.2, fx = fract(su);
            if (fx > 0.04 && fx < 0.96) {
              inWin = true; isShop = true; winId = vec2(floor(su), -1.0);
              roomSz = vec2(4.2 * 0.92, 3.55); roomP = vec2((fx - 0.04) * 4.2, vFacadeUV.y - 0.35);
              fl = roomP / roomSz;
            } else frameM = 1.0;
          }
          if (shop && vFacadeUV.y > 3.9 && vFacadeUV.y < 4.6) diffuseColor.rgb *= 0.35;   // signage band
          if (frameM > 0.5) diffuseColor.rgb = vec3(0.07, 0.075, 0.08);
          if (inWin) {
            winMask = 1.0;
            float rnd = mHash(winId + vec2(vSeed * 91.0, vFace.x * 0.37 + vFace.y * 0.11 + vFaceN.x * 3.0 + vFaceN.z * 7.0));
            float lit = isShop ? 1.0 : step(1.0 - uLitFrac, rnd);
            // --- interior mapping ---
            vec3 N = vFaceN;
            vec3 T = abs(N.x) > 0.5 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0);
            vec3 V = normalize(vBWorld - cameraPosition);
            vec3 rd = vec3(dot(V, T), V.y, max(dot(V, -N), 0.02));
            float depth = isShop ? 7.0 : 3.5 + rnd * 2.5;
            float tx = rd.x > 0.0 ? (roomSz.x - roomP.x) / max(rd.x, 1e-4) : roomP.x / max(-rd.x, 1e-4);
            float ty = rd.y > 0.0 ? (roomSz.y - roomP.y) / max(rd.y, 1e-4) : roomP.y / max(-rd.y, 1e-4);
            float tz = depth / rd.z;
            float t = min(min(tx, ty), tz);
            vec3 hit = vec3(roomP, 0.0) + rd * t;
            float tone = mHash(winId * 3.1 + vSeed);
            vec3 wallC = mix(vec3(0.78, 0.72, 0.62), vec3(0.62, 0.67, 0.70), step(0.5, tone));
            vec3 surf;
            if (t == tz) {
              surf = wallC;
              // a piece of furniture / picture on the back wall
              vec2 q = vec2(hit.x / roomSz.x, hit.y / roomSz.y);
              if (isShop) {
                // shelving with products along the back wall
                float row = floor(hit.y / 0.55);
                float item = floor(hit.x / 0.32);
                vec3 prod = 0.35 + 0.6 * vec3(mHash(vec2(item, row) + 1.3), mHash(vec2(item, row) + 7.1), mHash(vec2(item, row) + 3.7));
                if (hit.y < 2.4 && fract(hit.y / 0.55) > 0.15) surf = mix(surf, prod, 0.85);
                else if (hit.y < 2.4) surf *= 0.4;
              } else if (abs(q.x - (0.3 + tone * 0.4)) < 0.18 && q.y > 0.25 && q.y < 0.55) surf *= 0.45;
            } else if (t == tx) surf = wallC * 0.8;
            else if (rd.y < 0.0) surf = isShop ? vec3(0.55, 0.53, 0.5) : vec3(0.30, 0.22, 0.15);
            else surf = vec3(0.9);
            float corner = smoothstep(0.0, 0.6, min(min(hit.x, roomSz.x - hit.x), min(hit.y, roomSz.y - hit.y)));
            surf *= 0.6 + 0.4 * corner;
            float h2 = mHash(winId * 1.37 + vSeed);
            vec3 lamp = h2 > 0.8 ? vec3(0.8, 0.9, 1.0) : (h2 > 0.7 ? vec3(1.0, 0.92, 0.8) : vec3(1.0, 0.72, 0.42));
            float bright = 0.35 + 0.75 * mHash(winId * 5.7 + vSeed * 2.0);
            float fade = exp(-t * 0.12);
            room = surf * uDay * 0.06 * fade + surf * lamp * lit * uNight * bright * (isShop ? 0.9 : 0.6) * (0.35 + 0.65 * fade);
            // ceiling light panel glow
            if (t == ty && rd.y > 0.0) room += lamp * lit * uNight * bright * 0.9 * smoothstep(0.35, 0.0, abs(hit.x / roomSz.x - 0.5)) * smoothstep(1.2, 0.0, abs(hit.z - depth * 0.5));
            // blinds / curtains on some windows
            float bl = mHash(winId * 7.3 + vSeed * 3.0);
            if (!isShop && bl > 0.74) {
              float level = 1.0 - (bl - 0.74) / 0.26 * 0.85;
              if (fl.y > level) {
                blind = 1.0;
                float slat = 0.85 + 0.15 * step(0.5, fract(vFacadeUV.y * 12.0));
                room = vec3(0.62, 0.58, 0.52) * slat * (uDay * 0.07 + uNight * lit * lamp * bright * 0.45);
              }
            }
            float fres = 0.04 + 0.96 * pow(1.0 - clamp(dot(-V, N), 0.0, 1.0), 5.0);
            room *= 1.0 - fres;
          }
        }
        if (curtain && winMask < 0.5 && vRoof < 0.5 && vBaseY > 1.0 || (curtain && winMask < 0.5 && vRoof < 0.5 && vFacadeUV.y > 4.8)) {
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.16, 0.18, 0.2), 0.7);
        }
        // street-level bounce from lamps and shop fronts at night
        vec3 bounce = diffuseColor.rgb * vec3(1.0, 0.75, 0.5) * uNight * 0.22 * exp(-max(vBWorld.y - 0.5, 0.0) / 7.0) * (1.0 - vRoof);
        diffuseColor.rgb = mix(diffuseColor.rgb, curtain ? uCurtain : uGlass, winMask);
        diffuseColor.rgb *= mix(1.0, 0.78, uWet);`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, 0.035, winMask);
        roughnessFactor = mix(roughnessFactor, 0.35, frameM);
        roughnessFactor *= mix(1.0, 0.7, uWet);`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
        metalnessFactor = mix(metalnessFactor, curtain ? 0.45 : 0.0, winMask);
        metalnessFactor = mix(metalnessFactor, 0.6, frameM);`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        totalEmissiveRadiance += room * winMask + bounce * (1.0 - winMask);`);
  };
  m.customProgramCacheKey = () => 'meridian-building-v2';
  return m;
}

// ---------------------------------------------------------------- init

export function initMaterials(renderer) {
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());

  // concrete sidewalk slabs, 1.5 m joints; texture covers 3 m
  const pavH = makeCanvas(512, (g, s) => {
    g.fillStyle = '#808080'; g.fillRect(0, 0, s, s);
    speckle(g, s, 9000, 2, 0.25);
    g.fillStyle = '#3a3a3a';
    for (let k = 0; k <= 2; k++) { const p = (k * s) / 2; g.fillRect(p - 2, 0, 4, s); g.fillRect(0, p - 2, s, 4); }
  });
  const pavC = makeCanvas(512, (g, s) => {
    g.fillStyle = '#8e8b85'; g.fillRect(0, 0, s, s);
    blotches(g, s, 26, 20, 90, 'rgba(60,55,50,A)', 0.16);
    blotches(g, s, 12, 30, 110, 'rgba(255,250,240,A)', 0.1);
    speckle(g, s, 14000, 1.8, 0.18);
    g.fillStyle = 'rgba(40,38,35,0.55)';
    for (let k = 0; k <= 2; k++) { const p = (k * s) / 2; g.fillRect(p - 2, 0, 4, s); g.fillRect(0, p - 2, s, 4); }
    // gum spots and cracks
    g.strokeStyle = 'rgba(30,30,30,0.35)'; g.lineWidth = 1.2;
    for (let k = 0; k < 6; k++) {
      let x = Math.random() * s, y = Math.random() * s; g.beginPath(); g.moveTo(x, y);
      for (let q = 0; q < 8; q++) { x += (Math.random() - 0.5) * 40; y += (Math.random() - 0.5) * 40; g.lineTo(x, y); }
      g.stroke();
    }
  });
  const slabRepeat = 80 / 3;
  mats.sidewalk = addWetness(new THREE.MeshStandardMaterial({
    map: colorTex(pavC, slabRepeat, aniso), normalMap: normalTex(pavH, 3, slabRepeat, aniso), roughness: 0.92,
  }), { key: 'sidewalk' });

  // grass
  const grassC = makeCanvas(512, (g, s) => {
    g.fillStyle = '#4a6b33'; g.fillRect(0, 0, s, s);
    blotches(g, s, 40, 20, 80, 'rgba(120,130,50,A)', 0.25);
    blotches(g, s, 40, 20, 80, 'rgba(20,45,15,A)', 0.3);
    for (let k = 0; k < 30000; k++) {
      const v = Math.random();
      g.fillStyle = v < 0.5 ? `rgba(20,40,10,${Math.random() * 0.35})` : `rgba(150,170,80,${Math.random() * 0.25})`;
      g.fillRect(Math.random() * s, Math.random() * s, 1, 2 + Math.random() * 3);
    }
  });
  const grassH = makeCanvas(256, (g, s) => { g.fillStyle = '#808080'; g.fillRect(0, 0, s, s); speckle(g, s, 9000, 2, 0.5); });
  mats.grass = addWetness(new THREE.MeshStandardMaterial({
    map: colorTex(grassC, 20, aniso), normalMap: normalTex(grassH, 2, 30, aniso), roughness: 0.97,
  }), { key: 'grass' });

  // plaza stone pavers
  const plazaH = makeCanvas(512, (g, s) => {
    g.fillStyle = '#909090'; g.fillRect(0, 0, s, s); speckle(g, s, 6000, 2, 0.2);
    g.fillStyle = '#404040';
    for (let k = 0; k <= 4; k++) { const p = (k * s) / 4; g.fillRect(p - 2, 0, 4, s); }
    for (let r = 0; r < 8; r++) { const y = (r * s) / 8; g.fillRect(0, y - 2, s, 4); }
  });
  const plazaC = makeCanvas(512, (g, s) => {
    g.fillStyle = '#8f887c'; g.fillRect(0, 0, s, s);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 8; r++) {
      const v = 0.8 + Math.random() * 0.3;
      g.fillStyle = `rgba(${150 * v | 0},${143 * v | 0},${131 * v | 0},1)`;
      g.fillRect((c * s) / 4 + 2, (r * s) / 8 + 2, s / 4 - 4, s / 8 - 4);
    }
    speckle(g, s, 9000, 1.6, 0.15);
    blotches(g, s, 15, 30, 90, 'rgba(70,60,50,A)', 0.12);
  });
  mats.plaza = addWetness(new THREE.MeshStandardMaterial({
    map: colorTex(plazaC, 16, aniso), normalMap: normalTex(plazaH, 3, 16, aniso), roughness: 0.85,
  }), { key: 'plaza' });

  mats.building = makeBuildingMaterial();

  // bark + leaves
  const barkC = makeCanvas(128, (g, s) => {
    g.fillStyle = '#4b3a2c'; g.fillRect(0, 0, s, s);
    for (let k = 0; k < 400; k++) { g.fillStyle = `rgba(${Math.random() < 0.5 ? '20,14,10' : '110,95,80'},${Math.random() * 0.4})`; g.fillRect(Math.random() * s, Math.random() * s, 1 + Math.random() * 2, 6 + Math.random() * 20); }
  });
  mats.trunk = new THREE.MeshStandardMaterial({ map: colorTex(barkC, 1, aniso), roughness: 0.95 });
  const leafC = makeCanvas(256, (g, s) => {
    g.fillStyle = '#7a7a7a'; g.fillRect(0, 0, s, s);
    for (let k = 0; k < 2600; k++) {
      const v = 60 + Math.random() * 160;
      g.fillStyle = `rgb(${v},${v},${v})`;
      g.beginPath(); g.ellipse(Math.random() * s, Math.random() * s, 2 + Math.random() * 4, 1 + Math.random() * 2, Math.random() * 3, 0, 7); g.fill();
    }
  });
  mats.leaf = new THREE.MeshStandardMaterial({
    map: colorTex(leafC, 3, aniso), normalMap: normalTex(leafC, 4, 3, aniso), roughness: 0.82,
  });

  mats.concrete = addWetness(new THREE.MeshStandardMaterial({ color: 0xb4b0a8, roughness: 0.9 }), { key: 'concrete' });
  mats.metal = new THREE.MeshStandardMaterial({ color: 0x2f3337, roughness: 0.45, metalness: 0.75 });
  mats.lampHead = new THREE.MeshStandardMaterial({ color: 0x2a2d30, roughness: 0.5, metalness: 0.6, emissive: 0xffd2a0, emissiveIntensity: 0 });

  const radial = makeCanvas(128, (g, s) => {
    const gr = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.4, 'rgba(255,255,255,0.45)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, s, s);
  });
  const radialTex = new THREE.CanvasTexture(radial);
  mats.pool = new THREE.MeshBasicMaterial({
    map: radialTex, color: 0xffb46a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -2,
  });

  const sig = (hex, k) => new THREE.MeshBasicMaterial({ color: new THREE.Color(hex).multiplyScalar(k) });
  mats.sigRed = sig(0xff2a12, 6);
  mats.sigYellow = sig(0xffa800, 6);
  mats.sigGreen = sig(0x18ff6a, 5);

  mats.water = new THREE.MeshStandardMaterial({ color: 0x1d3a48, roughness: 0.02, metalness: 0.1 });

  // vehicles
  const paints = [0x8e0f16, 0x14254d, 0xd8d8d6, 0x0d0d0e, 0x6b6e72, 0xb0b3b6, 0x1e3b2a, 0x3b1d14, 0x5a6470, 0x9a7b4f, 0xe8b400, 0x203a5c];
  mats.paints = paints.map((c) => new THREE.MeshPhysicalMaterial({
    color: c, metalness: 0.55, roughness: 0.38, clearcoat: 1, clearcoatRoughness: 0.035,
  }));
  mats.taxiPaint = mats.paints[10];
  mats.carGlass = new THREE.MeshStandardMaterial({ color: 0x06090c, roughness: 0.03, metalness: 0.25 });
  mats.trim = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.55, metalness: 0.2 });
  mats.wheel = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.55, metalness: 0.45 });
  mats.headlight = new THREE.MeshStandardMaterial({ color: 0xcfd4d8, roughness: 0.1, metalness: 0.4, emissive: 0xfff2dc, emissiveIntensity: 0.2 });
  mats.taillight = new THREE.MeshStandardMaterial({ color: 0x3a0303, roughness: 0.2, emissive: 0xff1808, emissiveIntensity: 0.3 });
  mats.brakelight = new THREE.MeshStandardMaterial({ color: 0x5a0505, roughness: 0.2, emissive: 0xff2010, emissiveIntensity: 6 });
  mats.taxiSign = new THREE.MeshStandardMaterial({ color: 0xffe9a0, emissive: 0xffd060, emissiveIntensity: 0.5 });
  mats.policePaint = new THREE.MeshPhysicalMaterial({ color: 0x10182a, metalness: 0.5, roughness: 0.35, clearcoat: 1, clearcoatRoughness: 0.04 });
  mats.sirenRed = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff1a1a).multiplyScalar(8) });
  mats.sirenBlue = new THREE.MeshBasicMaterial({ color: new THREE.Color(0x1a50ff).multiplyScalar(9) });
  mats.sirenOff = new THREE.MeshStandardMaterial({ color: 0x331a1a, roughness: 0.3 });
  mats.burnt = new THREE.MeshStandardMaterial({ color: 0x1a1816, roughness: 0.95, metalness: 0.3 });
  mats.burntGlass = new THREE.MeshStandardMaterial({ color: 0x0a0a0a, roughness: 0.9 });
}

/** Called once per frame by the time-of-day system. */
export function updateMaterials(night, day) {
  U.night.value = night;
  U.day.value = day;
  mats.lampHead.emissiveIntensity = night * 7;
  mats.pool.opacity = night * 0.42;
  mats.headlight.emissiveIntensity = 0.2 + night * 5;
  mats.taillight.emissiveIntensity = 0.3 + night * 2.2;
  mats.taxiSign.emissiveIntensity = 0.5 + night * 2;
  if (mats.signs) {
    mats.signs.emissiveIntensity = 0.25 + night * 2.6;
    mats.ads.emissiveIntensity = 0.05 + night * 1.2;
  }
}
