// Who may use the connector for AI apps, and the codes and tokens that prove it (docs/mcp-server.md). Only SHA-256 hashes are stored,
// as for sessions (session.ts), so a leaked database can't be replayed.

import { hasVerifiedEmail } from '../accounts.ts';
import type { Env } from '../cf.ts';
import { constantTimeEqual, pkceChallenge, randomToken, sha256Hex } from '../crypto.ts';
import { mcpSearchKey } from '../keys.ts';

const CODE_TTL_MS = 60 * 1000;
const ACCESS_TTL_MS = 60 * 60 * 1000;
/** A connection not used for this long has to be made again. */
const REFRESH_TTL_MS = 90 * 24 * 60 * 60 * 1000;
/** A refresh token works again for this long after its first use: the answer that carried the new one may have been lost, or two requests refreshed at once. */
const REFRESH_GRACE_MS = 60 * 1000;
/** `last_used_at` is written at most this often. */
const TOUCH_MS = 60 * 1000;

/** Whether the connector is on at all: only with MCP_EMAILS set. */
export const mcpEnabled = (env: Env): boolean => !!env.MCP_EMAILS?.trim();

/** Whether this user may use the connector: a verified email of theirs is in MCP_EMAILS. Asked on every request, so taking an email off the list cuts it off at once. */
export const mcpAllowed = (env: Env, userId: string): Promise<boolean> => hasVerifiedEmail(env, userId, env.MCP_EMAILS);

/** `mcpAllowed` for someone who is connected: when they no longer are allowed, their connections end and the text kept for searching goes. */
async function stillAllowed(env: Env, userId: string): Promise<boolean> {
  if (await mcpAllowed(env, userId)) return true;
  await disconnectAll(env, userId);
  return false;
}

/** Whether the user has a connection, so text may be kept for searching. */
export const connected = async (env: Env, userId: string): Promise<boolean> => (await mcpAllowed(env, userId)) && (await grantsOf(env, userId)).length > 0;

export interface Tokens {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

/** A code for the person who just pressed Allow. */
export async function createCode(env: Env, userId: string, challenge: string, redirectUri: string): Promise<string> {
  const code = randomToken(32);
  const now = Date.now();
  await env.DIRECTORY.prepare('DELETE FROM mcp_codes WHERE expires_at < ?').bind(now - ACCESS_TTL_MS).run();
  await env.DIRECTORY.prepare('INSERT INTO mcp_codes (code_hash, user_id, challenge, redirect_uri, expires_at) VALUES (?, ?, ?, ?, ?)')
    .bind(await sha256Hex(code), userId, challenge, redirectUri, now + CODE_TTL_MS)
    .run();
  return code;
}

async function issue(env: Env, grantId: string): Promise<Tokens> {
  const now = Date.now();
  const [accessToken, refreshToken] = [randomToken(32), randomToken(32)];
  const insert = 'INSERT INTO mcp_tokens (token_hash, grant_id, kind, expires_at) VALUES (?, ?, ?, ?)';
  await env.DIRECTORY.batch([
    env.DIRECTORY.prepare('DELETE FROM mcp_tokens WHERE expires_at < ?').bind(now),
    env.DIRECTORY.prepare(insert).bind(await sha256Hex(accessToken), grantId, 'access', now + ACCESS_TTL_MS),
    env.DIRECTORY.prepare(insert).bind(await sha256Hex(refreshToken), grantId, 'refresh', now + REFRESH_TTL_MS),
  ]);
  return { accessToken, refreshToken, expiresIn: ACCESS_TTL_MS / 1000 };
}

/** Ends one connection; with the last one goes the text kept for searching. */
async function deleteGrant(env: Env, grantId: string): Promise<void> {
  const grant = await env.DIRECTORY.prepare('SELECT user_id FROM mcp_grants WHERE id = ?').bind(grantId).first<{ user_id: string }>();
  await env.DIRECTORY.batch([
    env.DIRECTORY.prepare('DELETE FROM mcp_tokens WHERE grant_id = ?').bind(grantId),
    env.DIRECTORY.prepare('DELETE FROM mcp_grants WHERE id = ?').bind(grantId),
  ]);
  if (grant && !(await grantsOf(env, grant.user_id)).length) await disconnectAll(env, grant.user_id);
}

/** Tokens for a code, or null when it isn't good. A code works once, whether or not the rest is right; a second try ends the connection the first one made. */
export async function exchangeCode(env: Env, code: string, verifier: string, redirectUri: string): Promise<Tokens | null> {
  const hash = await sha256Hex(code);
  const grantId = randomToken(16);
  const now = Date.now();
  const row = await env.DIRECTORY.prepare('UPDATE mcp_codes SET grant_id = ? WHERE code_hash = ? AND grant_id IS NULL AND expires_at > ? RETURNING user_id, challenge, redirect_uri')
    .bind(grantId, hash, now)
    .first<{ user_id: string; challenge: string; redirect_uri: string }>();
  if (!row) {
    const used = await env.DIRECTORY.prepare('SELECT grant_id FROM mcp_codes WHERE code_hash = ?').bind(hash).first<{ grant_id: string | null }>();
    if (used?.grant_id) {
      // The code goes first: an exchange still under way needs it (below).
      await env.DIRECTORY.prepare('DELETE FROM mcp_codes WHERE code_hash = ?').bind(hash).run();
      await deleteGrant(env, used.grant_id);
    }
    return null;
  }
  if (row.redirect_uri !== redirectUri || !constantTimeEqual(row.challenge, await pkceChallenge(verifier))) return null;
  if (!(await mcpAllowed(env, row.user_id))) return null;
  // Only while the code is still there: Disconnect, or a second use of it, deletes it, and this connection must not outlive that.
  const made = await env.DIRECTORY.prepare('INSERT INTO mcp_grants (id, user_id, created_at) SELECT ?, user_id, ? FROM mcp_codes WHERE code_hash = ? AND grant_id = ? RETURNING id')
    .bind(grantId, now, hash, grantId)
    .first();
  return made ? issue(env, grantId) : null;
}

/** New tokens for a refresh token, or null when it isn't good. One used again after the grace time was copied by someone, so its connection ends. */
export async function refresh(env: Env, token: string): Promise<Tokens | null> {
  const hash = await sha256Hex(token);
  const now = Date.now();
  const row = await env.DIRECTORY.prepare(
    "UPDATE mcp_tokens SET used_at = COALESCE(used_at, ?) WHERE token_hash = ? AND kind = 'refresh' AND expires_at > ? AND (used_at IS NULL OR used_at > ?) RETURNING grant_id",
  )
    .bind(now, hash, now, now - REFRESH_GRACE_MS)
    .first<{ grant_id: string }>();
  if (!row) {
    const old = await env.DIRECTORY.prepare("SELECT grant_id, used_at FROM mcp_tokens WHERE token_hash = ? AND kind = 'refresh'").bind(hash).first<{ grant_id: string; used_at: number | null }>();
    if (old?.used_at != null) await deleteGrant(env, old.grant_id);
    return null;
  }
  const grant = await env.DIRECTORY.prepare('SELECT user_id FROM mcp_grants WHERE id = ?').bind(row.grant_id).first<{ user_id: string }>();
  if (!grant || !(await stillAllowed(env, grant.user_id))) return null;
  return issue(env, row.grant_id);
}

/** The user an access token stands for, or null. */
export async function tokenUser(env: Env, token: string): Promise<string | null> {
  const now = Date.now();
  const row = await env.DIRECTORY.prepare(
    "SELECT g.id, g.user_id, g.last_used_at FROM mcp_tokens t JOIN mcp_grants g ON g.id = t.grant_id WHERE t.token_hash = ? AND t.kind = 'access' AND t.expires_at > ?",
  )
    .bind(await sha256Hex(token), now)
    .first<{ id: string; user_id: string; last_used_at: number | null }>();
  if (!row || !(await stillAllowed(env, row.user_id))) return null;
  if (now - (row.last_used_at ?? 0) > TOUCH_MS) await env.DIRECTORY.prepare('UPDATE mcp_grants SET last_used_at = ? WHERE id = ?').bind(now, row.id).run();
  return row.user_id;
}

export interface Grant {
  created_at: number;
  last_used_at: number | null;
}

/** The user's connections, newest first; not those left unused until their tokens ran out. */
export async function grantsOf(env: Env, userId: string): Promise<Grant[]> {
  return (await env.DIRECTORY.prepare('SELECT created_at, last_used_at FROM mcp_grants g WHERE user_id = ? AND EXISTS (SELECT 1 FROM mcp_tokens t WHERE t.grant_id = g.id AND t.expires_at > ?) ORDER BY created_at DESC').bind(userId, Date.now()).all<Grant>()).results;
}

/** Ends every connection of the user's, and drops the copy of their text that searching keeps (search.ts). */
export async function disconnectAll(env: Env, userId: string): Promise<void> {
  await env.DIRECTORY.batch([
    env.DIRECTORY.prepare('DELETE FROM mcp_codes WHERE user_id = ?').bind(userId),
    env.DIRECTORY.prepare('DELETE FROM mcp_tokens WHERE grant_id IN (SELECT id FROM mcp_grants WHERE user_id = ?)').bind(userId),
    env.DIRECTORY.prepare('DELETE FROM mcp_grants WHERE user_id = ?').bind(userId),
    env.DIRECTORY.prepare('DELETE FROM mcp_reading WHERE user_id = ?').bind(userId),
    env.DIRECTORY.prepare('DELETE FROM mcp_written WHERE user_id = ?').bind(userId),
  ]);
  await env.FILES.delete(mcpSearchKey(userId));
}
