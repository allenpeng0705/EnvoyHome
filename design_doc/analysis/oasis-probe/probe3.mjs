import * as Oasis from '@oasiswww/browser'
const s = await Oasis.launch({ url: 'https://news.ycombinator.com/', viewport: { width: 1280, height: 800 }, headless: true })
try {
  const o = await s.observeSpatialScene({ mode: 'viewport', maxBytes: 1200 })
  console.log('keys', Object.keys(o), 'sketch bytes', Buffer.byteLength(o.sketch))
  console.log('snapshot truncatedNodeCount', o.snapshot.truncatedNodeCount, 'nodes', o.snapshot.nodes.length)
  console.log('truncatedNodeCount top', o.truncatedNodeCount, 'nodeCount', o.nodeCount)
  console.log(o.sketch.split('\n').slice(-8).join('\n').slice(0, 1500))
  const o2 = await s.observeSpatialScene({ mode: 'document' })
  console.log('document bytes', Buffer.byteLength(o2.sketch), 'nodes', o2.snapshot.nodes.length, 'trunc', o2.truncatedNodeCount)
} finally { await s.close() }
