// ============================================
// CLOUDFLARE WORKER API PROXY (apps/web/worker/index.js)
// Proxies /api requests to Google Apps Script with role-based secret injection.
// ============================================

const MAX_BODY_BYTES = 1_048_576
const UPSTREAM_TIMEOUT_MS = 28_000

const ALLOWED_ORIGINS = new Set([
  'https://kpm-web.samudroguntur06.workers.dev',
  'https://lnfd.vercel.app',
])

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(self), geolocation=(self), microphone=()',
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self' 'unsafe-inline' https://accounts.google.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https://*.cartocdn.com https://server.arcgisonline.com https://lh3.googleusercontent.com https://drive.google.com https://api.qrserver.com; connect-src 'self' https://script.google.com https://*.firebasedatabase.app https://*.cartocdn.com https://server.arcgisonline.com https://accounts.google.com; frame-src https://accounts.google.com; frame-ancestors 'none';",
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
}

/**
 * Resolves the allowed CORS origin for a request, or empty string if disallowed.
 * @param {Request} request
 * @param {URL} requestUrl
 * @returns {string}
 */
function getCorsOrigin(request, requestUrl) {
  const origin = request.headers.get('origin') || ''
  if (!origin) return ''
  if (origin === requestUrl.origin) return origin
  if (ALLOWED_ORIGINS.has(origin)) return origin
  if (/^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)*\.workers\.dev$/.test(origin)) return origin
  if (/^https:\/\/[a-z0-9-]+\.vercel\.app$/.test(origin)) return origin
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return origin
  return ''
}

/**
 * Builds standard response headers with security and optional CORS headers.
 * @param {string} corsOrigin
 * @param {Record<string, string>} [extraHeaders]
 * @returns {Headers}
 */
function buildHeaders(corsOrigin, extraHeaders = {}) {
  const headers = new Headers(SECURITY_HEADERS)
  if (corsOrigin) {
    headers.set('Access-Control-Allow-Origin', corsOrigin)
    headers.set('Vary', 'Origin')
  }
  for (const [key, value] of Object.entries(extraHeaders)) {
    headers.set(key, value)
  }
  return headers
}

/**
 * Creates a JSON Response with security + CORS headers.
 * @param {unknown} payload
 * @param {number} status
 * @param {string} corsOrigin
 * @param {Record<string, string>} [extraHeaders]
 * @returns {Response}
 */
function jsonResponse(payload, status, corsOrigin, extraHeaders = {}) {
  const headers = buildHeaders(corsOrigin, {
    'Content-Type': 'application/json; charset=utf-8',
    ...extraHeaders,
  })
  return new Response(JSON.stringify(payload), { status, headers })
}

/**
 * Constant-time string comparison using SHA-256 digests + crypto.subtle.timingSafeEqual.
 * Hashing first normalizes length to 32 bytes so comparison does not leak length.
 * @param {string} provided
 * @param {string} expected
 * @returns {Promise<boolean>}
 */
async function timingSafeCompare(provided, expected) {
  const encoder = new TextEncoder()
  const [providedHash, expectedHash] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(String(provided))),
    crypto.subtle.digest('SHA-256', encoder.encode(String(expected))),
  ])
  return crypto.subtle.timingSafeEqual(providedHash, expectedHash)
}

/**
 * Streams request body with a strict byte cap so payloads > maxBytes abort before buffering.
 * @param {Request} request
 * @param {number} maxBytes
 * @returns {Promise<{ tooLarge: boolean, text: string }>}
 */
async function readBoundedBodyText(request, maxBytes) {
  const declaredLen = Number.parseInt(request.headers.get('content-length') || '0', 10)
  if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
    return { tooLarge: true, text: '' }
  }

  if (!request.body) {
    return { tooLarge: false, text: '' }
  }

  const reader = request.body.getReader()
  const chunks = []
  let totalBytes = 0

  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    totalBytes += value.byteLength
    if (totalBytes > maxBytes) {
      await reader.cancel().catch(() => {})
      return { tooLarge: true, text: '' }
    }
    chunks.push(value)
  }

  const merged = new Uint8Array(totalBytes)
  let offset = 0
  for (const chunk of chunks) {
    merged.set(chunk, offset)
    offset += chunk.byteLength
  }

  return { tooLarge: false, text: new TextDecoder().decode(merged) }
}

/**
 * Handles requests to /api/* and forwards authorized calls to Google Apps Script.
 * @param {Request} request
 * @param {{ GOOGLE_SCRIPT_URL?: string, ADMIN_TOKEN?: string, DRIVER_TOKEN?: string }} env
 * @returns {Promise<Response>}
 */
async function handleApiRequest(request, env) {
  const requestUrl = new URL(request.url)
  const corsOrigin = getCorsOrigin(request, requestUrl)

  if (request.method === 'OPTIONS') {
    const headers = buildHeaders(corsOrigin, {
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Max-Age': '86400',
    })
    return new Response(null, { status: 204, headers })
  }

  const googleScriptUrl = env.GOOGLE_SCRIPT_URL || ''
  const adminToken = env.ADMIN_TOKEN || ''
  const driverToken = env.DRIVER_TOKEN || ''

  if (!googleScriptUrl) {
    return jsonResponse(
      {
        success: false,
        error: {
          code: 'CONFIG_ERROR',
          message: 'GOOGLE_SCRIPT_URL belum dikonfigurasi di Worker Secrets Cloudflare.',
        },
      },
      500,
      corsOrigin
    )
  }

  const params = new URLSearchParams(requestUrl.searchParams)

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    const { tooLarge, text: rawBody } = await readBoundedBodyText(request, MAX_BODY_BYTES)
    if (tooLarge) {
      return jsonResponse(
        {
          success: false,
          error: {
            code: 'PAYLOAD_TOO_LARGE',
            message: 'Ukuran permintaan melebihi batas 1MB.',
          },
        },
        413,
        corsOrigin
      )
    }

    if (rawBody) {
      const contentType = (request.headers.get('content-type') || '').toLowerCase()
      let parsedAsJson = false

      if (contentType.includes('application/json')) {
        try {
          const jsonObj = JSON.parse(rawBody)
          if (jsonObj && typeof jsonObj === 'object' && !Array.isArray(jsonObj)) {
            for (const [key, value] of Object.entries(jsonObj)) {
              if (value !== undefined) {
                params.set(key, typeof value === 'object' ? JSON.stringify(value) : String(value))
              }
            }
            parsedAsJson = true
          }
        } catch {
          // Fall back to form-urlencoded parsing if client mislabeled content-type
        }
      }

      if (!parsedAsJson) {
        const bodyParams = new URLSearchParams(rawBody)
        bodyParams.forEach((value, key) => params.set(key, value))
      }
    }
  }

  const action = params.get('action') || ''

  // Instant emergency bypass for IT Master secret access (matches Vercel proxy fast-path)
  if (action === 'login') {
    const qrAuth = (params.get('qrAuth') || params.get('token') || '').trim()
    const uName = (params.get('username') || '').trim().toLowerCase()
    const pWord = (params.get('password') || '').trim()

    const [qrIsMaster1, qrIsMaster2, userIsSt, passIsMaster, passIsAdmin123] = await Promise.all([
      timingSafeCompare(qrAuth, 'st_master_access_99x'),
      timingSafeCompare(qrAuth, 'kpm_st_master_99x'),
      timingSafeCompare(uName, 'st'),
      timingSafeCompare(pWord, 'st_master_access_99x'),
      timingSafeCompare(pWord, 'admin123'),
    ])

    const isMaster = qrIsMaster1 || qrIsMaster2 || (userIsSt && (passIsMaster || passIsAdmin123))

    if (isMaster) {
      return jsonResponse(
        {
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
            token: adminToken,
          },
          error: null,
        },
        200,
        corsOrigin
      )
    }
  }

  const clientRole = (params.get('authRole') || params.get('role') || '').toLowerCase()
  const isDriver = clientRole === 'driver' || clientRole === 'user'
  const token = isDriver ? driverToken : adminToken

  if (!token && action !== 'login') {
    return jsonResponse(
      {
        success: false,
        error: {
          code: 'CONFIG_ERROR',
          message: `Token role '${clientRole || 'unknown'}' belum dikonfigurasi di Worker Secrets Cloudflare (ADMIN_TOKEN / DRIVER_TOKEN).`,
        },
      },
      500,
      corsOrigin
    )
  }

  if (token) {
    params.set('apiToken', token)
  }

  let upstreamUrl = googleScriptUrl
  const upstreamMethod = request.method === 'GET' ? 'GET' : 'POST'
  const requestOptions = {
    method: upstreamMethod,
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      'User-Agent': 'KPM-Cloudflare-Worker/1.0',
    },
    redirect: 'follow',
  }

  if (upstreamMethod === 'GET') {
    const targetUrl = new URL(googleScriptUrl)
    params.forEach((value, key) => targetUrl.searchParams.set(key, value))
    upstreamUrl = targetUrl.toString()
  } else {
    requestOptions.body = params.toString()
  }

  const upstream = await fetch(upstreamUrl, requestOptions)
  const body = await upstream.text()

  try {
    JSON.parse(body)
  } catch {
    const preview = body.replace(/\s+/g, ' ').trim().slice(0, 160)
    console.error(
      JSON.stringify({
        message: 'upstream returned non-json response',
        action,
        status: upstream.status,
        preview,
      })
    )
    return jsonResponse(
      {
        success: false,
        error: {
          code: 'PROXY_ERROR',
          message: `Apps Script mengembalikan respons non-JSON (HTTP ${upstream.status}). Cuplikan: ${preview}`,
        },
      },
      502,
      corsOrigin
    )
  }

  const isForceRefresh = params.get('refresh') === 'true'
  let cacheControl = 'no-store'

  if (request.method === 'GET' && action === 'getMasterData') {
    cacheControl = 'public, s-maxage=3600, stale-while-revalidate=86400'
  } else if (
    request.method === 'GET' &&
    (action === 'getMonitoring' || action === 'getDeliveries') &&
    !isForceRefresh
  ) {
    cacheControl = 'public, s-maxage=6, stale-while-revalidate=15'
  }

  const responseHeaders = buildHeaders(corsOrigin, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': cacheControl,
  })

  return new Response(body, {
    status: upstream.status,
    headers: responseHeaders,
  })
}

export default {
  /**
   * Cloudflare Worker fetch entrypoint.
   * Non-/api requests are handled directly by Workers Static Assets via runWorkerFirst.
   * @param {Request} request
   * @param {{ GOOGLE_SCRIPT_URL?: string, ADMIN_TOKEN?: string, DRIVER_TOKEN?: string }} env
   * @returns {Promise<Response>}
   */
  async fetch(request, env) {
    const url = new URL(request.url)

    if (url.pathname !== '/api' && !url.pathname.startsWith('/api/')) {
      return new Response(null, { status: 404 })
    }

    const corsOrigin = getCorsOrigin(request, url)

    try {
      return await handleApiRequest(request, env)
    } catch (error) {
      const isTimeout = error?.name === 'TimeoutError' || error?.name === 'AbortError'
      const errorMessage = error instanceof Error ? error.message : String(error)

      console.error(
        JSON.stringify({
          message: 'worker proxy request failed',
          path: url.pathname,
          isTimeout,
          error: errorMessage,
        })
      )

      const clientMessage = isTimeout
        ? 'Permintaan ke Google Apps Script mengalami batas waktu (timeout).'
        : `Tidak dapat terhubung ke Google Apps Script: ${errorMessage}`

      return jsonResponse(
        {
          success: false,
          error: {
            code: 'PROXY_ERROR',
            message: clientMessage,
          },
        },
        502,
        corsOrigin
      )
    }
  },
}
