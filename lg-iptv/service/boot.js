// Standalone start. The TV's service bus does not always launch this
// service, and playback then stays on the browser User-Agent.
var fs = require('fs');
var proxy = require('./proxy');

function log(line) {
  try { fs.appendFileSync('/tmp/kayan-proxy.log', String(line) + '\n'); } catch (e) {}
}

process.on('uncaughtException', function (err) {
  log('uncaught ' + String(err && err.stack || err).slice(0, 600));
});

proxy.listen(18491, function (err, port) {
  log(err ? String(err.message || err) : ('boot ' + port));
});
