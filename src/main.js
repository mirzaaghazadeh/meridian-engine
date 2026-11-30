import * as THREE from 'three';
import { Engine } from './core/Engine.js';
import { Input } from './core/Input.js';
import { lerp } from './core/math.js';
import { initMaterials } from './world/Materials.js';
import { initPropMaterials } from './world/Props.js';
import { TimeOfDay } from './world/Sky.js';
import { Weather } from './world/Weather.js';
import { Ground } from './world/Ground.js';
import { Streamer } from './world/Streamer.js';
import { cacheSize, districtDensity, CELL } from './world/CityGen.js';
import { CharacterLibrary } from './entities/Characters.js';
import { PostFX } from './render/PostFX.js';
import { HUD } from './ui/HUD.js';
import { AudioSys } from './audio/Audio.js';
import { Game } from './Game.js';
import { districtAt } from './gameplay/Places.js';

const loadingEl = document.getElementById('loading');
const status = (t) => (loadingEl.textContent = t);

const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.info.autoReset = false;
renderer.domElement.id = 'game';
document.body.prepend(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(58, innerWidth / innerHeight, 0.2, 2600);

status('Generating materials…');
await new Promise(requestAnimationFrame);
initMaterials(renderer);
initPropMaterials(renderer);

const engine = new Engine();
const input = new Input(renderer.domElement);
const tod = new TimeOfDay(scene, renderer);
const weather = new Weather(scene);
const ground = new Ground(scene, renderer.capabilities.getMaxAnisotropy());
const streamer = new Streamer(scene);
const audio = new AudioSys();
const hud = new HUD();
const fx = new PostFX(renderer, scene, camera);

const characters = new CharacterLibrary();
status('Loading characters…');
await characters.load((bytes) => status(`Loading characters… ${(bytes / 1e6).toFixed(1)} MB`));

status('Streaming city…');
await new Promise(requestAnimationFrame);
const game = new Game({ scene, camera, input, audio, characters, streamer });
streamer.update(game.focus.x, game.focus.z, true);
game.populate();
game.hourRef = () => tod.hour;
if (typeof game.savedHour === 'number') tod.hour = game.savedHour;
let lastDistrict = null, saveTimer = 60;
loadingEl.remove();
// handle for poking at the engine from the browser console
window.meridian = { THREE, scene, camera, renderer, engine, game, tod, weather, streamer, fx, characters, input, hud };

const start = document.getElementById('start');
start.addEventListener('click', () => {
  start.style.display = 'none';
  audio.init();
  renderer.domElement.requestPointerLock?.()?.catch?.(() => {});
});

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  fx.setSize(innerWidth, innerHeight);
});

// adaptive quality: if the frame rate sags, drop the most expensive features first
const quality = { samples: [], level: 0, aoUser: null };
fx.ao.enabled = true;
function adaptQuality(dt) {
  quality.samples.push(dt);
  if (quality.samples.length < 180) return;
  const avg = quality.samples.reduce((a, b) => a + b, 0) / quality.samples.length;
  quality.samples.length = 0;
  if (1 / avg >= 42 || quality.level >= 2) return;
  quality.level++;
  if (quality.level === 1 && quality.aoUser === null) fx.ao.enabled = false;
  else { renderer.setPixelRatio(1); fx.setSize(innerWidth, innerHeight); }
  console.info('[quality] lowered to level', quality.level);
}

engine.run((dt) => {
  if (input.hit('KeyY')) weather.cycle();
  if (input.hit('KeyB')) fx.bloom.enabled = !fx.bloom.enabled;
  if (input.hit('KeyO')) { fx.ao.enabled = !fx.ao.enabled; quality.aoUser = fx.ao.enabled; }
  if (input.hit('KeyH')) hud.toggleHelp();
  if (input.hit('KeyI')) hud.toggleDebug();
  tod.fast = input.key('KeyT');

  engine.profile('sim', () => {
    game.preStep();
    engine.substeps(dt, (h) => game.step(h));
    game.postStep(dt, tod.night);
  });
  const f = game.focus;
  engine.profile('stream', () => {
    streamer.update(f.x, f.z);
    streamer.updateSignals(game.simTime);
  });
  ground.update(f.x, f.z);
  weather.update(dt, camera.position);
  engine.profile('sky', () => tod.update(dt, f, camera.position, weather.cur));
  game.effects.light = lerp(1, 0.22, tod.night);
  game.effects.setScale(camera, renderer);
  fx.bloom.strength = lerp(0.12, 0.6, tod.night);
  audio.update({ vehicle: game.player.vehicle, rain: weather.cur.rain, sirenDist: game.police.level ? game.police.sirenNear : 999 });

  renderer.info.reset();
  engine.profile('render', () => fx.render(dt, tod.night));
  if (engine.frame > 120) adaptQuality(dt);

  const P = game.player, W = game.weapons;
  const district = districtAt(f.x, f.z);
  if (district.id !== lastDistrict) {
    if (lastDistrict !== null || start.style.display === 'none') hud.showArea(district.name, district.kind);
    lastDistrict = district.id;
  }
  if ((saveTimer -= dt) <= 0) { saveTimer = 60; game.save(); }
  hud.update(dt, {
    clock: tod.clock,
    weather: weather.name,
    vehicle: P.vehicle,
    prompt: game.prompt,
    focus: f,
    camYaw: game.rig.yaw,
    facing: P.vehicle ? P.vehicle.heading : P.yaw,
    cars: game.traffic.cars,
    peds: game.peds.list,
    money: game.money ?? 0,
    wanted: game.wanted?.level ?? 0,
    wantedFlash: game.wanted?.searching ?? false,
    weapon: W.weapon,
    ammo: W.ammo[W.current],
    reloading: W.reloading > 0,
    health: P.health,
    armor: P.armor,
    crosshair: W.armed && !P.vehicle && !P.dead,
    aiming: W.aiming,
    hitMarker: W.hitMarker > 0,
    toasts: game.toasts,
    objective: game.objective,
    timer: game.timerText,
    big: P.dead ? { title: game.deathText, sub: game.deathSub || '', kind: game.deathText === 'BUSTED' ? 'busted' : 'wasted' } : game.big,
    hurt: game.hurtFlash,
    blips: game.blips || [],
    police: game.wanted?.cops || [],
    debug: () => {
      const r = renderer.info.render, t = engine.timings, s = streamer.stats;
      return [
        `fps ${engine.fps.toFixed(0)}   frame ${engine.frameMs.toFixed(1)} ms   quality L${quality.level}`,
        `cpu  sim ${t.sim?.toFixed(2)}  stream ${t.stream?.toFixed(2)}  sky ${t.sky?.toFixed(2)}  render ${t.render?.toFixed(2)} ms`,
        `gpu  draw calls ${r.calls}   tris ${(r.triangles / 1e6).toFixed(2)} M`,
        `world  chunks ${s.loaded} (detail ${s.detailed}, dressing ${s.extras})  queued ${s.pending}  cells ${cacheSize()}  parked ${s.parked}`,
        `ai  cars ${game.traffic.aiCount}/${game.traffic.cars.length}   peds ${game.peds.list.length}`,
        `pos  ${f.x.toFixed(0)}, ${f.z.toFixed(0)}   district ${districtDensity(Math.floor(f.x / CELL), Math.floor(f.z / CELL)).toFixed(2)}`,
        `fx  AO ${fx.ao.enabled ? 'on' : 'off'} (O)   bloom ${fx.bloom.enabled ? 'on' : 'off'} (B)   chars ${characters.ok ? 'rigged' : 'fallback'}`,
      ];
    },
  });
  input.endFrame();
});
