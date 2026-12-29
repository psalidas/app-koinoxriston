// Minimal OAuth 2.1 authorization server for the remote MCP connector.
//
// claude.ai custom (remote MCP) connectors authenticate with OAuth 2.1 and
// Dynamic Client Registration. This implements the smallest compliant surface:
//   • /.well-known/oauth-protected-resource  (RFC 9728)
//   • /.well-known/oauth-authorization-server (RFC 8414)
//   • /oauth/register  (RFC 7591 dynamic client registration)
//   • /oauth/authorize (login με κοινό μυστικό + PKCE S256)
//   • /oauth/token     (authorization_code & refresh_token)
//
// Το μόνο «login» είναι ένα κοινό μυστικό (env MCP_SECRET) που γνωρίζει μόνο ο
// διαχειριστής — αυτό προστατεύει την έκδοση κωδικού/token. Τα access tokens
// είναι υπογεγραμμένα JWT (HS256) με κλειδί το MCP_SECRET.

import * as crypto from 'crypto'
import * as admin from 'firebase-admin'
import type { Request } from 'firebase-functions/v2/https'
import type { Response } from 'express'

const db = () => admin.firestore()
const CODE_TTL_MS = 10 * 60 * 1000 // 10 λεπτά
const ACCESS_TTL_S = 60 * 60 // 1 ώρα
const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000 // 30 ημέρες

function secret(): string {
  const s = process.env.MCP_SECRET
  if (!s) throw new Error('MCP_SECRET not configured')
  return s
}

// ── base64url & HMAC helpers ────────────────────────────────────────────────
function b64url(buf: Buffer | string): string {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
function b64urlJson(obj: unknown): string {
  return b64url(JSON.stringify(obj))
}
function hmac(data: string): string {
  return b64url(crypto.createHmac('sha256', secret()).update(data).digest())
}
function timingEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a)
  const bb = Buffer.from(b)
  if (ab.length !== bb.length) return false
  return crypto.timingSafeEqual(ab, bb)
}

/** Υπογεγραμμένο JWT (HS256). */
export function signAccessToken(resource: string, iss: string): string {
  const header = b64urlJson({ alg: 'HS256', typ: 'JWT' })
  const now = Math.floor(Date.now() / 1000)
  const payload = b64urlJson({ iss, sub: 'mcp', aud: resource, iat: now, exp: now + ACCESS_TTL_S, scope: 'koinoxrista' })
  const sig = hmac(`${header}.${payload}`)
  return `${header}.${payload}.${sig}`
}

/** Επαληθεύει access token· επιστρέφει true αν έγκυρο & μη ληγμένο. */
export function verifyAccessToken(token: string): boolean {
  const parts = token.split('.')
  if (parts.length !== 3) return false
  const [h, p, s] = parts
  if (!timingEqual(s, hmac(`${h}.${p}`))) return false
  try {
    const payload = JSON.parse(Buffer.from(p, 'base64').toString('utf8'))
    return typeof payload.exp === 'number' && payload.exp > Math.floor(Date.now() / 1000)
  } catch {
    return false
  }
}

// ── CORS ────────────────────────────────────────────────────────────────────
export function cors(res: Response): void {
  res.set('Access-Control-Allow-Origin', '*')
  res.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  res.set('Access-Control-Allow-Headers', 'authorization, content-type, mcp-protocol-version, mcp-session-id')
  res.set('Access-Control-Max-Age', '3600')
}

export function baseUrl(req: Request): string {
  const proto = (req.get('x-forwarded-proto') || 'https').split(',')[0].trim()
  const host = (req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim()
  return `${proto}://${host}`
}
const resourceUrl = (base: string) => `${base}/mcp`

// ── Discovery metadata ──────────────────────────────────────────────────────
export function protectedResourceMetadata(req: Request, res: Response): void {
  const base = baseUrl(req)
  cors(res)
  res.json({
    resource: resourceUrl(base),
    authorization_servers: [base],
  })
}

export function authServerMetadata(req: Request, res: Response): void {
  const base = baseUrl(req)
  cors(res)
  res.json({
    issuer: base,
    authorization_endpoint: `${base}/oauth/authorize`,
    token_endpoint: `${base}/oauth/token`,
    registration_endpoint: `${base}/oauth/register`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    scopes_supported: ['koinoxrista'],
  })
}

// ── Dynamic client registration ─────────────────────────────────────────────
export async function registerClient(req: Request, res: Response): Promise<void> {
  cors(res)
  const body = (req.body ?? {}) as { redirect_uris?: unknown; client_name?: unknown }
  const redirectUris = Array.isArray(body.redirect_uris) ? body.redirect_uris.filter((u) => typeof u === 'string') : []
  if (redirectUris.length === 0) {
    res.status(400).json({ error: 'invalid_client_metadata', error_description: 'redirect_uris required' })
    return
  }
  // Μόνο https redirect URIs (εκτός localhost για δοκιμές).
  for (const u of redirectUris as string[]) {
    if (!/^https:\/\//.test(u) && !/^http:\/\/(localhost|127\.0\.0\.1)/.test(u)) {
      res.status(400).json({ error: 'invalid_redirect_uri', error_description: u })
      return
    }
  }
  const clientId = 'c_' + crypto.randomBytes(16).toString('hex')
  await db().collection('_mcp_oauth_clients').doc(clientId).set({
    redirectUris,
    clientName: typeof body.client_name === 'string' ? body.client_name : 'Claude',
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
  })
  res.status(201).json({
    client_id: clientId,
    redirect_uris: redirectUris,
    token_endpoint_auth_method: 'none',
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
  })
}

// ── Authorize (login form + code issue) ─────────────────────────────────────
function loginPage(params: Record<string, string>, error?: string): string {
  const hidden = Object.entries(params)
    .map(([k, v]) => `<input type="hidden" name="${escapeHtml(k)}" value="${escapeHtml(v)}">`)
    .join('')
  return `<!doctype html><html lang="el"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Σύνδεση MCP — Κοινόχρηστα</title>
<style>body{font-family:system-ui,sans-serif;background:#f3f4f6;display:grid;place-items:center;min-height:100vh;margin:0}
.card{background:#fff;padding:24px;border-radius:12px;box-shadow:0 1px 6px rgba(0,0,0,.1);width:320px}
h1{font-size:16px;margin:0 0 4px}p{color:#6b7280;font-size:13px;margin:0 0 16px}
input[type=password]{width:100%;box-sizing:border-box;padding:10px;border:1px solid #d1d5db;border-radius:8px;font-size:14px}
button{width:100%;margin-top:12px;padding:10px;background:#2563eb;color:#fff;border:0;border-radius:8px;font-size:14px;cursor:pointer}
.err{color:#b91c1c;font-size:13px;margin-bottom:8px}</style></head>
<body><form class="card" method="post" action="/oauth/authorize">
<h1>Σύνδεση διαχείρισης κοινοχρήστων</h1>
<p>Εισάγετε το μυστικό πρόσβασης για να συνδέσετε το Claude.</p>
${error ? `<div class="err">${escapeHtml(error)}</div>` : ''}
${hidden}
<input type="password" name="secret" placeholder="Μυστικό πρόσβασης" autofocus required>
<button type="submit">Σύνδεση</button>
</form></body></html>`
}
function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string))
}

async function validClient(clientId: string, redirectUri: string): Promise<boolean> {
  if (!clientId || !redirectUri) return false
  const snap = await db().collection('_mcp_oauth_clients').doc(clientId).get()
  if (!snap.exists) return false
  const uris = (snap.data()?.redirectUris ?? []) as string[]
  return uris.includes(redirectUri)
}

export async function authorize(req: Request, res: Response): Promise<void> {
  const q = (req.method === 'POST' ? req.body : req.query) as Record<string, string>
  const params = {
    client_id: String(q.client_id ?? ''),
    redirect_uri: String(q.redirect_uri ?? ''),
    state: String(q.state ?? ''),
    code_challenge: String(q.code_challenge ?? ''),
    code_challenge_method: String(q.code_challenge_method ?? ''),
    resource: String(q.resource ?? ''),
    scope: String(q.scope ?? ''),
  }

  if (!(await validClient(params.client_id, params.redirect_uri))) {
    res.status(400).send('Invalid client_id / redirect_uri')
    return
  }
  if (params.code_challenge_method !== 'S256' || !params.code_challenge) {
    res.status(400).send('PKCE S256 required')
    return
  }

  if (req.method === 'GET') {
    res.set('Content-Type', 'text/html; charset=utf-8').send(loginPage(params))
    return
  }

  // POST: έλεγχος μυστικού.
  const given = String((req.body as Record<string, string>).secret ?? '')
  if (!process.env.MCP_SECRET || !timingEqual(given, secret())) {
    res.status(401).set('Content-Type', 'text/html; charset=utf-8').send(loginPage(params, 'Λάθος μυστικό.'))
    return
  }

  const code = 'a_' + crypto.randomBytes(24).toString('hex')
  await db().collection('_mcp_oauth_codes').doc(code).set({
    clientId: params.client_id,
    redirectUri: params.redirect_uri,
    codeChallenge: params.code_challenge,
    resource: params.resource || resourceUrl(baseUrl(req)),
    expiresAt: Date.now() + CODE_TTL_MS,
  })
  const sep = params.redirect_uri.includes('?') ? '&' : '?'
  const loc = `${params.redirect_uri}${sep}code=${encodeURIComponent(code)}${params.state ? `&state=${encodeURIComponent(params.state)}` : ''}`
  res.redirect(302, loc)
}

// ── Token endpoint ──────────────────────────────────────────────────────────
function pkceOk(verifier: string, challenge: string): boolean {
  if (!verifier) return false
  const h = b64url(crypto.createHash('sha256').update(verifier).digest())
  return timingEqual(h, challenge)
}

export async function token(req: Request, res: Response): Promise<void> {
  cors(res)
  const body = (req.body ?? {}) as Record<string, string>
  const grant = String(body.grant_type ?? '')
  const base = baseUrl(req)

  if (grant === 'authorization_code') {
    const code = String(body.code ?? '')
    const ref = db().collection('_mcp_oauth_codes').doc(code)
    const snap = await ref.get()
    if (!snap.exists) {
      res.status(400).json({ error: 'invalid_grant' })
      return
    }
    const d = snap.data() as { clientId: string; redirectUri: string; codeChallenge: string; resource: string; expiresAt: number }
    await ref.delete() // single use
    if (d.expiresAt < Date.now()) {
      res.status(400).json({ error: 'invalid_grant', error_description: 'expired' })
      return
    }
    if (String(body.client_id ?? '') !== d.clientId || String(body.redirect_uri ?? '') !== d.redirectUri) {
      res.status(400).json({ error: 'invalid_grant', error_description: 'client/redirect mismatch' })
      return
    }
    if (!pkceOk(String(body.code_verifier ?? ''), d.codeChallenge)) {
      res.status(400).json({ error: 'invalid_grant', error_description: 'pkce' })
      return
    }
    await issueTokens(res, d.resource || resourceUrl(base), base, d.clientId)
    return
  }

  if (grant === 'refresh_token') {
    const rt = String(body.refresh_token ?? '')
    const ref = db().collection('_mcp_oauth_tokens').doc(rt)
    const snap = await ref.get()
    if (!snap.exists) {
      res.status(400).json({ error: 'invalid_grant' })
      return
    }
    const d = snap.data() as { expiresAt: number; resource: string }
    if (d.expiresAt < Date.now()) {
      await ref.delete()
      res.status(400).json({ error: 'invalid_grant', error_description: 'expired' })
      return
    }
    res.json({
      access_token: signAccessToken(d.resource || resourceUrl(base), base),
      token_type: 'Bearer',
      expires_in: ACCESS_TTL_S,
      scope: 'koinoxrista',
    })
    return
  }

  res.status(400).json({ error: 'unsupported_grant_type' })
}

async function issueTokens(res: Response, resource: string, iss: string, clientId: string): Promise<void> {
  const refresh = 'r_' + crypto.randomBytes(32).toString('hex')
  await db().collection('_mcp_oauth_tokens').doc(refresh).set({
    clientId,
    resource,
    expiresAt: Date.now() + REFRESH_TTL_MS,
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
  })
  res.json({
    access_token: signAccessToken(resource, iss),
    token_type: 'Bearer',
    expires_in: ACCESS_TTL_S,
    refresh_token: refresh,
    scope: 'koinoxrista',
  })
}

/** 401 με WWW-Authenticate που δείχνει στο resource metadata. */
export function unauthorized(req: Request, res: Response): void {
  const base = baseUrl(req)
  cors(res)
  res.set('WWW-Authenticate', `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource"`)
  res.status(401).json({ error: 'unauthorized' })
}
