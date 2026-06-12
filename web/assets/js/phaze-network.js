// PHAZE WebSocket client — XML chat protocol
// Handles connect/reconnect, packet framing, and dispatch

const PhazeNetwork = {
  ws: null,
  _handlers: {},
  _reconnectTimer: null,
  _reconnectDelay: 2000,
  _url: '',
  _dead: false,

  on(event, fn) {
    this._handlers[event] = fn;
    return this;
  },

  _emit(event, ...args) {
    const fn = this._handlers[event];
    if (fn) fn(...args);
  },

  connect(url) {
    this._url = url;
    this._dead = false;
    this._open();
  },

  _open() {
    if (this.ws) { try { this.ws.close(); } catch(_) {} }

    const ws = new WebSocket(this._url);
    this.ws = ws;

    ws.onopen = () => {
      this._reconnectDelay = 2000;
      this._emit('open');
    };

    ws.onmessage = (e) => {
      const raw = e.data;
      // server sends null-terminated packets; split on \0
      const packets = raw.split('\0').filter(s => s.trim());
      for (const pkt of packets) {
        this._dispatch(pkt);
      }
    };

    ws.onclose = () => {
      this._emit('close');
      if (!this._dead) this._scheduleReconnect();
    };

    ws.onerror = (err) => {
      this._emit('error', err);
    };
  },

  _scheduleReconnect() {
    clearTimeout(this._reconnectTimer);
    this._reconnectTimer = setTimeout(() => {
      this._emit('reconnecting', this._reconnectDelay);
      this._open();
      this._reconnectDelay = Math.min(this._reconnectDelay * 1.5, 30000);
    }, this._reconnectDelay);
  },

  send(xmlStr) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(xmlStr + '\0');
    }
  },

  disconnect() {
    this._dead = true;
    clearTimeout(this._reconnectTimer);
    if (this.ws) this.ws.close();
    this.ws = null;
  },

  // ── packet dispatch ──────────────────────────────────────────────

  _dispatch(raw) {
    try {
      const doc = new DOMParser().parseFromString(raw, 'text/xml');
      const el = doc.documentElement;
      if (!el || el.nodeName === 'parsererror') return;
      this._route(el);
      // some responses wrap children
      for (const child of el.children) this._route(child);
    } catch(_) {}
  },

  _route(el) {
    this._emit('packet', el);
    const tag = el.nodeName;
    const fn = this._handlers['pkt:' + tag];
    if (fn) fn(el);
  },

  // ── packet builders ──────────────────────────────────────────────

  // challenge response: <y> sent first, we reply with <j2>
  sendJoin({ roomId, userId, k1, k2, name, avatar, cb = 0 }) {
    const n = this._esc(name);
    const a = this._esc(avatar);
    this.send(`<j2 r="${roomId}" u="${userId}" n="${n}" a="${a}" k="${k1}" k2="${k2}" cb="${cb}" p="0"/>`);
  },

  // challenge ack
  sendY(v) {
    this.send(`<y v="${v}"/>`);
  },

  sendMessage(text, toUserId = 0) {
    const t = this._esc(text);
    this.send(`<m t="${t}" d="${toUserId}"/>`);
  },

  sendPM(text, toUserId) {
    const t = this._esc(text);
    this.send(`<m t="${t}" d="${toUserId}"/>`);
  },

  // kick/ban
  sendBan(userId, secs = 3600, reason = '') {
    const r = this._esc(reason);
    this.send(`<z t="ga" u="${userId}" d="${secs}" r="${r}"/>`);
  },

  sendUnban(userId) {
    this.send(`<z t="gu" u="${userId}"/>`);
  },

  sendKick(userId) {
    this.send(`<z t="gk" u="${userId}"/>`);
  },

  // heartbeat keep-alive
  sendPing() {
    this.send(`<p/>`);
  },

  _esc(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  },
};

// Attribute helper — used by callers
PhazeNetwork.attr = (el, k) => el.getAttribute(k) ?? undefined;

if (typeof window !== 'undefined') window.PhazeNetwork = PhazeNetwork;
if (typeof module !== 'undefined') module.exports = PhazeNetwork;
