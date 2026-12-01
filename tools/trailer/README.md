# Trailer recorder

Renders the 60-second Meridian trailer straight from the game. It plays scripted gameplay
(carjack, a high-speed traffic run, a gunfight with chain explosions, a police shootout,
a night drive in the rain) and adds captions, a technology section and an end card. The
soundtrack is the game's own synthesised audio, rendered offline in sync with the picture.

The game runs on a virtual clock (`shim.js`), so every frame renders at full quality
however long it takes, and takes are reproducible from a seed.

```sh
python3 serve.py                                   # game on http://localhost:8123
node tools/trailer/cap.mjs out/trailer --audio     # ~7 min: 1,821 JPEG frames + audio.wav
ffmpeg -framerate 30 -i out/trailer/frames/f%05d.jpg -i out/trailer/audio.wav \
  -vf "curves=all='0/0 0.22/0.29 0.5/0.57 1/1',eq=saturation=1.12:contrast=1.03,format=yuv420p" \
  -c:v libx264 -preset slow -crf 19 -maxrate 14M -bufsize 28M -r 30 \
  -c:a aac -b:a 192k -af "loudnorm=I=-14:TP=-1.5:LRA=11" -shortest -movflags +faststart trailer.mp4
```

Options for `cap.mjs`:
- `--every N` saves every Nth frame, for a quick preview of the choreography.
- `--only cold,guns` renders only the shots you name.
- `--seed S` picks a different random take.

| File | What it does |
|---|---|
| `shim.js` | Injected before the page loads: virtual clock, seeded `Math.random`, manual animation frames. |
| `director.js` | Runs in the page: shot list, scripted player and camera, captions, sound log, offline soundtrack. |
| `cap.mjs` | Headless Chrome driver (DevTools protocol). Advances the clock and screenshots each frame. |

Requires Google Chrome, Node 22+ (for the built-in `WebSocket`) and ffmpeg.
