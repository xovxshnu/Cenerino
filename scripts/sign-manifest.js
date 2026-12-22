#!/usr/bin/env node
/* Owner tool for the version lock. The private key stays on the owner's computer.
     node scripts/sign-manifest.js keygen              create the key (once), print the public half
     node scripts/sign-manifest.js sign --min 1.8.0    block every version below 1.8.0
     node scripts/sign-manifest.js check               verify app-manifest.json
   Then commit app-manifest.json and deploy the website. */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const gate = require('../version-gate.js');
const root = path.resolve(__dirname, '..');
const MANIFEST = path.join(root, 'app-manifest.json');
const KEY = process.env.CENERINO_MANIFEST_KEY || path.join(os.homedir(), 'cenerino-signing', 'manifest-private.pem');
const APK = 'https://github.com/xovxshnu/Cenerino/releases/latest/download/cenerino-android.apk';
const packageVersion = () => JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
const publicOf = key => crypto.createPublicKey(key).export({ type: 'spki', format: 'der' }).toString('base64');

function createEnvelope(manifest, privateKey) {
  const payload = JSON.stringify(manifest);
  // ieee-p1363 is the signature layout Web Crypto expects.
  const signature = crypto.sign('sha256', Buffer.from(payload), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64');
  return { payload, signature };
}

function keygen() {
  if (fs.existsSync(KEY)) throw new Error(`A key already exists at ${KEY}. Refusing to replace it.`);
  const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  fs.mkdirSync(path.dirname(KEY), { recursive: true, mode: 0o700 });
  fs.writeFileSync(KEY, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600, flag: 'wx' });
  console.log(`Private key saved to ${KEY}. Back it up somewhere safe and never share it.`);
  console.log(`Public key (PUBLIC_KEY in version-gate.js):\n${publicOf(privateKey)}`);
}

async function sign(args) {
  const option = name => { const i = args.indexOf(name); return i < 0 ? undefined : args[i + 1]; };
  const minVersion = option('--min'), latestVersion = option('--latest') || packageVersion();
  if (!minVersion) throw new Error('Say which version is the oldest allowed: --min 1.8.0');
  if (gate.compareVersions(minVersion, latestVersion) > 0) throw new Error(`--min ${minVersion} is newer than the latest version ${latestVersion}. That would lock out everyone.`);
  // Locking people out before the new APK can be downloaded would leave them stuck.
  if (!args.includes('--unreleased')) {
    const url = `https://github.com/xovxshnu/Cenerino/releases/download/v${latestVersion}/cenerino-android.apk`;
    const response = await fetch(url, { method: 'HEAD' });
    if (!response.ok) throw new Error(`Version ${latestVersion} is not downloadable yet (HTTP ${response.status}). Publish the release first.`);
  }
  const privateKey = crypto.createPrivateKey(fs.readFileSync(KEY, 'utf8'));
  if (publicOf(privateKey) !== gate.PUBLIC_KEY) throw new Error('This private key does not match PUBLIC_KEY in version-gate.js.');
  const envelope = createEnvelope({ minVersion, latestVersion, apkUrl: APK, issuedAt: Date.now() }, privateKey);
  await gate.verifyManifest(envelope);
  fs.writeFileSync(MANIFEST, `${JSON.stringify(envelope, null, 2)}\n`);
  console.log(`Signed: versions below ${minVersion} will be locked once the website is deployed.`);
}

// Used by the website build: a missing or bad manifest would lock every phone after 7 days.
async function checkManifest(version = packageVersion()) {
  const manifest = await gate.verifyManifest(JSON.parse(fs.readFileSync(MANIFEST, 'utf8')));
  if (gate.compareVersions(version, manifest.minVersion) < 0) throw new Error(`app-manifest.json requires ${manifest.minVersion}, but this build is ${version}.`);
  return manifest;
}

module.exports = { createEnvelope, checkManifest };
if (require.main === module) {
  const [command, ...args] = process.argv.slice(2);
  const run = { keygen, sign: () => sign(args), check: async () => console.log(await checkManifest()) }[command];
  if (!run) { console.error('Usage: sign-manifest.js keygen | sign --min X.Y.Z [--latest X.Y.Z] [--unreleased] | check'); process.exit(2); }
  Promise.resolve().then(run).catch(error => { console.error(error.message); process.exitCode = 1; });
}
