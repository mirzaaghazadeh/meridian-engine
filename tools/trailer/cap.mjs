// Trailer capture: node cap.mjs <outdir> [--every N] [--only a,b] [--seed S] [--audio]
// Drives the game in headless Chrome on a virtual clock and saves one JPEG per video frame.
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const outDir = path.resolve(args[0]);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const every = Number(opt('--every', 1));
const only = opt('--only', null);
const seed = opt('--seed', '1234');
const wantAudio = args.includes('--audio');
const W = 1920, H = 1080, port = 9334;
fs.mkdirSync(path.join(outDir, 'frames'), { recursive: true });

const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', [
  `--remote-debugging-port=${port}`, `--user-data-dir=${path.join(outDir, 'profile')}`, '--headless=new',
  `--window-size=${W},${H}`, '--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=metal', '--hide-scrollbars',
  '--no-first-run', '--no-default-browser-check', '--mute-audio', '--autoplay-policy=no-user-gesture-required', 'about:blank',
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws, id = 0;
const pending = new Map(), logs = [];
async function connect() {
  for (let k = 0; k < 60; k++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const page = list.find((t) => t.type === 'page');
      if (page) {
        ws = new WebSocket(page.webSocketDebuggerUrl);
        await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
        ws.onmessage = (ev) => {
          const m = JSON.parse(ev.data);
          if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
          else if (m.method === 'Runtime.consoleAPICalled') logs.push(`[${m.params.type}] ` + m.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
          else if (m.method === 'Runtime.exceptionThrown') logs.push('[exception] ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
        };
        return;
      }
    } catch {}
    await sleep(250);
  }
  throw new Error('could not connect to chrome');
}
const send = (method, params = {}, timeout = 120000) => new Promise((r, j) => {
  const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params }));
  setTimeout(() => { if (pending.has(i)) { pending.delete(i); j(new Error('timeout ' + method)); } }, timeout);
});
const evaluate = async (expr, timeout) => {
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }, timeout);
  if (r.result?.exceptionDetails) throw new Error((r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text));
  return r.result?.result?.value;
};

const t0 = Date.now();
try {
  await connect();
  await send('Runtime.enable'); await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await send('Page.addScriptToEvaluateOnNewDocument', { source: fs.readFileSync(path.join(here, 'shim.js'), 'utf8') });
  await send('Page.navigate', { url: `http://localhost:8123/?seed=${seed}` });
  // pump the virtual clock while the game boots
  for (let k = 0; k < 2400; k++) {
    const ok = await evaluate('(window.__cap && window.__cap.tick(16.67), !!window.meridian)').catch(() => false);
    if (ok) break;
    await sleep(40);
  }
  await sleep(500);   // fonts
  await evaluate(`document.querySelector('#menu .mbtn.primary').click(); true`);
  for (let k = 0; k < 30; k++) await evaluate('window.__cap.tick(16.67)');
  await evaluate(fs.readFileSync(path.join(here, 'director.js'), 'utf8') + '\n;window.__dirReady');
  if (only) await evaluate(`window.__dir.only = ${JSON.stringify(only.split(','))}; true`);
  console.log('booted in', ((Date.now() - t0) / 1000).toFixed(1), 's');

  let n = 0, cap = 0, lastShot = '';
  for (;;) {
    const r = await evaluate('window.__dir.advance()');
    if (r.done) break;
    if (r.shot !== lastShot) { lastShot = r.shot; console.log('shot', r.shot, JSON.stringify(await evaluate('window.__dir.state()'))); }
    if (!r.capture) continue;
    if (cap % every === 0) {
      const s = await send('Page.captureScreenshot', { format: 'jpeg', quality: 93, optimizeForSpeed: true });
      fs.writeFileSync(path.join(outDir, 'frames', `f${String(n).padStart(5, '0')}.jpg`), Buffer.from(s.result.data, 'base64'));
      n++;
    }
    cap++;
    if (cap % 60 === 0) console.log(`frame ${cap}  ${r.shot} t=${r.t}  ${((Date.now() - t0) / 1000).toFixed(0)}s`, JSON.stringify(await evaluate('window.__dir.state()')));
  }
  const times = await evaluate('JSON.stringify(window.__dir.times)');
  fs.writeFileSync(path.join(outDir, 'times.json'), times);
  console.log('captured', cap, 'frames, saved', n, 'in', ((Date.now() - t0) / 1000).toFixed(0), 's');
  if (wantAudio) {
    const info = await evaluate('window.__dir.renderAudio()', 600000);
    console.log('audio', JSON.stringify(info));
    const len = await evaluate('window.__dir.wav.length');
    let b64 = '';
    for (let o = 0; o < len; o += 4e6) b64 += await evaluate(`window.__dir.wav.slice(${o}, ${o + 4e6})`);
    fs.writeFileSync(path.join(outDir, 'audio.wav'), Buffer.from(b64, 'base64'));
    console.log('wrote audio.wav');
  }
} catch (e) { console.error('driver error', e); }
console.log('--- console ---\n' + logs.slice(0, 60).join('\n'));
try { ws?.close(); } catch {}
chrome.kill();
process.exit(0);
