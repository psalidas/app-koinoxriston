// Remote MCP server (Streamable HTTP) + OAuth, ως ένα Firebase HTTP function.
// Στήνεται πίσω από hosting rewrites, οπότε το σταθερό URL είναι:
//   MCP endpoint:  https://app-koinoxriston.web.app/mcp
//   Discovery:     https://app-koinoxriston.web.app/.well-known/oauth-*
// Προστέθηκε ως «custom connector» στο claude.ai με αυτό το /mcp URL.

import { onRequest } from 'firebase-functions/v2/https'
import { logger } from 'firebase-functions/v2'
import {
  cors, protectedResourceMetadata, authServerMetadata, registerClient,
  authorize, token, unauthorized, verifyAccessToken,
} from './oauth'
import { TOOLS, callTool } from './tools'

const PROTOCOL_VERSION = '2025-06-18'
const SERVER_INFO = { name: 'koinoxrista', version: '1.0.0' }

interface RpcReq { jsonrpc?: string; id?: unknown; method?: string; params?: Record<string, unknown> }

function rpcResult(id: unknown, result: unknown) {
  return { jsonrpc: '2.0', id: id ?? null, result }
}
function rpcError(id: unknown, code: number, message: string) {
  return { jsonrpc: '2.0', id: id ?? null, error: { code, message } }
}

async function handleRpc(msg: RpcReq): Promise<object | null> {
  const { method, id } = msg
  // Notifications (χωρίς id) — καμία απάντηση.
  if (id === undefined || id === null) {
    return null
  }
  switch (method) {
    case 'initialize':
      return rpcResult(id, {
        protocolVersion: (msg.params?.protocolVersion as string) || PROTOCOL_VERSION,
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
      })
    case 'ping':
      return rpcResult(id, {})
    case 'tools/list':
      return rpcResult(id, { tools: TOOLS })
    case 'tools/call': {
      const name = String(msg.params?.name ?? '')
      const args = (msg.params?.arguments ?? {}) as Record<string, unknown>
      try {
        const text = await callTool(name, args)
        return rpcResult(id, { content: [{ type: 'text', text }] })
      } catch (e) {
        return rpcResult(id, { content: [{ type: 'text', text: `Σφάλμα: ${(e as Error).message}` }], isError: true })
      }
    }
    default:
      return rpcError(id, -32601, `Method not found: ${method}`)
  }
}

export const mcp = onRequest({ region: 'europe-west1', invoker: 'public', cors: false }, async (req, res) => {
  const path = (req.path || '/').replace(/\/+$/, '') || '/'

  if (req.method === 'OPTIONS') {
    cors(res)
    res.status(204).send('')
    return
  }

  try {
    // ── Discovery ──
    if (req.method === 'GET' && path === '/.well-known/oauth-protected-resource') return void protectedResourceMetadata(req, res)
    if (req.method === 'GET' && path === '/.well-known/oauth-authorization-server') return void authServerMetadata(req, res)

    // ── OAuth ──
    if (req.method === 'POST' && path === '/oauth/register') return void (await registerClient(req, res))
    if (path === '/oauth/authorize') return void (await authorize(req, res))
    if (req.method === 'POST' && path === '/oauth/token') return void (await token(req, res))

    // ── MCP endpoint ──
    if (path === '/mcp') {
      const auth = req.get('authorization') || ''
      const tok = auth.startsWith('Bearer ') ? auth.slice(7) : ''
      if (!tok || !verifyAccessToken(tok)) return void unauthorized(req, res)

      cors(res)
      if (req.method === 'GET') {
        // Δεν υποστηρίζουμε server-initiated SSE stream.
        res.status(405).json(rpcError(null, -32000, 'Method Not Allowed'))
        return
      }
      if (req.method !== 'POST') {
        res.status(405).send('')
        return
      }

      const body = req.body as RpcReq | RpcReq[]
      if (Array.isArray(body)) {
        const out: object[] = []
        for (const m of body) {
          const r = await handleRpc(m)
          if (r) out.push(r)
        }
        if (out.length === 0) { res.status(202).send(''); return }
        res.json(out)
        return
      }
      const r = await handleRpc(body || {})
      if (!r) { res.status(202).send(''); return }
      res.json(r)
      return
    }

    cors(res)
    res.status(404).json({ error: 'not_found' })
  } catch (e) {
    logger.error('mcp handler error', { err: (e as Error).message, path })
    cors(res)
    res.status(500).json(rpcError(null, -32603, 'Internal error'))
  }
})
