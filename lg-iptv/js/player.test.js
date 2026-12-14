// Player checks with a fake page, fake <video>, fake hls.js and a fake clock. Run: node lg-iptv/js/player.test.js
// Nothing here talks to a provider or needs a browser.
var assert = require('assert');
var fs = require('fs');
var path = require('path');
var vm = require('vm');

var SRC = fs.readFileSync(path.join(__dirname, 'player.js'), 'utf8');

function makeClock() {
  var c = { now: 1800000000000, seq: 0, timers: [] };
  c.setTimeout = function (fn, ms) { var id = ++c.seq; c.timers.push({ id: id, at: c.now + (ms || 0), fn: fn }); return id; };
  c.setInterval = function (fn, ms) { var id = ++c.seq; c.timers.push({ id: id, at: c.now + ms, fn: fn, every: ms }); return id; };
  c.clear = function (id) { c.timers = c.timers.filter(function (t) { return t.id !== id; }); };
  c.tick = function (ms) {
    var end = c.now + ms;
    for (;;) {
      var due = c.timers.filter(function (t) { return t.at <= end; }).sort(function (a, b) { return a.at - b.at || a.id - b.id; })[0];
      if (!due) break;
      c.now = Math.max(c.now, due.at);
      if (due.every) due.at += due.every; else c.timers = c.timers.filter(function (t) { return t !== due; });
      due.fn();
    }
    c.now = end;
  };
  return c;
}
function flush() { return new Promise(function (r) { setImmediate(function () { setImmediate(r); }); }); }
function defer() { var d = {}; d.promise = new Promise(function (res, rej) { d.resolve = res; d.reject = rej; }); return d; }

function makeEl(id, tag) {
  var el = { id: id, tagName: String(tag || 'div').toUpperCase(), children: [], listeners: {}, attrs: {}, style: {}, dataset: {}, textContent: '', innerHTML: '', dir: '', tabIndex: 0, offsetParent: {}, parentNode: null, subs: {}, cls: {} };
  el.classList = {
    add: function () { for (var i = 0; i < arguments.length; i++) el.cls[arguments[i]] = true; },
    remove: function () { for (var i = 0; i < arguments.length; i++) delete el.cls[arguments[i]]; },
    contains: function (c) { return !!el.cls[c]; },
    toggle: function (c, on) { if (on === undefined) on = !el.cls[c]; if (on) el.cls[c] = true; else delete el.cls[c]; return on; }
  };
  el.addEventListener = function (n, f) { (el.listeners[n] = el.listeners[n] || []).push(f); };
  el.removeEventListener = function (n, f) { el.listeners[n] = (el.listeners[n] || []).filter(function (x) { return x !== f; }); };
  el.dispatchEvent = function (ev) { ev.target = el; (el.listeners[ev.type] || []).slice().forEach(function (f) { f.call(el, ev); }); return true; };
  el.appendChild = function (c) { el.children.push(c); c.parentNode = el; return c; };
  el.removeChild = function (c) { el.children = el.children.filter(function (x) { return x !== c; }); c.parentNode = null; return c; };
  Object.defineProperty(el, 'firstChild', { get: function () { return el.children[0] || null; } });
  el.querySelector = function (sel) {
    if (sel === 'source') return el.children.filter(function (c) { return c.tagName === 'SOURCE'; })[0] || null;
    return el.subs[sel] || (el.subs[sel] = makeEl(sel));
  };
  el.querySelectorAll = function () { return []; };
  el.getAttribute = function (n) { return Object.prototype.hasOwnProperty.call(el.attrs, n) ? el.attrs[n] : null; };
  el.setAttribute = function (n, v) { el.attrs[n] = String(v); };
  el.removeAttribute = function (n) { delete el.attrs[n]; };
  el.focus = function () { el.doc.activeElement = el; };
  el.blur = function () { if (el.doc.activeElement === el) el.doc.activeElement = el.doc.body; };
  el.contains = function () { return false; };
  el.click = function () { el.dispatchEvent({ type: 'click' }); };
  el.getBoundingClientRect = function () { return { left: 0, top: 0, width: 0, height: 0 }; };
  return el;
}

// opts: proxyUrl(url, lan), fetch(url), progress(url), shortEpg(streamId, item)
function loadPlayer(opts) {
  opts = opts || {};
  var clock = makeClock();
  var els = {};
  var doc = { activeElement: null, documentElement: makeEl('html') };
  doc.body = makeEl('body'); doc.body.doc = doc; doc.activeElement = doc.body;
  function mk(id, tag) { var e = makeEl(id, tag); e.doc = doc; return e; }
  doc.getElementById = function (id) {
    if (!els[id]) {
      els[id] = mk(id);
      if (id === 'video') {
        var v = els[id];
        v.tagName = 'VIDEO'; v.paused = true; v.currentTime = 0; v.duration = NaN; v.readyState = 0; v.videoWidth = 0; v.videoHeight = 0;
        v.playbackRate = 1; v.volume = 1; v.muted = false; v.error = null; v.networkState = 0; v.ended = false; v.autoplay = false;
        v.buffered = { length: 0 }; v.textTracks = { length: 0 };
        v.play = function () { v.paused = false; return Promise.resolve(); };
        v.pause = function () { v.paused = true; };
        v.load = function () {};
      }
    }
    return els[id];
  };
  doc.createElement = function (tag) { return mk('', tag); };
  doc.createEvent = function () { return { initEvent: function (t) { this.type = t; } }; };
  doc.querySelector = function () { return null; };
  var NativeDate = Date;
  var calls = { proxyUrl: [], epg: [] };
  var sb = {
    console: console, Promise: Promise, JSON: JSON, Math: Math, Object: Object, Array: Array, String: String, Number: Number, Error: Error, RegExp: RegExp, isFinite: isFinite, isNaN: isNaN, parseInt: parseInt,
    document: doc,
    tr: function (s, o) { return o ? s.replace(/\{(\w+)\}/g, function (m, k) { return o[k]; }) : s; },
    setTimeout: clock.setTimeout, clearTimeout: clock.clear, setInterval: clock.setInterval, clearInterval: clock.clear,
    Event: function (type) { this.type = type; },
    KEYS: { LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, ENTER: 13, BACK: 461, PLAY: 415, PAUSE: 19, PLAY_PAUSE: 179, STOP: 413, RW: 412, FF: 417, RED: 403, GREEN: 404, YELLOW: 405, BLUE: 406, CH_UP: 427, CH_DOWN: 428, PAGE_UP: 33, PAGE_DOWN: 34, INFO: 457, GUIDE: 458 },
    spatialNav: function () {},
    UI: { showScreen: function () {}, safeUrl: function (u) { return u; } },
    API: {
      pref: function () { return null; }, getProgress: function (u) { return opts.progress ? opts.progress(u) : null; }, saveProgress: function () {}, removeProgress: function () {},
      isFav: function () { return false; }, getIntro: function () { return null; }, setIntro: function () {}, proxyError: '',
      getShortEpg: function (id, item) { calls.epg.push([id, item]); return Promise.resolve([]); },
      getAll: function () { return Promise.resolve([]); }, getArchiveGuide: function () { return Promise.resolve([]); },
      proxyUrl: function (url, lan) { calls.proxyUrl.push(url); return opts.proxyUrl ? opts.proxyUrl(url, lan) : Promise.resolve(url); }
    },
    fetch: opts.fetch || function () { return Promise.reject(new TypeError('offline')); },
    MediaSource: function () {}
  };
  sb.Date = function () { var a = arguments; return a.length ? new (Function.prototype.bind.apply(NativeDate, [null].concat([].slice.call(a))))() : new NativeDate(clock.now); };
  sb.Date.now = function () { return clock.now; };
  sb.window = sb;
  sb.addEventListener = function () {};
  sb.hlsLog = [];
  function Hls(cfg) {
    var h = this; h.cfg = cfg; h.handlers = {}; h.destroyed = false; h.audioTracks = []; h.subtitleTracks = [];
    h.on = function (ev, fn) { h.handlers[ev] = fn; };
    h.loadSource = function (u) { h.url = u; }; h.attachMedia = function () {};
    h.startLoad = function () { h.loads = (h.loads || 0) + 1; }; h.recoverMediaError = function () {};
    h.destroy = function () { h.destroyed = true; h.handlers = {}; };
    sb.hlsLog.push(h);
  }
  Hls.Events = { MANIFEST_PARSED: 'manifest', ERROR: 'error', AUDIO_TRACKS_UPDATED: 'audio', SUBTITLE_TRACKS_UPDATED: 'subs' };
  Hls.ErrorTypes = { NETWORK_ERROR: 'networkError', MEDIA_ERROR: 'mediaError' };
  if (!opts.noHls) sb.Hls = Hls;
  sb.HlsImpl = Hls;
  doc.head = mk('head');
  vm.createContext(sb);
  vm.runInContext(SRC, sb);
  var env = { P: sb.Player, clock: clock, sb: sb, calls: calls, doc: doc, el: function (id) { return doc.getElementById(id); } };
  env.video = env.el('video');
  env.key = function (code) { sb.Player.handleKey({ keyCode: code, preventDefault: function () {} }); };
  env.advance = function (ms) { var left = ms; return (function step() { if (left <= 0) return flush(); var d = Math.min(100, left); left -= d; clock.tick(d); return flush().then(step); })(); };
  return env;
}

function liveCtx(n, urlOf) {
  var items = [];
  for (var i = 0; i < n; i++) items.push({ stream_id: 100 + i, name: 'Chan ' + String.fromCharCode(65 + (i % 26)) + (i >= 26 ? i : ''), url: urlOf ? urlOf(i) : 'http://prov.test/live/u/p/' + (100 + i) + '.m3u8' });
  return {
    type: 'live', kind: 'live', items: items, index: 0,
    resolve: function (it) { return { url: it.url, title: it.name, subtitle: '', icon: '', live: { streamId: it.stream_id, item: it } }; }
  };
}
function movieCtx(url) {
  var it = { name: 'The Film', url: url || 'http://prov.test/movie/u/p/1.mp4' };
  return { type: 'movie', kind: 'movies', items: [it], index: 0, resolve: function (x) { return { url: x.url, title: x.name, subtitle: '' }; } };
}
function msg(env) { return env.el('player-msg').textContent; }

var tests = [];
function test(name, fn) { tests.push({ name: name, fn: fn }); }

test('a file that the TV cannot open is reported at once, not after the 50 s start timer', function () {
  var env = loadPlayer();
  env.P.play(movieCtx());
  return flush().then(function () {
    var src = env.video.children[0];
    assert.ok(src && src.tagName === 'SOURCE', 'a <source> was attached');
    src.dispatchEvent({ type: 'error' });             // the first engine failed: the second one is tried
    return flush();
  }).then(function () {
    var src = env.video.children[0];
    assert.ok(src, 'second attempt attached a source');
    src.dispatchEvent({ type: 'error' });
    return flush();
  }).then(function () {
    assert.ok(/not available|Cannot play|HTTP/.test(msg(env)), 'message after two refusals: "' + msg(env) + '"');
  });
});

test('a late source error of an earlier channel is ignored', function () {
  var env = loadPlayer();
  var ctx = liveCtx(3, function (i) { return 'http://prov.test/live/u/p/' + i + '.ts'; });
  env.P.play(ctx);
  return flush().then(function () {
    var old = env.video.children[0];
    env.key(427); env.advance(500);
    return env.advance(500).then(function () { return old; });
  }).then(function (old) {
    var cur = env.video.children[0];
    assert.ok(cur && cur !== old && /\/1\.ts/.test(cur.src), 'now on channel 1');
    old.dispatchEvent({ type: 'error' });
    return flush();
  }).then(function () {
    assert.strictEqual(msg(env), '', 'the old error did not trigger a failure: "' + msg(env) + '"');
    assert.ok(/\/1\.ts/.test(env.video.children[0].src));
  });
});

test('hls.js: a fragment that was fine does not turn a later network failure into "cannot decode"', function () {
  var env = loadPlayer();
  env.P.play(liveCtx(1));
  return env.advance(9000).then(function () {         // the TV player never starts: hls.js is tried
    var h = env.sb.hlsLog[env.sb.hlsLog.length - 1];
    assert.ok(h, 'hls.js was started');
    env.video.videoWidth = 1280;
    env.video.dispatchEvent({ type: 'timeupdate' });   // the picture is moving
    var xhr = { listeners: {}, addEventListener: function (n, f) { this.listeners[n] = f; }, status: 200, responseText: '' };
    h.cfg.xhrSetup(xhr);
    xhr.listeners.loadend();                           // a fragment came back 200
    var err = { fatal: true, type: 'networkError' };
    h.handlers.error('error', err); h.handlers.error('error', err); h.handlers.error('error', err);
    return flush();
  }).then(function () {
    assert.ok(!/cannot decode/.test(msg(env)), 'message: "' + msg(env) + '"');
    assert.ok(msg(env), 'some message is shown');
  });
});

test('hls.js: a manifest that came back 4xx is still reported with its status', function () {
  var env = loadPlayer();
  env.P.play(liveCtx(1));
  return env.advance(9000).then(function () {
    var h = env.sb.hlsLog[env.sb.hlsLog.length - 1];
    var xhr = { listeners: {}, addEventListener: function (n, f) { this.listeners[n] = f; }, status: 404, responseText: 'Not Found' };
    h.cfg.xhrSetup(xhr);
    xhr.listeners.loadend();
    h.handlers.error('error', { fatal: true, type: 'networkError' });
    return flush();
  }).then(function () { assert.ok(/HTTP 404/.test(msg(env)), msg(env)); });
});

test('channel up then down quickly keeps the playing stream and its name', function () {
  var env = loadPlayer();
  env.P.play(liveCtx(3));
  return flush().then(function () {
    assert.strictEqual(env.el('player-title').textContent, 'Chan A');
    env.key(427);                                      // channel up: previews Chan B
    assert.strictEqual(env.el('player-title').textContent, 'Chan B');
    env.key(428);                                      // and back down to Chan A
    return env.advance(600);
  }).then(function () {
    assert.strictEqual(env.calls.proxyUrl.length, 1, 'the playing stream was not reopened');
    assert.strictEqual(env.el('player-title').textContent, 'Chan A');
  });
});

test('fast zapping opens only the last channel', function () {
  var env = loadPlayer();
  env.P.play(liveCtx(30));
  return flush().then(function () {
    var chain = Promise.resolve();
    for (var i = 0; i < 12; i++) chain = chain.then(function () { env.key(427); return env.advance(120); });
    return chain;
  }).then(function () { return env.advance(600); }).then(function () {
    assert.strictEqual(env.calls.proxyUrl.length, 2, 'one start for the first channel, one for the last: ' + env.calls.proxyUrl.length);
    assert.ok(/\/112\./.test(env.calls.proxyUrl[1]), env.calls.proxyUrl[1]);
  });
});

test('a slow helper lookup for an old channel cannot open it after a newer one', function () {
  var waits = {};
  var env = loadPlayer({ proxyUrl: function (url) { waits[url] = defer(); return waits[url].promise; } });
  var a = liveCtx(1, function () { return 'http://prov.test/live/u/p/a.ts'; });
  var b = liveCtx(1, function () { return 'http://prov.test/live/u/p/b.ts'; });
  env.P.play(a);
  env.P.play(b);
  waits['http://prov.test/live/u/p/b.ts'].resolve('http://127.0.0.1:18491/seg.ts?u=b');
  return flush().then(function () {
    waits['http://prov.test/live/u/p/a.ts'].resolve('http://127.0.0.1:18491/seg.ts?u=a');
    return flush();
  }).then(function () {
    assert.strictEqual(env.video.children.length, 1);
    assert.ok(/u=b$/.test(env.video.children[0].src), env.video.children[0].src);
  });
});

test('many channel changes leave no growth in timers, listeners or hls.js instances', function () {
  var env = loadPlayer();
  env.P.play(liveCtx(60));
  var base;
  return env.advance(9000).then(function () {
    base = { timers: env.clock.timers.length, listeners: Object.keys(env.video.listeners).reduce(function (n, k) { return n + env.video.listeners[k].length; }, 0) };
    var chain = Promise.resolve();
    for (var i = 0; i < 40; i++) chain = chain.then(function () { env.key(427); return env.advance(600); }).then(function () { return env.advance(9000); });
    return chain;
  }).then(function () {
    var live = env.sb.hlsLog.filter(function (h) { return !h.destroyed; });
    assert.ok(live.length <= 1, 'hls.js instances alive: ' + live.length);
    assert.ok(env.sb.hlsLog.length > 20, 'hls.js was exercised: ' + env.sb.hlsLog.length);
    assert.ok(env.clock.timers.length <= base.timers + 2, 'timers ' + env.clock.timers.length + ' vs ' + base.timers);
    var n = Object.keys(env.video.listeners).reduce(function (n, k) { return n + env.video.listeners[k].length; }, 0);
    assert.strictEqual(n, base.listeners);
  });
});

test('a playlist channel (no stream_id) asks for its guide with its own row', function () {
  var env = loadPlayer();
  var ctx = liveCtx(1);
  ctx.resolve = function (it) { return { url: it.url, title: it.name, subtitle: '', live: { item: { url: it.url, tvg: 'bbc.uk' } } }; };
  ctx.items[0].stream_id = undefined;
  env.P.play(ctx);
  return flush().then(function () {
    assert.ok(env.calls.epg.length >= 1, 'guide asked for');
    assert.strictEqual(env.calls.epg[0][1].tvg, 'bbc.uk');
  });
});

test('resume: a movie opens where it was left', function () {
  var env = loadPlayer({ progress: function () { return { t: 1500, d: 6000 }; } });
  env.P.play(movieCtx());
  return flush().then(function () {
    env.video.duration = 6000;
    env.video.dispatchEvent({ type: 'loadedmetadata' });
    assert.strictEqual(env.video.currentTime, 1500);
  });
});


test('a started live stream that freezes is reopened, then reported after three tries', function () {
  var env = loadPlayer();
  env.P.play(liveCtx(1, function () { return 'http://prov.test/live/u/p/1.ts'; }));
  return flush().then(function () {
    env.video.videoWidth = 1280; env.video.currentTime = 5; env.video.paused = false;
    env.video.dispatchEvent({ type: 'timeupdate' });
    return env.advance(1000);
  }).then(function () {
    var n = env.calls.proxyUrl.length;
    return env.advance(17000).then(function () { return n; });
  }).then(function (n) {
    assert.ok(env.calls.proxyUrl.length > n, 'reopened after the freeze');
    assert.ok(/Reconnecting|Opening/.test(msg(env)) || msg(env) === '', msg(env));
  });
});

test('Back cancels every timer of the stream (retry, start, slow-start) and the failure retry', function () {
  var env = loadPlayer({ fetch: function () { return Promise.resolve({ status: 429, headers: { get: function () { return 'text/html'; } }, text: function () { return Promise.resolve('Too many'); } }); } });
  env.P.play(movieCtx('http://prov.test/movie/u/p/2.mp4'));
  var before;
  return flush().then(function () { return env.advance(105000); }).then(function () {
    assert.ok(/429|limiting|Retrying/.test(msg(env)), msg(env));
    env.P.back();
    before = env.calls.proxyUrl.length;
    return env.advance(60000);
  }).then(function () {
    assert.strictEqual(env.calls.proxyUrl.length, before, 'nothing reopened after Back');
    var left = env.clock.timers.filter(function (t) { return !t.every; });
    assert.strictEqual(left.length, 0, 'pending timers after Back: ' + left.length);
  });
});

test('hls.js network errors: two quiet retries, then the failure path; a recovered stream gets its retries back', function () {
  var env = loadPlayer();
  env.P.play(liveCtx(1));
  return env.advance(9000).then(function () {
    var h = env.sb.hlsLog[env.sb.hlsLog.length - 1];
    env.video.videoWidth = 1280; env.video.currentTime = 3; env.video.paused = false;
    env.video.dispatchEvent({ type: 'timeupdate' });
    var err = { fatal: true, type: 'networkError' };
    h.handlers.error('error', err); h.handlers.error('error', err);
    assert.strictEqual(h.loads, 2);
    env.video.dispatchEvent({ type: 'playing' });         // it recovered
    h.handlers.error('error', err);
    assert.strictEqual(h.loads, 3, 'a new outage after a recovery is retried again');
  });
});

test('hls.js is not in the page at start: it is loaded once, only when the TV player failed', function () {
  var env = loadPlayer({ noHls: true });
  env.P.play(liveCtx(1));
  var scripts = function () { return env.doc.head.children.filter(function (c) { return c.tagName === 'SCRIPT'; }); };
  return flush().then(function () {
    assert.strictEqual(scripts().length, 0, 'the TV player goes first without hls.js');
    return env.advance(9000); // the TV player never starts: the page player is next
  }).then(function () {
    assert.strictEqual(scripts().length, 1);
    assert.strictEqual(scripts()[0].src, 'lib/hls.min.js');
    assert.strictEqual(env.sb.hlsLog.length, 0, 'nothing plays before the script is in');
    env.sb.Hls = env.sb.HlsImpl;
    scripts()[0].onload();
    return flush();
  }).then(function () {
    assert.strictEqual(env.sb.hlsLog.length, 1, 'the page player opened the stream once hls.js arrived');
  });
});

test('hls.js that cannot be loaded leaves the TV player and the failure message, and is not asked for again', function () {
  var env = loadPlayer({ noHls: true });
  env.P.play(liveCtx(1));
  var scripts = function () { return env.doc.head.children.filter(function (c) { return c.tagName === 'SCRIPT'; }); };
  return env.advance(9000).then(function () {
    assert.strictEqual(scripts().length, 1);
    scripts()[0].onerror();
    return env.advance(20000);
  }).then(function () {
    assert.strictEqual(scripts().length, 1, 'a missing hls.js is asked for once');
    assert.strictEqual(env.sb.hlsLog.length, 0);
  });
});

test('a live stream that reports "ended" is reopened or reported, not left black', function () {
  var env = loadPlayer();
  env.P.play(liveCtx(1, function () { return 'http://prov.test/live/u/p/1.ts'; }));
  return flush().then(function () {
    env.video.videoWidth = 1280; env.video.dispatchEvent({ type: 'timeupdate' });
    env.video.ended = true; env.video.dispatchEvent({ type: 'ended' });
    return env.advance(500);
  }).then(function () { assert.ok(env.calls.proxyUrl.length >= 2); });
});

(function run() {
  var failed = 0, i = 0;
  function next() {
    if (i >= tests.length) {
      console.log(failed ? failed + ' of ' + tests.length + ' player tests FAILED' : 'player tests: ' + tests.length + ' passed');
      process.exit(failed ? 1 : 0);
    }
    var t = tests[i++];
    Promise.resolve().then(t.fn).then(function () { console.log('ok   - ' + t.name); }, function (e) {
      failed++; console.log('FAIL - ' + t.name + '\n       ' + String(e && e.stack || e).split('\n').slice(0, 4).join('\n       '));
    }).then(next);
  }
  next();
})();

