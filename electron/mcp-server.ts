import http from 'http'
import crypto from 'crypto'

// Small local control server for tools on this PC. Every call needs the token
// shown in Settings → Developer, which changes each time the server starts.

export interface McpHost {
  state(): { url: string; title: string; tabCount: number }
  open(url: string): void
}
export interface McpStatus { running: boolean; port: number | null; token: string | null }

let server: http.Server | null = null
let port: number | null = null
let token: string | null = null

function sendJson(res: http.ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(body))
}

function authorized(header: string | undefined): boolean {
  const want = Buffer.from(`Bearer ${token}`), got = Buffer.from(header ?? '')
  return want.length === got.length && crypto.timingSafeEqual(want, got)
}

export function startMcpServer(host: McpHost): Promise<McpStatus> {
  return new Promise((resolve, reject) => {
    if (server) { resolve(getMcpStatus()); return }

    const s = http.createServer((req, res) => {
      // Browsers always send Origin on cross-site calls, and a rebound DNS name
      // shows up in Host, so web pages are turned away here.
      if (req.headers.origin || !/^(127\.0\.0\.1|localhost):\d+$/.test(req.headers.host ?? '')) {
        req.resume(); res.writeHead(403); res.end(); return
      }
      if (!authorized(req.headers.authorization)) { req.resume(); sendJson(res, 401, { error: 'Missing or wrong token' }); return }

      const { pathname } = new URL(req.url ?? '/', 'http://localhost')
      if (req.method === 'GET' && pathname === '/state') { req.resume(); sendJson(res, 200, host.state()); return }

      if (req.method === 'POST' && pathname === '/navigate') {
        let body = ''
        req.on('data', c => { body += c; if (body.length > 16_384) req.destroy() })
        req.on('end', () => {
          let url: unknown
          try { url = JSON.parse(body).url } catch { /* reported below */ }
          if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) { sendJson(res, 400, { error: 'Send {"url":"https://…"}' }); return }
          host.open(url)
          sendJson(res, 200, { ok: true })
        })
        return
      }
      req.resume()
      sendJson(res, 404, { error: 'Not found' })
    })

    s.on('error', reject)
    s.listen(0, '127.0.0.1', () => {
      server = s
      port = (s.address() as { port: number }).port
      token = crypto.randomBytes(24).toString('hex')
      resolve(getMcpStatus())
    })
  })
}

export function stopMcpServer(): Promise<void> {
  return new Promise(resolve => {
    if (!server) { resolve(); return }
    const s = server
    server = null; port = null; token = null
    s.close(() => resolve())
    s.closeAllConnections()
  })
}

export function getMcpStatus(): McpStatus {
  return { running: !!server, port, token }
}
