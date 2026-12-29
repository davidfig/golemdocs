// The page's side of convertWorker.ts: sends a file's bytes to the worker and gets the converted bytes back.
// The worker starts with the first conversion and ends after a while with nothing to do, so a vault that is only
// being watched holds no converters in memory.

import { t } from '../i18n/index.ts';
import { vaultFormat, vaultKeeps, vaultMaps, vaultMerges } from './vaultFormats.ts';
import { isMediaName } from '../media/mediaFiles.ts';
import type { ConvertReply, ConvertRequest } from './convertWorker.ts';
import type { VaultCodec } from './vaultSync.ts';

/** What the client needs of a worker (a real `Worker`, or a stand-in in tests). */
export interface ConvertWorkerHandle {
  postMessage(message: ConvertRequest, transfer: Transferable[]): void;
  onmessage: ((event: { data: ConvertReply }) => void) | null;
  onerror: ((event: { message?: string }) => void) | null;
  terminate(): void;
}

const IDLE_MS = 30_000;
/** A conversion that takes longer than this is stuck (a worker that never started, a file it can't finish): it fails, so the sync reports it instead of waiting for ever. */
const JOB_MS = 60_000;

export class ConvertWorker implements VaultCodec {
  private worker: ConvertWorkerHandle | null = null;
  private readonly waiting = new Map<number, { resolve(bytes: Uint8Array | null): void; reject(error: Error): void }>();
  private nextId = 1;
  private idle: ReturnType<typeof setTimeout> | undefined;
  /**
   * The site was updated after this page loaded and the worker's script went with the old build (a deploy keeps only the new one, and
   * answers the old file with the page itself): no worker can start until the page is reloaded, so every conversion fails at once.
   */
  private outdated = false;

  constructor(
    private readonly start: () => ConvertWorkerHandle,
    private readonly idleMs = IDLE_MS,
    private readonly jobMs = JOB_MS,
    /** Whether a worker that died with `message` (often none) died because the site has moved on to another build (see `isChunkOfOldBuild`). */
    private readonly oldBuild?: (message: string) => Promise<boolean>,
  ) {}

  kept(name: string): boolean {
    return vaultKeeps(name);
  }

  mapped(name: string, bytes?: Uint8Array): boolean {
    return vaultMaps(name, bytes);
  }

  toFile(stored: Uint8Array, name: string): Promise<Uint8Array | null> {
    // Audio and video are stored as the files themselves: nothing to convert, and too big to copy to the worker for nothing.
    if (isMediaName(name)) return Promise.resolve(stored);
    return this.run('toFile', stored, name);
  }

  keepsLayout(name: string): boolean {
    const format = vaultFormat(name);
    return format === 'csv' || format === 'tsv' || format === 'md';
  }

  async fromFile(file: Uint8Array, name: string, previous?: Uint8Array): Promise<Uint8Array> {
    if (isMediaName(name)) return file;
    const bytes = await this.run('fromFile', file, name, { previous });
    if (!bytes) throw new Error(`not a file the vault keeps: ${name}`);
    return bytes;
  }

  merges(name: string): boolean {
    return vaultMerges(name);
  }

  merge(base: Uint8Array, mine: Uint8Array, theirs: Uint8Array, name: string): Promise<Uint8Array | null> {
    return this.run('merge', mine, name, { base, theirs });
  }

  private run(op: ConvertRequest['op'], input: Uint8Array, name: string, more: { previous?: Uint8Array; base?: Uint8Array; theirs?: Uint8Array } = {}): Promise<Uint8Array | null> {
    if (this.outdated) return Promise.reject(new Error(t('vault.outOfDate')));
    clearTimeout(this.idle);
    const worker = (this.worker ??= this.launch());
    const id = this.nextId++;
    // A copy goes: the caller still holds its bytes (a file that is also hashed and recorded).
    const bytes = input.slice().buffer as ArrayBuffer;
    const others = Object.fromEntries(Object.entries(more).flatMap(([key, value]) => (value ? [[key, value.slice().buffer as ArrayBuffer]] : [])));
    return new Promise<Uint8Array | null>((resolve, reject) => {
      const timer = setTimeout(() => this.stop(new Error(`converting ${name} did not finish in ${Math.round(this.jobMs / 1000)} seconds`)), this.jobMs);
      this.waiting.set(id, { resolve: (value) => (clearTimeout(timer), resolve(value)), reject: (error) => (clearTimeout(timer), reject(error)) });
      try {
        worker.postMessage({ id, op, bytes, name, ...others }, [bytes, ...Object.values(others)]);
      } catch (e) {
        this.waiting.delete(id);
        reject(e instanceof Error ? e : new Error(String(e)));
      }
    });
  }

  private launch(): ConvertWorkerHandle {
    const worker = this.start();
    worker.onmessage = (event) => {
      const reply = event.data;
      const job = this.waiting.get(reply.id);
      if (!job) return;
      this.waiting.delete(reply.id);
      if ('error' in reply) job.reject(new Error(reply.error));
      else job.resolve(reply.bytes ? new Uint8Array(reply.bytes) : null);
      if (!this.waiting.size) this.idle = setTimeout(() => this.stop(), this.idleMs);
    };
    // A worker that dies (out of memory, a script error, a script the site no longer has) takes what it was doing with it: those documents are
    // tried again by the next sync. Its jobs wait for the check of the site, so they fail saying why.
    worker.onerror = (event) => {
      if (this.worker !== worker) return;
      const message = event.message ?? '';
      const jobs = this.detach();
      void this.reason(message).then((reason) => {
        for (const job of jobs) job.reject(reason);
      });
    };
    return worker;
  }

  /** Why a worker died with `message`: the app being out of date (from now on, every conversion fails so), or what it said. */
  private async reason(message: string): Promise<Error> {
    if (this.oldBuild && (await this.oldBuild(message).catch(() => false))) {
      this.outdated = true;
      return new Error(t('vault.outOfDate'));
    }
    return new Error(message || 'the convert worker failed');
  }

  /** Ends the worker and hands back what it was working on. */
  private detach(): { resolve(bytes: Uint8Array | null): void; reject(error: Error): void }[] {
    clearTimeout(this.idle);
    this.worker?.terminate();
    this.worker = null;
    const jobs = [...this.waiting.values()];
    this.waiting.clear();
    return jobs;
  }

  /** Ends the worker; whatever it was working on fails with `reason`. */
  stop(reason = new Error('the convert worker was stopped')): void {
    for (const job of this.detach()) job.reject(reason);
  }
}

/** The worker for the page. */
export const startConvertWorker = (): ConvertWorkerHandle =>
  new Worker(new URL('./convertWorkerEntry.ts', import.meta.url), { type: 'module', name: 'vault-convert' }) as unknown as ConvertWorkerHandle;
