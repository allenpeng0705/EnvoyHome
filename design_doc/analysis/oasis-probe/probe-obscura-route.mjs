import http from 'node:http'
import { chromium } from '/Users/shileipeng/Documents/mygithub/EnvoyHome/packages/daemon/node_modules/playwright/index.mjs'
const server = http.createServer((req,res)=>{
  if (req.url === '/img') { res.writeHead(200, {'content-type':'image/png'}); res.end('x'); return }
  res.writeHead(200, {'content-type':'text/html'})
  res.end('<!doctype html><title>Obscura SSRF test</title><h1>hi</h1><img src="http://169.254.169.254/latest/meta-data/"><img src="/img">')
})
await new Promise(r=>server.listen(0,'127.0.0.1',r))
const url = `http://127.0.0.1:${server.address().port}/`
const browser = await chromium.connectOverCDP('http://127.0.0.1:9333')
try {
  const ctx = browser.contexts()[0]
  console.log('contexts', browser.contexts().length, 'pages', ctx.pages().length)
  const page = await ctx.newPage()
  const hits = []
  await page.route('**/*', (route) => {
    const u = route.request().url(); hits.push(u)
    if (u.includes('169.254.169.254')) return route.abort('blockedbyclient')
    return route.continue()
  })
  await page.goto(url, {waitUntil:'domcontentloaded', timeout:15000}).catch(e=>console.log('goto err', String(e).slice(0,200)))
  await page.waitForTimeout(800)
  console.log('route hits', hits.length, hits.filter(u=>u.includes('169.254')).length ? 'SSRF URL SEEN & ABORTED' : 'SSRF URL NOT SEEN')
  console.log('hits:', hits.map(u=>u.slice(0,90)).slice(0,8))
  await page.close()
} finally { await browser.close(); server.close() }
