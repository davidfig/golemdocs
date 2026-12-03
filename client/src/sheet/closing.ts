// What happens to a workbook's worker when the workbook closes (see `SheetEditorView.close`).

/** The part of a worker this needs (a real `Worker`, or a stand-in in a test). */
export interface ClosingWorker {
  onmessage: ((e: MessageEvent) => void) | null;
  onerror: ((e: ErrorEvent) => void) | null;
  terminate(): void;
}

/** How long a closed workbook's worker is given to finish its saves (a large workbook takes a few seconds to write). */
export const FINISH_SAVES_MS = 60_000;

/**
 * Lets a closed workbook's worker answer the saves still asked of it (`saves`, by id) and then stops it; with none, it is
 * stopped at once. A save cut short by an error, or one that takes past `wait`, is answered with an error, as closing did before.
 */
export function finishSaves<M>(worker: ClosingWorker, saves: Map<number, (m: M) => void>, wait = FINISH_SAVES_MS): void {
  if (!saves.size) return worker.terminate();
  const fail = (message: string): void => {
    clearTimeout(timer);
    worker.terminate();
    for (const reply of saves.values()) reply({ t: 'error', id: 0, message } as M);
    saves.clear();
  };
  const timer = setTimeout(() => fail('closed'), wait);
  worker.onerror = (e) => fail(e.message ?? 'closed');
  worker.onmessage = (e) => {
    const m = e.data as { t: string; id?: number };
    const reply = typeof m?.id === 'number' ? saves.get(m.id) : undefined;
    if (!reply) return;
    saves.delete(m.id!);
    reply(e.data as M);
    if (saves.size) return;
    clearTimeout(timer);
    worker.terminate();
  };
}
