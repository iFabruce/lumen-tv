// Draws every version of the logo from the shapes below: web, Android, Windows.
// Usage: npm run logo (runs in Electron, whose browser does the drawing).
import { app, BrowserWindow } from 'electron';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const L = 'M20 40a20 20 0 0 1 20-20h24a20 20 0 0 1 20 20v138a24 24 0 0 0 24 24h84a20 20 0 0 1 20 20v24a20 20 0 0 1-20 20H88a68 68 0 0 1-68-68z';
const PLAY = 'M112 48v110a14 14 0 0 0 21.500 11.900l80-55a14 14 0 0 0 0-23.800l-80-55A14 14 0 0 0 112 48z';
const DEFS = `<linearGradient id="l" gradientUnits="userSpaceOnUse" x1="60" y1="60" x2="120" y2="290"><stop stop-color="#fff"/><stop offset=".45" stop-color="#e4deff"/><stop offset="1" stop-color="#6a4dff"/></linearGradient>
<linearGradient id="p" gradientUnits="userSpaceOnUse" x1="112" y1="40" x2="200" y2="170"><stop stop-color="#fff"/><stop offset="1" stop-color="#a795ff"/></linearGradient>`;
const pathL = `<path fill="url(#l)" d="${L}"/>`;
const pathPlay = `<path fill="url(#p)" d="${PLAY}"/>`;
const svg = (w, h, body, defs = '') => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><defs>${DEFS}${defs}</defs>${body}</svg>`;
const mark = (body) => svg(232, 286, body);
const placed = (size, height, extra = '') => {
  const k = height / 286;
  return `<g transform="translate(${size / 2 - 116 * k} ${size / 2 - 143 * k}) scale(${k})">${pathL}${pathPlay}${extra}</g>`;
};
// The remote carries the same mark with a small white handset.
const HANDSET = '<g transform="translate(166 176)"><rect x="-8" y="-8" width="78" height="126" rx="34" fill="#0a0816"/><rect width="62" height="110" rx="27" fill="#fff"/><circle cx="31" cy="34" r="13" fill="#2a1c80"/><circle cx="31" cy="66" r="5" fill="#2a1c80"/><circle cx="31" cy="84" r="5" fill="#2a1c80"/></g>';

// The tile: black, lit from below by a violet light.
const tile = (extra = '') =>
  svg(
    512,
    512,
    `<g clip-path="url(#c)"><rect width="512" height="512" fill="#05040a"/>
<ellipse cx="256" cy="560" rx="380" ry="190" fill="#4b2fe0" filter="url(#b1)"/>
<ellipse cx="256" cy="556" rx="300" ry="96" fill="#a493ff" filter="url(#b2)"/>
<rect x="16" y="16" width="480" height="480" rx="112" fill="none" stroke="#6a4dff" stroke-width="16" filter="url(#b3)" opacity=".55"/></g>
<rect x="17.500" y="17.500" width="477" height="477" rx="110" fill="none" stroke="url(#e)" stroke-width="3"/>
${placed(512, 236, extra)}`,
    `<clipPath id="c"><rect x="16" y="16" width="480" height="480" rx="112"/></clipPath>
<filter id="b1" x="-50%" y="-100%" width="200%" height="300%"><feGaussianBlur stdDeviation="52"/></filter>
<filter id="b2" x="-50%" y="-150%" width="200%" height="400%"><feGaussianBlur stdDeviation="26"/></filter>
<filter id="b3"><feGaussianBlur stdDeviation="14"/></filter>
<linearGradient id="e" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#fff" stop-opacity=".1"/><stop offset=".6" stop-color="#7a5cff" stop-opacity=".5"/><stop offset="1" stop-color="#e2dcff"/></linearGradient>`,
  );
const wide = (w, h) =>
  svg(
    w,
    h,
    `<rect width="${w}" height="${h}" fill="#05040a"/><ellipse cx="${w / 2}" cy="${h * 1.12}" rx="${w * 0.6}" ry="${h * 0.34}" fill="#4b2fe0" filter="url(#w)"/><ellipse cx="${w / 2}" cy="${h * 1.1}" rx="${w * 0.42}" ry="${h * 0.14}" fill="#a493ff" filter="url(#w)"/>
<g transform="translate(${w * 0.16} ${h * 0.25}) scale(${(h * 0.5) / 286})">${pathL}${pathPlay}</g>`,
    `<filter id="w" x="-50%" y="-150%" width="200%" height="400%"><feGaussianBlur stdDeviation="${h * 0.1}"/></filter>`,
  );

const player = 'android/app/src/player/res';
const remote = 'android/app/src/remote/res';
const files = [
  [`${player}/drawable-nodpi/mark_l.webp`, mark(pathL), 232, 286],
  [`${player}/drawable-nodpi/mark_play.webp`, mark(pathPlay), 232, 286],
  [`${player}/drawable-xxxhdpi/ic_launcher.png`, tile(), 192, 192],
  [`${remote}/drawable-xxxhdpi/ic_launcher.png`, tile(HANDSET), 192, 192],
  [`${player}/drawable-xxxhdpi/ic_mark.webp`, svg(432, 432, placed(432, 170)), 432, 432],
  [`${remote}/drawable-xxxhdpi/ic_mark.webp`, svg(432, 432, placed(432, 170, HANDSET)), 432, 432],
  [`${player}/drawable-xhdpi/banner.png`, wide(640, 360), 640, 360, true],
  ['public/remote/logo.webp', mark(pathL + pathPlay + HANDSET), 232, 286],
  ['public/icon.png', tile(), 128, 128],
  ['desktop/icon.png', tile(), 512, 512],
  ['docs/logo.png', tile(), 256, 256],
  ['docs/social.png', wide(1280, 640), 1280, 640, true],
];

const save = (file, data) => {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), data);
};
save('src/assets/mark-l.svg', mark(pathL));
save('src/assets/mark-play.svg', mark(pathPlay));

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false });
  await win.loadURL('data:text/html,<canvas></canvas>');
  const font = readFileSync(join(root, 'public/fonts/onest.woff2')).toString('base64');
  await win.webContents.executeJavaScript(`new FontFace('Onest','url(data:font/woff2;base64,${font})',{weight:'100 900'}).load().then(f=>{document.fonts.add(f)})`);
  for (const [file, source, w, h, name] of files) {
    const url = await win.webContents.executeJavaScript(`(async () => {
      const img = new Image(); img.src = 'data:image/svg+xml;base64,${Buffer.from(source).toString('base64')}'; await img.decode();
      const c = document.createElement('canvas'); c.width = ${w}; c.height = ${h};
      const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(img, 0, 0, ${w}, ${h});
      if (${!!name}) { x.font = '700 ' + ${h} * 0.29 + 'px Onest'; x.fillStyle = '#fff'; x.textBaseline = 'middle'; x.fillText('lumen', ${w} * 0.41, ${h} * 0.5); }
      return c.toDataURL('image/${file.endsWith('png') ? 'png' : 'webp'}', 0.92);
    })()`);
    save(file, Buffer.from(url.split(',')[1], 'base64'));
  }
  app.quit();
});
