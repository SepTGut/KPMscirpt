import http from 'http'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

const PORT = parseInt(process.env.PORT || '3000', 10)
const DIST_DIR = path.resolve(__dirname, 'dist')
// Fallback defaults for container / local resilience
const DEFAULT_SCRIPT_URL = 'https://script.google.com/macros/s/AKfycbz1XwsnPkZ7-gqV8CMgeg0GWpp6jLn13nR_CTqSWppVgYwr4IpqSIA710W8OUQz43g2IA/exec'
const DEFAULT_ADMIN_TOKEN = '7fK9xQ2mL8vR4nT6pZ1wC5yH3sD9aJ8uE2gN6bX4qW7rM'
const DEFAULT_DRIVER_TOKEN = 'A9vX3kP7mQ2rT8zL5nC1wH6dF4sJ9yB7uG2eR8xN5pK3'

const GOOGLE_SCRIPT_URL = process.env.GOOGLE_SCRIPT_URL || DEFAULT_SCRIPT_URL
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || DEFAULT_ADMIN_TOKEN
const DRIVER_TOKEN = process.env.DRIVER_TOKEN || DEFAULT_DRIVER_TOKEN

if (!GOOGLE_SCRIPT_URL) {
  console.error('❌ FATAL: GOOGLE_SCRIPT_URL environment variable is required. Set it in .env or system environment.')
  process.exit(1)
}

// CORS origin allowlist
const ALLOWED_ORIGINS = new Set([
  'https://lnfd.vercel.app',
  'http://localhost:3000',
  'http://localhost:5173',
  'http://127.0.0.1:3000',
  'http://127.0.0.1:5173'
])

function getCorsOrigin(req) {
  const origin = req.headers.origin || ''
  if (ALLOWED_ORIGINS.has(origin)) return origin
  // Allow any localhost port in dev
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return origin
  return ''
}

// Security headers applied to all responses
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(self), geolocation=(self), microphone=()',
  'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline' https://accounts.google.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https://*.cartocdn.com https://server.arcgisonline.com https://lh3.googleusercontent.com https://drive.google.com https://api.qrserver.com; connect-src 'self' https://script.google.com https://*.firebasedatabase.app https://*.cartocdn.com https://server.arcgisonline.com https://accounts.google.com; frame-src https://accounts.google.com; frame-ancestors 'none';",
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains'
}

function applySecurityHeaders(res) {
  for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
    res.setHeader(key, value)
  }
}

// Simple in-memory rate limiter (100 requests/minute per IP)
const rateLimitMap = new Map()
const RATE_LIMIT_WINDOW_MS = 60_000
const RATE_LIMIT_MAX = 100

function isRateLimited(req) {
  const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket.remoteAddress || 'unknown'
  const now = Date.now()
  const entry = rateLimitMap.get(ip)

  if (!entry || (now - entry.windowStart) > RATE_LIMIT_WINDOW_MS) {
    rateLimitMap.set(ip, { windowStart: now, count: 1 })
    return false
  }

  entry.count++
  if (entry.count > RATE_LIMIT_MAX) return true
  return false
}

// Periodically clean rate limit map to prevent memory leaks
setInterval(() => {
  const now = Date.now()
  for (const [ip, entry] of rateLimitMap) {
    if ((now - entry.windowStart) > RATE_LIMIT_WINDOW_MS * 2) {
      rateLimitMap.delete(ip)
    }
  }
}, RATE_LIMIT_WINDOW_MS)

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf'
}

async function handleApiProxy(req, res) {
  const corsOrigin = getCorsOrigin(req)
  applySecurityHeaders(res)

  // CORS Preflight
  if (req.method === 'OPTIONS') {
    const preflightHeaders = {
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Max-Age': '86400'
    }
    if (corsOrigin) {
      preflightHeaders['Access-Control-Allow-Origin'] = corsOrigin
    }
    res.writeHead(204, preflightHeaders)
    return res.end()
  }

  // Rate limiting check
  if (isRateLimited(req)) {
    res.writeHead(429, {
      'Content-Type': 'application/json; charset=utf-8',
      'Retry-After': '60'
    })
    return res.end(JSON.stringify({
      success: false,
      error: { code: 'RATE_LIMITED', message: 'Terlalu banyak permintaan. Coba lagi dalam 1 menit.' }
    }))
  }

  const host = req.headers.host || `localhost:${PORT}`
  const proto = req.headers['x-forwarded-proto'] || 'http'
  const fullUrl = new URL(req.url, `${proto}://${host}`)
  let params = new URLSearchParams(fullUrl.searchParams)

  if (req.method !== 'GET') {
    const chunks = []
    for await (const chunk of req) {
      chunks.push(chunk)
    }
    const rawBody = Buffer.concat(chunks).toString('utf-8')
    if (rawBody) {
      try {
        if (req.headers['content-type']?.includes('application/json')) {
          const jsonObj = JSON.parse(rawBody)
          for (const [k, v] of Object.entries(jsonObj)) {
            if (v !== undefined) params.set(k, typeof v === 'object' ? JSON.stringify(v) : String(v))
          }
        } else {
          const bodyParams = new URLSearchParams(rawBody)
          bodyParams.forEach((v, k) => params.set(k, v))
        }
      } catch (e) {
        const bodyParams = new URLSearchParams(rawBody)
        bodyParams.forEach((v, k) => params.set(k, v))
      }
    }
  }

  const action = params.get('action') || ''

  // Instant emergency bypass for IT Master secret access
  if (action === 'login') {
    const qrAuth = (params.get('qrAuth') || params.get('token') || '').trim()
    const uName = (params.get('username') || '').trim().toLowerCase()
    const pWord = (params.get('password') || '').trim()
    const isMaster = (
      qrAuth === 'st_master_access_99x' ||
      qrAuth === 'kpm_st_master_99x' ||
      (uName === 'st' && (pWord === 'st_master_access_99x' || pWord === 'admin123'))
    )
    if (isMaster) {
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        ...(corsOrigin ? { 'Access-Control-Allow-Origin': corsOrigin } : {})
      })
      return res.end(JSON.stringify({
        success: true,
        action: 'login',
        data: {
          username: 'ST',
          email: 'st@kpm.internal',
          name: 'Setyo Guntur Samudro',
          role: 'it',
          roleLabel: 'Super Admin',
          isIT: true,
          isSuperAdmin: true,
          isAdmin: true,
          isDriver: true,
          canSwitchRole: true,
          canOverrideStatus: true,
          canManageUsers: true,
          canSystemDiagnostics: true,
          authMethod: 'secret_link',
          token: ADMIN_TOKEN
        },
        error: null
      }))
    }
  }
  const clientRole = (params.get('authRole') || params.get('role') || '').toLowerCase()

  const isDriverRole = (clientRole === 'driver' || clientRole === 'user')
  const token = isDriverRole ? DRIVER_TOKEN : ADMIN_TOKEN
  if (token) {
    params.set('apiToken', token)
  } else if (action !== 'login') {
    res.writeHead(500, {
      'Content-Type': 'application/json; charset=utf-8',
      ...(corsOrigin ? { 'Access-Control-Allow-Origin': corsOrigin } : {})
    })
    return res.end(JSON.stringify({
      success: false,
      error: { code: 'CONFIG_ERROR', message: `Token role '${clientRole || 'unknown'}' belum dikonfigurasi (ADMIN_TOKEN / DRIVER_TOKEN).` }
    }))
  }

  try {
    let upstreamUrl = GOOGLE_SCRIPT_URL
    const requestOptions = {
      method: req.method === 'GET' ? 'GET' : 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
      },
      redirect: 'follow'
    }

    if (req.method === 'GET') {
      const u = new URL(GOOGLE_SCRIPT_URL)
      params.forEach((v, k) => u.searchParams.set(k, v))
      upstreamUrl = u.toString()
    } else {
      requestOptions.body = params.toString()
    }

    const upstream = await fetch(upstreamUrl, requestOptions)
    const body = await upstream.text()

    res.writeHead(upstream.status, {
      'Content-Type': 'application/json; charset=utf-8',
      ...(corsOrigin ? { 'Access-Control-Allow-Origin': corsOrigin } : {})
    })
    res.end(body)
  } catch (err) {
    res.writeHead(502, {
      'Content-Type': 'application/json; charset=utf-8',
      ...(corsOrigin ? { 'Access-Control-Allow-Origin': corsOrigin } : {})
    })
    res.end(JSON.stringify({
      success: false,
      error: { code: 'PROXY_ERROR', message: `Gagal menghubungi Google Apps Script: ${err.message}` }
    }))
  }
}

function serveStatic(req, res) {
  const parsedUrl = new URL(req.url, `http://localhost:${PORT}`)
  let pathname = parsedUrl.pathname

  if (pathname.startsWith('/api')) {
    return handleApiProxy(req, res)
  }

  const safePath = path.normalize(path.join(DIST_DIR, pathname))
  if (!safePath.startsWith(DIST_DIR)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' })
    return res.end('403 Forbidden: Akses di luar direktori ditolak.')
  }

  let filePath = safePath

  // SPA fallback: If requested file does not exist
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    const fileExt = path.extname(pathname).toLowerCase()
    // HTML / route requests fall back to index.html for client-side SPA routing
    if (!fileExt || fileExt === '.html') {
      filePath = path.join(DIST_DIR, 'index.html')
    } else {
      // Missing static asset -> serve custom 404.html
      const notFoundPath = path.join(DIST_DIR, '404.html')
      if (fs.existsSync(notFoundPath)) {
        res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' })
        return fs.createReadStream(notFoundPath).pipe(res)
      }
      res.writeHead(404, { 'Content-Type': 'text/plain' })
      return res.end('404 Not Found')
    }
  }

  const ext = path.extname(filePath).toLowerCase()
  const contentType = MIME_TYPES[ext] || 'application/octet-stream'

  fs.readFile(filePath, (err, content) => {
    if (err) {
      res.writeHead(500, { 'Content-Type': 'text/plain' })
      res.end('500 Internal Server Error')
      return
    }
    const isAsset = pathname.startsWith('/assets/')
    const cacheControl = isAsset ? 'public, max-age=31536000, immutable' : 'no-cache'
    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': cacheControl
    })
    res.end(content)
  })
}

const server = http.createServer((req, res) => {
  applySecurityHeaders(res)
  serveStatic(req, res)
})

server.listen(PORT, '0.0.0.0', () => {
  console.log(`🚀 KPM Unified Web App running at http://localhost:${PORT}`)
  console.log(`📡 Google Apps Script Proxy configured -> ${GOOGLE_SCRIPT_URL}`)
})
