/* Version lock. The owner signs app-manifest.json (scripts/sign-manifest.js); this file checks it
   and replaces the screen with "Update required" when this build is older than minVersion.
   Plain script, no bundling: the app, the website and the tests all load it as is. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else { root.CenerinoVersionGate = api; api.start(); }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const MANIFEST_URL = 'https://xovxshnu.github.io/Cenerino/app-manifest.json';
  // Public half of the owner's key (ECDSA P-256, SPKI). It can check signatures, not make them.
  const PUBLIC_KEY = 'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEmhGPtdBfi9N2B7ESmWkpzAwFnL2bMZZiMeI65fPU8sT/MjxVtoONIDGZKj7/kK6n5Kx0xDp7sAvJsBe9pOIdhA==';
  const DAY = 86400000;
  const GRACE_MS = 7 * DAY;
  const RECHECK_MS = 6 * 3600000;
  const STATE_KEY = 'cenerino.versionGate.v1';
  const VERSION = /^\d{1,5}\.\d{1,5}\.\d{1,5}$/;

  function compareVersions(a, b) {
    if (!VERSION.test(a) || !VERSION.test(b)) throw new Error(`Invalid version: ${a} / ${b}`);
    const x = a.split('.').map(Number), y = b.split('.').map(Number);
    for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
    return 0;
  }

  const bytes = base64 => Uint8Array.from(atob(base64), c => c.charCodeAt(0));

  // Returns the manifest only if the signature is valid and every field is sane; throws otherwise.
  async function verifyManifest(envelope, publicKey = PUBLIC_KEY) {
    if (typeof envelope?.payload !== 'string' || typeof envelope?.signature !== 'string') throw new Error('Manifest is malformed');
    const subtle = globalThis.crypto?.subtle;
    if (!subtle) throw new Error('Signature checks are unavailable here');
    const key = await subtle.importKey('spki', bytes(publicKey), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    const ok = await subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, bytes(envelope.signature), new TextEncoder().encode(envelope.payload));
    if (!ok) throw new Error('Manifest signature is not valid');
    const m = JSON.parse(envelope.payload);
    if (!VERSION.test(m.minVersion) || !VERSION.test(m.latestVersion) || compareVersions(m.minVersion, m.latestVersion) > 0) throw new Error('Manifest versions are not valid');
    if (!Number.isFinite(m.issuedAt) || !/^https:\/\//.test(m.apkUrl)) throw new Error('Manifest fields are not valid');
    return m;
  }

  // Record a successful check. An older signed manifest cannot replace a newer one, so replaying
  // an old file does not lift a lock.
  function applyManifest(state, manifest, now) {
    if (state.manifest && manifest.issuedAt < state.manifest.issuedAt) return state;
    return { ...state, manifest, lastCheck: now, maxSeen: now };
  }

  // Start the clock on first launch, and remember the latest time seen so that setting the phone's
  // clock back does not extend the offline period.
  function touch(state, now) {
    return { ...state, firstSeen: state.firstSeen ?? now, maxSeen: Math.max(state.maxSeen ?? now, now) };
  }

  // 'ok', 'update' (too old) or 'offline' (no valid check for 7 days; Android app only).
  function decide(state, { version, platform, now }) {
    if (state.manifest && compareVersions(version, state.manifest.minVersion) < 0) return 'update';
    if (platform !== 'android') return 'ok';
    const since = state.lastCheck ?? state.firstSeen ?? now;
    return Math.max(now, state.maxSeen ?? now) - since > GRACE_MS ? 'offline' : 'ok';
  }

  function start() {
    const { version, platform } = document.documentElement.dataset;
    if (!VERSION.test(version || '')) return; // unbuilt source page (local development)
    let state = {};
    try { state = JSON.parse(localStorage.getItem(STATE_KEY)) || {}; } catch { /* start fresh */ }
    const save = next => { state = next; try { localStorage.setItem(STATE_KEY, JSON.stringify(state)); } catch { /* storage unavailable */ } };
    let screen = null, checking = false, lastTry = 0;

    // Never interrupt a recording or an enhancement; the next check catches it.
    const busy = () => !!document.querySelector('#recordBtn.recording, #processing:not(.hidden)');

    function render(verdict) {
      if (verdict === 'ok') {
        if (!screen) return;
        screen.remove(); screen = null;
        for (const el of document.body.children) el.inert = false;
        return;
      }
      if (!screen && busy()) return;
      if (!screen) {
        document.querySelectorAll('audio, video').forEach(el => el.pause());
        screen = document.createElement('div');
        screen.className = 'version-gate';
        screen.setAttribute('role', 'alertdialog');
        screen.setAttribute('aria-modal', 'true');
        screen.setAttribute('aria-labelledby', 'versionGateTitle');
        screen.innerHTML = '<div class="version-gate-card"><h1 id="versionGateTitle"></h1><p data-text></p><a class="btn btn-primary btn-lg btn-block" data-get target="_blank" rel="noopener">Download the new version</a><button class="btn btn-secondary btn-lg btn-block" data-retry type="button"></button><p class="version-gate-note" data-note role="status"></p></div>';
        document.body.append(screen);
        for (const el of document.body.children) if (el !== screen) el.inert = true;
        screen.querySelector('[data-retry]').addEventListener('click', () => (platform === 'android' ? check(true) : location.reload()));
      }
      const get = screen.querySelector('[data-get]'), retry = screen.querySelector('[data-retry]');
      const android = platform === 'android', update = verdict === 'update';
      screen.dataset.reason = verdict;
      screen.querySelector('h1').textContent = update ? 'Update required' : 'Connect to the internet';
      screen.querySelector('[data-text]').textContent = !update
        ? 'Cenerino checks for a required update at least once every 7 days. Connect once and you can carry on offline.'
        : android
          ? `This version (${version}) no longer works. Download version ${state.manifest.latestVersion} and install it over this one. Do not uninstall first, so your clips stay on this phone.`
          : 'This page is out of date. Reload it to get the current version.';
      get.hidden = !(update && android);
      if (!get.hidden) get.href = state.manifest.apkUrl;
      retry.textContent = android ? 'Check again' : 'Reload';
      (get.hidden ? retry : get).focus();
    }

    const evaluate = () => { save(touch(state, Date.now())); render(decide(state, { version, platform, now: Date.now() })); };

    async function check(manual = false) {
      if (checking || (!manual && Date.now() - lastTry < 60000)) return;
      checking = true; lastTry = Date.now();
      const note = text => { const el = screen?.querySelector('[data-note]'); if (el) el.textContent = text; };
      note(manual ? 'Checking…' : '');
      const abort = new AbortController(), timer = setTimeout(() => abort.abort(), 15000);
      let failed = false;
      try {
        const response = await fetch(MANIFEST_URL, { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', signal: abort.signal });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        save(applyManifest(state, await verifyManifest(await response.json()), Date.now()));
      } catch (error) {
        failed = true;
        console.info('[Cenerino] Version check did not complete:', error.message);
      } finally { clearTimeout(timer); checking = false; }
      evaluate();
      if (manual) note(failed ? 'Could not check. Connect to the internet and try again.' : '');
    }

    const recheck = () => { evaluate(); if (screen || Date.now() - (state.lastCheck || 0) > RECHECK_MS) check(); };
    evaluate();
    check();
    window.addEventListener('online', recheck);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) recheck(); });
    setInterval(recheck, 5 * 60000);
  }

  return { MANIFEST_URL, PUBLIC_KEY, GRACE_MS, compareVersions, verifyManifest, applyManifest, touch, decide, start };
});
