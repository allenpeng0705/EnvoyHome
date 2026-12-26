import { chromium } from '/Users/shileipeng/Documents/mygithub/EnvoyHome/packages/daemon/node_modules/playwright/index.mjs'
const browser = await chromium.connectOverCDP('http://127.0.0.1:9333')
try {
  const ctx = browser.contexts()[0]
  const page = await ctx.newPage()
  const hits = []
  await page.route('**/*', (route) => { hits.push(route.request().url()); return route.continue() })
  await page.goto('https://example.com/', {waitUntil:'domcontentloaded', timeout:20000})
  console.log('title', await page.title())
  console.log('route hits', hits.length, hits.slice(0,5).map(u=>u.slice(0,80)))
  const d = await page.evaluate(() => document.body.innerText.slice(0,80))
  console.log('text', d.replace(/\n/g,' ').slice(0,80))
  await page.close()
} finally { await browser.close() }
