// Checks for the TV helper's offline downloads. Run: node lg-iptv/service/download.test.js
// A local server stands in for the provider; the address guard is replaced so that loopback is reachable.
var assert = require('assert');
var crypto = require('crypto');
var fs = require('fs');
var http = require('http');
var os = require('os');
var path = require('path');
var URL = require('url').URL;

var guard = require('./guard');
var realCheck = guard.checkUrl;
guard.checkUrl = function (url, cb) {
  var u = new URL(url);
  if (u.hostname !== '127.0.0.1') { realCheck(url, cb); return; }
  cb(null, {
    protocol: u.protocol, hostname: u.hostname, port: parseInt(u.port, 10), path: (u.pathname || '/') + (u.search || ''),
    hostHeader: u.host, address: '127.0.0.1', family: 4
  });
};
var downloads = require('./download');

var tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kayan-dl-test-'));
var failed = 0;
var data = crypto.randomBytes(3 * 1024 * 1024);

// behaviour switches for the fake provider
var mode = { dropAfter: 0, drops: 0, noRange: false, bad416: false, slow: 0, hits: 0 };
var server = http.createServer(function (req, res) {
  mode.hits++;
  var range = /^bytes=(\d+)-/.exec(req.headers.range || '');
  var start = range && !mode.noRange ? parseInt(range[1], 10) : 0;
  if (range && mode.bad416 && start > 0) { res.writeHead(416, { 'Content-Range': 'bytes */' + data.length }); res.end(); return; }
  var body = data.slice(start);
  if (range && !mode.noRange) {
    res.writeHead(206, { 'Content-Length': body.length, 'Content-Range': 'bytes ' + start + '-' + (data.length - 1) + '/' + data.length, 'Content-Type': 'video/mp4' });
  } else {
    res.writeHead(200, { 'Content-Length': body.length, 'Content-Type': 'video/mp4' });
  }
  if (req.method === 'HEAD') { res.end(); return; }
  var sent = 0;
  var chunk = 64 * 1024;
  var dropAt = mode.dropAfter && mode.drops === 0 ? mode.dropAfter : 0;
  (function pump() {
    if (res.finished || res.destroyed) return;
    if (dropAt && sent >= dropAt) { mode.drops++; req.socket.destroy(); return; }
    if (sent >= body.length) { res.end(); return; }
    res.write(body.slice(sent, sent + chunk));
    sent += chunk;
    if (mode.slow) setTimeout(pump, mode.slow); else setImmediate(pump);
  })();
});

function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
function until(fn, ms) {
  var t0 = Date.now();
  return new Promise(function (resolve, reject) {
    (function poll() {
      var v = fn();
      if (v) { resolve(v); return; }
      if (Date.now() - t0 > (ms || 15000)) { reject(new Error('timed out waiting')); return; }
      setTimeout(poll, 20);
    })();
  });
}
function start(d, meta, force) {
  return new Promise(function (resolve, reject) { d.start(meta, !!force, function (e, r) { e ? reject(e) : resolve(r); }); });
}
function act(d, what, id) {
  return new Promise(function (resolve) { d[what](id, function (e, r) { resolve(r); }); });
}
function fresh(name) {
  var dir = path.join(tmp, name);
  return downloads.create({ dirs: [dir] });
}
function serve(d, id, headers, method) {
  return new Promise(function (resolve) {
    var chunks = [];
    var res = {
      head: null,
      writeHead: function (code, h) { this.head = { code: code, h: h || {} }; },
      end: function (b) { if (b) chunks.push(Buffer.from(b)); resolve({ code: this.head.code, h: this.head.h, body: Buffer.concat(chunks) }); },
      write: function (b) { chunks.push(Buffer.from(b)); return true; },
      on: function () { return this; }, once: function () { return this; }, emit: function () {}, removeListener: function () {}
    };
    // a real HTTP round trip is simpler than a fake response
    var s = http.createServer(function (rq, rs) { d.serveFile(rq, rs, id); });
    s.listen(0, '127.0.0.1', function () {
      var rq = http.request({ host: '127.0.0.1', port: s.address().port, method: method || 'GET', headers: headers || {} }, function (rr) {
        var parts = [];
        rr.on('data', function (c) { parts.push(c); });
        rr.on('end', function () { s.close(); resolve({ code: rr.statusCode, h: rr.headers, body: Buffer.concat(parts) }); });
      });
      rq.end();
    });
  });
}

var queue = Promise.resolve();
function later(name, fn) {
  queue = queue.then(function () {
    mode.dropAfter = 0; mode.drops = 0; mode.noRange = false; mode.bad416 = false; mode.slow = 0; mode.hits = 0;
    return fn();
  }).then(function () { console.log('ok ' + name); }, function (e) { failed++; console.error('FAIL ' + name + '\n' + (e && e.stack || e)); });
}

var base;
later('a download finishes with every byte, and ranges (including the last n bytes) are served', function () {
  var d = fresh('basic');
  return start(d, { url: base + '/a.mp4', name: 'A', kind: 'movies' }, true).then(function (r) {
    assert.strictEqual(r.ok, true);
    return until(function () { var j = d.get(r.job.id); return j && j.status === 'done' && j; });
  }).then(function (job) {
    assert.ok(fs.readFileSync(job.path).equals(data));
    return serve(d, job.id, { Range: 'bytes=-1000' }).then(function (tail) {
      assert.strictEqual(tail.code, 206);
      assert.ok(tail.body.equals(data.slice(data.length - 1000)));
      return serve(d, job.id, { Range: 'bytes=10-19' });
    }).then(function (mid) {
      assert.strictEqual(mid.code, 206);
      assert.strictEqual(mid.h['content-range'], 'bytes 10-19/' + data.length);
      assert.ok(mid.body.equals(data.slice(10, 20)));
      return serve(d, job.id, { Range: 'bytes=' + (data.length + 5) + '-' });
    }).then(function (past) {
      assert.strictEqual(past.code, 416);
      return serve(d, job.id, {});
    }).then(function (whole) {
      assert.strictEqual(whole.code, 200);
      assert.strictEqual(whole.body.length, data.length);
    });
  });
});

later('a connection that drops mid-file is resumed from the bytes on disk', function () {
  var d = fresh('drop');
  mode.dropAfter = 1024 * 1024;
  return start(d, { url: base + '/b.mp4', name: 'B' }, true).then(function (r) {
    return until(function () { var j = d.get(r.job.id); return j && (j.status === 'done' || j.status === 'error') && j; });
  }).then(function (job) {
    assert.strictEqual(job.status, 'done', job.error);
    assert.strictEqual(mode.drops, 1);
    assert.ok(fs.readFileSync(job.path).equals(data));
  });
});

later('a provider that ignores Range or answers 416 does not corrupt the file', function () {
  var d = fresh('range');
  mode.dropAfter = 512 * 1024;
  mode.noRange = true;
  return start(d, { url: base + '/c.mp4', name: 'C' }, true).then(function (r) {
    return until(function () { var j = d.get(r.job.id); return j && (j.status === 'done' || j.status === 'error') && j; });
  }).then(function (job) {
    assert.strictEqual(job.status, 'done', job.error);
    assert.ok(fs.readFileSync(job.path).equals(data));
    mode.noRange = false; mode.dropAfter = 0; mode.drops = 0; mode.bad416 = true;
    var d2 = fresh('range416');
    // a partial file is already there and the provider refuses the range
    var id = downloads.idOf(base + '/e.mp4');
    fs.writeFileSync(path.join(tmp, 'range416', id + '.mp4'), data.slice(0, 700000));
    fs.writeFileSync(path.join(tmp, 'range416', 'index.json'), JSON.stringify({ jobs: [{ id: id, url: base + '/e.mp4', name: 'E', status: 'paused', ext: 'mp4', total: data.length }] }));
    var d3 = downloads.create({ dirs: [path.join(tmp, 'range416')] });
    return act(d3, 'resume', id).then(function () {
      return until(function () { var j = d3.get(id); return j && (j.status === 'done' || j.status === 'error') && j; });
    }).then(function (j) {
      assert.strictEqual(j.status, 'done', j.error);
      assert.ok(fs.readFileSync(j.path).equals(data));
    });
  });
});

later('pausing a running download hands the queue to the next one, once', function () {
  var d = fresh('pause');
  mode.slow = 10;
  var a, b;
  return start(d, { url: base + '/p1.mp4', name: 'P1' }, true).then(function (r) {
    a = r.job.id;
    return start(d, { url: base + '/p2.mp4', name: 'P2' }, true);
  }).then(function (r) {
    b = r.job.id;
    return until(function () { var j = d.get(a); return j && j.status === 'running' && j.bytes > 0; });
  }).then(function () { return act(d, 'pause', a); }).then(function () {
    return until(function () { var j = d.get(b); return j && j.status === 'running'; });
  }).then(function () {
    return wait(200);
  }).then(function () {
    var running = d.list().jobs.filter(function (j) { return j.status === 'running'; });
    assert.strictEqual(running.length, 1, 'running: ' + running.map(function (j) { return j.name; }));
    assert.strictEqual(d.get(a).status, 'paused');
    assert.strictEqual(d.list().active, b);
    mode.slow = 0;
    return until(function () { var j = d.get(b); return j && j.status === 'done'; });
  }).then(function () {
    return act(d, 'resume', a);
  }).then(function () {
    return until(function () { var j = d.get(a); return j && j.status === 'done'; });
  }).then(function () {
    assert.ok(fs.readFileSync(d.get(a).path).equals(data));
  });
});

later('a job id from the page cannot point outside the download folder', function () {
  var d = fresh('evil');
  var outside = path.join(tmp, 'outside.txt');
  fs.writeFileSync(outside, 'keep me');
  return start(d, { url: base + '/x.mp4', name: 'X', id: '../outside' }, true).then(function (r) {
    assert.ok(/^[0-9a-f]{40}$/.test(r.job.id), r.job.id);
    return until(function () { var j = d.get(r.job.id); return j && j.status === 'done'; }).then(function () {
      return act(d, 'remove', r.job.id);
    });
  }).then(function () {
    assert.strictEqual(fs.readFileSync(outside, 'utf8'), 'keep me');
    // an index.json that names a file elsewhere is not trusted either
    var dir = path.join(tmp, 'evil2');
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify({ jobs: [
      { id: 'ok1', url: base + '/y.mp4', status: 'done', ext: 'mp4', path: outside },
      { id: '../outside', url: base + '/z.mp4', status: 'paused', ext: 'mp4', path: outside }
    ] }));
    var d2 = downloads.create({ dirs: [dir] });
    assert.strictEqual(d2.list().jobs.length, 1);
    return act(d2, 'remove', 'ok1');
  }).then(function () {
    assert.strictEqual(fs.readFileSync(outside, 'utf8'), 'keep me');
  });
});

later('removing and cancelling a running download leaves the queue working', function () {
  var d = fresh('cancel');
  mode.slow = 10;
  var a, b;
  return start(d, { url: base + '/r1.mp4', name: 'R1' }, true).then(function (r) {
    a = r.job.id;
    return start(d, { url: base + '/r2.mp4', name: 'R2' }, true);
  }).then(function (r) {
    b = r.job.id;
    return until(function () { var j = d.get(a); return j && j.status === 'running' && j.bytes > 0; });
  }).then(function () { return act(d, 'remove', a); }).then(function () {
    assert.strictEqual(d.get(a), null);
    mode.slow = 0;
    return until(function () { var j = d.get(b); return j && j.status === 'done'; });
  }).then(function () {
    assert.strictEqual(d.list().jobs.length, 1);
    assert.strictEqual(d.list().active, null);
  });
});

later('a saved index survives a restart and half-written files are not mistaken for finished ones', function () {
  var d = fresh('persist');
  return start(d, { url: base + '/q.mp4', name: 'Q' }, true).then(function (r) {
    return until(function () { var j = d.get(r.job.id); return j && j.status === 'done'; }).then(function () {
      var again = downloads.create({ dirs: [path.join(tmp, 'persist')] });
      assert.strictEqual(again.get(r.job.id).status, 'done');
      assert.ok(!fs.existsSync(path.join(tmp, 'persist', 'index.json.tmp')));
    });
  });
});

server.listen(0, '127.0.0.1', function () {
  base = 'http://127.0.0.1:' + server.address().port;
  queue.then(function () {
    server.close();
    guard.checkUrl = realCheck;
    try { require('child_process').execSync('rm -rf ' + JSON.stringify(tmp)); } catch (e) { /* leave it */ }
    if (failed) { console.error(failed + ' failed'); process.exit(1); }
    console.log('download tests passed');
    process.exit(0);
  });
});
