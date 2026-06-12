'use strict';

class FridayChat {
  constructor(cfg) {
    this.cfg            = cfg;
    this.ws             = null;
    this.users          = new Map();  // uid → user obj
    this.pmTabs         = new Map();  // uid → { name, msgs[], unread }
    this.activePM       = null;
    this.smileys        = null;
    this.smileyRx       = null;
    this.reconnectTimer = null;
    this.reconnectDelay = 2000;
    this.joined         = false;
    this.radioEl        = null;
    this.typingTimers   = new Map();  // uid → timer
    this.typingUsers    = new Set();
    this.typingSendTimer= null;
    this.friends        = new Map();  // uid → { name, online, avatar }
    this.friendsVisible = false;
    this.mainMsgs       = [];         // buffered for tab switch
    this.powersById     = {};         // id -> power object
    this.reactions      = new Map();  // msgId → Map<emoji, Set<uid>>
    this.powerCache     = new Map();  // uid → d-array (synthesized from API)
    this.powerNumMap    = {};         // power name → power_num
    this.ignored        = new Set();  // uids whose messages are hidden (ignore)
    try { (JSON.parse(localStorage.getItem('phaze_ignored') || '[]')).forEach(u => this.ignored.add(u)); } catch(_) {}
    this.els            = {};
  }

  init() {
    this.buildDOM();
    this.loadSmileys();
    this.loadPowerCatalog();
    this.connect();
    this.bindInput();
    this.loadFriends();
    this.renderPMTabs();
    if (this.cfg.radioUrl) this.startRadio();
    if (this.cfg.announceText) this.showAnnounce(this.cfg.announceText);
    return this;
  }

  // ── DOM ────────────────────────────────────────────────────────────────────
  buildDOM() {
    const area = document.getElementById('chat-area');
    area.innerHTML = '';
    area.insertAdjacentHTML('beforeend', `
      <!-- Pawn vector shape — body fill = currentColor,
           white highlight + dark outline preserved, exactly like Flash's ColorTransform -->
      <svg style="display:none" xmlns="http://www.w3.org/2000/svg">
        <symbol id="ph-pawn" viewBox="0 0 10.2 16">
          <g transform="translate(5.1,8)">
            <path d="M3.2 -4.6 Q3.2 -3.2 2.2 -2.2 1.3 -1.3 0.1 -1.2 1.9 -1.2 3.4 1.25 4.5 3.05 4.9 5.3 L5.1 7.05 Q5.15 8.1 0.05 8.0 -5.05 7.9 -5.1 6.9 L-5.0 5.3 Q-4.7 3.0 -3.4 1.15 -1.85 -1.05 -0.2 -1.2 -1.6 -1.2 -2.6 -2.2 -3.6 -3.2 -3.6 -4.6 -3.6 -6.0 -2.6 -7.0 -1.6 -8.0 -0.2 -8.0 1.2 -8.0 2.2 -7.0 3.2 -6.0 3.2 -4.6" fill="currentColor" fill-rule="evenodd"/>
            <path d="M3.4 5.65 L3.4 5.3 Q3.0 1.35 0.7 -0.15 M-1.9 -4.55 Q-1.7 -5.85 -0.6 -6.4" fill="none" stroke="#ffffff" stroke-opacity=".75" stroke-linecap="round" stroke-linejoin="round" stroke-width="1"/>
            <path d="M3.2 -4.6 Q3.2 -3.2 2.2 -2.2 1.3 -1.3 0.1 -1.2 1.9 -1.2 3.4 1.25 4.5 3.05 4.9 5.3 L5.1 7.05 Q5.15 8.1 0.05 8.0 -5.05 7.9 -5.1 6.9 L-5.0 5.3 Q-4.7 3.0 -3.4 1.15 -1.85 -1.05 -0.2 -1.2 -1.6 -1.2 -2.6 -2.2 -3.6 -3.2 -3.6 -4.6 -3.6 -6.0 -2.6 -7.0 -1.6 -8.0 -0.2 -8.0 1.2 -8.0 2.2 -7.0 3.2 -6.0 3.2 -4.6 Z" fill="none" stroke="#000000" stroke-opacity=".65" stroke-linecap="round" stroke-linejoin="round" stroke-width=".6"/>
          </g>
        </symbol>
      </svg>
      <div id="h5chat">

        <div id="h5-connstatus">
          <div class="cs-spin"></div>
          <div class="cs-msg">Connecting…</div>
          <div class="cs-sub"></div>
        </div>

        <div id="h5-announce"></div>

        <div id="h5-body">
          <!-- Left: messages + tabs + smiley strip + input -->
          <div id="h5-main">
            <div id="h5-messages"></div>
            <div id="h5-typing"></div>
            <!-- mockup: tabs live between messages and the smiley row -->
            <div id="h5-toptabs">
              <div id="h5-pmtabs"></div>
              <div id="h5-topright">
                <span id="h5-online" class="online-count">● 0</span>
                ${this.cfg.radioUrl ? `<button class="top-btn" id="h5-radio-btn" title="Radio">♫</button>` : ''}
              </div>
            </div>
            <div id="h5-smstrip">
              <div id="h5-smstrip-left"></div>
              <div id="h5-smstrip-right">
                <button class="smstrip-right-btn" id="h5-editchat-btn" title="Edit Chat">⚙</button>
                <button class="smstrip-right-btn" id="h5-signin-btn" title="Sign Out / Disconnect">🔌</button>
                <button class="smstrip-right-btn" title="Help" onclick="location.href='/help'">❓</button>
                <div class="smstrip-brand">PH</div>
              </div>
            </div>
            <div id="h5-inputbar">
              <textarea id="h5-input" rows="1" placeholder="Type here…" disabled></textarea>
              <button class="ph-send-btn" id="h5-send">Send</button>
            </div>
          </div>

          <!-- Right: collapsible quickbar sidebar -->
          <div id="h5-sidebar">
            <button id="h5-sidebar-toggle" title="Toggle sidebar">◀</button>
            <div id="h5-sidebar-content">
              <div id="h5-utabs">
                <button class="utab active" id="utab-members" onclick="window._fridayChat?.showUserTab('members')">Visitors</button>
                <button class="utab" id="utab-friends" onclick="window._fridayChat?.showUserTab('friends')">Friends</button>
              </div>
              <div id="h5-userlist">
                <div id="h5-userlist-inner"></div>
              </div>
              <div id="h5-friendslist" class="hidden">
                <div id="h5-friendslist-inner"></div>
              </div>
              <a id="h5-cta-bot" href="/store" target="_top">🎁 Get a Chat Box</a>
              <button id="h5-signout-btn">Sign Out</button>
              <div id="h5-sidebar-footer">
                <div id="h5-footer-info">
                  <img id="h5-footer-av" src="/web_gear/av/1.png" alt="">
                  <div id="h5-footer-stats">
                    <span id="h5-footer-name" class="h5-footer-name">Guest</span>
                    <span id="h5-footer-xats" class="h5-footer-stat">0 xats</span>
                  </div>
                </div>
                <button id="h5-footer-signin" class="h5-footer-btn" title="Sign In / Out">🔌</button>
                <button id="h5-footer-editchat" class="h5-footer-btn" title="Edit Chat">⚙</button>
              </div>
            </div>
          </div>
        </div>

        <div id="h5-smpicker">
          <div id="h5-smpicker-search"><input placeholder="Search smileys…" id="h5-sm-search"></div>
          <div id="h5-smpicker-tabs"></div>
          <div id="h5-smpicker-grid"></div>
        </div>
      </div>

      <div id="h5-ctxmenu"></div>
      <div id="h5-toast-area"></div>
    `);

    const $ = id => document.getElementById(id);
    this.els = {
      root:       $('h5chat'),
      conn:       $('h5-connstatus'),
      connMsg:    $('h5-connstatus').querySelector('.cs-msg'),
      connSub:    $('h5-connstatus').querySelector('.cs-sub'),
      messages:   $('h5-messages'),
      typing:     $('h5-typing'),
      ulistInner: $('h5-userlist-inner'),
      ucount:     null,
      online:     $('h5-online'),
      announce:   $('h5-announce'),
      pmtabs:     $('h5-pmtabs'),
      input:      $('h5-input'),
      smStrip:    $('h5-smstrip-left'),
      smPicker:   $('h5-smpicker'),
      smGrid:     $('h5-smpicker-grid'),
      smTabs:     $('h5-smpicker-tabs'),
      smSearch:   $('h5-sm-search'),
      send:       $('h5-send'),
      ctxMenu:    $('h5-ctxmenu'),
      radioBtn:   $('h5-radio-btn'),
      friendsBtn: $('h5-friends-btn'),
      friendsCount:$('h5-friends-count'),
      friendsList:$('h5-friendslist'),
      friendsInner:$('h5-friendslist-inner'),
      flCount:    $('h5-fl-count'),
      userlist:   $('h5-userlist'),
      toastArea:  $('h5-toast-area'),
    };

    this.els.friendsBtn?.addEventListener('click', () => this.toggleFriends());

    document.getElementById('h5-editchat-btn')?.addEventListener('click', () => this.openEditChat());
    document.getElementById('h5-signin-btn')?.addEventListener('click', () => this.toggleSignIn());
    document.getElementById('h5-footer-signin')?.addEventListener('click', () => this.toggleSignIn());
    document.getElementById('h5-signout-btn')?.addEventListener('click', () => this.toggleSignIn());
    document.getElementById('h5-footer-editchat')?.addEventListener('click', () => this.openEditChat());
    document.getElementById('h5-sidebar-toggle')?.addEventListener('click', () => this.toggleSidebar());
    this.sidebarCollapsed = false;
    // Populate footer with session user info
    if (this.cfg.uid && this.cfg.uid > 0) {
      const av = Math.max(1, Math.min(1759, parseInt(this.cfg.avatar) || 1));
      const footerAv = document.getElementById('h5-footer-av');
      if (footerAv) footerAv.src = `/web_gear/av/${av}.png`;
      const footerName = document.getElementById('h5-footer-name');
      if (footerName) footerName.textContent = this.cfg.username || 'Guest';
    }
  }

  // ── EditChat / Sign-in / Sidebar ───────────────────────────────────────────
  openEditChat() {
    // Prefer the page-level editchat overlay if present
    const overlay = document.getElementById('editchat-overlay');
    if (overlay) {
      overlay.classList.toggle('open');
      return;
    }
    // Fallback: fire event for parent to handle
    window.dispatchEvent(new CustomEvent('phaze:editchat'));
  }

  toggleSignIn() {
    const btn      = document.getElementById('h5-signin-btn');
    const footerBtn = document.getElementById('h5-footer-signin');
    if (this.manualDisconnect) {
      this.manualDisconnect = false;
      if (btn) { btn.title = 'Sign Out / Disconnect'; btn.classList.remove('btn-disconnected'); }
      if (footerBtn) { footerBtn.title = 'Sign Out'; footerBtn.classList.remove('disconnected'); }
      this.connect();
    } else {
      this.manualDisconnect = true;
      clearTimeout(this.reconnectTimer);
      if (this.ws) { this.ws.onclose = null; this.ws.close(); this.ws = null; }
      this.joined = false;
      this.typingUsers.clear();
      this.renderTyping();
      this.setConnStatus('Disconnected', 'Click 🔌 to reconnect');
      if (btn) { btn.title = 'Reconnect'; btn.classList.add('btn-disconnected'); }
      if (footerBtn) { footerBtn.title = 'Reconnect'; footerBtn.classList.add('disconnected'); }
    }
  }

  toggleSidebar() {
    this.sidebarCollapsed = !this.sidebarCollapsed;
    const sidebar  = document.getElementById('h5-sidebar');
    const toggle   = document.getElementById('h5-sidebar-toggle');
    const content  = document.getElementById('h5-sidebar-content');
    sidebar?.classList.toggle('collapsed', this.sidebarCollapsed);
    if (toggle) toggle.textContent = this.sidebarCollapsed ? '▶' : '◀';
  }

  // ── WebSocket ──────────────────────────────────────────────────────────────
  connect() {
    this.setConnStatus('Connecting…', '');
    try { this.ws = new WebSocket(this.cfg.wsUrl); } catch(e) {
      this.setConnStatus('Connection failed', e.message, true); return;
    }
    this.ws.binaryType = 'arraybuffer'; // bridge may relay binary frames
    this.ws.onopen    = () => this.onOpen();
    this.ws.onmessage = e  => {
      // normalize to string — ArrayBuffer frames crashed onData (raw.split TypeError)
      if (typeof e.data === 'string') return this.onData(e.data);
      try { this.onData(new TextDecoder().decode(e.data)); } catch(_) {}
    };
    this.ws.onerror   = () => {};
    this.ws.onclose   = e  => this.onClose(e);
  }

  onOpen() {
    this.reconnectDelay = 2000;
    clearTimeout(this.reconnectTimer);
    this.yi = this.yc = this.ys = 0;
    this.setConnStatus('Joining room…', '');
    this.send('<policy-file-request/>');
    // Send <y> challenge request — server responds with yi/yc/ys
    const cfg = this.cfg;
    this.send(`<y r="${cfg.roomId}" v="0" u="${cfg.uid || 2}"/>`);
    // Fallback: if server doesn't send <y> back within 1s, join anyway
    this.yFallback = setTimeout(() => this.sendJoin(), 1000);
    this.joinFallback = setTimeout(() => {
      this.hideConnStatus();
      this.els.input.disabled = false;
      this.joined = true;
      this.appendSystemMsg(`Connected to ${this.cfg.roomName}`);
    }, 5000);
  }

  onClose() {
    this.joined = false;
    this.typingUsers.clear();
    this.renderTyping();
    if (this.manualDisconnect) return;
    this.setConnStatus('Disconnected', 'Reconnecting…');
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => this.connect(), this.reconnectDelay);
    this.reconnectDelay = Math.min(this.reconnectDelay * 1.5, 30000);
  }

  onData(raw) {
    const chunks = raw.split(/\0|\n/).filter(s => s.trim() && !s.includes('cross-domain-policy'));
    for (const chunk of chunks) {
      try { this.handlePacket(chunk.trim()); } catch(_) {}
    }
  }

  send(str) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(str + '\0');
  }

  sendJoin() {
    clearTimeout(this.yFallback);
    const cfg = this.cfg;
    const yi = this.yi, yc = this.yc, ys = this.ys;
    // Auth handshake: ym1/ym2 prove we received the <y> challenge
    const ym1 = yc ? (Math.floor(2 << (yi % 30)) % yc + yi) : 0;
    const ym2 = ys ? Math.floor(Math.pow(2, ys % 32)) : 0;
    const uid  = cfg.uid  || 2;  // 2 = guest
    const name = xmlEsc(cfg.username);
    const av   = cfg.avatar || 1;
    const k    = cfg.k1    || '0';
    const k3   = cfg.k3    || '0';
    const room = cfg.roomId;
    // Build power attributes d4..d15
    let pwrs = '';
    (cfg.powers || []).forEach((v, i) => { if (v) pwrs += ` d${i+4}="${v}"`; });
    const f = 1073741824 | (cfg.uid ? 0 : 1); // bit0=guest
    this.send(`<j2 cb="0" ym1="${ym1}" ym2="${ym2}" y="${yi}" k="${k}" k3="${k3}" c="${room}" f="${f}" u="${uid}" n="${name}" a="${av}" h="" v="0"${pwrs}/>`);
  }

  // ── Packet routing ─────────────────────────────────────────────────────────
  handlePacket(xml) {
    let doc;
    try { doc = new DOMParser().parseFromString(xml, 'text/xml'); } catch(_) { return; }
    const el = doc.documentElement;
    if (!el || el.nodeName === 'parsererror') return;
    const tag  = el.tagName;
    const attr = {};
    for (const a of el.attributes) attr[a.name] = a.value;
    switch (tag) {
      case 'y':    return this.onY(attr);
      case 'v':    return this.onV(attr);
      case 'u':    return this.onU(attr);
      case 'o':    return this.onU(attr);
      case 'q':    return this.onQ(attr);
      case 'dup':  return this.onDup();
      case 'm':    return this.onM(attr, el);
      case 'p':    return this.onP(attr);
      case 'i':    return this.onI(attr);
      case 'done': return this.onDone();
      case 'l':    return this.onL(attr);
      case 'c':    return this.onC(attr);
      case 'z':    return this.onZ(attr);
      case 'a':    return this.onA(attr);   // kiss/hug animation
      case 'gp':   return this.onGp(attr);  // group powers
      case 'g':    return this.onG(attr);   // game packet
    }
  }

  // ── Packet handlers ────────────────────────────────────────────────────────

  onY(a) {
    // Server sends yi/yc/ys — store for j2 auth math, then join
    this.yi = parseInt(a.yi) || 0;
    this.yc = parseInt(a.yc) || 0;
    this.ys = parseInt(a.ys) || 0;
    this.sendJoin();
  }

  onA(a) {
    // Kiss/hug animation — show as system message
    const uid  = parseInt(a.u) || 0;
    const user = this.users.get(uid);
    const name = user ? user.name : `User${uid}`;
    const kind = a.k || 'kiss';
    this.appendSystemMsg(`${name} sent a ${kind}! 💋`);
  }

  onGp(a) {
    // Parse p attr: |-delimited integer array → groupPowerArr[]
    this.groupPowerArr = (a.p || '').split('|').map(v => parseInt(v) || 0);
    // Parse g* attrs into gconfig dict
    this.gconfig = {};
    for (const k of Object.keys(a)) {
      if (k.startsWith('g')) this.gconfig[k] = a[k];
    }
  }

  onQ(a) {
    // Room redirect or force logout from server
    this.appendSystemMsg('Redirected by server' + (a.r ? ` → room ${a.r}` : ''));
    this.disconnect();
    if (a.r && a.r !== '0') {
      setTimeout(() => {
        this.cfg.roomId = a.r;
        this.connect();
      }, 1000);
    }
  }

  onDup() {
    this.appendSystemMsg('Duplicate connection detected — you were logged in elsewhere.');
    this.disconnect();
  }

  onV(a) {
    clearTimeout(this.joinFallback);
    this.joined = true;
    this.cfg.uid  = parseInt(a.i)  || this.cfg.uid;
    this.cfg.rank = this.rankFromProtocol(parseInt(a.r) || 5);
    this.hideConnStatus();
    this.els.input.disabled = false;
    this.els.input.focus();
    this.applyRoomBg(a.b);
    if (a.f) this.applyRoomFlags(parseInt(a.f));
  }

  onU(a) {
    const uid   = parseInt(a.u) || 0;
    const rank  = this.rankFromProtocol(parseInt(a.r) || 5);
    const name  = a.n || `User${uid}`;
    const av    = Math.max(1, Math.min(1759, parseInt(a.a) || 1));
    // bots: FRIDAY=1000000, GameBot=804, 9999 legacy
    const isBot = uid === 1000000 || uid === 804 || uid === 9999 || name === 'FRIDAY' || name === 'GameBot';
    const existing = this.users.get(uid);
    const rawD = [];
    for (let i = 4; i <= 15; i++) rawD.push((parseInt(a['d'+i]||'0',10))>>>0);
    // Merge server-sent bitmask with cached API powers
    const cachedD = this.powerCache.get(uid);
    const mergedD = rawD.map((v, i) => (v | (cachedD?.[i] || 0)) >>> 0);
    const user = { uid, name: window.PhazePowers?.cleanName(a.n) || name,
      displayN: a.n || name,  // raw n attr (may contain glow/color suffixes)
      rank, avatar: av, isBot,
      flags: parseInt(a.f) || 0, since: Date.now(),
      gagged: existing?.gagged || false,
      powers: a.p0 ? this.parsePowers(a) : (existing?.powers || []),
      d: mergedD,
      s: a.s || '',
    };
    this.users.set(uid, user);
    if (!existing && this.joined) this.appendSystemMsg(`${name} joined`);
    this.renderUserList();
    this.updateOnlineCount();
    // Lazily fetch PHAZE powers for this user
    if (!this.powerCache.has(uid)) this.fetchUserPowers(uid);
  }

  onM(a, el) {
    const uid  = parseInt(a.u) || 0;
    const text = a.t || '';
    const user = this.users.get(uid) || { name: `User${uid}`, rank: 'guest', avatar: 1, uid };
    // Clear typing indicator for this user
    this.clearTyping(uid);

    // Check for special message types
    const isAction = text.startsWith('/me ');
    const isDice   = text.match(/^\/roll\s*(\d+)?d(\d+)/i);
    const isHug    = text === '/hug' || text.startsWith('/hug ');
    const isKiss   = text === '/kiss' || text.startsWith('/kiss ');

    this.appendMessage({ uid, user, text, time: Date.now(), isPM: false, isAction, isDice });
    if (document.hidden) this.notifyPing();
  }

  onP(a) {
    const uid   = parseInt(a.u) || 0;
    const text  = a.t || '';
    const user  = this.users.get(uid) || { name: `User${uid}`, rank: 'guest', avatar: 1, uid };
    const toMe  = parseInt(a.to) === this.cfg.uid;
    const tabUid = toMe ? uid : parseInt(a.to);

    if (!this.pmTabs.has(tabUid)) {
      const tabUser = this.users.get(tabUid) || user;
      this.pmTabs.set(tabUid, { name: tabUser.name, msgs: [], unread: 0 });
      this.renderPMTabs();
    }
    const tab = this.pmTabs.get(tabUid);
    const msg = { uid, user, text, time: Date.now(), isPM: true, toMe };
    tab.msgs.push(msg);
    if (toMe && this.activePM !== tabUid) { tab.unread++; this.renderPMTabs(); }
    if (this.activePM === tabUid) this.appendMessage(msg);
    if (toMe) { this.notifyPing(true); this.toast(`PM from ${user.name}: ${text.slice(0,50)}`); }
  }

  onI(a) {
    this.applyRoomBg(a.b);
    if (a.y) this.showAnnounce(a.y);
  }

  onDone() {
    clearTimeout(this.joinFallback);
    this.joined = true;
    this.hideConnStatus();
    this.els.input.disabled = false;
    this.appendSystemMsg(`You joined ${this.cfg.roomName}`);
  }

  onL(a) {
    if (a.t && !a.u) {
      this.setConnStatus('Removed', a.t, true); return;
    }
    const uid = parseInt(a.u) || 0;
    if (uid && uid !== this.cfg.uid) {
      const user = this.users.get(uid);
      if (user) { this.appendSystemMsg(`${user.name} left`); this.users.delete(uid); }
      this.renderUserList(); this.updateOnlineCount();
    }
  }

  onC(a) {
    const t = a.t || '';
    const uid = parseInt(a.u) || 0;
    const user = this.users.get(uid);
    const name = user?.name || `User${uid}`;

    if (t === '/g')  { if (user) user.gagged = true;  this.appendSystemMsg(`${name} was gagged`); this.renderUserList(); }
    if (t === '/G')  { if (user) user.gagged = false; this.appendSystemMsg(`${name} was ungagged`); this.renderUserList(); }
    if (t === '/k')  {
      this.appendSystemMsg(`${name} was kicked`);
      if (uid === this.cfg.uid) this.setConnStatus('You were kicked', a.r || '', true);
    }
    if (t === '/b')  { this.appendSystemMsg(`${name} was banned`); }
    if (t === '/m' || t === '/M' || t === '/e' || t === '/d') {
      const rankMap = { '/e': 'owner', '/M': 'mod', '/m': 'member', '/d': 'guest' };
      if (user) { user.rank = rankMap[t] || 'guest'; this.renderUserList(); }
      this.appendSystemMsg(`${name} is now ${rankMap[t] || 'guest'}`);
    }
  }

  // <z> — typing indicator
  onZ(a) {
    const uid = parseInt(a.u) || 0;
    if (uid === this.cfg.uid) return;
    const user = this.users.get(uid);
    if (!user) return;
    const t = a.t || '';

    // typing indicator: /RTypeOn / /RTypeOff
    const isTyping = (t === '1' || t === '/RTypeOn');
    const stopTyping = (t === '0' || t === '/RTypeOff');

    if (isTyping) {
      this.typingUsers.add(uid);
      clearTimeout(this.typingTimers.get(uid));
      this.typingTimers.set(uid, setTimeout(() => {
        this.typingUsers.delete(uid);
        this.renderTyping();
      }, 4000));
    } else if (stopTyping) {
      this.typingUsers.delete(uid);
    } else if (t.startsWith('/l')) {
      // locate user — ignore for now
    } else if (t.startsWith('/a')) {
      // @user — could highlight
    }
    this.renderTyping();
  }

  // <g> — game result (dice etc)
  onG(a) {
    const uid  = parseInt(a.u) || 0;
    const user = this.users.get(uid) || { name: `User${uid}`, uid, rank: 'guest', avatar: 1 };
    const type = a.t || '';
    const val  = a.v || '';

    if (type === 'd') {
      // Dice roll result
      const sides = parseInt(a.s) || 6;
      const result = parseInt(val) || 1;
      this.appendDice(user, result, sides);
    }
  }

  // ── Sending ────────────────────────────────────────────────────────────────
  sendMessage() {
    const text = this.els.input.value.trim();
    if (!text || !this.joined) return;

    // Slash commands
    if (text.startsWith('/roll')) {
      const m = text.match(/^\/roll\s*(\d+)?d?(\d+)?/i);
      const sides = parseInt(m?.[2] || m?.[1] || '6') || 6;
      const result = Math.floor(Math.random() * sides) + 1;
      this.send(`<g t="d" s="${sides}" v="${result}" u="${this.cfg.uid}" />`);
      // Also show locally
      const me = this.users.get(this.cfg.uid) || { name: this.cfg.username, uid: this.cfg.uid, rank: this.cfg.rank, avatar: this.cfg.avatar };
      this.appendDice(me, result, sides);
      this.els.input.value = '';
      return;
    }

    if (this.activePM !== null) {
      this.send(`<p u="${this.cfg.uid}" to="${this.activePM}" t="${xmlEsc(text)}" />`);
      const me = { uid: this.cfg.uid, name: this.cfg.username, rank: this.cfg.rank, avatar: this.cfg.avatar };
      const msg = { uid: this.cfg.uid, user: me, text, time: Date.now(), isPM: true, toMe: false };
      this.appendMessage(msg);
      this.pmTabs.get(this.activePM)?.msgs.push(msg);
    } else {
      this.send(`<m u="${this.cfg.uid}" t="${xmlEsc(text)}" />`);
    }

    this.els.input.value = '';
    this.els.input.style.height = '';
    this.stopTypingSend();
  }

  // ── Typing indicators ──────────────────────────────────────────────────────
  sendTyping() {
    if (!this.joined || this.activePM !== null) return;
    this.send(`<z u="${this.cfg.uid}" t="1" />`);
  }

  stopTypingSend() {
    clearTimeout(this.typingSendTimer);
    if (!this.joined) return;
    this.send(`<z u="${this.cfg.uid}" t="0" />`);
  }

  clearTyping(uid) {
    clearTimeout(this.typingTimers.get(uid));
    this.typingTimers.delete(uid);
    this.typingUsers.delete(uid);
    this.renderTyping();
  }

  renderTyping() {
    const users = [...this.typingUsers].map(uid => this.users.get(uid)?.name || `User${uid}`);
    if (!users.length) { this.els.typing.innerHTML = ''; return; }
    const txt = users.length === 1 ? `${users[0]} is typing…`
              : users.length === 2 ? `${users[0]} and ${users[1]} are typing…`
              : `${users[0]} and ${users.length - 1} others are typing…`;
    this.els.typing.innerHTML = `<span class="typing-dots"><span></span><span></span><span></span></span> ${esc(txt)}`;
  }

  // ── Message rendering ──────────────────────────────────────────────────────
  appendMessage({ uid, user, text, time, isPM, toMe, isAction }) {
    if (this.ignored.has(uid) && uid !== this.cfg.uid) return; // ignore: their messages don't render
    const panel = this.els.messages;
    const atBottom = panel.scrollHeight - panel.scrollTop - panel.clientHeight < 100;
    const timeStr = new Date(time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const rankCls = `rank-${user.rank || 'guest'}`;
    const pawnRank = user.isBot ? 'bot' : (user.rank || 'guest');
    const avUrl   = user.avatar && user.avatar > 1
      ? `/web_gear/av/${user.avatar}.png`
      : `/web_gear/av/1.png`;
    const isMe    = uid === this.cfg.uid;
    const gaggedCls = user.gagged ? ' gagged' : '';

    // Group consecutive messages from same user
    const last = panel.lastElementChild;
    const sameUser = last && parseInt(last.dataset.uid) === uid && !last.classList.contains('system') && !last.classList.contains('dice');
    const timeDiff = last ? Date.now() - (parseInt(last.dataset.time) || 0) : 9999;
    const grouped  = sameUser && timeDiff < 120000; // group within 2 min

    let html;
    if (isAction) {
      html = `<div class="msg action" data-uid="${uid}" data-time="${time}">
        <span class="action-name ${rankCls}">${esc(user.name)}</span>
        <span class="action-text">${this.renderText(text.slice(4))}</span>
        <span class="msg-time">${timeStr}</span>
      </div>`;
    } else if (grouped) {
      html = `<div class="msg grouped${isPM ? (toMe?' pm-in':' pm-out') : ''}" data-uid="${uid}" data-time="${time}">
        <div class="msg-gap"></div><span class="msg-text${gaggedCls}">${this.renderText(text)}</span>
      </div>`;
    } else {
      // mockup: two-line layout — avatar | [name + rank pill + time] / [text]
      const powerBadge = this.getPowerBadge(user);
      const rankPill = this.getRankPill(user);
      html = `<div class="msg msg2${isPM?(toMe?' pm-in':' pm-out'):''}${isMe?' is-me':''}" data-uid="${uid}" data-time="${time}">
        <div class="msg-av-wrap" data-uid="${uid}">
          <img class="msg-av" src="${avUrl}" alt="" onerror="this.src='/web_gear/av/1.png'">
          ${this.pawnSvg(pawnRank, 'msg-pawn')}
        </div>
        <div class="msg-body">
          <div class="msg-head">
            <span class="msg-name ${rankCls}" data-uid="${uid}"${this.nameColorStyle(user)}>${esc(user.name)}</span>${rankPill}${powerBadge}${user.gagged ? '<span class="gag-badge">gagged</span>' : ''}<span class="msg-time">${timeStr}</span>
          </div>
          <div class="msg-text${gaggedCls}">${this.renderText(text)}</div>
        </div>
      </div>`;
    }

    const msgId = `msg-${Date.now()}-${Math.random().toString(36).slice(2,7)}`;
    const row = document.createElement('div');
    row.className = 'msg-wrap';
    row.dataset.msgId = msgId;
    row.innerHTML = html +
      `<button class="msg-react-btn" title="React">😊</button>` +
      `<div class="msg-reactions"></div>`;

    // Click handlers
    row.querySelectorAll('[data-uid]').forEach(el => {
      if (el.tagName === 'IMG' || el.classList.contains('msg-name')) {
        el.addEventListener('click', e => { e.stopPropagation(); this.showCtxMenu(uid, e.clientX, e.clientY); });
      }
    });

    row.querySelector('.msg-react-btn').addEventListener('click', e => {
      e.stopPropagation();
      this.showReactionPicker(msgId, e.currentTarget);
    });

    panel.appendChild(row);
    // Apply PHAZE power effects to message name/avatar
    if (window.PhazePowers && user.d) {
      PhazePowers.apply(user, {
        name:   row.querySelector('.msg-name'),
        avatar: row.querySelector('.msg-av'),
      });
    }
    // Trim old messages (keep last 300)
    while (panel.children.length > 300) panel.removeChild(panel.firstChild);
    if (atBottom) panel.scrollTop = panel.scrollHeight;

    // Store for main tab buffer
    if (!isPM) this.mainMsgs.push({ uid, user, text, time, isPM, toMe, isAction });
    if (this.mainMsgs.length > 300) this.mainMsgs.shift();
  }

  appendDice(user, result, sides) {
    const panel = this.els.messages;
    const atBottom = panel.scrollHeight - panel.scrollTop - panel.clientHeight < 100;
    const faces = ['', '⚀','⚁','⚂','⚃','⚄','⚅'];
    const face  = sides === 6 && result <= 6 ? faces[result] : result;
    const wrap  = document.createElement('div');
    wrap.className = 'msg-wrap';
    wrap.innerHTML = `<div class="msg dice" data-uid="${user.uid}">
      <img class="msg-av" src="/assets/smilies/chatter.png" alt="" >
      <div class="dice-result">
        <span class="dice-face">${face}</span>
        <span class="dice-label"><strong>${esc(user.name)}</strong> rolled a <strong>${result}</strong>${sides!==6?` (d${sides})`:''}!</span>
      </div>
    </div>`;
    panel.appendChild(wrap);
    if (atBottom) panel.scrollTop = panel.scrollHeight;
  }

  appendSystemMsg(text) {
    const panel = this.els.messages;
    const wrap  = document.createElement('div');
    wrap.className = 'msg-wrap';
    wrap.innerHTML = `<div class="msg system"><div class="msg-text">${esc(text)}</div></div>`;
    panel.appendChild(wrap);
    panel.scrollTop = panel.scrollHeight;
  }

  // ── Text rendering ─────────────────────────────────────────────────────────
  renderText(raw) {
    let out = esc(raw);
    // (name) style smileys
    if (this.smileyRx) {
      out = out.replace(this.smileyRx, (match, code) => {
        const info = this.smileys?.[code.toLowerCase()];
        if (!info) return match;
        return this.smileyHtml(code, info, `(${code})`);
      });
    }
    // Text shortcut smileys: :) :d ;) etc
    if (this.shortcuts && this.smileys) {
      const scRx = /(:\)|:-\)|=\)|:d|:-d|;-?\)|:o|:-o|:p|:-p|\(cool\)|8-\)|8\)|:@|:s|:-s|:\$|:-\$|:'\(|\|-\)|:\||:-\||\(\*\)|:-\*|:\[|:-\[|:-?\()(?=\s|$)/gi;
      out = out.replace(scRx, m => {
        const name = this.shortcuts[m.toLowerCase()];
        const info = name && this.smileys[name];
        if (!info) return m;
        return this.smileyHtml(name, info, m);
      });
    }
    // Bold **text**
    out = out.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    // URLs
    out = out.replace(/(https?:\/\/[^\s<>"']{4,})/g, '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>');
    return out;
  }

  // Animated smiley: harvested strips are horizontal frame sheets (square frames).
  // Multi-frame → span animated via steps(); single frame → plain img.
  smileyHtml(code, info, alt) {
    const ix = this.smIndex?.[code.toLowerCase()];
    const n = ix?.n || 1;
    if (n > 1) {
      const s = 19; // rendered frame size px
      return `<span class="smiley smx" title="${esc(alt)}" style="background-image:url('${info.url}');--end:-${n * s}px;animation:smx-play ${(n * 0.18).toFixed(2)}s steps(${n}) infinite"></span>`;
    }
    return `<img class="smiley" src="${info.url}" alt="${esc(alt)}" title="${esc(alt)}" loading="lazy" onerror="this.style.display='none'">`;
  }

  // Pawn: one shape, tinted — colors verbatim from the reference rank palette
  static PAWN_COLORS = {
    guest:   '#00C000', member: '#6565FF', mod:    '#FFFFFF',
    owner:   '#FF9900', admin:  '#000001', bot:    '#06b6d4',
    offline: '#FF0000', banned: '#964B00', ignored:'#606060',
  };
  pawnSvg(rank, cls = '') {
    const c = FridayChat.PAWN_COLORS[rank] || FridayChat.PAWN_COLORS.guest;
    return `<svg class="pawn-i${cls ? ' ' + cls : ''}" style="color:${c}" aria-label="${rank}"><use href="#ph-pawn"/></svg>`;
  }

  // Rank badge pill (ADMIN / OWNER / MOD …) — mockup style
  getRankPill(user) {
    const rank = user.isBot ? 'bot' : (user.rank || 'guest');
    const labels = { admin: 'ADMIN', owner: 'OWNER', mod: 'MOD', bot: 'BOT' };
    if (!labels[rank]) return '';
    return `<span class="rank-pill pill-${rank}">${labels[rank]}</span>`;
  }

  // Per-user vivid name color (mockup style) — special ranks keep their rank color
  nameColorStyle(user) {
    const rank = user.rank || 'guest';
    if (rank === 'admin' || rank === 'owner' || rank === 'mod' || rank === 'bot') return '';
    const uid = Math.abs(user.uid || 0);
    const hue = (uid * 137.508) % 360;  // golden-angle spread
    return ` style="color:hsl(${hue.toFixed(0)},78%,68%)"`;
  }

  getPowerBadge(user) {
    if (!user.powers?.length) return '';
    // Show first 3 power icons
    return user.powers.slice(0, 3).map(pname =>
      `<img class="power-badge" src="/assets/sm2/${pname}/${pname}.png" title="${pname}" onerror="this.style.display='none'">`
    ).join('');
  }

  parsePowers(a) {
    if (!this.powersById) return [];
    const list = [];
    // server sends p0..p23 as bitmasks (32 bits per p-block)
    for (let i = 0; i <= 23; i++) {
      const mask = parseInt(a['p' + i] || '0');
      if (!mask) continue;
      for (let b = 0; b < 32; b++) {
        if (mask & (1 << b)) {
          const id = i * 32 + b;
          const p  = this.powersById[id];
          if (p) list.push(p.name);
        }
      }
    }
    return list;
  }

  // ── Room background ────────────────────────────────────────────────────────
  // PHAZE default backgrounds — pure CSS gradients (no image files, themeable).
  // Index 0 is the house default; rooms can select 1..N like classic numbered bgs.
  static BACKGROUNDS = [
    'radial-gradient(120% 90% at 50% -10%, #1c1340 0%, #0d0a1e 55%, #07060f 100%)', // 0 default — deep space purple
    'radial-gradient(100% 80% at 50% 0%, #20184f, #0b1230 60%, #061021)',           // 1 nebula
    'linear-gradient(180deg, #3a1a52, #5b1d4a 35%, #1a0e26)',                        // 2 sunset
    'radial-gradient(120% 90% at 50% 0%, #0d2b3a, #08131f 60%, #050a12)',            // 3 ocean
    'linear-gradient(180deg, #14301f, #0a1a13 55%, #060f0a)',                        // 4 forest
    'radial-gradient(100% 80% at 50% 0%, #16213e, #0b1020 60%, #07090f)',            // 5 midnight
    'linear-gradient(180deg, #102b2b, #0a2230 45%, #0a1326)',                        // 6 aurora
    'radial-gradient(120% 90% at 50% 0%, #3a1313, #200a0f 55%, #0d0608)',            // 7 ember
  ];

  applyRoomBg(b) {
    const root = this.els.root;
    const presetIdx = (n) => FridayChat.BACKGROUNDS[Math.max(0, Math.min(FridayChat.BACKGROUNDS.length - 1, n))];
    const setDefault = () => {
      root.style.backgroundImage = presetIdx(0);
      root.style.backgroundSize = ''; root.style.backgroundPosition = '';
    };
    if (!b) { setDefault(); return; }
    const parts = b.split(';=');
    const bg    = parts[0];
    const outer = parts[3] || '';
    const radio = parts[4] || '';

    if (!bg || bg === 'default') {
      setDefault();
    } else if (/^\d+$/.test(bg)) {
      // numeric → PHAZE preset gradient (no external assets)
      root.style.backgroundImage = presetIdx(parseInt(bg));
      root.style.backgroundSize = ''; root.style.backgroundPosition = '';
    } else if (/^https?:\/\//i.test(bg)) {
      // custom image — only honor https (avoid mixed-content warnings)
      if (/^https:\/\//i.test(bg)) {
        root.style.backgroundImage    = `url('${bg}')`;
        root.style.backgroundSize     = 'cover';
        root.style.backgroundPosition = 'center';
      } else {
        setDefault();
      }
    } else {
      setDefault();
    }

    if (outer && outer.match(/^[0-9a-f]{6}$/i)) {
      root.style.setProperty('--room-outer', '#' + outer);
    }
    if (radio && radio.startsWith('http') && radio !== this.cfg.radioUrl) {
      this.cfg.radioUrl = radio;
      this.startRadio();
      if (this.els.radioBtn) this.els.radioBtn.style.display = 'flex';
    }
  }

  applyRoomFlags(f) {
    // f & 1 = members only, f & 2 = no guest chat, etc.
  }

  // ── User list ──────────────────────────────────────────────────────────────
  renderUserList() {
    // mockup: flat list ordered by rank, each row = avatar+dot | name / rank subtitle
    const rankOrder = { admin:0, owner:1, mod:2, bot:3, member:4, guest:5 };
    const subtitles = { admin:'Admin', owner:'Owner', mod:'Moderator', bot:'Bot', member:'Member', guest:'Guest' };
    const list = [...this.users.values()].sort((a, b) => {
      const ra = rankOrder[a.isBot ? 'bot' : (a.rank in rankOrder ? a.rank : 'guest')];
      const rb = rankOrder[b.isBot ? 'bot' : (b.rank in rankOrder ? b.rank : 'guest')];
      return ra - rb || a.name.localeCompare(b.name);
    });
    let html = '';
    for (const u of list) {
      const key = u.isBot ? 'bot' : (u.rank in rankOrder ? u.rank : 'guest');
      const pawnKey = this.ignored.has(u.uid) ? 'ignored' : key; // grey pawn, classic-style
      const isMe = u.uid === this.cfg.uid;
      const isFriend = this.friends.has(u.uid);
      html += `<div class="uentry rank-${key}${isMe?' is-me':''}${u.gagged?' is-gagged':''}" data-uid="${u.uid}">
        <div class="uentry-av-wrap">
          <img class="uentry-av" src="/web_gear/av/${u.avatar > 1 ? u.avatar : 1}.png" alt="" onerror="this.src='/web_gear/av/1.png'">
          <span class="uentry-online-dot"></span>
        </div>
        <div class="uentry-meta">
          <span class="uname"${this.nameColorStyle(u)}>${esc(u.name)}${isMe?' <em>(you)</em>':''}</span>
          <span class="uentry-sub">${this.pawnSvg(pawnKey, 'uentry-pawn')}${subtitles[key]}</span>
        </div>
        ${isFriend ? '<span class="friend-dot" title="Friend">♥</span>' : ''}
        ${u.gagged ? '<span class="gag-icon" title="Gagged">🔇</span>' : ''}
      </div>`;
    }
    this.els.ulistInner.innerHTML = html;
    // Apply power effects to rendered user entries
    if (window.PhazePowers) {
      this.els.ulistInner.querySelectorAll('.uentry').forEach(el => {
        const uid = parseInt(el.dataset.uid);
        const u = this.users.get(uid);
        if (u) {
          PhazePowers.apply(u, {
            name:   el.querySelector('.uname'),
            avatar: el.querySelector('.uentry-av-wrap img'),
          });
        }
      });
    }
    this.els.ulistInner.querySelectorAll('.uentry').forEach(el => {
      el.addEventListener('click', e => {
        e.stopPropagation(); // else the document close-handler shuts the dialog instantly
        this.showCtxMenu(parseInt(el.dataset.uid), e.clientX, e.clientY);
      });
    });
  }

  updateOnlineCount() {
    const n = this.users.size;
    if (this.els.online) this.els.online.textContent = `● ${n}`;
  }

  showUserTab(tab) {
    const isMembers = tab === 'members';
    this.els.userlist?.classList.toggle('hidden', !isMembers);
    this.els.friendsList?.classList.toggle('hidden', isMembers);
    document.getElementById('utab-members')?.classList.toggle('active', isMembers);
    document.getElementById('utab-friends')?.classList.toggle('active', !isMembers);
  }

  // ── Friends ────────────────────────────────────────────────────────────────
  loadFriends() {
    fetch('/api/friends?action=list')
      .then(r => r.json())
      .then(data => {
        if (!data.friends) return;
        this.friends.clear();
        for (const f of data.friends) this.friends.set(parseInt(f.uid), f);
        this.renderFriendsList();
        const onlineCount = [...this.friends.values()].filter(f => this.users.has(parseInt(f.uid))).length;
        if (onlineCount > 0 && this.els.friendsCount) {
          this.els.friendsCount.textContent = onlineCount;
          this.els.friendsCount.style.display = 'inline';
        }
      })
      .catch(() => {});
  }

  renderFriendsList() {
    const list = [...this.friends.values()];
    const online  = list.filter(f => this.users.has(parseInt(f.uid)));
    const offline = list.filter(f => !this.users.has(parseInt(f.uid)));

    let html = '';
    if (online.length) {
      html += `<div class="ulist-group">In this room <span class="ulist-gcount">${online.length}</span></div>`;
      for (const f of online) {
        const u = this.users.get(parseInt(f.uid));
        const av = Math.max(1, parseInt(f.avatar || u?.avatar) || 1);
        html += `<div class="uentry friend-online" data-uid="${f.uid}">
          <div class="uentry-av-wrap" style="position:relative">
            <img class="uentry-av" src="/web_gear/av/${av}.png" alt="" onerror="this.src='/web_gear/av/1.png'">
            <span class="friend-online-dot"></span>
          </div>
          <span class="uname">${esc(f.name || f.username)}</span>
        </div>`;
      }
    }
    if (offline.length) {
      html += `<div class="ulist-group">Friends <span class="ulist-gcount">${offline.length}</span></div>`;
      for (const f of offline) {
        const av = Math.max(1, parseInt(f.avatar) || 1);
        html += `<div class="uentry friend-offline" data-uid="${f.uid}">
          <div class="uentry-av-wrap">
            <img class="uentry-av" src="/web_gear/av/${av}.png" alt="" onerror="this.src='/web_gear/av/1.png'" style="opacity:.45;filter:grayscale(60%)">
          </div>
          <div class="uentry-meta">
            <span class="uname" style="opacity:.55">${esc(f.name || f.username)}</span>
            <span class="uentry-sub">${this.pawnSvg('offline', 'uentry-pawn')}Offline</span>
          </div>
        </div>`;
      }
    }
    if (!list.length) html = '<div class="ulist-empty">No friends yet</div>';

    if (this.els.friendsInner) this.els.friendsInner.innerHTML = html;
    if (this.els.flCount) this.els.flCount.textContent = `(${list.length})`;

    this.els.friendsInner?.querySelectorAll('.uentry').forEach(el => {
      el.addEventListener('click', e => {
        e.stopPropagation();
        this.showCtxMenu(parseInt(el.dataset.uid), e.clientX, e.clientY);
      });
    });
  }

  toggleFriends() {
    this.friendsVisible = !this.friendsVisible;
    this.els.friendsList?.classList.toggle('hidden', !this.friendsVisible);
    this.els.userlist?.classList.toggle('hidden', this.friendsVisible);
    this.els.friendsBtn?.classList.toggle('active', this.friendsVisible);
  }

  // ── Context menu ───────────────────────────────────────────────────────────
  // User dialog — user action dialog
  // title bar "Name (id)" + ✕, avatar header, fixed 2-column button grid
  // where unavailable actions render GREYED (not hidden), exactly like Flash.
  showCtxMenu(uid, x, y) {
    const user  = this.users.get(uid) || this.friends.get(uid);
    if (!user) return;
    const menu  = this.els.ctxMenu;
    const isMe  = uid === this.cfg.uid;
    const myRank = this.cfg.rank || 'guest';
    const me = { admin: myRank === 'admin', owner: myRank === 'owner' || myRank === 'admin', mod: ['mod','owner','admin'].includes(myRank) };
    const th = { admin: user.rank === 'admin', owner: user.rank === 'owner' || user.rank === 'admin', mod: ['mod','owner','admin'].includes(user.rank) };
    // Flash matrix ()
    const bKick = !isMe && !user.isBot && (
      (me.admin && !th.admin) ||
      (me.owner && !me.admin && !th.owner) ||
      (me.mod && !me.owner && !th.mod));
    const bBan   = bKick && me.mod;
    const bMake  = me.mod   && !isMe && !user.isBot;
    const bMake2 = me.owner && !isMe && !user.isBot;
    const bMake3 = me.admin && !isMe && !user.isBot;
    const isFriend  = this.friends.has(uid);
    const isIgnored = this.ignored.has(uid);
    const avUrl = `/web_gear/av/${Math.max(1, Math.min(1759, user.avatar || 1))}.png`;
    const pawnRank = user.isBot ? 'bot' : (user.rank || 'guest');
    const status = (user.s || '').split('#')[0];

    // xBut: enabled or greyed — Flash never hides, it greys
    const B = (label, action, enabled, danger = '') =>
      `<button class="xdlg-btn${enabled ? '' : ' disabled'}${danger}"${enabled ? ` data-action="${action}"` : ' tabindex="-1"'}>${label}</button>`;

    menu.innerHTML = `
      <div class="xdlg-title">
        <span class="xdlg-title-txt">${esc(user.name)} <span class="xdlg-id">(${uid})</span></span>
        <button class="xdlg-close" data-action="close">✕</button>
      </div>
      <div class="xdlg-head">
        <img class="ctx-av" src="${avUrl}" data-action="profile" onerror="this.src='/web_gear/av/1.png'">
        <div style="min-width:0">
          <div class="ctx-name rank-${user.rank||'guest'}"${this.nameColorStyle(user)}>${esc(user.name)}${isMe?' <em>(you)</em>':''}</div>
          <div class="ctx-rank">${this.pawnSvg(isIgnored ? 'ignored' : pawnRank, 'uentry-pawn')} ${pawnRank}${user.gagged?' · gagged':''}${isIgnored?' · ignored':''}</div>
          ${status ? `<div class="ctx-status">${esc(status)}</div>` : ''}
        </div>
      </div>
      <div class="xdlg-grid">
        ${B('Private Chat',    'pm',       !isMe)}
        ${B('Private Message', 'pm',       !isMe)}
        ${B(isFriend ? 'Unfriend' : 'Add as friend', isFriend ? 'unfriend' : 'friend', !isMe)}
        ${B(isIgnored ? 'Unignore' : 'Ignore',       isIgnored ? 'unignore' : 'ignore', !isMe && !user.isBot)}
        ${B('Kick', 'kick', bKick, ' danger')}
        ${B(user.gagged ? 'Ungag' : 'Ban', user.gagged ? 'ungag' : 'ban', bBan, ' danger')}
        ${B('Make guest',     'mkguest',  bMake  && user.rank !== 'guest' && !th.owner)}
        ${B('Make member',    'mkmember', bMake  && user.rank !== 'member')}
        ${B('Make moderator', 'mkmod',    bMake2 && user.rank !== 'mod')}
        ${B('Make owner',     'mkowner',  bMake3 && user.rank !== 'owner')}
        ${B('Send Phaze',     'transfer', !isMe && !user.isBot && uid > 0)}
        ${B('Gift',           'gift',     !isMe && !user.isBot && uid > 0)}
        ${B('Powers',         'powers',   !user.isBot && uid > 0)}
        ${B('Profile',        'profile',  true)}
      </div>`;

    const vw = window.innerWidth, vh = window.innerHeight;
    menu.style.left = Math.min(x + 4, vw - 348) + 'px';
    menu.style.top  = Math.min(y + 4, vh - 420) + 'px';
    menu.classList.add('open');

    menu.querySelectorAll('[data-action]').forEach(btn => {
      btn.addEventListener('click', () => {
        if (btn.dataset.action !== 'close') this.ctxAction(btn.dataset.action, uid, user);
        this.closeCtxMenu();
      });
    });
  }

  ctxAction(action, uid, user) {
    switch (action) {
      case 'profile': window.open(`/profile?u=${uid}`, '_blank'); break;
      case 'pm':      this.openPM(uid, user.name); break;
      case 'friend':  this.addFriend(uid); break;
      case 'unfriend':this.removeFriend(uid); break;
      case 'ignore':  this.setIgnored(uid, true); break;
      case 'unignore':this.setIgnored(uid, false); break;
      case 'transfer':window.open(`/transfer?to=${uid}`, '_top'); break;
      case 'gift':    window.open(`/gifts?to=${uid}`, '_top'); break;
      case 'powers':  window.open(`/profile?u=${uid}#powers`, '_blank'); break;
      case 'mkowner': this.sendRankCmd(uid, 3); break;
      case 'mkmod':   this.sendRankCmd(uid, 2); break;
      case 'mkmember':this.sendRankCmd(uid, 1); break;
      case 'mkguest': this.sendRankCmd(uid, 0); break;
      case 'gag':     this.send(`<c t="/g" u="${uid}" />`); break;
      case 'ungag':   this.send(`<c t="/G" u="${uid}" />`); break;
      case 'kick':    this.send(`<c t="/k" u="${uid}" />`); break;
      case 'ban':     this.send(`<c t="/b" u="${uid}" />`); break;
    }
  }

  // Ignore (classic-style): hides their messages, grey pawn — persisted locally
  setIgnored(uid, on) {
    if (on) this.ignored.add(uid); else this.ignored.delete(uid);
    try { localStorage.setItem('phaze_ignored', JSON.stringify([...this.ignored])); } catch(_) {}
    this.renderUserList();
    this.toast(on ? `${this.users.get(uid)?.name || 'User'} ignored` : 'Unignored');
  }

  sendRankCmd(uid, rank) {
    const cmds = { 0:'/d', 1:'/m', 2:'/M', 3:'/e' };
    this.send(`<c t="${cmds[rank]||'/d'}" u="${uid}" />`);
  }

  addFriend(uid) {
    fetch('/api/friends', { method:'POST', body: new URLSearchParams({ action:'add', uid }) })
      .then(r => r.json()).then(d => {
        if (d.ok) { this.loadFriends(); this.toast(`Friend added!`); }
        else this.toast(d.error || 'Could not add friend', 'error');
      }).catch(() => this.toast('Could not add friend', 'error'));
  }

  removeFriend(uid) {
    fetch('/api/friends', { method:'POST', body: new URLSearchParams({ action:'remove', uid }) })
      .then(r => r.json()).then(d => {
        if (d.ok) { this.friends.delete(uid); this.renderFriendsList(); this.renderUserList(); this.toast('Friend removed'); }
      }).catch(() => {});
  }

  closeCtxMenu() { this.els.ctxMenu.classList.remove('open'); this.els.ctxMenu.innerHTML = ''; }

  // ── Reactions ──────────────────────────────────────────────────────────────
  // reactions: Map<msgId, Map<emoji, Set<uid>>>
  // uid 0 = "me" (local user)

  showReactionPicker(msgId, anchor) {
    let picker = document.getElementById('reaction-picker');
    if (picker && picker.dataset.msgId === msgId) { picker.remove(); return; }
    if (picker) picker.remove();

    const EMOJIS = ['👍','❤️','😂','😮','😢','🔥','💯','👀','🎉','💜'];
    picker = document.createElement('div');
    picker.className = 'reaction-picker';
    picker.id = 'reaction-picker';
    picker.dataset.msgId = msgId;
    picker.innerHTML = EMOJIS.map(e => `<span class="rp-em" data-em="${e}">${e}</span>`).join('');

    document.body.appendChild(picker);

    // Position near anchor
    const rect = anchor.getBoundingClientRect();
    const pw = 220, ph = 50;
    let left = rect.right - pw;
    let top  = rect.top - ph - 6;
    if (left < 6) left = 6;
    if (top < 6)  top = rect.bottom + 4;
    picker.style.left = left + 'px';
    picker.style.top  = top  + 'px';

    picker.querySelectorAll('.rp-em').forEach(btn => {
      btn.addEventListener('click', e => {
        e.stopPropagation();
        this.toggleReaction(msgId, btn.dataset.em);
        picker.remove();
      });
    });

    const close = e => { if (!picker.contains(e.target)) { picker.remove(); document.removeEventListener('click', close); } };
    setTimeout(() => document.addEventListener('click', close), 10);
  }

  toggleReaction(msgId, emoji) {
    if (!this.reactions) this.reactions = new Map();
    if (!this.reactions.has(msgId)) this.reactions.set(msgId, new Map());
    const msgReactions = this.reactions.get(msgId);
    if (!msgReactions.has(emoji)) msgReactions.set(emoji, new Set());
    const users = msgReactions.get(emoji);
    const myUid = this.cfg.uid || 0;
    if (users.has(myUid)) { users.delete(myUid); if (!users.size) msgReactions.delete(emoji); }
    else users.add(myUid);
    this.renderReactions(msgId);
  }

  renderReactions(msgId) {
    const row = document.querySelector(`.msg-wrap[data-msg-id="${msgId}"]`);
    if (!row) return;
    const bar = row.querySelector('.msg-reactions');
    if (!bar) return;
    const msgReactions = this.reactions?.get(msgId);
    if (!msgReactions || !msgReactions.size) { bar.innerHTML = ''; return; }
    const myUid = this.cfg.uid || 0;
    bar.innerHTML = [...msgReactions.entries()]
      .filter(([, users]) => users.size > 0)
      .map(([emoji, users]) => {
        const mine = users.has(myUid);
        return `<span class="rxn-pill${mine?' mine':''}" data-msgid="${msgId}" data-em="${emoji}" title="${users.size} reaction${users.size>1?'s':''}">
          ${emoji}<span class="rxn-count">${users.size}</span>
        </span>`;
      }).join('');
    bar.querySelectorAll('.rxn-pill').forEach(pill => {
      pill.addEventListener('click', () => this.toggleReaction(pill.dataset.msgid, pill.dataset.em));
    });
  }

  // ── PM tabs ────────────────────────────────────────────────────────────────
  openPM(uid, name) {
    if (!this.pmTabs.has(uid)) { this.pmTabs.set(uid, { name, msgs:[], unread:0 }); this.renderPMTabs(); }
    this.switchTab(uid);
  }

  switchTab(uid) {
    this.activePM = uid;
    if (uid !== null && this.pmTabs.has(uid)) this.pmTabs.get(uid).unread = 0;
    this.renderPMTabs();
    this.els.messages.innerHTML = '';
    if (uid === null) {
      this.mainMsgs.slice(-100).forEach(m => this.appendMessage(m));
    } else {
      const tab = this.pmTabs.get(uid);
      if (tab) tab.msgs.forEach(m => this.appendMessage(m));
    }
  }

  renderPMTabs() {
    this.els.pmtabs.innerHTML = `
      <button class="pmtab${this.activePM===null?' active':''}" data-uid="null">
        <svg viewBox="0 0 16 16"><path d="M14 2H2a1 1 0 00-1 1v9a1 1 0 001 1h2v2.5l3-2.5H14a1 1 0 001-1V3a1 1 0 00-1-1z"/></svg>
        ${esc(this.cfg.roomName)}
      </button>
      ${[...this.pmTabs.entries()].map(([uid,tab]) => `
        <button class="pmtab pm-tab${this.activePM===uid?' active':''}" data-uid="${uid}">
          <svg viewBox="0 0 16 16"><path d="M8 1a7 7 0 100 14A7 7 0 008 1zm0 3a2 2 0 110 4 2 2 0 010-4zm0 9a5 5 0 01-4-2c0-1.33 2.67-2 4-2s4 .67 4 2a5 5 0 01-4 2z"/></svg>
          ${esc(tab.name)}
          ${tab.unread?`<span class="pm-unread">${tab.unread}</span>`:''}
          <span class="pm-close" data-close="${uid}">×</span>
        </button>
      `).join('')}`;

    this.els.pmtabs.querySelectorAll('.pmtab').forEach(btn => {
      btn.addEventListener('click', e => {
        if (e.target.dataset.close) {
          const u = parseInt(e.target.dataset.close);
          this.pmTabs.delete(u);
          if (this.activePM === u) this.switchTab(null);
          else this.renderPMTabs();
          return;
        }
        const u = btn.dataset.uid === 'null' ? null : parseInt(btn.dataset.uid);
        this.switchTab(u);
      });
    });
  }

  // ── Announce ───────────────────────────────────────────────────────────────
  showAnnounce(text) {
    if (!text) return;
    this.els.announce.innerHTML = `<span>${esc(text)}</span><button class="ann-close">×</button>`;
    this.els.announce.classList.add('visible');
    this.els.announce.querySelector('.ann-close')?.addEventListener('click', () => {
      this.els.announce.classList.remove('visible');
    });
  }

  // ── Connection overlay ─────────────────────────────────────────────────────
  setConnStatus(msg, sub='', isError=false) {
    this.els.conn.classList.remove('hidden');
    this.els.connMsg.textContent = msg;
    this.els.connSub.textContent = sub;
    const spin = this.els.conn.querySelector('.cs-spin');
    if (spin) spin.style.display = isError ? 'none' : 'block';
  }
  hideConnStatus() { this.els.conn.classList.add('hidden'); }

  // ── Toast notifications ────────────────────────────────────────────────────
  toast(msg, type='info') {
    const t = document.createElement('div');
    t.className = `toast toast-${type}`;
    t.textContent = msg;
    this.els.toastArea.appendChild(t);
    setTimeout(() => t.classList.add('show'), 10);
    setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 300); }, 3500);
  }

  // ── Smiley picker ──────────────────────────────────────────────────────────
  loadSmileys() {
    const base = ['smile','biggrin','wink','tongue','cool','confused','eek',
      'mad','frown','crying','redface','rolleyes','vampire','kiss','sleepy','star'];
    const animGifs = new Set(['wink']);
    const smUrl = c => `/assets/img/sm/${c}.${animGifs.has(c) ? 'gif' : 'png'}`;
    // shortcut text → smiley name (from  sa string)
    this.shortcuts = {
      ':)':'smile',':-}':'smile','=)':'smile',
      ':d':'biggrin',':-d':'biggrin',
      ';)':'wink',';-)':'wink',
      ':o':'eek',':-o':'eek',
      ':p':'tongue',':-p':'tongue',
      '(cool)':'cool','8-)':'cool','8)':'cool',
      ':@':'mad',
      ':s':'confused',':-s':'confused',
      ':$':'redface',':-$':'redface',
      ':\'(':'crying',
      '|-)':'sleepy',
      ':|':'rolleyes',':-|':'rolleyes',
      '(*)':'star',
      ':-*':'kiss',
      ':[':'vampire',':-[':'vampire',
      ':-(':'frown',':(':'frown',
      ':-}':'smile',
    };
    const fallback = () => {
      this.smileys = {};
      for (const c of base) this.smileys[c] = { url:smUrl(c), power:'base' };
      this.smileyRx = new RegExp(`\\((${base.join('|')})\\)`, 'gi');
    };

    // Frame counts for animated strips (smiley sprite frame counts)
    fetch('/data/smiley-index.json')
      .then(r => r.json())
      .then(ix => { this.smIndex = ix; })
      .catch(() => { this.smIndex = {}; });

    fetch(this.cfg.powersUrl || '/data/powers.json')
      .then(r => r.json())
      .then(data => {
        const map = {}, cats = { Base: base };
        this.powersById = {};
        for (const c of base) map[c] = { url:smUrl(c), power:'base' };
        if (data.powers) {
          for (const p of data.powers) {
            this.powersById[p.id] = p;
            if (!p.smileyCodes?.length) continue;
            const cat = p.isGame?'Games':p.isGroup?'Group':p.isEpic?'Epic':'Smileys';
            if (!cats[cat]) cats[cat] = [];
            for (const code of p.smileyCodes) {
              const key = code.toLowerCase();
              map[key] = { url:`/assets/sm2/${p.name}/${code}.png`, power:p.name };
              cats[cat].push(key);
            }
          }
        }
        this.smileys = map;
        const codes = Object.keys(map).map(c => c.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'));
        if (codes.length) this.smileyRx = new RegExp(`\\((${codes.join('|')})\\)`, 'gi');
        this.buildSmPicker(map, cats);
      })
      .catch(() => { fallback(); this.buildSmPicker(this.smileys, { Base: base }); });
  }

  loadPowerCatalog() {
    fetch('/api/powers/catalog')
      .then(r => r.json())
      .then(list => {
        for (const p of list) {
          if (p.power_num > 0) this.powerNumMap[p.name] = p.power_num;
        }
        // Apply seeded own powers now that we have the num map
        if (this._seedOwnPowers?.length && this.cfg.uid) {
          this.fetchUserPowers(this.cfg.uid);
        }
      })
      .catch(() => {});
  }

  // Build d-array from owned power names/nums and merge into user object
  applyOwnedPowers(uid, powerNums) {
    if (!window.PhazePowers || !powerNums?.length) return;
    const d = PhazePowers.buildDArray(powerNums);
    this.powerCache.set(uid, d);
    const user = this.users.get(uid);
    if (user) {
      user.d = d;
      this.users.set(uid, user);
    }
  }

  // Fetch a user's powers from the API (non-blocking, cached)
  fetchUserPowers(uid) {
    if (!window.PhazePowers) return;
    if (this.powerCache.has(uid)) return; // already fetched
    this.powerCache.set(uid, null); // mark in-flight
    fetch(`/api/profile/${uid}/powers`)
      .then(r => r.json())
      .then(powers => {
        const nums = powers.map(p => p.power_num).filter(n => n > 0);
        this.applyOwnedPowers(uid, nums);
        // Re-render user list so effects show immediately
        this.renderUserList();
      })
      .catch(() => {});
  }

  buildSmPicker(map, cats) {
    const tabNames = Object.keys(cats).filter(c => cats[c]?.length > 0);
    this.els.smTabs.innerHTML = tabNames.map((t,i) =>
      `<button class="sm-tab${i===0?' active':''}" data-cat="${t}">${t}</button>`
    ).join('');

    const showCat = cat => {
      this.els.smTabs.querySelectorAll('.sm-tab').forEach(b => b.classList.toggle('active', b.dataset.cat===cat));
      const codes = cats[cat] || [];
      this.els.smGrid.innerHTML = codes.slice(0,200).map(code => {
        const info = map[code];
        if (!info) return '';
        return `<div class="sm-item" data-code="${code}" title="(${code})">${this.smileyHtml(code, info, code)}</div>`;
      }).join('');
      this.els.smGrid.querySelectorAll('.sm-item').forEach(el =>
        el.addEventListener('click', () => this.insertSmiley(el.dataset.code))
      );
    };

    this.els.smTabs.querySelectorAll('.sm-tab').forEach(btn =>
      btn.addEventListener('click', () => showCat(btn.dataset.cat))
    );
    if (tabNames.length) showCat(tabNames[0]);

    // Build always-visible smiley strip with base smileys
    this.buildSmStrip(map, cats.Base || []);

    this.els.smSearch.addEventListener('input', e => {
      const q = e.target.value.toLowerCase().trim();
      if (!q) { showCat(tabNames[0]); return; }
      const matches = Object.keys(map).filter(c => c.includes(q)).slice(0,80);
      this.els.smGrid.innerHTML = matches.map(code => {
        const info = map[code];
        return `<div class="sm-item" data-code="${code}" title="(${code})">${this.smileyHtml(code, info, code)}</div>`;
      }).join('');
      this.els.smGrid.querySelectorAll('.sm-item').forEach(el =>
        el.addEventListener('click', () => this.insertSmiley(el.dataset.code))
      );
    });
  }

  buildSmStrip(map, baseCodes) {
    if (!this.els.smStrip) return;
    const strip = this.els.smStrip;
    strip.innerHTML = '';
    for (const code of baseCodes.slice(0, 40)) {
      const info = map[code];
      if (!info) continue;
      const el = document.createElement('div');
      el.className = 'smstrip-item';
      el.title = `(${code})`;
      el.innerHTML = `<img src="${info.url}" alt="${code}" loading="lazy" onerror="this.style.display='none'">`;
      el.addEventListener('click', () => this.insertSmiley(code));
      strip.appendChild(el);
    }
    // More button opens picker
    const more = document.createElement('button');
    more.className = 'smstrip-more';
    more.title = 'More smileys';
    more.textContent = '»';
    more.addEventListener('click', e => { e.stopPropagation(); this.toggleSmileyPicker(); });
    strip.appendChild(more);
  }

  insertSmiley(code) {
    const inp = this.els.input;
    const pos = inp.selectionStart;
    const ins = `(${code})`;
    inp.value = inp.value.slice(0, pos) + ins + inp.value.slice(pos);
    inp.selectionStart = inp.selectionEnd = pos + ins.length;
    inp.focus();
    this.closeSmileyPicker();
  }

  toggleSmileyPicker() { this.els.smPicker.classList.toggle('open'); }
  closeSmileyPicker()  { this.els.smPicker.classList.remove('open'); }

  // ── Radio ──────────────────────────────────────────────────────────────────
  startRadio() {
    if (!this.cfg.radioUrl) return;
    if (!this.radioEl) { this.radioEl = document.createElement('audio'); this.radioEl.preload='none'; document.body.appendChild(this.radioEl); }
    this.radioEl.src = this.cfg.radioUrl;
    if (this.els.radioBtn) {
      this.els.radioBtn.onclick = () => {
        if (this.radioEl.paused) { this.radioEl.play(); this.els.radioBtn.classList.add('playing'); }
        else { this.radioEl.pause(); this.els.radioBtn.classList.remove('playing'); }
      };
    }
  }

  // ── Input binding ──────────────────────────────────────────────────────────
  bindInput() {
    const inp = this.els.input;

    inp.addEventListener('input', () => {
      inp.style.height = 'auto';
      inp.style.height = Math.min(inp.scrollHeight, 120) + 'px';
      // Send typing
      clearTimeout(this.typingSendTimer);
      this.sendTyping();
      this.typingSendTimer = setTimeout(() => this.stopTypingSend(), 3000);
    });

    inp.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); this.sendMessage(); }
    });

    this.els.send.addEventListener('click', () => this.sendMessage());

    document.addEventListener('click', e => {
      if (!this.els.smPicker.contains(e.target) && !this.els.smStrip?.contains(e.target)) this.closeSmileyPicker();
      if (!this.els.ctxMenu.contains(e.target)) this.closeCtxMenu();
    });

    inp.addEventListener('focus', () => {
      if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission();
    }, { once: true });
  }

  // ── Notifications ──────────────────────────────────────────────────────────
  notifyPing(isPM=false) {
    if (document.hidden && 'Notification' in window && Notification.permission === 'granted') {
      new Notification(isPM ? 'New private message' : `New message in ${this.cfg.roomName}`, {
        icon: '/assets/img/friday_icon.png',
      });
    }
    try {
      const ctx  = new AudioContext();
      const osc  = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain); gain.connect(ctx.destination);
      osc.frequency.value = isPM ? 880 : 660;
      gain.gain.setValueAtTime(.05, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(.001, ctx.currentTime + .15);
      osc.start(); osc.stop(ctx.currentTime + .15);
    } catch(_) {}
  }

  // ── Rank helpers ───────────────────────────────────────────────────────────
  rankFromProtocol(r) {
    if (r === 1 || r === 4) return 'owner';
    if (r === 2) return 'mod';
    if (r === 3) return 'member';
    return 'guest';
  }
  rankValue(rank) {
    return { admin:4, owner:3, mod:2, member:1, guest:0, bot:99 }[rank] || 0;
  }
}

// ── Utilities ────────────────────────────────────────────────────────────────
function esc(s) {
  return String(s??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}
function xmlEsc(s) {
  return String(s??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&apos;');
}
