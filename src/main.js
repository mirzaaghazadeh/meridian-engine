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
import { Menu, loadSettings } from './ui/Menu.js';
import { AudioSys } from './audio/Audio.js';
import { Radio } from './audio/Radio.js';
import { Game } from './Game.js';
import { districtAt } from './gameplay/Places.js';
import { loadSave, clearSave } from './gameplay/Save.js';

const TIPS = [
  'Press F next to any car to take it, parked or not.',
  'Losing the police: break line of sight and the stars start to flash.',
  'Armour soaks up most bullet damage. Look for blue pickups.',
  'Yellow beams on the map are jobs. Walk or drive into one to start.',
  'Hold T to fast-forward time and watch the city light up at night.',
  'Shooting a car enough sets it on fire. Get clear before it blows.',
  'Press Q in a car to change the radio station.',
];
const $ = (id) => document.getElementById(id);
const status = (t) => ($('lstatus').textContent = t);
$('ltip').textContent = TIPS[Math.floor(Math.random() * TIPS.length)];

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
const radio = new Radio(audio);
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
$('loading').remove();
window.meridian = { THREE, scene, camera, renderer, engine, game, tod, weather, streamer, fx, characters, input, hud, radio };

// ------------------------------------------------------------------ settings + quality presets

const PRESETS = {
  low: { pr: 0.85, shadow: 1024, ao: false, radius: 4.2, detail: 1.6, peds: 24, cars: 18 },
  medium: { pr: 1.0, shadow: 2048, ao: false, radius: 4.8, detail: 2.0, peds: 34, cars: 24 },
  high: { pr: 1.5, shadow: 4096, ao: true, radius: 5.4, detail: 2.2, peds: 42, cars: 30 },
  ultra: { pr: 2.0, shadow: 4096, ao: true, radius: 6.2, detail: 2.6, peds: 55, cars: 38 },
};
const quality = { samples: [], level: 0, aoUser: null };
function applySettings(s) {
  const q = PRESETS[s.quality] || PRESETS.high;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, q.pr));
  fx.setSize(innerWidth, innerHeight);
  const sh = tod.sun.shadow;
  if (sh.mapSize.x !== q.shadow) { sh.mapSize.set(q.shadow, q.shadow); sh.map?.dispose(); sh.map = null; }
  if (quality.aoUser === null) fx.ao.enabled = q.ao;
  streamer.radius = q.radius;
  streamer.detailRadius = q.detail;
  game.peds.max = q.peds;
  game.traffic.maxAI = q.cars;
  input.sensitivity = s.sensitivity;
  input.invertY = s.invertY;
  audio.setVolume(s.volume);
  quality.level = 0;
}
applySettings(loadSettings());

// adaptive quality: if the frame rate sags, drop the most expensive features first
function adaptQuality(dt) {
  quality.samples.push(dt);
  if (quality.samples.length < 180) return;
  const avg = quality.samples.reduce((a, b) => a + b, 0) / quality.samples.length;
  quality.samples.length = 0;
  if (1 / avg >= 42 || quality.level >= 2) return;
  quality.level++;
  if (quality.level === 1 && quality.aoUser === null && fx.ao.enabled) fx.ao.enabled = false;
  else { renderer.setPixelRatio(Math.min(1, renderer.getPixelRatio())); fx.setSize(innerWidth, innerHeight); }
  console.info('[quality] lowered to level', quality.level);
}

// ------------------------------------------------------------------ game states: title / play / paused

let state = 'title';
const hudEl = $('hud');
const lockPointer = () => renderer.domElement.requestPointerLock?.()?.catch?.(() => {});
function play() {
  audio.init();
  state = 'play';
  menu.hide();
  hudEl.style.display = '';
  input.enabled = true;
  game.rig.init = false;
  lockPointer();
  hud.showArea(districtAt(game.focus.x, game.focus.z).name, districtAt(game.focus.x, game.focus.z).kind);
}
function pause() {
  if (state !== 'play') return;
  state = 'paused';
  input.enabled = false;
  game.save();
  menu.show('pause');
  if (document.pointerLockElement) document.exitPointerLock();
}
const menu = new Menu({
  hasSave: () => !!loadSave(),
  onPlay: play,
  onNew: () => { clearSave(); game.newGame(); tod.hour = 9.5; play(); },
  onResume: play,
  onQuit: () => { game.save(); state = 'title'; input.enabled = false; hudEl.style.display = 'none'; menu.show('title'); },
  onSettings: applySettings,
  getStats: () => [
    ['Money', '$' + game.money.toLocaleString('en-US')],
    ['Missions passed', game.missions.passed],
    ['People killed', game.combat.kills],
    ['Time played', `${Math.floor(game.playTime / 3600)}h ${Math.floor((game.playTime % 3600) / 60)}m`],
    ['Current district', districtAt(game.focus.x, game.focus.z).name],
  ],
});
input.enabled = false;
hudEl.style.display = 'none';
document.addEventListener('pointerlockchange', () => { if (!document.pointerLockElement && state === 'play') pause(); });

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  fx.setSize(innerWidth, innerHeight);
});

// slow aerial orbit over the player's neighbourhood for the title screen
let flyT = Math.random() * 10;
function flyover(dt) {
  flyT += dt * 0.025;
  const c = game.player.pos;
  // above the tallest towers, drifting round the skyline
  camera.position.set(c.x + Math.cos(flyT) * 270, 235 + Math.sin(flyT * 2.3) * 15, c.z + Math.sin(flyT) * 270);
  camera.lookAt(c.x + Math.cos(flyT + 2.2) * 120, 40, c.z + Math.sin(flyT + 2.2) * 120);
  if (camera.fov !== 55) { camera.fov = 55; camera.updateProjectionMatrix(); }
}

let lastDistrict = districtAt(game.focus.x, game.focus.z).id, saveTimer = 60, prevVehicle = null;

engine.run((dt) => {
  if (state === 'play') {
    if (input.hit('KeyP') || input.hit('Escape')) pause();
    if (input.hit('KeyY')) weather.cycle();
    if (input.hit('KeyB')) fx.bloom.enabled = !fx.bloom.enabled;
    if (input.hit('KeyO')) { fx.ao.enabled = !fx.ao.enabled; quality.aoUser = fx.ao.enabled; }
    if (input.hit('KeyH')) hud.toggleHelp();
    if (input.hit('KeyI')) hud.toggleDebug();
    if (input.hit('KeyQ') && game.player.vehicle) { radio.userOff = false; game.toast('Radio: <b>' + radio.next() + '</b>', 2.5); if (radio.index < 0) radio.userOff = true; }
  }
  tod.fast = state === 'play' && input.key('KeyT');
  const live = state !== 'paused';
  const sdt = live ? dt : 0;

  if (live) {
    engine.profile('sim', () => {
      game.preStep();
      engine.substeps(dt, (h) => game.step(h));
      game.postStep(dt, tod.night);
    });
  }
  if (state === 'title') flyover(dt);

  // radio follows you into cars
  const veh = game.player.vehicle;
  if (veh && !prevVehicle && radio.index < 0 && !radio.userOff && state === 'play') {
    const name = radio.next();
    game.toast('Radio: <b>' + name + '</b>', 2.5);
  }
  prevVehicle = veh;
  radio.update(!!veh && state === 'play');

  const f = game.focus;
  engine.profile('stream', () => {
    streamer.update(f.x, f.z);
    streamer.updateSignals(game.simTime);
  });
  ground.update(f.x, f.z);
  weather.update(sdt, camera.position);
  engine.profile('sky', () => tod.update(sdt, f, camera.position, weather.cur));
  game.effects.light = lerp(1, 0.22, tod.night);
  game.effects.setScale(camera, renderer);
  fx.bloom.strength = lerp(0.12, 0.6, tod.night);
  audio.update({ vehicle: state === 'play' ? veh : null, rain: weather.cur.rain, sirenDist: game.police.level ? game.police.sirenNear : 999 });

  renderer.info.reset();
  engine.profile('render', () => fx.render(dt, tod.night));
  if (engine.frame > 120 && live) adaptQuality(dt);

  if (state === 'play') {
    const district = districtAt(f.x, f.z);
    if (district.id !== lastDistrict) { hud.showArea(district.name, district.kind); lastDistrict = district.id; }
    if ((saveTimer -= dt) <= 0) { saveTimer = 60; game.save(); }
  }

  const P = game.player, W = game.weapons;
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
    money: game.money,
    wanted: game.police.level,
    wantedFlash: game.police.searching,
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
    blips: game.blips,
    police: game.police.cops,
    debug: () => {
      const r = renderer.info.render, t = engine.timings, s = streamer.stats;
      return [
        `fps ${engine.fps.toFixed(0)}   frame ${engine.frameMs.toFixed(1)} ms   quality L${quality.level}`,
        `cpu  sim ${t.sim?.toFixed(2)}  stream ${t.stream?.toFixed(2)}  sky ${t.sky?.toFixed(2)}  render ${t.render?.toFixed(2)} ms`,
        `gpu  draw calls ${r.calls}   tris ${(r.triangles / 1e6).toFixed(2)} M`,
        `world  chunks ${s.loaded} (detail ${s.detailed}, dressing ${s.extras})  queued ${s.pending}  cells ${cacheSize()}  parked ${s.parked}`,
        `ai  cars ${game.traffic.aiCount}/${game.traffic.cars.length}   peds ${game.peds.list.length}   police ${game.police.cars.length}/${game.police.cops.length}`,
        `pos  ${f.x.toFixed(0)}, ${f.z.toFixed(0)}   district ${districtDensity(Math.floor(f.x / CELL), Math.floor(f.z / CELL)).toFixed(2)}`,
        `fx  AO ${fx.ao.enabled ? 'on' : 'off'} (O)   bloom ${fx.bloom.enabled ? 'on' : 'off'} (B)   chars ${characters.ok ? 'rigged' : 'fallback'}`,
      ];
    },
  });
  input.endFrame();
});
