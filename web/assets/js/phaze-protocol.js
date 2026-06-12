// WebSocket XML protocol parser
// Handles incoming <u>, <m>, <i>, <gp>, <l> packets

const PhazeProtocol = {

  // Parse XML string into a simple object (lightweight, no full DOM parser needed)
  parseXML(str) {
    try {
      return new DOMParser().parseFromString(str, 'text/xml');
    } catch(e) { return null; }
  },

  // Parse a <u> user packet into a user object
  parseUser(el) {
    const a = el.attributes;
    const get = (k) => a[k] ? a[k].value : undefined;

    const rankBits = PhazeConst.parseRankBits(get('rank'));
    return {
      u:          parseInt(get('u')) || 0,      // user ID
      n:          get('n') || 'Guest',           // display name
      a:          get('a') || '',                // avatar URL
      h:          get('h') || '',                // homepage
      d2:         parseInt(get('d2')) || 0,      // days
      f:          parseInt(get('f')) || 0,       // flags
      s:          parseInt(get('s')) || 0,       // status
      custom_pawn: get('pawn'),
      ...rankBits,
    };
  },

  // Parse a <m> message packet
  parseMessage(el) {
    const a = el.attributes;
    const get = (k) => a[k] ? a[k].value : undefined;
    return {
      u:    parseInt(get('u')) || 0,   // sender user ID
      t:    get('t') || '',            // text
      s:    parseInt(get('s')) || 0,   // timestamp
      i:    parseInt(get('i')) || 0,   // message ID
      d:    parseInt(get('d')) || 0,   // destination (0=room, >0=PM user)
    };
  },

  // Parse <gp> room info packet
  parseRoomInfo(el) {
    const a = el.attributes;
    const get = (k) => a[k] ? a[k].value : undefined;
    return {
      r:    get('r') || '',        // room name
      bg:   get('bg') || '',       // background
      fc:   get('fc') || '',       // font color
      bc:   get('bc') || '',       // button color
      lang: get('lang') || 'en',
      desc: get('desc') || '',
    };
  },

  // Build a send-message XML string
  buildMessage(text, roomId, userId, toUserId = 0) {
    const d = toUserId || 0;
    return `<m t="${this.escapeXml(text)}" d="${d}"/>`;
  },

  // Build join packet
  buildJoin(roomId, userId, k1, k2, name, avatar) {
    return `<y r="${roomId}" u="${userId}" n="${this.escapeXml(name)}" a="${this.escapeXml(avatar)}" k="${k1}" k2="${k2}"/>`;
  },

  escapeXml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  },

  // Dispatch incoming XML packet to the right handler
  dispatch(xmlStr, handlers) {
    const doc = this.parseXML(xmlStr);
    if (!doc || !doc.documentElement) return;

    const root = doc.documentElement;
    const tag = root.nodeName;

    const h = handlers[tag];
    if (h) h(root);

    // also walk children for multi-packet responses
    for (const child of root.children || []) {
      const ch = handlers[child.nodeName];
      if (ch) ch(child);
    }
  },

};

if (typeof module !== 'undefined') module.exports = PhazeProtocol;
