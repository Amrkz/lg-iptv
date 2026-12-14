// Provider API checks (Xtream / M3U / EPG / helper address). Run: node lg-iptv/js/api.test.js
// No real provider is used: fetch, the TV helper bridge and the clock are fakes.
var assert = require('assert');
var fs = require('fs');
var path = require('path');
var vm = require('vm');

var SRC = fs.readFileSync(path.join(__dirname, 'api.js'), 'utf8');

function makeClock() {
  var c = { now: 1800000000000, seq: 0, timers: [] };
  c.setTimeout = function (fn, ms) { var id = ++c.seq; c.timers.push({ id: id, at: c.now + (ms || 0), fn: fn }); return id; };
  c.clearTimeout = function (id) { c.timers = c.timers.filter(function (t) { return t.id !== id; }); };
  c.tick = function (ms) {
    var end = c.now + ms;
    for (;;) {
      var due = c.timers.filter(function (t) { return t.at <= end; }).sort(function (a, b) { return a.at - b.at || a.id - b.id; })[0];
      if (!due) break;
      c.timers = c.timers.filter(function (t) { return t !== due; });
      c.now = Math.max(c.now, due.at);
      due.fn();
    }
    c.now = end;
  };
  return c;
}
function flush() { return new Promise(function (r) { setImmediate(function () { setImmediate(r); }); }); }
function defer() { var d = {}; d.promise = new Promise(function (res, rej) { d.resolve = res; d.reject = rej; }); return d; }
function resp(body, status) {
  return { ok: (status || 200) < 400, status: status || 200, json: function () { return Promise.resolve(body); }, text: function () { return Promise.resolve(typeof body === 'string' ? body : JSON.stringify(body)); } };
}

// opts.fetch(url) -> Promise<response>; opts.settings; opts.palm (true = fake TV bridge)
function loadApi(opts) {
  opts = opts || {};
  var clock = makeClock();
  var store = {};
  var sandbox = {
    console: console, Promise: Promise, JSON: JSON, Math: Math, Object: Object, Array: Array, String: String, Number: Number, Error: Error,
    TypeError: TypeError, SyntaxError: SyntaxError, RegExp: RegExp, encodeURIComponent: encodeURIComponent, decodeURIComponent: decodeURIComponent,
    escape: escape, unescape: unescape, parseInt: parseInt, isFinite: isFinite, isNaN: isNaN,
    atob: function (s) { return Buffer.from(s, 'base64').toString('binary'); },
    localStorage: {
      getItem: function (k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
      setItem: function (k, v) { store[k] = String(v); },
      removeItem: function (k) { delete store[k]; }
    },
    tr: function (s, o) { return o ? s.replace(/\{(\w+)\}/g, function (m, k) { return o[k]; }) : s; },
    setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
    fetch: function (url) { sandbox.fetchLog.push(url); return opts.fetch(url); },
    fetchLog: []
  };
  var NativeDate = Date;
  sandbox.Date = function () { var a = arguments; return a.length ? new (Function.prototype.bind.apply(NativeDate, [null].concat([].slice.call(a))))() : new NativeDate(clock.now); };
  sandbox.Date.now = function () { return clock.now; };
  sandbox.Date.UTC = NativeDate.UTC;
  sandbox.window = sandbox;
  if (opts.settings) sandbox.Settings = opts.settings;
  if (opts.palm) {
    sandbox.palmLog = [];
    sandbox.PalmServiceBridge = function () {
      var self = this;
      this.call = function (uri) {
        sandbox.palmLog.push(uri);
        var reply = opts.palm(uri, self);
        if (reply !== undefined) clock.setTimeout(function () { self.onservicecallback(JSON.stringify(reply)); }, 5);
      };
      this.cancel = function () { sandbox.palmCancelled = (sandbox.palmCancelled || 0) + 1; };
    };
    sandbox.XMLHttpRequest = function () {
      var x = this;
      this.open = function (m, url) { x.url = url; sandbox.probeLog = (sandbox.probeLog || []).concat([url]); };
      this.send = function () {
        var ok = opts.probeOk ? opts.probeOk(x.url) : true;
        clock.setTimeout(function () { if (ok) { x.status = 200; x.onload(); } else x.onerror(); }, 5);
      };
    };
  }
  vm.createContext(sandbox);
  vm.runInContext(SRC, sandbox);
  return { API: sandbox.API, clock: clock, store: store, sb: sandbox };
}

var tests = [];
function test(name, fn) { tests.push({ name: name, fn: fn }); }

var XT = { type: 'xtream', server: 'http://panel.test:8080', user: 'u', pass: 'p', formats: ['m3u8', 'ts'] };
function xtreamEnv(handler, extra) {
  var env = loadApi(Object.assign({ fetch: function (url) { return handler(url); } }, extra || {}));
  env.store.iptv_cfg = JSON.stringify(XT);
  return env;
}

// ---- history: removing one entry ----
test('history: removing one Continue Watching series drops all its episodes; watched and recent remove one entry', function () {
  var env = xtreamEnv(function () { return Promise.resolve(resp({})); });
  var API = env.API;
  API.saveProgress({ url: 'http://h/series/u/p/1.mp4', name: 'Dark', kind: 'series', sid: 7, sname: 'Dark', t: 100, d: 3000 });
  API.saveProgress({ url: 'http://h/series/u/p/2.mp4', name: 'Dark', kind: 'series', sid: 7, sname: 'Dark', t: 200, d: 3000 });
  API.saveProgress({ url: 'http://h/movie/u/p/9.mp4', name: 'Heat', kind: 'movies', t: 300, d: 6000 });
  API.removeProgressGroup({ url: 'http://h/series/u/p/2.mp4', kind: 'series', sid: 7 });
  assert.strictEqual(API.listProgress().map(function (e) { return e.name; }).join(','), 'Heat');
  API.addWatched('series', { key: 's7', series_id: 7, name: 'Dark' });
  API.addWatched('series', { key: 's8', series_id: 8, name: 'Ozark' });
  API.removeWatched('series', { series_id: 7 });
  assert.strictEqual(API.getWatched('series').map(function (w) { return w.key; }).join(','), 's8');
  API.removeWatched('series', {}); // nothing to match: nothing goes
  assert.strictEqual(API.getWatched('series').length, 1);
  API.addRecent({ key: '1', name: 'A' }); API.addRecent({ key: '2', name: 'B' });
  API.removeRecent('1');
  assert.strictEqual(API.getRecent().map(function (r) { return r.key; }).join(','), '2');
});

// ---- M3U parsing ----
test('M3U: names with commas, groups, logos, tvg-id and #EXTGRP', function () {
  var env = loadApi({ fetch: function () { return Promise.resolve(resp('')); } });
  var items = env.sb.API.m3uLogin ? null : null;
  var text = '#EXTM3U\r\n' +
    '#EXTINF:-1 tvg-id="bbc.uk" tvg-logo="http://x/l.png" group-title="News, UK",BBC One, HD\r\nhttp://h/live/u/p/1.m3u8\r\n' +
    '#EXTGRP:Sports\r\n#EXTINF:-1,Sky Sports\r\n#EXTVLCOPT:http-user-agent=x\r\nhttp://h/live/u/p/2.ts\r\n' +
    '#EXTINF:-1 group-title="Films",Some Movie\r\nhttp://h/movie/u/p/3.mkv\r\n' +
    '#EXTINF:-1 group-title="Shows",Ep 1\r\nhttp://h/series/u/p/4.mp4\r\n';
  var e2 = loadApi({ fetch: function () { return Promise.resolve(resp(text)); } });
  return e2.API.m3uLogin('http://list.test/a.m3u').then(function () {
    return Promise.all([e2.API.getStreams('live'), e2.API.getStreams('movies'), e2.API.getStreams('series')]);
  }).then(function (r) {
    var live = r[0];
    assert.strictEqual(live.length, 2);
    assert.strictEqual(live[0].name, 'BBC One, HD');
    assert.strictEqual(live[0].group, 'News, UK');
    assert.strictEqual(live[0].icon, 'http://x/l.png');
    assert.strictEqual(live[0].tvg, 'bbc.uk');
    assert.strictEqual(live[1].group, 'Sports');
    assert.strictEqual(r[1].length, 1);
    assert.strictEqual(r[2].length, 1);
  });
});

// ---- login switching ----
test('M3U: a playlist still loading for the old login must not replace the new login\'s channels', function () {
  var slowA = defer();
  var env = loadApi({ fetch: function (url) {
    if (/old/.test(url)) return slowA.promise;
    return Promise.resolve(resp('#EXTINF:-1,New One\nhttp://h/live/u/p/9.ts\n'));
  } });
  env.store.iptv_cfg = JSON.stringify({ type: 'm3u', url: 'http://list.test/old.m3u' });
  var API = env.API;
  var pending = API.ensureLoaded();                   // after a restart the saved playlist is fetched again
  return API.m3uLogin('http://list.test/new.m3u').then(function () {
    slowA.resolve(resp('#EXTINF:-1,Old One\nhttp://h/live/u/p/1.ts\n'));
    return pending.catch(function () {});
  }).then(flush).then(function () { return API.getStreams('live'); }).then(function (live) {
    assert.strictEqual(JSON.stringify(live.map(function (x) { return x.name; })), JSON.stringify(['New One']));
  });
});

test('M3U: signing out while the playlist loads leaves nothing behind', function () {
  var slow = defer();
  var env = loadApi({ fetch: function () { return slow.promise; } });
  env.store.iptv_cfg = JSON.stringify({ type: 'm3u', url: 'http://list.test/a.m3u' });
  var API = env.API;
  var pending = API.ensureLoaded();
  API.clearConfig();
  slow.resolve(resp('#EXTINF:-1,Ghost\nhttp://h/live/u/p/1.ts\n'));
  return pending.catch(function () {}).then(flush).then(function () { return API.getAll('live'); }).then(function (l) {
    assert.strictEqual(JSON.stringify(l), '[]');
  });
});

// ---- lists ----
test('Xtream lists: a request that fails after a newer one started must not evict the newer one', function () {
  var calls = [], first = defer();
  var env = xtreamEnv(function (url) {
    calls.push(url);
    if (calls.length === 1) return first.promise;
    return Promise.resolve(resp([{ stream_id: 1, name: 'A' }]));
  });
  var API = env.API;
  var p1 = API.getStreams('live').catch(function () { return 'failed'; });
  API.clearLists();
  return API.getStreams('live').then(function () {
    first.reject(new TypeError('network'));
    return p1;
  }).then(function (r) {
    assert.strictEqual(r, 'failed');
    return API.getStreams('live');                    // must come from the cache of the second request
  }).then(function () { assert.strictEqual(calls.length, 2); });
});

test('Xtream lists: a panel that answers with an object keyed by id still gives a list', function () {
  var env = xtreamEnv(function () { return Promise.resolve(resp({ '12': { series_id: 12, name: 'Show A' }, '15': { series_id: 15, name: 'Show B' } })); });
  return env.API.getStreams('series').then(function (l) {
    assert.strictEqual(l.map(function (x) { return x.name; }).join(), 'Show A,Show B');
  });
});

test('Xtream lists: an HTML or false answer is still an error, not an empty shelf', function () {
  var env = xtreamEnv(function () { return Promise.resolve(resp(false)); });
  return env.API.getStreams('movies').then(function () { assert.fail('should reject'); }, function (e) {
    assert.ok(/did not send a list/.test(e.message));
  });
});

test('signed out: provider calls reject instead of throwing', function () {
  var env = loadApi({ fetch: function () { return Promise.reject(new Error('no')); } });
  var p;
  assert.doesNotThrow(function () { p = env.API.getSeriesInfo(5); });
  return p.then(function () { assert.fail('should reject'); }, function () {});
});

test('movie details: a failed lookup is retried, and the cache does not cross logins', function () {
  var n = 0;
  var env = xtreamEnv(function () {
    n++;
    if (n === 1) return Promise.reject(new TypeError('offline'));
    return Promise.resolve(resp({ info: { plot: 'login ' + n } }));
  });
  var API = env.API;
  return API.getVodInfoCached(7).then(function (v) {
    assert.strictEqual(v, null);
    return API.getVodInfoCached(7);
  }).then(function (v) {
    assert.strictEqual(v.info.plot, 'login 2');
    API.clearLists();                                  // another account: id 7 is another film
    return API.getVodInfoCached(7);
  }).then(function (v) { assert.strictEqual(v.info.plot, 'login 3'); });
});

// ---- EPG ----
function b64(s) { return Buffer.from(s, 'utf8').toString('base64'); }
test('provider EPG: titles are decoded and entries without times are dropped', function () {
  var env = xtreamEnv(function () {
    return Promise.resolve(resp({ epg_listings: [
      { title: b64('Newsعربي'), description: b64('d'), start_timestamp: '1800000000', stop_timestamp: '1800003600', start: '2027-01-15 08:00:00' },
      { title: b64('No times'), description: '' }
    ] }));
  });
  return env.API.getShortEpg(5).then(function (l) {
    assert.strictEqual(l.length, 1);
    assert.strictEqual(l[0].title, 'Newsعربي');
    assert.strictEqual(l[0].end, 1800003600000);
  });
});

var XMLTV = '<?xml version="1.0"?><tv>' +
  '<channel id="bbc.uk"><display-name>BBC</display-name></channel>' +
  '<programme start="20270115080000 +0000" stop="20270115090000 +0000" channel="bbc.uk"><title lang="en">Morning &amp; News</title><desc><![CDATA[Top <b>stories</b>]]></desc></programme>' +
  '<programme start="20270115090000 +0000" stop="20270115100000 +0000" channel="bbc.uk"><title>Next Show</title></programme>' +
  '<programme start="20270114060000 +0000" stop="20270114070000 +0000" channel="bbc.uk"><title>Yesterday</title></programme>' +
  '<programme start="20270115083000 +0300" stop="20270115093000 +0300" channel="other"><title>Other</title></programme>' +
  '</tv>';
// 2027-01-15 08:30 UTC
function xmltvEnv(extraFetch) {
  var env = loadApi({
    settings: { get: function (k) { return k === 'epgUrl' ? 'http://epg.test/guide.xml' : undefined; } },
    fetch: function (url) {
      if (/epg\.test/.test(url)) return Promise.resolve(resp(XMLTV));
      if (extraFetch) return extraFetch(url);
      if (/get_live_streams/.test(url)) return Promise.resolve(resp([{ stream_id: 5, name: 'BBC', epg_channel_id: 'bbc.uk' }, { stream_id: 6, name: 'NoEpg', epg_channel_id: '' }]));
      return Promise.resolve(resp({ epg_listings: [{ title: b64('Provider Show'), description: '', start_timestamp: '1799999000', stop_timestamp: '1800003600' }] }));
    }
  });
  env.clock.now = Date.UTC(2027, 0, 15, 8, 30, 0);
  env.store.iptv_cfg = JSON.stringify(XT);
  return env;
}
test('XMLTV: the EPG source URL setting is used (now and next, entities, CDATA, time zones)', function () {
  var env = xmltvEnv();
  return env.API.getShortEpg(5).then(function (l) {
    assert.strictEqual(l.map(function (x) { return x.title; }).join(), 'Morning & News,Next Show');
    assert.strictEqual(l[0].desc, 'Top <b>stories</b>');
    assert.strictEqual(l[0].start, Date.UTC(2027, 0, 15, 8, 0, 0));
    assert.strictEqual(l[0].end, Date.UTC(2027, 0, 15, 9, 0, 0));
  });
});
test('XMLTV: a channel the guide does not know falls back to the provider EPG', function () {
  var env = xmltvEnv();
  return env.API.getShortEpg(6).then(function (l) {
    assert.strictEqual(l.map(function (x) { return x.title; }).join(), 'Provider Show');
  });
});
test('XMLTV: a guide that cannot be loaded falls back to the provider EPG, and is not refetched for every channel', function () {
  var guideCalls = 0;
  var env = loadApi({
    settings: { get: function (k) { return k === 'epgUrl' ? 'http://epg.test/guide.xml' : undefined; } },
    fetch: function (url) {
      if (/epg\.test/.test(url)) { guideCalls++; return Promise.resolve(resp('nope', 500)); }
      if (/get_live_streams/.test(url)) return Promise.resolve(resp([{ stream_id: 5, epg_channel_id: 'bbc.uk' }, { stream_id: 6, epg_channel_id: 'x' }]));
      return Promise.resolve(resp({ epg_listings: [{ title: b64('Provider Show'), description: '', start_timestamp: '1799999000', stop_timestamp: '1800003600' }] }));
    }
  });
  env.store.iptv_cfg = JSON.stringify(XT);
  return env.API.getShortEpg(5).then(function (l) {
    assert.strictEqual(l[0].title, 'Provider Show');
    return env.API.getShortEpg(6);
  }).then(function (l) {
    assert.strictEqual(l[0].title, 'Provider Show');
    assert.strictEqual(guideCalls, 1);
  });
});
test('XMLTV: M3U channels are matched by tvg-id', function () {
  var env = loadApi({
    settings: { get: function (k) { return k === 'epgUrl' ? 'http://epg.test/guide.xml' : undefined; } },
    fetch: function (url) {
      if (/epg\.test/.test(url)) return Promise.resolve(resp(XMLTV));
      return Promise.resolve(resp('#EXTINF:-1 tvg-id="bbc.uk",BBC\nhttp://h/live/u/p/1.ts\n'));
    }
  });
  env.clock.now = Date.UTC(2027, 0, 15, 8, 30, 0);
  return env.API.m3uLogin('http://list.test/a.m3u').then(function () { return env.API.getStreams('live'); }).then(function (live) {
    return env.API.getShortEpg(live[0].stream_id, live[0]);
  }).then(function (l) { assert.strictEqual(l[0].title, 'Morning & News'); });
});

// ---- M3U parser: the fast parser gives exactly what the old regex parser gave ----
// refParseM3U is the regex parser that api.js used until the speed change, kept here as the reference.
var REF_TR = function (s) { return s; };
function refClassify(url) {
  if (/\/series\//i.test(url)) return 'series';
  if (/\/movie\//i.test(url) || /\.(mp4|mkv|avi)(\?|$)/i.test(url)) return 'movies';
  return 'live';
}
function refParseM3U(text) {
  var tr = REF_TR, classify = refClassify;

    const lines = text.split(/\r?\n/);
    const items = [];
    let cur = null, extgrp = '';
    lines.forEach(line => {
      line = line.trim();
      if (line.indexOf('#EXTGRP:') === 0) {
        extgrp = line.slice(8).trim();
        if (cur && !cur.titled && extgrp) cur.group = extgrp; // the tag may also come after #EXTINF
      } else if (line.indexOf('#EXTINF') === 0) {
        // blank out quoted attributes first, so the title is everything after the first remaining comma
        const nameMatch = line.replace(/"[^"]*"/g, '""').match(/,(.*)$/);
        const logoMatch = line.match(/tvg-logo="([^"]*)"/);
        const groupMatch = line.match(/group-title="([^"]*)"/);
        const idMatch = line.match(/tvg-id="([^"]*)"/);
        cur = {
          name: nameMatch && nameMatch[1].trim() ? nameMatch[1].trim() : tr('Unknown'),
          icon: logoMatch ? logoMatch[1] : '',
          group: groupMatch && groupMatch[1] ? groupMatch[1] : (extgrp || tr('Other')),
          titled: !!(groupMatch && groupMatch[1]),
          tvg: idMatch ? idMatch[1] : '', // the XMLTV channel id
          url: ''
        };
      } else if (line && line.charAt(0) !== '#' && cur) {
        cur.url = line;
        cur.type = classify(line);
        delete cur.titled;
        items.push(cur);
        cur = null;
        extgrp = '';
      }
    });
    return items;
}
function m3uEdgeText() {
  return [
    '\uFEFF#EXTM3U x-tvg-url="http://e/g.xml"',
    '#EXTINF:-1 tvg-id="bbc.uk" tvg-logo="http://x/l.png" group-title="News, UK",BBC One, HD',
    'http://h/live/u/p/1.m3u8',
    '  #EXTINF:-1 tvg-name="A, B" group-title="",  Spaced title  ',
    '   http://h/live/u/p/2.ts   ',
    '#EXTGRP:Sports',
    '#EXTINF:-1,Sky Sports',
    '#EXTVLCOPT:http-user-agent=x',
    'http://h/live/u/p/3.ts',
    '#EXTINF:-1 group-title="Films",',
    'http://h/movie/u/p/4.mkv',
    '#EXTINF:-1 tvg-logo="http://x/"quoted".png",Odd "Quoted" Title, part 2',
    'http://h/series/u/p/5.mp4',
    '#EXTINF:-1 tvg-id="unclosed,Lone quote title',
    'http://h/live/u/p/6',
    '#EXTINF:-1 x-tvg-logo="http://a/b.png" tvg-logo="http://c/d.png",Second logo wins? no, first',
    'http://h/live/u/p/7.m3u8?token=a,b',
    '#EXTINF:-1 group-title="G1",After group',
    '#EXTGRP:Ignored because titled',
    'http://h/live/u/p/8.m3u8',
    '#EXTINF:-1,No group then extgrp',
    '#EXTGRP:Late group',
    'http://h/live/u/p/9.m3u8',
    '#EXTINF:-1 tvg-id="" tvg-logo="",',
    '',
    'http://h/movie/u/p/10.avi',
    '#EXTINF:-1,\u0627\u0644\u0646\u064A\u0644 HD',
    'http://h/live/u/p/11.m3u8',
    'http://h/orphan/without/extinf.ts',
    '#EXTINF:-1,Last without newline',
    'http://h/live/u/p/12.m3u8'
  ].join('\r\n') + '\n\n#EXTINF:-1,Trailing\nhttp://h/live/u/p/13.ts';
}
function m3uBigText(n) {
  var words = ['Alpha', 'Nile', 'Royal', 'Sky', 'Sport', 'News', 'Cinema', 'Kids'];
  var out = ['#EXTM3U'], seed = 7;
  function rnd(k) { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % k; }
  for (var i = 1; i <= n; i++) {
    var kind = i % 10 < 6 ? 'live' : i % 10 < 9 ? 'movie' : 'series';
    var attrs = (rnd(5) ? ' tvg-id="c' + i + '"' : '') + (rnd(4) ? ' tvg-logo="http://img.test/' + i + '.png"' : '') + (rnd(6) ? ' group-title="' + words[rnd(8)] + (rnd(3) ? '' : ', ' + words[rnd(8)]) + '"' : '');
    if (!rnd(9)) out.push('#EXTGRP:' + words[rnd(8)]);
    out.push('#EXTINF:-1' + attrs + ',' + words[rnd(8)] + ' ' + words[rnd(8)] + (rnd(7) ? '' : ', Part ' + i) + ' ' + i);
    if (!rnd(11)) out.push('#EXTVLCOPT:http-referrer=http://r.test/');
    out.push('http://h.test/' + kind + '/u/p/' + i + (kind === 'live' ? '.m3u8' : '.mp4'));
  }
  return out.join(rnd(2) ? '\n' : '\r\n');
}
function sameAsReference(text) {
  var env = loadApi({ fetch: function () { return Promise.resolve(resp(text)); } });
  var ref = refParseM3U(text);
  return env.API.m3uLogin('http://list.test/a.m3u').then(function () {
    return Promise.all(['live', 'movies', 'series'].map(function (k) { return env.API.getAll(k); }));
  }).then(function (lists) {
    ['live', 'movies', 'series'].forEach(function (k, i) {
      var want = ref.filter(function (x) { return x.type === k; });
      assert.strictEqual(lists[i].length, want.length, k + ' count');
      for (var j = 0; j < want.length; j++) assert.deepStrictEqual(JSON.parse(JSON.stringify(lists[i][j])), want[j], k + ' item ' + j);
    });
    return ref.length;
  });
}
test('M3U fast parser: same items as the old regex parser on edge cases (CRLF, BOM, quotes, #EXTGRP, blank lines)', function () {
  return sameAsReference(m3uEdgeText()).then(function (n) { assert.strictEqual(n, 13); });
});
test('M3U fast parser: same items as the old regex parser on a 20k-entry playlist', function () {
  return sameAsReference(m3uBigText(20000)).then(function (n) { assert.strictEqual(n, 20000); });
});

// ---- TV helper address ----
// advance the fake clock in small steps, letting promises run between steps, until the promise settles
function settle(env, p, maxMs) {
  var done = false, val, err;
  p.then(function (v) { done = true; val = v; }, function (e) { done = true; err = e; });
  function step(i) {
    if (done) return err ? Promise.reject(err) : Promise.resolve(val);
    if (i * 100 >= maxMs) return Promise.reject(new Error('timed out (fake clock)'));
    env.clock.tick(100);
    return new Promise(function (r) { setImmediate(r); }).then(function () { return step(i + 1); });
  }
  return step(0);
}
function idle(env, ms) { return settle(env, new Promise(function (r) { env.clock.setTimeout(r, ms); }), ms + 1000); }
function palmReplies(state) {
  return function (uri) {
    if (/proxy\/alive/.test(uri)) return { returnValue: true, port: 18491, token: 'tok' };
    if (/connectionmanager\/getStatus/.test(uri)) {
      state.lookups++;
      if (state.ip) return { returnValue: true, wifi: { state: 'connected', ipAddress: state.ip } };
      return undefined;                                // no answer: the lookup times out
    }
  };
}
test('TV address: a lookup that timed out is retried on the next play instead of being cached for good', function () {
  var state = { lookups: 0, ip: '' };
  var env = loadApi({ fetch: function () { return Promise.reject(new Error('x')); }, palm: palmReplies(state), probeOk: function () { return true; } });
  var API = env.API;
  return idle(env, 300).then(function () { return settle(env, API.proxyUrl('http://prov.test/live/u/p/1.m3u8', true), 20000); }).then(function (u) {
    assert.ok(/^http:\/\/127\.0\.0\.1:18491\/list\.m3u8/.test(u), u);
    var first = state.lookups;
    state.ip = '192.168.100.10';
    return idle(env, 20000).then(function () { return settle(env, API.proxyUrl('http://prov.test/live/u/p/1.m3u8', true), 20000); }).then(function (u2) {
      assert.ok(state.lookups > first, 'looked the address up again');
      assert.ok(/^http:\/\/192\.168\.100\.10:18491\/list\.m3u8/.test(u2), u2);
    });
  });
});
test('TV address: when the TV gets a new address the old one is dropped', function () {
  var state = { lookups: 0, ip: '192.168.100.10' };
  var env = loadApi({ fetch: function () { return Promise.reject(new Error('x')); }, palm: palmReplies(state), probeOk: function (u) { return /192\.168\.100\.10:|192\.168\.100\.77:/.test(u) && !(state.ip === '192.168.100.77' && /100\.10:/.test(u)); } });
  var API = env.API;
  function play() { return settle(env, API.proxyUrl('http://prov.test/live/u/p/1.m3u8', true), 20000); }
  return idle(env, 300).then(play).then(function (u) {
    assert.ok(/192\.168\.100\.10:18491/.test(u), u);
    state.ip = '192.168.100.77';                       // a few minutes later the TV roams to another address
    return idle(env, 120000);
  }).then(play).then(function (u) { assert.ok(/192\.168\.100\.77:18491/.test(u), u); });
});
test('TV helper: a retry does not leave the old bus subscription open', function () {
  var env = loadApi({ fetch: function () { return Promise.reject(new Error('x')); }, palm: function () { return undefined; }, probeOk: function () { return false; } });
  var API = env.API;
  function play() { return settle(env, API.proxyUrl('http://prov.test/live/u/p/1.m3u8', false), 20000); }
  return idle(env, 300).then(play).then(play).then(play).then(function () {
    var alive = env.sb.palmLog.filter(function (u) { return /proxy\/alive/.test(u); }).length;
    assert.ok(alive >= 3, 'asked the bus again each time');
    assert.ok((env.sb.palmCancelled || 0) >= alive - 1, 'cancelled old subscriptions: ' + (env.sb.palmCancelled || 0) + ' of ' + alive);
  });
});

// ---- URLs ----
test('stream, catch-up and alternate URLs', function () {
  var env = xtreamEnv(function () { return Promise.resolve(resp([])); });
  var API = env.API;
  var live = API.streamUrl({ stream_id: 77 }, 'live');
  assert.strictEqual(live, 'http://panel.test:8080/live/u/p/77.m3u8');
  assert.strictEqual(API.liveAltUrl({ stream_id: 77 }), 'http://panel.test:8080/live/u/p/77.ts');
  assert.strictEqual(API.streamUrl({ stream_id: 9, container_extension: 'mkv' }, 'movies'), 'http://panel.test:8080/movie/u/p/9.mkv');
  var urls = API.catchupUrls({ stream_id: 77 }, { start: 0, end: 90 * 60000 + 1, startStr: '2027-01-15 08:05:00' });
  assert.strictEqual(urls[0], 'http://panel.test:8080/timeshift/u/p/91/2027-01-15:08-05/77.m3u8');
  assert.strictEqual(urls[1], 'http://panel.test:8080/timeshift/u/p/91/2027-01-15:08-05/77.ts');
  assert.ok(/timeshift\.php\?username=u&password=p&stream=77&start=2027-01-15:08-05&duration=91$/.test(urls[2]));
  var s = API.parseServer('http://h.test:8080/get.php?username=a%20b&password=c&type=m3u_plus');
  assert.strictEqual(JSON.stringify(s), JSON.stringify({ server: 'http://h.test:8080', user: 'a b', pass: 'c' }));
});

test('pictures wait for the TV helper at most the given time, and not at all once it has answered', function () {
  var slow = loadApi({ fetch: function () { return Promise.reject(new Error('x')); }, palm: function () { return undefined; }, probeOk: function () { return false; } });
  var t0 = slow.clock.now;
  return settle(slow, slow.API.imgReady(300), 2000).then(function () {
    var waited = slow.clock.now - t0;
    assert.ok(waited >= 300 && waited <= 400, 'gave up after ~300 ms, waited ' + waited);
    var fast = loadApi({ fetch: function () { return Promise.reject(new Error('x')); }, palm: function (uri) { if (/proxy\/alive/.test(uri)) return { returnValue: true, port: 18491, token: 'tok' }; } });
    var t1 = fast.clock.now;
    return settle(fast, fast.API.imgReady(300), 2000).then(function () {
      assert.ok(fast.clock.now - t1 < 300, 'the helper answered first');
      assert.strictEqual(fast.API.proxyPort, 18491);
      assert.ok(/^http:\/\/127\.0\.0\.1:18491\/img\?w=342/.test(fast.API.imgUrl('http://img.test/a.jpg', 342)));
      var t2 = fast.clock.now;
      return settle(fast, fast.API.imgReady(300), 2000).then(function () { assert.ok(fast.clock.now - t2 <= 100, 'no wait once ready'); });
    });
  });
});
test('pictures do not wait at all off the TV (no helper bus)', function () {
  var env = loadApi({ fetch: function () { return Promise.reject(new Error('x')); } });
  var t0 = env.clock.now;
  return settle(env, env.API.imgReady(300), 1000).then(function () { assert.ok(env.clock.now - t0 <= 100); });
});
test('TV address: refreshed in the background, so a channel opened after a pause does not wait for a lookup or a probe', function () {
  var state = { lookups: 0, ip: '192.168.100.10' };
  var env = loadApi({ fetch: function () { return Promise.reject(new Error('x')); }, palm: palmReplies(state), probeOk: function () { return true; } });
  var API = env.API;
  function play() { return settle(env, API.proxyUrl('http://prov.test/live/u/p/1.m3u8', true), 20000); }
  var probes = function () { return (env.sb.probeLog || []).length; };
  var lookups0, probes0;
  return idle(env, 300).then(play).then(function () {
    lookups0 = state.lookups; probes0 = probes();
    return idle(env, 90000);                            // the viewer watches for a minute and a half
  }).then(function () {
    assert.ok(state.lookups > lookups0, 'looked the address up again in the background');
    assert.ok(probes() > probes0, 'probed the LAN address again in the background');
    lookups0 = state.lookups; probes0 = probes();
    return play();
  }).then(function (u) {
    assert.ok(/192\.168\.100\.10:18491/.test(u), u);
    assert.strictEqual(state.lookups, lookups0, 'no lookup when the channel opens');
    assert.strictEqual(probes(), probes0, 'no probe when the channel opens');
// ---- XMLTV read piece by piece: same guide as the old one-string regex parser ----
function loadApiInternals(fetchFn) {
  var env = loadApi({ fetch: fetchFn || function () { return Promise.reject(new Error('x')); } });
  var src = SRC.replace('return { getWatched,', 'return { _parseXmltv: parseXmltv, _xmltvReader: xmltvReader, getWatched,')
    .replace('const API = (() => {', 'var API_T = (() => {').replace('window.API = API;', '');
  env.sb.TextDecoder = TextDecoder;
  vm.runInContext(src, env.sb);
  env.API = env.sb.API_T;
  return env;
}
function refParseXmltv(text, sb) {
  var xmlText = sb.__xmlText, xmltvTime = sb.__xmltvTime;
  var now = sb.Date.now();
  var from = now - 3600000, to = now + 36 * 3600000;
  var idx = {}, n = 0;
  var re = /<programme\b([^>]*)>([\s\S]*?)<\/programme>/g, m;
  while ((m = re.exec(text))) {
    var at = m[1];
    var a = at.match(/\bstart\s*=\s*"([^"]*)"/), z = at.match(/\bstop\s*=\s*"([^"]*)"/), ch = at.match(/\bchannel\s*=\s*"([^"]*)"/);
    if (!a || !z || !ch) continue;
    var start = xmltvTime(a[1]), end = xmltvTime(z[1]);
    if (!start || !end || end <= from || start >= to) continue;
    var t = m[2].match(/<title\b[^>]*>([\s\S]*?)<\/title>/);
    var d = m[2].match(/<desc\b[^>]*>([\s\S]*?)<\/desc>/);
    var title = t ? xmlText(t[1]) : '';
    if (!title) continue;
    var key = xmlText(ch[1]).toLowerCase();
    (idx[key] || (idx[key] = [])).push({ title: title, desc: d ? xmlText(d[1]) : '', start: start, end: end, startStr: '' });
    n++;
  }
  Object.keys(idx).forEach(function (k) { idx[k].sort(function (x, y) { return x.start - y.start; }); });
  return n ? idx : null;
}
function bigGuide(env) {
  var now = env.clock.now, out = ['<?xml version="1.0" encoding="UTF-8"?>\n<tv>\n'];
  function ts(ms) { var d = new Date(ms); var p = function (v) { return (v < 10 ? '0' : '') + v; }; return d.getUTCFullYear() + p(d.getUTCMonth() + 1) + p(d.getUTCDate()) + p(d.getUTCHours()) + p(d.getUTCMinutes()) + '00 +0000'; }
  for (var c = 0; c < 60; c++) {
    out.push('<channel id="Ch' + c + '"><display-name>\u0642\u0646\u0627\u0629 ' + c + '</display-name></channel>\n');
    for (var p = 0; p < 40; p++) {
      var st = now - 30 * 3600000 + p * 2 * 3600000;
      out.push('<programme start="' + ts(st) + '" stop="' + ts(st + 2 * 3600000) + '" channel="Ch' + c + '">\n  <title lang="ar">\u0628\u0631\u0646\u0627\u0645\u062C ' + c + '-' + p + ' &amp; \u0623\u062E\u0628\u0627\u0631</title>\n' +
        (p % 3 ? '  <desc><![CDATA[Line <b>' + p + '</b> \u00e9t\u00e9]]></desc>\n' : '') + '</programme>\n');
    }
    out.push('<programmes-note>not a programme</programmes-note>\n');
  }
  out.push('</tv>\n');
  return out.join('');
}
function streamResp(text, size) {
  var bytes = Buffer.from(text, 'utf8'), at = 0;
  return { ok: true, status: 200, body: { getReader: function () {
    return { read: function () {
      if (at >= bytes.length) return Promise.resolve({ done: true });
      var piece = new Uint8Array(bytes.slice(at, at + size)); at += size; // cuts tags, entities and UTF-8 letters in two
      return Promise.resolve({ done: false, value: piece });
    }, cancel: function () {} };
  } }, text: function () { return Promise.resolve(text); } };
}
test('XMLTV: read in pieces (cut at every 7 bytes) gives exactly the old one-string result', function () {
  var env = loadApiInternals();
  env.clock.now = Date.UTC(2027, 0, 15, 8, 30, 0);
  vm.runInContext(SRC.match(/  function xmlText\(s\) \{[\s\S]*?\n  \}\n/)[0].replace('function xmlText', '__xmlText = function') +
    SRC.match(/  function xmltvTime\(s\) \{[\s\S]*?\n  \}\n/)[0].replace('function xmltvTime', '__xmltvTime = function'), env.sb);
  var text = bigGuide(env) + XMLTV;
  var want = JSON.stringify(refParseXmltv(text, env.sb));
  assert.ok(want.length > 1000);
  assert.strictEqual(JSON.stringify(env.API._parseXmltv(text)), want, 'whole text');
  var r = env.API._xmltvReader();
  var bytes = Buffer.from(text, 'utf8'), dec = new TextDecoder('utf-8');
  for (var i = 0; i < bytes.length; i += 7) r.push(dec.decode(bytes.slice(i, i + 7), { stream: true }));
  r.push(dec.decode());
  assert.strictEqual(JSON.stringify(r.end()), want, 'pieces');
});
test('XMLTV: a guide that arrives as a stream is used for now/next', function () {
  var env = loadApi({
    settings: { get: function (k) { return k === 'epgUrl' ? 'http://epg.test/guide.xml' : null; } },
    fetch: function (url) {
      if (/epg\.test/.test(url)) return Promise.resolve(streamResp(XMLTV, 5));
      return Promise.resolve(resp('#EXTINF:-1 tvg-id="bbc.uk",BBC\nhttp://h/live/u/p/1.ts\n'));
    }
  });
  env.sb.TextDecoder = TextDecoder;
  env.clock.now = Date.UTC(2027, 0, 15, 8, 30, 0);
  return env.API.m3uLogin('http://list.test/a.m3u').then(function () { return env.API.getStreams('live'); }).then(function (live) {
    return settle(env, env.API.getShortEpg(live[0].stream_id, live[0]), 5000);
  }).then(function (l) {
    assert.strictEqual(l.length, 2);
    assert.strictEqual(l[0].title, 'Morning & News');
    assert.strictEqual(l[0].desc, 'Top <b>stories</b>');
    assert.strictEqual(l[1].title, 'Next Show');
  });
});
test('search warm-up: a few seconds after the first shelf, the whole lists are fetched one at a time and normalised', function () {
  var lists = {
    get_live_streams: [{ stream_id: 1, name: 'Al Jazeera HD', category_id: '1' }, { stream_id: 2, name: '\u0623\u062E\u0628\u0627\u0631 Nile', category_id: '1' }],
    get_vod_streams: [{ stream_id: 3, name: 'Nile Story (2020)', category_id: '5' }],
    get_series: [{ series_id: 4, name: 'Nile Days', category_id: '7' }]
  };
  var open = 0, maxOpen = 0;
  var env = xtreamEnv(function (url) {
    var a = (url.match(/action=([a-z_]+)/) || [])[1];
    open++; maxOpen = Math.max(maxOpen, open);
    return new Promise(function (r) { env.clock.setTimeout(function () { open--; r(resp(lists[a] || [])); }, 50); });
  });
  var full = function () { return env.sb.fetchLog.filter(function (u) { return /_streams$|_streams&|action=get_series$/.test(u) && !/category_id=/.test(u); }); };
  return settle(env, env.API.getStreams('live', '1'), 2000).then(function () {
    maxOpen = 0;
    assert.strictEqual(full().length, 0, 'nothing extra right away');
    return idle(env, 7000);
  }).then(function () {
    assert.strictEqual(full().length, 0, 'still waiting');
    return idle(env, 3000);
  }).then(function () {
    assert.strictEqual(full().length, 3, 'live, movies and series lists: ' + full().join(' '));
    assert.strictEqual(maxOpen, 1, 'one list at a time');
    return env.API.getAll('live');
  }).then(function (live) {
    assert.ok(live.every(function (it) { return typeof it._n === 'string'; }), 'names normalised ahead of the search');
    var before = env.sb.fetchLog.length;
    return settle(env, env.API.search('nile'), 2000).then(function (r) {
      assert.strictEqual(r.live.length, 1);
      assert.strictEqual(r.movies.length, 1);
      assert.strictEqual(r.series.length, 1);
      assert.ok(!env.sb.fetchLog.slice(before).some(function (u) { return /_streams$|action=get_series$/.test(u); }), 'search did not download the lists again');
    });
  });
});

(function run() {
  var failed = 0, i = 0;
  function next() {
    if (i >= tests.length) {
      console.log(failed ? failed + ' of ' + tests.length + ' api tests FAILED' : 'api tests: ' + tests.length + ' passed');
      process.exit(failed ? 1 : 0);
    }
    var t = tests[i++];
    Promise.resolve().then(t.fn).then(function () { console.log('ok   - ' + t.name); }, function (e) {
      failed++; console.log('FAIL - ' + t.name + '\n       ' + String(e && e.message || e).split('\n').join('\n       '));
    }).then(next);
  }
  next();
})();

