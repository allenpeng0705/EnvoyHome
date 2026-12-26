import fs from 'node:fs'
import { chromium } from '../../../packages/daemon/node_modules/playwright/index.mjs'

const port = /127\.0\.0\.1:(\d+)/.exec(fs.readFileSync(new URL('./serve.err', import.meta.url)))[1]
const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
console.log('ws endpoint', targets[0].webSocketDebuggerUrl)
try {
  const browser = await chromium.connectOverCDP(targets[0].webSocketDebuggerUrl, { timeout: 20000 })
  console.log('CONNECTED version', browser.version(), 'contexts', browser.contexts().length)
  const ctx = browser.contexts()[0]
  console.log('pages', ctx ? ctx.pages().length : 'no-ctx')
  if (ctx && ctx.pages()[0]) {
    const page = ctx.pages()[0]
    console.log('title', await page.title())
    const cdp = await ctx.newCDPSession(page)
    const r = await cdp.send('Oasis.observeSpatialScene', { mode: 'viewport' })
    console.log('spatial available', r.available, r.sketch?.length)
  }
  await browser.close()
} catch (e) {
  console.error('FAILED', e.message.slice(0, 3000))
  process.exitCode = 1
}
