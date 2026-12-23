import * as Oasis from '@oasiswww/browser'
const items = Array.from({ length: 80 }, (_, i) => `<li><button>Button number ${i}</button></li>`).join('')
const html = `<!doctype html><title>Many nodes</title><main><h1>Many nodes</h1><ul>${items}</ul></main>`
const s = await Oasis.launch({ html, viewport: { width: 1000, height: 800 }, headless: true })
try {
  const o = await s.observeSpatialScene({ mode: 'viewport', maxBytes: 1024 })
  console.log('keys', Object.keys(o))
  console.log('sketch bytes', Buffer.byteLength(o.sketch), 'nodes in snapshot', o.snapshot.nodes.length, 'trunc', o.truncatedNodeCount ?? 'n/a')
  console.log(o.sketch.split('\n').slice(-4).join('\n'))
  const big = await s.observeSpatialScene({ mode: 'viewport', maxBytes: 1024 })
  console.log('snapshot.truncatedNodeCount', big.snapshot.truncatedNodeCount, 'nodeCount?', big.nodeCount)
  console.log('again', Buffer.byteLength(big.sketch))
} finally { await s.close() }
