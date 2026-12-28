// Publishes the two APKs and the Windows, Linux and macOS apps of release/ together: installed apps
// look for theirs in the latest release (Updater.kt, desktop/updater.mjs), so every release must carry them all.
// Usage: npm run publish-apk -- "Ce qui change, en une phrase"
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const REPO = 'iFabruce/lumen-tv';
const root = resolve(import.meta.dirname, '..');
const APPS = [
  { file: 'Lumen-TV.apk', id: 'app.lumen.iptv', manifest: 'update.json' },
  { file: 'Lumen-Telecommande.apk', id: 'app.lumen.remote', manifest: 'update-remote.json' },
];
const fail = (m) => {
  console.error(`\n  ${m}\n`);
  process.exit(1);
};
const notes = process.argv.slice(2).join(' ').trim();
if (!notes) fail('Ajoutez une phrase : npm run publish-apk -- "Ce qui change"');
for (const a of APPS) if (!existsSync(join(root, 'release', a.file))) fail(`release/${a.file} manquant : lancez d’abord npm run apk`);

// Version and package are read in the APK itself, not in the sources.
const local = join(root, 'android/local.properties');
const sdk = existsSync(local)
  ? /^sdk\.dir=(.+)$/m.exec(readFileSync(local, 'utf8'))?.[1].trim().replace(/\\(.)/g, '$1')
  : process.env.ANDROID_HOME;
const tools = join(sdk, 'build-tools');
const last = readdirSync(tools).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).at(-1);
const aapt = join(tools, last, process.platform === 'win32' ? 'aapt2.exe' : 'aapt2');
for (const a of APPS) {
  a.path = join(root, 'release', a.file);
  const badging = execFileSync(aapt, ['dump', 'badging', a.path], { encoding: 'utf8' });
  const [, name, code, version] = /package: name='([^']+)' versionCode='(\d+)' versionName='([^']+)'/.exec(badging) ?? [];
  if (name !== a.id || /application-debuggable/.test(badging)) fail(`${a.file} n’est pas la version signée de Lumen.`);
  Object.assign(a, { code: Number(code), version, minSdk: Number(/(?:minSdkVersion|sdkVersion):'(\d+)'/.exec(badging)?.[1] ?? 0) });
}
const { version } = APPS[0];
if (APPS.some((a) => a.version !== version)) fail('Les deux APK n’ont pas la même version : relancez npm run apk');

// electron-builder writes a manifest beside each app: installed copies refuse a file that does not match it.
const DESKTOP = [
  { file: 'Lumen-Setup.exe', manifest: 'latest.yml', how: 'lancez npm run exe' },
  { file: `Lumen-${version}-x86_64.AppImage`, manifest: 'latest-linux.yml', how: 'copiez ici les fichiers « Lumen-linux » du workflow GitHub desktop.yml' },
  { file: `Lumen-${version}-arm64.dmg`, manifest: 'latest-mac.yml', how: 'copiez ici les fichiers « Lumen-mac » du workflow GitHub desktop.yml' },
];
const desktop = DESKTOP.flatMap(({ file, manifest, how }) => {
  const paths = [file, manifest].map((f) => join(root, 'release/desktop', f));
  if (!paths.every((p) => existsSync(p))) fail(`release/desktop : ${file} ou ${manifest} manquant, ${how}`);
  const info = readFileSync(paths[1], 'utf8');
  const sha = createHash('sha512').update(readFileSync(paths[0])).digest('base64');
  if (!info.split(/\r?\n/).includes(`version: ${version}`) || !info.includes(sha)) fail(`${manifest} ne correspond pas à ${file} ${version} : ${how}`);
  return paths;
});

const gh = (...args) => execFileSync('gh', args, { encoding: 'utf8' }).trim();
const tag = `v${version}`;
const releases = JSON.parse(gh('release', 'list', '--repo', REPO, '--json', 'tagName'));
if (releases.some((r) => r.tagName === tag)) fail(`${tag} existe déjà : augmentez versionCode et versionName dans android/app/build.gradle.kts`);

const dir = mkdtempSync(join(tmpdir(), 'lumen-'));
const files = APPS.flatMap((a) => {
  const manifest = join(dir, a.manifest);
  const info = {
    versionCode: a.code,
    versionName: version,
    minSdk: a.minSdk,
    sha256: createHash('sha256').update(readFileSync(a.path)).digest('hex'),
    url: `https://github.com/${REPO}/releases/download/${tag}/${a.file}`,
    notes,
  };
  writeFileSync(manifest, JSON.stringify(info, null, 2));
  return [a.path, manifest];
});
console.log(gh('release', 'create', tag, ...files, ...desktop, '--repo', REPO, '--target', 'main', '--title', `Lumen ${version}`, '--notes', notes, '--latest'));
