// Checks for the picture cache. Run: node lg-iptv/service/imgcache.test.js
var assert = require('assert');
var events = require('events');
var fs = require('fs');
var http = require('http');
var os = require('os');
var path = require('path');
var imgcache = require('./imgcache');

var tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kayan-img-test-'));
var png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
var failed = 0;

function fakeUpstream(buf) {
  var up = new events.EventEmitter();
  up.statusCode = 200;
  up.headers = { 'content-length': String(buf.length) };
  up.complete = false;
  up.destroy = function () {};
  up.resume = function () {};
  setImmediate(function () { up.emit('data', buf); up.complete = true; up.emit('end'); });
  return up;
}

var fetched = [];
var held = [];
var cache = imgcache.create({
  dirs: [path.join(tmp, 'pics')],
  fetch: function (url, cb) {
    fetched.push(url);
    // the first five pictures stay "downloading" until released
    if (fetched.length <= 5) held.push(function () { cb(null, fakeUpstream(png), url); });
    else cb(null, fakeUpstream(png), url);
  }
});
var server = http.createServer(function (req, res) {
  var u = decodeURIComponent(req.url.slice(1));
  cache.serve(req, res, u, 342);
});

function get(n, abortSoon) {
  return new Promise(function (resolve) {
    var req = http.get({ host: '127.0.0.1', port: server.address().port, path: '/' + encodeURIComponent('http://img.example/' + n + '.png') }, function (res) {
      var parts = [];
      res.on('data', function (c) { parts.push(c); });
      res.on('end', function () { resolve({ code: res.statusCode, body: Buffer.concat(parts) }); });
    });
    req.on('error', function () { resolve({ code: 0 }); });
    if (abortSoon) setTimeout(function () { req.destroy(); }, 50);
  });
}

server.listen(0, '127.0.0.1', function () {
  var all = [];
  var i;
  for (i = 0; i < 5; i++) all.push(get(i, false));       // fill the five slots
  var gone = [];
  for (i = 5; i < 15; i++) gone.push(get(i, true));       // ten more wait in line, then the viewer scrolls away
  var keep = get(15, false);                               // one still wanted
  setTimeout(function () {
    assert.strictEqual(fetched.length, 5, 'only five downloads at once');
    held.forEach(function (release) { release(); });
    Promise.all(all.concat(gone).concat([keep])).then(function (rows) {
      rows.slice(0, 5).forEach(function (r) { assert.strictEqual(r.code, 200); assert.ok(r.body.equals(png)); });
      assert.strictEqual(rows[rows.length - 1].code, 200);
      // 5 held + the one still wanted; the ten abandoned ones were never fetched
      assert.strictEqual(fetched.length, 6, 'fetched ' + fetched.length);
      console.log('ok pictures nobody waits for any more are not downloaded');
      server.close();
      try { require('child_process').execSync('rm -rf ' + JSON.stringify(tmp)); } catch (e) { /* leave it */ }
      console.log('imgcache tests passed');
      process.exit(0);
    }).catch(function (e) { console.error('FAIL', e && e.stack || e); process.exit(1); });
  }, 300);
});
