import * as Oasis from '@oasiswww/browser'

const html = `<!doctype html><html><head><title>Oasis SDL probe</title>
<style>
 body{font:16px/1.4 sans-serif;margin:24px;max-width:720px}
 #banner{position:fixed;left:24px;bottom:24px;background:#fee;border:1px solid #c00;padding:8px;z-index:10}
 .spacer{height:900px}
 .cols{display:flex;flex-direction:row-reverse;gap:30px}
 .card{border:1px solid #aaa;padding:8px;width:200px}
</style></head><body>
<header><h1>Oasis SDL probe</h1><nav><a href="/docs">Docs</a> <a href="/pricing">Pricing</a></nav></header>
<main>
 <form id="f">
  <label>Name <input id="name" name="name" placeholder="Your name" value="Ada"></label>
  <label>Plan <select id="plan" name="plan"><option value="free">Free</option><option value="pro">Pro</option><option value="team">Team</option></select></label>
  <label><input type="checkbox" id="agree" checked> I agree</label>
  <label>Notes <textarea id="notes" placeholder="Notes"></textarea></label>
  <button id="sub" type="button">Submit</button>
  <button id="del" type="button" disabled>Delete</button>
  <div id="status" aria-live="polite">idle</div>
 </form>
 <section aria-label="Order test" class="cols">
   <div class="card"><h2>Alpha</h2><p>first visual</p></div>
   <div class="card"><h2>Beta</h2><p>second visual</p></div>
 </section>
 <div class="spacer"></div>
 <h2 id="far">Far below heading</h2>
 <p>bottom text</p>
</main>
<div id="banner">Cookie banner covering</div>
<script>
 sub.addEventListener('click', () => { status.textContent = 'submitted ' + name.value + ' / ' + plan.value; });
</script>
</body></html>`

const session = await Oasis.launch({ html, viewport: { width: 1000, height: 700 }, headless: true })
try {
  const obs = await session.observeSpatialScene({ mode: 'viewport' })
  console.log('AVAILABLE', obs.available, 'REV', obs.provenance.revisionToken)
  console.log('--- SKETCH ---')
  console.log(obs.sketch)
  console.log('--- SNAPSHOT STATS ---')
  const snap = obs.snapshot
  console.log('nodes', snap.nodes.length, 'truncatedNodeCount', snap.truncatedNodeCount)
  console.log('orderDivergence', JSON.stringify(snap.orderDivergence))
  console.log('offscreenSummary', JSON.stringify(snap.offscreenSummary))
  const interesting = snap.nodes.filter((n) => ['INPUT', 'SELECT', 'TEXTAREA', 'CHECKBOX', 'BUTTON', 'LINK'].includes(n.kind))
  for (const n of interesting) {
    console.log(JSON.stringify({ handle: n.handle, kind: n.kind, name: n.name, rect: n.rect, cssRect: n.cssRect, visibility: n.visibility, state: n.state, child: n.childrenHandles, overlaps: n.overlaps }))
  }
  console.log('--- FIND ---')
  const found = await session.findInScene({ query: 'Submit', kind: 'BUTTON' })
  console.log(JSON.stringify(found).slice(0, 1200))

  const sub = interesting.find((n) => n.kind === 'BUTTON' && n.name === 'Submit')
  const rev = obs.provenance.revisionToken
  console.log('--- RESOLVE ---')
  console.log(JSON.stringify(session.resolveSceneHandle(sub.handle, rev)))
  console.log('--- CLICK ---')
  const clicked = await session.clickHandle({ handle: sub.handle, revision: rev })
  console.log(JSON.stringify(clicked))
  console.log('--- DIFF after click ---')
  const diff = await session.diffSpatialScene({ sinceRevision: rev, mode: 'viewport' })
  console.log('available', diff.available, 'baselineMissing', diff.baselineMissing)
  if (diff.available && !diff.baselineMissing) console.log(diff.diff.text)
  console.log('--- STALE CLICK ---')
  const stale = await session.clickHandle({ handle: sub.handle, revision: rev })
  console.log(JSON.stringify(stale))
  console.log('--- SUBTREE ---')
  const formNode = snap.nodes.find((n) => n.kind === 'FORM')
  if (formNode) {
    const subobs = await session.observeSpatialScene({ mode: 'subtree', handle: formNode.handle })
    console.log('subtree head:', subobs.sketch.split('\n').slice(0, 12).join('\n').slice(0, 2000))
  }
  console.log('--- DOCUMENT ---')
  const docobs = await session.observeSpatialScene({ mode: 'document', includeOffscreenSummary: true })
  console.log('doc bytes', docobs.sketch.length, 'lines', docobs.sketch.split('\n').length)
  console.log(docobs.sketch.split('\n').slice(-25).join('\n').slice(0, 4000))
  console.log('--- PNG ---')
  const png = await session.renderPng({ handle: sub.handle, padding: 4 })
  console.log('crop bytes', png.byteLength)
} finally {
  await session.close()
}
