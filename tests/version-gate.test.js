const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const gate = require('../version-gate.js');
const { createEnvelope, checkManifest } = require('../scripts/sign-manifest.js');

const DAY = 86400000, T0 = 1800000000000;
const keys = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
const publicKey = keys.publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
const manifest = (over = {}) => ({ minVersion: '1.8.0', latestVersion: '1.8.0', apkUrl: 'https://example.test/app.apk', issuedAt: T0, ...over });
const app = (version, now) => ({ version, platform: 'android', now });

test('versions compare by number, not by text', () => {
  assert.equal(gate.compareVersions('1.10.0', '1.9.9'), 1);
  assert.equal(gate.compareVersions('1.7.0', '1.7.0'), 0);
  assert.equal(gate.compareVersions('1.6.5', '1.7.0'), -1);
  assert.throws(() => gate.compareVersions('1.7', '1.7.0'));
});

test('a manifest signed by the owner is accepted', async () => {
  assert.deepEqual(await gate.verifyManifest(createEnvelope(manifest(), keys.privateKey), publicKey), manifest());
});

test('forged, edited and malformed manifests are rejected', async () => {
  const other = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  await assert.rejects(gate.verifyManifest(createEnvelope(manifest(), other.privateKey), publicKey), /signature/);
  const edited = createEnvelope(manifest(), keys.privateKey);
  edited.payload = edited.payload.replace('"minVersion":"1.8.0"', '"minVersion":"1.0.0"');
  await assert.rejects(gate.verifyManifest(edited, publicKey), /signature/);
  for (const bad of [null, {}, { payload: '{}' }, { payload: '{}', signature: '!' }]) await assert.rejects(gate.verifyManifest(bad, publicKey));
  for (const over of [{ minVersion: 'x' }, { minVersion: '2.0.0' }, { apkUrl: 'javascript:alert(1)' }, { issuedAt: null }]) {
    await assert.rejects(gate.verifyManifest(createEnvelope(manifest(over), keys.privateKey), publicKey), /not valid/);
  }
});

test('versions below the minimum are locked, and stay locked offline', () => {
  const state = gate.applyManifest(gate.touch({}, T0), manifest(), T0);
  assert.equal(gate.decide(state, app('1.7.9', T0)), 'update');
  assert.equal(gate.decide(state, app('1.7.9', T0 + 30 * DAY)), 'update');
  assert.equal(gate.decide(state, app('1.8.0', T0)), 'ok');
  assert.equal(gate.decide(state, { version: '1.7.9', platform: 'web', now: T0 }), 'update');
});

test('the app works offline for 7 days after the last check, then asks for a connection', () => {
  const state = gate.applyManifest(gate.touch({}, T0), manifest(), T0);
  assert.equal(gate.decide(state, app('1.8.0', T0 + 7 * DAY)), 'ok');
  assert.equal(gate.decide(state, app('1.8.0', T0 + 7 * DAY + 1)), 'offline');
  assert.equal(gate.decide(state, { version: '1.8.0', platform: 'web', now: T0 + 90 * DAY }), 'ok');
  const again = gate.applyManifest(state, manifest(), T0 + 8 * DAY);
  assert.equal(gate.decide(again, app('1.8.0', T0 + 8 * DAY)), 'ok');
});

test('a new install that has never been online gets 7 days', () => {
  const state = gate.touch({}, T0);
  assert.equal(gate.decide(state, app('1.8.0', T0)), 'ok');
  assert.equal(gate.decide(gate.touch(state, T0 + 8 * DAY), app('1.8.0', T0 + 8 * DAY)), 'offline');
});

test('setting the clock back does not extend the offline period, and a check repairs a wrong clock', () => {
  let state = gate.applyManifest(gate.touch({}, T0), manifest(), T0);
  state = gate.touch(state, T0 + 8 * DAY);
  assert.equal(gate.decide(state, app('1.8.0', T0 + DAY)), 'offline');
  assert.equal(gate.decide(gate.applyManifest(state, manifest(), T0 + DAY), app('1.8.0', T0 + DAY)), 'ok');
});

test('an older signed manifest cannot undo a newer lock, but a newer one can', () => {
  const locked = gate.applyManifest({}, manifest({ issuedAt: T0 + DAY }), T0 + DAY);
  const replayed = gate.applyManifest(locked, manifest({ minVersion: '1.7.0' }), T0 + 2 * DAY);
  assert.equal(replayed, locked);
  const relaxed = gate.applyManifest(locked, manifest({ minVersion: '1.7.0', issuedAt: T0 + 2 * DAY }), T0 + 2 * DAY);
  assert.equal(gate.decide(relaxed, app('1.7.0', T0 + 2 * DAY)), 'ok');
});

test('the committed manifest is signed by the owner key and allows this version', async () => {
  const { version } = require('../package.json');
  assert.ok(await checkManifest(version));
  const gradle = fs.readFileSync(path.join(__dirname, '../android/app/build.gradle'), 'utf8');
  assert.equal(gradle.match(/versionName "(.+?)"/)[1], version);
});

test('both builds ship the version lock and stamp the version', () => {
  const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  for (const page of ['mobile/index.html', 'studio.html']) {
    assert.match(read(page), /<html lang="en">/);
    assert.ok(read(page).indexOf('version-gate.js') < read(page).indexOf('src="app.js"'));
    assert.ok(read(page).includes('version-gate.js'));
  }
  for (const script of ['scripts/build-www.js', 'scripts/build-android-www.js']) assert.match(read(script), /data-version=[\s\S]*version-gate\.js|version-gate\.js[\s\S]*data-version=/);
});
