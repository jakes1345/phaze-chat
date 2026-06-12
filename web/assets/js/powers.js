/**
 * PHAZE Chat – Power Module System
 * Power module architecture: each power registers itself, then the
 * engine applies effects to name/message/pawn elements based on the user's
 * active powers bitmask (d4..d15 u-attribute fields from the chat protocol).
 *
 * Protocol reference:
 *   n attribute format:  "DisplayName(glow#RRGGBB#RRGGBB)"
 *   s attribute format:  "Status#glowColor#statusColor"
 *   Powers bitmask:      d4..d15 = 12×uint32 fields; power #N → bit (N%32) of field d(4+N/32)
 *
 * Powers implemented here (CSS/canvas – no external assets needed):
 *   #21  namecolor  – gradient username colors from (glow#c1#c2) in n attr
 *   #26  nameglow   – glow filter on username (color from pglow# in n attr)
 *   #48  rainbow    – animated rainbow username
 *   #49  cycle      – pawn effect: cycling rainbow border
 *   #50  fade       – pawn effect: pulsing opacity
 *   #51  invert     – message text: CSS invert filter
 *   #52  mirror     – message text: scaleX(-1) flip
 *   #64  animate    – pawn border: animated glow pulse
 *   #72  nameglow   – glow on chat messages matching user color
 *   #289 status     – colored status line under pawn
 *   #303 pglow      – pawn glow (separate from name glow)
 */

'use strict';

window.PhazePowers = (() => {

  // ── Registry ──────────────────────────────────────────────────────────────
  const _registry = {};

  function register(id, power) {
    _registry[id] = power;
  }

  // ── Power bitmask helpers  ───────────────────────
  // d4..d15 are the 12 uint32 fields on the <u> packet
  // power number N → field index = Math.floor(N/32), bit = N%32
  function hasPower(user, num) {
    if (!user || !user.d) return false;
    const fieldIdx = Math.floor(num / 32);
    const bit = num % 32;
    const val = user.d[fieldIdx] | 0;
    return !!(val & (1 << bit));
  }

  // ── Color helpers ─────────────────────────────────────────────────────────
  // DecodeColor: hex string like "FF0000" or decimal integer string
  function decodeColor(raw) {
    if (!raw) return null;
    raw = raw.trim();
    if (/^[0-9a-fA-F]{3,6}$/.test(raw)) return '#' + raw.padStart(6, '0');
    const n = parseInt(raw, 10);
    if (!isNaN(n)) return '#' + (n & 0xFFFFFF).toString(16).padStart(6, '0');
    return raw;
  }

  // Parse (glow#c1#c2) suffix from n attribute
  function parseGlow(n) {
    if (!n) return null;
    const m = n.match(/\(glow#([^)#]*)(?:#([^)]*))?\)/);
    if (!m) return null;
    return { c1: decodeColor(m[1]), c2: decodeColor(m[2]) || null };
  }

  // Parse (pglow#color) from n attribute (power #303)
  function parsePGlow(n) {
    if (!n) return null;
    const m = n.match(/\(pglow#([^)]*)\)/);
    if (!m) return null;
    return decodeColor(m[1]);
  }

  // Strip power suffixes to get the display name
  function cleanName(n) {
    if (!n) return '';
    return n.replace(/\([^)]*\)/g, '').trim();
  }

  // ── Gradient text helper ──────────────────────────────────────────────────
  function applyGradient(el, c1, c2) {
    if (!c2) {
      el.style.color = c1;
      el.style.backgroundImage = '';
      el.style.webkitBackgroundClip = '';
      el.style.backgroundClip = '';
      el.style.webkitTextFillColor = '';
      return;
    }
    el.style.backgroundImage = `linear-gradient(90deg, ${c1}, ${c2})`;
    el.style.webkitBackgroundClip = 'text';
    el.style.backgroundClip = 'text';
    el.style.webkitTextFillColor = 'transparent';
    el.style.color = 'transparent';
  }

  // ── CSS animation injection ───────────────────────────────────────────────
  const _injectedAnims = new Set();
  function injectAnim(name, keyframes) {
    if (_injectedAnims.has(name)) return;
    _injectedAnims.add(name);
    const style = document.createElement('style');
    style.textContent = `@keyframes ${name} { ${keyframes} }`;
    document.head.appendChild(style);
  }

  // Inject animations we'll need
  function ensureAnims() {
    injectAnim('phaze-rainbow', `
      0%   { filter: hue-rotate(0deg);   }
      100% { filter: hue-rotate(360deg); }
    `);
    injectAnim('phaze-pulse-opacity', `
      0%, 100% { opacity: 1;   }
      50%       { opacity: 0.4; }
    `);
    injectAnim('phaze-pulse-glow', `
      0%, 100% { text-shadow: 0 0 4px currentColor; }
      50%       { text-shadow: 0 0 12px currentColor, 0 0 20px currentColor; }
    `);
    injectAnim('phaze-cycle-border', `
      0%   { border-color: hsl(0,100%,60%);   }
      16%  { border-color: hsl(60,100%,60%);  }
      33%  { border-color: hsl(120,100%,60%); }
      50%  { border-color: hsl(180,100%,60%); }
      66%  { border-color: hsl(240,100%,60%); }
      83%  { border-color: hsl(300,100%,60%); }
      100% { border-color: hsl(360,100%,60%); }
    `);
  }

  // ── Power definitions ─────────────────────────────────────────────────────

  // #21 namecolor – gradient username
  register(21, {
    name: 'namecolor',
    applyName(el, user) {
      const glow = parseGlow(user.n);
      if (!glow || !glow.c1) return;
      applyGradient(el, glow.c1, glow.c2);
    },
  });

  // #26 nameglow / #72 – glow on name element
  register(26, {
    name: 'nameglow',
    applyName(el, user) {
      const glow = parseGlow(user.n);
      const color = glow?.c1 || '#00ff00';
      el.style.textShadow = `0 0 6px ${color}, 0 0 12px ${color}`;
    },
  });
  register(72, _registry[26]); // same effect, different power slot

  // #48 rainbow – animated hue-rotate on name
  register(48, {
    name: 'rainbow',
    applyName(el) {
      ensureAnims();
      el.style.backgroundImage = 'linear-gradient(90deg, red, orange, yellow, green, cyan, blue, violet)';
      el.style.webkitBackgroundClip = 'text';
      el.style.backgroundClip = 'text';
      el.style.webkitTextFillColor = 'transparent';
      el.style.color = 'transparent';
      el.style.animation = 'phaze-rainbow 3s linear infinite';
    },
  });

  // #49 cycle – cycling rainbow avatar border
  register(49, {
    name: 'cycle',
    applyAvatar(el) {
      ensureAnims();
      el.style.border = '2px solid red';
      el.style.borderRadius = '3px';
      el.style.animation = 'phaze-cycle-border 2s linear infinite';
    },
  });

  // #50 fade – pulsing opacity on avatar
  register(50, {
    name: 'fade',
    applyAvatar(el) {
      ensureAnims();
      el.style.animation = 'phaze-pulse-opacity 2s ease-in-out infinite';
    },
  });

  // #51 invert – CSS invert on message
  register(51, {
    name: 'invert',
    applyMessage(el) {
      el.style.filter = 'invert(1)';
    },
  });

  // #52 mirror – flip message text horizontally
  register(52, {
    name: 'mirror',
    applyMessage(el) {
      el.style.transform = 'scaleX(-1)';
      el.style.display = 'inline-block';
    },
  });

  // #64 animate – pulsing glow on name
  register(64, {
    name: 'animate',
    applyName(el) {
      ensureAnims();
      el.style.animation = 'phaze-pulse-glow 2s ease-in-out infinite';
    },
  });

  // #289 status glow – glow on status text
  register(289, {
    name: 'statusglow',
    applyStatus(el, user) {
      const parts = (user.s || '').split('#');
      if (parts.length >= 2) {
        const color = decodeColor(parts[1]) || '#ffffff';
        el.style.textShadow = `0 0 5px ${color}`;
      }
    },
  });

  // #303 pglow – glow ring around avatar
  register(303, {
    name: 'pglow',
    applyAvatar(el, user) {
      const color = parsePGlow(user.n) || '#00ff00';
      el.style.boxShadow = `0 0 6px 3px ${color}`;
      el.style.borderRadius = '3px';
    },
  });

  // ── Badge powers ─────────────────────────────────────────────────────────

  // #500 verified – gold checkmark badge
  register(500, {
    name: 'verified',
    applyName(el) {
      if (el.querySelector('.phaze-badge-verified')) return;
      const b = document.createElement('span');
      b.className = 'phaze-badge phaze-badge-verified';
      b.title = 'Verified';
      b.textContent = '✓';
      el.appendChild(b);
    },
  });

  // #501 og – purple OG badge
  register(501, {
    name: 'og',
    applyName(el) {
      if (el.querySelector('.phaze-badge-og')) return;
      const b = document.createElement('span');
      b.className = 'phaze-badge phaze-badge-og';
      b.title = 'OG Member';
      b.textContent = 'OG';
      el.appendChild(b);
    },
  });

  // #502 dev – green DEV badge
  register(502, {
    name: 'dev',
    applyName(el) {
      if (el.querySelector('.phaze-badge-dev')) return;
      const b = document.createElement('span');
      b.className = 'phaze-badge phaze-badge-dev';
      b.title = 'Developer';
      b.textContent = 'DEV';
      el.appendChild(b);
    },
  });

  // ── Engine – apply powers to DOM elements ─────────────────────────────────
  /**
   * Apply all active powers for a user to their rendered DOM elements.
   *
   * @param {object} user  – user object with .d (power array), .n, .s attrs
   * @param {object} els   – { name?, avatar?, message?, status? } – DOM elements
   */
  function apply(user, els) {
    if (!user) return;
    for (const [id, power] of Object.entries(_registry)) {
      if (!hasPower(user, parseInt(id))) continue;
      if (els.name    && power.applyName)    power.applyName(els.name, user);
      if (els.avatar  && power.applyAvatar)  power.applyAvatar(els.avatar, user);
      if (els.message && power.applyMessage) power.applyMessage(els.message, user);
      if (els.status  && power.applyStatus)  power.applyStatus(els.status, user);
    }
  }

  /**
   * Parse d4..d15 fields from a <u> or <j2> packet attribute object into
   * a flat 12-element uint32 array for hasPower() checks.
   *
   * @param {object} attrs  – packet attribute object (d4, d5, ... d15 present)
   * @returns {number[]}    – 12-element array [d4value, d5value, ...]
   */
  function parsePowerFields(attrs) {
    const d = [];
    for (let i = 4; i <= 15; i++) {
      d.push((parseInt(attrs['d' + i] || '0', 10)) >>> 0);
    }
    return d;
  }

  /**
   * Build a 12-element d-array from a list of power_num values.
   * Used to synthesize the bitmask from API-returned owned powers.
   */
  function buildDArray(powerNums) {
    const d = new Array(12).fill(0);
    for (const num of powerNums) {
      if (num <= 0) continue;
      const fi = Math.floor(num / 32);
      if (fi >= 12) continue;
      d[fi] = (d[fi] | (1 << (num % 32))) >>> 0;
    }
    return d;
  }

  return {
    register,
    hasPower,
    apply,
    parsePowerFields,
    buildDArray,
    decodeColor,
    parseGlow,
    cleanName,
  };

})();
