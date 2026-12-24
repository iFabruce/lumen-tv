// Builds the two signed APKs: web build -> android assets -> Gradle.
// The remote comes first: the TV app carries it, to hand it to phones.
// Output: release/Lumen-TV.apk and release/Lumen-Telecommande.apk
// --debug needs no signing key and installs next to the real app (…-debug.apk).
import { execSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const android = join(root, 'android');
const www = join(android, 'app/src/player/assets/www');
const debug = process.argv.includes('--debug');
const type = debug ? 'debug' : 'release';
const Type = debug ? 'Debug' : 'Release';
const out = (name) => join(root, `release/${name}${debug ? '-debug' : ''}.apk`);
const run = (cmd, cwd = root) => execSync(cmd, { cwd, stdio: 'inherit' });

if (!debug && !existsSync(join(android, 'keystore.properties'))) {
  console.error('android/keystore.properties manquant : sans clé de signature, utilisez npm run apk:debug');
  process.exit(1);
}

run('npm run build');
rmSync(www, { recursive: true, force: true });
cpSync(join(root, 'dist'), www, { recursive: true });
const remote = join(android, 'app/src/remote/assets/www');
rmSync(remote, { recursive: true, force: true });
for (const part of ['remote', 'fonts/onest.woff2']) cpSync(join(root, 'dist', part), join(remote, part), { recursive: true });

const gradlew = join(android, process.platform === 'win32' ? 'gradlew.bat' : 'gradlew');
const apk = (flavor) => join(android, `app/build/outputs/apk/${flavor}/${type}/app-${flavor}-${type}.apk`);
mkdirSync(join(root, 'release'), { recursive: true });

run(`"${gradlew}" assembleRemote${Type}`, android);
cpSync(apk('remote'), out('Lumen-Telecommande'));
cpSync(apk('remote'), join(android, 'app/src/player/assets/telecommande.apk'));

run(`"${gradlew}" assemblePlayer${Type}`, android);
cpSync(apk('player'), out('Lumen-TV'));
console.log(`\n  APK prêts :\n  ${out('Lumen-TV')}\n  ${out('Lumen-Telecommande')}\n`);
