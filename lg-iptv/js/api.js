// Written for older webOS Chromium (no async/await, no object spread, no .flat()).
const API = (() => {
  let cfg = null;
  let m3uItems = null;
  let m3uLoading = null;
  let gen = 0; // bumped by every login change, so a playlist that was still loading for the old login is dropped

  const store = (k, v) => { try { localStorage.setItem('iptv_' + k, JSON.stringify(v)); } catch (e) { /* quota/private mode */ } };
  const load = (k) => { try { return JSON.parse(localStorage.getItem('iptv_' + k)); } catch (e) { return null; } };

  function niceError(e) {
    if (e instanceof SyntaxError) return new Error(tr('Bad response from server'));
    if (e instanceof TypeError) return new Error(tr('Cannot reach server (network or CORS blocked)'));
    return e;
  }

  function withTimeout(promise, ms) {
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(tr('Server timed out'))), ms);
      promise.then(v => { clearTimeout(t); resolve(v); }, e => { clearTimeout(t); reject(e); });
    });
  }

  function fetchJson(url) {
    return withTimeout(fetch(url), 30000)
      .then(r => { if (!r.ok) throw new Error(tr('Server error {code}', { code: r.status })); return r.json(); })
      .catch(e => { throw niceError(e); });
  }

  function fetchText(url) {
    return withTimeout(fetch(url), 60000)
      .then(r => { if (!r.ok) throw new Error(tr('Server error {code}', { code: r.status })); return r.text(); })
      .catch(e => { throw niceError(e); });
  }

  function getConfig() { if (!cfg) cfg = load('cfg'); return cfg; }
  // lists belong to one login: a new login must not see the last one's lists
  function clearConfig() {
    cfg = null;
    clearSessionCaches();
    try { localStorage.removeItem('iptv_cfg'); } catch (e) {}
  }

  // Accepts "host:port", "http://host:port/", "http://host:port/c/", or a full
  // get.php / player_api.php link (username and password are lifted from its query).
  function parseServer(input) {
    let s = (input || '').trim();
    if (!s) return { server: '', user: null, pass: null };
    if (!/^https?:\/\//i.test(s)) s = 'http://' + s;
    const q = s.match(/[?&]username=([^&#]*)/i);
    const w = s.match(/[?&]password=([^&#]*)/i);
    const safeDecode = (v) => { try { return decodeURIComponent(v); } catch (e) { return v; } };
    s = s.replace(/[?#].*$/, '')
         .replace(/\/(player_api|get|panel_api|xmltv|portal)\.php$/i, '')
         .replace(/\/c\/?$/i, '')
         .replace(/\/+$/, '');
    return { server: s, user: q ? safeDecode(q[1]) : null, pass: w ? safeDecode(w[1]) : null };
  }

  function rememberLogin(patch) {
    const last = load('last') || {};
    Object.keys(patch).forEach(k => { last[k] = patch[k]; });
    store('last', last);
  }
  function getLast() { return load('last') || {}; }
  // "Sign out and forget": the remembered server / username / playlist and the favourites go
  function forgetLogin() {
    try { localStorage.removeItem('iptv_last'); localStorage.removeItem('iptv_favs'); } catch (e) {}
  }

  function xtreamLogin(serverInput, user, pass) {
    const parsed = parseServer(serverInput);
    const server = parsed.server;
    user = user || parsed.user;
    pass = pass || parsed.pass;
    if (!server || !user || !pass) return Promise.reject(new Error(tr('Fill in server, username and password')));
    const url = `${server}/player_api.php?username=${encodeURIComponent(user)}&password=${encodeURIComponent(pass)}`;
    return fetchJson(url).then(j => {
      const ui = j && j.user_info;
      if (!ui || Number(ui.auth) !== 1) throw new Error(tr('Login refused: check username and password'));
      if (ui.status && String(ui.status).toLowerCase() !== 'active') throw new Error(tr('Account {status}', { status: ui.status }));
      if (ui.exp_date && Number(ui.exp_date) > 0 && Number(ui.exp_date) * 1000 < Date.now()) throw new Error(tr('Account expired'));
      const formats = Array.isArray(ui.allowed_output_formats) ? ui.allowed_output_formats : [];
      clearSessionCaches();
      cfg = { type: 'xtream', server, user, pass, formats };
      store('cfg', cfg);
      rememberLogin({ server, user });
      return cfg;
    });
  }

  // Only the URL is persisted (playlists can be many MB and overflow localStorage).
  function m3uLogin(url) {
    if (!url) return Promise.reject(new Error(tr('Enter a playlist URL')));
    return fetchText(url).then(text => {
      const items = parseM3U(text);
      if (!items.length) throw new Error(tr('No channels found in playlist'));
      clearSessionCaches(); // a new login: nothing of the old one stays (this also drops a playlist still loading)
      m3uItems = items;
      cfg = { type: 'm3u', url };
      store('cfg', cfg);
      rememberLogin({ m3u: url });
      return cfg;
    });
  }

  // After an app restart an M3U playlist must be fetched again.
  function ensureLoaded() {
    const c = getConfig();
    if (c && c.type === 'm3u' && !m3uItems) {
      // one download even when several screens ask at once (search asks for three kinds together)
      if (!m3uLoading) {
        const my = gen;
        const p = fetchText(c.url).then(text => {
          if (my === gen) m3uItems = parseM3U(text);
          if (m3uLoading === p) m3uLoading = null;
        }, e => { if (m3uLoading === p) m3uLoading = null; throw e; });
        m3uLoading = p;
      }
      return m3uLoading;
    }
    return Promise.resolve();
  }

  function xtreamGet(action, extra) {
    const c = getConfig();
    if (!c || c.type !== 'xtream') return Promise.reject(new Error(tr('Fill in server, username and password'))); // signed out meanwhile
    if (!c.server || c.user == null || c.pass == null) return Promise.reject(new Error(tr('Could not restore session')));
    return fetchJson(`${c.server}/player_api.php?username=${encodeURIComponent(c.user)}&password=${encodeURIComponent(c.pass)}&action=${action}${extra || ''}`);
  }

  function classify(url) {
    if (/\/series\//i.test(url)) return 'series';
    if (/\/movie\//i.test(url) || /\.(mp4|mkv|avi)(\?|$)/i.test(url)) return 'movies';
    return 'live';
  }

  // One pass over the text with indexOf: no split into a line array, no regex per line.
  // The output is the same as the regex version it replaced (api.test.js compares the two on edge cases
  // and a 20k-entry playlist); it is about 2x faster (20k entries: 458 -> 225 ms at 6x CPU, ~520 ms on the TV before).
  function m3uAttr(line, name) { // the value of name="..." (first occurrence), or null
    const at = line.indexOf(name + '="');
    if (at < 0) return null;
    const from = at + name.length + 2;
    const end = line.indexOf('"', from);
    return end < 0 ? null : line.substring(from, end);
  }
  function m3uTitle(line) {
    // the title is everything after the first comma that is not inside a quoted attribute
    let k = 0;
    for (;;) {
      const comma = line.indexOf(',', k), quote = line.indexOf('"', k);
      if (comma < 0) return null;
      if (quote < 0 || comma < quote) {
        let t = line.substring(comma + 1);
        if (t.indexOf('"') >= 0) t = t.replace(/"[^"]*"/g, '""'); // quoted text in a title was always blanked
        return t;
      }
      const close = line.indexOf('"', quote + 1);
      if (close < 0) { // a lone quote is plain text
        k = quote + 1;
        continue;
      }
      k = close + 1;
    }
  }
  function parseM3U(text) {
    const items = [];
    const n = text.length;
    let cur = null, extgrp = '', pos = 0;
    while (pos <= n) {
      let nl = text.indexOf('\n', pos);
      if (nl < 0) nl = n;
      const line = text.substring(pos, nl).trim();
      pos = nl + 1;
      if (!line) continue;
      if (line.charCodeAt(0) === 35) { // '#'
        if (line.indexOf('#EXTGRP:') === 0) {
          extgrp = line.slice(8).trim();
          if (cur && !cur.titled && extgrp) cur.group = extgrp; // the tag may also come after #EXTINF
        } else if (line.indexOf('#EXTINF') === 0) {
          const title = m3uTitle(line);
          const name = title !== null ? title.trim() : '';
          const logo = m3uAttr(line, 'tvg-logo');
          const group = m3uAttr(line, 'group-title');
          const id = m3uAttr(line, 'tvg-id');
          cur = {
            name: name || tr('Unknown'),
            icon: logo !== null ? logo : '',
            group: group || extgrp || tr('Other'),
            titled: !!group,
            tvg: id !== null ? id : '', // the XMLTV channel id
            url: ''
          };
        }
      } else if (cur) {
        cur.url = line;
        cur.type = classify(line);
        delete cur.titled;
        items.push(cur);
        cur = null;
        extgrp = '';
      }
    }
    return items;
  }

  function m3uOf(kind) { return (m3uItems || []).filter(i => i.type === kind); }

  // Lists stay in memory for a while, and two screens asking for the same list share one request.
  // A failed request is not kept, so the next visit asks again.
  // Some panels answer a list as an object keyed by id ({"12": {...}, "15": {...}}). Anything else that is not a list stays an error.
  function asList(v) {
    if (Array.isArray(v)) return v;
    if (!v || typeof v !== 'object') return null;
    const keys = Object.keys(v);
    if (!keys.length) return null;
    for (let i = 0; i < keys.length; i++) if (!/^\d+$/.test(keys[i]) || !v[keys[i]] || typeof v[keys[i]] !== 'object') return null;
    return keys.map(k => v[k]);
  }
  const LIST_TTL = 10 * 60 * 1000;
  const listCache = {};
  function cachedList(key, make) {
    const hit = listCache[key];
    if (hit && Date.now() - hit.t < LIST_TTL) return hit.p;
    const entry = { t: Date.now(), p: null };
    // only drop our own entry: a newer request for the same list may have replaced it meanwhile
    entry.p = make().then(v => {
      const l = asList(v);
      if (!l) throw new Error(tr('The provider did not send a list'));
      return l;
    }).catch(e => { if (listCache[key] === entry) delete listCache[key]; throw e; });
    listCache[key] = entry;
    return entry.p;
  }
  function clearLists() { Object.keys(listCache).forEach(k => { delete listCache[k]; }); Object.keys(allCache).forEach(k => { delete allCache[k]; }); m3uItems = null; m3uLoading = null; gen++; // M3U is fetched again too
    Object.keys(epgCache).forEach(k => { delete epgCache[k]; }); Object.keys(vodInfoCache).forEach(k => { delete vodInfoCache[k]; }); guide = null; // ids belong to one provider
  }

  function getCategories(kind) {
    const c = getConfig();
    if (!c) return Promise.resolve([]); // signed out: nothing to list
    if (c.type === 'm3u') {
      const seen = {}, cats = [];
      m3uOf(kind).forEach(i => {
        if (!seen[i.group]) { seen[i.group] = true; cats.push({ category_id: i.group, category_name: i.group }); }
      });
      return Promise.resolve(cats);
    }
    const action = kind === 'live' ? 'get_live_categories' : kind === 'movies' ? 'get_vod_categories' : 'get_series_categories';
    // a provider with no categories answers with an empty list or nothing; that is not an error
    return cachedList('c:' + kind, () => xtreamGet(action).then(v => asList(v) || [])).then(list => {
      list.forEach(x => { if (x && x.category_id != null) catNames[kind + ':' + x.category_id] = x.category_name || ''; });
      return list;
    });
  }
  // the name of a category already listed this session ('' when unknown); used to mark adult titles when saved
  const catNames = {};
  function categoryName(kind, id) { return catNames[kind + ':' + id] || ''; }

  // Errors are passed on, so the screen can say what went wrong. An empty shelf looks like "no movies".
  function getStreams(kind, catId) {
    const c = getConfig();
    if (!c) return Promise.resolve([]);
    scheduleWarm();
    const all = !catId || catId === 'all';
    if (c.type === 'm3u') {
      return Promise.resolve(m3uOf(kind).filter(i => all || i.group === catId));
    }
    const action = kind === 'live' ? 'get_live_streams' : kind === 'movies' ? 'get_vod_streams' : 'get_series';
    return cachedList('s:' + kind + ':' + (all ? 'all' : catId), () => xtreamGet(action, all ? '' : `&category_id=${encodeURIComponent(catId)}`));
  }

  // webOS plays an HLS playlist. A raw endless .ts file is what the Android
  // app's FFmpeg player uses, and the TV video element sits on it without a picture.
  function liveExt(c) {
    const f = c.formats || [];
    // Android WebView + hls.js need an HLS playlist; raw .ts is for native FFmpeg players.
    if (window.KayanPlatform && window.KayanPlatform.isAndroid) return 'm3u8';
    return f.length && f.indexOf('m3u8') < 0 && f.indexOf('ts') >= 0 ? 'ts' : 'm3u8';
  }

  // The other live format, tried automatically if the first one fails.
  function liveAltUrl(item) {
    const c = getConfig();
    if (!c || c.type !== 'xtream' || item.url) return null;
    const f = c.formats || [];
    const alt = liveExt(c) === 'm3u8' ? 'ts' : 'm3u8';
    if (f.length && f.indexOf(alt) < 0) return null;
    return `${c.server}/live/${encodeURIComponent(c.user)}/${encodeURIComponent(c.pass)}/${item.stream_id}.${alt}`;
  }

  function streamUrl(item, kind) {
    if (item.url) return item.url; // M3U items, episodes, favorites
    const c = getConfig();
    if (!c) return null;
    const u = encodeURIComponent(c.user), p = encodeURIComponent(c.pass);
    if (kind === 'live') return `${c.server}/live/${u}/${p}/${item.stream_id}.${liveExt(c)}`;
    if (kind === 'movies') return `${c.server}/movie/${u}/${p}/${item.stream_id}.${item.container_extension || 'mp4'}`;
    return null; // xtream series need an episode pick first
  }

  function getSeriesInfo(id) { return xtreamGet('get_series_info', `&series_id=${encodeURIComponent(id)}`); }
  function getVodInfo(id) { return xtreamGet('get_vod_info', `&vod_id=${encodeURIComponent(id)}`); }

  // ---------- whole-catalog lists (for search) ----------
  // Fetched once per kind on first search (or reused from the "all" shelf), then kept in memory only:
  // a big panel's lists are megabytes, too much for localStorage.
  const allCache = {};
  function getAll(kind) {
    const c = getConfig();
    if (!c) return Promise.resolve([]);
    if (c.type === 'm3u') return ensureLoaded().then(() => m3uOf(kind));
    if (allCache[kind]) return allCache[kind];
    const hit = listCache['s:' + kind + ':all'];
    const action = kind === 'live' ? 'get_live_streams' : kind === 'movies' ? 'get_vod_streams' : 'get_series';
    const mine = (hit ? hit.p : xtreamGet(action)).then(l => asList(l) || []).catch(e => { if (allCache[kind] === mine) delete allCache[kind]; throw e; });
    allCache[kind] = mine;
    return mine;
  }

  // ---------- search warm-up ----------
  // The first search used to download the three whole lists and normalise every name in one go (on the TV ~115 ms per
  // 10k items to parse and ~160 ms per 20k names to normalise, with keys blocked). Now, a few seconds after the first
  // shelves load and while no key is being pressed, the lists are fetched one at a time and their names normalised in
  // short slices, so a search only scans.
  const WARM_DELAY = 8000, WARM_QUIET = 1500, WARM_SLICE_MS = 20;
  let warmTimer = null, warmGen = -1, lastInput = 0;
  try {
    if (typeof document !== 'undefined' && document.addEventListener) {
      ['keydown', 'mousemove', 'wheel'].forEach(ev => document.addEventListener(ev, () => { lastInput = Date.now(); }, { capture: true, passive: true }));
    }
  } catch (e) {}
  function quiet() { // resolves once no key or pointer move came for WARM_QUIET ms
    return new Promise(resolve => {
      const check = () => { const left = WARM_QUIET - (Date.now() - lastInput); if (left <= 0) resolve(); else setTimeout(check, Math.max(100, left)); };
      check();
    });
  }
  function normInSlices(list) {
    return new Promise(resolve => {
      let i = 0;
      const slice = () => {
        const t0 = Date.now();
        while (i < list.length && Date.now() - t0 < WARM_SLICE_MS) {
          for (let k = 0; k < 250 && i < list.length; k++, i++) {
            const it = list[i];
            if (it && it._n === undefined) it._n = norm(it.name || it.title);
          }
        }
        if (i < list.length) setTimeout(slice, 0); else resolve();
      };
      slice();
    });
  }
  function warmSearch() {
    const c = getConfig();
    if (!c) return Promise.resolve();
    const my = gen;
    const still = () => my === gen && getConfig() === c;
    return ['live', 'movies', 'series'].reduce((p, kind) => p.then(() => {
      if (!still()) return null;
      return quiet().then(() => (still() ? getAll(kind) : null)).then(list => (list && still() ? normInSlices(list) : null), () => null);
    }), Promise.resolve());
  }
  function scheduleWarm() {
    if (warmTimer || warmGen === gen) return;
    warmGen = gen;
    warmTimer = setTimeout(() => { warmTimer = null; warmSearch(); }, WARM_DELAY);
  }

  // Fold case, Arabic letter variants, diacritics and tatweel, so "اخبار" also finds "أخبارُ".
  // Punctuation becomes a space so "S01-E02" and "news|hd" split into words.
  function norm(str) {
    return String(str || '').toLowerCase()
      .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, '')
      .replace(/[\u0623\u0625\u0622\u0671]/g, '\u0627')
      .replace(/\u0629/g, '\u0647')
      .replace(/\u0649/g, '\u064A')
      .replace(/[\u060C\u061B\u061F.,;:!?|\/\\()\[\]{}<>"'`~@#$%^&*+=_\-\u2013\u2014]+/g, ' ')
      .replace(/\s+/g, ' ').trim();
  }

  // 0 = the name starts with the query, 1 = every word matches a whole word or a word start,
  // 2 = the words are only found inside other words. Lower ranks first, then shorter names.
  function rank(n, q, words) {
    if (n.indexOf(q) === 0) return 0;
    const padded = ' ' + n;
    for (let i = 0; i < words.length; i++) if (padded.indexOf(' ' + words[i]) < 0) return 2;
    return 1;
  }

  // Lock names of a kind's categories, so a PIN-locked category never leaks into search.
  function lockedCats(kind) {
    const c = getConfig();
    if (!c || !window.Settings || !Settings.catLocked) return Promise.resolve(null);
    return getCategories(kind).then(cats => {
      const out = {};
      cats.forEach(x => { if (Settings.catLocked(x.category_name)) out[String(x.category_id)] = true; });
      return out;
    }).catch(() => null);
  }

  // One kind: { items (best first, up to `max`), total }. Every word of the query must match (AND).
  function searchKind(kind, q, max) {
    const n = norm(q);
    const words = n.split(' ').filter(Boolean);
    if (!words.length) return Promise.resolve({ items: [], total: 0 });
    return Promise.all([getAll(kind), lockedCats(kind)]).then(r => {
      const list = r[0], locked = r[1];
      const hits = [];
      for (let i = 0; i < list.length; i++) {
        const it = list[i];
        if (it._n === undefined) it._n = norm(it.name || it.title); // normalise once per item
        const s = it._n;
        let ok = true;
        for (let w = 0; w < words.length; w++) if (s.indexOf(words[w]) < 0) { ok = false; break; }
        if (!ok) continue;
        if (locked && locked[String(it.category_id != null ? it.category_id : it.group)]) continue;
        hits.push({ it: it, r: rank(s, n, words) });
      }
      hits.sort((a, b) => a.r - b.r || a.it._n.length - b.it._n.length);
      return { items: hits.slice(0, max || 300).map(h => h.it), total: hits.length };
    });
  }

  function search(q) {
    const kinds = ['live', 'movies', 'series'];
    return Promise.all(kinds.map(k => searchKind(k, q, 60).catch(() => ({ items: [], total: 0 })))).then(lists => {
      const out = {};
      kinds.forEach((k, i) => { out[k] = lists[i].items; });
      return out;
    });
  }

  // ---------- TV guide: now / next for one channel ----------
  const epgCache = {};
  function b64(str) { try { return decodeURIComponent(escape(atob(str))); } catch (e) { return str || ''; } }
  // Providers often stamp the guide in their own timezone. The setting is minutes to add.
  function epgOffsetMs() {
    try {
      if (typeof Settings !== 'undefined' && Settings.get) {
        const n = Number(Settings.get('epgOffset')) || 0;
        if (n) return n * 60000;
      }
    } catch (e) {}
    return 0;
  }
  function withEpgOffset(e) {
    const off = epgOffsetMs();
    if (!off) return e;
    return {
      title: e.title, desc: e.desc, startStr: e.startStr,
      start: e.start + off, end: e.end + off, startRaw: e.start,
      archive: e.archive, now: e.now
    };
  }

  // ---- XMLTV guide (Settings: "EPG source URL"). Blank = the provider's own guide. ----
  // The guide is one big file: it is fetched once, cut down to the programmes around now, and kept for half an hour.
  // A guide that cannot be loaded is not asked for again for five minutes, and the provider's guide is used instead.
  const GUIDE_TTL = 30 * 60 * 1000, GUIDE_FAIL_TTL = 5 * 60 * 1000;
  let guide = null; // { url, t, ok, p }
  function epgSource() {
    try { return (window.Settings && Settings.get && String(Settings.get('epgUrl') || '').trim()) || ''; } catch (e) { return ''; }
  }
  function xmlText(s) {
    return String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (m, t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'))
      .replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (m, e) => {
        e = e.toLowerCase();
        if (e === 'amp') return '&'; if (e === 'lt') return '<'; if (e === 'gt') return '>'; if (e === 'quot') return '"'; if (e === 'apos') return "'";
        const n = e.charAt(1) === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        try { return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ''; } catch (err) { return ''; }
      }).trim();
  }
  // "20270115080000 +0300" -> ms since the epoch (no offset means UTC, as XMLTV says)
  function xmltvTime(s) {
    const m = String(s || '').match(/^\s*(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?\s*(?:([+-])(\d{2}):?(\d{2}))?/);
    if (!m) return 0;
    let t = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], m[6] ? +m[6] : 0);
    if (m[7]) t -= (m[7] === '-' ? -1 : 1) * ((+m[8]) * 60 + (+m[9])) * 60000;
    return t;
  }
  // The guide is read piece by piece as it downloads: each complete <programme> is kept only if it is near now,
  // so the whole file (often 50 MB+) is never held as one string, and the page gets a turn between pieces.
  // Parsing a 12 MB guide in one go blocked the TV for ~1 s (a 50 MB guide: ~4 s).
  function xmltvReader() {
    const now = Date.now();
    const from = now - 3600000, to = now + 36 * 3600000;
    const idx = {};
    let n = 0, buf = '';
    // a kept title would otherwise point into the piece of the file it was cut from and keep that piece alive
    const own = (s) => (' ' + s).slice(1);
    function one(at, body) {
      const a = at.match(/\bstart\s*=\s*"([^"]*)"/), z = at.match(/\bstop\s*=\s*"([^"]*)"/), ch = at.match(/\bchannel\s*=\s*"([^"]*)"/);
      if (!a || !z || !ch) return;
      const start = xmltvTime(a[1]), end = xmltvTime(z[1]);
      if (!start || !end || end <= from || start >= to) return;
      const t = body.match(/<title\b[^>]*>([\s\S]*?)<\/title>/);
      const d = body.match(/<desc\b[^>]*>([\s\S]*?)<\/desc>/);
      const title = t ? xmlText(t[1]) : '';
      if (!title) return;
      const key = own(xmlText(ch[1]).toLowerCase());
      // no startStr: replay links need the provider's own clock text, which an XMLTV file (any time zone) cannot give
      (idx[key] || (idx[key] = [])).push({ title: own(title), desc: d ? own(xmlText(d[1])) : '', start, end, startStr: '' });
      n++;
    }
    return {
      push(chunk) {
        buf += chunk;
        let pos = 0;
        for (;;) {
          let s = buf.indexOf('<programme', pos);
          if (s < 0) { pos = Math.max(pos, buf.length - 10); break; } // keep a tail: the tag may be cut in two
          const c = buf.charAt(s + 10);
          if (c && /\w/.test(c)) { pos = s + 10; continue; } // <programmes is not a programme (same as the old \b)
          const gt = buf.indexOf('>', s + 10);
          if (gt < 0) { pos = s; break; }
          const close = buf.indexOf('</programme>', gt + 1);
          if (close < 0) { pos = s; break; }
          one(buf.substring(s + 10, gt), buf.substring(gt + 1, close));
          pos = close + 12;
        }
        buf = buf.slice(pos);
      },
      end() {
        buf = '';
        Object.keys(idx).forEach(k => { idx[k].sort((x, y) => x.start - y.start); });
        return n ? idx : null;
      }
    };
  }
  function parseXmltv(text) {
    const r = xmltvReader();
    r.push(String(text || ''));
    return r.end();
  }
  function readGuide(url) {
    return withTimeout(fetch(url), 60000).then(res => {
      if (!res.ok) throw new Error(tr('Server error {code}', { code: res.status }));
      if (!res.body || !res.body.getReader || typeof TextDecoder === 'undefined') return res.text().then(parseXmltv);
      const reader = res.body.getReader();
      const dec = new TextDecoder('utf-8');
      const xr = xmltvReader();
      let since = Date.now();
      // a fast network hands over pieces back to back: let keys and painting run between them
      const breathe = () => {
        if (Date.now() - since < 40) return Promise.resolve();
        return new Promise(resolve => setTimeout(resolve, 0)).then(() => { since = Date.now(); });
      };
      const PIECE = 131072; // a big piece is read in parts of this many characters
      const feed = (s, i) => {
        if (i >= s.length) return Promise.resolve();
        xr.push(s.substring(i, i + PIECE));
        return breathe().then(() => feed(s, i + PIECE));
      };
      const step = () => reader.read().then(r => {
        if (r.done) { xr.push(dec.decode()); return xr.end(); }
        return feed(dec.decode(r.value, { stream: true }), 0).then(step);
      });
      return step().catch(e => { try { reader.cancel(); } catch (x) {} throw e; });
    });
  }
  function getGuide(url) {
    if (guide && guide.url === url && Date.now() - guide.t < (guide.ok === false ? GUIDE_FAIL_TTL : GUIDE_TTL)) return guide.p;
    const g = { url, t: Date.now(), ok: null, p: null };
    g.p = readGuide(url).then(idx => {
      g.ok = !!idx;
      return idx;
    }).catch(() => { g.ok = false; return null; });
    guide = g;
    return g.p;
  }
  // the XMLTV channel id of a channel: the provider's epg_channel_id, or the playlist's tvg-id
  function epgChannelId(streamId, item) {
    if (item) { const id = item.epg_channel_id || item.tvg || ''; if (id || item.url || !streamId) return Promise.resolve(String(id)); }
    return getAll('live').then(list => {
      for (let i = 0; i < list.length; i++) if (String(list[i].stream_id) === String(streamId)) return String(list[i].epg_channel_id || '');
      return '';
    }).catch(() => '');
  }
  function xmltvNowNext(url, streamId, item) {
    return Promise.all([epgChannelId(streamId, item), getGuide(url)]).then(r => {
      const id = r[0].toLowerCase(), idx = r[1];
      if (!id || !idx || !idx[id]) return [];
      const now = Date.now();
      return idx[id].filter(e => e.end > now).slice(0, 2);
    });
  }
  function providerEpg(streamId) {
    return xtreamGet('get_short_epg', `&stream_id=${encodeURIComponent(streamId)}&limit=2`).then(r => {
      const list = (r && r.epg_listings) || [];
      return list.map(e => withEpgOffset({
        title: b64(e.title), desc: b64(e.description),
        start: Number(e.start_timestamp) * 1000, end: Number(e.stop_timestamp || e.end_timestamp) * 1000,
        startStr: String(e.start || '')
      })).filter(e => e.title && e.start && e.end);
    });
  }
  // now and next for one channel. item = the channel row (needed for M3U channels, which have no stream_id).
  function getShortEpg(streamId, item) {
    const c = getConfig();
    const src = epgSource();
    const id = streamId || (item && item.url) || '';
    if (!c || !id || (c.type !== 'xtream' && !src)) return Promise.resolve([]);
    const key = src + '|' + id + '|' + epgOffsetMs();
    const hit = epgCache[key];
    if (hit && Date.now() - hit.t < 120000) return hit.p;
    const provider = () => (c.type === 'xtream' && streamId ? providerEpg(streamId) : Promise.resolve([]));
    const p = (src ? xmltvNowNext(src, streamId, item).then(l => (l.length ? l.map(withEpgOffset) : provider())) : provider()).catch(() => []);
    epgCache[key] = { t: Date.now(), p };
    return p;
  }

  // Past and current programmes of one channel, for catch-up. archive = the provider kept a recording.
  function getArchiveGuide(streamId) {
    const c = getConfig();
    if (!c || c.type !== 'xtream' || !streamId) return Promise.resolve([]);
    return xtreamGet('get_simple_data_table', `&stream_id=${encodeURIComponent(streamId)}`).then(r => {
      const list = (r && r.epg_listings) || [];
      return list.map(e => withEpgOffset({
        title: b64(e.title), desc: b64(e.description),
        start: Number(e.start_timestamp) * 1000, end: Number(e.stop_timestamp || e.end_timestamp) * 1000,
        startStr: String(e.start || ''),
        archive: Number(e.has_archive) === 1, now: Number(e.now_playing) === 1
      })).filter(e => e.title && e.start && e.end);
    }).catch(() => []);
  }

  // Xtream replay links. The stamp is the provider's own clock, so use its start text when it sent one.
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function timeshiftStamp(prog) {
    const m = String(prog.startStr || '').match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
    if (m) return m[1] + '-' + m[2] + '-' + m[3] + ':' + m[4] + '-' + m[5];
    // startRaw is the provider clock; start may already include the viewer's time offset
    const d = new Date(prog.startRaw != null ? prog.startRaw : prog.start);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ':' + pad2(d.getHours()) + '-' + pad2(d.getMinutes());
  }
  // First link is tried first; the rest are tried one by one if it fails.
  function catchupUrls(item, prog) {
    const c = getConfig();
    if (!c || c.type !== 'xtream' || !item || !item.stream_id || !prog) return null;
    const mins = Math.max(1, Math.ceil((prog.end - prog.start) / 60000));
    const u = encodeURIComponent(c.user), p = encodeURIComponent(c.pass);
    const stamp = timeshiftStamp(prog);
    const ext = liveExt(c), alt = ext === 'm3u8' ? 'ts' : 'm3u8';
    const base = `${c.server}/timeshift/${u}/${p}/${mins}/${stamp}/${item.stream_id}`;
    return [
      base + '.' + ext,
      base + '.' + alt,
      `${c.server}/streaming/timeshift.php?username=${u}&password=${p}&stream=${encodeURIComponent(item.stream_id)}&start=${stamp}&duration=${mins}`
    ];
  }
  function hasArchive(item) { return !!item && Number(item.tv_archive) === 1; }

  // small saved settings (picture mode, subtitle style, chosen languages) and learned intros
  function pref(key, value) {
    if (value === undefined) return load('pref_' + key);
    store('pref_' + key, value);
    return value;
  }
  function getIntro(sid) { const m = load('intro') || {}; return m[sid] || null; }
  function setIntro(sid, range) {
    const m = load('intro') || {};
    m[sid] = range;
    const keys = Object.keys(m);
    if (keys.length > 200) delete m[keys[0]];
    store('intro', m);
  }

  // movie details (plot, genre, rating...), cached per title
  const vodInfoCache = {};
  function getVodInfoCached(id) {
    if (!vodInfoCache[id]) {
      // a failed lookup is not kept: the next visit asks again
      const p = getVodInfo(id).catch(() => null).then(v => { if (!v && vodInfoCache[id] === p) delete vodInfoCache[id]; return v; });
      vodInfoCache[id] = p;
    }
    return vodInfoCache[id];
  }

  // A new login must not keep the previous provider's search list, guide, or film details.
  function clearSessionCaches() {
    clearLists();
    Object.keys(allCache).forEach(k => { delete allCache[k]; });
    Object.keys(epgCache).forEach(k => { delete epgCache[k]; });
    Object.keys(vodInfoCache).forEach(k => { delete vodInfoCache[k]; });
  }

  // ---------- recently watched movies and series ----------
  // One short list per kind: the title, newest first. A series is kept as the series, not as an episode.
  // Old builds may have stored one row per episode; fold those into one series entry on read.
  function collapseWatchedSeries(list) {
    const byKey = {}, order = [];
    let changed = false;
    (list || []).forEach(w => {
      let key = w.key, entry = w;
      const sid = w.series_id != null && w.series_id !== '' ? w.series_id : (w.sid != null && w.sid !== '' ? w.sid : null);
      if (sid != null) {
        key = 's' + sid;
        entry = { key: key, series_id: sid, name: w.name || w.seriesName || w.sname || '', cover: w.cover || w.seriesCover || w.icon || '' };
        if (w.key !== key) changed = true;
      } else if (w.url && /\/series\//i.test(w.url)) {
        const nm = String(w.name || '').split(/\s*[·|]\s*/)[0].trim() || w.name || '';
        key = 'n:' + String(nm).toLowerCase();
        entry = { key: key, name: nm, cover: w.cover || w.icon || '' };
        changed = true;
      }
      if (!byKey[key]) { byKey[key] = entry; order.push(key); }
      else changed = true;
    });
    return { list: order.map(k => byKey[k]), changed: changed };
  }
  function getWatched(kind) {
    const raw = load('watched_' + kind) || [];
    if (kind !== 'series') return raw;
    const migrated = collapseWatchedSeries(raw);
    if (migrated.changed) store('watched_series', migrated.list);
    return migrated.list;
  }
  function addWatched(kind, entry) {
    const list = getWatched(kind).filter(w => w.key !== entry.key);
    list.unshift(entry);
    store('watched_' + kind, list.slice(0, 20));
  }

  // ---------- recently watched channels ----------
  function getRecent() { return load('recent') || []; }
  function addRecent(item) {
    const list = getRecent().filter(r => r.key !== item.key);
    list.unshift(item);
    store('recent', list.slice(0, 20));
  }

  // Watch progress ("continue watching"): { [url]: { url, name, icon, kind, t, d, ts, sid?, sname?, sn?, epn?, scover? } }
  const MAX_PROGRESS = 60;
  function progressMap() { return load('prog') || {}; }
  function getProgress(url) { return progressMap()[url] || null; }

  // Fill series fields on old rows that only saved "Title · S2:E5 …" in the name.
  function normalizeProgress(e) {
    if (!e || typeof e !== 'object') return e;
    const out = Object.assign({}, e);
    const parts = String(out.name || '').split(/\s*[·|]\s*/);
    if ((out.sid == null || out.sid === '') && parts.length >= 2) {
      const ep = parts[1].match(/S\s*(\d+)\s*[:\s]*E\s*(\d+)/i) || parts[1].match(/م\s*(\d+)\s*[:\s]*ح\s*(\d+)/i);
      if (ep) {
        if (!out.sname) out.sname = parts[0].trim();
        if (out.sn == null || out.sn === '') out.sn = ep[1];
        if (out.epn == null || out.epn === '') out.epn = ep[2];
      }
    }
    if (!out.kind && /\/series\//i.test(out.url || '')) out.kind = 'series';
    if (!out.sname && out.kind === 'series' && parts[0]) out.sname = parts[0].trim();
    return out;
  }

  // Group key: one card per series (by id, else by series name), one card per movie/url.
  function progressGroupKey(e) {
    e = normalizeProgress(e);
    const seriesLike = e.kind === 'series' || (e.sid != null && e.sid !== '') || /\/series\//i.test(e.url || '');
    if (!seriesLike) return 'u:' + e.url;
    if (e.sid != null && e.sid !== '') return 's:' + e.sid;
    if (e.sname) return 'n:' + String(e.sname).toLowerCase().trim();
    return 'u:' + e.url;
  }

  function saveProgress(entry) {
    const m = progressMap();
    entry = normalizeProgress(entry);
    entry.ts = Date.now();
    m[entry.url] = entry;
    const keys = Object.keys(m);
    if (keys.length > MAX_PROGRESS) {
      keys.sort((a, b) => m[a].ts - m[b].ts).slice(0, keys.length - MAX_PROGRESS).forEach(k => { delete m[k]; });
    }
    store('prog', m);
  }
  function removeProgress(url) {
    const m = progressMap();
    if (m[url]) { delete m[url]; store('prog', m); }
  }
  function listProgress(kind) {
    const m = progressMap();
    return Object.keys(m).map(k => normalizeProgress(m[k])).filter(e => !kind || e.kind === kind).sort((a, b) => (b.ts || 0) - (a.ts || 0));
  }
  // Same list, but every series is one row: the latest episode watched.
  function listProgressCollapsed(kind) {
    const seen = {}, out = [];
    listProgress(kind).forEach(e => {
      const k = progressGroupKey(e);
      if (seen[k]) return;
      seen[k] = true;
      out.push(e);
    });
    return out;
  }

  // ---------- removing one history entry ----------
  // Continue Watching: every saved episode of that series (or that one film) goes
  function removeProgressGroup(e) {
    if (!e) return;
    const k = progressGroupKey(e);
    const m = progressMap();
    let changed = false;
    Object.keys(m).forEach(u => { if (progressGroupKey(m[u]) === k) { delete m[u]; changed = true; } });
    if (changed) store('prog', m);
  }
  // Recently Watched: the entry with that key, series id or address
  function removeWatched(kind, e) {
    if (!e) return;
    const sid = e.series_id != null && e.series_id !== '' ? String(e.series_id) : (e.sid != null && e.sid !== '' ? String(e.sid) : null);
    const url = e.url || null;
    const list = getWatched(kind).filter(w => !(
      (e.key != null && w.key === e.key) ||
      (sid != null && w.series_id != null && String(w.series_id) === sid) ||
      (url && (w.url === url || streamUrl(w, 'movies') === url))));
    store('watched_' + kind, list);
  }
  // live Recently watched
  function removeRecent(key) { store('recent', getRecent().filter(r => r.key !== key)); }

  function getFavs() { return load('favs') || []; }
  function toggleFav(item) {
    const favs = getFavs();
    const idx = favs.findIndex(f => f.key === item.key);
    if (idx >= 0) favs.splice(idx, 1); else favs.push(item);
    store('favs', favs);
    return idx < 0;
  }
  function isFav(key) { return getFavs().some(f => f.key === key); }

  // The provider returns 409 to the TV browser. A service on the TV refetches
  // the stream with a player identity and serves it on 127.0.0.1.
  let proxyPort = 0;
  let proxyToken = '';
  let proxyHost = '';
  let proxyError = '';
  let proxyBridge = null;
  let proxyWait = null;
  let hostWait = null;
  function isProxied(url) {
    return /^http:\/\/[^/]+\/(list\.m3u8|seg\.[a-z0-9]{2,5})\?u=/.test(url || '');
  }
  function probeProxy(port, host) {
    return new Promise(resolve => {
      if (!window.XMLHttpRequest) { resolve(0); return; }
      const x = new XMLHttpRequest();
      let done = false;
      const finish = (ok) => { if (done) return; done = true; resolve(ok ? port : 0); };
      const key = proxyToken ? ('?k=' + encodeURIComponent(proxyToken)) : '';
      x.open('GET', 'http://' + (host || '127.0.0.1') + ':' + port + '/' + key, true);
      x.timeout = 1200;
      x.onload = () => finish(x.status !== 403);
      x.onerror = () => finish(false);
      x.ontimeout = () => finish(false);
      try { x.send(); } catch (e) { finish(false); }
    });
  }
  function ensureProxy() {
    if (proxyPort && (proxyToken || !window.PalmServiceBridge)) return Promise.resolve(proxyPort);
    if (proxyWait) return proxyWait;
    proxyWait = new Promise(resolve => {
      const finish = (port) => {
        if (port && (proxyToken || !window.PalmServiceBridge)) proxyPort = port;
        else proxyWait = null;
        resolve(proxyPort || 0);
      };
      const askBus = () => {
        if (!window.PalmServiceBridge) { probeProxy(18491).then(finish); return; }
        // a retry after a failure must not leave the old subscription open
        try { if (proxyBridge && proxyBridge.cancel) proxyBridge.cancel(); } catch (e) {}
        proxyBridge = new PalmServiceBridge();
        const timer = setTimeout(() => { probeProxy(18491).then(finish); }, 4000);
        proxyBridge.onservicecallback = (raw) => {
          let msg = {};
          try { msg = JSON.parse(raw); } catch (e) { msg = {}; }
          if (msg.port && msg.token) {
            clearTimeout(timer);
            proxyToken = String(msg.token);
            finish(msg.port);
            return;
          }
          if (msg.returnValue === false || msg.errorText || (msg.port && !msg.token)) {
            proxyError = msg.errorText || (msg.port ? 'proxy token missing' : 'proxy failed');
            clearTimeout(timer);
            probeProxy(18491).then(finish);
          }
        };
        try {
          // This TV's bus rejects service names that contain '-'.
          // alive returns the port and the per-install token. The token is not
          // sent to anything off this TV; every later helper request carries it.
          proxyBridge.call('luna://com.amrkz.kayaniptv.proxy/alive', '{"subscribe":true}');
        } catch (e) {
          proxyError = String(e && e.message || e);
          clearTimeout(timer);
          probeProxy(18491).then(finish);
        }
      };
      askBus();
    });
    return proxyWait;
  }
  // The media pipeline plays from the TV's LAN address. 127.0.0.1 often never starts.
  // Only a lookup that found an address is kept, and only for a minute: the TV can change its address
  // (Wi-Fi roaming, a new DHCP lease), and a lookup that timed out must not pin loopback for the whole session.
  const HOST_TTL = 60000, HOST_FAIL_TTL = 15000;
  let hostAt = 0, hostFailAt = 0;
  function ensureHost() {
    if (!window.PalmServiceBridge) return Promise.resolve('');
    const now = Date.now();
    if (proxyHost && now - hostAt < HOST_TTL) return Promise.resolve(proxyHost);
    if (hostWait) return hostWait;
    if (hostFailAt && now - hostFailAt < HOST_FAIL_TTL) return Promise.resolve(proxyHost);
    hostWait = new Promise(resolve => {
      const finish = (ip) => {
        hostWait = null;
        if (ip) { proxyHost = ip; hostAt = Date.now(); hostFailAt = 0; }
        else hostFailAt = Date.now();
        resolve(proxyHost);
      };
      const ask = (uri, next) => {
        let settled = false;
        const bridge = new PalmServiceBridge();
        const done = (ip) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          try { if (bridge.cancel) bridge.cancel(); } catch (e) {}
          if (ip) finish(ip);
          else if (next) next();
          else finish('');
        };
        const timer = setTimeout(() => done(''), 2000);
        bridge.onservicecallback = (raw) => {
          let msg = {};
          try { msg = JSON.parse(raw); } catch (e) { msg = {}; }
          const wifi = msg.wifi || msg.wifiInfo || {};
          const wired = msg.wired || msg.wiredInfo || {};
          const ip = (wifi.state === 'connected' && wifi.ipAddress) || (wired.state === 'connected' && wired.ipAddress) || wifi.ipAddress || wired.ipAddress || msg.ipAddress || '';
          if (ip && ip !== '0.0.0.0') done(ip);
          else if (msg.returnValue === false || msg.errorText) done('');
        };
        try { bridge.call(uri, '{}'); }
        catch (e) { done(''); }
      };
      ask('luna://com.webos.service.connectionmanager/getStatus', () => {
        ask('luna://com.palm.connectionmanager/getStatus', null);
      });
    });
    return hostWait;
  }
  // A proxy bound to loopback only refuses the LAN address, and the TV player
  // then stays black with no error. Use the LAN address only after it answers.
  // Only success is cached (for a minute); an address that stops answering is forgotten, so the next play looks it up again.
  let lanOkKey = '', lanOkAt = 0;
  function lanHost(ip, port) {
    if (!ip || !port) return Promise.resolve('127.0.0.1');
    const key = ip + ':' + port;
    if (lanOkKey === key && Date.now() - lanOkAt < HOST_TTL) return Promise.resolve(ip);
    return probeProxy(port, ip).then(ok => {
      if (ok) { lanOkKey = key; lanOkAt = Date.now(); return ip; }
      lanOkKey = ''; proxyHost = ''; hostAt = 0; hostFailAt = 0;
      return '127.0.0.1';
    });
  }
  // The address and the LAN probe are refreshed in the background before they expire, so a channel opened after a pause
  // does not wait for a bus lookup (up to 2 s) and a probe (up to 1.2 s) first. Also when the app comes back to the front.
  const HOST_REFRESH = 20000;
  let refreshTimer = null;
  function refreshHost(force) {
    if (!window.PalmServiceBridge || !proxyPort || hostWait) return;
    const now = Date.now();
    if (!force && proxyHost && now - hostAt < HOST_TTL - 25000) return; // still fresh for a while
    if (proxyHost) hostAt = 0; // look again; a play meanwhile shares this lookup, and a failed lookup keeps the old address
    ensureHost().then(ip => {
      if (ip && lanOkKey === ip + ':' + proxyPort) lanOkAt = 0; // probe again too
      return lanHost(ip, proxyPort);
    }).catch(() => {});
  }
  function armHostRefresh() {
    if (refreshTimer || !window.PalmServiceBridge) return;
    const tick = () => { refreshTimer = setTimeout(tick, HOST_REFRESH); refreshHost(false); };
    refreshTimer = setTimeout(tick, HOST_REFRESH);
    try {
      if (typeof document !== 'undefined' && document.addEventListener) {
        document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshHost(true); });
      }
    } catch (e) {}
  }
  function proxyUrl(url, lan) {
    armHostRefresh();
    const retarget = (proxied) => {
      if (!lan || !proxied) return Promise.resolve(proxied);
      const m = proxied.match(/^http:\/\/[^/:]+:(\d+)\//);
      if (!m) return Promise.resolve(proxied);
      return ensureHost()
        .then(ip => lanHost(ip, +m[1]))
        .then(host => proxied.replace(/^http:\/\/[^/:]+/, 'http://' + host));
    };
    if (!url) return Promise.resolve(url);
    if (isProxied(url)) return retarget(url);
    const ready = lan ? Promise.all([ensureProxy(), ensureHost()]) : Promise.all([ensureProxy(), Promise.resolve('')]);
    return ready.then(both => {
      const port = both[0];
      if (!port) return url;
      return (lan ? lanHost(both[1], port) : Promise.resolve('127.0.0.1')).then(host => {
        // The TV player picks its demuxer from the file name in the address, so a movie keeps its own
        // extension (seg.mkv, seg.avi...). seg.bin is a name it does not know, and the picture never starts.
        const vid = /\.(mp4|m4v|mkv|avi|mov|webm|mpg|mpeg|wmv|flv|3gp)(?:\?|$)/i.exec(url);
        const path = /\.m3u8(\?|$)/i.test(url) ? 'list.m3u8'
          : /\.ts(\?|$)/i.test(url) || /timeshift\.php/i.test(url) ? 'seg.ts'
          : vid ? 'seg.' + vid[1].toLowerCase()
          : /\.m4s(\?|$)/i.test(url) ? 'seg.m4s'
          : 'seg.bin';
        return 'http://' + host + ':' + port + '/' + path + '?u=' + encodeURIComponent(url) + (proxyToken ? '&k=' + encodeURIComponent(proxyToken) : '');
      });
    });
  }
  // Pictures go through the helper on the TV, which keeps a copy on disk and shrinks TMDB posters.
  // Until the helper has answered once (or if it never does), the picture loads from its own address.
  // w = the width wanted; the helper only changes pictures from TMDB.
  function imgUrl(src, w) {
    if (!src || !proxyPort || !proxyToken || !/^https?:\/\//i.test(src)) return src;
    if (/^http:\/\/(127\.0\.0\.1|localhost)[:\/]/i.test(src)) return src;
    return 'http://127.0.0.1:' + proxyPort + '/img?w=' + (w || 342) + '&k=' + encodeURIComponent(proxyToken) + '&u=' + encodeURIComponent(src);
  }
  // Card pictures wait for the helper a moment at startup (at most ms): before it answers, a picture loads from its
  // own address, and once it answers the same picture was asked for again through the helper (two downloads).
  function imgReady(ms) {
    if (!window.PalmServiceBridge || (proxyPort && proxyToken)) return Promise.resolve();
    return new Promise(resolve => {
      const t = setTimeout(resolve, ms);
      ensureProxy().then(() => { clearTimeout(t); resolve(); }, () => { clearTimeout(t); resolve(); });
    });
  }
  ensureProxy();

  return { warmSearch, imgReady, forgetLogin, categoryName, removeProgressGroup, removeWatched, removeRecent, getWatched, addWatched, imgUrl, clearLists, norm, getAll, search, searchKind, getShortEpg, getArchiveGuide, catchupUrls, hasArchive, pref, getIntro, setIntro, getVodInfoCached, getRecent, addRecent, progressMap, getProgress, saveProgress, removeProgress, listProgress, listProgressCollapsed, parseServer, getLast, liveAltUrl, xtreamLogin, m3uLogin, ensureLoaded, getConfig, clearConfig, getCategories, getStreams, streamUrl, getSeriesInfo, getVodInfo, getFavs, toggleFav, isFav, proxyUrl, get proxyPort() { return proxyPort; }, get proxyToken() { return proxyToken; }, get proxyError() { return proxyError; } };
})();
window.API = API;
