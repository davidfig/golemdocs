import assert from 'node:assert/strict';

// --- A just-enough IndexedDB: stores are maps; requests answer on the next tick. -----------------

/**
 * `full` makes a write fail as a full disk does: the transaction is aborted with a QuotaExceededError and none of its writes
 * are kept. `serial`: transactions that write run one after another, as in a browser (each has to end: `finished` in local.ts), for a
 * test of two things done at once.
 */
export function fakeIndexedDB(options: { full?: (store: string, value: unknown) => boolean; serial?: boolean } = {}): unknown {
  /** The last transaction that writes: the next one starts once it has ended. */
  let last: Promise<void> = Promise.resolve();
  const databases = new Map<string, Map<string, { keyPath?: string; rows: Map<unknown, unknown> }>>();
  const request = (produce: () => unknown) => {
    const req: { result?: unknown; error: null; onsuccess?: () => void; onerror?: () => void } = { error: null };
    setTimeout(() => {
      req.result = produce();
      req.onsuccess?.();
    }, 0);
    return req;
  };
  return {
    open(name: string) {
      const first = !databases.has(name);
      if (first) databases.set(name, new Map());
      const stores = databases.get(name)!;
      const db = {
        createObjectStore(store: string, options?: { keyPath?: string }) {
          stores.set(store, { keyPath: options?.keyPath, rows: new Map() });
        },
        transaction(names: string | string[], mode?: string) {
          const allowed = new Set([names].flat());
          // What it was asked to do before its turn, in order (null once it is its turn).
          let waiting: (() => void)[] | null = null;
          let ended = () => {};
          if (options.serial && mode === 'readwrite') {
            waiting = [];
            const turn = last;
            last = new Promise((resolve) => (ended = resolve));
            void turn.then(() => {
              const work = waiting!;
              waiting = null;
              before = rowsNow();
              for (const step of work) step();
            });
          }
          const inTurn = (step: () => void) => (waiting ? void waiting.push(step) : step());
          const inTurnRequest = (produce: () => unknown) => {
            const req: { result?: unknown; error: null; onsuccess?: () => void } = { error: null };
            inTurn(() => {
              const done = request(produce);
              done.onsuccess = () => {
                req.result = done.result;
                req.onsuccess?.();
              };
            });
            return req;
          };
          const rowsNow = () => new Map([...allowed].filter((n) => stores.has(n)).map((n) => [n, new Map(stores.get(n)!.rows)]));
          let before = rowsNow();
          let error: DOMException | null = null;
          let aborted: ((e: unknown) => void) | undefined;
          const tx = {
            get error() {
              return error;
            },
            objectStore(store: string) {
              assert.ok(allowed.has(store), `store ${store} not in transaction`);
              const s = stores.get(store)!;
              return {
                get: (key: unknown) => inTurnRequest(() => structuredClone(s.rows.get(key))),
                getAll: () => inTurnRequest(() => [...s.rows.values()].map((v) => structuredClone(v))),
                getAllKeys: () => inTurnRequest(() => [...s.rows.keys()]),
                put(given: unknown, key?: unknown) {
                  const value = structuredClone(given);
                  if (options.full?.(store, value)) error ??= new DOMException('The quota has been exceeded.', 'QuotaExceededError');
                  inTurn(() => void s.rows.set(s.keyPath ? (value as Record<string, unknown>)[s.keyPath] : key, value));
                  return inTurnRequest(() => undefined);
                },
                delete(key: unknown) {
                  inTurn(() => void s.rows.delete(key));
                  return inTurnRequest(() => undefined);
                },
              };
            },
            set oncomplete(fn: () => void) {
              inTurn(() =>
                setTimeout(() => {
                  if (!error) fn();
                  else {
                    for (const [n, rows] of before) stores.get(n)!.rows = rows;
                    aborted?.(error);
                  }
                  ended();
                }, 0),
              );
            },
            set onerror(_fn: unknown) {},
            set onabort(fn: (e: unknown) => void) {
              aborted = fn;
            },
          };
          return tx;
        },
      };
      const req: { result?: unknown; error: null; onupgradeneeded?: () => void; onsuccess?: () => void } = { error: null, result: db };
      setTimeout(() => {
        if (first) (req.onupgradeneeded as ((e: unknown) => void) | undefined)?.({ oldVersion: 0 });
        req.onsuccess?.();
      }, 0);
      return req;
    },
  };
}
