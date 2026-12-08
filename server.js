'use strict';
// Crew Payroll backend: Node.js, no npm packages needed.
// Database: SQLite (built into Node 22.5+). On older Node it falls back to a JSON file.
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const PUBLIC = path.join(__dirname, 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.ico': 'image/x-icon', '.svg': 'image/svg+xml' };

/* ---------- database ---------- */
function openStore(dir) {
  fs.mkdirSync(dir, { recursive: true });
  let sqlite = null;
  try { sqlite = require('node:sqlite'); } catch (e) { /* old Node */ }
  if (sqlite) return sqliteStore(sqlite, path.join(dir, 'crewpayroll.db'));
  return jsonStore(path.join(dir, 'crewpayroll.json'));
}

function sqliteStore(sqlite, file) {
  const db = new sqlite.DatabaseSync(file);
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, salt TEXT NOT NULL, hash TEXT NOT NULL, created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL, created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS payroll(user_id INTEGER PRIMARY KEY, data TEXT NOT NULL, updated_at INTEGER NOT NULL);`);
  const q = {
    byEmail: db.prepare('SELECT * FROM users WHERE email=?'),
    byId: db.prepare('SELECT * FROM users WHERE id=?'),
    addUser: db.prepare('INSERT INTO users(name,email,salt,hash,created_at) VALUES(?,?,?,?,?)'),
    addSess: db.prepare('INSERT INTO sessions(token_hash,user_id,created_at) VALUES(?,?,?)'),
    getSess: db.prepare('SELECT user_id FROM sessions WHERE token_hash=?'),
    delSess: db.prepare('DELETE FROM sessions WHERE token_hash=?'),
    getData: db.prepare('SELECT data,updated_at FROM payroll WHERE user_id=?'),
    setData: db.prepare('INSERT INTO payroll(user_id,data,updated_at) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at')
  };
  return {
    kind: 'SQLite',
    userByEmail: (e) => q.byEmail.get(e) || null,
    userById: (id) => q.byId.get(id) || null,
    createUser: (n, e, s, h) => Number(q.addUser.run(n, e, s, h, Date.now()).lastInsertRowid),
    createSession: (th, uid) => { q.addSess.run(th, uid, Date.now()); },
    sessionUser: (th) => { const r = q.getSess.get(th); return r ? r.user_id : null; },
    deleteSession: (th) => { q.delSess.run(th); },
    getData: (uid) => { const r = q.getData.get(uid); return r ? { data: JSON.parse(r.data), updatedAt: r.updated_at } : null; },
    setData: (uid, data, ts) => { q.setData.run(uid, JSON.stringify(data), ts); }
  };
}

function jsonStore(file) {
  let db = { next: 1, users: [], sessions: {}, payroll: {} };
  try { db = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { /* new file */ }
  const flush = () => { fs.writeFileSync(file + '.tmp', JSON.stringify(db)); fs.renameSync(file + '.tmp', file); };
  return {
    kind: 'JSON file',
    userByEmail: (e) => db.users.find((u) => u.email === e) || null,
    userById: (id) => db.users.find((u) => u.id === id) || null,
    createUser: (name, email, salt, hash) => { const id = db.next++; db.users.push({ id, name, email, salt, hash }); flush(); return id; },
    createSession: (th, uid) => { db.sessions[th] = uid; flush(); },
    sessionUser: (th) => db.sessions[th] || null,
    deleteSession: (th) => { delete db.sessions[th]; flush(); },
    getData: (uid) => db.payroll[uid] || null,
    setData: (uid, data, ts) => { db.payroll[uid] = { data, updatedAt: ts }; flush(); }
  };
}

/* ---------- helpers ---------- */
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');
const scrypt = (p, s) => crypto.scryptSync(p, s, 64).toString('hex');
function same(a, b) { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); }

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const parts = [];
    req.on('data', (c) => { size += c.length; if (size > 5e6) { reject(new HttpError(413, 'Too much data.')); req.destroy(); } else parts.push(c); });
    req.on('end', () => { try { resolve(parts.length ? JSON.parse(Buffer.concat(parts).toString('utf8')) : {}); } catch (e) { reject(new HttpError(400, 'Bad JSON.')); } });
    req.on('error', reject);
  });
}

function send(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

/* ---------- app ---------- */
function createApp(store) {
  const guests = new Map(); // ip -> timestamps (guest login limit)
  const fails = new Map(); // ip -> [timestamps] (simple login throttle)
  function throttled(ip) { const now = Date.now(), a = (fails.get(ip) || []).filter((t) => now - t < 600000); fails.set(ip, a); return a.length >= 10; }
  function fail(ip) { const a = fails.get(ip) || []; a.push(Date.now()); fails.set(ip, a); }

  function login(user) {
    const token = crypto.randomBytes(32).toString('hex');
    store.createSession(sha(token), user.id);
    return { token, user: { id: String(user.id), name: user.name, email: user.email } };
  }
  function authed(req) {
    const m = /^Bearer (\w{64})$/.exec(req.headers.authorization || '');
    const uid = m && store.sessionUser(sha(m[1]));
    const user = uid && store.userById(uid);
    if (!user) throw new HttpError(401, 'Please log in again.');
    return { user, th: sha(m[1]) };
  }

  async function api(req, res, url) {
    const ip = req.socket.remoteAddress || '?';
    const r = url.pathname, m = req.method;
    if (r === '/api/health' && m === 'GET') return send(res, 200, { ok: true, db: store.kind });

    if ((r === '/api/signup' || r === '/api/login') && m === 'POST') {
      if (throttled(ip)) throw new HttpError(429, 'Too many tries. Wait a few minutes.');
      const b = await readBody(req);
      const email = String(b.email || '').trim().toLowerCase(), pass = String(b.password || ''), name = String(b.name || '').trim().slice(0, 80);
      if (!/^\S+@\S+\.\S+$/.test(email)) throw new HttpError(400, 'Enter a valid email.');
      if (pass.length < 6) throw new HttpError(400, 'Password must be at least 6 characters.');
      if (r === '/api/signup') {
        if (!name) throw new HttpError(400, 'Enter your name.');
        if (store.userByEmail(email)) throw new HttpError(409, 'That email already has an account. Log in instead.');
        const salt = crypto.randomBytes(16).toString('hex');
        const id = store.createUser(name, email, salt, scrypt(pass, salt));
        return send(res, 200, login(store.userById(id)));
      }
      const u = store.userByEmail(email);
      if (!u) { fail(ip); throw new HttpError(401, 'No account with that email. Sign up first.'); }
      if (!same(scrypt(pass, u.salt), u.hash)) { fail(ip); throw new HttpError(401, 'Wrong password.'); }
      return send(res, 200, login(u));
    }

    if (r === '/api/guest' && m === 'POST') {
      const now = Date.now(), a = (guests.get(ip) || []).filter((t) => now - t < 600000);
      if (a.length >= 20) throw new HttpError(429, 'Too many guest logins. Wait a few minutes.');
      a.push(now); guests.set(ip, a);
      const name = String((await readBody(req)).name || '').trim().slice(0, 30);
      if (!name) throw new HttpError(400, 'Enter a username.');
      const salt = crypto.randomBytes(16).toString('hex'); // random password nobody knows: guests have no password
      const id = store.createUser(name, 'guest-' + crypto.randomBytes(8).toString('hex') + '@guest.local', salt, scrypt(crypto.randomBytes(16).toString('hex'), salt));
      return send(res, 200, login(store.userById(id)));
    }

    if (r === '/api/logout' && m === 'POST') { try { store.deleteSession(authed(req).th); } catch (e) { /* already out */ } return send(res, 200, { ok: true }); }
    if (r === '/api/me' && m === 'GET') { const u = authed(req).user; return send(res, 200, { user: { id: String(u.id), name: u.name, email: u.email } }); }

    if (r === '/api/data' && m === 'GET') {
      const d = store.getData(authed(req).user.id);
      return send(res, 200, d ? { data: d.data, updatedAt: d.updatedAt } : { data: null, updatedAt: 0 });
    }
    if (r === '/api/data' && m === 'PUT') {
      const u = authed(req).user, b = await readBody(req);
      const d = b.data, ts = Number(b.updatedAt) || 0;
      if (!d || !Array.isArray(d.roles) || !Array.isArray(d.workers)) throw new HttpError(400, 'Invalid payroll data.');
      const cur = store.getData(u.id);
      if (cur && cur.updatedAt > ts) return send(res, 200, { conflict: true, data: cur.data, updatedAt: cur.updatedAt }); // server copy is newer
      store.setData(u.id, d, ts);
      return send(res, 200, { ok: true, updatedAt: ts });
    }
    throw new HttpError(404, 'Not found.');
  }

  function serveStatic(req, res, url) {
    let p = decodeURIComponent(url.pathname);
    if (p === '/') p = '/index.html';
    const file = path.normalize(path.join(PUBLIC, p));
    if (file !== PUBLIC && !file.startsWith(PUBLIC + path.sep)) { res.writeHead(403); return res.end('Forbidden'); }
    fs.readFile(file, (err, buf) => {
      if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
      res.end(req.method === 'HEAD' ? undefined : buf);
    });
  }

  return (req, res) => {
    let url;
    try { url = new URL(req.url, 'http://localhost'); } catch (e) { res.writeHead(400); return res.end(); }
    if (url.pathname.startsWith('/api/')) {
      api(req, res, url).catch((e) => send(res, e.status || 500, { error: e.status ? e.message : 'Server error.' }));
    } else if (req.method === 'GET' || req.method === 'HEAD') {
      try { serveStatic(req, res, url); } catch (e) { res.writeHead(400); res.end(); }
    } else { res.writeHead(405); res.end(); }
  };
}

function start(opts) {
  opts = opts || {};
  const port = opts.port || Number(process.env.PORT) || 3000;
  const host = opts.host || process.env.HOST || '0.0.0.0'; // 0.0.0.0 lets a phone on the same Wi-Fi open it too
  const store = openStore(opts.dataDir || path.join(__dirname, 'data'));
  const server = http.createServer(createApp(store));
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve({ server, store, port }));
  });
}

module.exports = { start };

if (require.main === module) {
  start().then(({ store, port }) => {
    console.log('\nCrew Payroll is running (database: ' + store.kind + ')\n');
    console.log('  This computer:  http://localhost:' + port);
    console.log('  Desktop view:   http://localhost:' + port + '/?view=desktop');
    console.log('  Mobile view:    http://localhost:' + port + '/?view=mobile');
    Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal)
      .forEach((i) => console.log('  Phone (same Wi-Fi): http://' + i.address + ':' + port));
    console.log('\nPress Ctrl+C to stop.\n');
  }).catch((e) => { console.error(e.code === 'EADDRINUSE' ? 'Port is already in use. Close the other copy, or run with PORT=3001.' : e); process.exit(1); });
}
