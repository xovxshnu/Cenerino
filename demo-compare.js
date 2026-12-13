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

  async function play(kind) {
    await ensureLoaded();
    const other = kind === 'before' ? 'after' : 'before';
    const target = audio[kind];
    if (active === kind && !target.paused) { target.pause(); setIcons(); return; }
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
    target.play().then(setIcons).catch(() => setIcons());
  }

  for (const kind of ['before', 'after']) {
    buttons[kind].addEventListener('click', () => play(kind));
    audio[kind].addEventListener('timeupdate', () => paintProgress(kind));
    audio[kind].addEventListener('pause', setIcons);
    audio[kind].addEventListener('ended', () => { paintProgress(kind); setIcons(); });
    waves[kind]?.addEventListener('click', event => {
      const a = audio[kind], rect = waves[kind].getBoundingClientRect();
      const seek = () => { a.currentTime = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)) * a.duration; paintProgress(kind); };
      ensureLoaded().then(() => {
        if (a.readyState >= 1) seek(); else a.addEventListener('loadedmetadata', seek, { once: true });
        if (active !== kind || a.paused) play(kind);
      });
    });
  }
})();
