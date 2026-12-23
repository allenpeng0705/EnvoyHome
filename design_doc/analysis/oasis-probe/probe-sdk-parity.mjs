import * as Oasis from '@oasiswww/browser'
import http from 'node:http'
import fs from 'node:fs/promises'
import path from 'node:path'

const ROOT = '/tmp/oasis-deep/sdk-parity'
await fs.rm(ROOT, { recursive: true, force: true }).catch(() => {})
await fs.mkdir(path.join(ROOT, 'profile'), { recursive: true })
await fs.mkdir(path.join(ROOT, 'downloads'), { recursive: true })
const uploadFile = path.join(ROOT, 'upload.txt')
await fs.writeFile(uploadFile, 'hello upload')

const pageHtml = `<!doctype html><html><head><title>Parity Page</title></head><body>
<h1>Parity Page</h1>
<form id="f">
  <label>Name <input id="name" name="name" placeholder="name"></label>
  <label>Color <select id="color" name="color"><option value="r">Red</option><option value="g">Green</option></select></label>
  <label><input type="checkbox" id="agree"> Agree</label>
  <label>Upload <input id="up" type="file" name="up"></label>
  <textarea id="notes" name="notes"></textarea>
  <button id="go" type="button">Go</button>
</form>
<div id="dyn"></div>
<p><a id="dl" download="sample.txt" href="/file">download file</a></p>
<p><a id="next" href="/next">next page</a></p>
<div style="height:2000px"></div>
<script>
  setTimeout(() => { const b = document.createElement('button'); b.id='late'; b.textContent='Late'; document.getElementById('dyn').appendChild(b); }, 900);
  document.getElementById('go').addEventListener('click', () => { document.title = 'Clicked!' })
</script></body></html>`

const server = http.createServer((req, res) => {
  if (req.url === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(pageHtml); return }
  if (req.url === '/next') { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!doctype html><title>Next page</title><h1>Second</h1><a href="/">home</a>'); return }
  if (req.url === '/file') { res.writeHead(200, { 'content-type': 'text/plain', 'content-disposition': 'attachment; filename="sample.txt"' }); res.end('download body'); return }
  res.writeHead(404); res.end('nope')
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const origin = `http://127.0.0.1:${server.address().port}`

function say(...a) { console.log(...a) }
function short(v) { const s = typeof v === 'string' ? v : JSON.stringify(v); return (s ?? String(v)).slice(0, 300) }

const session = await Oasis.launch({
  url: origin + '/', viewport: { width: 1000, height: 700 }, headless: true,
  profileDir: path.join(ROOT, 'profile'), downloadsDir: path.join(ROOT, 'downloads'),
  userAgent: 'EnvoyProbe/1.0', colorScheme: 'dark',
})
try {
  say('== methods ==')
  const proto = Object.getPrototypeOf(session)
  say('proto methods:', Object.getOwnPropertyNames(proto).filter((k) => k !== 'constructor' && k !== 'then').join(','))
  say('own keys:', Object.keys(session).join(','))
  say('typeof route/evaluate/goto/waitForLoadState:', typeof session.route, typeof session.evaluate, typeof session.goto, typeof session.waitForLoadState)

  say('\n== basics ==')
  say('url', session.url, '| title', session.title)
  say('UA', await session.evaluate('navigator.userAgent'))
  say('viewport', await session.evaluate('innerWidth+"x"+innerHeight'), 'colorScheme', await session.evaluate("matchMedia('(prefers-color-scheme: dark)').matches"))

  say('\n== evaluate ==')
  say('eval 1+1 ->', await session.evaluate('1+1'))
  say('eval async ->', await session.evaluate('(async()=>{await new Promise(r=>setTimeout(r,50));return 7})()'))
  say('eval typeof document ->', await session.evaluate('typeof document.body'))
  say('html() includes form:', (await session.html()).includes('id="f"'))

  say('\n== waitForSelector (late button at 900ms) ==')
  const t0 = Date.now()
  await session.waitForSelector('#late', { timeoutMs: 5000 })
  say('waitForSelector ok in ms', Date.now() - t0)
  say('late text', await session.evaluate("document.getElementById('late').textContent"))
  await session.waitForScript("document.getElementById('late') !== null", { timeoutMs: 1000 })
  say('waitForScript ok')
  say('waitForLoadState type', typeof session.waitForLoadState, 'waitForNavigation type', typeof session.waitForNavigation)

  say('\n== observe / find ==')
  const obs = await session.observeSpatialScene({ mode: 'viewport' })
  say('sketch bytes', Buffer.byteLength(obs.sketch), 'nodes', obs.snapshot.nodes.length)
  const found = await session.findInScene({ query: 'Late', kind: 'BUTTON' })
  say('find Late matches', found.matches?.length, short(found.matches?.[0]?.handle))
  const nodes = obs.snapshot.nodes
  const f = nodes.find((n) => n.kind === 'INPUT' && n.state.inputType === 'file')
  say('file input node', f ? { h: f.handle, type: f.state.inputType, name: f.name } : 'not found')

  say('\n== setInputFiles ==')
  if (f) {
    const r = await session.setInputFiles({ handle: f.handle, files: [uploadFile], revision: obs.provenance.revisionToken })
    say('setInputFiles result', short(r))
    say('file name in DOM', await session.evaluate("document.getElementById('up').files[0]?.name"))
  }

  say('\n== fillForm (name + notes) ==')
  const byText = (q, kind) => { const n = nodes.find((x) => x.kind === kind && x.name.includes(q)); return n?.handle }
  say('nodes:', nodes.map(n => [n.kind, n.handle, n.name]).filter(x=>['INPUT','TEXTAREA','BUTTON','SELECT'].includes(x[0])).map(x=>x.join(':')).join(' | '))
  const nameH = byText('Name', 'INPUT'), notesH = nodes.find(n=>n.kind==='TEXTAREA')?.handle
  say('handles', nameH, notesH)
  const form = await session.fillForm({ revision: obs.provenance.revisionToken, fields: [{ handle: nameH, text: 'Ada', clear: true }, { handle: notesH, text: 'hello' }] })
  say('fillForm result', short(form))
  say('values', await session.evaluate("document.getElementById('name').value + '|' + document.getElementById('notes').value"))

  say('\n== clickHandle ==')
  const go = nodes.find((n) => n.kind === 'BUTTON' && n.name === 'Go')
  const clicked = await session.clickHandle({ handle: go.handle, revision: obs.provenance.revisionToken })
  say('click result', short(clicked))
  say('title after', session.title)

  say('\n== scroll ==')
  const scr = await session.scroll({ y: 600 })
  say('scroll result', short(scr))

  say('\n== pressKey ==')
  const pk = await session.pressKey('Tab')
  say('pressKey result', short(pk))

  say('\n== screenshot ==')
  const png = await session.renderPng()
  say('png bytes', png.byteLength)
  const obs2 = await session.observeSpatialScene({ mode: 'viewport' })
  await fs.writeFile(path.join(ROOT, 'shot.png'), png)
  const hnode = obs2.snapshot.nodes.find((n) => n.name.includes('Parity Page')) ?? obs2.snapshot.nodes[0]
  try {
    const crop = await session.renderPng({ handle: hnode.handle, revision: obs2.provenance.revisionToken, padding: 4 })
    say('crop bytes', crop.byteLength, 'handle', hnode.handle)
  } catch (e) { say('crop error', e.message) }
  try {
    const full = await session.renderPng({ fullDocument: true })
    say('fullDocument png bytes', full.byteLength)
  } catch (e) { say('fullDocument error', e.message) }

  say('\n== navigation link -> next -> back ==')
  const nextNode = obs2.snapshot.nodes.find((n) => n.kind === 'LINK' && n.name === 'next page')
  if (nextNode) { const c = await session.clickHandle({ handle: nextNode.handle, revision: obs2.provenance.revisionToken }); say('click next', short(c)); say('url now', session.url, 'title', session.title) }
  try { await session.back(); say('back ->', session.url, session.title) } catch (e) { say('back error', e.message) }

  say('\n== download ==')
  const obs3 = await session.observeSpatialScene({ mode: 'viewport' })
  const dl = obs3.snapshot.nodes.find((n) => n.kind === 'LINK' && (n.name || '').includes('download'))
  say('dl handle', dl?.handle)
  if (dl) {
    const c = await session.clickHandle({ handle: dl.handle, revision: obs3.provenance.revisionToken })
    say('click dl', short(c))
    try {
      const dls = await session.listDownloads({ waitForPending: true })
      say('downloads', dls.map((d) => ({ name: d.suggestedFilename, state: d.state, bytes: d.byteLength, saved: d.savedPath })))
      if (dls[0]?.savedPath) say('download content:', await fs.readFile(dls[0].savedPath, 'utf8').catch((e) => 'ERR ' + e.message))
    } catch (e) { say('listDownloads error', e.message) }
  }

  say('\n== persistence ==')
  await session.evaluate("localStorage.setItem('oasis_probe','kept'); document.cookie='oasis_cookie=yes; Path=/'")
  say('set localStorage/cookie')
  await session.close()

  const session2 = await Oasis.launch({ url: origin + '/', viewport: { width: 1000, height: 700 }, headless: true, profileDir: path.join(ROOT, 'profile'), downloadsDir: path.join(ROOT, 'downloads') })
  try {
    say('reopen localStorage:', await session2.evaluate("localStorage.getItem('oasis_probe')"))
    say('reopen cookie:', await session2.evaluate('document.cookie'))
  } finally { await session2.close() }
} finally {
  try { await session.close() } catch {}
  server.close()
}
