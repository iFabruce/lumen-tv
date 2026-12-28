// Desktop app: starts the local server (server/index.mjs) and shows it in a window.
import { app, BrowserWindow, dialog, Menu, session, shell } from 'electron';
import { once } from 'node:events';
import { join } from 'node:path';
import { startUpdater } from './updater.mjs';

// Fixed port: favourites and progress are stored per address, so a new port would lose them.
// Not 5174, so that `npm start` can run at the same time.
const PORT = '51740';
const URL_APP = `http://127.0.0.1:${PORT}`;
let win;
let updates = false;

function openWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 800,
    minHeight: 500,
    title: 'Lumen',
    backgroundColor: '#07060d',
    webPreferences: {
      autoplayPolicy: 'no-user-gesture-required',
      ...(updates && { preload: join(import.meta.dirname, 'preload.cjs') }),
    },
  });
  // The window only ever shows Lumen; web links go to the default browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => {
    if (new URL(e.url).origin !== URL_APP) e.preventDefault();
  });
  win.on('closed', () => { win = undefined; });
  win.loadURL(URL_APP);
}

async function start() {
  await app.whenReady();
  Menu.setApplicationMenu(null);
  session.defaultSession.setPermissionRequestHandler((_wc, permission, done) => done(permission === 'fullscreen'));
  process.env.PORT = PORT;
  process.env.LUMEN_DATA = join(app.getPath('userData'), 'data');
  try {
    const { server } = await import('../server/index.mjs');
    if (!server.listening) await once(server, 'listening');
  } catch (err) {
    const french = app.getLocale().startsWith('fr');
    const why = err?.code === 'EADDRINUSE' ? french ? `Le port ${PORT} est déjà utilisé par un autre programme.` : `Port ${PORT} is already in use.` : String(err?.message || err);
    dialog.showErrorBox(french ? 'Lumen ne peut pas démarrer' : 'Lumen can’t start', why);
    return app.quit();
  }
  updates = startUpdater();
  openWindow();
}

if (app.requestSingleInstanceLock()) {
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) openWindow();
  });
  start();
} else {
  app.quit();
}
