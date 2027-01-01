// Sign-in for the connector (docs/mcp-server.md): the small part of OAuth 2.1 that Claude's apps use, with the person's own Golem Docs
// session as the login.
//
//   GET  /.well-known/oauth-protected-resource[/api/mcp]   RFC 9728: where to sign in for /api/mcp
//   GET  /.well-known/oauth-authorization-server           RFC 8414: this server's addresses
//   POST /api/oauth/register       RFC 7591, storing nothing: there is one client, Claude, and only its callback address is accepted
//   GET  /api/oauth/authorize      sign in if needed, then "Let Claude read and change your documents?"
//   POST /api/oauth/authorize      the answer; Allow sends Claude a code
//   POST /api/oauth/token          a code, or a refresh token, for new tokens
//   GET|POST /api/oauth/connections   see the connections and end them
//
// Everything answers 404 unless MCP_EMAILS is set, and only the people it lists can allow anything.

import { describeUser } from '../accounts.ts';
import { authenticate } from '../auth.ts';
import { offeredProviders } from '../authRoutes.ts';
import type { Env } from '../cf.ts';
import { HttpError, json, smallText } from '../http.ts';
import { mcpSearchKey } from '../keys.ts';
import { createCode, disconnectAll, exchangeCode, grantsOf, mcpAllowed, mcpEnabled, refresh, type Tokens } from './grants.ts';
import { html, page } from './pages.ts';

export const SCOPES = ['documents.read', 'documents.write'];
export const SCOPE = SCOPES.join(' ');
export const MCP_PATH = '/api/mcp';
/** The one place a code is ever sent: Claude's web, desktop and phone apps all sign in through it (claude.com/docs/connectors/building/authentication). */
export const CLAUDE_CALLBACK = 'https://claude.ai/api/mcp/auth_callback';
/** May be registered beside it, in case Claude names both of its addresses, but a code is never sent there. */
const CLAUDE_ALSO = 'https://claude.com/api/mcp/auth_callback';
const CLIENT_ID = 'claude';
const MAX_FORM_BYTES = 8 * 1024;

export const resourceMetadataUrl = (url: URL): string => `${url.origin}/.well-known/oauth-protected-resource${MCP_PATH}`;

/** The discovery documents; null for a path that isn't one. */
export function wellKnown(request: Request, env: Env, url: URL): Response | null {
  const path = url.pathname;
  const resource = path === '/.well-known/oauth-protected-resource' || path === `/.well-known/oauth-protected-resource${MCP_PATH}`;
  const server = path === '/.well-known/oauth-authorization-server';
  if (!path.startsWith('/.well-known/oauth-')) return null;
  if (!mcpEnabled(env) || !(resource || server)) return json({ error: 'not found' }, 404);
  if (request.method !== 'GET') return json({ error: 'method not allowed' }, 405);
  if (resource) return json({ resource: url.origin + MCP_PATH, resource_name: 'Golem Docs', authorization_servers: [url.origin], scopes_supported: SCOPES, bearer_methods_supported: ['header'] });
  return json({
    issuer: url.origin,
    authorization_endpoint: `${url.origin}/api/oauth/authorize`,
    token_endpoint: `${url.origin}/api/oauth/token`,
    registration_endpoint: `${url.origin}/api/oauth/register`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    scopes_supported: SCOPES,
    authorization_response_iss_parameter_supported: true,
  });
}

/** What the authorize request asks for, checked. `refuse` is shown here, never sent anywhere: the address to send it to is what's wrong. */
type Asked = { refuse: string } | { error: string; state: string | null } | { challenge: string; state: string | null };

function readAuthorize(params: URLSearchParams, url: URL): Asked {
  // A parameter given twice could be read one way here and another elsewhere.
  for (const key of params.keys()) if (params.getAll(key).length > 1) return { refuse: 'The request from the app is not valid.' };
  if (params.get('client_id') !== CLIENT_ID) return { refuse: 'This app is not one that can connect to Golem Docs.' };
  if (params.get('redirect_uri') !== CLAUDE_CALLBACK) return { refuse: 'This app asked to be answered at an address that is not Claude’s.' };
  const state = params.get('state');
  if (params.get('response_type') !== 'code') return { error: 'unsupported_response_type', state };
  const challenge = params.get('code_challenge') ?? '';
  if (params.get('code_challenge_method') !== 'S256' || !/^[A-Za-z0-9_-]{43}$/.test(challenge)) return { error: 'invalid_request', state };
  const resource = params.get('resource');
  if (resource !== null && resource.replace(/\/$/, '') !== url.origin + MCP_PATH) return { error: 'invalid_target', state };
  return { challenge, state };
}

function answerClaude(url: URL, state: string | null, params: Record<string, string>): Response {
  const target = new URL(CLAUDE_CALLBACK);
  for (const [key, value] of Object.entries(params)) target.searchParams.set(key, value);
  if (state !== null) target.searchParams.set('state', state);
  target.searchParams.set('iss', url.origin);
  return new Response(null, { status: 303, headers: { location: target.href, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });
}

/** Links to sign in, coming back to `back`. */
function signInPage(env: Env, title: string, message: string, back: string): Response {
  const links = offeredProviders(env).map((p) => html`<a class="button" href="/api/auth/start/${p.id}?return=${encodeURIComponent(back)}">${p.name}</a>`);
  return page(title, html`<p>${message}</p><div class="buttons">${links}</div>`);
}

async function authorize(request: Request, env: Env, url: URL): Promise<Response> {
  const params = request.method === 'POST' ? new URLSearchParams(await smallText(request, MAX_FORM_BYTES)) : url.searchParams;
  const allow = params.get('answer') === 'allow';
  params.delete('answer');
  const asked = readAuthorize(params, url);
  if ('refuse' in asked) return page('Can’t connect', html`<p>${asked.refuse}</p>`, 400);
  if ('error' in asked) return answerClaude(url, asked.state, { error: asked.error });

  const back = `/api/oauth/authorize?${params}`;
  const userId = await authenticate(request, env, url);
  if (!userId) return signInPage(env, 'Sign in to Golem Docs', 'Claude is asking to read and change your documents. Sign in to your account first.', back);
  const user = await describeUser(env, userId);
  if (!(await mcpAllowed(env, userId))) {
    return signInPage(env, 'This account can’t connect', `You are signed in as ${user.email ?? 'someone'}, which is not an account that can connect Claude. Sign in with another one:`, back);
  }
  if (request.method === 'POST') {
    // Only the page below may answer. The cookie is SameSite=Lax, so another site's form would come without it anyway.
    if (request.headers.get('origin') !== url.origin) throw new HttpError(403, 'bad origin');
    return answerClaude(url, asked.state, allow ? { code: await createCode(env, userId, asked.challenge, CLAUDE_CALLBACK) } : { error: 'access_denied' });
  }
  return page(
    'Let Claude read and change your documents?',
    html`<p>Signed in as <strong>${user.email ?? user.name ?? 'you'}</strong>.</p>
      <p>Allow this only if you have just started adding Golem Docs in Claude yourself. If someone sent you a link here, press Cancel.</p>
      <ul>
        <li>Claude will be able to list, search and read every document in your account, in any conversation where this connector is on.</li>
        <li>What it reads is sent to Anthropic as part of that conversation.</li>
        <li>It will be able to change your Markdown and text notes and make new ones. Each change keeps the version before it, in Version History.</li>
        <li>It will be able to move documents to the trash, where you can restore them for 30 days. It can’t empty the trash or delete anything for good.</li>
        <li>It will be able to make folders, and to move and rename documents and folders.</li>
        <li>It can’t share anything, or change, move or delete what other people can see.</li>
        <li>Encrypted documents and folders are left out, and so are the trash and documents that other people share with you or add to your folders.</li>
      </ul>
      <form method="post" action="/api/oauth/authorize">
        ${[...params].map(([name, value]) => html`<input type="hidden" name="${name}" value="${value}">`)}
        <div class="buttons"><button name="answer" value="allow" class="primary">Allow</button><button name="answer" value="deny">Cancel</button></div>
      </form>
      <p class="note">You can end this at any time at ${url.host}/api/oauth/connections.</p>`,
    200,
    // Chromium applies form-action to where the form's answer redirects, too.
    { formAction: `'self' ${new URL(CLAUDE_CALLBACK).origin} ${new URL(CLAUDE_ALSO).origin}` },
  );
}

const tokenAnswer = (tokens: Tokens): Response =>
  json({ access_token: tokens.accessToken, token_type: 'Bearer', expires_in: tokens.expiresIn, refresh_token: tokens.refreshToken, scope: SCOPE });

async function token(request: Request, env: Env, url: URL): Promise<Response> {
  const form = new URLSearchParams(await smallText(request, MAX_FORM_BYTES));
  const get = (name: string) => form.get(name) ?? '';
  if (get('client_id') !== CLIENT_ID) return json({ error: 'invalid_client' }, 401);
  if (form.has('resource') && get('resource').replace(/\/$/, '') !== url.origin + MCP_PATH) return json({ error: 'invalid_target' }, 400);
  let tokens: Tokens | null;
  if (get('grant_type') === 'authorization_code') tokens = await exchangeCode(env, get('code'), get('code_verifier'), get('redirect_uri'));
  else if (get('grant_type') === 'refresh_token') tokens = await refresh(env, get('refresh_token'));
  else return json({ error: 'unsupported_grant_type' }, 400);
  return tokens ? tokenAnswer(tokens) : json({ error: 'invalid_grant' }, 400);
}

async function register(request: Request): Promise<Response> {
  let body: { redirect_uris?: unknown };
  try {
    body = (JSON.parse(await smallText(request, MAX_FORM_BYTES)) ?? {}) as { redirect_uris?: unknown };
  } catch (error) {
    if (error instanceof HttpError) throw error;
    return json({ error: 'invalid_client_metadata' }, 400);
  }
  const uris = body.redirect_uris;
  if (!Array.isArray(uris) || !uris.includes(CLAUDE_CALLBACK) || uris.some((uri) => uri !== CLAUDE_CALLBACK && uri !== CLAUDE_ALSO)) return json({ error: 'invalid_redirect_uri', error_description: 'Only Claude’s apps can connect.' }, 400);
  return json(
    { client_id: CLIENT_ID, client_name: 'Claude', redirect_uris: [CLAUDE_CALLBACK], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none', scope: SCOPE },
    201,
  );
}

async function connections(request: Request, env: Env, url: URL): Promise<Response> {
  const userId = await authenticate(request, env, url);
  if (!userId) return signInPage(env, 'Sign in to Golem Docs', 'Sign in to see whether Claude is connected to your account.', '/api/oauth/connections');
  if (request.method === 'POST') {
    if (request.headers.get('origin') !== url.origin) throw new HttpError(403, 'bad origin');
    await disconnectAll(env, userId);
    return new Response(null, { status: 303, headers: { location: '/api/oauth/connections', 'cache-control': 'no-store' } });
  }
  const grants = await grantsOf(env, userId);
  const when = (at: number) => `${new Date(at).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
  const end = (label: string) => html`<form method="post" action="/api/oauth/connections"><div class="buttons"><button class="primary">${label}</button></div></form>`;
  if (!grants.length) {
    // Left by a connection that ran out unused (docs/mcp-server.md).
    const kept = await env.FILES.head(mcpSearchKey(userId));
    return page('Claude is not connected', html`<p>No AI app can read or change the documents in this account.</p>${kept ? html`<p>Text kept for searching is still stored.</p>${end('Delete it')}` : ''}`);
  }
  return page(
    'Claude is connected',
    html`<ul>${grants.map((g) => html`<li>Connected ${when(g.created_at)}. ${g.last_used_at ? `Last used ${when(g.last_used_at)}.` : 'Not used yet.'}</li>`)}</ul>
      ${end('Disconnect')}
      <p class="note">Disconnecting stops ${grants.length > 1 ? 'all of these' : 'it'} at once. Conversations keep what Claude has already read.</p>`,
  );
}

/** /api/oauth/*. */
export async function handleOAuth(request: Request, env: Env, url: URL): Promise<Response> {
  if (!mcpEnabled(env)) throw new HttpError(404, 'not found');
  const route = `${request.method} ${url.pathname.slice('/api/oauth/'.length)}`;
  if (route === 'GET authorize' || route === 'POST authorize') return authorize(request, env, url);
  if (route === 'POST token') return token(request, env, url);
  if (route === 'POST register') return register(request);
  if (route === 'GET connections' || route === 'POST connections') return connections(request, env, url);
  throw new HttpError(404, 'not found');
}
