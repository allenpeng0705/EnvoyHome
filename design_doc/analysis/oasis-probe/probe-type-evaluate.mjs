import * as Oasis from '@oasiswww/browser'
const s = await Oasis.launch({ html: '<title>Type Test</title><label>Name <input id="n"></label><p id="t">Hello <b>world</b></p>', headless: true })
try {
  const o = await s.observeSpatialScene({ mode: 'viewport' })
  const inp = o.snapshot.nodes.find((n) => n.kind === 'INPUT')
  console.log('input', inp.handle, 'value before', await s.evaluate("document.getElementById('n').value"))
  const r = await s.typeIntoHandle({ handle: inp.handle, text: 'abc', revision: o.provenance.revisionToken, clear: true })
  console.log('typeIntoHandle', JSON.stringify(r).slice(0, 400))
  console.log('value after', await s.evaluate("document.getElementById('n').value"))
  console.log('innerText via evaluate:', JSON.stringify(await s.evaluate("document.getElementById('t').innerText")))
  console.log('body innerText:', JSON.stringify(await s.evaluate("document.body.innerText")))
} finally { await s.close() }
