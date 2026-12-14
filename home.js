/* Home: "How it works" roadmap. A marker drives along the road and lights each step. */
(function () {
  const road = document.querySelector('[data-road]');
  if (!road) return;
  const done = road.querySelector('.road-done');
  const car = road.querySelector('.road-car');
  const stops = [...road.querySelectorAll('.road-stop')];
  const steps = [...road.querySelectorAll('.road-step')];
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const total = done.getTotalLength();
  const W = 1200, H = 220, DRIVE = 4200, HOLD = 1800;

  // Where along the road each stop sits.
  const stopAt = stops.map(s => {
    const x = (parseFloat(s.style.getPropertyValue('--x')) / 100) * W;
    const y = (parseFloat(s.style.getPropertyValue('--y')) / 100) * H;
    let best = 0, bestD = Infinity;
    for (let l = 0; l <= total; l += 4) {
      const p = done.getPointAtLength(l), d = (p.x - x) ** 2 + (p.y - y) ** 2;
      if (d < bestD) { bestD = d; best = l; }
    }
    return best / total;
  });

  done.style.strokeDasharray = `${total} ${total}`;
  let raf = 0, t0 = 0, running = false;

  function paint(f) {
    done.style.strokeDashoffset = String(total * (1 - f));
    const p = done.getPointAtLength(total * f);
    car.style.left = `${(p.x / W) * 100}%`;
    car.style.top = `${(p.y / H) * 100}%`;
    road.style.setProperty('--progress', f.toFixed(3));
    stopAt.forEach((at, i) => {
      const on = f >= at - 0.005;
      stops[i].classList.toggle('on', on);
      steps[i].classList.toggle('on', on);
    });
  }

  function frame(now) {
    if (!t0) t0 = now;
    const t = (now - t0) % (DRIVE + HOLD);
    const x = Math.min(1, t / DRIVE);
    paint(x < 0.5 ? 2 * x * x : 1 - (-2 * x + 2) ** 2 / 2);
    raf = requestAnimationFrame(frame);
  }

  function start() {
    if (running) return;
    running = true;
    if (reduced.matches) { paint(1); return; }
    t0 = 0;
    raf = requestAnimationFrame(frame);
  }
  function stop() { running = false; cancelAnimationFrame(raf); }

  paint(0);
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(([e]) => (e.isIntersecting ? start() : stop()), { threshold: 0.35 }).observe(road);
  } else {
    start();
  }
  reduced.addEventListener('change', () => { stop(); start(); });
})();
