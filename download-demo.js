/* Download page: a looping phone demo. Open the app, record, enhance, save. */
(function () {
  const root = document.querySelector('.pd');
  if (!root) return;
  const scenes = [...root.querySelectorAll('.pd-scene')];
  const steps = [...root.querySelectorAll('.pd-steps li')];
  const timer = document.getElementById('pdTimer');
  const live = document.getElementById('pdLiveWave');
  const stage = document.getElementById('pdStage');
  const progress = document.getElementById('pdProgress');
  const before = document.getElementById('pdBefore');
  const after = document.getElementById('pdAfter');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const BARS = 34;

  const bars = (box, n) => Array.from({ length: n }, () => box.appendChild(document.createElement('i')));
  const liveBars = bars(live, BARS);

  // A made-up voice: three words with pauses, used for the before/after waveforms.
  const voice = i => {
    const t = i / (BARS - 1);
    const word = (c, w) => Math.max(0, 1 - Math.abs(t - c) / w);
    return Math.min(1, 1.25 * Math.max(word(0.2, 0.11), word(0.5, 0.13), word(0.8, 0.1)) * (0.65 + 0.35 * Math.abs(Math.sin(i * 1.7))));
  };
  bars(before, BARS).forEach((b, i) => { b.style.height = `${Math.round(18 + 82 * Math.max(voice(i), 0.32 + 0.28 * Math.abs(Math.sin(i * 2.3))))}%`; });
  bars(after, BARS).forEach((b, i) => { b.style.height = `${Math.round(6 + 94 * voice(i))}%`; });

  // Timeline: [scene, milliseconds].
  const plan = [['open', 1500], ['home', 2300], ['record', 4300], ['enhance', 3200], ['save', 4200]];
  const stepOf = { open: 'open', home: 'open', record: 'record', enhance: 'enhance', save: 'save' };
  let timers = [];
  const later = (fn, ms) => timers.push(setTimeout(fn, ms));
  const clear = () => { timers.forEach(clearTimeout); timers = []; };

  function show(name) {
    scenes.forEach(s => s.classList.toggle('on', s.dataset.scene === name));
    steps.forEach(s => s.classList.toggle('on', s.dataset.step === stepOf[name]));
    root.dataset.scene = name;
  }

  let wave;
  function runRecord(ms) {
    const startAt = performance.now();
    let phase = 0;
    clearInterval(wave);
    wave = setInterval(() => {
      const secs = Math.floor((performance.now() - startAt) / 1000);
      timer.textContent = `00:0${Math.min(secs, 9)}`;
      phase += 0.55;
      liveBars.forEach((b, i) => {
        const talk = 0.5 + 0.5 * Math.sin(phase + i * 0.45) * Math.sin(phase * 0.37 + i * 0.12);
        b.style.height = `${Math.round(10 + 85 * Math.abs(talk) * (0.55 + 0.45 * Math.random()))}%`;
      });
    }, 110);
    later(() => clearInterval(wave), ms);
  }

  function runEnhance(ms) {
    const labels = ['Removing wind', 'Cleaning your voice', 'Balancing loudness'];
    progress.style.transition = 'none';
    progress.style.width = '0%';
    stage.textContent = labels[0];
    requestAnimationFrame(() => requestAnimationFrame(() => {
      progress.style.transition = `width ${ms - 300}ms linear`;
      progress.style.width = '100%';
    }));
    labels.forEach((label, i) => later(() => (stage.textContent = label), (i * (ms - 300)) / labels.length));
  }

  function loop() {
    clear();
    let at = 0;
    for (const [name, ms] of plan) {
      later(() => {
        root.classList.remove('tap');
        show(name);
        if (name === 'record') { timer.textContent = '00:00'; runRecord(ms); }
        if (name === 'enhance') runEnhance(ms);
        // The finger tap near the end of home, record and save.
        if (name === 'home' || name === 'record' || name === 'save') later(() => root.classList.add('tap'), ms - (name === 'save' ? 2400 : 700));
      }, at);
      at += ms;
    }
    later(loop, at);
  }

  function start() {
    clear();
    clearInterval(wave);
    if (reduced.matches) { root.classList.remove('tap'); show('save'); return; }
    loop();
  }

  // Run only while the phone is on screen.
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(([e]) => {
      if (e.isIntersecting) { if (!timers.length) start(); }
      else { clear(); clearInterval(wave); }
    }).observe(root);
  } else {
    start();
  }
  reduced.addEventListener('change', start);
})();
