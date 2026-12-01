// Trailer director: runs inside the game page. Sets up each shot, plays the
// "player", drives the camera for cinematic shots, draws captions, logs every
// sound the game makes, and finally renders the soundtrack offline.
window.__dirReady = (async () => {
  const M = window.meridian;
  const { game, tod, weather, camera, renderer, fx, streamer } = M;
  const scene = M.scene;
  const { Vehicle } = await import('/src/entities/Vehicle.js');
  const { Radio } = await import('/src/audio/Radio.js');
  const { AudioSys } = await import('/src/audio/Audio.js');
  const { groundHeight } = await import('/src/physics/Collision.js');
  const { districtDensity } = await import('/src/world/CityGen.js');

  const FPS = 30, SUB = 2, TICK = 1000 / (FPS * SUB), WB = 2.75;
  const wrap = (a) => { a %= Math.PI * 2; if (a > Math.PI) a -= Math.PI * 2; if (a < -Math.PI) a += Math.PI * 2; return a; };
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const ease = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
  const easeOut = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : 1 - (1 - x) ** 3);
  const inout = (t, dur, a = 0.4, b = 0.4) => Math.min(ease(t / a), ease((dur - t) / b));
  const P = game.player, R = game.rig, I = game.input;

  // ------------------------------------------------------------------ overlay
  const style = document.createElement('style');
  style.textContent = `
  #help, #debug { display: none !important; }
  #cine { position: fixed; inset: 0; pointer-events: none; z-index: 50; color: #fff; font-family: Inter, sans-serif; }
  #cine > div { position: absolute; opacity: 0; }
  #cine .shade { inset: 0; background: radial-gradient(ellipse at center, rgba(0,0,0,.35), rgba(0,0,0,.82)); }
  #cine .black { inset: 0; background: #000; }
  #cine .flash { inset: 0; background: #fff; }
  #cine .kicker { font: 600 20px Inter, sans-serif; letter-spacing: .42em; color: #f5b841; text-transform: uppercase; }
  #cine .title { inset: 0; display: grid; place-content: center; text-align: center; }
  #cine .title h1 { margin: 0 -.3em 0 0; font: 700 176px/1 Oswald, sans-serif; letter-spacing: .3em; text-shadow: 0 6px 40px rgba(0,0,0,.5); }
  #cine .title p { margin: 26px 0 0; font: 500 36px Inter, sans-serif; letter-spacing: .02em; text-shadow: 0 2px 14px rgba(0,0,0,.75); }
  #cine .lower { left: 100px; bottom: 110px; max-width: 1300px; }
  #cine .lower .rule { width: 80px; height: 5px; background: #f5b841; margin: 0 0 22px; }
  #cine .lower h2 { margin: 16px 0 0; font: 700 84px/1.02 Oswald, sans-serif; text-transform: uppercase; letter-spacing: .01em; text-shadow: 0 3px 28px rgba(0,0,0,.65); }
  #cine .lower p { margin: 18px 0 0; font: 500 34px/1.35 Inter, sans-serif; text-shadow: 0 2px 14px rgba(0,0,0,.85); }
  #cine .feature { left: 0; right: 0; top: 70px; text-align: center; }
  #cine .feature h3 { margin: 12px 0 0; font: 700 66px/1 Oswald, sans-serif; text-transform: uppercase; letter-spacing: .05em; text-shadow: 0 3px 22px rgba(0,0,0,.75), 0 0 3px rgba(0,0,0,.6); }
  #cine .feature .kicker { text-shadow: 0 1px 8px rgba(0,0,0,.9); }
  #cine .tech { left: 0; top: 0; bottom: 0; width: 1180px; padding: 96px 0 0 100px; background: linear-gradient(90deg, rgba(4,7,11,.86), rgba(4,7,11,.62) 62%, rgba(4,7,11,0)); }
  #cine .tech h2 { margin: 16px 0 40px; font: 700 84px/1 Oswald, sans-serif; text-transform: uppercase; }
  #cine .tech ul { margin: 0; padding: 0; }
  #cine .tech li { list-style: none; margin: 0 0 26px; opacity: 0; border-left: 4px solid #f5b841; padding-left: 22px; }
  #cine .tech li b { display: block; font: 700 36px/1.1 Oswald, sans-serif; letter-spacing: .02em; text-transform: uppercase; }
  #cine .tech li span { display: block; margin-top: 6px; font: 400 25px/1.3 Inter, sans-serif; color: rgba(255,255,255,.8); }
  #cine .stats { right: 90px; bottom: 90px; text-align: right; background: rgba(4,7,11,.6); padding: 22px 28px; border-radius: 6px; }
  #cine .stats .kicker { font-size: 15px; }
  #cine .stats div.row { font: 500 24px/1.6 Inter, sans-serif; font-variant-numeric: tabular-nums; }
  #cine .stats div.row b { font: 700 30px Oswald, sans-serif; margin-left: 14px; color: #fff; }
  #cine .end { inset: 0; display: grid; place-content: center; text-align: center; }
  #cine .end h1 { margin: 0 -.3em 0 0; font: 700 150px/1 Oswald, sans-serif; letter-spacing: .3em; }
  #cine .end .tag { margin: 22px 0 64px; font: 500 32px Inter, sans-serif; color: rgba(255,255,255,.88); }
  #cine .end .link { margin: 0 auto 34px; opacity: 0; }
  #cine .end .url { margin-top: 10px; font: 600 54px Inter, sans-serif; letter-spacing: .01em; }
  #cine .end .stack { margin-top: 26px; font: 500 22px Inter, sans-serif; letter-spacing: .28em; color: rgba(255,255,255,.6); text-transform: uppercase; opacity: 0; }
  `;
  document.head.appendChild(style);
  const root = document.createElement('div');
  root.id = 'cine';
  root.innerHTML = `
    <div class="shade"></div>
    <div class="title"><h1>MERIDIAN</h1><p>An open-world game engine that runs in your browser</p></div>
    <div class="lower"><div class="rule"></div><div class="kicker"></div><h2></h2><p></p></div>
    <div class="feature"><div class="kicker"></div><h3></h3></div>
    <div class="tech"><div class="kicker">The technology</div><h2>Under the hood</h2><ul>
      <li><b>three.js + WebGL</b><span>Plain JavaScript in a browser tab. No game engine, no build step, no install.</span></li>
      <li><b>Procedural streaming city</b><span>Every block is generated from a seed and streamed in with three levels of detail.</span></li>
      <li><b>Realistic rendering</b><span>Interior-mapped facades, physical sky, image-based lighting, ambient occlusion, bloom.</span></li>
      <li><b>Game AI</b><span>Lane-graph traffic with signals, crowds that panic, police pursuit and shootouts.</span></li>
      <li><b>Motion-captured characters</b><span>Animations retargeted between skeletons at load time, with aim IK.</span></li>
      <li><b>Procedural audio</b><span>Every sound effect and radio song is synthesised live with WebAudio.</span></li>
    </ul></div>
    <div class="stats"><div class="kicker">Live engine stats</div><div class="rows"></div></div>
    <div class="end"><h1>MERIDIAN</h1><div class="tag">Open-world game engine prototype</div>
      <div class="link"><div class="kicker">Play the demo</div><div class="url">meridian.navid.tr</div></div>
      <div class="link"><div class="kicker">Source code</div><div class="url">github.com/mirzaaghazadeh/meridian-engine</div></div>
      <div class="stack">three.js · WebGL · JavaScript</div>
    </div>
    <div class="flash"></div>
    <div class="black"></div>`;
  document.body.appendChild(root);
  const $ = (s) => root.querySelector(s);
  const el = {
    shade: $('.shade'), title: $('.title'), lower: $('.lower'), feature: $('.feature'), tech: $('.tech'), stats: $('.stats'),
    end: $('.end'), flash: $('.flash'), black: $('.black'),
    techItems: [...root.querySelectorAll('.tech li')], links: [...root.querySelectorAll('.end .link')], stack: $('.end .stack'),
  };
  const op = (e, v) => { e.style.opacity = String(clamp(v, 0, 1).toFixed(3)); };
  const lift = (e, v, px = 26) => { e.style.transform = `translateY(${((1 - v) * px).toFixed(1)}px)`; };
  function clearUI() {
    for (const k of ['shade', 'title', 'lower', 'feature', 'tech', 'stats', 'end', 'flash', 'black']) op(el[k], 0);
  }
  function feature(t, dur, kicker, text) {
    const f = el.feature;
    if (f.dataset.text !== text) { f.dataset.text = text; f.querySelector('.kicker').textContent = kicker; f.querySelector('h3').textContent = text; }
    const v = inout(t - 0.25, dur - 0.5, 0.35, 0.3);
    op(f, v); lift(f, easeOut(clamp((t - 0.25) / 0.45, 0, 1)), -18);
  }
  const hudEl = document.getElementById('hud');
  const showHUD = (on) => { hudEl.style.display = on ? '' : 'none'; };

  // ------------------------------------------------------------------ helpers
  function setHour(h) { tod.hour = h; tod.envTimer = 0; }
  const WEATHER = {
    clear: { cloud: 0.18, fogFar: 1.0, light: 1.0, rain: 0, wet: 0 },
    rain: { cloud: 0.95, fogFar: 0.5, light: 0.28, rain: 1, wet: 1 },
  };
  function setWeather(name, wet) {
    weather.idx = weather.names.indexOf(name);
    Object.assign(weather.cur, WEATHER[name]);
    if (wet !== undefined) weather.cur.wet = wet;
  }
  function teleport(x, z, yaw) {
    if (P.vehicle) game.exitVehicle(true);
    P.pos.set(x, groundHeight(x, z), z);
    P.vel.set(0, 0, 0);
    P.yaw = yaw;
    R.yaw = yaw;
    R.pitch = 0.12;
    R.init = false;
    P.invulnerable = 1e9;
  }
  function heroCar(x, z, h, speed, opts = { type: 'sedan', paint: 0 }) {
    if (P.vehicle) game.exitVehicle(true);
    const v = new Vehicle(scene, x, z, h, opts);
    v.mode = 'physics';
    game.traffic.cars.push(v);
    game.enterVehicle(v);
    v.vel.set(Math.sin(h) * speed, 0, Math.cos(h) * speed);
    v.vf = speed;
    v.health = v.maxHealth = 1e6;   // the hero car survives the stunts
    R.yaw = h; R.pitch = 0.16; R.init = false;
    P.invulnerable = 1e9;
    return v;
  }
  // an AI car on the lane graph: segment from intersection (ax, az) going (dx, dz), s metres in
  function spawnAI(ax, az, dx, dz, s, cruise = 12, opts = {}) {
    const ai = { speed: cruise * 0.9, cruise, stuck: 0, ignore: 0, ax, az, dx, dz, bx: ax + dx * 100, bz: az + dz * 100, piece: 'straight', s, len: 80, next: [dx, dz] };
    const x = ax + dx * (10 + s) - dz * 5, z = az + dz * (10 + s) + dx * 5;
    const v = new Vehicle(scene, x, z, Math.atan2(dx, dz), opts);
    v.ai = ai; v.mode = 'ai';
    game.traffic.cars.push(v);
    return v;
  }
  // parked cars along the west kerb of the x = 0 avenue between z0 and z1, nearest first
  function kerbRow(z0, z1, xk = -8.45) {
    const out = game.parked.within(xk, (z0 + z1) / 2, (z1 - z0) / 2 + 4)
      .filter((s) => Math.abs(s.x - xk) < 1 && s.z >= z0 && s.z <= z1);
    out.sort((a, b) => a.z - b.z);
    // start where at least three cars are bunched together
    for (let k = 0; k + 2 < out.length; k++) if (out[k + 2].z - out[k].z < 30) return out.slice(k);
    return out;
  }
  function clearCars(x, z, r) {
    const cars = game.traffic.cars;
    for (let k = cars.length - 1; k >= 0; k--) {
      const c = cars[k];
      if (c.isPlayer || c.isPoliceUnit) continue;
      if (Math.hypot(c.pos.x - x, c.pos.z - z) < r) { c.dispose(); cars.splice(k, 1); }
    }
  }
  // point the gameplay camera (and so the crosshair) at a world point
  function aimAt(x, y, z, rate = 14, dt = 1 / 60) {
    const f = R.focus, dx = x - f.x, dy = y - f.y, dz = z - f.z;
    const yaw = Math.atan2(dx, dz), pitch = -Math.atan2(dy, Math.hypot(dx, dz));
    const k = 1 - Math.exp(-rate * dt);
    R.yaw += wrap(yaw - R.yaw) * k;
    R.pitch += (pitch - R.pitch) * k;
  }
  // route = dense polyline with filleted corners and a speed profile
  function makeRoute(pts, { radius = 14, vmax = 40, vcorner = 19, brake = 18 } = {}) {
    const out = [];
    const push = (x, z, curve) => out.push({ x, z, curve });
    for (let k = 0; k < pts.length - 1; k++) {
      const [ax, az] = pts[k], [bx, bz] = pts[k + 1];
      const len = Math.hypot(bx - ax, bz - az), ux = (bx - ax) / len, uz = (bz - az) / len;
      const r0 = k === 0 ? 0 : radius, r1 = k === pts.length - 2 ? 0 : radius;
      for (let s = r0; s <= len - r1; s += 2) push(ax + ux * s, az + uz * s, false);
      if (r1) {
        const [cx, cz] = pts[k + 2];
        const l2 = Math.hypot(cx - bx, cz - bz), vx = (cx - bx) / l2, vz = (cz - bz) / l2;
        const p0x = bx - ux * radius, p0z = bz - uz * radius, p2x = bx + vx * radius, p2z = bz + vz * radius;
        for (let t = 0.1; t < 1; t += 0.1) {
          const u = 1 - t;
          push(u * u * p0x + 2 * u * t * bx + t * t * p2x, u * u * p0z + 2 * u * t * bz + t * t * p2z, true);
        }
      }
    }
    for (const p of out) p.v = p.curve ? vcorner : vmax;
    for (let k = out.length - 2; k >= 0; k--) {
      const d = Math.hypot(out[k + 1].x - out[k].x, out[k + 1].z - out[k].z);
      out[k].v = Math.min(out[k].v, Math.sqrt(out[k + 1].v ** 2 + 2 * brake * d));
    }
    return { pts: out, i: 0 };
  }
  function autopilot(v, route, { drift = false } = {}) {
    const pts = route.pts, c = v.controls;
    let best = route.i, bd = Infinity;
    for (let k = route.i; k < Math.min(pts.length, route.i + 30); k++) {
      const d = (pts[k].x - v.pos.x) ** 2 + (pts[k].z - v.pos.z) ** 2;
      if (d < bd) { bd = d; best = k; }
    }
    route.i = best;
    const speed = Math.abs(v.vf);
    const L = 7 + speed * 0.32;
    const j = Math.min(pts.length - 1, best + Math.round(L / 2));
    const tx = pts[j].x, tz = pts[j].z;
    const alpha = wrap(Math.atan2(tx - v.pos.x, tz - v.pos.z) - v.heading);
    const steerMax = 0.56 / (1 + speed * 0.055);
    const delta = Math.atan((2 * WB * Math.sin(alpha)) / L);
    c.steer = clamp(-delta / steerMax, -1, 1);
    const want = pts[best].v;
    c.throttle = v.vf < want - 0.5 ? 1 : 0;
    c.brake = v.vf > want + 2.5 ? 1 : 0;
    c.handbrake = drift && pts[Math.min(pts.length - 1, best + 3)].curve && speed > 12 && Math.abs(alpha) > 0.12;
    return best >= pts.length - 2;
  }

  // ------------------------------------------------------------------ hooks
  const D = (window.__dir = { t: 0, out: 0, idx: -1, shot: null, log: { ev: [], fr: [] }, times: [], done: false, moveYaw: null, drive: null });
  const origRig = R.update.bind(R);
  R.update = (...a) => { origRig(...a); if (D.shot?.cam) D.shot.cam(camera, D.t); };
  const origPre = game.preStep.bind(game);
  game.preStep = () => { origPre(); if (D.drive) D.drive(); };
  const origStep = P.step.bind(P);
  P.step = (dt, inp, camYaw, strafe) => origStep(dt, inp, D.moveYaw ?? camYaw, strafe);
  // log every sound the game asks for, in output (video) time
  const A = game.audio;
  for (const m of ['gunshot', 'explosion', 'click', 'sting', 'impact']) {
    const f = A[m].bind(A);
    A[m] = (...args) => { if (D.logging) D.log.ev.push({ t: D.audioT, m, a: args }); return f(...args); };
  }
  // no jobs starting by accident when the player walks through a contact marker
  game.missions.start = () => {};
  // aerial shots see much further than street level, so they thin the haze
  const origTod = tod.update.bind(tod);
  tod.update = (...a) => { origTod(...a); if (D.shot?.fog) scene.fog.density *= D.shot.fog; };
  renderer.setPixelRatio(1.5);
  fx.setSize(innerWidth, innerHeight);

  // ------------------------------------------------------------------ choose locations
  // downtown avenue for the night drive: densest cell near the start
  let best = { d: -1, i: 0, j: 0 };
  for (let i = -4; i <= 4; i++) for (let j = -4; j <= 4; j++) {
    const d = districtDensity(i, j);
    if (d > best.d && Math.hypot(i, j) > 1.5) best = { d, i, j };
  }
  const DT = best;   // downtown cell

  // ------------------------------------------------------------------ shots
  const keys = (...k) => { for (const c of k) I.down.add(c); };
  // no police in the quiet shots
  const calm = () => { const pol = game.police; if (pol.level || pol.cars.length) pol.clear(); };
  const SHOTS = [];

  // 0. cold open: rifle fire, a burning car goes up, then another
  SHOTS.push({
    name: 'cold', dur: 3.2, pre: 2.5, hud: true,
    setup() {
      setHour(16.3); setWeather('clear');
      teleport(2, 120, -0.6);
      game.weapons.select(3);
      // a row of parked cars on either kerb; stand in the road looking diagonally up it
      let row = kerbRow(110, 195, 8.45), side = 1;
      if (row.length < 2) { row = kerbRow(310, 700); side = -1; }
      this.targets = [];
      if (row.length) {
        teleport(-2.5 * side, row[0].z - 12, Math.atan2(10.9 * side, 12));
        clearCars(0, row[0].z + 20, 60);
        this.targets = row.slice(0, 3).map((s) => game.activateParked(s));
      }
    },
    control(t, dt) {
      const tg = this.targets;
      if (!tg.length) return;
      if (t > -0.05 && !this.lit) {
        this.lit = true;
        tg[0].health = -1; tg[0].onFire = 0.55;
        if (tg[1]) { tg[1].health = -1; tg[1].onFire = 1.9; }
      }
      const aim = t < 0.9 ? tg[0] : tg[1] || tg[0];
      aimAt(aim.pos.x, aim.y + 0.7, aim.pos.z, t < 0 ? 40 : 10, dt);
      I.buttons.add(2);
      if (t > -0.6 && (t < 0.5 || (t > 1.0 && t < 1.8))) I.buttons.add(0);
    },
  });

  // 1. title: aerial over the skyline at golden hour
  SHOTS.push({
    name: 'title', dur: 5, pre: 1.5, hud: false, fog: 0.45,
    setup() {
      game.weapons.select(0);
      setHour(16.6); setWeather('clear');
      teleport(12, 46, -Math.PI / 2);
      this.c = { x: 12, z: 46 };
    },
    control() { calm(); },
    cam(cam, t) {
      const a = 3.6 + t * 0.045, c = this.c;
      cam.position.set(c.x + Math.cos(a) * 380, 340 - t * 6, c.z + Math.sin(a) * 380);
      cam.lookAt(c.x + Math.cos(a + 2.6) * 70, 10, c.z + Math.sin(a + 2.6) * 70);
      if (cam.fov !== 52) { cam.fov = 52; cam.updateProjectionMatrix(); }
    },
    ui(t, dur) {
      const v = inout(t - 0.3, dur - 0.3, 0.9, 0.5);
      op(el.title, v);
      el.title.style.transform = `scale(${(1.06 - 0.06 * easeOut(clamp((t - 0.3) / 2.5, 0, 1))).toFixed(4)})`;
      op(el.shade, 0.35 * v);
    },
  });

  // 2. what it is: low street-level dolly, traffic and people
  SHOTS.push({
    name: 'what', dur: 5.5, pre: 1.5, hud: false,
    setup() {
      setHour(16.7);
      // low along the kerb of an east-west street, with the afternoon sun behind us
      teleport(-25, 12, Math.PI / 2);
      clearCars(60, 0, 120);
      for (let k = 0; k < 3; k++) spawnAI(0, 0, 1, 0, 6 + k * 26, 11);
      for (let k = 0; k < 2; k++) spawnAI(100, 0, -1, 0, 10 + k * 30, 11);
      for (let k = 0; k < 2; k++) spawnAI(200, 0, -1, 0, 20 + k * 30, 11);
      for (let k = 0; k < 2; k++) spawnAI(-100, 0, 1, 0, 52 + k * 24, 12.5);
    },
    control() { calm(); },
    cam(cam, t) {
      // low on the centre line, traffic streaming past on both sides
      const x = 14 + t * 2.4;
      cam.position.set(x, 0.75, 0.4);
      cam.lookAt(x + 40, 2.6 + t * 0.1, -0.6);
      if (cam.fov !== 50) { cam.fov = 50; cam.updateProjectionMatrix(); }
    },
    ui(t, dur) {
      const l = el.lower;
      l.querySelector('.kicker').textContent = 'What is it';
      l.querySelector('h2').innerHTML = 'A GTA-style open world,<br>built from scratch';
      l.querySelector('p').textContent = 'No game engine. No download. It all runs in a browser tab.';
      const v = inout(t - 0.3, dur - 0.3, 0.5, 0.4);
      op(l, v); lift(l, easeOut(clamp((t - 0.3) / 0.6, 0, 1)));
      op(el.shade, 0.3 * v);
    },
  });

  // 3. carjack: run into the road, stop a car, throw the driver out, floor it
  SHOTS.push({
    name: 'carjack', dur: 6, pre: 1.0, hud: true,
    setup() {
      setHour(16.8);
      clearCars(5, 60, 90);
      teleport(12.2, 50, 0);
      this.car = spawnAI(0, 100, 0, -1, 0, 12.5, { type: 'sedan', paint: 0 });
      this.phase = 'run';
      this.route = makeRoute([[5, 40], [5, -60]], { vmax: 30 });
    },
    control(t, dt) {
      const car = this.car;
      if (this.phase !== 'drive') {
        if (car.ai) {
          const d = Math.hypot(car.pos.x - P.pos.x, car.pos.z - P.pos.z);
          if (d < 14) car.ai.cruise = 0;
        }
        // look up the road at the car
        const look = Math.atan2(car.pos.x - P.pos.x, car.pos.z - P.pos.z);
        R.yaw += wrap(look + 0.25 - R.yaw) * (1 - Math.exp(-5 * dt));
        R.pitch += (0.1 - R.pitch) * (1 - Math.exp(-5 * dt));
      }
      if (this.phase === 'run') {
        const tx = 6.6, tz = 55;
        const d = Math.hypot(tx - P.pos.x, tz - P.pos.z);
        if (t > -0.2 && d > 0.5) { D.moveYaw = Math.atan2(tx - P.pos.x, tz - P.pos.z); keys('KeyW', 'ShiftLeft'); }
        if (t > 1.0 && Math.abs(car.vf) < 1.5) this.phase = 'approach';
        if (t > 2.4) this.phase = 'approach';
      } else if (this.phase === 'approach') {
        const s = Math.sin(car.heading), c = Math.cos(car.heading);
        // front-right corner of the car (driver side is the left)
        const tx = car.pos.x + s * 2.0 + c * 1.45, tz = car.pos.z + c * 2.0 - s * 1.45;
        const d = Math.hypot(tx - P.pos.x, tz - P.pos.z);
        if (d > 0.45) { D.moveYaw = Math.atan2(tx - P.pos.x, tz - P.pos.z); keys('KeyW', 'ShiftLeft'); }
        if (d < 0.9 || t > 3.6) { I.pressed.add('KeyF'); this.phase = 'enter'; }
      } else if (this.phase === 'enter') {
        if (P.vehicle) { this.phase = 'drive'; this.t0 = t; }
        else I.pressed.add('KeyF');
      } else if (this.phase === 'drive') {
        if (t - this.t0 > 0.35) D.drive = () => autopilot(P.vehicle, this.route);
      }
    },
    ui(t, dur) { feature(t, dur, 'Gameplay', 'Steal any car'); },
  });

  // 4. high speed through traffic and a handbrake drift round the corner
  SHOTS.push({
    name: 'drive', dur: 6.5, pre: 0.8, hud: true,
    setup() {
      setHour(16.9);
      clearCars(100, 100, 160);
      heroCar(100, 196, Math.PI, 33, { type: 'sedan', paint: 0 });
      // traffic both ways along the avenue, which we split down the middle
      for (const s of [8, 40, 70]) spawnAI(100, 200, 0, -1, s, 10);
      for (const s of [20, 55]) spawnAI(100, 100, 0, -1, s, 10);
      for (const s of [15, 50]) spawnAI(100, 0, 0, 1, s, 11);
      for (const s of [10, 45, 75]) spawnAI(100, 100, 0, 1, s, 11);
      for (const s of [30, 60]) spawnAI(100, 0, 1, 0, s, 10);
      this.route = makeRoute([[100, 210], [100, 0], [420, 0]], { radius: 15, vmax: 44, vcorner: 23, brake: 17 });
    },
    control() { D.drive = () => autopilot(P.vehicle, this.route, { drift: true }); },
    ui(t, dur) { feature(t, dur, 'Traffic AI · vehicle physics', 'Drive like you stole it'); },
  });

  // 5. rifle vs a row of parked cars: fire, smoke, explosions, chain reaction
  SHOTS.push({
    name: 'guns', dur: 7, pre: 1.2, hud: true,
    setup() {
      setHour(17.1);
      game.weapons.select(3);
      game.weapons.ammo[3].mag = 30;
      // in the middle of the avenue, sweeping a row of parked cars that recedes up the kerb
      const row = kerbRow(222, 295);
      const z0 = row.length ? row[0].z : 230;
      teleport(3, z0 - 11, Math.atan2(-11.4, 11));
      clearCars(0, z0 + 25, 70);
      this.targets = row.slice(0, 5).map((s) => game.activateParked(s));
      this.k = 0; this.tk = 0;
    },
    control(t, dt) {
      const tg = this.targets;
      I.buttons.add(2);
      if (!tg.length) return;
      if (t >= 0) this.tk += dt;
      const cur = tg[this.k];
      if (cur && (cur.health <= 0 || this.tk > 0.9) && this.k < tg.length - 1 && t > 0) { this.k++; this.tk = 0; }
      const aim = tg[this.k];
      aimAt(aim.pos.x, aim.y + 0.65, aim.pos.z, t < 0 ? 40 : 16, dt);
      if (t > 0.25 && this.tk > 0.18 && aim.health > 0) I.buttons.add(0);
      if (game.weapons.ammo[3].mag < 3) game.weapons.ammo[3].mag = 30;   // no reload pause in a trailer
    },
    ui(t, dur) { feature(t, dur, 'Combat', 'Guns, fire and chain reactions'); },
  });

  // 6. the police turn up: sirens, shootout, blow up a cruiser
  SHOTS.push({
    name: 'police', dur: 6, pre: 9, hud: true,
    setup() {
      setHour(18.3);
      game.police.heat = Math.max(game.police.heat, 4.2);
      game.police.level = 4;
      game.police.lastSeen = 0;
      this.tgt = null; this.tk = 0;
    },
    control(t, dt) {
      I.buttons.add(2);
      const pol = game.police;
      if (pol.level < 4) { pol.heat = 4.2; pol.level = 4; }
      this.tk -= dt;
      if (!this.tgt || this.tk <= 0 || this.tgt.burnt || (this.tgt.state === 'dead')) {
        const px = P.pos.x, pz = P.pos.z;
        const cars = pol.cars.filter((v) => !v.burnt && v.health > 0 && Math.hypot(v.pos.x - px, v.pos.z - pz) < 70);
        const cops = pol.cops.filter((c) => c.state !== 'dead' && Math.hypot(c.pos.x - px, c.pos.z - pz) < 50);
        const near = (a, b) => Math.hypot(a.pos.x - px, a.pos.z - pz) - Math.hypot(b.pos.x - px, b.pos.z - pz);
        cars.sort(near); cops.sort(near);
        this.tgt = (t < 3 ? cars[0] || cops[0] : cops[0] || cars[0]) || null;
        this.tk = 0.8;
      }
      const g = this.tgt;
      if (g) {
        const y = g.char ? g.pos.y + 1.2 : g.y + 0.7;
        aimAt(g.pos.x, y, g.pos.z, t < 0 ? 30 : 12, dt);
        if (t > -0.5) I.buttons.add(0);
      }
      if (game.weapons.ammo[3].mag < 3) game.weapons.ammo[3].mag = 30;
    },
    ui(t, dur) { feature(t, dur, 'Wanted system', 'Five stars of police AI'); },
  });

  // 7. night, rain, neon: cruising downtown
  SHOTS.push({
    name: 'night', dur: 4.5, pre: 3.5, hud: true,
    setup() {
      game.police.clear();
      game.weapons.select(0);
      setHour(22.4); setWeather('rain');
      const x = DT.i * 100, z0 = DT.j * 100 + 190;
      clearCars(x, z0 - 100, 220);
      heroCar(x, z0, Math.PI, 26, { type: 'sedan', paint: 0 });
      for (const s of [10, 40, 70]) spawnAI(x, z0 + 10, 0, -1, s, 9);
      for (const s of [15, 45, 75]) spawnAI(x, z0 - 190, 0, 1, s, 10);
      for (const s of [12, 50]) spawnAI(x, z0 - 90, 0, 1, s, 10);
      for (const s of [20, 60]) spawnAI(x, z0 - 90, 0, -1, s, 9);
      this.route = makeRoute([[x, z0 + 20], [x, z0 - 400]], { vmax: 30 });
    },
    control() { D.drive = () => autopilot(P.vehicle, this.route); calm(); },
    ui(t, dur) { feature(t, dur, 'Day / night · weather', 'Rain, neon and wet streets'); },
  });

  // 8. technology: night aerial with the tech breakdown and live stats
  SHOTS.push({
    name: 'tech', dur: 10, pre: 1.5, hud: false, fog: 0.4,
    setup() {
      setHour(22.6); setWeather('clear', 0.85);
      const v = P.vehicle;
      if (v) { v.vel.set(0, 0, 0); v.vf = 0; }
      this.c = { x: P.pos.x, z: P.pos.z };
    },
    control() {
      calm();
      D.drive = () => { const v = P.vehicle; if (v) Object.assign(v.controls, { throttle: 0, brake: 1, steer: 0, handbrake: true }); };
    },
    cam(cam, t) {
      const a = 0.8 + t * 0.03, c = this.c;
      cam.position.set(c.x + Math.cos(a) * 340, 270 - t * 3, c.z + Math.sin(a) * 340);
      cam.lookAt(c.x + Math.cos(a + 2.8) * 80, 0, c.z + Math.sin(a + 2.8) * 80);
      if (cam.fov !== 55) { cam.fov = 55; cam.updateProjectionMatrix(); }
    },
    ui(t, dur) {
      const v = inout(t, dur + 10, 0.6, 0.5);
      op(el.tech, v); lift(el.tech, easeOut(clamp(t / 0.7, 0, 1)), 0);
      el.techItems.forEach((li, k) => {
        const s = 0.9 + k * 1.05;
        op(li, ease((t - s) / 0.4));
        li.style.transform = `translateX(${((1 - easeOut(clamp((t - s) / 0.5, 0, 1))) * -30).toFixed(1)}px)`;
      });
      const r = renderer.info.render, st = streamer.stats;
      el.stats.querySelector('.rows').innerHTML = [
        ['AI cars', game.traffic.cars.length],
        ['Pedestrians', game.peds.list.length],
        ['City chunks', st.loaded],
        ['Draw calls', r.calls],
        ['Triangles', (r.triangles / 1e6).toFixed(1) + ' M'],
      ].map(([k, n]) => `<div class="row">${k}<b>${n}</b></div>`).join('');
      op(el.stats, ease((t - 1.5) / 0.6) * Math.min(1, ease((dur - t) / 0.4)));
      op(el.shade, 0);
    },
  });

  // 9. end card
  SHOTS.push({
    name: 'end', dur: 7, pre: 0, hud: false, fog: 0.4,
    setup() { this.c = SHOTS[8].c; },
    control() { calm(); SHOTS[8].control(); },
    cam(cam, t) { SHOTS[8].cam.call(SHOTS[8], cam, 10 + t); },
    ui(t, dur) {
      op(el.tech, 1 - ease(t / 0.4));
      op(el.shade, 0.82 * ease(t / 0.6));
      op(el.end, ease(t / 0.6));
      el.end.querySelector('h1').style.transform = `scale(${(1.05 - 0.05 * easeOut(clamp(t / 2, 0, 1))).toFixed(4)})`;
      el.links.forEach((l, k) => { const v = ease((t - 0.8 - k * 0.7) / 0.5); op(l, v); lift(l, easeOut(clamp((t - 0.8 - k * 0.7) / 0.6, 0, 1)), 20); });
      op(el.stack, ease((t - 2.4) / 0.6));
      op(el.black, ease((t - (dur - 0.8)) / 0.8));
    },
  });

  // ------------------------------------------------------------------ frame driver
  D.shots = SHOTS;
  D.only = null;   // set to a list of shot names to render just those
  function nextShot() {
    do { D.idx++; } while (D.idx < SHOTS.length && D.only && !D.only.includes(SHOTS[D.idx].name));
    if (D.idx >= SHOTS.length) { D.done = true; return; }
    const S = (D.shot = SHOTS[D.idx]);
    D.drive = null; D.moveYaw = null;
    clearUI();
    S.setup?.();
    showHUD(S.hud);
    D.t = -(S.pre || 0);
    D.times.push({ name: S.name, start: D.out / FPS, dur: S.dur });
    if (!S.cam) { camera.fov = 58; camera.updateProjectionMatrix(); }
  }

  D.advance = () => {
    if (!D.shot || D.t >= D.shot.dur - 1e-6) nextShot();
    if (D.done) return { done: true };
    const S = D.shot, capture = D.t >= -1e-6;
    for (let k = 0; k < SUB; k++) {
      const t = D.t + k / (FPS * SUB);
      I.down.clear(); I.buttons.clear(); D.moveYaw = null;
      S.control?.(t, 1 / (FPS * SUB));
      D.logging = capture;
      D.audioT = D.out / FPS + k / (FPS * SUB);
      window.__cap.tick(TICK);
    }
    D.logging = false;
    if (capture) {
      S.ui?.(D.t, S.dur);
      const v = P.vehicle, pol = game.police;
      D.log.fr.push({
        t: D.out / FPS,
        veh: v && S.hud ? { vf: v.vf, thr: v.controls.throttle } : null,
        siren: pol.level ? pol.sirenNear : 999,
        rain: weather.cur.rain,
      });
      D.out++;
    }
    const info = { capture, shot: S.name, t: +D.t.toFixed(3) };
    D.t += 1 / FPS;
    return info;
  };

  D.state = () => ({
    shot: D.shot?.name, t: D.t, out: D.out, pos: [P.pos.x.toFixed(1), P.pos.z.toFixed(1)], veh: !!P.vehicle,
    vf: P.vehicle?.vf?.toFixed(1), wanted: game.police.level, cops: game.police.cops.length, pcars: game.police.cars.length,
    burnt: game.traffic.cars.filter((c) => c.burnt).length, hour: tod.hour.toFixed(2), errors: window.__cap.errors.slice(0, 3),
  });

  // ------------------------------------------------------------------ soundtrack (offline)
  D.renderAudio = async () => {
    const sr = 48000, dur = D.out / FPS + 0.5;
    const ctx = new OfflineAudioContext(2, Math.ceil(dur * sr), sr);
    const AC = window.AudioContext;
    window.AudioContext = function () { return ctx; };
    const sys = new AudioSys();
    sys.volume = 0.75;
    sys.init();
    window.AudioContext = AC;
    const radio = new Radio(sys);
    radio.ensure();
    radio.out.gain.value = 0.62;
    const out = radio.out, NOTE = (n) => 440 * Math.pow(2, (n - 69) / 12);

    const at = (name) => D.times.find((s) => s.name === name)?.start ?? 0;
    const T = { cold: 0, title: at('title'), what: at('what'), action: at('carjack'), tech: at('tech'), end: at('end'), stop: D.out / FPS };
    const crash = (t, vol = 0.22, len = 1.8) => radio.noise(t, len, 'highpass', 5200, vol);
    const boom = (t, vol = 0.9) => {
      radio.kick(t);
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.frequency.setValueAtTime(70, t); o.frequency.exponentialRampToValueAtTime(30, t + 1.2);
      radio.env(t, g, 0.005, 1.3, vol);
      o.connect(g); g.connect(out); o.start(t); o.stop(t + 1.4);
      crash(t, 0.25, 2.2);
    };
    const riser = (t0, t1, vol = 0.16) => {
      const src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
      src.buffer = sys.noise; src.loop = true;
      f.type = 'bandpass'; f.Q.value = 1.8;
      f.frequency.setValueAtTime(300, t0); f.frequency.exponentialRampToValueAtTime(7000, t1);
      g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(vol, t1 - 0.02); g.gain.linearRampToValueAtTime(0.0001, t1);
      src.connect(f); f.connect(g); g.connect(out); src.start(t0); src.stop(t1 + 0.05);
    };
    const chords = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]];   // Am F C G
    const spb = 60 / 120 / 4;   // 16th notes at 120 bpm
    const arpIdx = [0, 1, 2, 1, 0, 2, 1, 2];
    const SECS = [['cold', 0, T.title], ['intro', T.title, T.action], ['action', T.action, T.tech], ['tech', T.tech, T.end], ['end', T.end, T.stop]];
    // the step counter restarts at each section so every cut lands on a downbeat
    for (const [sec, a, b] of SECS) for (let n = 0; a + n * spb < b - 1e-6; n++) {
      const t = a + n * spb;
      const st = n % 16, bar = Math.floor(n / 16), chord = chords[bar % 4];
      const root = chord[0];
      if (n === 0 && sec !== 'intro') { if (sec === 'action' || sec === 'end' || sec === 'cold') boom(t, sec === 'end' ? 1 : 0.8); else crash(t, 0.15); }
      if (sec === 'cold') {
        if (st % 4 === 0 && t < T.title - 0.3) radio.kick(t);
        if (st % 2 === 0) radio.hat(t, 0.5);
        if (st % 2 === 0) radio.bass(t, NOTE(45 - 12 + (st % 8 === 4 ? 12 : 0)), spb * 1.6);
        if (st === 0) radio.pad(t, [45, 52, 57], spb * 16, 'sawtooth', 900);
      } else if (sec === 'intro') {
        const ti = t - T.title, inWhat = t >= T.what;
        if (st === 0) radio.pad(t, chord, spb * 16, 'sawtooth', 1300);
        if (st % 2 === 0) radio.lead(t, NOTE(chord[arpIdx[(n >> 1) % 8]] + 12), spb * 1.6);
        if (inWhat && st % 4 === 0) radio.kick(t);
        if (inWhat && st % 2 === 0) radio.hat(t, st % 4 === 2 ? 0.7 : 0.35);
        if (ti > 1.5 && st % 4 === 2) radio.hat(t, 0.4);
        if (inWhat && (st === 0 || st === 6 || st === 8 || st === 14)) radio.bass(t, NOTE(root - 24), spb * 2);
      } else if (sec === 'action') {
        if (st % 4 === 0) radio.kick(t);
        if (st === 4 || st === 12) radio.snare(t, 1);
        radio.hat(t, st % 4 === 2 ? 0.8 : 0.35);
        if (st % 2 === 1 || st % 4 === 0) radio.bass(t, NOTE(root - 24 + (st % 8 === 6 ? 12 : 0)), spb * 1.4);
        if (st === 0) radio.pad(t, chord, spb * 16, 'sawtooth', 1600);
        if (st % 2 === 0) radio.lead(t, NOTE(chord[arpIdx[(n >> 1) % 8]] + 12 + (bar % 8 >= 4 ? 12 : 0)), spb * 1.5);
        if (n > 0 && st === 0 && bar % 4 === 0) crash(t, 0.12);
      } else if (sec === 'tech') {
        if (st === 0) radio.pad(t, chord, spb * 16, 'triangle', 1800);
        if (st % 2 === 0) radio.lead(t, NOTE(chord[arpIdx[(n >> 1) % 8]] + 12), spb * 1.8);
        if (st % 8 === 0) radio.kick(t);
        if (st % 4 === 2) radio.hat(t, 0.45);
        if (st === 0 || st === 8) radio.bass(t, NOTE(root - 24), spb * 6);
      } else {
        if (st === 0 && bar < 2) radio.pad(t, bar === 0 ? chords[0] : [57, 60, 64, 69], spb * 16, 'sawtooth', 1200);
        if (st % 2 === 0 && bar < 2) radio.lead(t, NOTE(chords[0][arpIdx[(n >> 1) % 8]] + 24), spb * 2);
        if (st === 0 && bar < 2) radio.bass(t, NOTE(45 - 12), spb * 12);
      }
    }
    // risers into the big moments
    riser(Math.max(0, T.title - 1.2), T.title, 0.1);
    riser(T.action - 2, T.action, 0.18);
    riser(T.end - 1.6, T.end, 0.12);
    // master fade at the very end
    const mg = sys.master.gain;
    mg.setValueAtTime(sys.volume, Math.max(0, T.stop - 3.2));
    mg.linearRampToValueAtTime(0.0001, T.stop);

    // game sounds, replayed at the exact moments they happened
    const ev = D.log.ev.slice().sort((a, b) => a.t - b.t);
    const fr = D.log.fr;
    const ticks = Math.ceil(T.stop * FPS * SUB);
    let ei = 0;
    for (let k = 0; k < ticks; k++) {
      const tt = k / (FPS * SUB);
      ctx.suspend(tt).then(() => {
        const f = fr[Math.min(fr.length - 1, Math.floor(tt * FPS))];
        if (f && k % SUB === 0) sys.update({ vehicle: f.veh ? { vf: f.veh.vf, controls: { throttle: f.veh.thr } } : null, rain: f.rain, sirenDist: f.siren });
        while (ei < ev.length && ev[ei].t < tt + 1 / (FPS * SUB) - 1e-6) {
          const e = ev[ei++];
          try { sys[e.m](...e.a); } catch {}
        }
        ctx.resume();
      });
    }
    const buf = await ctx.startRendering();
    // 16-bit WAV
    const L = buf.getChannelData(0), Rr = buf.getChannelData(1), N = L.length;
    let peak = 0;
    for (let k = 0; k < N; k++) peak = Math.max(peak, Math.abs(L[k]), Math.abs(Rr[k]));
    const g = peak > 0.95 ? 0.95 / peak : 1;
    const ab = new ArrayBuffer(44 + N * 4), dv = new DataView(ab);
    const w = (o, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
    w(0, 'RIFF'); dv.setUint32(4, 36 + N * 4, true); w(8, 'WAVE'); w(12, 'fmt ');
    dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 2, true); dv.setUint32(24, sr, true);
    dv.setUint32(28, sr * 4, true); dv.setUint16(32, 4, true); dv.setUint16(34, 16, true); w(36, 'data'); dv.setUint32(40, N * 4, true);
    for (let k = 0; k < N; k++) {
      dv.setInt16(44 + k * 4, clamp(L[k] * g, -1, 1) * 32767, true);
      dv.setInt16(46 + k * 4, clamp(Rr[k] * g, -1, 1) * 32767, true);
    }
    const bytes = new Uint8Array(ab);
    let bin = '';
    for (let k = 0; k < bytes.length; k += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(k, k + 0x8000));
    D.wav = btoa(bin);
    return { bytes: bytes.length, peak, events: ev.length, frames: fr.length, times: D.times };
  };
  return true;
})();
