import fs from 'node:fs'
import { chromium } from '../../../packages/daemon/node_modules/playwright/index.mjs'

const port = /127\.0\.0\.1:(\d+)/.exec(fs.readFileSync(new URL('./serve.err', import.meta.url)))[1]
console.log('connecting', port)
try {
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 15000 })
  console.log('CONNECTED version', browser.version(), 'contexts', browser.contexts().length)
  const ctx = browser.contexts()[0] ?? await browser.newContext()
  const pages = ctx.pages()
  console.log('pages', pages.length, pages.map((p) => p.url()))
  const page = pages[0] ?? await ctx.newPage()
  console.log('title', await page.title())
  await page.goto('https://example.com/', { timeout: 15000 })
  console.log('url', page.url())
  console.log('h1', await page.locator('h1').innerText())
  const cdp = await ctx.newCDPSession(page)
  const r = await cdp.send('Oasis.observeSpatialScene', { mode: 'viewport' })
  console.log('spatial available', r.available, 'bytes', r.sketch?.length)
  await browser.close()
} catch (e) {
  console.error('FAILED', e.message.slice(0, 2000))
  process.exitCode = 1
}
