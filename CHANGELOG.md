# Changelog

User-facing changes in each release. The Android app and the website ship together.

## 1.7.0
- New **Steady volume** switch, on by default: quiet and loud sentences come out at the same level, and sudden shouts or knocks are held back.
- New **Soft voice** switch: a warmer tone with gentler S sounds.
- The Strength choice is gone. Every clip now gets the strongest cleanup, which was called Maximum. Clips you already enhanced stay as they are until you enhance them again.
- Before / After has a play and pause button and a position bar, and switching between A and B keeps your place.
- In the editor, drag on the waveform or the bar to move forward and back. Fade, gain and speed now show on the waveform as you change them.
- Turning up the gain in the editor now really makes a clip louder. Before, clips that were already at full level stayed the same.
- Choose where files are saved in Settings, under "Save files to". Documents is still the default.
- A new opening animation and a short animated intro, with less text across the app.
- The app now checks for required updates. When a version is retired, it asks you to download the new one; your clips stay on the phone. You can stay offline for up to 7 days between checks.

## 1.6.5
- The Library screen is rebuilt on a new foundation. It looks and works the same: search, filters, favourites, long-press to select, and share, move or delete several clips.
- Sharing several clips now says how many were shared.

## 1.6.4
- Settings: What's new now opens the new What's new page, and the About section links to the open-source licences.
- Diagnostics show the engine as Outdoor AI or Standard AI.

## 1.6.3
- Library filter options now show a tick when you choose them.

## 1.6.2
A new Studio, recorder, editor and Library in the app.

- Studio has a large record button, Import and Quick enhance, and your recent recordings with a menu to enhance, edit, save or delete.
- Recording fills the screen with a large timer, a live waveform and pause and finish buttons.
- The editor has trim handles you drag on the waveform, a time ruler, Trim, Fade, Gain and Speed tools, and a preview with progress.
- The Library has search, a filter screen (type, enhanced, favourites, collections), favourites, and long-press to select several clips.
- Three tabs: Studio, Edit and Library. Settings opens from the gear at the top.

## 1.6.1
Small fixes to the new app design.

- A clip with a long file name no longer pushes the Enhance screen wider than the phone.
- Library messages now say "1 clip" instead of "1 clips".

## 1.6.0
A redesigned website and app.

- New website with a Studio page, Features, Android download, Help and FAQ, Privacy and this changelog.
- The app has a new dark studio look, a large record screen with a live waveform, and a bottom bar for Record, Library, Edit and Settings.
- New Settings screen: default strength, engine and loudness, automatic enhancement after recording, and haptic feedback.
- A short intro on first launch, the Android back button closes sheets and returns to Record, and messages appear as small notifications instead of pop-ups.
- Reopening an enhanced clip from the Library keeps its enhanced version.
- New parrot logo, a dark app icon and a dark launch screen, in the original navy and violet colours.

## 1.5.3
Long clips enhance up to twice as fast.

- The Outdoor engine now splits clips of 20 seconds or more across up to four CPU cores. A 3-minute clip on a mid-range phone went from 47 to 28 seconds.
- Audio details show how many cores were used.

## 1.5.2
Better speech quality with the Outdoor engine.

- Fixed smeared speech in recordings with moderate background noise (wind or traffic that is audible but not loud).
- Speech fidelity at 10 dB signal-to-noise improved from about 4 to 15 dB SI-SDR in our tests.

## 1.5.1
A much smaller Android app.

- The APK is now about 17 MB instead of 78 MB (64-bit ARM phones only, which covers almost every phone sold since 2019).

## 1.5.0
Video support and smoother voice.

- Import an MP4 or MOV video, enhance its sound, and save the same video with the new audio. The picture is copied untouched and keeps its rotation.
- A de-esser softens harsh "s" and "sh" sounds.

## 1.4.0
Outdoor becomes the default.

- The Outdoor engine is now the default after phone listening tests.
- An adaptive low-cut removes wind and vehicle rumble only when it is present.
- The website's "Hear the Difference" plays a real before and after sample.

## 1.3.1
- Fixed the Outdoor engine not loading in the Android app.

## 1.3.0
- New Outdoor engine for wind, traffic and crowd noise, alongside the faster Standard engine.

## 1.2.1
- Release builds are signed with a fixed key, so later versions install as updates.

## 1.2.0
- First public build of the website and Android app, with the Standard engine and Studio, Natural and Maximum presets.
