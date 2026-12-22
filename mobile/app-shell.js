/* Native-feel shell for the Android app: status bar, back button, haptics, toasts, sheets,
   onboarding and settings. Bundled by scripts/build-android-www.js. Audio logic stays in app.js. */
import { Capacitor } from '@capacitor/core';
import { App } from '@capacitor/app';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';
import { StatusBar, Style } from '@capacitor/status-bar';

(function () {
  const $ = id => document.getElementById(id);
  const native = Capacitor.isNativePlatform();
  const SETTINGS_KEY = 'cenerino.settings.v1';
  const ONBOARD_KEY = 'cenerino.onboarded.v1';
  const defaults = { engine: 'dfn3', loudness: -16, evenLevel: true, softVoice: false, autoEnhance: false, haptics: true };
  const load = () => { try { return { ...defaults, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') }; } catch { return { ...defaults }; } };
  let settings = load();
  let applying = false;
  const save = () => localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));

  /* Status bar: dark content area under a dark bar. */
  if (native) {
    StatusBar.setStyle({ style: Style.Dark }).catch(() => {});
    StatusBar.setBackgroundColor({ color: '#080c1a' }).catch(() => {});
  }

  /* Haptics */
  const buzz = (kind = 'light') => {
    if (!native || !settings.haptics) return;
    if (kind === 'success') Haptics.notification({ type: NotificationType.Success }).catch(() => {});
    else if (kind === 'error') Haptics.notification({ type: NotificationType.Error }).catch(() => {});
    else Haptics.impact({ style: kind === 'medium' ? ImpactStyle.Medium : ImpactStyle.Light }).catch(() => {});
  };

  window.CenerinoBuzz = buzz;

  /* Toasts replace alert() and the library status line. */
  const region = $('toastRegion');
  let lastToast = { text: '', at: 0 };
  function toast(message, { error = false, ms } = {}) {
    if (!message) return;
    const now = Date.now();
    if (String(message) === lastToast.text && now - lastToast.at < 2500) return;
    lastToast = { text: String(message), at: now };
    const el = document.createElement('div');
    el.className = `toast${error ? ' error' : ''}`;
    el.setAttribute('role', error ? 'alert' : 'status');
    el.innerHTML = `<svg class="icon" aria-hidden="true"><use href="assets/icons.svg#${error ? 'alert' : 'circle-check'}"/></svg><span></span>`;
    el.querySelector('span').textContent = String(message);
    region.append(el);
    while (region.children.length > 3) region.firstElementChild.remove();
    setTimeout(() => el.remove(), ms || (error ? 6500 : 3200));
    if (error) buzz('error');
  }
  window.CenerinoToast = toast;
  window.alert = message => toast(message, { error: /fail|could not|unavailable|error|first/i.test(String(message)) });
  const status = $('libraryStatus');
  new MutationObserver(() => {
    const text = status.textContent.trim();
    // Routine autosaves to the Library are silent.
    if (text && !/^Saved privately/.test(text)) toast(text, { error: /fail|could not|unavailable|choose/i.test(text) });
  }).observe(status, { childList: true, characterData: true, subtree: true });
  const notice = $('saveNotice');
  new MutationObserver(() => {
    if (notice.classList.contains('hidden') || !notice.textContent.trim()) return;
    const error = notice.classList.contains('error');
    toast(notice.textContent.trim(), { error });
    if (!error) buzz('success');
    notice.classList.add('hidden');
  }).observe(notice, { attributes: true, childList: true, characterData: true, subtree: true });

  /* App bar follows the current screen. */
  const tabs = { studio: 'studio', enhance: 'studio', library: 'library', edit: 'edit', settings: null };
  function onScreen(name) {
    const screen = document.querySelector(`.app-screen[data-screen="${name}"]`);
    const home = name === 'studio';
    $('appBarTitle').textContent = screen?.dataset.title || 'Cenerino';
    $('appBarTitle').classList.toggle('hidden', home);
    $('appBack').classList.toggle('hidden', !screen?.dataset.back);
    $('appBarMark').classList.toggle('hidden', !home);
    $('appSettings').classList.toggle('hidden', name === 'settings');
    document.body.dataset.screen = name;
    document.querySelectorAll('.tab').forEach(tab => tab.classList.toggle('active', tab.dataset.go === tabs[name]));
  }
  window.addEventListener('cenerino:screen', event => onScreen(event.detail.name));
  $('appBack').addEventListener('click', () => {
    const current = window.CenerinoNav?.current();
    window.CenerinoNav?.show(document.querySelector(`.app-screen[data-screen="${current}"]`)?.dataset.back || 'studio');
  });
  onScreen(window.CenerinoNav?.current() || 'studio');

  /* Bottom sheets */
  const openSheet = sheet => { sheet.classList.remove('hidden'); requestAnimationFrame(() => sheet.classList.add('open')); };
  const closeSheet = sheet => { sheet.classList.remove('open'); setTimeout(() => sheet.classList.add('hidden'), 200); };
  window.CenerinoSheet = { open: openSheet, close: closeSheet };
  document.querySelectorAll('[data-sheet]').forEach(sheet => {
    sheet.addEventListener('click', event => { if (event.target === sheet || event.target.closest('[data-close-sheet]')) closeSheet(sheet); });
  });
  $('openAdvanced').addEventListener('click', () => openSheet($('advancedSheet')));
  const summarize = () => {
    const loud = Number($('loudnessSlider').value);
    $('advancedSummary').textContent = `${$('noiseReductionSlider').value}% · ${$('voiceClaritySlider').value}% · ${loud < 0 ? '−' + Math.abs(loud) : loud}`;
  };
  ['noiseReductionSlider', 'voiceClaritySlider', 'loudnessSlider'].forEach(id => $(id).addEventListener('input', summarize));
  ['evenLevelToggle', 'softVoiceToggle'].forEach(id => $(id).addEventListener('change', () => buzz()));
  document.querySelectorAll('.engine').forEach(button => button.addEventListener('click', () => { if (!applying) buzz(); }));

  /* Android back button: sheet > dialog > onboarding > previous screen > exit. */
  if (native) {
    App.addListener('backButton', () => {
      const sheet = document.querySelector('[data-sheet].open');
      if (sheet) return closeSheet(sheet);
      if (window.CenerinoLibrary?.handleBack()) return;
      if (!$('onboarding').classList.contains('hidden')) return finishOnboarding();
      if (document.body.classList.contains('nav-recording')) return;
      const current = window.CenerinoNav?.current();
      if (current && current !== 'studio') return window.CenerinoNav.show(current === 'enhance' ? 'studio' : 'studio');
      App.minimizeApp().catch(() => App.exitApp());
    });
    App.getInfo().then(info => { $('appVersion').textContent = `Cenerino ${info.version} (${info.build})`; }).catch(() => {});
  }

  /* Recording: haptics, a recording state on the body, and optional auto-enhance. */
  const recordBtn = $('recordBtn');
  let autoEnhanceNext = false;
  new MutationObserver(() => {
    const recording = recordBtn.classList.contains('recording');
    document.body.classList.toggle('nav-recording', recording && !recordBtn.classList.contains('paused'));
    document.body.classList.toggle('is-recording', recording);
  }).observe(recordBtn, { attributes: true, attributeFilter: ['class'] });
  recordBtn.addEventListener('click', () => {
    const wasRecording = recordBtn.classList.contains('recording');
    buzz('medium');
    if (wasRecording) autoEnhanceNext = settings.autoEnhance;
  }, true);
  $('stopRecordBtn').addEventListener('click', () => { buzz('medium'); autoEnhanceNext = settings.autoEnhance; }, true);
  window.addEventListener('cenerino:clip', event => {
    if (!autoEnhanceNext || !event.detail?.originalBlob || event.detail.enhancedBlob) return;
    autoEnhanceNext = false;
    setTimeout(() => $('enhanceBtn').click(), 250);
  });

  /* Enhancement finished: success haptic and keep the result in view. */
  new MutationObserver(() => {
    if (!$('results').classList.contains('hidden')) { buzz('success'); $('results').scrollIntoView({ behavior: 'smooth', block: 'start' }); }
  }).observe($('results'), { attributes: true, attributeFilter: ['class'] });
  new MutationObserver(() => {
    document.body.classList.toggle('is-processing', !$('processing').classList.contains('hidden'));
  }).observe($('processing'), { attributes: true, attributeFilter: ['class'] });

  /* Editor tools: one panel at a time. */
  document.querySelectorAll('.tool-tab').forEach(tab => tab.addEventListener('click', () => {
    document.querySelectorAll('.tool-tab').forEach(t => { const on = t === tab; t.classList.toggle('active', on); t.setAttribute('aria-selected', String(on)); });
    document.querySelectorAll('.tool-panel').forEach(panel => panel.classList.toggle('hidden', panel.dataset.panel !== tab.dataset.tool));
    buzz();
  }));

  /* Settings */
  function applyDefaults() {
    applying = true;
    $('noiseReductionSlider').value = '100';
    $('noiseReductionSlider').dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector(`.engine[data-engine="${settings.engine}"]`)?.click();
    const loud = $('loudnessSlider');
    loud.value = String(settings.loudness);
    loud.dispatchEvent(new Event('input', { bubbles: true }));
    $('evenLevelToggle').checked = settings.evenLevel;
    $('softVoiceToggle').checked = settings.softVoice;
    summarize();
    applying = false;
  }
  $('setDefaultEngine').value = settings.engine;
  $('setDefaultLoudness').value = String(settings.loudness);
  $('setEvenLevel').checked = settings.evenLevel;
  $('setSoftVoice').checked = settings.softVoice;
  $('setAutoEnhance').checked = settings.autoEnhance;
  $('setHaptics').checked = settings.haptics;
  const bind = (id, key, read) => $(id).addEventListener('change', () => {
    settings[key] = read($(id));
    save();
    if (key !== 'autoEnhance' && key !== 'haptics') applyDefaults();
    toast('Saved');
  });
  bind('setDefaultEngine', 'engine', el => el.value);
  bind('setDefaultLoudness', 'loudness', el => Number(el.value));
  bind('setEvenLevel', 'evenLevel', el => el.checked);
  bind('setSoftVoice', 'softVoice', el => el.checked);
  bind('setAutoEnhance', 'autoEnhance', el => el.checked);
  bind('setHaptics', 'haptics', el => el.checked);
  applyDefaults();
  // New clips start from the saved defaults, not whatever the last clip used.
  window.addEventListener('cenerino:clip', event => { if (event.detail?.originalBlob && !event.detail.enhancedBlob && !event.detail.id) applyDefaults(); });
  if (navigator.storage?.estimate) navigator.storage.estimate().then(({ usage }) => { if (usage > 1048576) $('libraryUsage').textContent = `${(usage / 1048576).toFixed(0)} MB on this phone`; }).catch(() => {});

  /* Save folder: Android's own folder picker. Other platforms use their normal downloads. */
  const showFolder = info => {
    const chosen = Boolean(info?.chosen);
    $('saveFolderName').textContent = !chosen ? 'Documents' : info.available ? info.name : `${info.name} is missing. Using Documents.`;
    $('saveFolderReset').classList.toggle('hidden', !chosen);
  };
  if (native) {
    let folder = null;
    const refreshFolder = () => folder?.get().then(showFolder).catch(() => {});
    nativeSaveReady.then(save => { folder = save.folder; refreshFolder(); }).catch(() => {}); // from app.js
    window.addEventListener('cenerino:screen', event => { if (event.detail.name === 'settings') refreshFolder(); });
    $('saveFolderRow').addEventListener('click', async () => {
      try {
        const info = await folder?.pick();
        if (!info) return;
        showFolder(info);
        if (!info.cancelled) toast(`Saving to ${info.name}`);
      } catch (error) { toast(error.message || String(error), { error: true }); }
    });
    $('saveFolderReset').addEventListener('click', async () => {
      try { showFolder(await folder.clear()); toast('Saving to Documents'); } catch (error) { toast(error.message || String(error), { error: true }); }
    });
  } else $('saveFolderRow').classList.add('hidden');

  /* Opening: tap to skip. CSS hides it even if this script never runs. */
  $('opening').addEventListener('pointerdown', () => $('opening').remove());
  $('opening').addEventListener('animationend', event => { if (event.target === $('opening')) $('opening').remove(); });

  /* Onboarding */
  const track = $('onboardTrack'), dots = [...$('onboardDots').children];
  let slide = 0;
  function goSlide(index) {
    slide = Math.max(0, Math.min(2, index));
    track.style.transform = `translateX(${-slide * 100}%)`;
    dots.forEach((dot, i) => dot.classList.toggle('active', i === slide));
    [...track.children].forEach((el, i) => el.classList.toggle('active', i === slide)); // only the visible slide animates
    $('onboardNext').textContent = slide === 2 ? 'Get started' : 'Next';
  }
  function finishOnboarding() {
    localStorage.setItem(ONBOARD_KEY, '1');
    $('onboarding').classList.add('closing');
    setTimeout(() => $('onboarding').classList.add('hidden'), 220);
  }
  $('onboardNext').addEventListener('click', () => (slide === 2 ? finishOnboarding() : goSlide(slide + 1)));
  $('onboardSkip').addEventListener('click', finishOnboarding);
  let touchX = null;
  track.addEventListener('touchstart', e => { touchX = e.touches[0].clientX; }, { passive: true });
  track.addEventListener('touchend', e => {
    if (touchX === null) return;
    const dx = e.changedTouches[0].clientX - touchX; touchX = null;
    if (Math.abs(dx) > 40) goSlide(slide + (dx < 0 ? 1 : -1));
  });
  function showOnboarding() { goSlide(0); $('onboarding').classList.remove('hidden', 'closing'); }
  $('replayOnboarding').addEventListener('click', showOnboarding);
  if (!localStorage.getItem(ONBOARD_KEY)) showOnboarding();
})();
