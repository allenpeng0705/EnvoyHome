import { spawn } from 'node:child_process'
import http from 'node:http'
import WebSocket from 'ws'

const html = `<!doctype html><title>CDP select/drag</title><h1>CDP select/drag</h1>
<label>Color <select id="color"><option value="r">Red</option><option value="g">Green</option></select></label>
<div id="box" style="width:80px;height:80px;background:#c33;margin:20px">drag me</div>
<div id="zone" style="width:200px;height:100px;border:2px solid #333">drop zone</div>
<div id="out">none</div>
<script>
let dragging=false;
box.addEventListener('pointerdown',()=>{dragging=true; out.textContent='down'});
zone.addEventListener('pointerup',()=>{ if(dragging) out.textContent='dropped' });
</script>`

const server = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end(html) })
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const url = `http://127.0.0.1:${server.address().port}/`

const child = spawn(process.execPath, ['node_modules/@oasiswww/browser/bin/oasis.mjs', 'serve', '--port=0', '--headless'], { stdio: ['ignore', 'pipe', 'pipe'] })
let err = ''
const port = await new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error('no port ' + err)), 20000)
  child.stderr.on('data', (d) => { err += d; const m = /127\.0\.0\.1:(\d+)/.exec(err); if (m) { clearTimeout(t); resolve(m[1]) } })
})
const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
const ws = new WebSocket(list[0].webSocketDebuggerUrl)
await new Promise((r) => ws.once('open', r))
let id = 0; const pending = new Map()
ws.on('message', (raw) => { const m = JSON.parse(String(raw)); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id) } })
const send = (method, params = {}) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })) })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

console.log('navigate', JSON.stringify(await send('Page.navigate', { url })).slice(0, 200))
await sleep(800)
let obs = await send('Oasis.observeSpatialScene', { mode: 'viewport', includeSnapshot: true })
let r = obs.result
console.log('obs available', r.available, 'rev', r.revision)
let sel = r.snapshot.nodes.find((n) => n.kind === 'SELECT')
console.log('select node', sel?.handle, sel?.state)
let sr = await send('Oasis.selectOption', { handle: sel.handle, revision: r.revision, value: 'g' })
console.log('selectOption', JSON.stringify(sr.result ?? sr).slice(0, 600))
obs = await send('Oasis.observeSpatialScene', { mode: 'viewport', includeSnapshot: true }); r = obs.result
sel = r.snapshot.nodes.find((n) => n.kind === 'SELECT')
console.log('after select value', sel?.state?.value)

let box = r.snapshot.nodes.find((n) => n.name === 'drag me')
let zone = r.snapshot.nodes.find((n) => n.name === 'drop zone')
let out = r.snapshot.nodes.find((n) => n.text === 'none' || n.name === 'none')
console.log('box', box?.handle, box?.cssRect, 'zone', zone?.handle, zone?.cssRect, 'out', out?.handle)
if (box && zone) {
  const from = { x: box.cssRect.x + box.cssRect.w / 2, y: box.cssRect.y + box.cssRect.h / 2 }
  const to = { x: zone.cssRect.x + zone.cssRect.w / 2, y: zone.cssRect.y + zone.cssRect.h / 2 }
  const dr = await send('Oasis.drag', { from, to, coordinateSpace: 'document', steps: 8 })
  console.log('drag result', JSON.stringify(dr.result ?? dr).slice(0, 500))
  await sleep(200)
  obs = await send('Oasis.observeSpatialScene', { mode: 'viewport', includeSnapshot: true }); r = obs.result
  console.log('after drag out:', r.sketch.split('\n').filter((l) => /none|dropped|down/.test(l)).join(' | '))
}
ws.close(); child.kill('SIGKILL'); server.close()
setTimeout(() => process.exit(0), 300)
