/* "Hear the Difference": plays the bundled original/enhanced sample and draws its real waveform. */
(function () {
  const box = document.getElementById('comparison');
  if (!box) return;
  const audio = { before: document.getElementById('demoBefore'), after: document.getElementById('demoAfter') };
  const buttons = { before: box.querySelector('[data-demo="before"]'), after: box.querySelector('[data-demo="after"]') };
  const waves = { before: box.querySelector('[data-demo-wave="before"]'), after: box.querySelector('[data-demo-wave="after"]') };
  if (!audio.before || !audio.after || !buttons.before || !buttons.after) return;
  let active = null;

  function drawBars(kind, peaks) {
    const wave = waves[kind];
    if (!wave || !Array.isArray(peaks)) return;
    wave.classList.add('has-peaks');
    wave.replaceChildren(...peaks.map(p => {
      const bar = document.createElement('span');
      bar.style.height = `${Math.max(6, Math.round(Math.sqrt(p) * 100))}%`;
      return bar;
    }));
  }

  fetch('assets/demo/demo.json').then(r => (r.ok ? r.json() : null)).then(meta => {
    if (!meta) return;
    drawBars('before', meta.peaks?.before);
    drawBars('after', meta.peaks?.after);
  }).catch(() => {});

  function paintProgress(kind) {
    const wave = waves[kind], a = audio[kind];
    if (!wave || !wave.classList.contains('has-peaks')) return;
    const bars = wave.children, done = a.duration ? a.currentTime / a.duration : 0;
    for (let i = 0; i < bars.length; i++) bars[i].classList.toggle('played', (i + 0.5) / bars.length <= done);
  }

  function setIcons() {
    for (const kind of ['before', 'after']) {
      const playing = active === kind && !audio[kind].paused;
      buttons[kind].innerHTML = `<svg class="icon" aria-hidden="true"><use href="assets/icons.svg#${playing ? 'pause' : 'play'}"/></svg>`;
      buttons[kind].setAttribute('aria-label', `${playing ? 'Pause' : 'Play'} ${kind === 'before' ? 'original' : 'enhanced'} sample`);
      box.classList.toggle(`demo-${kind}-playing`, playing);
    }
  }

  // Load both clips fully as blobs so seeking works on any server (A/B switching needs it).
  let loading = null;
  function ensureLoaded() {
    if (!loading) {
      loading = Promise.all(['before', 'after'].map(kind =>
        fetch(audio[kind].getAttribute('src')).then(r => { if (!r.ok) throw new Error(r.status); return r.blob(); })
          .then(blob => { audio[kind].src = URL.createObjectURL(blob); audio[kind].load(); })
      )).catch(() => {});
    }
    return loading;
  }

  async function play(kind, toggle = true) {
    await ensureLoaded();
    const other = kind === 'before' ? 'after' : 'before';
    const target = audio[kind];
    if (active === kind && !target.paused) { if (toggle) { target.pause(); setIcons(); } return; }
    // A/B switching: continue the other version from the same position.
    if (active === other) {
      const t = audio[other].currentTime;
      audio[other].pause();
      if (Number.isFinite(t) && !audio[other].ended) {
        if (target.readyState >= 1) target.currentTime = t;
        else target.addEventListener('loadedmetadata', () => { target.currentTime = t; }, { once: true });
      }
    }
    if (target.ended) target.currentTime = 0;
    active = kind;
    return target.play().then(() => { setIcons(); return true; }).catch(() => { setIcons(); return false; });
  }

  // Auto mode: plays by itself (muted until the visitor taps anywhere, as browsers require)
  // and switches between Before and After every few seconds at the same spot. Stop ends it.
  const SWITCH_MS = 3500;
  const statusEl = document.getElementById('demoStatus');
  const soundBtn = document.getElementById('demoSound');
  const stopBtn = document.getElementById('demoStop');
  let auto = false, stopped = false, manual = false, unlocked = false, switchTimer = 0, inView = false;
  const label = kind => (kind === 'after' ? 'After · Cenerino' : 'Before · original');

  function setMuted(muted) {
    audio.before.muted = muted;
    audio.after.muted = muted;
    if (soundBtn) soundBtn.hidden = !muted || !auto;
  }
  function refresh() {
    const playing = active && !audio[active].paused;
    box.classList.toggle('is-auto', auto && playing);
    box.dataset.live = playing ? active : '';
    if (statusEl) statusEl.textContent = playing ? `Playing ${label(active)}` : stopped ? 'Stopped' : 'Paused';
    if (stopBtn) {
      stopBtn.querySelector('span').textContent = playing ? 'Stop' : 'Play demo';
      stopBtn.querySelector('use').setAttribute('href', `assets/icons.svg#${playing ? 'stop' : 'play'}`);
    }
    if (soundBtn) soundBtn.hidden = !(auto && playing && audio.before.muted);
  }
  function clearSwitch() { clearInterval(switchTimer); switchTimer = 0; }
  async function startAuto(fromStart) {
    stopped = false;
    auto = true;
    setMuted(!unlocked);
    await ensureLoaded();
    if (fromStart || !active) { audio.before.currentTime = 0; audio.after.currentTime = 0; active = null; }
    let ok = await play(active || 'before', false);
    // Sound was refused: fall back to playing muted, which browsers allow.
    if (!ok && !audio.before.muted) { unlocked = false; setMuted(true); ok = await play(active || 'before', false); }
    if (!ok) { auto = false; if (statusEl) statusEl.textContent = 'Press play to listen'; refresh(); return; }
    clearSwitch();
    switchTimer = setInterval(() => { if (auto) play(active === 'before' ? 'after' : 'before', false).then(refresh); }, SWITCH_MS);
    refresh();
  }
  function pauseAll() { audio.before.pause(); audio.after.pause(); }
  function stopAuto() { auto = false; stopped = true; clearSwitch(); pauseAll(); refresh(); }

  stopBtn?.addEventListener('click', () => {
    if (active && !audio[active].paused) stopAuto();
    else { unlocked = true; manual = false; startAuto(Boolean(active && audio[active].ended)); }
  });
  soundBtn?.addEventListener('click', () => { unlocked = true; setMuted(false); refresh(); });
  // The first real tap or key press on the page turns the sound on. A scroll or swipe does not
  // count for the browser, so wait until it reports user activation.
  const activated = () => !navigator.userActivation || navigator.userActivation.hasBeenActive;
  const unlock = () => {
    if (!activated()) return;
    unlocked = true;
    if (auto) setMuted(false);
    refresh();
    for (const type of ['click', 'keydown', 'pointerup']) document.removeEventListener(type, unlock, true);
  };
  for (const type of ['click', 'keydown', 'pointerup']) document.addEventListener(type, unlock, true);

  for (const kind of ['before', 'after']) {
    audio[kind].addEventListener('play', refresh);
    audio[kind].addEventListener('pause', refresh);
    audio[kind].addEventListener('ended', () => {
      if (auto) { audio.before.currentTime = 0; audio.after.currentTime = 0; active = null; play('before', false).then(refresh); }
    });
  }

  // Run while the card is on screen; pause when scrolled away.
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(([e]) => {
      inView = e.isIntersecting;
      if (inView && !stopped && !manual && !auto) startAuto(false);
      else if (!inView && auto) { auto = false; clearSwitch(); pauseAll(); refresh(); }
    }, { threshold: 0.4 }).observe(box);
  }

  for (const kind of ['before', 'after']) {
    // Choosing a version yourself turns auto mode off and turns the sound on.
    buttons[kind].addEventListener('click', () => { auto = false; manual = true; clearSwitch(); unlocked = true; setMuted(false); play(kind).then(refresh); });
    audio[kind].addEventListener('timeupdate', () => paintProgress(kind));
    audio[kind].addEventListener('pause', setIcons);
    audio[kind].addEventListener('ended', () => { paintProgress(kind); setIcons(); });
    waves[kind]?.addEventListener('click', event => {
      const a = audio[kind], rect = waves[kind].getBoundingClientRect();
      const seek = () => { a.currentTime = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)) * a.duration; paintProgress(kind); };
      auto = false; manual = true; clearSwitch(); unlocked = true; setMuted(false);
      ensureLoaded().then(() => {
        if (a.readyState >= 1) seek(); else a.addEventListener('loadedmetadata', seek, { once: true });
        if (active !== kind || a.paused) play(kind);
      });
    });
  }
})();
