// What a note may show of the documents it embeds (`![[Note]]`), when some are encrypted (docs/encrypted-folders.md, *Embeds*).
//
// A resolved embed is content in the note that has it: in its file and versions, its thumbnail, its room and its exports. So in a note that
// is not encrypted, an encrypted document is only ever its link, unlocked too: shown once, it would stay readable there after a lock. In an
// encrypted note it is shown, as that note is sealed and closed with it. The layout worker asks about what a note shows whenever that, or
// what is encrypted, may have changed (`hideEmbeds`, layoutWorker.ts).
//
// A note someone else shares with the person is given nothing of theirs at all: it would go to its owner. What its file shows is the owner's.

/** What this needs to know of the library. `D`: the note that asks. */
export interface EmbedHost<E, D> {
  /** The document a title means, linked from `asker`, or from the note it embeds as `within`, by the names shown now. */
  find(title: string, asker: D, within?: string): E | undefined;
  /** The ids a document is known by, here and in the account: it keeps at least one as it is saved, uploaded and listed again. */
  ids(entry: E): string[];
  entries(): readonly E[];
  encrypted(entry: E): boolean;
  askerEncrypted(asker: D): boolean;
  /** Whether the asking note is someone else's: what it embeds is of theirs, which isn't known here. */
  askerShared(asker: D): boolean;
  /** The encrypted document this title is known to have meant while names showed (takeOut.ts). */
  known?(title: string, asker: D): E | undefined;
  /** Whether the names of some documents are hidden: one that isn't found may be one of them. */
  namesHidden(): boolean;
}

export class EmbedAccess<E, D extends object> {
  /** Which documents each note's titles were found to mean, by their ids: an encrypted one's name is hidden while locked. */
  private readonly meant = new WeakMap<D, Map<string, string[]>>();
  private readonly host: EmbedHost<E, D>;

  constructor(host: EmbedHost<E, D>) {
    this.host = host;
  }

  /**
   * The document to show for an embed in `asker`, `withheld` when it may not be, or null when there is none. `live`: for a live block, which
   * keeps what it has when there is none, so one not known to be hidden isn't guessed to be.
   */
  ask(title: string, asker: D, within?: string, live = false): E | 'withheld' | null {
    if (this.host.askerShared(asker)) return null;
    const key = JSON.stringify([title, within ?? null]);
    let meant = this.meant.get(asker);
    if (!meant) this.meant.set(asker, (meant = new Map()));
    let entry = this.host.find(title, asker, within);
    if (entry) meant.set(key, this.host.ids(entry));
    else if (this.host.namesHidden()) {
      const ids = meant.get(key);
      entry = ids && this.host.entries().find((e) => this.host.ids(e).some((id) => ids.includes(id)));
      // It may be a hidden one, which an encrypted note may still show from its file.
      if (!entry && !this.host.askerEncrypted(asker)) return !live || this.host.known?.(title, asker) ? 'withheld' : null;
    }
    if (!entry) return null;
    return this.allowed(entry, asker) ? entry : 'withheld';
  }

  allowed(entry: E, asker: D): boolean {
    return !this.host.encrypted(entry) || this.host.askerEncrypted(asker);
  }
}
