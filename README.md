# Meridian: open-world engine prototype

An original, browser-based open-world engine built on three.js. It applies the core ideas behind big
open-world engines like RAGE (world streaming, a living city, day/night, weather, vehicles and crowds)
at prototype scale, with a realistic look as the target.

## Run it

Double-click **`start.command`**, or run `python3 serve.py` and open <http://localhost:8123>.
Browsers block ES modules on `file://`, so a local server is required. You need an internet connection
the first time, because three.js and the character models come from the jsDelivr CDN.

| Key | Action |
|---|---|
| W A S D / arrows | walk / drive |
| Shift | sprint |
| Space | jump / handbrake |
| F | get in / out of a vehicle (works on any car, including traffic) |
| Mouse | orbit camera (click to capture, Esc to release) |
| T (hold) | fast-forward time |
| Y | cycle weather: clear → cloudy → rain → fog |
| B / O | toggle bloom / ambient occlusion |
| I | engine stats overlay |
| H | hide help |

In the browser console, `window.meridian` gives you the live engine (scene, game, time of day, weather...).

## Architecture

```
src/
  main.js              boot, frame loop, adaptive quality
  Game.js              gameplay layer: player, vehicles, peds, camera, interactions
  core/                Engine (scheduler, sub-stepping, profiler), Input, CameraRig, math
  world/
    CityGen.js         deterministic procedural city: every cell is a pure function of (i, j)
    Streamer.js        chunk streaming, LOD, budgets, shared instance pools
    Materials.js       procedural PBR textures + facade shader with interior mapping
    Sky.js             physical sky, clouds, sun/moon, IBL capture, fog, eye adaptation
    Weather.js         blended weather states, rain, wet surfaces
    Ground.js          road surface (markings, wear, puddles)
    Signals.js         traffic-light timing shared by cars, peds and light meshes
  physics/Collision.js grid-accelerated circle-vs-world collision
  entities/            Vehicle (procedural cars + physics), Characters (rigged + retargeting), Player
  ai/                  Traffic (lane graph, signals, perception), Pedestrians (sidewalks, crossings)
  render/PostFX.js     GTAO, bloom, filmic tone mapping, colour grade, vignette, grain
  ui/HUD.js            clock, speedo, rotating minimap, stats
  audio/Audio.js       synthesised engine (with gears), rain, impacts, city rumble
```

**Engine techniques:**
- **Streaming and LOD.** The world loads in 100 m chunks around the player within a per-frame build budget, nearest first, with hysteresis on unload. Near chunks get props, signals and shadow casting. Far chunks get only buildings. Distant cars drop their wheels and trim, and distant pedestrians update their skeletons less often.
- **Deterministic generation.** Rendering, physics, AI and the minimap all query the same cell data, and none of it is saved.
- **Facade shader.** Windows, frames, sills, weathering and shop fronts are procedural. "Interior mapping" ray-marches a fake room behind each window, so offices and shops have depth and light up at night.
- **Lighting.** A Preetham sky with a cloud layer, sun and moon. The sky is captured into a prefiltered environment map every few seconds for reflections. The horizon colour is read back from the GPU so fog matches the sky exactly. Exposure adapts to sky brightness.
- **Characters.** Rigged, motion-captured characters. Locomotion is transferred from one skeleton to another at load time (world-space deltas measured from each rig's T-pose), and idle, walk and run blend by speed with foot phase kept in sync.
- **Traffic.** Cars follow a kinematic lane graph with Bezier turns, obey signals, keep a safe gap from anything ahead and get impatient when blocked. When hit hard, they hand over to rigid-body physics.
- **Adaptive quality.** If the frame rate drops, AO is turned off first, then the render resolution is lowered.

## Asset licensing (important)

The two characters (`Soldier.glb`, `Michelle.glb`) are loaded from the three.js examples repository and are
Mixamo-derived. They're fine for learning and prototyping. Replace them with characters you own or have
licensed before shipping anything. Everything else (city, cars, textures, sounds) is generated in code.

## Where this goes next

Rough order of impact on realism and "game-ness":
1. **Real art assets.** Licensed or scanned materials and building kits, varied character models, real car models.
   This is the single biggest jump in realism.
2. **Ragdolls and proper physics.** Integrate Rapier (WASM) for ragdolls, vehicle suspension and debris.
3. **Navigation meshes** so pedestrians can use parks and plazas, plus richer AI (reactions, panic, police).
4. **Missions/scripting layer.** Triggers, objectives, cutscenes, save system.
5. **Rendering.** Cascaded shadow maps, screen-space reflections on wet roads, volumetric light, LOD impostors
   for the skyline, a GPU-driven renderer (WebGPU).
6. **Audio.** Recorded engine and ambience samples, 3D positional audio, radio.

For a commercial game at GTA scale, the practical path is Unreal Engine 5 (World Partition, Nanite, Lumen,
Chaos Vehicles, Mass AI). The systems in this repo map one-to-one onto those, so the design carries over.
