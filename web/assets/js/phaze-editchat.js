// PHAZE editchat — room settings UI
// Room-settings editor. Mount with PhazeEditChat.mount(containerEl, roomId)
// Integrates Pickr (color picker) when window.Pickr is available

const PhazeEditChat = {

  _tabs: ['appearance', 'settings', 'powers', 'members'],
  _activeTab: 'appearance',
  _data: {},
  _container: null,
  _roomId: null,
  _pickrs: [],  // active Pickr instances; destroyed on tab switch

  // ── public API ────────────────────────────────────────────────────────────

  async mount(container, roomId) {
    this._container = container;
    this._roomId = roomId;
    container.innerHTML = '';
    container.className = 'pec-root';

    try {
      this._data = await this._fetchRoomConfig(roomId);
    } catch(_) {
      this._data = {};
    }

    container.appendChild(this._buildNav());
    this._panel = document.createElement('div');
    this._panel.className = 'pec-panel';
    container.appendChild(this._panel);

    this._showTab(this._activeTab);
  },

  // ── data layer ────────────────────────────────────────────────────────────

  async _fetchRoomConfig(roomId) {
    const res = await fetch(`/api/room/${roomId}/config`);
    if (!res.ok) return {};
    return res.json();
  },

  async _saveRoomConfig(patch) {
    const res = await fetch(`/api/room/${this._roomId}/config`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    if (!res.ok) throw new Error(await res.text());
    return res.json();
  },

  // ── navigation ────────────────────────────────────────────────────────────

  _buildNav() {
    const nav = document.createElement('nav');
    nav.className = 'pec-nav';

    const tabDefs = [
      { id: 'appearance', icon: '🎨', label: 'Appearance' },
      { id: 'settings',   icon: '⚙️',  label: 'Settings'   },
      { id: 'powers',     icon: '⚡',  label: 'Powers'     },
      { id: 'members',    icon: '👥',  label: 'Members'    },
    ];

    for (const t of tabDefs) {
      const btn = document.createElement('button');
      btn.className = 'pec-tab' + (t.id === this._activeTab ? ' pec-tab--active' : '');
      btn.dataset.tab = t.id;
      btn.innerHTML = `<span class="pec-tab-icon">${t.icon}</span><span class="pec-tab-label">${t.label}</span>`;
      btn.addEventListener('click', () => {
        nav.querySelectorAll('.pec-tab').forEach(b => b.classList.remove('pec-tab--active'));
        btn.classList.add('pec-tab--active');
        this._showTab(t.id);
      });
      nav.appendChild(btn);
    }
    return nav;
  },

  _showTab(id) {
    this._activeTab = id;
    // destroy any open Pickr instances before wiping DOM
    for (const p of this._pickrs) { try { p.destroyAndRemove(); } catch(_) {} }
    this._pickrs = [];
    this._panel.innerHTML = '';
    const builders = {
      appearance: () => this._buildAppearance(),
      settings:   () => this._buildSettings(),
      powers:     () => this._buildPowers(),
      members:    () => this._buildMembers(),
    };
    const el = builders[id]?.();
    if (el) this._panel.appendChild(el);
  },

  // ── appearance tab ────────────────────────────────────────────────────────

  _buildAppearance() {
    const form = document.createElement('form');
    form.className = 'pec-form';

    const d = this._data;

    this._section(form, 'Chat Box', [
      this._field('Background', 'bg',         d.bg         || '', 'Image URL or hex color'),
      this._field('Button Color', 'btn_color', d.btn_color  || '', '#rrggbb', 'color'),
      this._field('Frame URL',    'iframe',     d.iframe     || '', 'https://... HTML frame URL'),
    ]);

    this._section(form, 'Outer Page', [
      this._field('Page Background', 'page_bg', d.page_bg   || '', 'Image URL or hex color', 'color'),
    ]);

    this._section(form, 'Mobile', [
      this._field('Portrait Background',  'bg_portrait',  d.bg_portrait  || '', 'Image URL'),
      this._field('Landscape Background', 'bg_landscape', d.bg_landscape || '', 'Image URL'),
    ]);

    const save = this._saveBtn();
    save.addEventListener('click', async (e) => {
      e.preventDefault();
      const patch = {};
      // collect plain text/URL inputs
      form.querySelectorAll('[data-key]').forEach(el => { patch[el.dataset.key] = el.value; });
      // override with Pickr color values
      for (const p of this._pickrs) {
        const key = p._el.dataset.colorKey;
        const c = p.getColor();
        if (c) patch[key] = c.toHEXA().toString();
      }
      await this._trySave(patch, save);
    });
    form.appendChild(save);

    return form;
  },

  // ── settings tab ──────────────────────────────────────────────────────────

  _buildSettings() {
    const form = document.createElement('form');
    form.className = 'pec-form';

    const d = this._data;

    this._section(form, 'Room Info', [
      this._field('Room Name',    'name',        d.name        || '', 'A–Z, a–z, 0–9'),
      this._field('Description',  'description', d.description || '', '20–100 characters'),
      this._field('Tags',         'tags',        d.tags        || '', 'Comma-separated keywords'),
    ]);

    this._section(form, 'Access', [
      this._toggle('Member Only',          'member_only',   d.member_only),
      this._toggle('Registered + Member',  'reg_only',      d.reg_only),
      this._toggle('Incognito (off lists)', 'incognito',    d.incognito),
      this._toggle('No Storing',           'no_store',      d.no_store),
      this._toggle('Stricter Banning',     'strict_ban',    d.strict_ban),
      this._toggle('Disable Sounds',       'no_sound',      d.no_sound),
    ]);

    this._section(form, 'Misc', [
      this._field('Radio Station URL', 'radio',       d.radio       || '', 'https://stream-url'),
      this._field('Welcome Message',   'welcome_msg', d.welcome_msg || '', 'Shown on join'),
      this._field('Max Users',         'max_users',   d.max_users   || '', 'Leave blank for default'),
    ]);

    const save = this._saveBtn();
    save.addEventListener('click', async (e) => {
      e.preventDefault();
      const patch = {};
      form.querySelectorAll('[data-key]').forEach(el => {
        patch[el.dataset.key] = el.type === 'checkbox' ? el.checked : el.value;
      });
      await this._trySave(patch, save);
    });
    form.appendChild(save);

    return form;
  },

  // ── powers tab ────────────────────────────────────────────────────────────

  _buildPowers() {
    const wrap = document.createElement('div');
    wrap.className = 'pec-powers';

    const powers = this._data.powers || {};
    const defs = [
      { id: 'gag',        label: 'Gag',         desc: 'Silence users' },
      { id: 'kick',       label: 'Kick',         desc: 'Remove users from room' },
      { id: 'ban',        label: 'Ban',          desc: 'Ban users' },
      { id: 'ranklock',   label: 'Rank Lock',    desc: 'Lock minimum rank to enter' },
      { id: 'noguest',    label: 'No Guests',    desc: 'Guests cannot enter' },
      { id: 'bgcolor',    label: 'BG Color',     desc: 'Moderators can change background' },
      { id: 'moderator_promote', label: 'Mod Promote', desc: 'Mods can add members' },
    ];

    for (const p of defs) {
      const row = document.createElement('div');
      row.className = 'pec-power-row';
      row.innerHTML = `
        <div class="pec-power-info">
          <div class="pec-power-name">${p.label}</div>
          <div class="pec-power-desc">${p.desc}</div>
        </div>
        <label class="pec-switch">
          <input type="checkbox" data-key="power_${p.id}" ${powers[p.id] ? 'checked' : ''}>
          <span class="pec-slider"></span>
        </label>`;
      wrap.appendChild(row);
    }

    const save = this._saveBtn();
    save.addEventListener('click', async (e) => {
      e.preventDefault();
      const patch = { powers: {} };
      wrap.querySelectorAll('[data-key]').forEach(el => {
        const k = el.dataset.key.replace('power_', '');
        patch.powers[k] = el.checked;
      });
      await this._trySave(patch, save);
    });
    wrap.appendChild(save);

    return wrap;
  },

  // ── members tab ───────────────────────────────────────────────────────────

  _buildMembers() {
    const wrap = document.createElement('div');
    wrap.className = 'pec-members';

    const list = document.createElement('div');
    list.className = 'pec-member-list';
    list.textContent = 'Loading…';
    wrap.appendChild(list);

    fetch(`/api/room/${this._roomId}/members`)
      .then(r => r.ok ? r.json() : [])
      .then(members => {
        list.innerHTML = '';
        if (!members.length) {
          list.textContent = 'No members yet.';
          return;
        }
        for (const m of members) {
          const row = document.createElement('div');
          row.className = 'pec-member-row';
          row.innerHTML = `
            <img class="pec-mem-av" src="${PhazeAvatar?.avatarUrl(m.avatar) || ''}" alt="">
            <span class="pec-mem-name">${this._esc(m.name)}</span>
            <span class="pec-mem-rank">${m.rank || 'Member'}</span>
            <button class="pec-mem-remove" data-uid="${m.id}" title="Remove">✕</button>`;
          row.querySelector('.pec-mem-remove').addEventListener('click', async () => {
            if (!confirm(`Remove ${m.name}?`)) return;
            await fetch(`/api/room/${this._roomId}/members/${m.id}`, { method: 'DELETE' });
            row.remove();
          });
          list.appendChild(row);
        }
      })
      .catch(() => { list.textContent = 'Failed to load members.'; });

    return wrap;
  },

  // ── helpers ───────────────────────────────────────────────────────────────

  _section(form, title, fields) {
    const sec = document.createElement('div');
    sec.className = 'pec-section';
    const h = document.createElement('h3');
    h.className = 'pec-section-title';
    h.textContent = title;
    sec.appendChild(h);
    fields.forEach(f => sec.appendChild(f));
    form.appendChild(sec);
  },

  _field(label, key, value, placeholder = '', type = 'text') {
    const row = document.createElement('div');
    row.className = 'pec-field';
    row.innerHTML = `<label class="pec-label">${label}</label>`;

    if (type === 'color') {
      // Use Pickr when available (color picker library)
      if (typeof window !== 'undefined' && window.Pickr) {
        const anchor = document.createElement('div');
        anchor.className = 'pec-color-anchor';
        anchor.dataset.colorKey = key;
        row.appendChild(anchor);

        // defer init until anchor is in DOM
        requestAnimationFrame(() => {
          const p = Pickr.create({
            el: anchor,
            theme: 'nano',
            default: value || '#7c3aed',
            components: {
              preview: true, opacity: false, hue: true,
              interaction: { hex: true, input: true, save: true },
            },
          });
          p._el = anchor;
          this._pickrs.push(p);
        });
        return row;
      }

      // fallback: native color + text pair
      const wrap = document.createElement('div');
      wrap.className = 'pec-color-fallback';
      const swatch = document.createElement('input');
      swatch.type = 'color';
      swatch.value = /^#[0-9a-f]{3,6}$/i.test(value) ? value : '#7c3aed';
      const txt = document.createElement('input');
      txt.className = 'pec-input';
      txt.type = 'text';
      txt.dataset.key = key;
      txt.value = value;
      txt.placeholder = placeholder || '#rrggbb';
      swatch.addEventListener('input', () => { txt.value = swatch.value; });
      txt.addEventListener('input', () => {
        if (/^#[0-9a-f]{3,6}$/i.test(txt.value)) swatch.value = txt.value;
      });
      wrap.appendChild(swatch);
      wrap.appendChild(txt);
      row.appendChild(wrap);
      return row;
    }

    const input = document.createElement('input');
    input.className = 'pec-input';
    input.type = 'text';
    input.dataset.key = key;
    input.value = value;
    input.placeholder = placeholder;
    row.appendChild(input);
    return row;
  },

  _toggle(label, key, checked) {
    const row = document.createElement('div');
    row.className = 'pec-field pec-field--toggle';
    row.innerHTML = `<span class="pec-label">${label}</span>`;
    const lbl = document.createElement('label');
    lbl.className = 'pec-switch';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.dataset.key = key;
    cb.checked = !!checked;
    const span = document.createElement('span');
    span.className = 'pec-slider';
    lbl.appendChild(cb);
    lbl.appendChild(span);
    row.appendChild(lbl);
    return row;
  },

  _saveBtn() {
    const btn = document.createElement('button');
    btn.type = 'submit';
    btn.className = 'pec-save-btn';
    btn.textContent = 'Save';
    return btn;
  },

  async _trySave(patch, btn) {
    const orig = btn.textContent;
    btn.textContent = 'Saving…';
    btn.disabled = true;
    try {
      await this._saveRoomConfig(patch);
      Object.assign(this._data, patch);
      btn.textContent = 'Saved ✓';
      setTimeout(() => { btn.textContent = orig; btn.disabled = false; }, 1500);
    } catch(err) {
      btn.textContent = 'Error — retry';
      btn.disabled = false;
      console.error('editchat save failed:', err);
    }
  },

  _esc(str) {
    return String(str).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  },
};

if (typeof window !== 'undefined') window.PhazeEditChat = PhazeEditChat;
if (typeof module !== 'undefined') module.exports = PhazeEditChat;
