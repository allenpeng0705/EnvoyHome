import * as Oasis from '@oasiswww/browser'
import http from 'node:http'
const server = http.createServer((req, res) => {
  if (req.url === '/slow.js') { setTimeout(() => { res.writeHead(200, {'content-type':'application/javascript'}); res.end("document.getElementById('flag').textContent='loaded'; document.title='Slow done'") }, 1200); return }
  if (req.url === '/slow') { res.writeHead(200, {'content-type':'text/html'}); res.end('<!doctype html><title>Slow start</title><h1>Slow</h1><div id="flag">pending</div><script src="/slow.js"></script>'); return }
  res.writeHead(200, {'content-type':'text/html'}); res.end('<title>Plain</title><p>plain</p>')
})
await new Promise(r => server.listen(0, '127.0.0.1', r))
const origin = `http://127.0.0.1:${server.address().port}`
const s = await Oasis.launch({ html: '<title>Start</title>hi', headless: true })
try {
  let t = Date.now(); await s.open(origin + '/slow'); console.log('open ms', Date.now() - t, 'title', s.title, 'flag', await s.evaluate("document.getElementById('flag').textContent"))
  t = Date.now(); await s.reload(); console.log('reload ms', Date.now() - t, 'title', s.title, 'flag', await s.evaluate("document.getElementById('flag').textContent"))
  t = Date.now(); await s.evaluate("document.querySelector('#flag').textContent='pending'; document.title='reset'"); await s.open(origin + '/plain'); console.log('open plain ms', Date.now() - t, 'title', s.title)
  console.log('types: waitForLoadState', typeof s.waitForLoadState, 'waitForNavigation', typeof s.waitForNavigation, 'setViewportSize', typeof s.setViewportSize)
} finally { await s.close(); server.close() }
