// Mota Transportación / Ride Mota — servidor sin dependencias (Node >=22)
// Base de datos SQLite (node:sqlite). En Render gratis el disco es temporal:
// los datos se pierden si el servicio se redespliega. Ver GUIA.md.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');

const PORT = process.env.PORT || 3000;
const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'ride-mota.db');
const OWNER_USER = process.env.OWNER_USER || '';
const OWNER_PASS = process.env.OWNER_PASS || '';
const BASE_PER_MILE = 2.0; // $2.00 por milla (no se muestra en la página pública)

const db = new DatabaseSync(DB_PATH);
db.exec(`
CREATE TABLE IF NOT EXISTS drivers(
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, phone TEXT UNIQUE, pass TEXT,
  vehicle TEXT, plate TEXT, seats INTEGER DEFAULT 4, approved INTEGER DEFAULT 0,
  available INTEGER DEFAULT 0, lat REAL, lng REAL, gps_at TEXT, created TEXT);
CREATE TABLE IF NOT EXISTS clients(
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, phone TEXT UNIQUE, pass TEXT, created TEXT);
CREATE TABLE IF NOT EXISTS trips(
  id INTEGER PRIMARY KEY AUTOINCREMENT, client_name TEXT, client_phone TEXT,
  pickup TEXT, stops TEXT, destination TEXT, driver_id INTEGER, miles REAL,
  price REAL, tip REAL DEFAULT 0, status TEXT DEFAULT 'pendiente', created TEXT, updated TEXT);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, role TEXT, ref_id INTEGER, created TEXT);
`);

const hash = p => { const s = crypto.randomBytes(8).toString('hex');
  return s + ':' + crypto.scryptSync(p, s, 32).toString('hex'); };
const check = (p, stored) => { if (!stored) return false; const [s, h] = stored.split(':');
  return crypto.timingSafeEqual(Buffer.from(h, 'hex'), crypto.scryptSync(p, s, 32)); };
const now = () => new Date().toISOString();
const token = () => crypto.randomBytes(24).toString('hex');

function send(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(body);
}
function body(req) { return new Promise(r => { let d = '';
  req.on('data', c => d += c); req.on('end', () => { try { r(JSON.parse(d || '{}')); } catch { r({}); } }); }); }
function auth(req) {
  const t = (req.headers.authorization || '').replace('Bearer ', '');
  if (!t) return null;
  return db.prepare('SELECT * FROM sessions WHERE token=?').get(t) || null;
}
function newSession(role, ref) { const t = token();
  db.prepare('INSERT INTO sessions VALUES(?,?,?,?)').run(t, role, ref, now()); return t; }
function dynamicRate() { // precio dinámico según demanda real de la flota
  const free = db.prepare('SELECT COUNT(*) c FROM drivers WHERE approved=1 AND available=1').get().c;
  const pending = db.prepare("SELECT COUNT(*) c FROM trips WHERE status='pendiente'").get().c;
  let factor = 1;
  if (free > 0 && pending >= free) factor = 1.4;
  else if (free > 0 && pending >= Math.ceil(free / 2) && pending > 0) factor = 1.2;
  return Math.round(BASE_PER_MILE * factor * 100) / 100;
}

const routes = {
  'GET /health': (req, res) => send(res, 200, { ok: true, app: 'Ride Mota', time: now() }),

  'GET /api/taxis': (req, res) => { // taxis disponibles, sin nombres de taxistas
    const rows = db.prepare(`SELECT id, vehicle, seats, lat, lng, gps_at FROM drivers
      WHERE approved=1 AND available=1`).all();
    send(res, 200, { taxis: rows });
  },

  'POST /api/quote': async (req, res) => { const b = await body(req);
    const miles = Math.max(0, Number(b.miles) || 0);
    const rate = dynamicRate();
    send(res, 200, { miles, price: Math.round(miles * rate * 100) / 100 });
  },

  'POST /api/order': async (req, res) => { const b = await body(req);
    if (!b.client_name || !b.client_phone || !b.pickup || !b.destination)
      return send(res, 400, { error: 'Faltan datos del viaje' });
    const miles = Math.max(0, Number(b.miles) || 0);
    const price = Math.round(miles * dynamicRate() * 100) / 100;
    const r = db.prepare(`INSERT INTO trips(client_name,client_phone,pickup,stops,destination,driver_id,miles,price,status,created,updated)
      VALUES(?,?,?,?,?,?,?,?, 'pendiente',?,?)`)
      .run(b.client_name, b.client_phone, b.pickup, b.stops || '', b.destination,
           b.driver_id || null, miles, price, now(), now());
    send(res, 200, { ok: true, trip_id: Number(r.lastInsertRowid), price, miles });
  },

  'GET /api/trip': (req, res, q) => {
    const t = db.prepare('SELECT * FROM trips WHERE id=?').get(Number(q.get('id')));
    if (!t) return send(res, 404, { error: 'Viaje no encontrado' });
    let driver = null;
    if (t.driver_id) driver = db.prepare('SELECT vehicle,lat,lng,gps_at FROM drivers WHERE id=?').get(t.driver_id);
    send(res, 200, { trip: t, driver });
  },

  'POST /api/tip': async (req, res) => { const b = await body(req);
    const t = db.prepare('SELECT * FROM trips WHERE id=?').get(Number(b.trip_id));
    if (!t) return send(res, 404, { error: 'Viaje no encontrado' });
    if (t.status !== 'completado') return send(res, 400, { error: 'La propina se agrega al final del viaje' });
    db.prepare('UPDATE trips SET tip=?, updated=? WHERE id=?').run(Number(b.tip) || 0, now(), t.id);
    send(res, 200, { ok: true, total: Math.round((t.price + (Number(b.tip) || 0)) * 100) / 100 });
  },

  'POST /api/driver/register': async (req, res) => { const b = await body(req);
    if (!b.name || !b.phone || !b.pass || !b.vehicle)
      return send(res, 400, { error: 'Faltan datos' });
    try {
      const r = db.prepare(`INSERT INTO drivers(name,phone,pass,vehicle,plate,seats,approved,created)
        VALUES(?,?,?,?,?,?,0,?)`).run(b.name, b.phone, hash(b.pass), b.vehicle, b.plate || '', Number(b.seats) || 4, now());
      send(res, 200, { ok: true, id: Number(r.lastInsertRowid),
        message: 'Registro recibido. Quedas pendiente hasta que el dueño te apruebe y pase el background check.' });
    } catch { send(res, 400, { error: 'Ese teléfono ya está registrado' }); }
  },

  'POST /api/driver/login': async (req, res) => { const b = await body(req);
    const d = db.prepare('SELECT * FROM drivers WHERE phone=?').get(b.phone || '');
    if (!d || !check(b.pass || '', d.pass)) return send(res, 401, { error: 'Teléfono o contraseña incorrectos' });
    if (!d.approved) return send(res, 403, { error: 'Tu cuenta está pendiente de aprobación' });
    send(res, 200, { ok: true, token: newSession('driver', d.id),
      driver: { id: d.id, name: d.name, vehicle: d.vehicle, available: d.available } });
  },

  'POST /api/driver/available': async (req, res) => { const s = auth(req);
    if (!s || s.role !== 'driver') return send(res, 401, { error: 'Inicia sesión' });
    const b = await body(req);
    db.prepare('UPDATE drivers SET available=? WHERE id=?').run(b.available ? 1 : 0, s.ref_id);
    send(res, 200, { ok: true, available: !!b.available });
  },

  'POST /api/driver/gps': async (req, res) => { const s = auth(req); // GPS independiente por taxista
    if (!s || s.role !== 'driver') return send(res, 401, { error: 'Inicia sesión' });
    const b = await body(req);
    db.prepare('UPDATE drivers SET lat=?, lng=?, gps_at=? WHERE id=?')
      .run(Number(b.lat), Number(b.lng), now(), s.ref_id);
    send(res, 200, { ok: true });
  },

  'GET /api/driver/trips': (req, res) => { const s = auth(req);
    if (!s || s.role !== 'driver') return send(res, 401, { error: 'Inicia sesión' });
    const rows = db.prepare(`SELECT * FROM trips WHERE driver_id=? OR (driver_id IS NULL AND status='pendiente')
      ORDER BY id DESC LIMIT 50`).all(s.ref_id);
    send(res, 200, { trips: rows });
  },

  'POST /api/driver/trip-status': async (req, res) => { const s = auth(req);
    if (!s || s.role !== 'driver') return send(res, 401, { error: 'Inicia sesión' });
    const b = await body(req);
    const allowed = ['aceptado', 'en_camino', 'llego', 'a_bordo', 'completado', 'cancelado'];
    if (!allowed.includes(b.status)) return send(res, 400, { error: 'Estado no válido' });
    db.prepare('UPDATE trips SET status=?, driver_id=?, updated=? WHERE id=?')
      .run(b.status, s.ref_id, now(), Number(b.trip_id));
    send(res, 200, { ok: true });
  },

  'POST /api/owner/login': async (req, res) => { const b = await body(req);
    if (!OWNER_USER || !OWNER_PASS)
      return send(res, 500, { error: 'El dueño debe configurar OWNER_USER y OWNER_PASS en Render' });
    if (b.user !== OWNER_USER || b.pass !== OWNER_PASS)
      return send(res, 401, { error: 'Usuario o contraseña incorrectos' });
    send(res, 200, { ok: true, token: newSession('owner', 0) });
  },

  'GET /api/owner/panel': (req, res) => { const s = auth(req);
    if (!s || s.role !== 'owner') return send(res, 401, { error: 'Inicia sesión' });
    send(res, 200, {
      drivers: db.prepare('SELECT id,name,phone,vehicle,plate,seats,approved,available,lat,lng,gps_at FROM drivers ORDER BY id DESC').all(),
      trips: db.prepare('SELECT * FROM trips ORDER BY id DESC LIMIT 100').all(),
      today_total: db.prepare(`SELECT COALESCE(SUM(price+tip),0) total FROM trips
        WHERE status='completado' AND date(created)=date('now')`).get().total
    });
  },

  'POST /api/owner/approve': async (req, res) => { const s = auth(req);
    if (!s || s.role !== 'owner') return send(res, 401, { error: 'Inicia sesión' });
    const b = await body(req);
    db.prepare('UPDATE drivers SET approved=? WHERE id=?').run(b.approved ? 1 : 0, Number(b.driver_id));
    send(res, 200, { ok: true });
  },
};

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://localhost');
  const key = req.method + ' ' + u.pathname;
  if (routes[key]) { try { await routes[key](req, res, u.searchParams); }
    catch (e) { send(res, 500, { error: 'Error del servidor' }); } return; }
  // Página principal
  const file = u.pathname === '/' ? 'index.html' : u.pathname.slice(1);
  const fp = path.join(__dirname, 'public', path.basename(file));
  if (fs.existsSync(fp)) {
    const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
    res.writeHead(200, { 'Content-Type': (types[path.extname(fp)] || 'text/plain') + '; charset=utf-8' });
    res.end(fs.readFileSync(fp));
  } else send(res, 404, { error: 'No encontrado' });
});
server.listen(PORT, () => console.log('Ride Mota en puerto ' + PORT));
