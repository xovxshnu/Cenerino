/* Site chrome: mobile menu and the active nav link. */
(function () {
  const page = document.body.dataset.page;
  document.querySelectorAll(`[data-nav="${page}"]`).forEach(a => a.setAttribute('aria-current', 'page'));
  const toggle = document.querySelector('.nav-toggle'), nav = document.getElementById('siteNav');
  if (!toggle || !nav) return;
  const set = open => { toggle.setAttribute('aria-expanded', String(open)); document.body.classList.toggle('nav-open', open); };
  toggle.addEventListener('click', () => set(toggle.getAttribute('aria-expanded') !== 'true'));
  nav.addEventListener('click', e => { if (e.target.closest('a')) set(false); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') set(false); });
})();
