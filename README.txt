CREW PAYROLL - WEBSITE, DESKTOP AND MOBILE (with backend + database)

Built with: Claude AI + Claude Code, Visual Studio Code.
Frontend: HTML, CSS, JavaScript (public/index.html, one file).
Backend: Node.js server (server.js). No npm install needed to run it.
Database: SQLite on the server (data/crewpayroll.db). If your Node is older than 22.5 it uses data/crewpayroll.json instead.
Offline: the app also keeps a copy on the device (localStorage). Offline edits sync to the server when the connection is back.

RUN ON LOCALHOST
  1. Install Node.js 22 or newer (LTS).
  2. In this folder run:  npm start      (Windows: double-click start.bat)
  3. Open http://localhost:3000
  4. Phone on the same Wi-Fi: open the "Phone" link the server prints (http://192.168.x.x:3000).
  The first login needs the server. After that the app works offline and syncs later.

DESKTOP VIEW / MOBILE VIEW
  The "Desktop" and "Mobile app" buttons (login screen and side menu) switch how the app looks.
  Direct links:  http://localhost:3000/?view=desktop   and   http://localhost:3000/?view=mobile

DESKTOP APP (Electron, optional)
  1. npm install
  2. Test:  npm run desktop      (it starts its own backend and database inside the app)
  3. Installer:  npm run build:win  (or build:mac / build:linux). Output is in "dist".

INSTALL ON PHONE (PWA)
  Open the server link in Chrome > menu > Install app. iPhone: Safari > Share > Add to Home Screen.
  Phones only allow installing from https or localhost, so for a real install host this folder on https.

ACCOUNTS AND DATA
  Sign up with name, email and password. Passwords are hashed (scrypt) on the server.
  Each account has its own payroll data in the database.
  Backup: Settings > Data > Download backup. Restore loads it back.
  Old device-only accounts are not on the server: sign up again with the same email and your old data on this device is picked up.
