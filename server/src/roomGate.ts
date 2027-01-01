// The only way the rest of the server talks to a document's collaboration room. Routes ask these
// questions and give these orders; none of them builds a room request, knows a room's paths, or
// checks whether rooms are configured (a server without them answers as if nobody were editing).
// The room is the single writer of a document's file while several people edit it: `maySave` is
// the one question every route that writes the file asks first.

import type { Env } from './cf.ts';
import type { Role } from './sharing.ts';

const ROOMS_AT_ONCE = 25;

const roomFor = (env: Env, docId: string) => env.ROOMS.get(env.ROOMS.idFromName(docId));

const order = async (env: Env, docId: string, path: string, user?: string): Promise<void> => {
  await roomFor(env, docId).fetch(new Request(`https://room/${path}${user === undefined ? '' : `?user=${encodeURIComponent(user)}`}`));
};

/**
 * Whether a client may write the document's file now. `shared`: no, the room is saving it for several people editing. `handoff`: not yet,
 * as someone is giving the room the document as they have it, and everyone goes on from that: a save that went in just before or after it
 * would be in the file and on nobody's screen, or in neither. Theirs is the one of their account that says so (`handing`; `handed` when it
 * doesn't say what it goes over, which is then kept), or, from a page of before that (0.71.2), the one with no version it is based on.
 * (A room object from before a deploy doesn't say it is being handed one.) `writing`: it is about to be written, which the room then waits for.
 * `late`: handed to a room that isn't waiting for it, or no longer (the page was away as it was asked): others have typed in another
 * document since, which whoever has it open would take this for a newer version of. Its page comes into the room again, and puts in its own.
 */
export async function roomAllowsSave(env: Env, docId: string, save: { userId: string; based: boolean; handing: boolean; writing?: boolean }): Promise<'yes' | 'handing' | 'handed' | 'handoff' | 'late' | 'shared'> {
  const unknown = save.handing && !save.based ? 'handed' : 'yes';
  if (!env.ROOMS) return unknown;
  const about = save.handing || !save.based ? `?handing=${encodeURIComponent(save.userId)}${save.writing ? '&writing=1' : ''}` : '';
  const { maySave, handingOver } = (await (await roomFor(env, docId).fetch(new Request(`https://room/state${about}`))).json()) as { maySave: boolean; handingOver?: string | null };
  if (!maySave) return 'shared';
  if (handingOver === null && save.handing) return 'late';
  if (!handingOver) return unknown;
  if (save.userId !== handingOver) return 'handoff';
  if (!save.based) return 'handed';
  return save.handing ? 'handing' : 'handoff';
}

/** Tells the document's room a save went in: people watching it (a document one person edits at a time) open it again. */
export async function roomSaved(env: Env, docId: string, updatedAt: number): Promise<void> {
  if (env.ROOMS) await roomFor(env, docId).fetch(new Request(`https://room/saved?at=${updatedAt}`));
}

/** Ends the documents' rooms (they were deleted), a few dozen at a time rather than one after another. */
export async function endRooms(env: Env, docIds: string[]): Promise<void> {
  if (!env.ROOMS) return;
  for (let i = 0; i < docIds.length; i += ROOMS_AT_ONCE) {
    await Promise.all(docIds.slice(i, i + ROOMS_AT_ONCE).map((id) => order(env, id, 'end')));
  }
}

/** Disconnects someone from the room (their access was taken away). */
export async function kickFromRoom(env: Env, docId: string, userId: string): Promise<void> {
  if (env.ROOMS) await order(env, docId, 'kick', userId);
}

/** Makes someone in the room reconnect, so a changed role takes effect now rather than when they next join. */
export async function rejoinRoom(env: Env, docId: string, userId: string): Promise<void> {
  if (env.ROOMS) await order(env, docId, 'rejoin', userId);
}

/** What the room is told about a person joining. Set here and nowhere else: whatever the client sent is replaced. */
export function roomHeaders(headers: Headers, userId: string, role: Role, ownerId: string, docId: string, picture: string | null): Headers {
  const out = new Headers(headers);
  out.set('x-user', userId);
  out.set('x-role', role);
  out.set('x-owner', ownerId);
  out.set('x-doc', docId);
  out.delete('x-picture');
  if (picture) out.set('x-picture', picture);
  return out;
}

/**
 * Hands a view-only page's WebSocket to the document's room as a listener (see room.ts): it hears of each save, and nothing else.
 * `userId` is whose view-only share it came through (null: a public link). Without rooms it is refused (503), and the page keeps
 * checking every so often instead.
 */
export function listenToRoom(env: Env, docId: string, request: Request, userId: string | null, ownerId: string): Promise<Response> | Response {
  if (!env.ROOMS) return new Response('multiplayer is not configured', { status: 503 });
  if (request.headers.get('upgrade') !== 'websocket') return new Response('expected a WebSocket', { status: 426 });
  const headers = new Headers(request.headers);
  for (const name of ['x-user', 'x-role', 'x-picture']) headers.delete(name);
  if (userId !== null) headers.set('x-user', userId);
  headers.set('x-owner', ownerId);
  headers.set('x-doc', docId);
  return roomFor(env, docId).fetch(new Request('https://room/listen', { headers }));
}

/** The document's public link was reset or turned off: the pages listening through it are let go (they find out why when they check). */
export async function dropPublicListeners(env: Env, docId: string): Promise<void> {
  if (env.ROOMS) await order(env, docId, 'unlisten-public');
}

/** Hands a request to the document's room: its WebSocket, or (`document`) the file it is editing. */
export function joinRoom(env: Env, docId: string, headers: Headers, document: boolean): Promise<Response> {
  return roomFor(env, docId).fetch(new Request(`https://room/${document ? 'document' : 'ws'}`, { headers }));
}
