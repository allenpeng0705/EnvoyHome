import WebSocket from 'ws'
import fs from 'node:fs'

const port = /127\.0\.0\.1:(\d+)/.exec(fs.readFileSync(new URL('./serve.err', import.meta.url)))[1]
const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
const wsUrl = list[0].webSocketDebuggerUrl
const ws = new WebSocket(wsUrl)
await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej) })
let id = 0
const pending = new Map()
ws.on('message', (raw) => {
  const msg = JSON.parse(String(raw))
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id) }
})
function send(method, params = {}) {
  const mid = ++id
  return new Promise((resolve) => { pending.set(mid, resolve); ws.send(JSON.stringify({ id: mid, method, params })) })
}

const nav = await send('Page.navigate', { url: 'https://example.com/' })
console.log('nav', JSON.stringify(nav).slice(0, 200))
await new Promise((r) => setTimeout(r, 1500))
const obs = await send('Oasis.observeSpatialScene', { mode: 'viewport', includeSnapshot: true })
console.log('obs top keys', Object.keys(obs), 'result keys', obs.result ? Object.keys(obs.result) : 'none')
const r = obs.result ?? obs
console.log('available', r.available, 'rev', r.revision ?? r.provenance?.revisionToken)
console.log((r.sketch || '').slice(0, 600))
const rev = r.revision ?? r.provenance?.revisionToken
const sketch = r.sketch || ''
const hm = /LINK (@e\d+)[^\n]*"Learn more"/.exec(sketch)
console.log('link handle', hm && hm[1])

if (hm) {
  const img = await send('Oasis.captureViewportImage', { handle: hm[1], revision: rev, padding: 3 })
  const ir = img.result ?? img
  console.log('capture keys', Object.keys(ir), 'w/h/bytes', ir.width, ir.height, ir.byteLength, 'data len', ir.data?.length)
  if (ir.data) fs.writeFileSync(new URL('./cdp-crop.png', import.meta.url), Buffer.from(ir.data, 'base64'))
  const res = await send('Oasis.resolveSceneHandle', { handle: hm[1], revision: rev })
  console.log('resolve', JSON.stringify(res.result ?? res).slice(0, 500))
  const click = await send('Oasis.clickHandle', { handle: hm[1], revision: rev })
  console.log('click', JSON.stringify(click.result ?? click).slice(0, 500))
  const diff = await send('Oasis.diffSpatialScene', { mode: 'viewport', sinceRevision: rev })
  console.log('diff', JSON.stringify(diff.result ?? diff).slice(0, 800))
}

// does the CDP surface expose more than the TS SDK? probe an error for an unknown method
const bad = await send('Oasis.drag', { from: { x: 10, y: 10 }, to: { x: 20, y: 20 } })
console.log('drag bare', JSON.stringify(bad).slice(0, 300))
ws.close()
