import { spawn } from 'node:child_process'
import WebSocket from 'ws'
const child = spawn(process.execPath, ['node_modules/@oasiswww/browser/bin/oasis.mjs', 'serve', '--port=0', '--headless'], { stdio: ['ignore', 'pipe', 'pipe'] })
let err = ''
const port = await new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error('no port: ' + err)), 20000)
  child.stderr.on('data', (d) => { err += d; const m = /127\.0\.0\.1:(\d+)/.exec(err); if (m) { clearTimeout(t); resolve(m[1]) } })
})
const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
const ws = new WebSocket(list[0].webSocketDebuggerUrl)
await new Promise((r) => ws.once('open', r))
let id = 0; const pending = new Map()
ws.on('message', (raw) => { const m = JSON.parse(String(raw)); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id) } })
const send = (method, params = {}) => new Promise((resolve) => { const i = ++id; pending.set(i, resolve); ws.send(JSON.stringify({ id: i, method, params })) })
for (const [method, params] of [
  ['Network.enable', {}], ['Fetch.enable', {}], ['Page.enable', {}], ['Runtime.enable', {}],
  ['Page.getLayoutMetrics', {}], ['Page.captureScreenshot', { format: 'png' }],
  ['Target.getTargets', {}], ['Emulation.setDeviceMetricsOverride', { width: 800, height: 600, deviceScaleFactor: 1, mobile: false }],
  ['Network.setExtraHTTPHeaders', { headers: {} }], ['Page.addScriptToEvaluateOnNewDocument', { source: '1' }],
  ['Runtime.evaluate', { expression: '1+1' }],
]) {
  const r = await send(method, params)
  const desc = r.error ? `ERROR ${r.error.code} ${String(r.error.message).slice(0, 120)}` : `OK keys=${Object.keys(r.result ?? {}).slice(0, 8).join(',')}`
  console.log(method.padEnd(42), desc)
}
ws.close(); child.kill()
