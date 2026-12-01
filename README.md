# Meridian

An original open-world action game and engine that runs in the browser (three.js). It has a streaming
procedural city with a realistic look, day/night and weather, traffic and crowds, drivable and stealable
vehicles, guns and explosions, a wanted system with police, missions, money, pickups and a car radio.

**Play the demo: <https://meridian.navid.tr>**

[![Gameplay highlights: weaving through traffic at speed, a row of cars exploding in a chain, a police shootout and a night drive in the rain](docs/media/trailer.gif)](docs/media/trailer.mp4)

**[▶ Watch the 60-second trailer with sound](docs/media/trailer.mp4)**. It's real gameplay, recorded
from the engine with [the trailer recorder](tools/trailer).

![Driving through downtown at night](docs/screenshots/night-drive.jpg)

<table>
  <tr>
    <td><img src="docs/screenshots/street.jpg" alt="On foot with a pistol on a downtown street in the late morning"><br><sub>On foot in the late morning</sub></td>
    <td><img src="docs/screenshots/rain.jpg" alt="Driving through Old Town in the rain at dusk"><br><sub>Rain at dusk in Old Town</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/police.jpg" alt="Four-star wanted level with armed officers getting out of a police car"><br><sub>Four stars: officers closing in</sub></td>
    <td><img src="docs/screenshots/title.jpg" alt="Title screen over the city skyline at night"><br><sub>Title screen over the night skyline</sub></td>
  </tr>
</table>

## Run it

Double-click **`start.command`**, or run `python3 serve.py` and open <http://localhost:8123>.
A local server is required because browsers block ES modules on `file://`. You need an internet
connection the first time, because three.js and the two placeholder character models load from the
jsDelivr CDN.

| Key | Action |
|---|---|
| W A S D | walk / drive |
| Mouse | look (click to capture) |
| Shift | sprint (stamina) |
| Space | jump / handbrake |
| F | get in / out of a vehicle; any car, parked or driven |
| Right mouse | aim |
| Left mouse | shoot / punch |
| 1–5, wheel | fists, pistol, SMG, assault rifle, pump shotgun |
| R | reload |
| Q | radio station (in a car) |
| T (hold) | fast-forward time |
| Y | cycle weather: clear → cloudy → rain → fog |
| P / Esc | pause menu (settings, controls, stats) |
| I | engine stats overlay |
| B / O | toggle bloom / ambient occlusion |

In the browser console, `window.meridian` gives you the live engine.

## What's in it

**Game**
- Title screen over a live flyover of the city; pause menu with settings (graphics presets, mouse
  sensitivity, invert Y, volume), controls and stats. Progress autosaves to the browser.
- Missions from contacts around the city: Hot Wheels (deliver a car intact), Fare Game (taxi with tips),
  Loose Ends (hunt a fleeing target), Insurance Job (destroy a moving car), Street Race (checkpoints).
- Wanted level 1–5. Witnessed crimes raise heat. Police cars route along the roads to you and ram you.
  Armed officers get out and fight. Get BUSTED at low levels, or break line of sight to lose them.
- Guns with aim IK, recoil, spread and reloads; melee; vehicles that smoke, burn and explode with
  chain reactions; pedestrians that panic, flee and drop cash.
- Health, armour, ammo and cash pickups. Named districts. Hospital bills and bail.
- Car radio with three generated music stations (synthwave, techno, lo-fi).

**Engine**
- Deterministic procedural city with streamed chunks, three LOD rings (detail / dressing / far),
  per-frame build budgets and instance pools.
- Parked cars are instanced "dummies" that become simulated vehicles the moment they matter.
- Physical sky, clouds, sun/moon, image-based lighting re-captured from the sky, fog matched to the
  measured horizon colour, eye adaptation.
- Facade shader with "interior mapping" (fake rooms behind every window), weathering and neon shop signs.
- Kinematic traffic AI on a lane graph with signals and perception; rigid-body takeover on impact.
- Rigged motion-capture characters with locomotion retargeted between skeletons at load time.
- GPU particles, decals, tracers, GTAO, bloom, filmic grade. Adaptive quality.

## Code map

```
src/main.js            boot, game states (title/play/paused), settings, frame loop
src/Game.js            gameplay hub: player, vehicles, peds, combat, police, missions, pickups
src/core/              engine scheduler, input, camera rig, math
src/world/             city generation, streaming, materials/shaders, sky, weather, props, parked cars
src/entities/          vehicles, characters (+ retargeting), player
src/ai/                traffic, pedestrians
src/gameplay/          weapons, combat, police/wanted, missions, pickups, markers, places, save
src/physics/           collision, raycasting
src/render/            post-processing, particles/decals
src/ui/                HUD, menus
src/audio/             synthesised SFX, radio
tools/trailer/         trailer recorder: scripted capture on a virtual clock, captions, offline soundtrack
```

## Asset licensing (important)

The two characters (`Soldier.glb`, `Michelle.glb`) are Mixamo-derived models from the three.js
examples repository. They're fine for learning and prototyping. Replace them with characters you own or
have licensed before shipping. Everything else (city, cars, guns, textures, ads, music, sounds) is
generated in code, and the brand names on billboards are made up.

## Next steps

1. Real art: licensed or scanned building kits and materials, varied characters, car models.
2. Physics middleware (Rapier) for ragdolls, suspension, debris.
3. Navigation meshes so pedestrians and police use parks, plazas and alleys.
4. Story missions with cutscenes and dialogue, plus more side activities.
5. Rendering: cascaded shadows, screen-space reflections on wet roads, WebGPU renderer.
