import * as Oasis from '@oasiswww/browser'
import http from 'node:http'
import fs from 'node:fs/promises'
import path from 'node:path'

const ROOT = '/tmp/oasis-deep/extras'
await fs.rm(ROOT, { recursive: true, force: true }).catch(()=>{})
await fs.mkdir(path.join(ROOT,'profile'), { recursive: true })
const server = http.createServer((req,res)=>{res.writeHead(200,{'content-type':'text/html'});res.end('<!doctype html><title>Cookie Test</title><p>hello</p>')})
await new Promise(r=>server.listen(0,'127.0.0.1',r))
const url = `http://127.0.0.1:${server.address().port}/`

let s = await Oasis.launch({ url, headless: true, profileDir: path.join(ROOT,'profile') })
await s.evaluate("document.cookie='oasis_persist=yes; Path=/; Max-Age=3600'; localStorage.setItem('k','v')")
console.log('set cookie readback:', await s.evaluate('document.cookie'))
await s.close()
console.log('profile files after close:', await fs.readdir(path.join(ROOT,'profile')))
s = await Oasis.launch({ url, headless: true, profileDir: path.join(ROOT,'profile') })
console.log('reopen cookie:', await s.evaluate('document.cookie'))
console.log('reopen localStorage:', await s.evaluate("localStorage.getItem('k')"))
await s.close()

// concurrent instances
const [a,b] = await Promise.all([Oasis.launch({html:'<title>A</title><h1>A</h1>', headless:true}), Oasis.launch({html:'<title>B</title><h1>B</h1>', headless:true})])
console.log('concurrent:', await a.evaluate('document.title'), await b.evaluate('document.title'))
await a.close(); await b.close()
server.close()
