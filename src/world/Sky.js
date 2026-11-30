import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { clamp, lerp, smoothstep } from '../core/math.js';
import { updateMaterials } from './Materials.js';

const CLOUD_VERT = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize((modelMatrix * vec4(position, 1.0)).xyz - cameraPosition);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    gl_Position.z = gl_Position.w;
  }`;

const CLOUD_FRAG = /* glsl */ `
  uniform vec3 uSunDir; uniform vec3 uSunColor; uniform vec3 uAmbient;
  uniform float uCover; uniform float uTime; uniform float uNight; uniform float uDark; uniform float uScale;
  varying vec3 vDir;
  float h21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float vn(vec2 p) {
    vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y);
  }
  float fbm(vec2 p) { float a = 0.5, s = 0.0; for (int k = 0; k < 6; k++) { s += a * vn(p); p = p * 2.03 + 17.1; a *= 0.5; } return s; }
  void main() {
    vec3 d = normalize(vDir);
    if (d.y < 0.0) discard;
    vec2 uv = d.xz / (d.y + 0.08) * 0.9;
    vec2 wind = vec2(uTime * 0.006, uTime * 0.002);
    float n = fbm(uv + wind);
    float thr = mix(0.66, 0.28, uCover);
    float dens = smoothstep(thr, thr + 0.3, n);
    // cheap self-shadowing: density a step toward the sun
    float n2 = fbm(uv + wind + uSunDir.xz * 0.06);
    float lightT = clamp(0.62 - (n2 - n) * 5.0, 0.0, 1.0);
    float sunUp = smoothstep(-0.12, 0.08, uSunDir.y);
    float mu = max(dot(d, uSunDir), 0.0);
    vec3 lit = uSunColor * (0.9 + 2.5 * pow(mu, 14.0)) * sunUp;
    vec3 col = uAmbient * 1.15 + lit * lightT;
    col = mix(col, uAmbient * 0.75, smoothstep(0.4, 1.0, uCover) * 0.6); // overcast: flat grey decks
    col *= 1.0 - uDark * 0.55;
    col += vec3(0.11, 0.07, 0.04) * uNight;                              // city glow under clouds
    float a = dens * smoothstep(0.0, 0.12, d.y);
    gl_FragColor = vec4(col * uScale, a);
  }`;

/**
 * Time of day, sun/moon lighting, physically based sky (Preetham), cloud layer,
 * stars, fog and image-based lighting. Every few seconds the sky is re-captured
 * into a prefiltered environment map so glass, paint and wet roads reflect the
 * current sky, and the horizon colour is read back so fog matches it exactly.
 */
export class TimeOfDay {
  constructor(scene, renderer) {
    this.scene = scene;
    this.renderer = renderer;
    this.hour = 17.3;
    this.rate = 1.5 / 60;  // game hours per real second (1 day = 16 minutes)
    this.fast = false;
    this.night = 0;
    this.sunDir = new THREE.Vector3();
    this.moonDir = new THREE.Vector3();

    // sky dome
    this.sky = new Sky();
    this.sky.scale.setScalar(2000);
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -1000;
    scene.add(this.sky);
    const su = this.sky.material.uniforms;
    su.turbidity.value = 4.5;
    su.rayleigh.value = 1.4;
    su.mieCoefficient.value = 0.004;
    su.mieDirectionalG.value = 0.82;

    // clouds
    this.cloudU = {
      uSunDir: { value: new THREE.Vector3() }, uSunColor: { value: new THREE.Color() }, uAmbient: { value: new THREE.Color() },
      uCover: { value: 0.3 }, uTime: { value: 0 }, uNight: { value: 0 }, uDark: { value: 0 },
    };
    const cloudMat = new THREE.ShaderMaterial({
      uniforms: { ...this.cloudU, uScale: { value: 1 } }, vertexShader: CLOUD_VERT, fragmentShader: CLOUD_FRAG,
      side: THREE.BackSide, transparent: true, depthWrite: false, fog: false,
    });
    this.clouds = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), cloudMat);
    this.clouds.scale.setScalar(1900);
    this.clouds.frustumCulled = false;
    this.clouds.renderOrder = -999;
    scene.add(this.clouds);

    // stars + moon
    const N = 2500, pos = new Float32Array(N * 3), col = new Float32Array(N * 3);
    for (let k = 0; k < N; k++) {
      const v = new THREE.Vector3().randomDirection();
      v.y = Math.abs(v.y) * 0.95 + 0.05;
      v.normalize().multiplyScalar(1500);
      pos.set([v.x, v.y, v.z], k * 3);
      const b = 0.3 + Math.random() ** 3 * 2.5;
      col.set([b, b * (0.9 + Math.random() * 0.1), b * (0.9 + Math.random() * 0.2)], k * 3);
    }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    sg.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.stars = new THREE.Points(sg, new THREE.PointsMaterial({
      size: 1.4, sizeAttenuation: false, vertexColors: true, transparent: true, opacity: 0, depthWrite: false, fog: false,
    }));
    this.stars.frustumCulled = false;
    this.stars.renderOrder = -998;
    scene.add(this.stars);
    this.moon = new THREE.Mesh(
      new THREE.SphereGeometry(1, 24, 12),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(0xdfe6ff).multiplyScalar(1.6), fog: false, transparent: true }),
    );
    this.moon.scale.setScalar(16);
    this.moon.renderOrder = -997;
    scene.add(this.moon);

    // lights
    this.sun = new THREE.DirectionalLight(0xffffff, 3);
    this.sun.castShadow = true;
    const sc = this.sun.shadow;
    sc.mapSize.set(4096, 4096);
    sc.camera.left = -110; sc.camera.right = 110; sc.camera.top = 110; sc.camera.bottom = -110;
    sc.camera.near = 10; sc.camera.far = 900;
    sc.bias = -0.0003;
    sc.normalBias = 0.35;
    scene.add(this.sun, this.sun.target);
    this.hemi = new THREE.HemisphereLight(0x8aa0c0, 0x262320, 0.2);
    scene.add(this.hemi);
    scene.fog = new THREE.FogExp2(0x9fb4c8, 0.0022);

    // Environment capture. The Preetham sky is in absolute radiance (~2.0 at the
    // horizon at noon); used raw as ambient light it rivals the sun and flattens
    // everything. Real skylight is roughly a fifth of direct sun, so the captured
    // copy is scaled down while the visible sky keeps its true brightness.
    this.envScale = 0.26;
    this.envScene = new THREE.Scene();
    const envSkyMat = new THREE.ShaderMaterial({
      uniforms: { ...this.sky.material.uniforms, uScale: { value: this.envScale } },
      vertexShader: this.sky.material.vertexShader,
      fragmentShader: 'uniform float uScale;\n' + this.sky.material.fragmentShader
        .replace('gl_FragColor = vec4( retColor, 1.0 );', 'gl_FragColor = vec4( retColor * uScale, 1.0 );'),
      side: THREE.BackSide, depthWrite: false,
    });
    const envSky = new THREE.Mesh(this.sky.geometry, envSkyMat);
    envSky.scale.setScalar(80);
    const envCloudMat = cloudMat.clone();
    envCloudMat.uniforms = { ...this.cloudU, uScale: { value: this.envScale } };
    const envClouds = new THREE.Mesh(this.clouds.geometry, envCloudMat);
    envClouds.scale.setScalar(70);
    this.envScene.add(envSky, envClouds);
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.envRT = null;
    this.envTimer = 0;

    // horizon read-back for fog colour
    this.sampleRT = new THREE.WebGLRenderTarget(8, 8, { type: THREE.FloatType });
    this.sampleCam = new THREE.PerspectiveCamera(25, 1, 0.1, 200);
    this.sampleBuf = new Float32Array(8 * 8 * 4);
    this.horizon = new THREE.Color(0x9fb4c8);
    this.fogTarget = new THREE.Color(0x9fb4c8);
    this._c = new THREE.Color();
  }

  get clock() {
    const h = Math.floor(this.hour), m = Math.floor((this.hour - h) * 60);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }

  sampleHorizon() {
    const r = this.renderer, cam = this.sampleCam, buf = this.sampleBuf;
    const prev = r.getRenderTarget();
    let R = 0, G = 0, B = 0, n = 0;
    for (let k = 0; k < 4; k++) {
      cam.position.set(0, 0, 0);
      cam.rotation.set(0.07, (k * Math.PI) / 2, 0, 'YXZ');
      cam.updateMatrixWorld();
      r.setRenderTarget(this.sampleRT);
      r.render(this.envScene, cam);
      r.readRenderTargetPixels(this.sampleRT, 0, 0, 8, 8, buf);
      for (let i = 0; i < buf.length; i += 4) {
        if (!Number.isFinite(buf[i])) continue;
        R += buf[i]; G += buf[i + 1]; B += buf[i + 2]; n++;
      }
    }
    r.setRenderTarget(prev);
    if (n) this.horizon.setRGB(R / n, G / n, B / n).multiplyScalar(1 / this.envScale);
  }

  captureEnvironment() {
    const rt = this.pmrem.fromScene(this.envScene, 0, 0.1, 200);
    if (this.envRT) this.envRT.dispose();
    this.envRT = rt;
    this.scene.environment = rt.texture;
  }

  update(dt, focus, camPos, w) {
    this.hour = (this.hour + dt * this.rate * (this.fast ? 50 : 1)) % 24;
    // summer day: sunrise ~6:00, sunset ~19:30
    const a = ((this.hour - 6) / 13.5) * Math.PI;
    const sinA = Math.sin(a), cosA = Math.cos(a);
    this.sunDir.set(cosA, sinA, 0.32).normalize();
    this.moonDir.set(-cosA, -sinA, 0.25).normalize();
    const night = (this.night = 1 - smoothstep(-0.16, 0.06, sinA));
    const elev = this.sunDir.y;

    // physically based sky
    const su = this.sky.material.uniforms;
    su.sunPosition.value.copy(this.sunDir);
    su.turbidity.value = lerp(4.5, 14, w.cloud);
    su.rayleigh.value = lerp(1.4, 0.6, w.cloud) * (1 + (1 - smoothstep(0.0, 0.25, elev)) * 1.2);

    // sun colour: warm at the horizon, near-white high up
    const warm = 1 - smoothstep(0.0, 0.45, elev);
    const sunCol = this._c.setRGB(1, lerp(0.95, 0.52, warm), lerp(0.88, 0.25, warm));
    const sunI = 3.6 * smoothstep(-0.04, 0.22, elev) * w.light;
    const moonI = 0.32 * smoothstep(0.0, 0.25, this.moonDir.y) * (1 - w.cloud * 0.7);
    const useSun = sunI >= moonI;
    const dir = useSun ? this.sunDir : this.moonDir;
    if (useSun) this.sun.color.copy(sunCol); else this.sun.color.setRGB(0.62, 0.72, 1.0);
    this.sun.intensity = useSun ? sunI : moonI;
    const ly = Math.max(dir.y, 0.06);
    // snap the shadow frustum to texels to stop shadow edges crawling as you move
    const texel = 220 / this.sun.shadow.mapSize.x;
    const fx = Math.round(focus.x / texel) * texel, fz = Math.round(focus.z / texel) * texel;
    this.sun.target.position.set(fx, 0, fz);
    this.sun.position.set(fx + dir.x * 400, ly * 400, fz + dir.z * 400);

    // clouds
    const cu = this.cloudU;
    cu.uSunDir.value.copy(this.sunDir);
    cu.uSunColor.value.copy(sunCol).multiplyScalar(smoothstep(-0.1, 0.2, elev) * 1.1);
    cu.uCover.value = w.cloud;
    cu.uTime.value += dt * (this.fast ? 20 : 1);
    cu.uNight.value = night;
    cu.uDark.value = w.rain;

    // fog follows the measured horizon, greyed and darkened by weather
    this.envTimer -= dt;
    if (this.envTimer <= 0) {
      this.envTimer = this.fast ? 0.35 : 2.5;
      this.captureEnvironment();
      this.sampleHorizon();
    }
    const h = this.horizon;
    const lum = h.r * 0.3 + h.g * 0.59 + h.b * 0.11;
    this.fogTarget.copy(h).lerp(this._c.setRGB(lum, lum, lum), w.cloud * 0.6).multiplyScalar(lerp(1, 0.7, w.rain));
    // at night the "horizon" is light pollution, not black
    this.fogTarget.lerp(this._c.setRGB(0.035, 0.032, 0.04), night * 0.85);
    cu.uAmbient.value.copy(this.fogTarget).multiplyScalar(lerp(0.9, 0.25, night));
    this.scene.fog.color.lerp(this.fogTarget, 1 - Math.exp(-3 * dt));
    this.scene.fog.density = lerp(0.0016, 0.0016 / w.fogFar, 1) * (1 + night * 0.15);

    // ambient fill: sky light comes from the environment map; at night the hemi
    // stands in for moonlight plus sodium-orange light pollution bouncing off haze
    this.hemi.color.setRGB(lerp(0.45, 0.62, night), lerp(0.55, 0.56, night), lerp(0.8, 0.58, night));
    this.hemi.intensity = lerp(0.1, 0.85, night) * (1 + w.rain * 0.3 * night);

    // eye adaptation: exposure follows the measured sky brightness, so deep street
    // canyons at golden hour aren't crushed to black and noon isn't blown out
    const hl = h.r * 0.3 + h.g * 0.59 + h.b * 0.11;
    const dayExp = 0.62 * clamp(Math.sqrt(1.9 / Math.max(hl, 0.02)), 1, 2.1);
    const targetExp = lerp(dayExp, 1.2, night) * lerp(1, 1.2, w.cloud * (1 - night));
    this.exposure = this.exposure === undefined ? targetExp : this.exposure + (targetExp - this.exposure) * (1 - Math.exp(-1.2 * dt));
    this.renderer.toneMappingExposure = this.exposure;

    const d = Math.min(1.25, sunI / 3.6 + 0.04) * (1 - night * 0.9);
    updateMaterials(night, d);

    this.sky.position.copy(camPos);
    this.clouds.position.copy(camPos);
    this.stars.position.copy(camPos);
    this.stars.material.opacity = night * (1 - w.cloud * 0.9);
    this.moon.position.copy(camPos).addScaledVector(this.moonDir, 1400);
    this.moon.material.opacity = clamp(this.moonDir.y * 6, 0, 1) * (1 - w.cloud * 0.8);
  }
}
