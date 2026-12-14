// Parental lock, backup import and category-lock checks. Run: node lg-iptv/js/settings.test.js
var assert = require('assert');
var fs = require('fs');
var path = require('path');
var vm = require('vm');

var store = {};
var localStorage = {
  getItem: function (k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
  setItem: function (k, v) { store[k] = String(v); },
  removeItem: function (k) { delete store[k]; }
};
var document = {
  documentElement: { setAttribute: function () {}, style: { setProperty: function () {} }, classList: { contains: function () { return true; }, add: function () {}, remove: function () {} } },
  getElementById: function () { return null; },
  querySelector: function () { return null; }
};
var cfg = null;
var API = {
  pref: function (key, value) {
    if (value === undefined) {
      var raw = localStorage.getItem('iptv_pref_' + key);
      if (raw == null) return null;
      try { return JSON.parse(raw); } catch (e) { return null; }
    }
    localStorage.setItem('iptv_pref_' + key, JSON.stringify(value));
    return value;
  },
  getConfig: function () { return cfg; },
  getLast: function () { return {}; }
};
var sandbox = {
  console: console, localStorage: localStorage, tr: function (s) { return s; }, document: document, API: API,
  PinHash: require('./pinhash.js'),
  crypto: { getRandomValues: function (a) { for (var i = 0; i < a.length; i++) a[i] = (i * 29 + 7) & 255; return a; } },
  Uint8Array: Uint8Array, JSON: JSON, Object: Object, Array: Array, String: String, Date: Date, Number: Number, isFinite: isFinite,
  decodeURIComponent: decodeURIComponent, Math: Math
};
sandbox.window = sandbox;
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(__dirname, 'settings.js'), 'utf8'), sandbox, { filename: 'settings.js' });
var Settings = sandbox.Settings;

var failed = 0;
function check(name, fn) {
  try { fn(); console.log('ok ' + name); }
  catch (e) { failed++; console.error('FAIL ' + name + '\n' + (e && e.stack || e)); }
}
function reset() { Object.keys(store).forEach(function (k) { delete store[k]; }); }

check('a backup cannot write the PIN hash, the salt, or any other saved value through "prefs"', function () {
  reset();
  Settings.set('pin', '1234'); Settings.set('pinOn', true);
  var hash = store['iptv_pref_set_pinHash'];
  var r = Settings.importBackup(JSON.stringify({
    v: 2, settings: { theme: 'glass', liveBuffer: 'lots', showClock: 'no', unknownKey: 1 },
    prefs: { set_pinOn: false, set_pinHash: 'x', set_pinSalt: 'y', aspect: 'fill', subStyle: 5 }
  }));
  assert.strictEqual(r.ok, true);
  assert.strictEqual(store['iptv_pref_set_pinHash'], hash);
  assert.strictEqual(Settings.get('pinOn'), true);
  assert.strictEqual(Settings.pinOk('1234'), true);
  assert.strictEqual(Settings.get('theme'), 'glass');
  assert.strictEqual(Settings.get('liveBuffer'), 60, 'a value of the wrong type is ignored');
  assert.strictEqual(Settings.get('showClock'), true);
  assert.strictEqual(sandbox.API.pref('aspect'), 'fill');
  assert.strictEqual(sandbox.API.pref('subStyle'), null);
});

check('a backup cannot switch the lock on when no PIN is set', function () {
  reset();
  Settings.importBackup(JSON.stringify({ v: 2, settings: { pinOn: true, lockAdult: true } }));
  assert.strictEqual(Settings.get('pinOn'), false);
  assert.strictEqual(Settings.pinGuarded(), false);
  Settings.set('pin', '4321'); Settings.set('pinOn', true);
  assert.strictEqual(Settings.pinGuarded(), true);
});

check('importing a backup keeps the passwords and full links already saved', function () {
  reset();
  Settings.saveProfiles([
    { id: 'a', type: 'xtream', name: 'u@h', server: 'http://h.example', user: 'u', pass: 'secret-a', m3u: '', ts: 1 },
    { id: 'b', type: 'm3u', name: 'list', server: '', user: '', pass: '', m3u: 'http://h.example/get.php?username=u&password=secret-b&type=m3u', ts: 2 },
    { id: 'c', type: 'xtream', name: 'only here', server: 'http://c.example', user: 'c', pass: 'secret-c', m3u: '', ts: 3 }
  ]);
  var backup = JSON.parse(Settings.exportBackup());
  assert.ok(JSON.stringify(backup).indexOf('secret') < 0);
  backup.profiles = backup.profiles.filter(function (p) { return p.id !== 'c'; });
  Settings.importBackup(JSON.stringify(backup));
  var list = Settings.getProfiles();
  var byId = {};
  list.forEach(function (p) { byId[p.id] = p; });
  assert.strictEqual(byId.a.pass, 'secret-a');
  assert.ok(byId.b.m3u.indexOf('password=secret-b') >= 0);
  assert.strictEqual(byId.c.pass, 'secret-c', 'a saved profile missing from the backup stays');
  assert.strictEqual(list.length, 3);
});

check('the EPG link leaves the backup without its password, and a restore does not erase the saved one', function () {
  reset();
  Settings.set('epgUrl', 'http://h.example/xmltv.php?username=u&password=pw&key=k');
  var raw = Settings.exportBackup();
  assert.ok(raw.indexOf('pw') < 0 && raw.indexOf('key=k') < 0, raw);
  assert.ok(raw.indexOf('username=u') >= 0);
  Settings.importBackup(raw);
  assert.ok(Settings.get('epgUrl').indexOf('password=pw') >= 0);
});

check('adult categories are recognised, including 18+ and Arabic, but not Adult Swim', function () {
  reset();
  Settings.set('pin', '1111'); Settings.set('pinOn', true); Settings.set('lockAdult', true);
  ['XXX', 'Adults', '18+ Movies', 'Movies +18', 'FHD | Adult', 'Porn HD', 'NSFW', 'أفلام للكبار', 'Erotic Cinema', 'adult-only'].forEach(function (n) {
    assert.strictEqual(Settings.catLocked(n), true, n);
  });
  ['Adult Swim', 'Action', 'Family 1080', 'Kids', 'Sports HD', 'Documentary 2018'].forEach(function (n) {
    assert.strictEqual(Settings.catLocked(n), false, n);
  });
  Settings.set('lockAdult', false);
  assert.strictEqual(Settings.catLocked('XXX'), false);
});

check('five wrong PINs lock the PIN pad for a while, even for the right PIN', function () {
  reset();
  Settings.set('pin', '2580'); Settings.set('pinOn', true);
  var i;
  for (i = 0; i < 4; i++) assert.strictEqual(Settings.pinOk('0000'), false);
  assert.strictEqual(Settings.pinLockLeft(), 0);
  assert.strictEqual(Settings.pinOk('0000'), false);
  assert.ok(Settings.pinLockLeft() > 0);
  assert.strictEqual(Settings.pinOk('2580'), false, 'still locked');
  var st = JSON.parse(store['iptv_pinfail']);
  st.until = Date.now() - 1000;
  store['iptv_pinfail'] = JSON.stringify(st);
  assert.strictEqual(Settings.pinLockLeft(), 0);
  assert.strictEqual(Settings.pinOk('2580'), true);
  assert.strictEqual(JSON.parse(store['iptv_pinfail']).n, 0, 'a right PIN clears the count');
});

check('saved adult titles are locked only while the adult lock is on', function () {
  reset();
  Settings.set('pin', '1234'); Settings.set('pinOn', true); Settings.set('lockAdult', true);
  assert.strictEqual(Settings.entryLocked({ name: 'Some Film', adult: true }), true, 'a saved adult mark locks');
  assert.strictEqual(Settings.entryLocked({ name: 'XXX Night' }), true, 'an adult-looking name locks an old entry');
  assert.strictEqual(Settings.entryLocked({ name: 'Ep 1', _cont: { adult: true } }), true, 'a Continue Watching card keeps the mark');
  assert.strictEqual(Settings.entryLocked({ name: 'Finding Nemo' }), false);
  Settings.set('lockAdult', false);
  assert.strictEqual(Settings.entryLocked({ name: 'Some Film', adult: true }), false, 'lock off: nothing is locked');
  assert.strictEqual(Settings.isAdultName('Adults 18+'), true);
  assert.strictEqual(Settings.isAdultName(''), false);
});

if (failed) { console.error(failed + ' failed'); process.exit(1); }
console.log('settings tests passed');
