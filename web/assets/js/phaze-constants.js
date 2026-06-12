// Generated from  +  + 
const PhazeConst = {

  // Rank bits (from  rank & 7)
  RANK: {
    MAINOWNER: 1,
    MODERATOR: 2,
    MEMBER:    3,
    OWNER:     4,
  },

  // Pawn colors (from  ColP1 assignments)
  PAWN_COLOR: {
    guest:     '#999999',
    member:    '#656BFF',
    moderator: '#FFFFFF',
    owner:     '#FF8800',
    mainowner: '#FFD700',
    banned:    '#FF2222',
  },

  PAWN_IMG: {
    guest:     '/assets/img/pawns/pawn_guest.png',
    member:    '/assets/img/pawns/pawn_member.png',
    moderator: '/assets/img/pawns/pawn_moderator.png',
    owner:     '/assets/img/pawns/pawn_owner.png',
    mainowner: '/assets/img/pawns/pawn_mainowner.png',
    banned:    '/assets/img/pawns/pawn_banned.png',
  },

  // Smiley codes (from  sa string)
  SMILEYS: [
    { code: ':)',   alt: [':-)', 'smile'],   name: 'smile' },
    { code: ':D',   alt: ['biggrin'],        name: 'biggrin' },
    { code: ';)',   alt: [';-)'],            name: 'wink' },
    { code: ':o',   alt: [':-o', 'eek'],    name: 'eek' },
    { code: ':p',   alt: ['tongue'],        name: 'tongue' },
    { code: ':@',   alt: ['mad'],           name: 'mad' },
    { code: ':s',   alt: ['confused'],      name: 'confused' },
    { code: ':$',   alt: ['redface'],       name: 'redface' },
    { code: ':(',   alt: [':-(', 'frown'],  name: 'frown' },
    { code: ":\'(", alt: ['crying'],        name: 'crying' },
    { code: '|-)',  alt: ['sleepy'],        name: 'sleepy' },
    { code: '8-)',  alt: ['cool'],          name: 'cool' },
    { code: '(*)',  alt: ['star'],          name: 'star' },
    { code: ':-*',  alt: ['kiss'],          name: 'kiss' },
    { code: ':[',   alt: [':-[', 'vampire'],name: 'vampire' },
  ],

  // Flag bits (from )
  FLAGS: {
    f_Deleted:  33554432,
    f_Live:     1,
    f_Locked:   2,
  },

  // Rank label strings (from  stab)
  RANK_LABEL: {
    guest:     'Guest',
    member:    'Member',
    moderator: 'Moderator',
    owner:     'Owner',
    mainowner: 'Main Owner',
    banned:    'Banned',
  },

  // Powers list (first 64 from  pss)
  POWERS: [
    'allpowers','topman','subhide','mod8','zoom','nofollow','invert','mirror',
    'noaudies','reghide','nopc','tempmod','hat','red','green','blue','light',
    'heart','shuffle','animate','square','nameglow','cycle','hexagon','clear',
    'boot','octogram','show','superkick','invisible','pink',
    'guestself','sinbin','diamond','purple','ttth','hands','hairm','hairf',
    'fade','gag','costumes','six','dood','angel','mute','radio','fruit',
    'sport','num','hush','halloween','anime','status','thanksgiving','snowy',
    'christmas','count','stick','dx','tempmem','valentine',
  ],

};

// Determine rank from user flags
PhazeConst.getRank = function(user) {
  if (user.mainowner) return 'mainowner';
  if (user.owner)     return 'owner';
  if (user.moderator) return 'moderator';
  if (user.member)    return 'member';
  if (user.banned)    return 'banned';
  return 'guest';
};

PhazeConst.getPawnImg = function(user) {
  return PhazeConst.PAWN_IMG[PhazeConst.getRank(user)];
};

// Parse rank bits from XML attribute (from )
PhazeConst.parseRankBits = function(rankAttr) {
  const r = parseInt(rankAttr) || 0;
  return {
    mainowner: (r & 7) === 1,
    moderator: (r & 7) === 2,
    member:    (r & 7) === 3,
    owner:     (r & 7) === 4,
    banned:    !!(r & 0x10),
    forever:   !!(r & 0x40),
    gagged:    false,
  };
};

// Replace smiley codes in message text with <img> tags
PhazeConst.parseSmileyText = function(text) {
  let out = text.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  for (const s of PhazeConst.SMILEYS) {
    const codes = [s.code, ...s.alt];
    for (const c of codes) {
      const escaped = c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      out = out.replace(new RegExp(escaped, 'gi'),
        `<img src="/assets/img/sprites/${s.name}.png" class="smiley" title="${s.code}" alt="${s.code}">`);
    }
  }
  return out;
};

if (typeof module !== 'undefined') module.exports = PhazeConst;
