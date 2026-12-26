import * as Oasis from '@oasiswww/browser'
const s = await Oasis.launch({ html: '<title>Select kb</title><label>Color <select id="c"><option value="r">Red</option><option value="g">Green</option><option value="b">Blue</option></select></label>', headless: true })
try {
  let o = await s.observeSpatialScene({ mode: 'viewport' })
  let sel = o.snapshot.nodes.find((n) => n.kind === 'SELECT')
  console.log('before', sel.state.value, sel.handle)
  console.log('click', JSON.stringify(await s.clickHandle({ handle: sel.handle, revision: o.provenance.revisionToken })).slice(0,200))
  console.log('after click value', await s.evaluate("document.getElementById('c').value"))
  console.log('press ArrowDown', JSON.stringify(await s.pressKey('ArrowDown')).slice(0,200))
  console.log('after arrow value', await s.evaluate("document.getElementById('c').value"))
  console.log('press Enter', JSON.stringify(await s.pressKey('Enter')).slice(0,200))
  console.log('after enter value', await s.evaluate("document.getElementById('c').value"))
  o = await s.observeSpatialScene({ mode: 'viewport' })
  sel = o.snapshot.nodes.find((n) => n.kind === 'SELECT')
  console.log('observed state', sel.state.value, sel.state.options)
} finally { await s.close() }
