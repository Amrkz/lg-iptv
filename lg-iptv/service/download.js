// Offline downloads for movies and series episodes.
// Plain ES5: the TV runs Node 8 (no fs.promises, no recursive mkdir, no fs.statfs).
var fs = require('fs');
var path = require('path');
var crypto = require('crypto');
var http = require('http');
var https = require('https');
var URL = require('url').URL;
var child = require('child_process');
var guard = require('./guard');

var MIN_FREE = 1024 * 1024 * 1024; // keep at least 1 GB free after a download
var MAX_JOBS = 80;
var META = 'index.json';
var UAS = ['LTVPlayer', 'VLC/3.0.21 LibVLC/3.0.21', 'IPTVSmartersPlayer'];

function mkdirp(dir) {
  try { fs.mkdirSync(dir); return true; } catch (e) {
    if (e.code === 'EEXIST') return true;
    if (e.code !== 'ENOENT') return false;
    var parent = path.dirname(dir);
    if (parent === dir || !mkdirp(parent)) return false;
    try { fs.mkdirSync(dir); return true; } catch (e2) { return e2.code === 'EEXIST'; }
  }
}

function pickDir(dirs) {
  for (var i = 0; i < dirs.length; i++) {
    var d = dirs[i];
    if (!d || !mkdirp(d)) continue;
    try {
      var probe = path.join(d, '.probe');
      fs.writeFileSync(probe, 'x');
      fs.unlinkSync(probe);
      return d;
    } catch (e) { /* next */ }
  }
  return '';
}

function idOf(url) { return crypto.createHash('sha1').update(String(url || '')).digest('hex'); }

// A job id becomes part of a file name and of the path that is deleted on cancel/remove.
// It comes from the page (or from index.json), so only plain id characters are accepted.
function cleanId(id) {
  var s = String(id == null ? '' : id);
  return /^[A-Za-z0-9_-]{1,64}$/.test(s) ? s : '';
}
function cleanExt(ext) {
  var s = String(ext || '').toLowerCase();
  return /^[a-z0-9]{2,5}$/.test(s) ? s : 'mp4';
}

function extOf(url, type) {
  var p = String(url || '').split(/[?#]/)[0];
  var m = /\.([a-z0-9]{2,5})$/i.exec(p);
  if (m) return m[1].toLowerCase();
  if (/mp4/i.test(type || '')) return 'mp4';
  if (/matroska|mkv/i.test(type || '')) return 'mkv';
  return 'bin';
}

function create(opts) {
  var dir = pickDir(opts.dirs || []);
  var jobs = {};          // id -> job
  var active = null;      // id currently writing
  var queue = [];         // ids waiting
  var listeners = [];     // status subscribers: fn(snapshot)
  var uaIndex = 0;

  function log(line) {
    try { fs.appendFileSync('/tmp/kayan-proxy.log', 'dl ' + line + '\n'); } catch (e) {}
  }

  // Written to a temporary file and renamed, so a power cut in the middle of a write
  // cannot leave a half-written index.json that forgets every download.
  function persist() {
    if (!dir) return;
    try {
      var list = Object.keys(jobs).map(function (k) { return publicJob(jobs[k]); });
      var file = path.join(dir, META);
      var tmp = file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify({ jobs: list }));
      fs.renameSync(tmp, file);
    } catch (e) { log('persist ' + e); }
  }

  function publicJob(j) {
    return {
      id: j.id, url: j.url, name: j.name, icon: j.icon || '', kind: j.kind || 'movies',
      seriesId: j.seriesId || '', seriesName: j.seriesName || '', season: j.season || '', ep: j.ep || '',
      status: j.status, bytes: j.bytes || 0, total: j.total || 0, error: j.error || '',
      path: j.path || '', ts: j.ts || 0, ext: j.ext || 'mp4'
    };
  }

  function emit() {
    var snap = snapshot();
    listeners.slice().forEach(function (fn) {
      try { fn(snap); } catch (e) {}
    });
  }

  function load() {
    if (!dir) return;
    try {
      var raw = fs.readFileSync(path.join(dir, META), 'utf8');
      var data = JSON.parse(raw);
      (data.jobs || []).forEach(function (j) {
        if (!j || !cleanId(j.id)) return;
        j.ext = cleanExt(j.ext);
        // the file always lives in the download folder under the job's own name; a path
        // read from disk is never trusted (it is deleted on cancel and remove)
        j.path = filePath(j.id, j.ext);
        j.bytes = j.bytes || 0;
        j.total = j.total || 0;
        if (j.status === 'running' || j.status === 'queued') j.status = 'paused';
        if (j.status === 'done') {
          try { fs.accessSync(j.path); } catch (e) { j.status = 'missing'; }
        } else if (j.status === 'paused' || j.status === 'error') {
          try { j.bytes = fs.statSync(j.path).size; } catch (e2) { j.bytes = 0; }
        }
        jobs[j.id] = j;
      });
    } catch (e) { /* first run */ }
  }

  function diskSpace(cb) {
    if (!dir) { cb(null, { free: 0, total: 0, used: 0, path: '' }); return; }
    // Node 18+: fs.statfs. On the TV (Node 8) we fall back to df.
    if (typeof fs.statfs === 'function') {
      try {
        fs.statfs(dir, function (err, s) {
          if (err || !s) { dfFallback(cb); return; }
          var bsize = s.bsize || s.frsize || 1;
          var free = (s.bavail != null ? s.bavail : s.bfree) * bsize;
          var total = s.blocks * bsize;
          cb(null, { free: free, total: total, used: Math.max(0, total - free), path: dir });
        });
        return;
      } catch (e) { /* fall through */ }
    }
    dfFallback(cb);
  }

  function dfFallback(cb) {
    // -P keeps each filesystem on one line (a long device name otherwise wraps and shifts the columns)
    child.execFile('df', ['-kP', dir], { timeout: 4000 }, function (err, stdout) {
      var cols = [];
      if (!err && stdout) {
        var rows = String(stdout).trim().split(/\n/);
        cols = rows.slice(1).join(' ').trim().split(/\s+/);
      }
      // Filesystem 1K-blocks Used Available Use% Mounted-on: read from the 'NN%' column backwards
      var pct = -1;
      var i;
      for (i = cols.length - 1; i >= 0; i--) { if (/^\d+%$/.test(cols[i])) { pct = i; break; } }
      if (pct < 3) {
        // last resort: sum of file sizes we know about, free unknown
        var used = 0;
        Object.keys(jobs).forEach(function (k) { used += jobs[k].bytes || 0; });
        cb(null, { free: 0, total: used, used: used, path: dir, unknown: true });
        return;
      }
      var totalK = parseInt(cols[pct - 3], 10) || 0;
      var usedK = parseInt(cols[pct - 2], 10) || 0;
      var freeK = parseInt(cols[pct - 1], 10) || 0;
      cb(null, { free: freeK * 1024, total: totalK * 1024, used: usedK * 1024, path: dir });
    });
  }

  function headSize(url, cb0, hops) {
    // a timeout and the error it causes both arrive here: answer once
    var answered = false;
    var cb = function (e, v) { if (answered) return; answered = true; cb0(e, v); };
    if ((hops || 0) > 5) { cb(new Error('bad url')); return; }
    guard.checkUrl(url, function (err, info) {
      if (err || !info) { cb(new Error('bad url')); return; }
      var lib = info.protocol === 'https:' ? https : http;
      var ua = UAS[uaIndex % UAS.length];
      var headers = { 'User-Agent': ua, 'Accept': '*/*' };
      var req = lib.request(guard.requestOptions(info, 'HEAD', headers), function (res) {
        var code = res.statusCode || 0;
        res.resume();
        if ([301, 302, 303, 307, 308].indexOf(code) >= 0 && res.headers.location) {
          var next;
          try { next = new URL(res.headers.location, url).toString(); } catch (e) { cb(e); return; }
          answered = true; // this call hands over to the next hop
          headSize(next, cb0, (hops || 0) + 1);
          return;
        }
        var len = parseInt(res.headers['content-length'], 10);
        cb(null, {
          size: isFinite(len) && len > 0 ? len : 0,
          type: res.headers['content-type'] || '',
          acceptRanges: /bytes/i.test(String(res.headers['accept-ranges'] || ''))
        });
      });
      req.setTimeout(12000, function () { req.destroy(); cb(new Error('timeout')); });
      req.on('error', function (err2) { cb(err2); });
      req.end();
    });
  }

    function filePath(id, ext) { return path.join(dir || '', id + '.' + cleanExt(ext)); }

  function checkSpace(need, cb) {
    diskSpace(function (err, sp) {
      if (err) { cb(err); return; }
      var free = sp.free || 0;
      var unknownSize = !(need > 0);
      var unknownFree = !!sp.unknown || free <= 0;
      if (!unknownSize && free > 0 && free < need) {
        cb(null, { ok: false, block: true, reason: 'nospace', need: need, free: free, space: sp });
        return;
      }
      var warn = false;
      var reason = '';
      if (unknownSize || unknownFree) { warn = true; reason = 'unknown'; }
      else if (free - need < MIN_FREE) { warn = true; reason = 'low'; }
      cb(null, { ok: true, warn: warn, reason: reason, need: need || 0, free: free, space: sp });
    });
  }

  function snapshot() {
    var list = Object.keys(jobs).map(function (k) { return publicJob(jobs[k]); });
    list.sort(function (a, b) { return (b.ts || 0) - (a.ts || 0); });
    return { jobs: list, active: active, dir: dir || '' };
  }

  function pump() {
    if (active || !queue.length) { emit(); return; }
    var id = queue.shift();
    var j = jobs[id];
    if (!j || (j.status !== 'queued' && j.status !== 'paused')) { pump(); return; }
    runJob(j);
  }

  // One download attempt. Redirects, a different player identity and automatic retries
  // each start the next attempt through here. Every attempt owns a "run" record: once the
  // record is marked done, nothing it still reports (late events from a destroyed
  // socket, a timer) may touch the job or the queue.
  var IDLE_MS = 60000;      // no bytes for this long: the connection is dropped and retried
  var HEADER_MS = 45000;    // the provider must start answering within this
  var MAX_RETRIES = 3;

  function abortRun(j) {
    if (j._run) { j._run.done = true; clearTimeout(j._run.idle); }
    clearTimeout(j._retryTimer);
    j._retryTimer = null;
    cleanupStreams(j);
    j._run = null;
  }

  function finishJob(j) {
    var size = 0;
    try { size = fs.statSync(j.path).size; } catch (e) { size = j.bytes || 0; }
    j.bytes = size;
    j.status = 'done';
    j.error = '';
    j.total = j.total || size;
    if (active === j.id) active = null;
    persist();
    emit();
    pump();
  }

  function runJob(j, target, hops, uaTries, fresh) {
    active = j.id;
    j.status = 'running';
    j.error = '';
    target = target || j.url;
    hops = hops || 0;
    uaTries = uaTries || 0;
    emit();
    persist();
    if (hops > 5 || !dir) { fail(j, 'bad url'); return; }
    guard.checkUrl(target, function (chkErr, info) {
      if (active !== j.id || j.status !== 'running') return;
      if (chkErr || !info) { fail(j, 'bad url'); return; }
      var lib = info.protocol === 'https:' ? https : http;
      var ua = UAS[uaIndex % UAS.length];
      var headers = { 'User-Agent': ua, 'Accept': '*/*' };
      var existing = 0;
      if (fresh) {
        try { fs.unlinkSync(j.path); } catch (e0) { /* nothing to remove */ }
      } else {
        try { if (j.path && fs.existsSync(j.path)) existing = fs.statSync(j.path).size; } catch (e) { existing = 0; }
      }
      if (existing > 0 && j.total > 0 && existing >= j.total) {
        j.bytes = existing;
        finishJob(j);
        return;
      }
      if (existing > 0) headers.Range = 'bytes=' + existing + '-';
      var me = { done: false, idle: null, drain: false, got: 0 };
      j._run = me;

      // stop this attempt and either try again (resuming from the bytes on disk) or give up
      function bail(msg, retryable) {
        if (me.done) return;
        me.done = true;
        clearTimeout(me.idle);
        cleanupStreams(j);
        j._run = null;
        if (me.got > 1048576) j._retries = 0;
        if (retryable && (j._retries || 0) < MAX_RETRIES) {
          j._retries = (j._retries || 0) + 1;
          j._retryTimer = setTimeout(function () {
            j._retryTimer = null;
            if (active === j.id && j.status === 'running') runJob(j, target, hops, uaTries, false);
          }, 2000 * j._retries);
          return;
        }
        fail(j, msg);
      }
      function arm() {
        clearTimeout(me.idle);
        me.idle = setTimeout(function () {
          if (me.done) return;
          if (me.drain) { arm(); return; } // the disk is slow, not the provider
          bail('stalled', true);
        }, IDLE_MS);
      }

      var req = lib.request(guard.requestOptions(info, 'GET', headers), function (res) {
        if (me.done) { res.resume(); return; }
        clearTimeout(me.idle);
        req.setTimeout(0);
        var code = res.statusCode || 0;
        if ([301, 302, 303, 307, 308].indexOf(code) >= 0 && res.headers.location) {
          // the job keeps its own address; a redirect target may expire before a resume
          var next;
          res.resume();
          me.done = true;
          try { next = new URL(res.headers.location, target).toString(); } catch (e) { fail(j, 'bad url'); return; }
          runJob(j, next, hops + 1, uaTries, fresh);
          return;
        }
        if ((code === 403 || code === 409) && uaTries < UAS.length - 1) {
          res.resume();
          me.done = true;
          uaIndex = (uaIndex + 1) % UAS.length;
          runJob(j, target, hops, uaTries + 1, fresh);
          return;
        }
        if (code === 416 && existing > 0) {
          // the partial file does not fit what the provider has: start over once
          res.resume();
          me.done = true;
          if (j.total > 0 && existing >= j.total * 0.98) { j.bytes = existing; finishJob(j); return; }
          if (fresh) { fail(j, 'HTTP 416'); return; }
          runJob(j, target, hops, uaTries, true);
          return;
        }
        if (code >= 400) { res.resume(); me.done = true; fail(j, 'HTTP ' + code); return; }
        var len = parseInt(res.headers['content-length'], 10);
        if (code === 206) {
          var cr = String(res.headers['content-range'] || '');
          var from = /bytes\s+(\d+)-/i.exec(cr);
          if (existing > 0 && from && parseInt(from[1], 10) !== existing) {
            // not the part that was asked for: appending it would corrupt the file
            res.resume();
            me.done = true;
            if (fresh) { fail(j, 'bad range'); return; }
            runJob(j, target, hops, uaTries, true);
            return;
          }
          var m = /\/(\d+)\s*$/.exec(cr);
          if (m) j.total = parseInt(m[1], 10);
          j.bytes = existing;
        } else {
          // the provider ignored Range: write the whole file again
          if (existing > 0) { try { fs.unlinkSync(j.path); } catch (e) { /* gone */ } existing = 0; }
          if (isFinite(len) && len > 0) j.total = len;
          j.bytes = 0;
        }
        if (!j.ext) j.ext = extOf(j.url, res.headers['content-type']);
        j.path = filePath(j.id, j.ext);
        var out;
        try { out = fs.createWriteStream(j.path, { flags: existing > 0 && code === 206 ? 'a' : 'w' }); }
        catch (e2) { res.resume(); me.done = true; fail(j, String(e2.message || e2)); return; }
        j._req = req;
        j._res = res;
        j._out = out;
        arm();

        res.on('data', function (chunk) {
          if (me.done) return;
          me.got += chunk.length;
          j.bytes += chunk.length;
          arm();
          if (!out.write(chunk)) { me.drain = true; res.pause(); }
        });
        out.on('drain', function () {
          if (me.done) return;
          me.drain = false;
          arm();
          res.resume();
        });
        res.on('end', function () {
          if (me.done) return;
          clearTimeout(me.idle);
          out.end(function () {
            if (me.done) return;
            var onDisk = j.bytes;
            try { onDisk = fs.statSync(j.path).size; } catch (e3) { /* keep the count */ }
            j.bytes = onDisk;
            if (j.total > 0 && onDisk < j.total) {
              // short: ask for the rest, and accept a nearly complete file only after the retries
              if ((j._retries || 0) < MAX_RETRIES) { bail('incomplete', true); return; }
              if (onDisk < j.total * 0.98) { bail('incomplete', false); return; }
            }
            me.done = true;
            cleanupStreams(j);
            j._run = null;
            j._retries = 0;
            finishJob(j);
          });
        });
        // a connection that drops mid-file ends with 'aborted' and 'close' (no 'end', and on
        // the TV's Node no 'error'): without these the job stayed "running" for ever and blocked the queue
        res.on('aborted', function () { bail('connection lost', true); });
        res.on('close', function () { if (!me.done && !res.complete) bail('connection lost', true); });
        res.on('error', function (err) { bail(String(err && err.message || err), true); });
        out.on('error', function (err) { bail(String(err && err.message || err), false); });
      });
      req.setTimeout(HEADER_MS, function () { me.timedOut = true; req.destroy(); });
      req.on('error', function (err) {
        bail(me.timedOut ? 'timeout' : String(err && err.message || err), true);
      });
      j._req = req;
      req.end();
    });
  }

  function cleanupStreams(j) {
    try { if (j._req) j._req.destroy(); } catch (e) {}
    try { if (j._res && j._res.destroy) j._res.destroy(); } catch (e) {}
    try { if (j._out) j._out.destroy(); } catch (e) {}
    j._req = j._res = j._out = null;
  }

  function fail(j, msg) {
    if (j.status !== 'running') return; // paused, canceled or removed in the meantime
    abortRun(j);
    j.status = 'error';
    j.error = msg || 'error';
    if (active === j.id) active = null;
    persist();
    emit();
    pump();
  }

  function start(meta, force, cb) {
    meta = meta || {};
    if (!dir) { cb(null, { ok: false, block: true, reason: 'nodir' }); return; }
    var url = meta && meta.url;
    if (!url) { cb(null, { ok: false, block: true, reason: 'badurl' }); return; }
    if (/\/live\//i.test(url) || meta.kind === 'live') {
      cb(null, { ok: false, block: true, reason: 'live' });
      return;
    }
    guard.checkUrl(url, function (chkErr) {
      if (chkErr) { cb(null, { ok: false, block: true, reason: 'badurl' }); return; }
    var id = cleanId(meta.id) || idOf(url);
    var existing = jobs[id];
    if (existing && existing.status === 'done') {
      try { fs.accessSync(existing.path); } catch (eGone) { existing.status = 'missing'; }
    }
    if (existing && (existing.status === 'done' || existing.status === 'running' || existing.status === 'queued')) {
      cb(null, { ok: true, job: publicJob(existing), already: true });
      return;
    }
    headSize(url, function (err, info) {
      var size = (info && info.size) || (meta.size || 0) || 0;
      checkSpace(size, function (err2, gate) {
        if (err2) { cb(err2); return; }
        if (gate.block && !force) { cb(null, gate); return; }
        if (gate.warn && !force) { cb(null, gate); return; }
        var j = existing || {
          id: id, url: url, name: meta.name || '', icon: meta.icon || '',
          kind: meta.kind || 'movies', seriesId: meta.seriesId || '', seriesName: meta.seriesName || '',
          season: meta.season || '', ep: meta.ep || '', bytes: 0, total: size, path: '', ext: extOf(url, info && info.type)
        };
        j.url = url;
        j.name = meta.name || j.name;
        j.icon = meta.icon || j.icon;
        j.kind = meta.kind || j.kind;
        j.seriesId = meta.seriesId || j.seriesId || '';
        j.seriesName = meta.seriesName || j.seriesName || '';
        j.season = meta.season || j.season || '';
        j.ep = meta.ep || j.ep || '';
        j.total = size || j.total || 0;
        j.status = 'queued';
        j.error = '';
        j._retries = 0;
        j.ts = Date.now();
        j.ext = cleanExt(j.ext);
        j.path = filePath(id, j.ext);
        jobs[id] = j;
        // cap list
        var keys = Object.keys(jobs);
        if (keys.length > MAX_JOBS) {
          keys.sort(function (a, b) { return (jobs[a].ts || 0) - (jobs[b].ts || 0); });
          keys.slice(0, keys.length - MAX_JOBS).forEach(function (k) {
            // only dead entries go: a finished download is the viewer's file, and a running one is in use
            if (k !== id && (jobs[k].status === 'error' || jobs[k].status === 'canceled' || jobs[k].status === 'missing')) {
              try { if (jobs[k].path) fs.unlinkSync(jobs[k].path); } catch (e) {}
              delete jobs[k];
            }
          });
        }
        if (queue.indexOf(id) < 0) queue.push(id);
        persist();
        emit();
        pump();
        cb(null, { ok: true, warn: gate.warn, reason: gate.reason, need: gate.need, free: gate.free, space: gate.space, job: publicJob(j) });
      });
    });
    });
  }

  function pause(id, cb) {
    var j = jobs[id];
    if (!j) { cb(null, { ok: false }); return; }
    if (j.status === 'running' || j.status === 'queued') {
      j.status = 'paused';
      queue = queue.filter(function (x) { return x !== id; });
      abortRun(j);
      if (active === id) active = null;
      persist(); emit(); pump();
    }
    cb(null, { ok: true, job: publicJob(j) });
  }

  function resume(id, cb) {
    var j = jobs[id];
    if (!j) { cb(null, { ok: false }); return; }
    if (j.status === 'paused' || j.status === 'error' || j.status === 'canceled' || j.status === 'missing') {
      j.status = 'queued';
      j.error = '';
      j._retries = 0;
      if (!j.path) j.path = filePath(j.id, j.ext);
      if (queue.indexOf(id) < 0) queue.push(id);
      persist(); emit(); pump();
    }
    cb(null, { ok: true, job: publicJob(j) });
  }

  function cancel(id, cb) {
    var j = jobs[id];
    if (!j) { cb(null, { ok: false }); return; }
    j.status = 'canceled';
    queue = queue.filter(function (x) { return x !== id; });
    abortRun(j);
    if (active === id) active = null;
    try { if (j.path) fs.unlinkSync(j.path); } catch (e) {}
    j.bytes = 0; j.path = '';
    persist(); emit(); pump();
    cb(null, { ok: true });
  }

  function remove(id, cb) {
    var j = jobs[id];
    if (!j) { cb(null, { ok: false }); return; }
    j.status = 'canceled';
    queue = queue.filter(function (x) { return x !== id; });
    abortRun(j);
    if (active === id) active = null;
    try { if (j.path) fs.unlinkSync(j.path); } catch (e) {}
    delete jobs[id];
    persist(); emit();
    pump();
    cb(null, { ok: true });
  }

  function get(id) { return jobs[id] ? publicJob(jobs[id]) : null; }
  function byUrl(url) { return get(idOf(url)); }

  function subscribe(fn) {
    listeners.push(fn);
    return function () {
      listeners = listeners.filter(function (x) { return x !== fn; });
    };
  }

  function serveFile(req, res, id) {
    var j = jobs[id];
    if (!j || j.status !== 'done' || !j.path) { res.writeHead(404); res.end('not found'); return; }
    var st;
    try { st = fs.statSync(j.path); } catch (e) { res.writeHead(404); res.end('missing'); return; }
    var types = { mp4: 'video/mp4', m4v: 'video/mp4', mkv: 'video/x-matroska', avi: 'video/x-msvideo', ts: 'video/mp2t', webm: 'video/webm' };
    var type = types[j.ext] || 'application/octet-stream';
    var size = st.size;
    var from = 0;
    var to = size - 1;
    var partial = false;
    // bytes=a-b, bytes=a- and bytes=-n (the last n bytes: players ask for the end of an mp4 first)
    var m = /^bytes=(\d*)-(\d*)\s*$/.exec(String(req.headers.range || ''));
    if (m && (m[1] !== '' || m[2] !== '')) {
      if (m[1] === '') {
        var tail = parseInt(m[2], 10);
        from = Math.max(0, size - tail);
      } else {
        from = parseInt(m[1], 10);
        if (m[2] !== '') to = Math.min(parseInt(m[2], 10), size - 1);
      }
      if (size === 0 || from >= size || from > to) {
        res.writeHead(416, { 'Content-Range': 'bytes */' + size });
        res.end();
        return;
      }
      partial = true;
    }
    var headers = {
      'Content-Type': type,
      'Content-Length': size === 0 ? 0 : to - from + 1,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store'
    };
    if (partial) headers['Content-Range'] = 'bytes ' + from + '-' + to + '/' + size;
    res.writeHead(partial ? 206 : 200, headers);
    if (req.method === 'HEAD' || size === 0) { res.end(); return; }
    var rs = fs.createReadStream(j.path, { start: from, end: to });
    // a player that seeks drops its connection many times: free the file each time
    rs.on('error', function () { try { res.destroy(); } catch (e2) { /* ignore */ } });
    res.on('close', function () { try { rs.destroy(); } catch (e3) { /* ignore */ } });
    rs.pipe(res);
  }

    load();
  return {
    ready: !!dir,
    dir: dir,
    idOf: idOf,
    space: diskSpace,
    check: function (url, size, cb) {
      if (size > 0) { checkSpace(size, cb); return; }
      headSize(url, function (err, info) {
        checkSpace((info && info.size) || 0, cb);
      });
    },
    start: start,
    pause: pause,
    resume: resume,
    cancel: cancel,
    remove: remove,
    list: function () { return snapshot(); },
    get: get,
    byUrl: byUrl,
    subscribe: subscribe,
    serveFile: serveFile,
    headSize: headSize
  };
}

module.exports = { create: create, idOf: idOf, MIN_FREE: MIN_FREE };
