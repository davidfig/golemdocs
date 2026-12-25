// Moves of the same document go to the account one after another. Two sent together can arrive in either order, and the account would
// then keep the folder of the first while this browser shows the second's.

/** The last move asked for of each document (by its id here, its id in the account, or both), while it is on its way. */
const last = new Map<string, Promise<unknown>>();

/** Runs `move` once every earlier move of any of these documents has ended, whether or not it worked. Moves of others don't wait. */
export function inTurn<T>(ids: readonly string[], move: () => Promise<T>): Promise<T> {
  const turn = Promise.all(ids.map((id) => last.get(id))).then(move);
  const ended = turn.catch(() => {});
  for (const id of ids) last.set(id, ended);
  void ended.then(() => {
    for (const id of ids) if (last.get(id) === ended) last.delete(id);
  });
  return turn;
}
