// Synthetic Xtream / M3U provider + static server for performance runs. No real credentials anywhere.
// node tools/perf/mock.js   (env: PORT, LIVE, MOVIES, SERIES, CATS, M3U)
const http = require('http'), fs = require('fs'), path = require('path'), zlib = require('zlib');
const PORT = +(process.env.PORT || 8099);
const N = { live: +(process.env.LIVE || 10000), movies: +(process.env.MOVIES || 10000), series: +(process.env.SERIES || 3000) };
const CATS = +(process.env.CATS || 60);
const M3U_N = +(process.env.M3U || 20000);
// LAT=1: answer like a real panel (categories ~400 ms, each shelf 200-1300 ms, measured on a real provider from the TV)
const LAT = process.env.LAT === '1';
const later = (ms, f) => (LAT ? setTimeout(f, ms) : f());
const ROOT = path.resolve(__dirname, '../../lg-iptv');
const WORDS = ['Alpha', 'Nile', 'Royal', 'Sky', 'Sport', 'News', 'Cinema', 'Kids', 'Gold', 'Prime', 'Action', 'Drama', 'Comedy', 'Planet', 'Star', 'Mega'];
const AR = ['\u0627\u0644\u0646\u064A\u0644', '\u0627\u0644\u0631\u064A\u0627\u0636\u0629', '\u0623\u062E\u0628\u0627\u0631', '\u0633\u064A\u0646\u0645\u0627', '\u0623\u0637\u0641\u0627\u0644'];
function name(i, kind) { return WORDS[i % 16] + ' ' + WORDS[(i * 7) % 16] + ' ' + (kind === 'live' ? 'HD ' : '') + i + (i % 9 === 0 ? ' ' + AR[i % 5] : '') + (kind === 'movies' && i % 5 === 0 ? ' (2020)' : ''); }
const img = (i) => 'http://127.0.0.1:' + PORT + '/img/' + i + '.png';
function cats(kind, n) { const o = []; for (let c = 1; c <= n; c++) o.push({ category_id: String(c), category_name: (kind === 'live' ? 'LIVE ' : kind === 'movies' ? 'VOD ' : 'SERIES ') + WORDS[c % 16] + ' ' + c, parent_id: 0 }); return o; }
const data = { live: [], movies: [], series: [] };
for (let i = 1; i <= N.live; i++) data.live.push({ num: i, name: name(i, 'live'), stream_type: 'live', stream_id: i, stream_icon: img(i % 400), epg_channel_id: 'ch' + i, added: '1600000000', category_id: String(1 + (i % CATS)), custom_sid: '', tv_archive: i % 10 === 0 ? 1 : 0, direct_source: '', tv_archive_duration: 0 });
for (let i = 1; i <= N.movies; i++) data.movies.push({ num: i, name: name(i, 'movies'), stream_type: 'movie', stream_id: 100000 + i, stream_icon: img(1000 + i % 600), rating: String((i % 90) / 10), added: '1600000000', category_id: String(1 + (i % CATS)), container_extension: 'mp4', direct_source: '' });
for (let i = 1; i <= N.series; i++) data.series.push({ num: i, name: name(i, 'series'), series_id: 200000 + i, cover: img(2000 + i % 300), plot: 'A synthetic series number ' + i, genre: 'Drama', releaseDate: '2019-01-01', rating: '7.4', category_id: String(1 + (i % CATS)) });
const catList = { live: cats('live', CATS), movies: cats('movies', CATS), series: cats('series', CATS) };
// a PNG poster 342x513 with a gradient + noise so decode/upload work is realistic (the cache is per URL)
function crc32(buf) { let c, crc = ~0; for (let n = 0; n < buf.length; n++) { c = (crc ^ buf[n]) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crc = (crc >>> 8) ^ c; } return ~crc >>> 0; }
function chunk(type, d) { const len = Buffer.alloc(4); len.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(type), d]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, crc]); }
function png(w, h, seed) {
  const raw = Buffer.alloc((w * 3 + 1) * h); let s = seed * 2654435761 >>> 0;
  for (let y = 0; y < h; y++) { const o = y * (w * 3 + 1); raw[o] = 0; for (let x = 0; x < w; x++) { s = (s * 1664525 + 1013904223) >>> 0; const nz = (s >>> 24) & 31; raw[o + 1 + x * 3] = (x * 255 / w + seed * 7 + nz) & 255; raw[o + 2 + x * 3] = (y * 255 / h + nz) & 255; raw[o + 3 + x * 3] = (seed * 29 + nz * 3) & 255; } }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 1 })), chunk('IEND', Buffer.alloc(0))]);
}
const pngs = []; for (let i = 0; i < 8; i++) pngs.push(png(342, 513, i + 1));
function m3u() {
  const out = ['#EXTM3U'];
  for (let i = 1; i <= M3U_N; i++) {
    const kind = i % 10 < 6 ? 'live' : i % 10 < 9 ? 'movie' : 'series';
    out.push('#EXTINF:-1 tvg-id="c' + i + '" tvg-name="' + name(i, 'live') + '" tvg-logo="' + img(i % 500) + '" group-title="Group ' + (i % 80) + '",' + name(i, 'live'));
    out.push('http://example.invalid/' + (kind === 'live' ? 'live' : kind) + '/u/p/' + i + (kind === 'live' ? '.m3u8' : '.mp4'));
  }
  return out.join('\n');
}
const types = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json' };
http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  const cors = { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-cache' };
  const json = (o) => { res.writeHead(200, Object.assign({ 'Content-Type': 'application/json' }, cors)); res.end(JSON.stringify(o)); };
  if (u.pathname === '/player_api.php') {
    const a = u.searchParams.get('action'), c = u.searchParams.get('category_id');
    const kind = /live/.test(a || '') ? 'live' : /vod/.test(a || '') ? 'movies' : /series/.test(a || '') ? 'series' : '';
    if (!a) return json({ user_info: { auth: 1, status: 'Active', exp_date: '0', allowed_output_formats: ['m3u8', 'ts'] }, server_info: {} });
    if (/categories/.test(a)) return later(400, () => json(catList[kind]));
    if (/_streams$|^get_series$/.test(a)) return later(c ? 200 + ((+c * 37) % 11) * 110 : 1500, () => json(c ? data[kind].filter(x => x.category_id === c) : data[kind]));
    if (a === 'get_short_epg') return json({ epg_listings: [] });
    return json({});
  }
  if (u.pathname === '/playlist.m3u') { res.writeHead(200, Object.assign({ 'Content-Type': 'text/plain' }, cors)); return res.end(m3u()); }
  const im = u.pathname.match(/^\/img\/(\d+)\.png$/);
  if (im) { res.writeHead(200, Object.assign({ 'Content-Type': 'image/png', 'Cache-Control': 'max-age=3600' })); return res.end(pngs[+im[1] % 8]); }
  let f = path.join(ROOT, u.pathname === '/' ? 'index.html' : decodeURIComponent(u.pathname));
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end('nf'); }
  res.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  fs.createReadStream(f).pipe(res);
}).listen(PORT, '127.0.0.1', () => console.log('mock on ' + PORT + ' live=' + N.live + ' movies=' + N.movies + ' series=' + N.series));

