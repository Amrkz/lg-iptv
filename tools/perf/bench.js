// Performance harness for the LG webOS app, run in desktop Chrome with CPU throttling as a stand-in for the TV.
// Usage: node tools/perf/bench.js [--throttle=6] [--runs=5] [--mode=xtream|m3u] [--only=startup,grid,home,search,mem] [--label=name]
// Needs the mock provider (node tools/perf/mock.js) on PORT (default 8099). Nothing here was run on a real TV.
const { launch, openPage, sleep } = require('./cdp');
const arg = (k, d) => { const a = process.argv.find(x => x.indexOf('--' + k + '=') === 0); return a ? a.split('=')[1] : d; };
const PORT = +(process.env.PORT || 8099), CDP = +(process.env.CDP || 9333);
const THROTTLE = +arg('throttle', 6), RUNS = +arg('runs', 5), MODE = arg('mode', 'xtream'), ONLY = arg('only', 'startup,home,grid,search,mem').split(','), LABEL = arg('label', '');
const base = 'http://127.0.0.1:' + PORT;
const cfg = MODE === 'm3u' ? { type: 'm3u', url: base + '/playlist.m3u' } : { type: 'xtream', server: base, user: 'demo', pass: 'demo', formats: ['m3u8', 'ts'] };
const med = (a) => { const s = a.slice().sort((x, y) => x - y); return s.length ? s[Math.floor((s.length - 1) / 2)] : NaN; };
const p95 = (a) => { const s = a.slice().sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.ceil(s.length * 0.95) - 1)] : NaN; };
const r1 = (n) => Math.round(n * 10) / 10;
const INIT = '(' + function (cfgJson) {
  try { localStorage.setItem('iptv_cfg', cfgJson); localStorage.setItem('iptv_lang', 'en'); } catch (e) {}
  window.__marks = {}; window.__keyLog = [];
  var mo = new MutationObserver(function () {
    var m = window.__marks;
    if (!m.card && document.querySelector('.card')) m.card = performance.now();
    if (!m.cardImg && document.querySelector('.card img[src]')) m.cardImg = performance.now();
  });
  mo.observe(document, { childList: true, subtree: true });
  new PerformanceObserver(function (l) { l.getEntries().forEach(function (e) { if (e.name === 'first-contentful-paint') window.__marks.fcp = e.startTime; }); }).observe({ type: 'paint', buffered: true });
  document.addEventListener('DOMContentLoaded', function () { window.__marks.dcl = performance.now(); });
  window.addEventListener('load', function () { window.__marks.load = performance.now(); });
  window.addEventListener('keydown', function () { window.__k0 = performance.now(); }, true);
  window.addEventListener('keydown', function (e) {
    var rec = { k: e.keyCode, h: performance.now() - window.__k0 };
    window.__cur = rec; window.__keyLog.push(rec);
    requestAnimationFrame(function () { requestAnimationFrame(function () { rec.frame = performance.now() - window.__k0; }); });
  }, false);
}.toString() + ')(' + JSON.stringify(JSON.stringify(cfg)) + ')';
const KEY = { LEFT: [37, 'ArrowLeft'], UP: [38, 'ArrowUp'], RIGHT: [39, 'ArrowRight'], DOWN: [40, 'ArrowDown'], ENTER: [13, 'Enter'], BACK: [27, 'Escape'] };

async function session() {
  const page = await openPage(CDP);
  const { send, evaluate } = page;
  await send('Page.enable'); await send('Runtime.enable'); await send('Performance.enable'); await send('Network.enable'); await send('HeapProfiler.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await send('Network.setCacheDisabled', { cacheDisabled: false });
  await send('Page.addScriptToEvaluateOnNewDocument', { source: INIT });
  if (THROTTLE > 1) await send('Emulation.setCPUThrottlingRate', { rate: THROTTLE });
  const metrics = async () => { const r = await send('Performance.getMetrics'); const o = {}; r.metrics.forEach(m => { o[m.name] = m.value; }); return o; };
  const key = async (name) => { const [vk, k] = KEY[name]; await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', windowsVirtualKeyCode: vk, key: k, code: k }); await send('Input.dispatchKeyEvent', { type: 'keyUp', windowsVirtualKeyCode: vk, key: k, code: k });
    await evaluate('new Promise(function(r){var t=Date.now();(function w(){if(window.__cur&&window.__cur.frame!==undefined||Date.now()-t>5000)r();else setTimeout(w,5);})();})'); };
  const goto = async (url) => { await send('Page.navigate', { url }); };
  const waitFor = async (expr, ms) => { const t = Date.now(); while (Date.now() - t < (ms || 60000)) { if (await evaluate(expr)) return true; await sleep(50); } return false; };
  const gc = async () => { await send('HeapProfiler.collectGarbage'); await send('HeapProfiler.collectGarbage'); await sleep(100); };
  return Object.assign(page, { metrics, key, goto, waitFor, gc });
}
async function startPage(s) {
  await s.goto(base + '/');
  const ok = await s.waitFor('!!(window.__marks && window.__marks.card)', 120000);
  if (!ok) throw new Error('no card rendered');
  await sleep(1500);
}
const out = {};
function show(name, v) { out[name] = v; console.log(name.padEnd(34), JSON.stringify(v)); }

async function scenarioStartup() {
  const rows = [];
  for (let i = 0; i < RUNS; i++) {
    const c = await launch(CDP); const s = await session();
    try {
      if (i === 0) await profStart(s);
      await s.goto(base + '/');
      await s.waitFor('!!(window.__marks && window.__marks.card)', 120000); await sleep(2500);
      if (i === 0) await profStop(s, 'startup');
      const m = await s.evaluate('JSON.stringify(window.__marks)'); const pm = await s.metrics();
      const mk = JSON.parse(m);
      const res = JSON.parse(await s.evaluate('JSON.stringify(performance.getEntriesByType("resource").map(function(r){return [r.name.split("/").slice(-2).join("/"), Math.round(r.responseEnd)];}).filter(function(r){return /js|css/.test(r[0]);}))'));
      rows.push({ fcp: mk.fcp, dcl: mk.dcl, load: mk.load, card: mk.card, cardImg: mk.cardImg, script: pm.ScriptDuration * 1000, layout: pm.LayoutDuration * 1000, style: pm.RecalcStyleDuration * 1000, nodes: pm.Nodes, heapMB: pm.JSHeapUsedSize / 1048576, layouts: pm.LayoutCount });
    } finally { s.close(); c.close(); }
  }
  const agg = {}; Object.keys(rows[0]).forEach(k => { agg[k] = r1(med(rows.map(r => r[k]))); });
  show('startup(' + MODE + ') median ms', agg);
}

async function openHome(s) { await startPage(s); }
const PROFILE = arg('profile', '');
async function profStart(s) { if (!PROFILE) return; await s.send('Profiler.enable'); await s.send('Profiler.setSamplingInterval', { interval: 300 }); await s.send('Profiler.start'); }
async function profStop(s, tag) { if (!PROFILE) return; const r = (await s.send('Profiler.stop')).profile; const by = {}; const idx = {}; r.nodes.forEach(n => { idx[n.id] = n; }); const dt = r.timeDeltas; r.samples.forEach((id, i) => { const n = idx[id]; const f = n.callFrame; const k = (f.functionName || '(anon)') + ' ' + f.url.split('/').slice(-1)[0] + ':' + f.lineNumber; by[k] = (by[k] || 0) + (dt[i] || 0); }); const top = Object.keys(by).sort((a, b) => by[b] - by[a]).slice(0, 12).map(k => k + ' ' + Math.round(by[k] / 1000) + 'ms'); console.log('PROFILE ' + tag + ' (self time, throttled ' + THROTTLE + 'x)\n  ' + top.join('\n  ')); }
async function keySeq(s, seq) {
  await profStart(s);
  await s.evaluate('window.__keyLog.length=0');
  const m0 = await s.metrics();
  for (let i = 0; i < seq.length; i++) await s.key(seq[i]);
  const m1 = await s.metrics();
  await profStop(s, 'keys');
  const log = JSON.parse(await s.evaluate('JSON.stringify(window.__keyLog)'));
  const h = log.map(l => l.h), f = log.map(l => l.frame).filter(x => x !== undefined);
  const worst = log.map(l => [l.k, r1(l.h), r1(l.frame || -1)]).sort((a, b) => b[2] - a[2]).slice(0, 4);
  return { worst: worst, n: log.length, handler_med: r1(med(h)), handler_p95: r1(p95(h)), frame_med: r1(med(f)), frame_p95: r1(p95(f)), layouts: m1.LayoutCount - m0.LayoutCount, styles: m1.RecalcStyleCount - m0.RecalcStyleCount, layoutMs: r1((m1.LayoutDuration - m0.LayoutDuration) * 1000), styleMs: r1((m1.RecalcStyleDuration - m0.RecalcStyleDuration) * 1000), scriptMs: r1((m1.ScriptDuration - m0.ScriptDuration) * 1000) };
}
function rep(k, n) { const a = []; for (let i = 0; i < n; i++) a.push(k); return a; }

async function scenarioHome() {
  const c = await launch(CDP); const s = await session();
  try {
    await openHome(s);
    const dom = JSON.parse(await s.evaluate('JSON.stringify({cards:document.querySelectorAll(".card").length,nodes:document.getElementsByTagName("*").length,imgs:document.querySelectorAll("img").length,imgsLoading:document.querySelectorAll("img[data-src]").length})'));
    show('home dom', dom);
    await s.evaluate('(document.querySelector(".navbtn.active")||document.querySelector(".navbtn")).focus()');
    const seq = ['DOWN'].concat(rep('RIGHT', 12), ['DOWN'], rep('RIGHT', 12), ['DOWN', 'DOWN'], rep('LEFT', 8), ['UP', 'UP', 'UP']);
    show('home nav keys', await keySeq(s, seq));
  } finally { s.close(); c.close(); }
}

async function scenarioGrid() {
  const c = await launch(CDP); const s = await session();
  try {
    await openHome(s);
    // open the first category chip as a grid (what Enter on "All categories" does)
    const t0 = await s.evaluate('(function(){var c=document.querySelector(".card.chip");if(!c)return -1;window.__g0=performance.now();c.click();return 0;})()');
    if (t0 < 0) { show('grid', 'no chip (m3u or one category)'); return; }
    await s.waitFor('document.querySelectorAll(".row-items.grid .card").length>0', 30000);
    const tRender = await s.evaluate('new Promise(function(r){requestAnimationFrame(function(){requestAnimationFrame(function(){r(performance.now()-window.__g0);});});})');
    const dom = JSON.parse(await s.evaluate('JSON.stringify({cards:document.querySelectorAll(".card").length,nodes:document.getElementsByTagName("*").length})'));
    show('grid open->2 frames ms', r1(tRender)); show('grid dom', dom);
    await sleep(1500);
    await s.evaluate('(document.querySelector(".card")||document.body).focus()');
    const seq = rep('RIGHT', 10).concat(rep('DOWN', 10), rep('LEFT', 6), rep('DOWN', 6), rep('UP', 6));
    show('grid nav keys', await keySeq(s, seq));
    // image loading during a long scroll
    const m0 = await s.metrics();
    await keySeq(s, rep('DOWN', 30));
    const imgs = JSON.parse(await s.evaluate('JSON.stringify({withSrc:document.querySelectorAll("img[src]").length,waiting:document.querySelectorAll("img[data-src]").length})'));
    show('grid imgs after 30 downs', imgs);
  } finally { s.close(); c.close(); }
}

async function scenarioSearch() {
  const c = await launch(CDP); const s = await session();
  try {
    await openHome(s);
    await s.evaluate('document.querySelector(".navbtn[data-cat=search]").click()');
    await s.waitFor('!!document.getElementById("search-input")', 10000);
    const tim = async (q) => s.evaluate('new Promise(function(r){var i=document.getElementById("search-input");var t=performance.now();i.value=' + JSON.stringify(q) + ';i.dispatchEvent(new Event("input"));var d=function(){var secs=document.querySelectorAll(".search-sec");var busy=document.querySelectorAll(".search-status:not(.hidden)").length;var cards=document.querySelectorAll(".search-sec .card").length;if((cards>0&&performance.now()-t>400)||performance.now()-t>20000)r(performance.now()-t);else setTimeout(d,20);};setTimeout(d,350);})');
    show('search first "alpha" ms', r1(await tim('alpha')));
    show('search "nile 1" ms', r1(await tim('nile 1')));
    show('search "24" ms', r1(await tim('24')));
  } finally { s.close(); c.close(); }
}

async function scenarioMem() {
  const c = await launch(CDP); const s = await session();
  try {
    await openHome(s);
    const snap = async (tag) => { await s.gc(); const m = await s.metrics(); const ct = await s.send('Memory.getDOMCounters'); show('mem ' + tag, { heapMB: r1(m.JSHeapUsedSize / 1048576), nodes: ct.nodes, listeners: ct.jsEventListeners, docs: ct.documents }); };
    await snap('baseline');
    const secs = ['live', 'movies', 'series'];
    for (let i = 0; i < 30; i++) {
      await s.evaluate('document.querySelector(".navbtn[data-cat=' + secs[i % 3] + ']").click()');
      await s.waitFor('document.querySelectorAll(".card").length>0', 30000); await sleep(300);
      await s.evaluate('(function(){var c=document.querySelector(".card.chip");if(c)c.click();})()'); await sleep(500);
      await s.key('BACK'); await sleep(300);
    }
    await snap('after 30 section+grid cycles');
    for (let i = 0; i < 30; i++) {
      await s.evaluate('document.querySelector(".navbtn[data-cat=' + secs[i % 3] + ']").click()');
      await s.waitFor('document.querySelectorAll(".card").length>0', 30000); await sleep(200);
    }
    await snap('after 30 more section switches');
  } finally { s.close(); c.close(); }
}

(async () => {
  console.log('== perf bench ' + LABEL + ' mode=' + MODE + ' throttle=' + THROTTLE + 'x runs=' + RUNS + ' (desktop Chrome, NOT the TV)');
  const table = { startup: scenarioStartup, home: scenarioHome, grid: scenarioGrid, search: scenarioSearch, mem: scenarioMem };
  for (const n of ONLY) { if (table[n]) { try { await table[n](); } catch (e) { console.log(n + ' FAILED: ' + e.message); } } }
  process.exit(0);
})();

