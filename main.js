const { app, BrowserWindow, Menu } = require('electron');
const path = require('path');

// Optional: paste your hosted server link here to use a shared online server instead of the built-in one.
const APP_URL = '';
const PORT = 3917;

async function createWindow() {
  const win = new BrowserWindow({
    width: 1100,
    height: 760,
    minWidth: 800,
    minHeight: 600,
    title: 'Crew Payroll',
    icon: path.join(__dirname, 'public', 'icon.ico'),
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false }
  });
  Menu.setApplicationMenu(null);
  if (APP_URL) { win.loadURL(APP_URL); return; }
  try {
    // The desktop app runs its own backend and database inside the app (data is kept in the user's app-data folder).
    await require('./server').start({ port: PORT, host: '127.0.0.1', dataDir: path.join(app.getPath('userData'), 'data') });
  } catch (e) { /* port already used by another copy: just open it */ }
  win.loadURL('http://localhost:' + PORT);
}

app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());
