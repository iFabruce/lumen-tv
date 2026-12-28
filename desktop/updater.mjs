// Updates the desktop app from its GitHub releases (scripts/publish.mjs), like Updater.kt on Android.
// The page shows the state through the same window.lumenUpdate (src/lib/update.ts).
import { app, BrowserWindow, ipcMain, shell } from 'electron';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import updater from 'electron-updater';

const HOURS = 3_600_000;
const PAGE = 'https://github.com/iFabruce/lumen-tv/releases/latest';
// macOS only replaces signed apps, and Lumen is not signed: it announces the version and opens its page.
const manual = process.platform === 'darwin';

let state = { state: 'idle' };
function publish(next) {
  state = next;
  for (const w of BrowserWindow.getAllWindows()) {
    w.webContents.executeJavaScript(`window.lumenUpdate && window.lumenUpdate(${JSON.stringify(state)})`).catch(() => {});
  }
}

/** GitHub gives the release notes as HTML. */
function plain(notes) {
  if (typeof notes !== 'string') return '';
  const chars = { lt: '<', gt: '>', quot: '"', '#39': "'", amp: '&' };
  return notes.replace(/<[^>]+>/g, ' ').replace(/&(lt|gt|quot|#39|amp);/g, (_, c) => chars[c]).replace(/\s+/g, ' ').trim().slice(0, 300);
}

/** Returns whether this copy can be updated: not from the sources, nor from an unpacked folder on Linux. */
export function startUpdater() {
  if (!app.isPackaged) return false;
  const { autoUpdater } = updater;
  if (!autoUpdater.isUpdaterActive()) return false;

  const file = join(app.getPath('userData'), 'update.json');
  let auto = true;
  try {
    auto = JSON.parse(readFileSync(file, 'utf8')).auto !== false;
  } catch {
    /* first start */
  }

  autoUpdater.autoDownload = !manual;
  autoUpdater.autoInstallOnAppQuit = auto;
  autoUpdater.disableDifferentialDownload = process.platform === 'win32'; // block maps are not published

  let version = '';
  let appImage = process.env.APPIMAGE;
  const ready = (info) => publish({ state: 'ready', version: info.version, notes: plain(info.releaseNotes), manual });
  autoUpdater.on('checking-for-update', () => publish({ state: 'checking' }));
  autoUpdater.on('update-not-available', () => publish({ state: 'latest' }));
  autoUpdater.on('update-available', (info) => {
    version = info.version;
    if (manual) ready(info);
    else publish({ state: 'downloading', version, progress: 0 });
  });
  autoUpdater.on('download-progress', (p) => {
    const progress = Math.floor(p.percent);
    if (state.state === 'downloading' && progress !== state.progress) publish({ state: 'downloading', version, progress });
  });
  autoUpdater.on('update-downloaded', ready);
  autoUpdater.on('error', () => publish({ state: 'error' }));
  autoUpdater.on('appimage-filename-updated', (path) => { appImage = path; });

  const check = () => {
    if (['checking', 'downloading', 'installing'].includes(state.state)) return;
    autoUpdater.checkForUpdates().then((r) => r?.downloadPromise).catch(() => {}); // reported by the "error" event
  };
  const install = () => {
    if (state.state !== 'ready') return;
    if (manual) return void shell.openExternal(PAGE);
    publish({ ...state, state: 'installing' });
    if (process.platform !== 'linux') return autoUpdater.quitAndInstall(true, true);
    // The new version must wait for this one to free the port and the single-instance lock.
    autoUpdater.quitAndInstall(true, false);
    if (state.state === 'installing') app.relaunch({ execPath: appImage, args: [] });
  };

  ipcMain.on('update:version', (e) => { e.returnValue = app.getVersion(); });
  ipcMain.on('update:state', (e) => { e.returnValue = JSON.stringify(state); });
  ipcMain.on('update:auto', (e) => { e.returnValue = auto; });
  ipcMain.on('update:set-auto', (_e, on) => {
    auto = on === true;
    autoUpdater.autoInstallOnAppQuit = auto;
    writeFileSync(file, JSON.stringify({ auto }));
    if (auto) check();
  });
  ipcMain.on('update:check', check);
  ipcMain.on('update:install', install);

  const checkIfDue = () => auto && state.state !== 'ready' && check();
  checkIfDue();
  setInterval(checkIfDue, 6 * HOURS);
  return true;
}
