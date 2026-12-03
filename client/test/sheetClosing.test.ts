import { describe, expect, it, vi } from 'vitest';
import { finishSaves, type ClosingWorker } from '../src/sheet/closing.ts';

function fakeWorker(): ClosingWorker & { terminated: boolean } {
  const w = { onmessage: null, onerror: null, terminated: false, terminate: () => void (w.terminated = true) } as ClosingWorker & { terminated: boolean };
  return w;
}

describe('finishSaves (a workbook closed while it is being saved)', () => {
  it('stops a worker with no saves at once', () => {
    const w = fakeWorker();
    finishSaves(w, new Map());
    expect(w.terminated).toBe(true);
  });

  it('lets a save asked for before closing finish, then stops the worker', () => {
    const w = fakeWorker();
    const got: unknown[] = [];
    finishSaves(w, new Map([[7, (m: unknown) => got.push(m)]]));
    expect(w.terminated).toBe(false);
    w.onmessage!({ data: { t: 'tiles', id: 3 } } as MessageEvent); // not a save: ignored
    expect(got).toEqual([]);
    w.onmessage!({ data: { t: 'saved', id: 7, file: new ArrayBuffer(1) } } as MessageEvent);
    expect(got).toEqual([{ t: 'saved', id: 7, file: new ArrayBuffer(1) }]);
    expect(w.terminated).toBe(true);
  });

  it('gives up on a save that takes too long', () => {
    vi.useFakeTimers();
    const w = fakeWorker();
    const got: { t: string }[] = [];
    finishSaves(w, new Map([[1, (m: { t: string }) => got.push(m)]]), 100);
    vi.advanceTimersByTime(101);
    expect(got[0]?.t).toBe('error');
    expect(w.terminated).toBe(true);
    vi.useRealTimers();
  });
});
