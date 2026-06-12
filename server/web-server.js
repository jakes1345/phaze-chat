'use strict';

const http        = require('http');
const fs          = require('fs');
const path        = require('path');
const crypto      = require('crypto');
const mysql       = require('mysql2/promise');
const bcrypt      = require('bcryptjs');

// ── Reserved SPA paths — must not be matched as room names ──────────────────
const spaRouteSet = new Set(['/', '/h5', '/login', '/register', '/profile', '/store',
  '/settings', '/admin', '/rooms', '/search', '/getphaze', '/gifts', '/transfer',
  '/help', '/wiki', '/flash', '/chat', '/trade', '/5050']);

// ── Config ──────────────────────────────────────────────────────────────────
const PORT     = parseInt(process.env.WEB_PORT || '8181');
const WEB_DIR  = path.resolve(__dirname, '../web');
const DB_CFG   = {
  host:     process.env.DB_HOST     || '127.0.0.1',
  port:     parseInt(process.env.DB_PORT || '3306'),
  user:     process.env.DB_USER     || 'root',
  password: process.env.DB_PASS     || '',
  database: process.env.DB_NAME     || 'pulse',
  ssl:      process.env.DB_SSL === '1' ? { rejectUnauthorized: false } : undefined,
  waitForConnections: true,
  connectionLimit:    10,
  // Aiven kills idle connections; keep-alive stops dead-socket errors
  enableKeepAlive: true,
  keepAliveInitialDelay: 10000,
};

// A dropped DB socket or stray rejection must not kill the whole site
process.on('uncaughtException',  err => console.error('[web-server] uncaughtException:', err));
process.on('unhandledRejection', err => console.error('[web-server] unhandledRejection:', err));
const SALT         = process.env.DB_SALT        || 'change_me_in_production';
const STARTING_BALANCE = 300;
const STARTING_DAYS = 15;
const COOKIE_NAME   = 'ph_sess';
const COOKIE_TTL    = 30 * 24 * 3600; // 30 days in seconds

// ── DB pool ──────────────────────────────────────────────────────────────────
let pool;
async function db() {
  if (!pool) pool = mysql.createPool(DB_CFG);
  return pool;
}
async function query(sql, params = []) {
  const p = await db();
  const [rows] = await p.execute(sql, params);
  return rows;
}
async function fetchOne(sql, params = []) {
  const rows = await query(sql, params);
  return rows[0] ?? null;
}

// ── Auth helpers ─────────────────────────────────────────────────────────────

function hashRememberToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function verifyLegacyHash(str, hash, algo = 'sha512') {
  if (!str || !hash) return false;
  const saltLen = ((str.length % 3) + 1) * 5;
  const baseHash = crypto.createHash(algo).update('1').digest('hex');
  const pos  = (str.length << 2) % baseHash.length;
  const salt = hash.slice(pos, pos + saltLen);
  if (!salt) return false;
  const rebuilt = buildLegacyHash(str, salt, algo);
  return rebuilt === hash;
}

function buildLegacyHash(str, rawsalt, algo = 'sha512') {
  const loc0 = crypto.createHash('sha1').update(rawsalt).digest('hex');
  const loc1 = crypto.createHash('sha1').update(str).digest('hex');
  let interleaved = '';
  for (let i = 0; i < loc0.length; i++) interleaved += loc0[i] + (loc1[i] || '');
  const hashed = crypto.createHash(algo).update(interleaved).digest('hex');
  const pos    = (str.length << 2) % hashed.length;
  return hashed.slice(0, pos) + rawsalt + hashed.slice(pos);
}

async function verifyPassword(plain, hash) {
  if (!hash) return false;
  // bcrypt
  if (hash.startsWith('$2')) return bcrypt.compare(plain, hash);
  // legacy MD5
  if (hash.length === 32 && /^[0-9a-f]+$/.test(hash)) {
    const md5 = v => crypto.createHash('md5').update(v).digest('hex');
    return md5(plain) === hash || md5(md5(plain)) === hash;
  }
  // legacy sha512+salt
  return verifyLegacyHash(plain, hash);
}

async function hashPassword(plain) {
  return bcrypt.hash(plain, 10);
}

// ── Session store (sessions table — many concurrent sessions per user) ───────
async function createSession(userId) {
  const token     = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashRememberToken(token);
  await query(
    'INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?,?,DATE_ADD(NOW(), INTERVAL ? SECOND))',
    [tokenHash, userId, COOKIE_TTL]
  );
  // opportunistic cleanup of expired sessions
  query('DELETE FROM sessions WHERE expires_at < NOW()').catch(() => {});
  return `${userId}:${token}`;
}

async function resolveSession(cookieVal) {
  if (!cookieVal || !cookieVal.includes(':')) return null;
  const [uidStr, token] = cookieVal.split(':', 2);
  const uid = parseInt(uidStr);
  if (!uid || !token || token.length !== 64) return null;
  const tokenHash = hashRememberToken(token);
  const sess = await fetchOne(
    'SELECT user_id FROM sessions WHERE token_hash=? AND user_id=? AND expires_at > NOW() LIMIT 1',
    [tokenHash, uid]
  ).catch(() => null);
  let validUid = sess ? sess.user_id : 0;
  if (!validUid) {
    // legacy fallback: pre-sessions-table cookies validated against users.loginKey
    const legacy = await fetchOne('SELECT id, loginKey FROM users WHERE id=? LIMIT 1', [uid]);
    if (!legacy?.loginKey || legacy.loginKey.length !== tokenHash.length) return null;
    if (!crypto.timingSafeEqual(Buffer.from(legacy.loginKey), Buffer.from(tokenHash))) return null;
    validUid = uid;
    // upgrade legacy cookie to a sessions row so future logins don't kill it
    query('INSERT IGNORE INTO sessions (token_hash, user_id, expires_at) VALUES (?,?,DATE_ADD(NOW(), INTERVAL ? SECOND))',
      [tokenHash, uid, COOKIE_TTL]).catch(() => {});
  }
  return fetchOne('SELECT * FROM users WHERE id=? AND activated=1 AND locked=0 LIMIT 1', [validUid]);
}

// ── Cookie parsing ────────────────────────────────────────────────────────────
function parseCookies(req) {
  const raw = req.headers.cookie || '';
  return Object.fromEntries(raw.split(';').map(s => {
    const i = s.indexOf('=');
    return i < 0 ? [s.trim(), ''] : [s.slice(0, i).trim(), decodeURIComponent(s.slice(i + 1).trim())];
  }));
}

function setCookie(res, name, value, opts = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`];
  if (opts.maxAge) parts.push(`Max-Age=${opts.maxAge}`);
  parts.push('Path=/');
  parts.push('HttpOnly');
  parts.push('SameSite=Lax');
  res.setHeader('Set-Cookie', parts.join('; '));
}

// ── MIME types ────────────────────────────────────────────────────────────────
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css':  'text/css',
  '.js':   'application/javascript',
  '.json': 'application/json',
  '.png':  'image/png',
  '.jpg':  'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif':  'image/gif',
  '.svg':  'image/svg+xml',
  '.ico':  'image/x-icon',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2':'font/woff2',
  '.ttf':  'font/ttf',
  '.mp3':  'audio/mpeg',
  '.ogg':  'audio/ogg',
  '.wav':  'audio/wav',
  '.swf':  'application/x-shockwave-flash',
  '.wasm': 'application/wasm',
  '.xml':  'application/xml',
};

// ── HTTP helpers ──────────────────────────────────────────────────────────────
function json(res, data, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

function badRequest(res, msg) { json(res, { error: msg }, 400); }
function unauthorized(res)    { json(res, { error: 'Unauthorized' }, 401); }
function notFound(res)        { json(res, { error: 'Not found' }, 404); }

async function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', c => { data += c; if (data.length > 1e6) reject(new Error('too large')); });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

async function bodyJSON(req) {
  const raw = await readBody(req);
  try { return JSON.parse(raw); } catch { return {}; }
}

function serveStatic(res, filePath) {
  const ext  = path.extname(filePath).toLowerCase();
  const mime = MIME[ext] || 'application/octet-stream';
  const stream = fs.createReadStream(filePath);
  stream.on('error', () => {
    res.writeHead(404); res.end('Not found');
  });
  res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'max-age=300' });
  stream.pipe(res);
}

function serveIndex(res) {
  serveStatic(res, path.join(WEB_DIR, 'index.html'));
}

// ── WS URL helper (sent to client) ───────────────────────────────────────────
function wsUrl(req) {
  const proto = req.headers['x-forwarded-proto'] || req.headers['fly-forwarded-proto'] || '';
  const host  = req.headers['x-forwarded-host']  || req.headers.host || 'localhost';
  // Treat any non-localhost host as HTTPS if proto header is missing (Fly.io edge always TLS)
  const isLocal = host.startsWith('localhost') || host.startsWith('127.');
  const wsProto = (proto === 'https' || (!proto && !isLocal)) ? 'wss' : 'ws';
  return `${wsProto}://${host}/ws`;
}

// ── Route handlers ────────────────────────────────────────────────────────────

// GET /api/me — current user
async function handleMe(req, res) {
  const cookies = parseCookies(req);
  const user    = await resolveSession(cookies[COOKIE_NAME]);
  if (!user) return json(res, { user: null });
  const ownedRows = await query(
    'SELECT power_id FROM user_powers WHERE user_id=?', [user.id]
  ).catch(() => []);
  json(res, {
    user: {
      id: user.id, username: user.username,
      nickname: user.nickname || user.username,
      avatar: user.avatar, rank: user.rank,
      xats: user.xats, days: user.days,
      phaze: user.xats,  // alias so store code works with either field
      k1: user.k, k2: user.k2,
      ownedPowers: ownedRows.map(r => r.power_id),
    },
  });
}

// POST /api/auth/login
async function handleLogin(req, res) {
  const body = await bodyJSON(req);
  const { username, password } = body;
  if (!username || !password) return badRequest(res, 'username and password required');

  const user = await fetchOne(
    'SELECT * FROM users WHERE username=? AND activated=1 AND locked=0 LIMIT 1', [username]
  );
  if (!user || !(await verifyPassword(password, user.password))) {
    return json(res, { error: 'Invalid username or password' }, 401);
  }

  const sessVal = await createSession(user.id);
  setCookie(res, COOKIE_NAME, sessVal, { maxAge: COOKIE_TTL });
  json(res, {
    ok: true,
    user: {
      id: user.id, username: user.username,
      nickname: user.nickname || user.username,
      avatar: user.avatar, rank: user.rank,
      xats: user.xats, days: user.days,
      k1: user.k, k2: user.k2,
    },
  });
}

// POST /api/auth/register
async function handleRegister(req, res) {
  const body = await bodyJSON(req);
  const { username, nickname, email, password } = body;

  if (!username || !password) return badRequest(res, 'username and password required');
  if (password.length < 6) return badRequest(res, 'password must be at least 6 characters');
  if (!/^[A-Za-z0-9_]{3,20}$/.test(username)) return badRequest(res, 'invalid username (3-20 alphanumeric)');

  const existing = await fetchOne('SELECT id FROM users WHERE username=? LIMIT 1', [username]);
  if (existing) return json(res, { error: 'Username taken' }, 409);

  if (email) {
    const emailTaken = await fetchOne("SELECT id FROM users WHERE email=? AND email!='' LIMIT 1", [email]);
    if (emailTaken) return json(res, { error: 'Email already registered' }, 409);
  }

  const hash   = await hashPassword(password);
  const k1     = Math.floor(Math.random() * 900000) + 100000;
  const k2     = Math.floor(Math.random() * 900000000) + 100000000;
  const avatar = Math.floor(Math.random() * 1759) + 1;

  const result = await query(
    `INSERT INTO users
     (username,nickname,email,password,avatar,url,k,k2,k3,d0,d2,xats,reserve,credit,days,
      powers,enabled,dO,desc,transferblock,connectedlast,rank,loginKey,xavi,custpawn,trolls,activated)
     VALUES (?,?,?,?,?,?,?,?,0,0,0,?,0,0,?,?,1,'','',0,'0',1,'','','',1)`,
    [username, nickname||username, email||'', hash, String(avatar), '', k1, k2,
     STARTING_BALANCE, STARTING_DAYS, '0,0,0,0,0,0,0,0,0,0,0,0,0']
  );
  const newId = result.insertId;

  const sessVal = await createSession(newId);
  setCookie(res, COOKIE_NAME, sessVal, { maxAge: COOKIE_TTL });
  json(res, { ok: true, id: newId });
}

// POST /api/auth/logout — ends THIS session only, other devices stay logged in
async function handleLogout(req, res) {
  const cookies = parseCookies(req);
  const val = cookies[COOKIE_NAME];
  if (val && val.includes(':')) {
    const token = val.split(':', 2)[1] || '';
    if (token.length === 64) {
      await query('DELETE FROM sessions WHERE token_hash=?', [hashRememberToken(token)]).catch(() => {});
    }
  }
  setCookie(res, COOKIE_NAME, '', { maxAge: 0 });
  json(res, { ok: true });
}

// GET /api/rooms[?q=&sort=popular|az|new&limit=50]
async function handleRooms(req, res) {
  const url   = new URL(req.url, 'http://localhost');
  const q     = (url.searchParams.get('q') || '').trim();
  const sort  = url.searchParams.get('sort') || 'popular';
  const limit = Math.min(parseInt(url.searchParams.get('limit') || '50') || 50, 200);
  // promoted rooms float to the top regardless of sort
  const promoted = '(promoted_until IS NOT NULL AND promoted_until > NOW()) DESC';
  const orderBy = promoted + ', ' + (sort === 'az' ? 'name ASC' : sort === 'new' ? 'id DESC' : 'users DESC, id ASC');
  let rooms;
  // limit is parseInt'd + clamped above; inlined because MySQL 8 prepared
  // statements reject a bound LIMIT ? param via pool.execute()
  if (q) {
    rooms = await query(
      `SELECT id, name, topic, \`desc\`, bg, icon, users, max_users, featured, (promoted_until IS NOT NULL AND promoted_until > NOW()) AS promoted FROM chats WHERE name LIKE ? OR topic LIKE ? OR \`desc\` LIKE ? ORDER BY ${orderBy} LIMIT ${limit}`,
      [`%${q}%`, `%${q}%`, `%${q}%`]
    ).catch(() => []);
  } else {
    rooms = await query(
      `SELECT id, name, topic, \`desc\`, bg, icon, users, max_users, featured, (promoted_until IS NOT NULL AND promoted_until > NOW()) AS promoted FROM chats ORDER BY ${orderBy} LIMIT ${limit}`
    ).catch(() => []);
  }
  json(res, rooms);
}

// GET /api/room/:id/config
async function handleRoomConfigGet(req, res, roomId) {
  const room = await fetchOne('SELECT * FROM chats WHERE id=? LIMIT 1', [roomId]);
  if (!room) return notFound(res);
  json(res, room);
}

// PATCH /api/room/:id/config
async function handleRoomConfigPatch(req, res, roomId, user) {
  if (!user) return unauthorized(res);
  const room = await fetchOne('SELECT * FROM chats WHERE id=? LIMIT 1', [roomId]);
  if (!room) return notFound(res);
  // Must be owner of the room or admin (rank >= 4)
  const isAdmin = (user.rank >= 4);
  const isOwner = (room.owner_uid === user.id);
  if (!isAdmin && !isOwner) return json(res, { error: 'Forbidden' }, 403);

  const body     = await bodyJSON(req);
  const allowed  = ['name','desc','bg','btn_color','page_bg','iframe','bg_portrait','bg_landscape',
                     'radio','welcome_msg','max_users','member_only','reg_only','incognito',
                     'no_store','strict_ban','no_sound','announce'];
  const patch    = {};
  for (const k of allowed) {
    if (k in body) patch[k] = body[k];
  }
  if (!Object.keys(patch).length) return badRequest(res, 'nothing to update');

  const sets   = Object.keys(patch).map(k => `\`${k}\`=?`).join(',');
  const vals   = [...Object.values(patch), roomId];
  await query(`UPDATE chats SET ${sets} WHERE id=?`, vals);
  json(res, { ok: true });
}

// GET /api/room/:id/members
async function handleRoomMembers(req, res, roomId) {
  const members = await query(
    'SELECT id, username, nickname, avatar, rank FROM users WHERE rank >= 1 ORDER BY rank DESC, id ASC LIMIT 200'
  );
  json(res, members.map(m => ({
    id: m.id, name: m.nickname || m.username,
    avatar: m.avatar, rank: rankLabel(m.rank),
  })));
}

// GET /api/store/powers
// GET /flash or /flash/RoomName — serves the Ruffle Flash chat embed
async function handleFlashPage(req, res) {
  const cookies = parseCookies(req);
  const user    = await resolveSession(cookies[COOKIE_NAME]);
  const url     = new URL(req.url, 'http://localhost');
  const seg     = url.pathname.replace(/^\/flash\/?/, '');

  let room = null;
  if (seg && /^\d+$/.test(seg)) {
    room = await fetchOne('SELECT * FROM chats WHERE id=? LIMIT 1', [parseInt(seg)]);
  } else if (seg) {
    room = await fetchOne('SELECT * FROM chats WHERE name=? LIMIT 1', [seg]);
  } else if (url.searchParams.get('id')) {
    room = await fetchOne('SELECT * FROM chats WHERE id=? LIMIT 1', [url.searchParams.get('id')]);
  }
  if (!room) room = await fetchOne('SELECT * FROM chats WHERE id=1 LIMIT 1').catch(() => null);
  const chatId = room ? room.id : 1;
  const chatName = room ? room.name : 'Chat';
  const gb = require('crypto').createHash('md5').update('friday_' + chatId + '_gb').digest('hex').slice(0, 8);

  const nick  = user ? (user.nickname || user.username) : 'Guest' + Math.floor(Math.random() * 9000 + 1000);
  const av    = user ? Math.max(1, Math.min(1759, parseInt(user.avatar) || 1)) : 1;
  const uid   = user ? user.id   : 0;
  const k1    = user ? (user.k  || '0') : '0';
  const k2    = user ? (user.k2 || '0') : '0';
  const isAdmin = user && (user.rank || 0) >= 4;
  const rankStr = isAdmin ? '1' : '0';

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc2(chatName)} – PHAZE Flash</title>
<style>
*{box-sizing:border-box}
html,body{margin:0;padding:0;background:#07070f;height:100vh;overflow:hidden;font-family:Tahoma,Arial,sans-serif;color:#ddd}
#ph-nav{display:flex;align-items:center;gap:10px;padding:8px 16px;background:rgba(10,10,20,.95);border-bottom:1px solid rgba(124,58,237,.25);height:46px;position:fixed;top:0;left:0;right:0;z-index:200}
#ph-nav .brand{font-size:16px;font-weight:900;color:#a78bfa;text-decoration:none;letter-spacing:.04em}
#ph-nav a{color:#94a3b8;text-decoration:none;font-size:11px}
#ph-nav a:hover{color:#e2e8f0}
#ph-nav .spacer{flex:1}
.room-badge{background:rgba(124,58,237,.18);border:1px solid rgba(124,58,237,.35);border-radius:6px;padding:3px 9px;font-size:11px;font-weight:600;color:#a78bfa}
#page-body{display:flex;padding-top:46px;height:100vh}
#sidebar{width:44px;flex-shrink:0;background:#0a0a15;border-right:1px solid rgba(124,58,237,.12);display:flex;flex-direction:column;align-items:center;padding:6px 0;gap:2px;z-index:100}
.sb-btn{width:36px;height:36px;border-radius:7px;display:flex;align-items:center;justify-content:center;background:none;border:none;cursor:pointer;text-decoration:none;transition:background .12s;position:relative;flex-shrink:0;font-size:18px;color:rgba(255,255,255,.5)}
.sb-btn:hover{background:rgba(124,58,237,.18);color:#a78bfa}
.sb-btn.active{background:rgba(124,58,237,.25);color:#a78bfa}
.sb-spacer{flex:1}
#chat-area{flex:1;display:flex;align-items:center;justify-content:center;background:#08080f;overflow:hidden;min-width:0}
#ruffle-container{width:min(900px,calc(100vw - 44px),calc((100vh - 46px) * 4/3));height:min(675px,calc(100vh - 46px),calc((100vw - 44px) * 3/4));display:block;line-height:0}
ruffle-player{width:100%!important;height:100%!important;display:block}
</style>
</head>
<body>
<nav id="ph-nav">
  <a class="brand" href="/">PHAZE</a>
  <span class="room-badge">● ${esc2(chatName)}</span>
  <a href="/">Rooms</a>
  <a href="/store">Store</a>
  <a href="/${encodeURIComponent(chatName)}">HTML5 version</a>
  <div class="spacer"></div>
  ${user ? `<img src="/web_gear/av/${av}.png" style="width:26px;height:26px;border-radius:50%;border:1.5px solid #7c3aed" alt="">
  <span style="font-size:11px;color:#94a3b8">${esc2(nick)}</span>
  <a href="/logout">Logout</a>` : `<a href="/login">Login</a><a href="/register">Register</a>`}
</nav>
<div id="page-body">
  <aside id="sidebar">
    <button class="sb-btn" title="Rooms" onclick="location='/'">🏠</button>
    <button class="sb-btn" title="Store" onclick="location='/store'">⬡</button>
    <button class="sb-btn" title="Profile" onclick="location='/profile'">👤</button>
    <div class="sb-spacer"></div>
    ${isAdmin ? `<button class="sb-btn" title="Edit Room" onclick="location='/editchat?id=${chatId}'">⚙️</button>` : ''}
    <button class="sb-btn" title="HTML5 Chat" onclick="location='/${encodeURIComponent(chatName)}'">💬</button>
  </aside>
  <div id="chat-area">
    <div id="ruffle-container"></div>
  </div>
</div>
<script src="/ruffle/ruffle.js"></script>
<script>
window.RufflePlayer = window.RufflePlayer || {};
window.RufflePlayer.config = { logLevel: "error", preferredRenderer: "webgl" };
(function() {
  const ruffle = window.RufflePlayer.newest();
  const player = ruffle.createPlayer();
  document.getElementById('ruffle-container').appendChild(player);
  player.style.width = '100%'; player.style.height = '100%';
  player.load({
    url: '/chat.swf?v=3',
    parameters: {
      id: ${chatId}, xc: ${room ? (room.ch || 0) : 0}, cn: ${JSON.stringify(chatName)},
      gb: ${JSON.stringify(gb)}, UserId: ${uid}, k1: ${JSON.stringify(k1)}, k2: ${JSON.stringify(k2)},
      pass: ${rankStr}, usedomain: '', chatdomain: '/web_gear/chat/',
      imagedomain: '/assets/img/', flashdomain: '/web_gear/flash/'
    }
  });
})();
</script>
</body></html>`;

  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(html);
}

// Simple HTML escaper for template literals (not the esc() fn used in JSON context)
function esc2(s) { return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }

async function handleFeatured(req, res) {
  const room = await fetchOne('SELECT id, name, topic, bg, icon, users, max_users FROM chats WHERE featured=1 LIMIT 1').catch(() => null);
  json(res, room || null);
}

async function handleStorePowers(req, res) {
  const powers = await query('SELECT id, name, type, description, icon, price AS phaze_price, power_num, sort_order FROM store_powers WHERE active=1 ORDER BY type, sort_order, name').catch(() => []);
  json(res, powers);
}

async function handlePowersCatalog(req, res) {
  const powers = await query('SELECT name, power_num FROM store_powers WHERE active=1').catch(() => []);
  json(res, powers);
}

// GET /api/profile/:id
async function handleProfile(req, res, uid) {
  const user = await fetchOne(
    'SELECT id, username, nickname, avatar, xats, days, `rank` FROM users WHERE id=? AND activated=1 LIMIT 1', [uid]
  );
  if (!user) return notFound(res);
  json(res, { id: user.id, username: user.username, nickname: user.nickname, avatar: user.avatar, xats: user.xats || 0, days: user.days || 0, rank: user.rank || 0 });
}

// POST /api/settings/nickname
async function handleSetNickname(req, res) {
  const cookies = parseCookies(req);
  const user    = await resolveSession(cookies[COOKIE_NAME]);
  if (!user) return unauthorized(res);
  const { nickname } = await bodyJSON(req);
  if (!nickname || nickname.length > 40) return badRequest(res, 'invalid nickname');
  await query('UPDATE users SET nickname=? WHERE id=?', [nickname, user.id]);
  json(res, { ok: true });
}

// POST /api/settings/password
async function handleSetPassword(req, res) {
  const cookies = parseCookies(req);
  const user    = await resolveSession(cookies[COOKIE_NAME]);
  if (!user) return unauthorized(res);
  const { oldPassword, newPassword } = await bodyJSON(req);
  if (!oldPassword || !newPassword) return badRequest(res, 'missing fields');
  if (newPassword.length < 6) return badRequest(res, 'password too short');
  const full = await fetchOne('SELECT password FROM users WHERE id=? LIMIT 1', [user.id]);
  if (!full || !(await verifyPassword(oldPassword, full.password))) return json(res, { error: 'Current password incorrect' }, 401);
  const hash = await hashPassword(newPassword);
  await query('UPDATE users SET password=? WHERE id=?', [hash, user.id]);
  json(res, { ok: true });
}

// GET /api/friends
async function handleFriends(req, res, user) {
  if (!user) return unauthorized(res);
  const friends = await query(
    `SELECT u.id AS uid, u.username, u.nickname, u.avatar
     FROM friends f JOIN users u ON u.id = f.friend_uid
     WHERE f.uid = ? AND u.activated = 1`,
    [user.id]
  );
  json(res, friends);
}

// GET /api/ws-url — lets the client know the correct WS endpoint
async function handleWsUrl(req, res) {
  json(res, { url: wsUrl(req) });
}

function rankLabel(r) {
  if (r >= 5) return 'Main Owner';
  if (r >= 4) return 'Admin';
  if (r >= 3) return 'Owner';
  if (r >= 2) return 'Moderator';
  if (r >= 1) return 'Member';
  return 'Guest';
}

// ── SPA page — sends index.html with injected config JSON ─────────────────────
async function handleSpaPage(req, res) {
  const cookies   = parseCookies(req);
  const user      = await resolveSession(cookies[COOKIE_NAME]);

  // Parse room ID from URL: /h5/RoomName or /?id=X
  const url     = new URL(req.url, 'http://localhost');
  const m       = url.pathname.match(/^\/h5\/([A-Za-z0-9_-]{1,32})$/);
  let room = null;

  const chatMatch = url.pathname.match(/^\/chat\/(\d+)$/);
  const slashName = url.pathname.match(/^\/([A-Za-z0-9_-]{1,32})$/);
  if (m) {
    room = await fetchOne('SELECT * FROM chats WHERE name=? LIMIT 1', [m[1]]);
  } else if (chatMatch) {
    room = await fetchOne('SELECT * FROM chats WHERE id=? LIMIT 1', [parseInt(chatMatch[1])]);
  } else if (url.searchParams.get('id')) {
    room = await fetchOne('SELECT * FROM chats WHERE id=? LIMIT 1', [url.searchParams.get('id')]);
  } else if (slashName && !spaRouteSet.has(url.pathname)) {
    room = await fetchOne('SELECT * FROM chats WHERE name=? LIMIT 1', [slashName[1]]).catch(() => null);
  }

  // Read index.html and inject <script id="phaze-config"> block
  const indexPath = path.join(WEB_DIR, 'index.html');
  let html;
  try { html = fs.readFileSync(indexPath, 'utf8'); } catch {
    res.writeHead(500); res.end('index.html not found'); return;
  }

  const nick  = user ? (user.nickname || user.username) : 'Guest' + Math.floor(Math.random() * 9000 + 1000);
  const av    = user ? Math.max(1, Math.min(1759, parseInt(user.avatar) || 1)) : 1;
  const rankN = user ? (user.rank || 0) : 0;
  const rankS = rankN >= 5 ? 'mainowner' : rankN >= 4 ? 'admin' : rankN >= 3 ? 'owner' : rankN >= 2 ? 'mod' : rankN >= 1 ? 'member' : 'guest';

  const config = {
    wsUrl:    wsUrl(req),
    uid:      user ? user.id   : 0,
    k1:       user ? user.k    : '0',
    k2:       user ? user.k2   : '0',
    username: nick,
    avatar:   av,
    rank:     rankS,
    roomId:   room ? room.id   : null,
    roomName: room ? room.name : null,
    roomBg:   room ? (room.bg || '') : '',
    radioUrl: room ? (room.radio || '') : '',
    announce: room ? (room.announce || '') : '',
  };

  const injection = `\n<script id="phaze-server-config">window.__PHAZE_CONFIG__=${JSON.stringify(config)};</script>`;
  html = html.replace('</head>', injection + '\n</head>');

  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(html);
}

// ── Router ────────────────────────────────────────────────────────────────────
const server = http.createServer(async (req, res) => {
  const url    = new URL(req.url, 'http://localhost');
  const pth    = url.pathname;
  const method = req.method.toUpperCase();

  // CORS for local dev
  res.setHeader('Access-Control-Allow-Origin', req.headers.origin || '*');
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  if (method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

  try {
    // ── API routes ──────────────────────────────────────────────────────────
    if (pth === '/api/me') return handleMe(req, res);
    if (pth === '/api/ws-url') return handleWsUrl(req, res);
    if (pth === '/api/auth/login'    && method === 'POST') return handleLogin(req, res);
    if (pth === '/api/auth/register' && method === 'POST') return handleRegister(req, res);
    if (pth === '/api/auth/logout'   && method === 'POST') return handleLogout(req, res);
    if (pth === '/api/rooms'         && method === 'GET')  return handleRooms(req, res);
    if (pth === '/api/featured'      && method === 'GET')  return handleFeatured(req, res);
    if (pth === '/api/store/powers'  && method === 'GET')  return handleStorePowers(req, res);
    if (pth === '/api/powers/catalog' && method === 'GET') return handlePowersCatalog(req, res);
    if (pth === '/api/store/buy'     && method === 'POST') {
      const cookies = parseCookies(req);
      const me = await resolveSession(cookies[COOKIE_NAME]);
      if (!me) return unauthorized(res);
      const { powerId } = await bodyJSON(req);
      if (!powerId) return badRequest(res, 'powerId required');
      const power = await fetchOne('SELECT id, name, price AS phaze_price FROM store_powers WHERE id=? AND active=1 LIMIT 1', [parseInt(powerId)]);
      if (!power) return json(res, { error: 'Power not found' }, 404);
      const already = await fetchOne('SELECT id FROM user_powers WHERE user_id=? AND power_id=? LIMIT 1', [me.id, power.id]);
      if (already) return json(res, { error: 'You already own this power' }, 409);
      const bal = await fetchOne('SELECT xats FROM users WHERE id=? LIMIT 1', [me.id]);
      if (!bal || (bal.xats || 0) < power.phaze_price) return json(res, { error: 'Insufficient Phaze balance' }, 400);
      await query('UPDATE users SET xats=xats-? WHERE id=? AND xats>=?', [power.phaze_price, me.id, power.phaze_price]);
      await query('INSERT INTO user_powers (user_id, power_id) VALUES (?,?)', [me.id, power.id]);
      await query('INSERT INTO phaze_tx (user_id, delta, reason, ref_id) VALUES (?,?,?,?)', [me.id, -power.phaze_price, `Purchased: ${power.name}`, power.id]);
      const updated = await fetchOne('SELECT xats FROM users WHERE id=? LIMIT 1', [me.id]);
      return json(res, { ok: true, newBalance: updated?.xats || 0, powerId: power.id });
    }
    // ── Trade market: player-to-player power listings ─────────────────────
    if (pth === '/api/market' && method === 'GET') {
      const rows = await query(
        `SELECT ml.id, ml.price, ml.created_at, ml.seller_id,
                u.nickname AS seller_name, u.avatar AS seller_avatar,
                sp.id AS power_id, sp.name, sp.display_name, sp.type, sp.description
         FROM market_listings ml
         JOIN users u ON u.id = ml.seller_id
         JOIN store_powers sp ON sp.id = ml.power_id
         WHERE ml.status='active' ORDER BY ml.created_at DESC LIMIT 100`
      ).catch(() => []);
      return json(res, rows);
    }
    if (pth === '/api/market/mine' && method === 'GET') {
      const cookies = parseCookies(req);
      const me = await resolveSession(cookies[COOKIE_NAME]);
      if (!me) return unauthorized(res);
      const rows = await query(
        `SELECT ml.id, ml.price, ml.status, ml.created_at, sp.name, sp.display_name
         FROM market_listings ml JOIN store_powers sp ON sp.id = ml.power_id
         WHERE ml.seller_id=? ORDER BY ml.created_at DESC LIMIT 50`, [me.id]
      ).catch(() => []);
      return json(res, rows);
    }
    if (pth === '/api/market/list' && method === 'POST') {
      const cookies = parseCookies(req);
      const me = await resolveSession(cookies[COOKIE_NAME]);
      if (!me) return unauthorized(res);
      const { powerId, price } = await bodyJSON(req);
      const pid = parseInt(powerId), pr = parseInt(price);
      if (!pid || !pr || pr < 1 || pr > 1000000) return badRequest(res, 'invalid power or price (1-1,000,000)');
      const owned = await fetchOne('SELECT id FROM user_powers WHERE user_id=? AND power_id=? LIMIT 1', [me.id, pid]);
      if (!owned) return json(res, { error: 'You do not own this power' }, 400);
      const listed = await fetchOne("SELECT id FROM market_listings WHERE seller_id=? AND power_id=? AND status='active' LIMIT 1", [me.id, pid]);
      if (listed) return json(res, { error: 'You already have this power listed' }, 409);
      await query('INSERT INTO market_listings (seller_id, power_id, price) VALUES (?,?,?)', [me.id, pid, pr]);
      return json(res, { ok: true });
    }
    if (pth === '/api/market/cancel' && method === 'POST') {
      const cookies = parseCookies(req);
      const me = await resolveSession(cookies[COOKIE_NAME]);
      if (!me) return unauthorized(res);
      const { listingId } = await bodyJSON(req);
      const r = await query("UPDATE market_listings SET status='cancelled' WHERE id=? AND seller_id=? AND status='active'", [parseInt(listingId) || 0, me.id]);
      if (!r.affectedRows) return json(res, { error: 'Listing not found' }, 404);
      return json(res, { ok: true });
    }
    if (pth === '/api/market/buy' && method === 'POST') {
      const cookies = parseCookies(req);
      const me = await resolveSession(cookies[COOKIE_NAME]);
      if (!me) return unauthorized(res);
      const { listingId } = await bodyJSON(req);
      const lst = await fetchOne(
        `SELECT ml.*, sp.name AS power_name FROM market_listings ml
         JOIN store_powers sp ON sp.id=ml.power_id
         WHERE ml.id=? AND ml.status='active' LIMIT 1`, [parseInt(listingId) || 0]);
      if (!lst) return json(res, { error: 'Listing not found or already sold' }, 404);
      if (lst.seller_id === me.id) return json(res, { error: 'Cannot buy your own listing' }, 400);
      const alreadyOwn = await fetchOne('SELECT id FROM user_powers WHERE user_id=? AND power_id=? LIMIT 1', [me.id, lst.power_id]);
      if (alreadyOwn) return json(res, { error: 'You already own this power' }, 409);
      // Seller must still own it (could have gifted it away since listing)
      const sellerOwns = await fetchOne('SELECT id FROM user_powers WHERE user_id=? AND power_id=? LIMIT 1', [lst.seller_id, lst.power_id]);
      if (!sellerOwns) {
        await query("UPDATE market_listings SET status='cancelled' WHERE id=?", [lst.id]);
        return json(res, { error: 'Seller no longer owns this power' }, 410);
      }
      // Claim the listing first — atomic guard against double-buys
      const claim = await query("UPDATE market_listings SET status='sold', buyer_id=?, sold_at=NOW() WHERE id=? AND status='active'", [me.id, lst.id]);
      if (!claim.affectedRows) return json(res, { error: 'Listing was just sold' }, 409);
      const debit = await query('UPDATE users SET xats=xats-? WHERE id=? AND xats>=?', [lst.price, me.id, lst.price]);
      if (!debit.affectedRows) {
        await query("UPDATE market_listings SET status='active', buyer_id=NULL, sold_at=NULL WHERE id=?", [lst.id]);
        return json(res, { error: 'Insufficient Phaze balance' }, 400);
      }
      // 5% market fee burned (min 1 when price >= 20) — currency sink
      const fee = lst.price >= 20 ? Math.floor(lst.price * 0.05) : 0;
      const sellerCut = lst.price - fee;
      await query('UPDATE users SET xats=xats+? WHERE id=?', [sellerCut, lst.seller_id]);
      await query('DELETE FROM user_powers WHERE user_id=? AND power_id=?', [lst.seller_id, lst.power_id]);
      await query('INSERT INTO user_powers (user_id, power_id) VALUES (?,?)', [me.id, lst.power_id]);
      await query('INSERT INTO phaze_tx (user_id, delta, reason, ref_id) VALUES (?,?,?,?)', [me.id, -lst.price, `Market buy: ${lst.power_name}`, lst.id]);
      await query('INSERT INTO phaze_tx (user_id, delta, reason, ref_id) VALUES (?,?,?,?)', [lst.seller_id, sellerCut, `Market sale: ${lst.power_name}`, lst.id]);
      const updated = await fetchOne('SELECT xats FROM users WHERE id=? LIMIT 1', [me.id]);
      return json(res, { ok: true, newBalance: updated?.xats || 0 });
    }

    // ── Room promotion (ported from zatsite promote.php) ──────────────────
    if (pth === '/api/promote' && method === 'POST') {
      const cookies = parseCookies(req);
      const me = await resolveSession(cookies[COOKIE_NAME]);
      if (!me) return unauthorized(res);
      const { room, hours } = await bodyJSON(req);
      const hrs = parseInt(hours) || 0;
      if (!room || hrs < 1 || hrs > 168) return badRequest(res, 'room and hours (1-168) required');
      const price = hrs * 100; // 100 phaze per hour
      const target = await fetchOne('SELECT id, name, promoted_until FROM chats WHERE name=? LIMIT 1', [String(room).trim()]);
      if (!target) return json(res, { error: 'Room does not exist' }, 404);
      const debit = await query('UPDATE users SET xats=xats-? WHERE id=? AND xats>=?', [price, me.id, price]);
      if (!debit.affectedRows) return json(res, { error: `Not enough Phaze (costs ${price})` }, 400);
      // extend from whichever is later: now or current promotion end
      await query(
        'UPDATE chats SET promoted_until = DATE_ADD(GREATEST(IFNULL(promoted_until, NOW()), NOW()), INTERVAL ? HOUR) WHERE id=?',
        [hrs, target.id]);
      await query('INSERT INTO phaze_tx (user_id, delta, reason, ref_id) VALUES (?,?,?,?)', [me.id, -price, `Promoted room: ${target.name} (${hrs}h)`, target.id]);
      const u = await fetchOne('SELECT xats FROM users WHERE id=?', [me.id]);
      return json(res, { ok: true, xats: u?.xats || 0, room: target.name, hours: hrs });
    }

    // ── 50/50 betting game (ported from zatsite 5050.php) ─────────────────
    if (pth === '/api/5050' && method === 'GET') {
      const cookies = parseCookies(req);
      const me = await resolveSession(cookies[COOKIE_NAME]);
      if (!me) return unauthorized(res);
      const open = await query(
        `SELECT b.id, b.amount, b.betby, u.nickname AS user FROM bets b
         JOIN users u ON u.id=b.betby WHERE b.status=1 ORDER BY b.id DESC LIMIT 20`).catch(() => []);
      const recent = await query(
        `SELECT b.amount, b.created_at, b.winner, b.betby, b.takenby,
                ub.nickname AS betby_name, ut.nickname AS takenby_name
         FROM bets b JOIN users ub ON ub.id=b.betby LEFT JOIN users ut ON ut.id=b.takenby
         WHERE b.status=2 AND (b.betby=? OR b.takenby=?) ORDER BY b.id DESC LIMIT 15`,
        [me.id, me.id]).catch(() => []);
      return json(res, {
        xats: me.xats, id: me.id,
        open: open.map(b => ({ id: b.id, amount: b.amount, user: b.user, self: b.betby === me.id })),
        recent: recent.map(b => ({
          amount: b.amount, when: b.created_at,
          opponent: b.betby === me.id ? (b.takenby_name || '?') : b.betby_name,
          won: b.winner === me.id,
        })),
      });
    }
    if (pth === '/api/5050/bet' && method === 'POST') {
      const cookies = parseCookies(req);
      const me = await resolveSession(cookies[COOKIE_NAME]);
      if (!me) return unauthorized(res);
      const amount = parseInt((await bodyJSON(req)).amount) || 0;
      if (amount < 100) return json(res, { error: 'Minimum bet is 100 Phaze' }, 400);
      if (amount > 1000000) return json(res, { error: 'Maximum bet is 1,000,000' }, 400);
      const cooldown = await fetchOne(
        'SELECT id FROM bets WHERE betby=? AND status!=0 AND created_at > DATE_SUB(NOW(), INTERVAL 60 SECOND) LIMIT 1', [me.id]);
      if (cooldown) return json(res, { error: 'Wait 60s between bets' }, 429);
      const debit = await query('UPDATE users SET xats=xats-? WHERE id=? AND xats>=?', [amount, me.id, amount]);
      if (!debit.affectedRows) return json(res, { error: 'Not enough Phaze' }, 400);
      const r = await query('INSERT INTO bets (betby, amount, status) VALUES (?,?,1)', [me.id, amount]);
      await query('INSERT INTO phaze_tx (user_id, delta, reason, ref_id) VALUES (?,?,?,?)', [me.id, -amount, '50/50 bet placed', r.insertId]);
      const u = await fetchOne('SELECT xats FROM users WHERE id=?', [me.id]);
      return json(res, { ok: true, xats: u?.xats || 0 });
    }
    if (pth === '/api/5050/take' && method === 'POST') {
      const cookies = parseCookies(req);
      const me = await resolveSession(cookies[COOKIE_NAME]);
      if (!me) return unauthorized(res);
      const betId = parseInt((await bodyJSON(req)).id) || 0;
      const bet = await fetchOne('SELECT * FROM bets WHERE id=? AND status=1 LIMIT 1', [betId]);
      if (!bet) return json(res, { error: 'Bet not found or already taken' }, 404);
      if (bet.betby === me.id) return json(res, { error: "Can't take your own bet" }, 400);
      // claim atomically before money moves (same guard as market buys)
      const claim = await query('UPDATE bets SET status=2, takenby=? WHERE id=? AND status=1', [me.id, betId]);
      if (!claim.affectedRows) return json(res, { error: 'Bet was just taken' }, 409);
      const debit = await query('UPDATE users SET xats=xats-? WHERE id=? AND xats>=?', [bet.amount, me.id, bet.amount]);
      if (!debit.affectedRows) {
        await query('UPDATE bets SET status=1, takenby=NULL WHERE id=?', [betId]);
        return json(res, { error: 'Not enough Phaze' }, 400);
      }
      const winner = crypto.randomInt(2) === 0 ? bet.betby : me.id;
      const pot = bet.amount * 2;
      await query('UPDATE bets SET winner=?, resolved_at=NOW() WHERE id=?', [winner, betId]);
      await query('UPDATE users SET xats=xats+? WHERE id=?', [pot, winner]);
      await query('INSERT INTO phaze_tx (user_id, delta, reason, ref_id) VALUES (?,?,?,?)', [me.id, -bet.amount, '50/50 bet taken', betId]);
      await query('INSERT INTO phaze_tx (user_id, delta, reason, ref_id) VALUES (?,?,?,?)', [winner, pot, '50/50 win', betId]);
      const u = await fetchOne('SELECT xats FROM users WHERE id=?', [me.id]);
      return json(res, { ok: true, won: winner === me.id, xats: u?.xats || 0 });
    }
    if (pth === '/api/5050/remove' && method === 'POST') {
      const cookies = parseCookies(req);
      const me = await resolveSession(cookies[COOKIE_NAME]);
      if (!me) return unauthorized(res);
      const betId = parseInt((await bodyJSON(req)).id) || 0;
      // only own open bets; atomic so a concurrent take can't double-pay
      const cancel = await query('UPDATE bets SET status=0 WHERE id=? AND betby=? AND status=1', [betId, me.id]);
      if (!cancel.affectedRows) return json(res, { error: 'Bet not found, not yours, or already taken' }, 404);
      const bet = await fetchOne('SELECT amount FROM bets WHERE id=?', [betId]);
      await query('UPDATE users SET xats=xats+? WHERE id=?', [bet.amount, me.id]);
      await query('INSERT INTO phaze_tx (user_id, delta, reason, ref_id) VALUES (?,?,?,?)', [me.id, bet.amount, '50/50 bet refunded', betId]);
      const u = await fetchOne('SELECT xats FROM users WHERE id=?', [me.id]);
      return json(res, { ok: true, xats: u?.xats || 0 });
    }

    if (pth === '/api/settings/nickname' && method === 'POST') return handleSetNickname(req, res);
    if (pth === '/api/settings/password' && method === 'POST') return handleSetPassword(req, res);
    if (pth === '/api/settings/avatar'   && method === 'POST') {
      const cookies = parseCookies(req);
      const me = await resolveSession(cookies[COOKIE_NAME]);
      if (!me) return unauthorized(res);
      const { avatar } = await bodyJSON(req);
      const av = Math.max(1, Math.min(1759, parseInt(avatar) || 1));
      await query('UPDATE users SET avatar=? WHERE id=?', [av, me.id]);
      return json(res, { ok: true });
    }
    if (pth === '/api/rooms/create' && method === 'POST') {
      const cookies = parseCookies(req);
      const me = await resolveSession(cookies[COOKIE_NAME]);
      if (!me) return unauthorized(res);
      const { name, topic, bg } = await bodyJSON(req);
      if (!name || !name.trim()) return badRequest(res, 'name required');
      // No spaces — room name doubles as its URL (/roomname)
      const clean = name.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32);
      if (!clean) return badRequest(res, 'invalid name');
      const exists = await fetchOne('SELECT id FROM chats WHERE name=? LIMIT 1', [clean]).catch(() => null);
      if (exists) return json(res, { error: 'A room with that name already exists' }, 409);
      const r = await query('INSERT INTO chats (name, topic, bg, max_users) VALUES (?,?,?,?)', [clean, topic||'', bg||'', 200]);
      return json(res, { ok: true, id: r.insertId });
    }
    const profileMatch = pth.match(/^\/api\/profile\/(\d+)$/);
    if (profileMatch && method === 'GET') return handleProfile(req, res, parseInt(profileMatch[1]));
    // ── Profile extras ────────────────────────────────────────────────────
    const profPowMatch = pth.match(/^\/api\/profile\/(\d+)\/powers$/);
    if (profPowMatch && method === 'GET') {
      const powers = await query(
        'SELECT sp.id,sp.name,sp.type,sp.icon,sp.power_num FROM user_powers up JOIN store_powers sp ON sp.id=up.power_id WHERE up.user_id=? ORDER BY up.purchased_at DESC',
        [parseInt(profPowMatch[1])]
      ).catch(() => []);
      return json(res, powers);
    }
    const profActMatch = pth.match(/^\/api\/profile\/(\d+)\/activity$/);
    if (profActMatch && method === 'GET') {
      const cookies = parseCookies(req);
      const me = await resolveSession(cookies[COOKIE_NAME]);
      // Activity only visible to self
      if (!me || me.id !== parseInt(profActMatch[1])) return json(res, []);
      const rows = await query(
        'SELECT delta,reason,created_at FROM phaze_tx WHERE user_id=? ORDER BY created_at DESC LIMIT 10',
        [me.id]
      ).catch(() => []);
      return json(res, rows);
    }

    // ── Daily reward ──────────────────────────────────────────────────────
    if (pth === '/api/daily/status' && method === 'GET') {
      const cookies = parseCookies(req);
      const me = await resolveSession(cookies[COOKIE_NAME]);
      if (!me) return unauthorized(res);
      const user = await fetchOne('SELECT last_daily FROM users WHERE id=? LIMIT 1', [me.id]);
      const last = user?.last_daily ? new Date(user.last_daily) : null;
      const now  = new Date();
      const DAILY_AMOUNT = 10;
      if (last) {
        const diffMs = now - last;
        const diffH  = diffMs / 3600000;
        if (diffH < 24) {
          return json(res, { claimed: true, hoursLeft: Math.ceil(24 - diffH), amount: DAILY_AMOUNT });
        }
      }
      return json(res, { claimed: false, amount: DAILY_AMOUNT });
    }

    if (pth === '/api/daily/claim' && method === 'POST') {
      const cookies = parseCookies(req);
      const me = await resolveSession(cookies[COOKIE_NAME]);
      if (!me) return unauthorized(res);
      const user = await fetchOne('SELECT last_daily, xats FROM users WHERE id=? LIMIT 1', [me.id]);
      const last = user?.last_daily ? new Date(user.last_daily) : null;
      const now  = new Date();
      const DAILY_AMOUNT = 10;
      if (last && (now - last) < 86400000) {
        return json(res, { error: 'Already claimed today' }, 400);
      }
      await query('UPDATE users SET xats=xats+?, last_daily=NOW() WHERE id=?', [DAILY_AMOUNT, me.id]);
      await query('INSERT INTO phaze_tx (user_id,delta,reason) VALUES (?,?,?)', [me.id, DAILY_AMOUNT, 'Daily login reward']);
      const updated = await fetchOne('SELECT xats FROM users WHERE id=? LIMIT 1', [me.id]);
      return json(res, { ok: true, amount: DAILY_AMOUNT, newBalance: updated?.xats || 0 });
    }

    // ── User lookup ────────────────────────────────────────────────────────
    if (pth === '/api/user/lookup' && method === 'GET') {
      const q = new URL(req.url, 'http://localhost').searchParams.get('q') || '';
      if (!q) return badRequest(res, 'q required');
      const u = /^\d+$/.test(q)
        ? await fetchOne('SELECT id,username,nickname,avatar,`rank` FROM users WHERE id=? AND activated=1 LIMIT 1', [parseInt(q)])
        : await fetchOne('SELECT id,username,nickname,avatar,`rank` FROM users WHERE username=? AND activated=1 LIMIT 1', [q]);
      if (!u) return json(res, { error: 'not found' }, 404);
      return json(res, u);
    }

    // ── Transfer ───────────────────────────────────────────────────────────
    if (pth === '/api/transfer' && method === 'POST') {
      const cookies = parseCookies(req);
      const me = await resolveSession(cookies[COOKIE_NAME]);
      if (!me) return unauthorized(res);
      const { to, amount, note } = await bodyJSON(req);
      const amt = parseInt(amount);
      if (!to || !amt || amt < 1) return badRequest(res, 'invalid params');
      if (parseInt(to) === me.id) return badRequest(res, 'cannot send to yourself');
      const target = await fetchOne('SELECT id,username,nickname FROM users WHERE id=? AND activated=1 LIMIT 1', [parseInt(to)]);
      if (!target) return json(res, { error: 'recipient not found' }, 404);
      const sender = await fetchOne('SELECT xats FROM users WHERE id=? LIMIT 1', [me.id]);
      if (!sender || (sender.xats || 0) < amt) return json(res, { error: 'insufficient balance' }, 400);
      // Atomic transfer
      await query('UPDATE users SET xats=xats-? WHERE id=? AND xats>=?', [amt, me.id, amt]);
      await query('UPDATE users SET xats=xats+? WHERE id=?', [amt, target.id]);
      const reason = note ? `To ${target.username}: ${note}` : `Transfer to ${target.username}`;
      await query('INSERT INTO phaze_tx (user_id,delta,reason,ref_id) VALUES (?,?,?,?)', [me.id, -amt, reason, target.id]);
      await query('INSERT INTO phaze_tx (user_id,delta,reason,ref_id) VALUES (?,?,?,?)', [target.id, amt, `From ${me.username}${note ? ': ' + note : ''}`, me.id]);
      const updated = await fetchOne('SELECT xats FROM users WHERE id=? LIMIT 1', [me.id]);
      return json(res, { ok: true, newBalance: updated?.xats || 0 });
    }

    if (pth === '/api/transfer/history' && method === 'GET') {
      const cookies = parseCookies(req);
      const me = await resolveSession(cookies[COOKIE_NAME]);
      if (!me) return unauthorized(res);
      const rows = await query('SELECT delta,reason,created_at FROM phaze_tx WHERE user_id=? ORDER BY created_at DESC LIMIT 20', [me.id]).catch(() => []);
      return json(res, rows);
    }

    // ── My powers ─────────────────────────────────────────────────────────
    if (pth === '/api/my/powers' && method === 'GET') {
      const cookies = parseCookies(req);
      const me = await resolveSession(cookies[COOKIE_NAME]);
      if (!me) return unauthorized(res);
      const powers = await query(
        'SELECT sp.id,sp.name,sp.type,sp.description,sp.icon,sp.power_num FROM user_powers up JOIN store_powers sp ON sp.id=up.power_id WHERE up.user_id=? ORDER BY up.purchased_at DESC',
        [me.id]
      ).catch(() => []);
      return json(res, powers);
    }

    // ── Gifts ─────────────────────────────────────────────────────────────
    if (pth === '/api/gifts/send' && method === 'POST') {
      const cookies = parseCookies(req);
      const me = await resolveSession(cookies[COOKIE_NAME]);
      if (!me) return unauthorized(res);
      const { to, powerId } = await bodyJSON(req);
      if (!to || !powerId) return badRequest(res, 'invalid params');
      if (parseInt(to) === me.id) return badRequest(res, 'cannot gift to yourself');
      // Verify sender owns it
      const owned = await fetchOne('SELECT id FROM user_powers WHERE user_id=? AND power_id=? LIMIT 1', [me.id, parseInt(powerId)]);
      if (!owned) return json(res, { error: 'you do not own this power' }, 400);
      // Verify recipient exists
      const target = await fetchOne('SELECT id,username FROM users WHERE id=? AND activated=1 LIMIT 1', [parseInt(to)]);
      if (!target) return json(res, { error: 'recipient not found' }, 404);
      // Check if recipient already has it
      const already = await fetchOne('SELECT id FROM user_powers WHERE user_id=? AND power_id=? LIMIT 1', [target.id, parseInt(powerId)]);
      if (already) return json(res, { error: `${target.username} already owns this power` }, 400);
      // Transfer: remove from sender, give to recipient
      await query('DELETE FROM user_powers WHERE user_id=? AND power_id=?', [me.id, parseInt(powerId)]);
      await query('INSERT INTO user_powers (user_id,power_id) VALUES (?,?)', [target.id, parseInt(powerId)]);
      return json(res, { ok: true });
    }

    // ── Admin API ──────────────────────────────────────────────────────────
    if (pth.startsWith('/api/admin/')) {
      const cookies = parseCookies(req);
      const user    = await resolveSession(cookies[COOKIE_NAME]);
      if (!user || (user.rank || 0) < 4) return json(res, { error: 'forbidden' }, 403);
      // GET /api/admin/rooms
      if (pth === '/api/admin/rooms' && method === 'GET') {
        const rooms = await query('SELECT id,name,topic,bg,max_users,users,featured FROM chats ORDER BY id').catch(() => []);
        return json(res, rooms);
      }
      // POST /api/admin/rooms
      if (pth === '/api/admin/rooms' && method === 'POST') {
        const { name, topic, bg, max_users, featured } = await bodyJSON(req);
        if (!name) return badRequest(res, 'name required');
        const r = await query('INSERT INTO chats (name,topic,bg,max_users,featured) VALUES (?,?,?,?,?)', [name, topic||'', bg||'', max_users||200, featured?1:0]);
        if (featured) await query('UPDATE chats SET featured=0 WHERE id!=?', [r.insertId]);
        return json(res, { ok:true, id: r.insertId });
      }
      const admRoomMatch = pth.match(/^\/api\/admin\/rooms\/(\d+)$/);
      // PATCH /api/admin/rooms/:id
      if (admRoomMatch && method === 'PATCH') {
        const rid = parseInt(admRoomMatch[1]);
        const { name, topic, bg, max_users, featured } = await bodyJSON(req);
        if (name !== undefined) await query('UPDATE chats SET name=? WHERE id=?', [name, rid]);
        if (topic !== undefined) await query('UPDATE chats SET topic=? WHERE id=?', [topic, rid]);
        if (bg !== undefined) await query('UPDATE chats SET bg=? WHERE id=?', [bg, rid]);
        if (max_users !== undefined) await query('UPDATE chats SET max_users=? WHERE id=?', [max_users, rid]);
        if (featured !== undefined) {
          if (featured) await query('UPDATE chats SET featured=0');
          await query('UPDATE chats SET featured=? WHERE id=?', [featured?1:0, rid]);
        }
        return json(res, { ok:true });
      }
      // DELETE /api/admin/rooms/:id
      if (admRoomMatch && method === 'DELETE') {
        const rid = parseInt(admRoomMatch[1]);
        await query('DELETE FROM chats WHERE id=?', [rid]);
        return json(res, { ok:true });
      }
      // GET /api/admin/users?q=
      if (pth === '/api/admin/users' && method === 'GET') {
        const url = new URL(req.url, 'http://localhost');
        const q   = (url.searchParams.get('q') || '').trim();
        let users;
        if (q) {
          users = await query('SELECT id,username,nickname,avatar,xats,days,`rank`,banned FROM users WHERE username LIKE ? OR nickname LIKE ? OR id=? ORDER BY id LIMIT 50',
            [`%${q}%`, `%${q}%`, parseInt(q)||0]).catch(() => []);
        } else {
          users = await query('SELECT id,username,nickname,avatar,xats,days,`rank`,banned FROM users ORDER BY id DESC LIMIT 50').catch(() => []);
        }
        return json(res, users);
      }
      const admUserMatch = pth.match(/^\/api\/admin\/users\/(\d+)$/);
      // PATCH /api/admin/users/:id
      if (admUserMatch && method === 'PATCH') {
        const uid = parseInt(admUserMatch[1]);
        const body = await bodyJSON(req);
        if (body.rank !== undefined) await query('UPDATE users SET `rank`=? WHERE id=?', [Math.max(0, Math.min(5, body.rank)), uid]);
        if (body.banned !== undefined) await query('UPDATE users SET banned=? WHERE id=?', [body.banned?1:0, uid]);
        return json(res, { ok:true });
      }
      // GET /api/admin/economy
      if (pth === '/api/admin/economy' && method === 'GET') {
        const rows = await query('SELECT id,username,nickname,xats,days FROM users WHERE activated=1 ORDER BY xats DESC LIMIT 30').catch(() => []);
        return json(res, rows);
      }
      // POST /api/admin/economy/give
      if (pth === '/api/admin/economy/give' && method === 'POST') {
        const { uid, amount } = await bodyJSON(req);
        if (!uid || !amount) return badRequest(res, 'uid and amount required');
        await query('UPDATE users SET xats=GREATEST(0, xats+?) WHERE id=?', [parseInt(amount), parseInt(uid)]);
        const updated = await fetchOne('SELECT xats FROM users WHERE id=? LIMIT 1', [parseInt(uid)]);
        return json(res, { ok:true, newBalance: updated?.xats || 0 });
      }
      return notFound(res);
    }
    if (pth === '/api/friends'       && method === 'GET') {
      const cookies = parseCookies(req);
      const user    = await resolveSession(cookies[COOKIE_NAME]);
      return handleFriends(req, res, user);
    }

    // /api/room/:id/config and /api/room/:id/members
    const roomApiMatch = pth.match(/^\/api\/room\/(\d+)\/(config|members|feature|unfeature)$/);
    if (roomApiMatch) {
      const roomId = parseInt(roomApiMatch[1]);
      const sub    = roomApiMatch[2];
      const cookies = parseCookies(req);
      const user    = await resolveSession(cookies[COOKIE_NAME]);
      if (sub === 'config') {
        if (method === 'GET')   return handleRoomConfigGet(req, res, roomId);
        if (method === 'PATCH') return handleRoomConfigPatch(req, res, roomId, user);
      }
      if (sub === 'members') return handleRoomMembers(req, res, roomId);
      if (sub === 'feature' && method === 'POST') {
        if (!user || user.rank < 5) return json(res, { error: 'forbidden' }, 403);
        // Unfeature all, then feature this one
        await query('UPDATE chats SET featured=0');
        await query('UPDATE chats SET featured=1 WHERE id=?', [roomId]);
        return json(res, { ok: true });
      }
      if (sub === 'unfeature' && method === 'POST') {
        if (!user || user.rank < 5) return json(res, { error: 'forbidden' }, 403);
        await query('UPDATE chats SET featured=0 WHERE id=?', [roomId]);
        return json(res, { ok: true });
      }
    }

    // ── SPA routes (serve index.html with injected config) ─────────────────
    // GET /logout — clear session and redirect
    if (pth === '/logout' && method === 'GET') {
      const cookies = parseCookies(req);
      const user    = await resolveSession(cookies[COOKIE_NAME]);
      if (user) await query('UPDATE users SET loginKey="" WHERE id=?', [user.id]);
      setCookie(res, COOKIE_NAME, '', { maxAge: 0 });
      res.writeHead(302, { Location: '/' }); res.end(); return;
    }

    const spaRoutes = ['/', '/h5', '/login', '/register', '/profile', '/store',
                       '/settings', '/admin', '/rooms', '/search', '/getphaze',
                       '/gifts', '/transfer', '/help', '/wiki'];
    if (spaRoutes.includes(pth) || /^\/h5\/[A-Za-z0-9_-]{1,32}$/.test(pth) || /^\/chat\/\d+$/.test(pth)) {
      return handleSpaPage(req, res);
    }

    // Flash chat: /flash/RoomName or /flash/:id
    if (/^\/flash(\/[A-Za-z0-9_-]{0,32})?$/.test(pth)) {
      return handleFlashPage(req, res);
    }

    // Named room shortcut: /lobby /general etc → SPA with room pre-loaded
    const namedRoom = await fetchOne('SELECT id FROM chats WHERE name=? LIMIT 1', [pth.slice(1)]).catch(() => null);
    if (namedRoom) {
      return handleSpaPage(req, res);
    }

    // ── Static files ────────────────────────────────────────────────────────
    let filePath = path.join(WEB_DIR, pth === '/' ? 'index.html' : pth);
    // Prevent path traversal
    if (!filePath.startsWith(WEB_DIR)) { res.writeHead(403); res.end('Forbidden'); return; }

    if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      return serveStatic(res, filePath);
    }

    // Fallback: serve index.html for unknown routes (SPA catch-all)
    serveIndex(res);

  } catch (err) {
    console.error('[web-server]', err);
    if (!res.headersSent) json(res, { error: 'Internal server error' }, 500);
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[web-server] Listening on http://0.0.0.0:${PORT}`);
});
