import * as Oasis from '@oasiswww/browser'
import http from 'node:http'
let seen = []
const proxy = http.createServer((req, res) => {
  seen.push('GET ' + req.url)
  res.writeHead(502, {'content-type':'text/plain'}); res.end('proxy hit')
})
proxy.on('connect', (req, socket) => { seen.push('CONNECT ' + req.url); socket.destroy() })
await new Promise(r => proxy.listen(0, '127.0.0.1', r))
const proxyUrl = `http://127.0.0.1:${proxy.address().port}`
for (const k of ['HTTP_PROXY','HTTPS_PROXY','ALL_PROXY','http_proxy','https_proxy','all_proxy']) process.env[k] = proxyUrl
process.env.NO_PROXY = ''
console.log('env proxy', proxyUrl)
const s = await Oasis.launch({ html: '<title>proxy test</title><p>start</p>', headless: true })
try {
  let err = null
  try { await s.open('http://example.com/') } catch (e) { err = String(e).slice(0,200) }
  console.log('open err', err)
  console.log('title', s.title)
  console.log('proxy seen', seen.slice(0,10))
} finally { await s.close(); proxy.close() }
