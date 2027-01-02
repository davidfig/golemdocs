// POST /api/mcp: the connector for AI apps (docs/mcp-server.md). MCP over streamable HTTP, answering every request with plain JSON: the
// server never has anything to say on its own, so there is no event stream and no session. The bearer token is the only way in.

import type { Env } from '../cf.ts';
import { HttpError, json, smallText } from '../http.ts';
import { mcpEnabled, tokenUser } from './grants.ts';
import { resourceMetadataUrl, SCOPE } from './oauth.ts';
import { callTool, INSTRUCTIONS, TOOLS, warm } from './tools.ts';

const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26'];
/** Room for a file of the most it may be (`MAX_FILE`) in base64 or as text, and for the text of a note (`MAX_SENT`), escaped (`"` and a line's end are two characters each). */
const MAX_BODY_BYTES = 1024 * 1024;

interface Rpc {
  jsonrpc?: unknown;
  id?: unknown;
  method?: unknown;
  params?: Record<string, unknown> | null;
}

export async function handleMcp(request: Request, env: Env, url: URL, later?: (work: Promise<unknown>) => void): Promise<Response> {
  if (!mcpEnabled(env)) throw new HttpError(404, 'not found');
  const token = /^Bearer ([A-Za-z0-9_-]{20,200})$/i.exec(request.headers.get('authorization') ?? '')?.[1];
  const userId = token ? await tokenUser(env, token) : null;
  if (!userId) {
    const challenge = `Bearer ${token ? 'error="invalid_token", ' : ''}resource_metadata="${resourceMetadataUrl(url)}", scope="${SCOPE}"`;
    return json({ error: 'not signed in' }, 401, { 'www-authenticate': challenge });
  }
  if (request.method !== 'POST') return json({ error: 'method not allowed' }, 405, { allow: 'POST' });
  const text = await smallText(request, MAX_BODY_BYTES);

  let rpc: Rpc;
  try {
    rpc = JSON.parse(text) as Rpc;
  } catch {
    return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400);
  }
  if (!rpc || typeof rpc !== 'object' || Array.isArray(rpc)) return json({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Expected one request' } }, 400);
  // A notification, or an answer to something never asked: nothing to say.
  if (rpc.id === undefined || typeof rpc.method !== 'string') return new Response(null, { status: 202 });

  const id = typeof rpc.id === 'string' || typeof rpc.id === 'number' ? rpc.id : null;
  const reply = (result: object) => json({ jsonrpc: '2.0', id, result });
  const fail = (code: number, message: string) => json({ jsonrpc: '2.0', id, error: { code, message } });
  const params = rpc.params && typeof rpc.params === 'object' ? rpc.params : {};
  switch (rpc.method) {
    case 'initialize': {
      later?.(warm(env, userId));
      const asked = String(params.protocolVersion ?? '');
      return reply({
        protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'golemdocs', title: 'Golem Docs', version: '1.0.0' },
        instructions: INSTRUCTIONS,
      });
    }
    case 'ping':
      return reply({});
    case 'tools/list':
      return reply({ tools: TOOLS });
    case 'tools/call': {
      const args = params.arguments && typeof params.arguments === 'object' ? (params.arguments as Record<string, unknown>) : {};
      try {
        const result = await callTool(env, userId, url.origin, String(params.name ?? ''), args, later);
        return result ? reply(result) : fail(-32602, 'Unknown tool');
      } catch (error) {
        console.error('a connector tool failed:', error instanceof Error ? `${error.name}: ${error.message}` : 'unknown error');
        return reply({ content: [{ type: 'text', text: 'Golem Docs could not answer just now. Try again in a moment.' }], isError: true });
      }
    }
    default:
      return fail(-32601, 'Method not found');
  }
}
