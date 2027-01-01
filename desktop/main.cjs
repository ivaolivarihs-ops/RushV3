const { app, BrowserWindow, protocol, net, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const APP_SCHEME = 'rush-app';
const APP_ORIGIN = `${APP_SCHEME}://localhost`;
const WEB_DIST_DIR = path.join(__dirname, 'web-dist');

// Register a stable, secure custom origin so IndexedDB, localStorage, ES modules,
// and Web Crypto (SHA-256 for .rush archives) persist reliably across restarts & updates.
protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

let mainWindow = null;

function createMainWindow() {
  const iconPath = path.join(__dirname, 'build', 'icon.png');
  const win = new BrowserWindow({
    title: 'RUSH — Flashcards & Deck Notes',
    width: 1280,
    height: 840,
    minWidth: 900,
    minHeight: 640,
    backgroundColor: '#06080c',
    autoHideMenuBar: true,
    ...(fs.existsSync(iconPath) ? { icon: iconPath } : {}),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // Open external links in the user's default browser instead of spawning Electron windows.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      shell.openExternal(url).catch(() => {});
    }
    return { action: 'deny' };
  });

  win.loadURL(`${APP_ORIGIN}/`);
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });

  mainWindow = win;
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    protocol.handle(APP_SCHEME, (request) => {
      let relPath = '/index.html';
      try {
        const parsed = new URL(request.url);
        relPath = decodeURIComponent(parsed.pathname || '/');
      } catch {
        relPath = '/index.html';
      }
      if (!relPath || relPath === '/') {
        relPath = '/index.html';
      }

      const candidate = path.resolve(WEB_DIST_DIR, `.${relPath}`);
      const insideWebDist =
        candidate === WEB_DIST_DIR || candidate.startsWith(`${WEB_DIST_DIR}${path.sep}`);
      const targetPath =
        insideWebDist && fs.existsSync(candidate) && fs.statSync(candidate).isFile()
          ? candidate
          : path.join(WEB_DIST_DIR, 'index.html');

      return net.fetch(pathToFileURL(targetPath).toString());
    });

    createMainWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createMainWindow();
      }
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
