// Settings / Control Center for Kayan IPTV.
// Only real controls: each row maps to a preference the app already honours.
const Settings = (() => {
  const VERSION = '1.0.7';
  const DEF = {
    liveBuffer: 60,
    vodBuffer: 30,
    autoNext: true,
    resume: true,
    aspect: 'fit',
    audioLang: '',
    subLang: '',
    subSize: '',
    subBg: false,
    epgUrl: '',
    epgHours: 24,
    epgOffset: 0,
    pin: '',
    pinOn: false,
    lockAdult: false,
    accent: 'red',
    theme: 'default',
    showClock: true,
    hideEmptyCats: false,
    bigText: false
  };

  const THEMES = [
    { id: 'default', name: 'Default', blurb: 'Cinema marquee — current look' },
    { id: 'glass', name: 'Glass', blurb: 'Frosted panels and soft light edges' },
    { id: 'neo', name: 'Neo Brutalism', blurb: 'Thick borders, hard shadows, bold colour' },
    { id: 'bento', name: 'Bento Grid', blurb: 'Rounded tiles of mixed sizes' },
    { id: 'swiss', name: 'Swiss Style', blurb: 'Strict grid, red black white' },
    { id: 'skeuo', name: 'Skeuomorphism', blurb: 'Metal, leather, glossy beveled controls' },
    { id: 'clay', name: 'Claymorphism', blurb: 'Soft puffy pastels with gentle shadows' }
  ];

  function get(key) {
    if (key === 'pin') return pinIsSet() ? '1' : '';
    const v = API.pref('set_' + key);
    return (v === null || v === undefined) ? DEF[key] : v;
  }
  function canonicalSubSize(v) {
    const s = String(v == null ? '' : v).toLowerCase();
    if (s === 's' || s === 'small') return 's';
    if (s === 'm' || s === 'medium') return 'm';
    if (s === 'l' || s === 'large') return 'l';
    return '';
  }
  function currentSubSize() {
    const raw = API.pref('set_subSize');
    if (raw !== null && raw !== undefined) return canonicalSubSize(raw);
    return canonicalSubSize((API.pref('subStyle') || {}).size);
  }
  function subSizeLabel(id) {
    if (id === 's') return tr('Small');
    if (id === 'm') return tr('Medium');
    if (id === 'l') return tr('Large');
    return tr('Normal');
  }
  function currentAspect() {
    return API.pref('aspect') || get('aspect') || 'fit';
  }
  function aspectLabel(id) {
    const map = { fit: 'Fit', fill: 'Fill', zoom: 'Zoom', stretch: 'Stretch', '43': '4:3' };
    return tr(map[id] || 'Fit');
  }
  function set(key, val) {
    if (key === 'pin') { setPin(val); apply(key, val); return val; }
    if (key === 'subSize') val = canonicalSubSize(val);
    API.pref('set_' + key, val);
    apply(key, val);
    return val;
  }

  function randomSalt() {
    const bytes = [];
    if (window.crypto && crypto.getRandomValues) {
      const a = new Uint8Array(16);
      crypto.getRandomValues(a);
      for (let i = 0; i < a.length; i++) bytes.push(a[i]);
    } else {
      for (let j = 0; j < 16; j++) bytes.push(Math.floor(Math.random() * 256));
    }
    return bytes.map(b => ('0' + b.toString(16)).slice(-2)).join('');
  }
  function setPin(pin) {
    const digits = String(pin || '').replace(/\D/g, '').slice(0, 4);
    if (digits.length !== 4) {
      API.pref('set_pin', '');
      API.pref('set_pinHash', '');
      API.pref('set_pinSalt', '');
      return '';
    }
    // Leave a stored PIN in place if the hash helper did not load, so the lock stays shut.
    if (!window.PinHash || !PinHash.hashPin) return '';
    const salt = randomSalt();
    const hash = PinHash.hashPin(digits, salt);
    if (!hash || hash.length < 64) return '';
    API.pref('set_pinHash', hash);
    API.pref('set_pinSalt', salt);
    API.pref('set_pin', '');
    return digits;
  }
  function migratePin() {
    if (migratePin.done) return;
    migratePin.done = true;
    const legacy = API.pref('set_pin');
    if (legacy == null || legacy === '') return;
    const s = String(legacy);
    if (/^\d{4}$/.test(s)) setPin(s);
    else API.pref('set_pin', '');
  }
  function pinIsSet() {
    migratePin();
    return !!(API.pref('set_pinHash') && API.pref('set_pinSalt'));
  }
  function all() {
    const o = {};
    Object.keys(DEF).forEach(k => { o[k] = get(k); });
    return o;
  }

  function getProfiles() {
    try { return JSON.parse(localStorage.getItem('iptv_profiles') || '[]') || []; } catch (e) { return []; }
  }
  function saveProfiles(list) {
    try { localStorage.setItem('iptv_profiles', JSON.stringify(list || [])); } catch (e) {}
  }
  function currentProfileId() {
    try { return localStorage.getItem('iptv_profile_id') || ''; } catch (e) { return ''; }
  }
  function setCurrentProfileId(id) {
    try { localStorage.setItem('iptv_profile_id', id || ''); } catch (e) {}
  }

  function rememberProfile() {
    const cfg = API.getConfig();
    if (!cfg) return;
    const last = API.getLast() || {};
    const snap = {
      id: currentProfileId() || ('p' + Date.now()),
      name: cfg.type === 'xtream'
        ? ((last.user || cfg.user || '') + '@' + String(cfg.server || '').replace(/^https?:\/\//, ''))
        : tr('M3U playlist'),
      type: cfg.type,
      server: cfg.server || last.server || '',
      user: cfg.user || last.user || '',
      pass: cfg.pass || '',
      m3u: cfg.url || last.m3u || '',
      ts: Date.now()
    };
    const key = snap.type === 'xtream' ? ('x:' + snap.server + '|' + snap.user) : ('m:' + snap.m3u);
    const list = getProfiles().filter(p => {
      const k = p.type === 'xtream' ? ('x:' + p.server + '|' + p.user) : ('m:' + p.m3u);
      return k !== key;
    });
    list.unshift(snap);
    saveProfiles(list.slice(0, 8));
    setCurrentProfileId(snap.id);
  }

  function themeMeta(id) {
    return THEMES.find(t => t.id === id) || THEMES[0];
  }
  function themeLabel(id) {
    const m = themeMeta(id);
    return tr(m.name);
  }
  function applyTheme(id) {
    const t = themeMeta(id).id;
    const root = document.documentElement;
    root.setAttribute('data-theme', t);
    // Feature-detect cheap backdrop-filter once; skip on weak GPUs via reduced-motion too
    if (!root.classList.contains('can-backdrop') && !root.classList.contains('no-backdrop')) {
      try {
        const ok = CSS && CSS.supports && (CSS.supports('backdrop-filter: blur(4px)') || CSS.supports('-webkit-backdrop-filter: blur(4px)'));
        const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        root.classList.add(ok && !reduce ? 'can-backdrop' : 'no-backdrop');
      } catch (e) { root.classList.add('no-backdrop'); }
    }
    // Swiss / Neo own the accent; otherwise honour the Accent colour setting
    const map = { red: '#e50914', blue: '#2b7cff', green: '#1db954', amber: '#f5a623', purple: '#a855f7' };
    if (t === 'swiss') root.style.setProperty('--accent', '#e30613');
    else if (t === 'neo') root.style.setProperty('--accent', '#ff2d55');
    else if (t === 'skeuo') root.style.setProperty('--accent', '#c45c26');
    else if (t === 'clay') root.style.setProperty('--accent', '#7c9cff');
    else root.style.setProperty('--accent', map[get('accent')] || map.red);
    const btn = document.getElementById('theme-btn');
    if (btn) {
      const label = themeLabel(t);
      btn.setAttribute('data-theme-id', t);
      btn.setAttribute('aria-label', tr('Theme') + ': ' + label);
      const nameEl = btn.querySelector('.theme-name');
      if (nameEl) nameEl.textContent = label;
    }
    // bento: stack hero when not on movies browse (set by App); default clear
    const home = document.getElementById('home');
    if (home && t !== 'bento') home.classList.remove('bento-stack');
    // sync frost layer from current hero artwork if present
    syncFrost();
  }
  function syncFrost() {
    const frost = document.getElementById('frost');
    if (!frost) return;
    if (get('theme') !== 'glass') { frost.style.backgroundImage = ''; return; }
    const bg = document.querySelector('.hero-slide:not(.leaving) .hero-bg');
    if (bg) {
      frost.style.backgroundImage = bg.style.backgroundImage || '';
    }
  }

  function apply(key, val) {
    if (key === 'accent') {
      const t = get('theme');
      if (t !== 'swiss' && t !== 'neo' && t !== 'skeuo' && t !== 'clay') {
        const map = { red: '#e50914', blue: '#2b7cff', green: '#1db954', amber: '#f5a623', purple: '#a855f7' };
        document.documentElement.style.setProperty('--accent', map[val] || map.red);
      }
    }
    if (key === 'theme') applyTheme(val);
    if (key === 'showClock') {
      const el = document.getElementById('clock');
      if (el) el.classList.toggle('hidden', !val);
    }
    if (key === 'bigText') { // Large text & high contrast
      const cl = document.documentElement.classList;
      if (val) cl.add('big-text'); else cl.remove('big-text');
    }
    if (key === 'aspect') API.pref('aspect', val);
    if (key === 'audioLang') API.pref('audioLang', val || '');
    if (key === 'subLang') API.pref('subLang', val || '');
    if (key === 'subSize' || key === 'subBg') {
      const st = Object.assign({}, API.pref('subStyle') || {}, {
        size: key === 'subSize' ? canonicalSubSize(val) : currentSubSize(),
        bg: key === 'subBg' ? val : get('subBg')
      });
      API.pref('subStyle', st);
    }
  }

  function applyAll() {
    // Read the player copies first. apply() below writes the settings copies
    // and would otherwise wipe a size the viewer picked in the player.
    const priorAspect = API.pref('aspect');
    const priorStyle = API.pref('subStyle') || {};
    Object.keys(DEF).forEach(k => apply(k, get(k)));
    // Copy a choice made in the player only when Settings has never stored one.
    // An explicit "Normal" / "Fit" / Off must not be overwritten on the next start.
    if (priorAspect && API.pref('set_aspect') == null) set('aspect', priorAspect);
    if (priorStyle.size && API.pref('set_subSize') == null) set('subSize', priorStyle.size);
    if (priorStyle.bg && API.pref('set_subBg') == null) set('subBg', true);
  }

  function stripUrlSecrets(url) {
    let s = String(url || '');
    const hashAt = s.indexOf('#');
    const frag = hashAt >= 0 ? s.slice(hashAt) : '';
    if (hashAt >= 0) s = s.slice(0, hashAt);
    s = s.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/?#@]*@/i, '$1');
    const q = s.indexOf('?');
    if (q < 0) return s + frag;
    const path = s.slice(0, q);
    const keep = [];
    s.slice(q + 1).split('&').forEach(part => {
      if (!part) return;
      let name = part.split('=')[0];
      try { name = decodeURIComponent(name); } catch (e) {}
      if (/^(password|passwd|pass|pwd|token|access_token|auth|auth_token|key|apikey|api_key|secret|pin)$/i.test(name)) return;
      keep.push(part);
    });
    return path + (keep.length ? '?' + keep.join('&') : '') + frag;
  }
  function publicProfile(p) {
    return {
      id: p.id, name: p.name, type: p.type,
      server: p.server || '', user: p.user || '',
      m3u: stripUrlSecrets(p.m3u || ''), ts: p.ts || 0
    };
  }

  function exportBackup() {
    const settings = all();
    // an XMLTV link often carries the account name and password in its query
    settings.epgUrl = stripUrlSecrets(settings.epgUrl || '');
    delete settings.pin;
    delete settings.pinHash;
    delete settings.pinSalt;
    return JSON.stringify({
      v: 2, app: 'Kayan IPTV', at: Date.now(),
      settings: settings, profiles: getProfiles().map(publicProfile),
      lang: (window.I18n && I18n.lang) || 'en',
      prefs: { aspect: API.pref('aspect'), subStyle: API.pref('subStyle'), audioLang: API.pref('audioLang'), subLang: API.pref('subLang'), section: API.pref('section') }
    });
  }

  // Only these small preferences travel in a backup. The backup is text a viewer pastes in,
  // so it must not be able to write any other saved value (the PIN hash and its salt live
  // in the same store).
  const PREF_TYPES = { aspect: 'string', subStyle: 'object', audioLang: 'string', subLang: 'string', section: 'string' };
  function hasOwn(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function sameKind(def, v) {
    if (typeof def === 'number') return typeof v === 'number' && isFinite(v);
    if (typeof def === 'boolean') return typeof v === 'boolean';
    return typeof v === 'string' && v.length <= 400;
  }
  function profileKey(p) {
    return p.type === 'xtream' ? ('x:' + (p.server || '') + '|' + (p.user || '')) : ('m:' + stripUrlSecrets(p.m3u || ''));
  }
  // A backup leaves passwords out, so importing it must not wipe the ones saved on this device:
  // an imported profile that matches a saved one keeps the saved password and full link,
  // and saved profiles that are not in the backup stay.
  function mergeProfiles(incoming) {
    const local = getProfiles();
    const byId = {}, byKey = {};
    local.forEach(p => { byId[p.id] = p; byKey[profileKey(p)] = p; });
    const list = incoming.filter(p => p && typeof p === 'object' && (p.type === 'xtream' || p.type === 'm3u')).map((p, i) => {
      const c = {
        id: String(p.id || ('p' + Date.now() + '_' + i)), name: String(p.name || '').slice(0, 120), type: p.type,
        server: String(p.server || ''), user: String(p.user || ''), m3u: String(p.m3u || ''), ts: Number(p.ts) || 0
      };
      if (typeof p.pass === 'string' && p.pass) c.pass = p.pass; // a backup made before 9 November 2026
      const mine = byId[c.id] || byKey[profileKey(c)];
      if (mine) {
        c.id = mine.id;
        if (!c.pass && mine.pass) c.pass = mine.pass;
        if (mine.m3u && stripUrlSecrets(mine.m3u) === stripUrlSecrets(c.m3u)) c.m3u = mine.m3u;
      }
      return c;
    });
    const taken = {};
    list.forEach(p => { taken[p.id] = true; taken[profileKey(p)] = true; });
    local.forEach(p => { if (!taken[p.id] && !taken[profileKey(p)]) list.push(p); });
    return list.slice(0, 8);
  }

  function importBackup(text) {
    let data;
    try { data = JSON.parse(text); } catch (e) { return { ok: false, error: 'badjson' }; }
    if (!data || typeof data.settings !== 'object' || !data.settings) return { ok: false, error: 'badjson' };
    const s = data.settings;
    // an old backup may carry the PIN as digits; it goes in first so a lock that comes with it has its PIN
    if (/^\d{4}$/.test(String(s.pin || ''))) set('pin', String(s.pin));
    Object.keys(s).forEach(k => {
      if (k === 'pin' || k === 'pinHash' || k === 'pinSalt') return;
      if (!hasOwn(DEF, k) || !sameKind(DEF[k], s[k])) return;
      if (k === 'pinOn' && s[k] && !pinIsSet()) return; // a lock without a PIN would only look locked
      if (k === 'epgUrl' && s[k] && stripUrlSecrets(String(get('epgUrl') || '')) === s[k]) return; // keep the saved link, which has its password
      set(k, s[k]);
    });
    if (Array.isArray(data.profiles)) saveProfiles(mergeProfiles(data.profiles));
    if (data.prefs && typeof data.prefs === 'object') {
      Object.keys(PREF_TYPES).forEach(k => {
        const v = data.prefs[k];
        if (v != null && typeof v === PREF_TYPES[k]) API.pref(k, v);
      });
    }
    if (typeof data.lang === 'string' && /^[a-z]{2,3}$/.test(data.lang)) { try { localStorage.setItem('iptv_lang', data.lang); } catch (e) {} }
    return { ok: true };
  }

    function resetAll() {
    Object.keys(DEF).forEach(k => { try { localStorage.removeItem('iptv_pref_set_' + k); } catch (e) {} });
    try {
      localStorage.removeItem('iptv_pref_set_pinHash');
      localStorage.removeItem('iptv_pref_set_pinSalt');
    } catch (e) {}
    migratePin.done = false;
    applyAll();
  }

  function clearCache() {
    try {
      ['prog', 'watched_movies', 'watched_series', 'recent', 'intro', 'pref_searchQ', 'pref_searchHist'].forEach(k => localStorage.removeItem('iptv_' + k));
    } catch (e) {}
  }

  function sameHash(a, b) {
    const x = String(a || '');
    const y = String(b || '');
    if (!x || x.length !== y.length) return false;
    let n = 0;
    for (let i = 0; i < x.length; i++) n |= x.charCodeAt(i) ^ y.charCodeAt(i);
    return n === 0;
  }
  // Too many wrong PINs close the lock for a while (4 digits are only 10 000 tries on a remote).
  const PIN_TRIES = 5;
  function pinFailState() {
    try { return JSON.parse(localStorage.getItem('iptv_pinfail') || 'null') || { n: 0, until: 0 }; } catch (e) { return { n: 0, until: 0 }; }
  }
  function pinFailSave(st) {
    try { localStorage.setItem('iptv_pinfail', JSON.stringify(st)); } catch (e) {}
  }
  // seconds until another PIN may be tried (0 = now)
  function pinLockLeft() {
    const left = Math.ceil(((pinFailState().until || 0) - Date.now()) / 1000);
    return left > 0 ? left : 0;
  }
  // true when a PIN is set and the lock is on: changing the lock then needs the PIN
  function pinGuarded() {
    return !!get('pinOn') && pinIsSet();
  }
  function pinOk(code) {
    migratePin();
    if (!get('pinOn')) return true;
    if (pinLockLeft() > 0) return false;
    const digits = String(code || '').replace(/\D/g, '').slice(0, 4);
    let ok;
    if (pinIsSet()) {
      if (!window.PinHash || digits.length !== 4) return false;
      ok = sameHash(PinHash.hashPin(digits, String(API.pref('set_pinSalt') || '')), String(API.pref('set_pinHash') || ''));
    } else {
      const legacy = String(API.pref('set_pin') || '');
      ok = /^\d{4}$/.test(legacy) ? digits === legacy : false; // the lock is on, but no PIN is stored: stay shut
    }
    const st = pinFailState();
    if (ok) {
      if (st.n || st.until) pinFailSave({ n: 0, until: 0 });
      return true;
    }
    st.n = (st.n || 0) + 1;
    if (st.n >= PIN_TRIES) st.until = Date.now() + Math.min(900, 30 * Math.pow(2, st.n - PIN_TRIES)) * 1000;
    pinFailSave(st);
    return false;
  }

  // Names a viewer would call adult. A word boundary (\b) cannot sit after "+", so "18+" never matched before.
  const ADULT_EN = /(^|[^a-z0-9])(adults?(?!\s+swim)|xxx|porn\w*|nsfw|erotic\w*|hentai|playboy|18\s*\+|\+\s*18|18\s*plus)(?![a-z0-9])/i;
  const ADULT_AR = /(\u0627\u0628\u0627\u062d\u064a|\u0625\u0628\u0627\u062d\u064a|\u0644\u0644\u0643\u0628\u0627\u0631|\u0644\u0644\u0628\u0627\u0644\u063a\u064a\u0646)/;
  function isAdultName(name) {
    const n = String(name || '');
    return !!n && (ADULT_EN.test(n) || ADULT_AR.test(n));
  }
  function adultLockOn() { return !!get('pinOn') && !!get('lockAdult'); }
  function catLocked(name) {
    return adultLockOn() && isAdultName(name);
  }
  // A saved title (favourite, Recent, Continue Watching, Recently Watched): locked when it was saved from an
  // adult category (adult: true), or its own name looks adult. Older entries have no mark, so the name decides.
  function entryLocked(e) {
    if (!e || !adultLockOn()) return false;
    const c = e._cont || {};
    return e.adult === true || c.adult === true || isAdultName(e.name) || isAdultName(e.sname) || isAdultName(e.seriesName) || isAdultName(c.sname);
  }

  function hlsBufferOpts(isLive) {
    const live = Number(get('liveBuffer')) || 60;
    const vod = Number(get('vodBuffer')) || 30;
    if (isLive) return { maxBufferLength: live, maxMaxBufferLength: Math.max(live * 2, 120), liveSyncDurationCount: 5, liveMaxLatencyDurationCount: 12 };
    return { maxBufferLength: vod, maxMaxBufferLength: Math.max(vod * 2, 60) };
  }

  function onOff(v) { return v ? tr('On') : tr('Off'); }

  function item(name, sub, action, extra) {
    return Object.assign({ name: name, sub: sub || '', _set: action, icon: '' }, extra || {});
  }

  // Build the Settings shelves. Keep each shelf short (ADHD-friendly).
  function build() {
    const cats = [], map = {};
    const cfg = API.getConfig();
    const profiles = getProfiles();

    // 1. Playlists & accounts
    const pl = [];
    if (cfg) {
      pl.push(item(
        cfg.type === 'xtream' ? tr('Xtream account') : tr('M3U playlist'),
        cfg.type === 'xtream' ? (cfg.user + ' · ' + String(cfg.server || '').replace(/^https?:\/\//, '')) : String(cfg.url || '').slice(0, 48),
        'profile-current'
      ));
      pl.push(item(tr('Refresh playlist'), tr('Reload channels and categories'), 'refresh'));
      pl.push(item(tr('Save as profile'), tr('Keep this login in the list'), 'profile-save'));
    }
    profiles.forEach(p => {
      pl.push(item(p.name || tr('Profile'), p.type === 'xtream' ? tr('Xtream account') : tr('M3U playlist'), 'profile-switch', { _profile: p }));
    });
    if (profiles.length) pl.push(item(tr('Remove saved profiles'), tr('{n} saved', { n: profiles.length }), 'profile-clear'));
    pl.push(item(tr('Add playlist'), tr('Sign in with another Xtream or M3U'), 'profile-add'));
    map.playlists = pl;
    cats.push({ category_id: 'playlists', category_name: tr('Playlists & accounts'), kind: 'settings', limit: 20 });

    // 2. EPG
    map.epg = [
      item(tr('EPG source URL'), get('epgUrl') || tr('Provider default'), 'epg-url'),
      item(tr('EPG refresh'), tr('Every {n} hours', { n: get('epgHours') }), 'epg-hours'),
      item(tr('EPG time offset'), tr('{n} minutes', { n: get('epgOffset') }), 'epg-offset')
    ];
    cats.push({ category_id: 'epg', category_name: tr('EPG'), kind: 'settings', limit: 10 });

    // 3. Player
    map.player = [
      item(tr('Live buffer'), tr('{n} seconds', { n: get('liveBuffer') }), 'live-buffer'),
      item(tr('Movie buffer'), tr('{n} seconds', { n: get('vodBuffer') }), 'vod-buffer'),
      item(tr('Picture size'), aspectLabel(currentAspect()), 'aspect'),
      item(tr('Auto-play next episode'), onOff(get('autoNext')), 'auto-next'),
      item(tr('Resume playback'), onOff(get('resume')), 'resume')
    ];
    cats.push({ category_id: 'player', category_name: tr('Player'), kind: 'settings', limit: 10 });

    // 4. Subtitles & audio
    map.tracks = [
      item(tr('Preferred audio'), API.pref('audioLang') || get('audioLang') || tr('Default'), 'audio-lang'),
      item(tr('Preferred subtitles'), API.pref('subLang') || get('subLang') || tr('Default'), 'sub-lang'),
      item(tr('Subtitle size'), subSizeLabel(currentSubSize()), 'sub-size'),
      item(tr('Subtitle background'), onOff(get('subBg')), 'sub-bg')
    ];
    cats.push({ category_id: 'tracks', category_name: tr('Subtitles & audio'), kind: 'settings', limit: 10 });

    // 5. Parental
    map.parental = [
      item(tr('Parental lock'), onOff(get('pinOn')), 'pin-on'),
      item(tr('Change PIN'), get('pin') ? '••••' : tr('Not set'), 'pin-set'),
      item(tr('Lock adult categories'), onOff(get('lockAdult')), 'lock-adult')
    ];
    cats.push({ category_id: 'parental', category_name: tr('Parental control'), kind: 'settings', limit: 10 });

    // 6. Appearance
    map.appear = [
      item(tr('Theme'), themeLabel(get('theme')), 'theme'),
      item(tr('Language'), (window.I18n && I18n.lang === 'ar') ? 'العربية' : 'English', 'language'),
      item(tr('Accent colour'), tr(String(get('accent'))), 'accent'),
      item(tr('Clock'), onOff(get('showClock')), 'clock'),
      item(tr('Hide empty categories'), onOff(get('hideEmptyCats')), 'hide-empty'),
      item(tr('Large text & high contrast'), onOff(get('bigText')), 'big-text')
    ];
    cats.push({ category_id: 'appear', category_name: tr('Appearance'), kind: 'settings', limit: 10 });

    // 7. Downloads & storage
    const space = (window.Downloads && Downloads.space) || {};
    map.storage = [
      item(tr('Free space'), SettingsFmt(space.free), 'storage-info'),
      item(tr('Used by downloads'), SettingsFmt(space.used), 'storage-info'),
      item(tr('Open Downloads'), tr('Manage offline files'), 'open-dl'),
      item(tr('Clear watch history'), tr('Continue Watching and Recent'), 'clear-cache')
    ];
    cats.push({ category_id: 'storage', category_name: tr('Downloads & storage'), kind: 'settings', limit: 10 });

    // 8. Remote help
    // the card's second line is cut short on a TV card, so the hero above shows the whole sentence on focus
    const help = (name, sub) => item(name, sub, 'noop', { plot: sub });
    map.remote = [
      help(tr('Arrow keys'), tr('Move between rows and cards')),
      help(tr('OK'), tr('Open or play')),
      help(tr('Back'), tr('Go up one level')),
      help(tr('Red / Green / Yellow / Blue'), tr('Search · Favorites · Add the focused card to favorites · Next section')),
      help(tr('Live TV: Up / Down or CH+ / CH−'), tr('Next or previous channel')),
      help(tr('Live TV: number keys'), tr('Type a channel number; it opens after a moment, or press OK')),
      help(tr('Live TV: OK or Left'), tr('Open the channel list')),
      help(tr('Home: Play key'), tr('Jump back to the last live channel')),
      help(tr('Info'), tr('Show or hide what is on now and next')),
      help(tr('Guide'), tr('Replay guide, on channels with catch-up')),
      help(tr('Play / Pause · ◀◀ / ▶▶'), tr('Pause, or jump 10 s. On live TV ◀◀ starts the programme over')),
      help(tr('While watching: Red / Green / Yellow / Blue'), tr('Audio & subtitles · Last channel · Favorite · Picture size')),
      help(tr('Magic Remote pointer'), tr('Point and click; moving it shows the player controls'))
    ];
    cats.push({ category_id: 'remote', category_name: tr('Remote & keys'), kind: 'settings', limit: 20 });

    // 9. Backup / reset / about
    map.backup = [
      item(tr('Export settings'), tr('Passwords and PIN stay on this device'), 'export'),
      item(tr('Import settings'), tr('Paste a backup code'), 'import'),
      item(tr('Reset settings'), tr('Defaults only — playlists stay'), 'reset'),
      item(tr('About'), 'Kayan IPTV · v' + VERSION, 'about')
    ];
    cats.push({ category_id: 'backup', category_name: tr('Backup & about'), kind: 'settings', limit: 10 });

    return { cats: cats, map: map };
  }

  function SettingsFmt(n) {
    n = Number(n) || 0;
    if (!n) return tr('Unknown');
    if (n >= 1024 * 1024 * 1024) return (n / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
    if (n >= 1024 * 1024) return (n / (1024 * 1024)).toFixed(1) + ' MB';
    return (n / 1024).toFixed(0) + ' KB';
  }

  function cycle(key, values) {
    const cur = get(key);
    const i = values.indexOf(cur);
    return set(key, values[(i + 1) % values.length]);
  }

  function toggle(key) { return set(key, !get(key)); }

  function cycleTheme() {
    const ids = THEMES.map(t => t.id);
    return cycle('theme', ids);
  }

  return {
    VERSION, DEF, THEMES, get, set, all, applyAll, build, cycle, toggle,
    canonicalSubSize, currentSubSize, subSizeLabel, currentAspect, aspectLabel,
    exportBackup, importBackup, resetAll, clearCache,
    getProfiles, saveProfiles, rememberProfile, currentProfileId, setCurrentProfileId,
    pinOk, pinGuarded, pinLockLeft, catLocked, isAdultName, entryLocked, hlsBufferOpts,
    themeMeta, themeLabel, applyTheme, syncFrost, cycleTheme
  };
})();
window.Settings = Settings;
