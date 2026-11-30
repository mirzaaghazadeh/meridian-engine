import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { clamp } from '../core/math.js';

/**
 * Rigged, motion-captured characters.
 *
 * Placeholder assets come from the three.js example repository (Mixamo rigs):
 *   Soldier.glb  - has Idle / Walk / Run / TPose clips
 *   Michelle.glb - civilian model, but only ships a dance + TPose clip
 * We transfer the Soldier's locomotion onto Michelle at load time ("retargeting"):
 * both skeletons are posed in their own T-pose, and every frame each bone's
 * world-space rotation *relative to T-pose* is copied across, so differing rest
 * orientations and proportions don't matter. Replace these with your own
 * characters for anything beyond prototyping.
 */
const BASE = 'https://cdn.jsdelivr.net/gh/mrdoob/three.js@r160/examples/models/gltf/';
const UP = new THREE.Vector3(0, 1, 0);
const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion();
const _v = new THREE.Vector3(), _v2 = new THREE.Vector3();

const bonesOf = (root) => { const out = []; root.traverse((o) => o.isBone && out.push(o)); return out; };
const byName = (bones) => new Map(bones.map((b) => [b.name, b]));
const clipNamed = (clips, n) => clips.find((c) => c.name === n);

function pose(root, mixer, clip, t) {
  mixer.stopAllAction();
  mixer.clipAction(clip).reset().play();
  mixer.setTime(t);
  root.updateMatrixWorld(true);
}

function facingYaw(bones) {
  const l = bones.get('mixamorigLeftArm').getWorldPosition(new THREE.Vector3());
  const r = bones.get('mixamorigRightArm').getWorldPosition(new THREE.Vector3());
  const left = l.sub(r).setY(0).normalize();
  const fwd = new THREE.Vector3().crossVectors(left, UP);
  return Math.atan2(fwd.x, fwd.z);
}

function retarget(src, srcClips, dst, dstClips, names) {
  const sB = bonesOf(src), dB = bonesOf(dst);
  const sBy = byName(sB), dBy = byName(dB);
  const sMix = new THREE.AnimationMixer(src), dMix = new THREE.AnimationMixer(dst);
  pose(src, sMix, clipNamed(srcClips, 'TPose'), 0);
  pose(dst, dMix, clipNamed(dstClips, 'TPose'), 0);

  const refS = new Map(sB.map((b) => [b.name, b.getWorldQuaternion(new THREE.Quaternion()).invert()]));
  const refD = new Map(dB.map((b) => [b.name, b.getWorldQuaternion(new THREE.Quaternion())]));
  const refDLocal = new Map(dB.map((b) => [b.name, b.quaternion.clone()]));
  const rootParent = new Map(dB.filter((b) => !b.parent.isBone).map((b) => [b.name, b.parent.getWorldQuaternion(new THREE.Quaternion())]));
  const F = new THREE.Quaternion().setFromAxisAngle(UP, facingYaw(dBy) - facingYaw(sBy));
  const Fi = F.clone().invert();

  const sHips = sBy.get('mixamorigHips'), dHips = dBy.get('mixamorigHips');
  const sHipRef = sHips.getWorldPosition(new THREE.Vector3());
  const dHipRef = dHips.getWorldPosition(new THREE.Vector3());
  const hipScale = dHipRef.y / sHipRef.y;
  const dHipParentInv = dHips.parent.matrixWorld.clone().invert();

  const out = {};
  for (const name of names) {
    const clip = clipNamed(srcClips, name);
    sMix.stopAllAction();
    sMix.clipAction(clip).reset().play();
    const n = Math.max(2, Math.round(clip.duration * 30) + 1);
    const times = new Float32Array(n);
    const q = new Map(dB.map((b) => [b.name, new Float32Array(n * 4)]));
    const p = new Float32Array(n * 3);
    const world = new Map();
    for (let f = 0; f < n; f++) {
      const t = (f / (n - 1)) * clip.duration;
      times[f] = t;
      sMix.setTime(t);
      src.updateMatrixWorld(true);
      for (const b of dB) {
        const parentW = b.parent.isBone ? world.get(b.parent.name) : rootParent.get(b.name);
        const sb = sBy.get(b.name);
        let w;
        if (sb) {
          // delta = F * (Qsrc * inv(QsrcTpose)) * inv(F);  Qdst = delta * QdstTpose
          w = sb.getWorldQuaternion(new THREE.Quaternion()).multiply(refS.get(b.name)).premultiply(F).multiply(Fi).multiply(refD.get(b.name));
        } else {
          w = parentW.clone().multiply(refDLocal.get(b.name));
        }
        world.set(b.name, w);
        _q.copy(parentW).invert().multiply(w).toArray(q.get(b.name), f * 4);
      }
      sHips.getWorldPosition(_v).sub(sHipRef).multiplyScalar(hipScale).applyQuaternion(F).add(dHipRef)
        .applyMatrix4(dHipParentInv).toArray(p, f * 3);
    }
    const tracks = dB.map((b) => new THREE.QuaternionKeyframeTrack(`${b.name}.quaternion`, times, q.get(b.name)));
    tracks.push(new THREE.VectorKeyframeTrack(`${dHips.name}.position`, times, p));
    out[name] = new THREE.AnimationClip(name, clip.duration, tracks);
  }
  sMix.stopAllAction();
  dMix.stopAllAction();
  return out;
}

/** Ground speed of a locomotion clip, estimated from how far the feet travel. */
function gait(root, clip, yaw) {
  const mixer = new THREE.AnimationMixer(root);
  mixer.clipAction(clip).play();
  const foot = root.getObjectByName('mixamorigLeftFoot'), hips = root.getObjectByName('mixamorigHips');
  const fwd = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
  let mn = Infinity, mx = -Infinity, tPeak = 0;
  const N = 60;
  for (let k = 0; k < N; k++) {
    const t = (k / N) * clip.duration;
    mixer.setTime(t);
    root.updateMatrixWorld(true);
    const d = foot.getWorldPosition(_v).sub(hips.getWorldPosition(_v2)).dot(fwd);
    if (d < mn) mn = d;
    if (d > mx) { mx = d; tPeak = t; }
  }
  mixer.stopAllAction();
  return { speed: (mx - mn) / (clip.duration * 0.5), peak: tPeak / clip.duration };
}

function tinted(material, tint) {
  const m = material.clone();
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uTint = { value: tint };
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uTint;')
      .replace('#include <map_fragment>', `#include <map_fragment>
        {
          // recolour clothing, leave skin alone (skin: warm hue, moderate saturation, not dark)
          vec3 c = sqrt(max(diffuseColor.rgb, 0.0));
          float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b));
          float sat = (mx - mn) / max(mx, 1e-3);
          float warm = step(c.b, c.g) * step(c.g, c.r) * step(c.b * 1.05, c.r - 0.08);
          float skin = warm * smoothstep(0.12, 0.22, sat) * (1.0 - smoothstep(0.62, 0.75, sat)) * smoothstep(0.3, 0.42, mx);
          float l = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));
          diffuseColor.rgb = mix(mix(diffuseColor.rgb, vec3(l), 0.6) * uTint * 1.6, diffuseColor.rgb, skin);
        }`);
  };
  m.customProgramCacheKey = () => 'tinted-character';
  return m;
}

export class CharacterLibrary {
  constructor() {
    this.ok = false;
    this.templates = {};
    this.clips = {};
    this.gaits = {};
  }

  async load(onProgress) {
    const loader = new GLTFLoader();
    const loaded = {};
    const get = (f) => loader.loadAsync(BASE + f, (e) => {
      loaded[f] = e.loaded;
      onProgress?.(Object.values(loaded).reduce((a, b) => a + b, 0));
    });
    try {
      const [s, m] = await Promise.all([get('Soldier.glb'), get('Michelle.glb')]);
      const sMix = new THREE.AnimationMixer(s.scene);
      pose(s.scene, sMix, clipNamed(s.animations, 'TPose'), 0);
      const sYaw = facingYaw(byName(bonesOf(s.scene)));
      const mMix = new THREE.AnimationMixer(m.scene);
      pose(m.scene, mMix, clipNamed(m.animations, 'TPose'), 0);
      const mYaw = facingYaw(byName(bonesOf(m.scene)));

      // T-pose local rotations: used by aim IK to straighten an arm before pointing it
      this.tpose = {
        soldier: new Map(bonesOf(s.scene).map((b) => [b.name, b.quaternion.clone()])),
        michelle: new Map(bonesOf(m.scene).map((b) => [b.name, b.quaternion.clone()])),
      };
      this.templates.soldier = { scene: s.scene, yaw: sYaw };
      this.clips.soldier = { Idle: clipNamed(s.animations, 'Idle'), Walk: clipNamed(s.animations, 'Walk'), Run: clipNamed(s.animations, 'Run') };
      this.templates.michelle = { scene: m.scene, yaw: mYaw };
      this.clips.michelle = retarget(s.scene, s.animations, m.scene, m.animations, ['Idle', 'Walk', 'Run']);

      for (const k of ['soldier', 'michelle']) {
        const t = this.templates[k];
        const walk = gait(t.scene, this.clips[k].Walk, t.yaw);
        const run = gait(t.scene, this.clips[k].Run, t.yaw);
        this.gaits[k] = { walk: walk.speed, run: run.speed, walkPeak: walk.peak, runPeak: run.peak };
      }
      console.info('[characters] gaits', this.gaits);
      this.ok = true;
    } catch (e) {
      console.warn('[characters] could not load rigged characters, using procedural fallback', e);
    }
  }

  create(kind = 'michelle', opts = {}) {
    return this.ok ? new Character(this, kind, opts) : new FallbackCharacter(opts);
  }
}

/** One animated character instance with idle/walk/run blended by ground speed. */
export class Character {
  constructor(lib, kind, { tint, scale = 1 } = {}) {
    const tpl = lib.templates[kind];
    this.root = new THREE.Group();
    this.model = SkeletonUtils.clone(tpl.scene);
    this.model.rotation.y = -tpl.yaw;     // engine convention: characters face +z
    this.model.scale.multiplyScalar(scale);
    this.root.add(this.model);
    this.model.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = true;
      o.receiveShadow = true;
      o.frustumCulled = false;
      if (tint) o.material = tinted(o.material, tint);
    });
    this.mixer = new THREE.AnimationMixer(this.model);
    this.tpose = lib.tpose[kind];
    this.bones = {};
    for (const n of ['RightArm', 'RightForeArm', 'RightHand', 'LeftArm', 'LeftForeArm', 'LeftHand', 'Spine2', 'Head']) {
      this.bones[n] = this.model.getObjectByName('mixamorig' + n);
    }
    const c = lib.clips[kind];
    this.idle = this.mixer.clipAction(c.Idle);
    this.walk = this.mixer.clipAction(c.Walk);
    this.run = this.mixer.clipAction(c.Run);
    for (const a of [this.idle, this.walk, this.run]) { a.play(); a.setEffectiveWeight(0); }
    this.walk.timeScale = 0;
    this.run.timeScale = 0;
    const g = lib.gaits[kind];
    this.walkSpeed = g.walk; this.runSpeed = Math.max(g.run, g.walk * 2);
    this.walkPeak = g.walkPeak; this.runPeak = g.runPeak;
    this.wDur = c.Walk.duration; this.rDur = c.Run.duration;
    this.phase = Math.random();
    this.idle.time = Math.random() * c.Idle.duration;
    this.frozen = false;
    this.accum = 0;
  }

  /** speed in m/s. `skip` lets far-away characters update less often (animation LOD). */
  update(dt, speed, skip = 1) {
    if (this.frozen) return;
    this.accum += dt;
    const ws = this.walkSpeed, rs = this.runSpeed;
    const move = clamp(speed / ws, 0, 1);
    const runW = clamp((speed - ws) / (rs - ws), 0, 1);
    const cycle = (1 - runW) * ws * this.wDur + runW * rs * this.rDur;
    this.phase = (this.phase + (speed * dt) / Math.max(cycle, 0.2)) % 1;
    if (--this.skipLeft > 0) return;
    this.skipLeft = skip;
    this.idle.setEffectiveWeight(1 - move);
    this.walk.setEffectiveWeight(move * (1 - runW));
    this.run.setEffectiveWeight(move * runW);
    this.walk.time = this.phase * this.wDur;
    this.run.time = ((this.phase - this.walkPeak + this.runPeak + 1) % 1) * this.rDur;
    this.mixer.update(this.accum);
    this.accum = 0;
  }
}

/** Offline fallback: a simple jointed mannequin with procedural walk. */
export class FallbackCharacter {
  constructor({ tint } = {}) {
    this.root = new THREE.Group();
    const cloth = new THREE.MeshStandardMaterial({ color: tint ? tint.clone().multiplyScalar(1.5) : 0x556070, roughness: 0.8 });
    const skin = new THREE.MeshStandardMaterial({ color: 0xc89878, roughness: 0.6 });
    const pants = new THREE.MeshStandardMaterial({ color: 0x2a2f38, roughness: 0.85 });
    const cap = (r, l, mat) => { const m = new THREE.Mesh(new THREE.CapsuleGeometry(r, l, 4, 10), mat); m.castShadow = true; return m; };
    const torso = cap(0.19, 0.42, cloth); torso.position.y = 1.25; torso.scale.z = 0.7;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.12, 16, 12), skin); head.position.y = 1.68; head.castShadow = true;
    this.root.add(torso, head);
    const limb = (x, y, r, l, mat) => {
      const p = new THREE.Group(); p.position.set(x, y, 0);
      const m = cap(r, l, mat); m.position.y = -l / 2 - r; p.add(m); this.root.add(p); return p;
    };
    this.legs = [limb(0.1, 0.92, 0.075, 0.72, pants), limb(-0.1, 0.92, 0.075, 0.72, pants)];
    this.arms = [limb(0.26, 1.46, 0.055, 0.52, cloth), limb(-0.26, 1.46, 0.055, 0.52, cloth)];
    this.phase = Math.random() * 6;
    this.frozen = false;
  }
  update(dt, speed) {
    if (this.frozen) return;
    this.phase += speed * dt * 2.4;
    const a = Math.sin(this.phase) * Math.min(1, speed / 3) * 0.6;
    this.legs[0].rotation.x = a; this.legs[1].rotation.x = -a;
    this.arms[0].rotation.x = -a * 0.8; this.arms[1].rotation.x = a * 0.8;
  }
}
