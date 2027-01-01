// The order links are written again in, after documents and folders were renamed or moved (main.ts `keepLinks`, linkRename.ts): the order
// the changes were asked for, whichever the account answers first. Two moves of documents of one name would else leave a link on the wrong one.

/** What `promise` comes to, or null once `ms` have passed. */
function within<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), ms)));
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

export class LinkUpdates {
  private last: Promise<unknown> = Promise.resolve();

  /**
   * `failed` is told why an update didn't go through. The rest wait no longer than `answerMs` for a change to be made, and `updateMs` for its
   * links to be written: one that hangs holds up nothing for good, and is done whenever it can be.
   */
  constructor(
    private readonly failed: (error: Error) => void,
    private readonly answerMs = 20_000,
    private readonly updateMs = 60_000,
  ) {}

  /** Keeps a place for the `update` of a change just asked for. Call what it returns once the change was made, or with false when it wasn't. */
  ask(update: () => Promise<void>): (made?: boolean) => void {
    let made: boolean | null = null;
    let answer!: (made: boolean) => void;
    const answered = new Promise<boolean>((resolve) => (answer = resolve));
    const soon = within(answered, this.answerMs);
    this.last = this.last.then(async () => {
      await soon;
      if (made) await this.run(update);
      else if (made === null) void answered.then((yes) => yes && (this.last = this.last.then(() => this.run(update))));
    });
    return (yes = true) => {
      made ??= yes;
      answer(made);
    };
  }

  private run(update: () => Promise<void>): Promise<unknown> {
    return within(update().catch(this.failed), this.updateMs);
  }

  /** Once the links to what has been moved or renamed so far are written, or `ms` have passed. */
  async settled(ms: number): Promise<void> {
    await within(this.last, ms);
  }
}
