// PHAZE avatar + pawn DOM renderer
// DOM-based avatar + pawn rendering

const PhazeAvatar = {

  // ── pawn config (see phaze-constants.js) ────

  PAWN_BASE: '/assets/img/pawns/',

  rankToPawn(rankBits) {
    if (rankBits.banned)      return 'pawn_banned.png';
    if (rankBits.mainowner)   return 'pawn_mainowner.png';
    if (rankBits.owner)       return 'pawn_owner.png';
    if (rankBits.moderator)   return 'pawn_moderator.png';
    if (rankBits.member)      return 'pawn_member.png';
    return 'pawn_guest.png';
  },

  rankToColor(rankBits) {
    if (rankBits.banned)      return '#ef4444';
    if (rankBits.mainowner)   return '#f59e0b';
    if (rankBits.owner)       return '#f97316';
    if (rankBits.moderator)   return '#ffffff';
    if (rankBits.member)      return '#60a5fa';
    return '#9ca3af';
  },

  rankLabel(rankBits) {
    if (rankBits.banned)      return 'Banned';
    if (rankBits.mainowner)   return 'Main Owner';
    if (rankBits.owner)       return 'Owner';
    if (rankBits.moderator)   return 'Moderator';
    if (rankBits.member)      return 'Member';
    return 'Guest';
  },

  // ── avatar URL resolution (avatar URL resolution) ───────────

  avatarUrl(av) {
    if (!av) return this.defaultAvatar();
    const s = String(av);
    if (s.startsWith('http')) return s;
    const n = parseInt(s);
    if (n > 0 && n <= 1758) {
      return `/web_gear/av/${n}.png`;
    }
    return this.defaultAvatar();
  },

  defaultAvatar() {
    return '/assets/img/avatars/default.png';
  },

  // ── DOM builders ─────────────────────────────────────────────────────────

  // Returns a .msg-av-wrap div with avatar img + pawn overlay
  // Used in message rows
  buildMsgAvatar(user) {
    const wrap = document.createElement('div');
    wrap.className = 'msg-av-wrap';
    wrap.title = this.rankLabel(user) + (user.n ? ' · ' + user.n : '');

    const img = document.createElement('img');
    img.className = 'msg-av';
    img.src = this.avatarUrl(user.a);
    img.alt = user.n || 'avatar';
    img.onerror = () => { img.src = this.defaultAvatar(); };
    wrap.appendChild(img);

    const pawn = document.createElement('img');
    pawn.className = 'msg-pawn';
    pawn.src = this.PAWN_BASE + this.rankToPawn(user);
    pawn.alt = '';
    wrap.appendChild(pawn);

    return wrap;
  },

  // Returns avatar + pawn for the user list sidebar entry
  buildListAvatar(user) {
    const frag = document.createDocumentFragment();

    const img = document.createElement('img');
    img.className = 'uentry-av';
    img.src = this.avatarUrl(user.a);
    img.alt = '';
    img.onerror = () => { img.src = this.defaultAvatar(); };
    frag.appendChild(img);

    const pawn = document.createElement('img');
    pawn.className = 'uentry-pawn';
    pawn.src = this.PAWN_BASE + this.rankToPawn(user);
    pawn.alt = this.rankLabel(user);
    frag.appendChild(pawn);

    return frag;
  },

  // Lazy-load an avatar image, with fallback + retry once
  loadAvatar(imgEl, av, retried = false) {
    const url = this.avatarUrl(av);
    imgEl.src = url;
    imgEl.onerror = () => {
      if (!retried) {
        setTimeout(() => this.loadAvatar(imgEl, av, true), 1500);
      } else {
        imgEl.src = this.defaultAvatar();
      }
    };
  },

  // Update an existing .msg-av-wrap in-place when user rank/avatar changes
  updateMsgAvatar(wrapEl, user) {
    const img  = wrapEl.querySelector('.msg-av');
    const pawn = wrapEl.querySelector('.msg-pawn');
    if (img)  this.loadAvatar(img, user.a);
    if (pawn) pawn.src = this.PAWN_BASE + this.rankToPawn(user);
    wrapEl.title = this.rankLabel(user) + (user.n ? ' · ' + user.n : '');
  },
};

if (typeof window !== 'undefined') window.PhazeAvatar = PhazeAvatar;
if (typeof module !== 'undefined') module.exports = PhazeAvatar;
