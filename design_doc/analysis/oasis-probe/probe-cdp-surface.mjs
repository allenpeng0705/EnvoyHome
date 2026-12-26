import { spawn } from 'node:child_process'
import WebSocket from 'ws'

const child = spawn(process.execPath, ['node_modules/@oasiswww/browser/bin/oasis.mjs', 'serve', '--port=0', '--headless'], { stdio: ['ignore', 'pipe', 'pipe'] })
let err = ''
const port = await new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error('no port: ' + err)), 20000)
  child.stderr.on('data', (d) => { err += d; const m = /127\.0\.0\.1:(\d+)/.exec(err); if (m) { clearTimeout(t); resolve(m[1]) } })
})

for (const path of ['/json/version', '/json/version/', '/json/list', '/json/list/']) {
  const r = await fetch(`http://127.0.0.1:${port}${path}`)
  const text = await r.text()
  console.log('HTTP', path, '->', r.status, text.slice(0, 100).replace(/\n/g, ' '))
}

const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
const ws = new WebSocket(list[0].webSocketDebuggerUrl)
await new Promise((r) => ws.once('open', r))
let id = 0
const pending = new Map()
const events = []
ws.on('message', (raw) => {
  const m = JSON.parse(String(raw))
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id) }
  else if (m.method) events.push(m)
})
const send = (method, params = {}) => new Promise((resolve) => { const i = ++id; const t = setTimeout(() => { pending.delete(i); resolve({ error: { code: 'TIMEOUT', message: 'no response in 4s' } }) }, 4000); pending.set(i, (m) => { clearTimeout(t); resolve(m) }); ws.send(JSON.stringify({ id: i, method, params })) })

const targets = await send('Target.getTargets')
console.log('\nTarget.getTargets', JSON.stringify(targets).slice(0, 1200))
const targetId = targets.result?.targetInfos?.[0]?.targetId
console.log('targetId', targetId)

for (const [method, params] of [
  ['Browser.getVersion', {}],
  ['Browser.close', {}],
  ['Target.getBrowserContexts', {}],
  ['Target.getTargetInfo', { targetId }],
  ['Target.attachToTarget', { targetId, flatten: true }],
  ['Target.attachToTarget', { targetId, flatten: false }],
  ['Target.setDiscoverTargets', { discover: true }],
  ['Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }],
  ['Target.createTarget', { url: 'https://example.com/' }],
  ['Target.createBrowserContext', {}],
  ['Target.detachFromTarget', {}],
  ['Runtime.enable', {}],
  ['Runtime.evaluate', { expression: '1+1' }],
  ['Page.getLayoutMetrics', {}],
  ['Page.setLifecycleEventsEnabled', { enabled: true }],
  ['Page.addScriptToEvaluateOnNewDocument', { source: '1' }],
  ['Page.getFrameTree', {}],
  ['Network.setExtraHTTPHeaders', { headers: {} }],
  ['Network.setBypassServiceWorker', { bypass: true }],
  ['Fetch.enable', {}],
  ['Page.setBypassCSP', { enabled: true }],
  ['Page.enable', {}],
  ['Emulation.setDeviceMetricsOverride', { width: 800, height: 600, deviceScaleFactor: 1, mobile: false }],
  ['Page.navigate', { url: 'https://example.com/' }],
]) {
  const r = await send(method, params)
  const out = r.error ? `ERR ${r.error.code} ${JSON.stringify(r.error.message).slice(0, 150)}` : `OK ${JSON.stringify(r.result).slice(0, 300)}`
  console.log(method.padEnd(42), out)
}
console.log('\nEVENTS seen:', [...new Set(events.map((e) => e.method))].join(', ').slice(0, 1000) || '(none)')
ws.close(); child.kill('SIGKILL')
