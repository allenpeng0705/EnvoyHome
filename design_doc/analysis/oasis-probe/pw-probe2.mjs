import fs from 'node:fs'
import { chromium } from '../../../packages/daemon/node_modules/playwright/index.mjs'

const port = /127\.0\.0\.1:(\d+)/.exec(fs.readFileSync(new URL('./serve.err', import.meta.url)))[1]
const version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()
console.log('ws endpoint', version.webSocketDebuggerUrl)
try {
  const browser = await chromium.connectOverCDP(version.webSocketDebuggerUrl, { timeout: 20000 })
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
