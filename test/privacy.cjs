// Checks that every privacy switch does what it says, in the real built app.
//   npm run build:renderer && npm run build:electron && npm run test:privacy
// Uses a throwaway profile and local servers only; nothing reaches the internet.
const { app, BrowserWindow, webContents, session } = require('electron')
const fs = require('fs'), http = require('http'), os = require('os'), path = require('path')

const root = path.join(__dirname, '..')
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'dhurta-privacy-'))
app.setPath('userData', profile)
app.commandLine.appendSwitch('host-resolver-rules', 'MAP * 127.0.0.1')

// A tiny filter list in place of the downloaded ones.
const { ElectronBlocker } = require('@cliqz/adblocker-electron')
fs.writeFileSync(path.join(profile, 'adblock-engine.bin'), ElectronBlocker.parse('||ads.example^\n/pagead/$xhr').serialize())

const loadURL = BrowserWindow.prototype.loadURL
BrowserWindow.prototype.loadURL = function (url, ...rest) {
  return url.startsWith('http://localhost:19173') ? this.loadFile(path.join(root, 'dist/index.html')) : loadURL.call(this, url, ...rest)
}

let failed = 0
const check = (name, ok, detail) => { if (!ok) failed++; console.log(ok ? 'PASS' : 'FAIL', name, ok || detail === undefined ? '' : JSON.stringify(detail)) }
const sleep = ms => new Promise(r => setTimeout(r, ms))
const until = async (fn, ms = 10000) => { for (const end = Date.now() + ms; ;) { const v = await fn(); if (v || Date.now() > end) return v; await sleep(100) } }

const seen = []
const server = http.createServer((req, res) => {
  const host = req.headers.host.split(':')[0]
  seen.push({ host, path: req.url, cookie: req.headers.cookie || '', gpc: req.headers['sec-gpc'] || '' })
  res.setHeader('access-control-allow-origin', req.headers.origin || '*')
  res.setHeader('access-control-allow-credentials', 'true')
  res.setHeader('cache-control', 'no-store')
  res.setHeader('set-cookie', `id=${host}; Max-Age=9999; Path=/${host.endsWith('.localhost') ? '; Secure; SameSite=None' : ''}`)
  res.setHeader('content-type', 'text/html')
  // Pages that break when ads are blocked, one per host.
  const ad = '<script>fetch("http://ads.example:' + req.socket.localPort + '/x").then(() => document.body.innerHTML = "All good now", () => {})</script>'
  res.end('<!doctype html><title>page</title>' + ({
    'nag.example': '<p>' + 'words '.repeat(500) + '</p><div role=dialog style="position:fixed;inset:30%">Please disable your AdBlocker to continue</div>' + ad,
    'empty.example': ad,
    'fine.example': '<p>An article about how to turn off an ad blocker. ' + 'words '.repeat(500) + '</p>' + ad,
  }[host] || 'ok'))
})

require(path.join(root, 'dist-electron/main.js'))

async function run() {
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  const port = server.address().port
  const at = (host, p = '/') => `http://${host}:${port}${p}`
  const win = await until(() => BrowserWindow.getAllWindows()[0])
  const ui = win.webContents
  await until(() => !ui.isLoading() && ui.executeJavaScript('!!window.dhurta').catch(() => false))
  await sleep(1500)
  const api = (name, ...args) => ui.executeJavaScript(`window.dhurta.${name}(...${JSON.stringify(args)})`)
  const set = async (key, on) => { await api('setSetting', key, String(on)); await sleep(500) }
  const open = async (url, containerId = null) => {
    const { id } = await api('createTab', url, false, containerId)
    const wc = await until(() => webContents.getAllWebContents().find(w => w !== ui && w.getURL() === url && !w.isLoading()))
    return { id, wc }
  }
  const get = (wc, url) => wc.executeJavaScript(`fetch(${JSON.stringify(url)},{credentials:'include'}).then(()=>true,()=>false)`)
  const last = p => seen.filter(s => s.path === p).pop()
  const cookies = async (s, name = 'id') => (await s.cookies.get({ name })).map(c => c.value)

  const { id: tabId, wc } = await open(at('shop.example'))

  // Ad blocker
  await set('security_adBlocker', false)
  check('ads load while the blocker is off', await get(wc, at('ads.example', '/a1')))
  await set('security_adBlocker', true)
  check('ads are blocked when it is on', !(await get(wc, at('ads.example', '/a2'))))
  check('normal requests still load', await get(wc, at('cdn.example', '/ok')))
  check('blocked requests are counted', await api('getBlockedCount') >= 1)

  // One site off, the rest still on
  await api('setAdBlockForSite', 'shop.example', false)
  await sleep(1000); await until(() => !wc.isLoading())
  check('ads load on the one site where it is off', await get(wc, at('ads.example', '/a3')))
  const other = await open(at('other.example'))
  check('and are still blocked elsewhere', !(await get(other.wc, at('ads.example', '/a4'))))
  check('the list of sites is not readable on disk', !(await api('getSetting', 'x')) && !fs.readFileSync(path.join(profile, 'dhurta.db')).includes('["shop.example"]'))
  await api('switchTab', tabId)
  await api('setAdBlockForSite', 'shop.example', true)
  await sleep(1000); await until(() => !wc.isLoading())
  check('and blocked again once it is back on', !(await get(wc, at('ads.example', '/a5'))))

  // The card that suggests turning it off
  const card = () => webContents.getAllWebContents().find(w => w.getURL().includes('connectionTroublePopup'))
  const cardText = async () => { const c = card(); return c ? c.executeJavaScript('document.body.innerText').catch(() => '') : '' }
  const press = id => card().executeJavaScript(`document.getElementById('${id}').click()`).catch(() => {})
  await open(at('fine.example'))
  await sleep(8000)
  check('a page that works gets no card', !card(), await cardText())
  const nag = await open(at('nag.example'))
  check('a page asking to turn the blocker off gets the card', await until(async () => /nag\.example not working/.test(await cardText())), await cardText())
  if (process.env.SHOT) fs.writeFileSync(process.env.SHOT + '-card.png', (await card().capturePage()).toPNG())
  await press('switchBtn')
  check('one click turns it off there and the page works', await until(() => nag.wc.executeJavaScript('document.body.innerText').then(t => t === 'All good now', () => false)))
  check('then it asks whether that helped', await until(async () => /is off on nag\.example/.test(await cardText())), await cardText())
  await press('secondBtn')
  check('“Turn back on” does', await until(async () => !(await api('adBlockStatus')).siteOff))
  await sleep(8000)
  check('and it does not ask again', !card(), await cardText())
  await open(at('empty.example'))
  check('an empty page gets the card', await until(async () => /came up empty/.test(await cardText())), await cardText())
  await api('switchTab', tabId)
  check('it goes away with its tab', await until(() => !card()))
  const yt = await open(at('r1.googlevideo.com'))
  check('YouTube video is left alone', await get(yt.wc, at('r1.googlevideo.com', '/pagead/x')))

  // Cookie Guard: sub.shop.example is the same site, tracker.localhost is not.
  // (Chromium sends cross-site cookies only to secure hosts; *.localhost counts.)
  await set('security_cookieGuard', false)
  const jar = wc.session.cookies
  await get(wc, at('tracker.localhost', '/t0')) // sets its cookie
  await get(wc, at('tracker.localhost', '/t1')) // sends it back
  check('while it is off, other companies get their cookies', /id=tracker/.test(last('/t1').cookie), last('/t1'))
  await jar.set({ url: at('sub.shop.example'), name: 'mine', value: 'y' })
  await set('security_cookieGuard', true)
  await get(wc, at('tracker.localhost', '/t'))
  check('no cookies are sent to other companies', last('/t').cookie === '', last('/t'))
  await get(wc, at('other.localhost', '/o'))
  check('other companies cannot set cookies', !(await cookies(wc.session)).includes('other.localhost'))
  await get(wc, at('sub.shop.example', '/s'))
  check('the site you are on keeps its cookies', /mine=y/.test(last('/s').cookie), last('/s'))
  check('and can set new ones', (await cookies(wc.session)).includes('sub.shop.example'))
  const { siteOf, isThirdParty } = require(path.join(root, 'dist-electron/net/requestPolicy.js'))
  check('sites are compared by registrable domain', siteOf('https://a.b.co.uk/x') === 'b.co.uk')
  check('Google sign-in works on YouTube', !isThirdParty('https://accounts.google.com/', 'https://www.youtube.com/'))
  check('look-alike domains are not trusted', isThirdParty('https://google.com.evil.example/', 'https://www.youtube.com/'))

  // Privacy headers
  await set('security_antiFingerprint', false)
  await get(wc, at('shop.example', '/h1'))
  await set('security_antiFingerprint', true)
  await get(wc, at('shop.example', '/h2'))
  check('privacy headers follow their switch', last('/h1').gpc === '' && last('/h2').gpc === '1', [last('/h1'), last('/h2')])

  // HTTPS-Only
  await set('security_httpsOnly', true)
  const before = seen.length
  wc.loadURL(at('plain.example', '/secret')).catch(() => {})
  await sleep(1200)
  check('HTTPS-Only never sends the plain request', !seen.slice(before).some(s => s.path === '/secret'))
  check('HTTPS-Only leaves local servers alone', (await open(at('localhost', '/dev'))).wc !== undefined)
  await set('security_httpsOnly', false)

  // Clearing
  const box = await api('createContainer', 'Box', '#00D4FF', '📦')
  const inBox = await open(at('box.example'), box.id)
  const main = session.fromPartition('persist:default')
  check('there are cookies to clear', (await cookies(main)).length > 0 && (await cookies(inBox.wc.session)).length > 0)
  await api('clearCookies')
  check('Clear cookies removes website cookies', (await main.cookies.get({})).length === 0)
  check('Clear cookies keeps containers', (await cookies(inBox.wc.session)).length > 0)
  await get(yt.wc, at('r1.googlevideo.com', '/again'))
  await yt.wc.executeJavaScript("localStorage.setItem('k','v')")
  await api('burnSession')
  check('Burn clears everything, containers too', (await main.cookies.get({})).length + (await inBox.wc.session.cookies.get({})).length === 0)

  // Ghost: held until Tor is up, and never sent any other way
  const tor = require(path.join(root, 'dist-electron/net/tor.js'))
  const count = seen.length
  const ghost = await api('createTab', at('ghost.example', '/g'), true)
  await sleep(2500)
  check('Ghost sends nothing before Tor is ready', !seen.slice(count).some(s => s.host === 'ghost.example'))
  const ghostWc = webContents.getAllWebContents().find(w => w !== ui && w.session !== main && w.session !== inBox.wc.session && w.session !== session.defaultSession)
  check('Ghost only routes through Tor', ghostWc && /^SOCKS5 127\.0\.0\.1:19050$/.test(await ghostWc.session.resolveProxy('https://ghost.example')), ghostWc && await ghostWc.session.resolveProxy('https://ghost.example'))
  check('Ghost shows the waiting page', /torConnecting\.html/.test(ghostWc?.getURL() ?? ''), ghostWc?.getURL())
  check('with the address you asked for', (await api('getTabs')).find(t => t.id === ghost.id)?.url === at('ghost.example', '/g'))
  await api('closeTab', ghost.id) // closing mid-wait once crashed the browser
  await sleep(500)
  tor.stopTor()

  // App lock
  const lock = path.join(profile, 'applock.json')
  const sha = s => require('crypto').createHash('sha256').update(s).digest('hex')
  fs.writeFileSync(lock, JSON.stringify({ pinHash: sha('4821'), recoveryHash: sha('alpha amber blade brave brook cedar') }))
  check('a lock from an older version still opens', (await api('appLockUnlock', '4821')).ok)
  check('and is stored more safely afterwards', !fs.readFileSync(lock, 'utf8').includes(sha('4821')))
  for (let i = 0; i < 5; i++) await api('appLockUnlock', '0000')
  const waiting = await api('appLockUnlock', '4821')
  check('repeated wrong PINs have to wait', !waiting.ok && waiting.waitMs > 20000, waiting)
  fs.writeFileSync(lock, JSON.stringify({ ...JSON.parse(fs.readFileSync(lock, 'utf8')), until: 0 }))
  check('recovery phrase from an older version works', (await api('appLockRecover', 'Alpha amber  blade brave brook cedar')).ok)
  const { recovery } = await api('appLockSetup', '1357')
  check('a new lock works', (await api('appLockUnlock', '1357')).ok && recovery.split(' ').length === 6)
  check('changing the PIN works', (await api('appLockChangePin', '1357', '2468')).ok && !(await api('appLockUnlock', '1357')).ok && (await api('appLockUnlock', '2468')).ok)
  await api('switchTab', tabId)
  check('the page is showing before locking', win.getBrowserViews().length === 1)
  await api('appLockLock'); await sleep(700)
  check('nothing shows through the lock screen', win.getBrowserViews().length === 0)
  await api('switchTab', tabId)
  check('switching tabs while locked shows nothing', win.getBrowserViews().length === 0)
  await ui.reload(); await sleep(2500)
  check('still locked after a reload', win.getBrowserViews().length === 0 && (await api('appLockStatus')).locked)
  await ui.executeJavaScript(`(() => { const i = document.querySelector('input[aria-label=PIN]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, '2468'); i.dispatchEvent(new Event('input', { bubbles: true })) })()`)
  await sleep(200)
  await ui.executeJavaScript("[...document.querySelectorAll('button')].find(b => b.innerText.trim() === 'Unlock').click()")
  check('the page comes back after unlocking', await until(() => win.getBrowserViews().length === 1, 3000))

  // Local control server
  const mcp = await api('mcpServerStart')
  const call = (headers = {}) => fetch(`http://127.0.0.1:${mcp.port}/state`, { headers }).then(r => r.status)
  check('control server needs its token', await call() === 401 && await call({ authorization: 'Bearer nope' }) === 401)
  check('control server works with it', await call({ authorization: `Bearer ${mcp.token}` }) === 200)

  const post = (body, headers) => fetch(`http://127.0.0.1:${mcp.port}/navigate`, { method: 'POST', body, headers }).then(r => r.status)
  const auth = { authorization: `Bearer ${mcp.token}` }
  check('it opens web addresses only', await post('{"url":"file:///C:/x"}', auth) === 400 && await post('{}', {}) === 401 && await post(JSON.stringify({ url: at('tool.example') }), auth) === 200)
  check('and the page opens', await until(() => webContents.getAllWebContents().some(w => w.getURL() === at('tool.example')), 4000))

  // Updates: our installers are unsigned, so the updater must not expect a signature
  check('updates do not ask for a signature we lack', !require(path.join(root, 'package.json')).build.win.publisherName)
}

const finish = code => { try { server.close() } catch {} app.exit(code) }
app.whenReady().then(run).then(() => { console.log(failed ? `${failed} FAILED` : 'ALL PASSED'); finish(failed ? 1 : 0) },
  e => { console.log('FAIL crashed', e && e.stack); finish(1) })
setTimeout(() => { console.log('FAIL timed out'); finish(1) }, 85000)
