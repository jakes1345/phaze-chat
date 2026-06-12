// Central chat state store

const PhazeState = {
  // Current user (logged in)
  w_userno:    0,
  w_name:      '',
  w_avatar:    '',
  w_k1:        0,
  w_k2:        0,
  w_member:    false,
  w_moderator: false,
  w_owner:     false,
  w_mainowner: false,
  w_xats:      0,
  w_days:      0,

  // Room info
  roomId:      0,
  roomName:    '',
  roomDesc:    '',
  roomBg:      '',

  // All users in room keyed by user ID
  Users: {},

  // Messages array
  Messages: [],

  // UI state
  DoBuildUserList:       false,
  DoBuildUserListScrollUp: false,
  ScrollDown:            true,
  sound:                 true,

  // Config from server
  config: {},

  // Reset for room change
  reset() {
    this.Users = {};
    this.Messages = [];
    this.DoBuildUserList = false;
    this.ScrollDown = true;
  },

  addUser(user) {
    this.Users[user.u] = user;
    this.DoBuildUserList = true;
  },

  removeUser(userId) {
    delete this.Users[userId];
    this.DoBuildUserList = true;
  },

  getUser(userId) {
    return this.Users[userId] || null;
  },

  addMessage(msg) {
    this.Messages.push(msg);
    if (this.Messages.length > 200) this.Messages.shift();
    this.ScrollDown = true;
  },

  getUserList() {
    return Object.values(this.Users).sort((a, b) => {
      // Sort: mainowner > owner > moderator > member > guest
      const rank = u => u.mainowner ? 0 : u.owner ? 1 : u.moderator ? 2 : u.member ? 3 : 4;
      return rank(a) - rank(b);
    });
  },
};

if (typeof module !== 'undefined') module.exports = PhazeState;
