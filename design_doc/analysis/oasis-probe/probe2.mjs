import * as Oasis from '@oasiswww/browser'

const html = `<!doctype html><html><head><title>Oasis SDL probe 2</title>
<style>body{font:16px/1.4 sans-serif;margin:24px} #box{position:relative} #del{position:relative} .big{height:1200px}</style>
</head><body>
<main>
 <form id="f"><label>Name <input name="name" placeholder="Your name"></label>
 <button id="sub" type="button">Submit</button>
 <button id="del" type="button" disabled>Delete</button>
 <div id="status">idle</div></form>
 <div class="big"></div>
</main>
<script>
 document.getElementById('sub').addEventListener('click', (e)=>{document.getElementById('status').textContent='clicked';})
</script></body></html>`

const session = await Oasis.launch({ html, viewport: { width: 1000, height: 700 }, headless: true })
try {
  let obs = await session.observeSpatialScene({ mode: 'viewport' })
  let rev = obs.provenance.revisionToken
  console.log('initial rev', rev, 'bytes', obs.sketch.length)

  // subtree using a fresh handle from this observation
  const form = obs.snapshot.nodes.find((n) => n.kind === 'FORM')
  const subobs = await session.observeSpatialScene({ mode: 'subtree', handle: form.handle })
  console.log('--- SUBTREE from fresh obs ---')
  console.log('mode', subobs.snapshot.mode, 'root', subobs.snapshot.subtreeRootHandle, 'nodes', subobs.snapshot.nodes.length)
  console.log(subobs.sketch.split('\n').slice(0, 20).join('\n'))

  // document aperture
  const docobs = await session.observeSpatialScene({ mode: 'document' })
  console.log('--- DOCUMENT ---', docobs.sketch.length, 'bytes, nodes', docobs.snapshot.nodes.length)
  console.log(docobs.sketch.split('\n').slice(0, 25).join('\n'))

  // small byte budget
  const tiny = await session.observeSpatialScene({ mode: 'viewport', maxBytes: 200 })
  console.log('--- TINY maxBytes 200 ---')
  console.log(tiny.sketch)
  console.log('truncatedNodeCount', tiny.snapshot.truncatedNodeCount, 'nodes', tiny.snapshot.nodes.length)

  // restore viewport observation
  obs = await session.observeSpatialScene({ mode: 'viewport' })
  rev = obs.provenance.revisionToken
  const sub = obs.snapshot.nodes.find((n) => n.kind === 'BUTTON' && n.name === 'Submit')
  console.log('button handle', sub.handle, 'rev', rev)

  // 1. move the button -> old revision must fail
  await session.evaluate("(() => { const b = document.getElementById('sub'); b.style.marginLeft = '320px'; return true })()")
  const moved = await session.clickHandle({ handle: sub.handle, revision: rev })
  console.log('--- stale after move ---', JSON.stringify(moved))

  // 2. replace button with identical-looking one -> old handle must fail
  obs = await session.observeSpatialScene({ mode: 'viewport' })
  rev = obs.provenance.revisionToken
  let b = obs.snapshot.nodes.find((n) => n.kind === 'BUTTON' && n.name === 'Submit')
  await session.evaluate("(() => { const old = document.getElementById('sub'); const fresh = old.cloneNode(true); old.replaceWith(fresh); fresh.addEventListener('click', ()=>{ document.title='clicked' }); return true })()")
  const replaced = await session.clickHandle({ handle: b.handle, revision: rev })
  console.log('--- stale after DOM replacement ---', JSON.stringify(replaced))

  // 3. current state after mutation
  obs = await session.observeSpatialScene({ mode: 'viewport' })
  console.log('--- after mutation sketch ---')
  console.log(obs.sketch)
  console.log('doc sk:', obs.snapshot.url.length > 0)

  // 4. focused element / diff baseline isolation
  const d = await session.diffSpatialScene({ sinceRevision: rev })
  console.log('--- diff available ---', d.available, d.available ? d.baselineMissing : d.reason)

  // 5. page navigation resets handles?
  await session.loadHtml('<h1>Second page</h1><button>Go</button>', { baseUrl: 'https://example.test/' })
  const obs2 = await session.observeSpatialScene({ mode: 'viewport' })
  console.log('--- after navigation ---')
  console.log(obs2.sketch)
  console.log('old handle on new page:', JSON.stringify(session.resolveSceneHandle(sub.handle, rev)))
} finally {
  await session.close()
}
