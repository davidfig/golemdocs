// Bytes the account itself said are only the person's own, as they were sent to it or came from it (docs/html-pages.md §1). Kept with the very
// buffer, so the copy of it stored in this browser says so too, or that it isn't known (`SavedInfo.unsure`).

const own = new WeakSet<ArrayBufferLike>();

const bufferOf = (bytes: ArrayBuffer | Uint8Array): ArrayBufferLike => (bytes instanceof Uint8Array ? bytes.buffer : bytes);

export const noteOwn = (bytes: ArrayBuffer | Uint8Array): void => void own.add(bufferOf(bytes));

export const notedOwn = (bytes: ArrayBuffer | Uint8Array): boolean => own.has(bufferOf(bytes));

/** A copy of `bytes` that is as much the person's own as they are. */
export function copyBytes<T extends ArrayBuffer | Uint8Array>(bytes: T): T {
  const copy = bytes.slice(0) as T;
  if (notedOwn(bytes)) noteOwn(copy);
  return copy;
}
