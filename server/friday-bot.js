'use strict';
/**
 * FRIDAY Bot — connects directly to chat-server.php via TCP on port 1337
 * Chat bot: commands, triggers, automod, join/leave greetings
 *
 * Usage:  node friday-bot.js [room_id]
 * Or run all rooms:  node friday-bot.js all
 */

const net  = require('net');
const path = require('path');
const fs   = require('fs');

const HOST    = process.env.CHAT_HOST || '127.0.0.1';
const PORT    = parseInt(process.env.CHAT_PORT || '1337');
const PROFILE = JSON.parse(fs.readFileSync(path.join(__dirname, 'friday-profile.json'), 'utf8'));

// Bot identity — must match a DB record or at least a known fixed user
const BOT_ID   = 1000000;
const BOT_K1   = '777777';
const BOT_K2   = '0';
const BOT_NAME = 'FRIDAY';
const BOT_AV   = 1758;

const startTime = Date.now();

// ── XML helpers ────────────────────────────────────────────────────────────────
function attrs(xml) {
  const out = {};
  for (const m of xml.matchAll(/(\w+)="([^"]*)"/g)) out[m[1]] = m[2];
  return out;
}
function tag(xml) { const m = xml.match(/^<(\w+)/); return m ? m[1] : ''; }

// ── Message template substitution ─────────────────────────────────────────────
function fillTemplate(s) {
  const now = new Date();
  return s
    .replace(/__TIME__/g, now.toLocaleTimeString('en-US', { hour12: false }))
    .replace(/__UPTIME__/g, fmtUptime())
    .replace(/__ROLL__/g, String(Math.floor(Math.random() * 6) + 1))
    .replace(/__FLIP__/g, Math.random() < 0.5 ? 'Heads!' : 'Tails!');
}
function fmtUptime() {
  const s = Math.floor((Date.now() - startTime) / 1000);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return `${h}h ${m}m ${sec}s`;
}

// ── Bot instance ───────────────────────────────────────────────────────────────
class FridayBot {
  constructor(roomId) {
    this.roomId    = roomId;
    this.sock      = null;
    this.buf       = '';
    this.users     = new Map(); // uid → { name, joinedAt }
    this.warns     = new Map(); // uid → count
    this.lastMsg   = new Map(); // uid → [timestamps]
    this.triggerCd = new Map(); // trigger_key → last fire timestamp
    this.reconnectDelay = 3000;
    this.connected = false;
  }

  connect() {
    console.log(`[FRIDAY] Connecting to ${HOST}:${PORT} (room ${this.roomId})…`);
    this.sock = new net.Socket();
    this.sock.setEncoding('utf8');
    this.sock.on('connect', () => this._onConnect());
    this.sock.on('data',    (d) => this._onData(d));
    this.sock.on('close',   () => this._onClose());
    this.sock.on('error',   (e) => console.error(`[FRIDAY] TCP error: ${e.message}`));
    this.sock.connect(PORT, HOST);
  }

  send(xml) {
    if (!this.connected) return;
    console.log(`[FRIDAY→srv] ${xml}`);
    this.sock.write(xml + '\0');
  }

  say(text, pmUid = null) {
    if (pmUid) {
      this.send(`<m t="${this._esc(text)}" u="${BOT_ID}" tp="${pmUid}" />`);
    } else {
      this.send(`<m t="${this._esc(text)}" u="${BOT_ID}" />`);
    }
  }

  _esc(s) { return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }

  _onConnect() {
    this.connected = true;
    this.reconnectDelay = 3000;
    console.log(`[FRIDAY] TCP connected, sending handshake…`);
    this.send(`<y r="${this.roomId}" v="0" u="${BOT_ID}" />`);
  }

  _onData(chunk) {
    this.buf += chunk;
    let pos;
    while ((pos = this.buf.indexOf('\0')) !== -1) {
      const pkt = this.buf.slice(0, pos).trim();
      this.buf   = this.buf.slice(pos + 1);
      if (pkt) this._handlePacket(pkt);
    }
  }

  _onClose() {
    this.connected = false;
    console.log(`[FRIDAY] Disconnected. Reconnecting in ${this.reconnectDelay}ms…`);
    setTimeout(() => this.connect(), this.reconnectDelay);
    this.reconnectDelay = Math.min(this.reconnectDelay * 2, 60000);
  }

  _handlePacket(xml) {
    console.log(`[srv→FRIDAY] ${xml}`);
    const t = tag(xml);
    const a = attrs(xml);

    if (t === 'y') {
      // Handshake challenge → send j2 join
      const yi = parseInt(a.yi || '0');
      const ym1 = yi ^ 0xABCDEF; // simple XOR key combo (server validates via its own logic)
      const ym2 = (yi * 3) & 0xFFFFFF;
      this.send(`<j2 y="${yi}" ym1="${ym1}" ym2="${ym2}" k="${BOT_K1}" k3="${BOT_K2}" u="${BOT_ID}" c="${this.roomId}" d0="0" d1="9999999" dx="9999999" n="${BOT_NAME}" a="${BOT_AV}" h="" v="0" dO="" sn="0" d4="-1" d5="-1" d6="-1" d7="-1" d8="-1" />`);
    }

    if (t === 'v') {
      console.log(`[FRIDAY] Joined room ${this.roomId} — rank ${a.r}`);
      // Start keepalive ping every 30s
      setInterval(() => {
        if (this.connected) this.send(`<c u="${BOT_ID}" t="/ctrl ping" />`);
      }, 30000);
      // Start idle messages
      this._scheduleIdle();
    }

    if (t === 'u') {
      const uid  = parseInt(a.u || '0');
      const name = a.n || `Guest${uid}`;
      if (uid === BOT_ID) return;

      const isNew = !this.users.has(uid);
      this.users.set(uid, { name, joinedAt: Date.now() });

      const sit = PROFILE.situations?.on_join;
      if (sit?.enabled && isNew) {
        const tmpl = PROFILE.personality.greeting_new_user;
        setTimeout(() => this.say(tmpl.replace('{name}', name)), 800);
      } else if (sit?.enabled && !isNew) {
        const returning = Math.random() < 0.3; // 30% chance to greet returning user
        if (returning) {
          const tmpl = PROFILE.personality.greeting_returning;
          setTimeout(() => this.say(tmpl.replace('{name}', name)), 800);
        }
      }
    }

    if (t === 'l') {
      const uid = parseInt(a.u || '0');
      const u   = this.users.get(uid);
      if (u && PROFILE.situations?.on_leave?.enabled) {
        const tmpl = PROFILE.personality.farewell;
        this.say(tmpl.replace('{name}', u.name));
      }
      this.users.delete(uid);
    }

    if (t === 'm') {
      const uid  = parseInt(a.u || '0');
      const text = a.t || '';
      if (uid === BOT_ID) return;
      this._handleMessage(uid, text);
    }
  }

  _handleMessage(uid, text) {
    const u    = this.users.get(uid);
    const name = u ? u.name : `User${uid}`;
    const lc   = text.toLowerCase().trim();

    // ── Automod ──────────────────────────────────────────────────────────────
    if (PROFILE.automod?.enabled) {
      if (this._checkAutomod(uid, name, text)) return; // message was moderated
    }

    // ── Commands ─────────────────────────────────────────────────────────────
    const cmds = PROFILE.commands || {};
    for (const [cmd, reply] of Object.entries(cmds)) {
      if (lc === cmd.toLowerCase() || lc.startsWith(cmd.toLowerCase() + ' ')) {
        this.say(fillTemplate(reply.replace('{name}', name)));
        return;
      }
    }

    // ── !8ball ────────────────────────────────────────────────────────────────
    const eb = PROFILE.eightball;
    if (eb && lc.startsWith(eb.trigger.toLowerCase() + ' ')) {
      const resps = eb.responses || ['Maybe.'];
      this.say(`🎱 ${resps[Math.floor(Math.random() * resps.length)]}`);
      return;
    }

    // ── Owner commands ────────────────────────────────────────────────────────
    const owners = new Set(PROFILE.owners || []);
    if (owners.has(uid)) {
      if (lc === '!bot restart') { process.exit(0); }
      if (lc.startsWith('!bot say ')) { this.say(text.slice(9)); return; }
      if (lc.startsWith('!kick ')) {
        const targetName = text.slice(6).trim();
        const target = [...this.users.entries()].find(([,u]) => u.name.toLowerCase() === targetName.toLowerCase());
        if (target) { this.send(`<k u="${target[0]}" />`); }
        return;
      }
      if (lc.startsWith('!ban ')) {
        const parts = text.slice(5).trim().split(' ');
        const targetName = parts[0];
        const dur = parseInt(parts[1] || '3600');
        const target = [...this.users.entries()].find(([,u]) => u.name.toLowerCase() === targetName.toLowerCase());
        if (target) { this.send(`<k u="${target[0]}" t="${dur}" />`); }
        return;
      }
      if (lc === '!users') {
        const list = [...this.users.values()].map(u => u.name).join(', ');
        this.say(`Users in room: ${list || 'none'}`);
        return;
      }
    }

    // ── Triggers ──────────────────────────────────────────────────────────────
    for (const trigger of (PROFILE.triggers || [])) {
      const key   = 'trig_' + trigger.match;
      const now   = Date.now();
      const cd    = (trigger.cooldown_seconds || 30) * 1000;
      const last  = this.triggerCd.get(key) || 0;
      if (now - last < cd) continue;

      let hit = false;
      const mode = trigger.mode || 'contains_ci';
      const matchLc = trigger.match.toLowerCase();

      if (mode === 'exact_ci')    hit = lc === matchLc;
      else if (mode === 'starts') hit = lc.startsWith(matchLc);
      else if (mode === 'word_ci') {
        const words = lc.split(/\s+/);
        hit = words.some(w => w === matchLc);
      } else { // contains_ci default
        hit = lc.includes(matchLc);
      }

      if (hit) {
        this.triggerCd.set(key, now);
        const resp = fillTemplate(trigger.response.replace('{name}', name));
        setTimeout(() => this.say(resp), 400);
        return;
      }
    }
  }

  _checkAutomod(uid, name, text) {
    const am = PROFILE.automod;
    const now = Date.now();

    // Flood detection
    if (am.floodDetect) {
      const times = this.lastMsg.get(uid) || [];
      const recent = times.filter(t => now - t < 5000);
      recent.push(now);
      this.lastMsg.set(uid, recent);
      if (recent.length > am.linesMax) {
        this._warn(uid, name, `Slow down! (flood)`);
        return true;
      }
    }

    // Caps detection
    if (am.capsLockDetect && text.length > 10) {
      const caps = (text.match(/[A-Z]/g) || []).length;
      const pct  = (caps / text.replace(/\s/g,'').length) * 100;
      if (pct > am.capsLockMax) {
        this._warn(uid, name, `Ease up on the caps.`);
        return true;
      }
    }

    // Max length
    if (text.length > am.maxLetters) {
      this._warn(uid, name, `Message too long.`);
      return true;
    }

    return false;
  }

  _warn(uid, name, reason) {
    const count = (this.warns.get(uid) || 0) + 1;
    this.warns.set(uid, count);
    const max = PROFILE.automod?.maxWarns || 3;
    if (count >= max) {
      this.say(`${name} has been kicked (${reason})`);
      this.send(`<k u="${uid}" />`);
      this.warns.delete(uid);
    } else {
      this.say(`${name}: Warning ${count}/${max} — ${reason}`);
    }
  }

  _scheduleIdle() {
    const msgs = PROFILE.personality?.idle_messages || [];
    const interval = (PROFILE.personality?.idle_interval_minutes || 20) * 60 * 1000;
    if (!msgs.length) return;
    setInterval(() => {
      if (this.users.size === 0) return; // don't idle-msg empty room
      const msg = msgs[Math.floor(Math.random() * msgs.length)];
      this.say(fillTemplate(msg));
    }, interval);
  }
}

// ── Start ──────────────────────────────────────────────────────────────────────
const arg    = process.argv[2];
const roomId = (!arg || arg === 'all') ? 1 : parseInt(arg);
const bot    = new FridayBot(roomId);
bot.connect();

process.on('SIGINT', () => { console.log('\n[FRIDAY] Shutting down.'); process.exit(0); });
