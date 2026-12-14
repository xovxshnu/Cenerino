/* Site chrome: mobile menu and the active nav link. */
(function () {
  const page = document.body.dataset.page;
  document.querySelectorAll(`[data-nav="${page}"]`).forEach(a => a.setAttribute('aria-current', 'page'));
  // Tools dropdown: click or tap to open; hover opens it on a mouse.
  const drop = document.querySelector('.nav-drop'), dropBtn = drop && drop.querySelector('.nav-drop-btn');
  if (drop && dropBtn) {
    const setDrop = open => { drop.classList.toggle('open', open); dropBtn.setAttribute('aria-expanded', String(open)); };
    const hover = window.matchMedia('(hover: hover) and (min-width: 769px)');
    let closeTimer;
    dropBtn.addEventListener('click', () => { const open = drop.classList.contains('open'); setDrop(hover.matches ? !open || Date.now() - openedAt < 400 : !open); });
    let openedAt = 0;
    new MutationObserver(() => { if (drop.classList.contains('open')) openedAt = Date.now(); }).observe(drop, { attributes: true, attributeFilter: ['class'] });
    drop.addEventListener('mouseenter', () => { if (hover.matches) { clearTimeout(closeTimer); setDrop(true); } });
    drop.addEventListener('mouseleave', () => { if (hover.matches) closeTimer = setTimeout(() => setDrop(false), 150); });
    document.addEventListener('click', e => { if (!drop.contains(e.target)) setDrop(false); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') { setDrop(false); } });
  }
  const toggle = document.querySelector('.nav-toggle'), nav = document.getElementById('siteNav');
  if (!toggle || !nav) return;
  const set = open => { toggle.setAttribute('aria-expanded', String(open)); document.body.classList.toggle('nav-open', open); };
  toggle.addEventListener('click', () => set(toggle.getAttribute('aria-expanded') !== 'true'));
  nav.addEventListener('click', e => { if (e.target.closest('a')) set(false); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') set(false); });
})();
