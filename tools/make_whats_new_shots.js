#!/usr/bin/env node
// Takes the screenshots used on whats-new.html with headless Chrome.
// Needs www-android/ and www/ built, and Chrome at /usr/bin/google-chrome.
// Usage: node tools/make_whats_new_shots.js
'use strict';
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.join(__dirname, '..');
const outDir = path.join(root, 'assets', 'whats-new');
const sleep = ms => new Promise(r => setTimeout(r, ms));

function serve(dir, port) {
  return spawn('python3', ['-m', 'http.server', String(port), '--bind', '127.0.0.1', '--directory', dir], { stdio: 'ignore' });
}

async function connect(port) {
  for (let i = 0; i < 50; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' });
      if (res.ok) return (await res.json()).webSocketDebuggerUrl;
    } catch {}
    await sleep(200);
  }
  throw new Error('Chrome did not start');
}

function client(url) {
  const ws = new WebSocket(url);
  let id = 0;
  const waiting = new Map();
  ws.onmessage = e => {
    const msg = JSON.parse(e.data);
    if (msg.id && waiting.has(msg.id)) {
      const { resolve, reject } = waiting.get(msg.id);
      waiting.delete(msg.id);
      msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
    }
  };
  const ready = new Promise(r => (ws.onopen = r));
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const n = ++id;
    waiting.set(n, { resolve, reject });
    ws.send(JSON.stringify({ id: n, method, params }));
  });
  return { ready, send, close: () => ws.close() };
}

async function main() {
  fs.mkdirSync(outDir, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cenerino-shots-'));
  // Demo clips with friendly names for the Library.
  const clips = ['Market walk.mp3', 'Beach vlog.mp3', 'Street interview.mp3'].map(name => {
    const p = path.join(tmp, name);
    fs.copyFileSync(path.join(root, 'assets/demo/before.mp3'), p);
    return p;
  });

  const app = serve(path.join(root, 'www-android'), 8131);
  const site = serve(path.join(root, 'www'), 8132);
  const chrome = spawn('/usr/bin/google-chrome', [
    '--headless=new', '--remote-debugging-port=9339', `--user-data-dir=${path.join(tmp, 'profile')}`,
    '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required',
    '--no-first-run', '--hide-scrollbars', 'about:blank',
  ], { stdio: 'ignore' });

  try {
    const c = client(await connect(9339));
    await c.ready;
    await c.send('Page.enable');
    await c.send('Runtime.enable');
    const js = async expr => (await c.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result.value;
    const phone = () => c.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
    const shot = async (name, clip) => {
      await sleep(500);
      const { data } = await c.send('Page.captureScreenshot', { format: 'webp', quality: 86, ...(clip ? { clip: { ...clip, scale: 1 } } : {}) });
      fs.writeFileSync(path.join(outDir, `${name}.webp`), Buffer.from(data, 'base64'));
      console.log('saved', name);
    };
    const go = async url => { await c.send('Page.navigate', { url }); await sleep(2500); };
    const tap = async sel => js(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; el.click(); return true; })()`);

    // App
    await phone();
    await go('http://127.0.0.1:8131/');
    await js(`localStorage.setItem('cenerino.onboarded.v1', '1')`);
    await go('http://127.0.0.1:8131/');
    const { root: doc } = await c.send('DOM.getDocument');
    for (const file of clips) {
      const { nodeId } = await c.send('DOM.querySelector', { nodeId: doc.nodeId, selector: '#fileInput' });
      await c.send('DOM.setFileInputFiles', { nodeId, files: [file] });
      await sleep(3000);
      await tap('#enhanceBtn');
      for (let i = 0; i < 60 && !(await js(`!document.getElementById('results').classList.contains('hidden') && document.getElementById('processing').classList.contains('hidden')`)); i++) await sleep(500);
      await sleep(1500);
    }
    await shot('enhance');

    await js(`document.querySelectorAll('audio, video').forEach(m => m.pause())`);
    await js(`CenerinoNav.show('studio')`);
    await sleep(800);
    await shot('studio');

    await tap('#recordBtn');
    await sleep(4200);
    await shot('recorder');
    await tap('#stopRecordBtn');
    await sleep(6000);

    await js(`CenerinoNav.show('studio')`);
    await sleep(600);
    await tap('#recentList [data-menu]');
    await sleep(500);
    await tap('#clipMenu [data-clip-action=edit]');
    await sleep(2000);
    await js(`(() => { const s = document.getElementById('trimStart'), e = document.getElementById('trimEnd'); s.value = '1.6'; e.value = '6.4'; s.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('input', { bubbles: true })); s.dispatchEvent(new Event('change', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await sleep(600);
    await shot('editor');

    await js(`CenerinoNav.show('library')`);
    await sleep(800);
    await tap('#libraryList [data-fav]');
    await sleep(600);
    await shot('library');

    // Long-press the second row to start selection.
    const box = await js(`(() => { const r = document.querySelectorAll('#libraryList .track')[1].getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    await c.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x, y: box.y }] });
    await sleep(700);
    await c.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await sleep(600);
    await shot('select');
    await tap('#librarySelectToggle');
    await sleep(400);

    await tap('#libraryFilterBtn');
    await sleep(500);
    await js(`(() => { for (const v of ['enhanced', 'favorite']) { const i = document.querySelector('#filterSheet input[value=' + v + ']'); if (i && !i.checked) i.click(); } })()`);
    await shot('filter');

    // Website
    await c.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
    await go('http://127.0.0.1:8132/index.html');
    await tap('.nav-drop-btn');
    await sleep(500);
    await shot('website-tools', { x: 0, y: 0, width: 1440, height: 560 });
    c.close();
  } finally {
    chrome.kill();
    app.kill();
    site.kill();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

main().catch(err => { console.error(err); process.exit(1); });
