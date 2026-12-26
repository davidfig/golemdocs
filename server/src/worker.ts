import { isAdmin, pictureOf } from './accounts.ts';
import { userAnalytics } from './analytics.ts';
import { addLiveChecks, readLiveChecks } from './liveChecks.ts';
import { authenticate } from './auth.ts';
import { handleAuth } from './authRoutes.ts';
import { billingSummary } from './billing.ts';
import type { Env, ExportedHandler } from './cf.ts';
import { handleDownloads } from './downloads.ts';
import { handleDocuments, handlePublic, handleView, ownStorage, resolveAccess, type DocumentRoute } from './documents.ts';
import { MAX_FEEDBACK_CHARS, addFeedback, allFeedback, deleteFeedback, resolveFeedback } from './feedback.ts';
import { HttpError, ID, json } from './http.ts';
import { handleFolders } from './folders.ts';
import { forgetFolders } from './folderShares.ts';
import { handleFolderLinkOrShares, handleFolderView, handleSharedFolders } from './sharedFolders.ts';
import { handleRoomMedia } from './roomMedia.ts';
import { handlePreferences } from './preferences.ts';
import { handleScriptClaims } from './scriptClaims.ts';
import { handleLiveMarker } from './liveMarker.ts';
import { handleReading } from './reading.ts';
import { handleRecent } from './recent.ts';
import { handleChanges, handleSeen, handleSeenComments } from './seen.ts';
import { Room } from './room.ts';
import { Relay, joinRelay } from './relay.ts';
import { handleSite } from './site.ts';
import { sharePreview } from './sharePreview.ts';
import { handleMcp } from './mcp/endpoint.ts';
import { MCP_PATH, handleOAuth, wellKnown } from './mcp/oauth.ts';
import { joinRoom, roomHeaders } from './roomGate.ts';
import { withRenewedSession } from './session.ts';
import { handlePolarWebhook, hasSync, startCheckout, startPortal, subscriptionFor, subscriptionRequired } from './subscriptions.ts';
import { CloudflareError, cloudStorageConfigured, userDb } from './userDb.ts';
import { refuseEncrypted } from './sealed.ts';

/**
 * The request's URL as the browser sees it. In development the client's Vite server proxies
 * /api to this Worker, which would otherwise see its own address; production never trusts this.
 */
function publicUrl(request: Request, env: Env): URL {
  const url = new URL(request.url);
  const development = env.ENVIRONMENT === 'local' || env.ENVIRONMENT === 'dev';
  const devOrigin = development ? request.headers.get('x-dev-origin') : null;
  if (!devOrigin) return url;
  const origin = new URL(devOrigin);
  url.protocol = origin.protocol;
  url.host = origin.host;
  return url;
}

/** Refuses (402 to the owner, 403 to anyone else) unless the document's owner has sync. */
async function requireOwnerSync(env: Env, userId: string, ownerId: string): Promise<void> {
  if (await hasSync(env, ownerId)) return;
  if (ownerId === userId) throw subscriptionRequired();
  throw new HttpError(403, 'the owner’s subscription has ended', 'subscription');
}

const routes: ExportedHandler = {
  async fetch(request, env, ctx) {
    try {
      const url = publicUrl(request, env);
      const path = url.pathname;
      // Production is https only: sign-in redirects and secure cookies are built from this URL.
      if (env.ENVIRONMENT === 'production' && url.protocol === 'http:') {
        url.protocol = 'https:';
        return new Response(null, { status: 308, headers: { location: url.href } });
      }

      // The shared-document page, with a public link's name and picture for link previews (sharePreview.ts).
      // Only production serves pages (env.ASSETS); in development Vite does.
      if (env.ASSETS && path === '/view') return await sharePreview(request, env, url);

      // The connector for AI apps (mcp/, docs/mcp-server.md): where to sign in, the sign-in, and the endpoint. It is off unless MCP_EMAILS is
      // set. Its bearer tokens work at MCP_PATH and nowhere else, and the session cookie never works there.
      const discovery = wellKnown(request, env, url);
      if (discovery) return discovery;
      if (path === MCP_PATH) return await handleMcp(request, env, url, ctx && ((work) => ctx.waitUntil(work)));
      if (path.startsWith('/api/oauth/')) return await handleOAuth(request, env, url);

      // Dev only: this port serves just /api (see assets in wrangler.jsonc); the page is Vite's.
      if (env.ENVIRONMENT !== 'production' && !path.startsWith('/api/')) {
        const page = new URL(url.pathname + url.search, 'http://localhost:5173');
        return new Response(`This is the API server. The app is at ${page.href}`, { status: 302, headers: { location: page.href, 'content-type': 'text/plain; charset=utf-8' } });
      }

      if (request.method === 'GET' && path === '/api/health') return json({ ok: true });
      // This server's links and whether it sells the subscription (site.ts), asked before anyone signs in.
      if (request.method === 'GET' && path === '/api/site') return handleSite(env);

      // The desktop app's installers are public: they are downloaded before there is an account (downloads.ts).
      if (path === '/api/downloads' || path.startsWith('/api/downloads/')) return await handleDownloads(request, env, path);

      // GET /api/public/:token[/file|/thumbnail|/live|/page]: a document's public link, for anyone (see handlePublic).
      const publicMatch = /^\/api\/public\/([^/]+)(?:\/(file|thumbnail|live|page))?$/.exec(path);
      if (publicMatch) return await handlePublic(request, env, publicMatch[1]!, publicMatch[2] as 'file' | 'thumbnail' | 'live' | 'page' | undefined);

      // GET /api/folder-public/:token[/file?path=…|/live?path=…|/page?path=…]: a folder's public link, for anyone (see handleFolderView).
      const folderPublicMatch = /^\/api\/folder-public\/([^/]+)(?:\/(file|live|page))?$/.exec(path);
      if (folderPublicMatch) return await handleFolderView(request, env, url, null, folderPublicMatch[1]!, folderPublicMatch[2] as 'file' | 'live' | 'page' | undefined);

      if (path.startsWith('/api/auth/')) return await handleAuth(request, env, url);

      // Polar's webhook has no session or origin; its signature is checked inside.
      if (path === '/api/webhooks/polar' && request.method === 'POST') return await handlePolarWebhook(request, env);

      const userId = await authenticate(request, env, url);
      if (!userId) throw new HttpError(401, 'not signed in');
      // The session cookie is SameSite=Lax already; this also refuses cross-origin writes outright.
      if (request.method !== 'GET' && request.method !== 'HEAD' && request.headers.get('origin') !== url.origin) {
        throw new HttpError(403, 'bad origin');
      }

      // A picture added while a document is edited together: its bytes, by hash.
      const mediaMatch = /^\/api\/rooms\/([^/]+)\/media\/([^/]+)$/.exec(path);
      if (mediaMatch) {
        const docId = mediaMatch[1]!;
        if (!ID.test(docId)) throw new HttpError(404, 'not found');
        const access = await resolveAccess(env, userId, docId);
        if (!access) throw new HttpError(404, 'not found');
        await requireOwnerSync(env, userId, access.ownerId);
        return await handleRoomMedia(request, env, access.ownerId, docId, access.role, mediaMatch[2]!);
      }

      // GET /api/relay?role=host|remote: the AI relay of this account (relay.ts, docs/ai-relay.md). Cookies ride along on
      // cross-site WebSocket handshakes, so the origin is checked here, as a room's is.
      if (path === '/api/relay') {
        if (request.method !== 'GET') throw new HttpError(404, 'not found');
        if (request.headers.get('origin') !== url.origin) throw new HttpError(403, 'bad origin');
        return joinRelay(env, request, userId, url.searchParams.get('role') ?? '');
      }

      const roomMatch = /^\/api\/rooms\/([^/]+)(\/document)?$/.exec(path);
      if (roomMatch) {
        const docId = roomMatch[1]!;
        if (!ID.test(docId) || request.method !== 'GET') throw new HttpError(404, 'not found');
        // Cookies ride along on cross-site WebSocket handshakes, so their origin is checked here
        // (a same-origin GET carries none, and the document is readable like any other GET).
        if (!roomMatch[2] && request.headers.get('origin') !== url.origin) throw new HttpError(403, 'bad origin');
        if (!env.ROOMS) throw new HttpError(503, 'multiplayer is not configured');
        const access = await resolveAccess(env, userId, docId);
        if (!access) throw new HttpError(404, 'not found');
        // The room saves into the owner's storage, so the owner must have sync (whoever is joining).
        await requireOwnerSync(env, userId, access.ownerId);
        // A room reads the edits it orders, so an encrypted document never has one (docs/encrypted-folders.md).
        const ownerDb = await userDb(env, access.ownerId);
        refuseEncrypted(ownerDb && (await ownerDb.first<{ encrypted: number | null }>('SELECT encrypted FROM documents WHERE id = ?', [docId])), 'editing together');
        const headers = roomHeaders(request.headers, userId, access.role, access.ownerId, docId, roomMatch[2] ? null : await pictureOf(env, userId));
        return joinRoom(env, docId, headers, !!roomMatch[2]);
      }

      // GET /api/view/:token[/file|/live|/page]: a document shared view-only, by its share's own address (see handleView).
      const viewMatch = /^\/api\/view\/([^/]+)(?:\/(file|live|page))?$/.exec(path);
      // Cookies ride along on cross-site WebSocket handshakes, so a live line's origin is checked here (as a room's is).
      if (viewMatch?.[2] === 'live' && request.headers.get('origin') !== url.origin) throw new HttpError(403, 'bad origin');
      if (viewMatch) return await handleView(request, env, userId, viewMatch[1]!, viewMatch[2] as 'file' | 'live' | 'page' | undefined);

      // GET /api/folder-view/:token[/file?path=…|/live?path=…|/page?path=…]: a folder shared view-only, by its share's own address (see handleFolderView).
      const folderViewMatch = /^\/api\/folder-view\/([^/]+)(?:\/(file|live|page))?$/.exec(path);
      if (folderViewMatch?.[2] === 'live' && request.headers.get('origin') !== url.origin) throw new HttpError(403, 'bad origin');
      if (folderViewMatch) return await handleFolderView(request, env, url, userId, folderViewMatch[1]!, folderViewMatch[2] as 'file' | 'live' | 'page' | undefined);

      // /api/shared-folders[/:ownerId/:folderId[/tree|/folders/:id]]: folders other people shared with this user (sharedFolders.ts).
      const sharedFoldersMatch = /^\/api\/shared-folders(?:\/([^/]+)\/([^/]+)(?:\/(tree|folders)(?:\/([^/]+))?)?)?$/.exec(path);
      if (sharedFoldersMatch) {
        if (!cloudStorageConfigured(env)) throw new HttpError(503, 'cloud storage is not configured');
        const [, ownerId, folderId, sub, childId] = sharedFoldersMatch;
        return await handleSharedFolders(request, env, userId, { ownerId, folderId, sub: sub as 'tree' | 'folders' | undefined, childId }, ctx && ((work) => ctx.waitUntil(work)));
      }

      // /api/folders/:id/shares[/:userId] and /api/folders/:id/link: who an owner's folder is shared with, and its public link.
      const folderShareMatch = /^\/api\/folders\/([^/]+)\/(shares|link)(?:\/([^/]+))?$/.exec(path);
      if (folderShareMatch) {
        if (!cloudStorageConfigured(env)) throw new HttpError(503, 'cloud storage is not configured');
        const [, folderId, sub, granteeId] = folderShareMatch;
        if (!ID.test(folderId!)) throw new HttpError(404, 'not found');
        return await handleFolderLinkOrShares(request, env, userId, folderId!, sub as 'shares' | 'link', granteeId, ctx && ((work) => ctx.waitUntil(work)));
      }

      // GET /api/subscription: whether this user has paid for sync.
      if (path === '/api/subscription' && request.method === 'GET') return json({ ...((await subscriptionFor(env, userId)) ?? { status: 'none', active: false, currentPeriodEnd: null, cancelAtPeriodEnd: false }), sync: await hasSync(env, userId) });

      // POST /api/checkout: the Polar page where this user pays for sync. POST /api/portal: where they manage it.
      if (path === '/api/checkout' && request.method === 'POST') return json(await startCheckout(env, userId, `${url.origin}/?subscribed=1`));
      if (path === '/api/portal' && request.method === 'POST') return json(await startPortal(env, userId));
      // Everything under /api/admin/ is for admins only. The check is here, once, for the whole prefix, so no
      // admin route can forget it; the client hiding the menu is a convenience, not the protection.
      if (path === '/api/admin' || path.startsWith('/api/admin/')) {
        if (!(await isAdmin(env, userId))) throw new HttpError(403, 'forbidden');
      }

      // GET /api/admin/billing: what Cloudflare is charging this month.
      if (path === '/api/admin/billing' && request.method === 'GET') {
        return json(await billingSummary(env));
      }

      // GET /api/admin/analytics: how many users there are and how that grew. 
      if (path === '/api/admin/analytics' && request.method === 'GET') {
        return json(await userAnalytics(env));
      }

      // GET /api/admin/feedback: everything people have sent. 
      if (path === '/api/admin/feedback' && request.method === 'GET') {
        return json(await allFeedback(env));
      }

      // PATCH /api/admin/feedback/:id { resolved }, DELETE /api/admin/feedback/:id. 
      const feedbackMatch = /^\/api\/admin\/feedback\/(\d+)$/.exec(path);
      if (feedbackMatch) {
        const id = Number(feedbackMatch[1]);
        if (request.method === 'DELETE') {
          if (!(await deleteFeedback(env, id))) throw new HttpError(404, 'not found');
          return json({ ok: true });
        }
        if (request.method === 'PATCH') {
          const body = (await request.json().catch(() => null)) as { resolved?: unknown } | null;
          if (typeof body?.resolved !== 'boolean') throw new HttpError(400, 'expected { resolved: boolean }');
          if (!(await resolveFeedback(env, id, body.resolved))) throw new HttpError(404, 'not found');
          return json({ ok: true });
        }
        throw new HttpError(405, 'method not allowed');
      }

      // POST /api/live-checks { opened, stale }: documents with live blocks opened, and how many were out of date (liveChecks.ts).
      if (path === '/api/live-checks' && request.method === 'POST') {
        const { opened, stale } = readLiveChecks(await request.json().catch(() => null));
        // 410 once the count has ended: the app stops asking.
        if (!(await addLiveChecks(env, opened, stale))) throw new HttpError(410, 'the live block count has ended');
        return json({ ok: true });
      }

      // POST /api/feedback { message }: send feedback to the admins.
      if (path === '/api/feedback' && request.method === 'POST') {
        const body = (await request.json().catch(() => null)) as { message?: unknown } | null;
        const message = typeof body?.message === 'string' ? body.message.trim() : '';
        if (!message) throw new HttpError(400, 'expected { message }');
        if (message.length > MAX_FEEDBACK_CHARS) throw new HttpError(413, 'feedback is too long');
        await addFeedback(env, userId, message);
        return json({ ok: true }, 201);
      }

      // GET/PUT /api/preferences: the user's interface settings, kept in their account (preferences.ts).
      if (path === '/api/preferences') {
        if (!cloudStorageConfigured(env)) {
          throw new HttpError(503, 'cloud storage is not configured');
        }
        const { syncing, ownDb } = await ownStorage(env, userId, request.method);
        return await handlePreferences(request, url, ownDb, syncing);
      }

      // POST /api/script-claims: a scheduled script run, claimed by one of the person's devices (scriptClaims.ts).
      if (path === '/api/script-claims') {
        const { ownDb } = cloudStorageConfigured(env) ? await ownStorage(env, userId, 'GET') : { ownDb: null };
        return await handleScriptClaims(request, ownDb);
      }

      // GET/POST /api/live-marker: how far the person's devices have kept live blocks up to date (liveMarker.ts).
      if (path === '/api/live-marker') {
        const { ownDb } = cloudStorageConfigured(env) ? await ownStorage(env, userId, 'GET') : { ownDb: null };
        return await handleLiveMarker(request, ownDb);
      }

      // GET/POST /api/seen: what the person has seen of each document, on any device; GET/POST /api/seen/comments: of each comment in one;
      // GET /api/changes: whether to look again (seen.ts).
      if (path === '/api/seen' || path === '/api/seen/comments' || path === '/api/changes') {
        const { ownDb } = cloudStorageConfigured(env) ? await ownStorage(env, userId, 'GET') : { ownDb: null };
        if (path === '/api/seen/comments') return await handleSeenComments(request, url, ownDb);
        return path === '/api/seen' ? await handleSeen(request, ownDb) : await handleChanges(request, ownDb);
      }

      // GET/PUT /api/reading: where the user is in each book they read, kept in their account (reading.ts).
      if (path === '/api/reading') {
        if (!cloudStorageConfigured(env)) {
          throw new HttpError(503, 'cloud storage is not configured');
        }
        const { syncing, ownDb } = await ownStorage(env, userId, request.method);
        return await handleReading(request, url, ownDb, syncing);
      }

      // GET/POST /api/recent: the documents the user opened lately, on any device (recent.ts).
      if (path === '/api/recent') {
        if (!cloudStorageConfigured(env)) return json({ kept: false, opened: [], now: Date.now() });
        const { syncing, ownDb } = await ownStorage(env, userId, request.method);
        return await handleRecent(request, ownDb, syncing);
      }

      // The rest are the user's folders (folders.ts) and documents (documents.ts).
      const match = /^\/api\/(documents|shared|folders|trash)(?:\/([^/]+)(?:\/(thumbnail|index|shares|versions|link|page|restore|file|words|outside)(?:\/([^/]+)(?:\/(restore|words))?)?)?)?$/.exec(path);
      if (!match) throw new HttpError(404, 'not found');
      const [, collection, id, sub0, granteeId, action0] = match;
      // `/api/trash/:id/restore` and `/api/trash/:id/file` have their action where the other collections have a sub-resource.
      const sub = sub0 === 'restore' || sub0 === 'file' ? undefined : sub0;
      const action = sub0 === 'restore' || sub0 === 'file' ? sub0 : action0;
      const batchUpload = collection === 'documents' && id === 'batch' && sub === undefined;
      if (id !== undefined && !batchUpload && !ID.test(id)) throw new HttpError(404, 'not found');
      if (collection === 'shared' && id !== undefined) throw new HttpError(404, 'not found');
      if (collection === 'folders' && (sub !== undefined || action !== undefined)) throw new HttpError(404, 'not found');
      // Only a trashed document has `restore` or `file` right after its id; only a version has `restore` after the version.
      if ((sub0 === 'restore' || sub0 === 'file') && collection !== 'trash') throw new HttpError(404, 'not found');
      if (collection === 'trash' && (sub !== undefined || granteeId !== undefined)) throw new HttpError(404, 'not found');
      if (action0 !== undefined && sub0 !== 'versions') throw new HttpError(404, 'not found');

      // Locally and on a self-hosted server, catalogues live in the directory database (see userDb.ts).
      if (!cloudStorageConfigured(env)) {
        throw new HttpError(503, 'cloud storage is not configured');
      }
      if (collection === 'folders') {
        const { syncing, ownDb } = await ownStorage(env, userId, request.method);
        return await handleFolders(request, id, ownDb, syncing, (ids) => forgetFolders(env, userId, ids));
      }
      return await handleDocuments(request, env, userId, url, { collection, id, sub, granteeId, action } as DocumentRoute, ctx && ((work) => ctx.waitUntil(work)));
    } catch (error) {
      if (error instanceof HttpError) return json({ error: error.message, ...(error.code ? { code: error.code } : {}) }, error.status);
      console.error(error instanceof CloudflareError ? `${error.message} ${JSON.stringify(error.errors)}` : error);
      // Cloudflare's API is rate limited: tell the page to wait and try again, not that the server broke.
      if (error instanceof CloudflareError && error.status === 429) {
        // Past its limit Cloudflare blocks the API for five minutes.
        const wait = Math.min(Math.ceil(error.retryAfter ?? 30), 300);
        return new Response(JSON.stringify({ error: 'busy, try again shortly' }), { status: 429, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'retry-after': String(wait) } });
      }
      return json({ error: 'internal error' }, 500);
    }
  },
};

const handler: ExportedHandler = {
  async fetch(request, env, ctx) {
    return withRenewedSession(request, await routes.fetch(request, env, ctx));
  },
};

export { Room, Relay };
export default handler;
