// Folders whose names differ only in case between the account and a disk that ignores case ("notes" renamed to "Notes" in the app). There the
// two are one folder, and it keeps the spelling it has on disk: written over itself under the other one and then removed, every file in it
// would be gone. So the sync sees the account with the disk's spelling throughout (documents, folders, everything planned from them), and only
// what is sent to the account is put back in the account's own (`toAccount`). A folder renamed so on disk is renamed in the account as any other.

import type { VaultCloud } from './vaultSync.ts';
import { pathKey, safeName, type CloudFolder } from './vaultPlan.ts';

type Listing = Awaited<ReturnType<VaultCloud['list']>>;

export interface FolderSpelling {
  /** The folders the vault had at the last sync. */
  had: Iterable<string>;
  /** The folders on disk now. */
  here: Iterable<string>;
  /** Whether the disk takes two names that differ only in case for one; asked only when there is such a folder. */
  ignoresCase(): Promise<boolean>;
}

/** The account as the disk spells its folders. The first `list` says which are spelled otherwise; the answers after it go by the same names. */
export function asOnDisk(cloud: VaultCloud, spelling: () => Promise<FolderSpelling>): VaultCloud {
  /** Folders spelled otherwise on disk, by id: the name there. */
  let names: Map<string, string> | null = null;
  let folders: CloudFolder[] = [];

  async function respell(listing: Listing): Promise<Listing> {
    folders = listing.folders;
    names ??= await spelledOtherwise(folders, await spelling());
    if (!names.size) return listing;
    const other = names;
    const shown = folders.map((f) => (other.has(f.id) ? { ...f, name: other.get(f.id)! } : f));
    // The paths of folders that are not listed (encrypted ones) are inside ones that may be.
    const moved = [...other.keys()].map((id) => [pathOf(folders, id), pathOf(shown, id)] as const).sort((a, b) => b[0].length - a[0].length);
    const follow = (path: string): string => {
      const by = moved.find(([from]) => path === from || path.startsWith(`${from}/`));
      return by ? by[1] + path.slice(by[0].length) : path;
    };
    return {
      ...listing,
      folders: shown,
      ...(listing.notes && { notes: listing.notes.map((n) => ({ ...n, path: follow(n.path) })) }),
      ...(listing.encryptedPaths && { encryptedPaths: listing.encryptedPaths.map(follow) }),
      ...(listing.decryptedPaths && { decryptedPaths: listing.decryptedPaths.map(follow) }),
      ...(listing.tops && { tops: listing.tops.map((top) => ({ ...top, path: follow(top.path) })) }),
    };
  }

  /** A directory of the vault as the account spells it. */
  function toAccount(directory: string[]): string[] {
    if (!names?.size) return directory;
    let parent: string | null = null;
    let known = true;
    return directory.map((part) => {
      const inside = known ? folders.filter((f) => (f.parentId ?? null) === parent) : [];
      const found = inside.find((f) => (names!.get(f.id) ?? safeName(f.name)) === part);
      known = !!found;
      parent = found?.id ?? null;
      return found ? safeName(found.name) : part;
    });
  }

  return {
    ...cloud,
    list: async () => respell(await cloud.list()),
    create: (directory, name, bytes, of, outside) => cloud.create(toAccount(directory), name, bytes, of, outside),
    place: (id, directory, name) => cloud.place(id, toAccount(directory), name),
    makeFolder: (directory) => cloud.makeFolder(toAccount(directory)),
    ...(cloud.moveFolder && {
      async moveFolder(from: string[], to: string[]) {
        const moved = await cloud.moveFolder!(toAccount(from), [...toAccount(to.slice(0, -1)), to.at(-1)!]);
        if (moved && names?.size) {
          // It has the name it has on disk now, and what is in it is found from there.
          const id = folders.find((f) => pathOf(folders.map((x) => (names!.has(x.id) ? { ...x, name: names!.get(x.id)! } : x)), f.id) === from.join('/'))?.id;
          if (id) names.delete(id);
          folders = (await cloud.list()).folders;
        }
        return moved;
      },
    }),
  };
}

function pathOf(folders: readonly CloudFolder[], id: string): string {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const parts: string[] = [];
  const seen = new Set<string>();
  for (let at = byId.get(id); at && !seen.has(at.id); at = at.parentId ? byId.get(at.parentId) : undefined) {
    seen.add(at.id);
    parts.unshift(safeName(at.name));
  }
  return parts.join('/');
}

async function spelledOtherwise(folders: readonly CloudFolder[], { had, here, ignoresCase }: FolderSpelling): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const exact = new Set([...had, ...here]);
  if (!exact.size) return out;
  // As the vault had it, so one renamed on disk since is found to be renamed; else (new to this computer) as it is there.
  const alike = new Map([...[...here].map((p) => [pathKey(p), p] as const), ...[...had].map((p) => [pathKey(p), p] as const)]);
  const children = new Map<string | null, CloudFolder[]>();
  for (const f of folders) children.set(f.parentId ?? null, [...(children.get(f.parentId ?? null) ?? []), f]);
  let ignores: boolean | null = null;
  const visit = async (parent: string | null, at: string): Promise<void> => {
    for (const folder of children.get(parent) ?? []) {
      const own = at + safeName(folder.name);
      let path = own;
      const other = exact.has(own) ? undefined : alike.get(pathKey(own));
      if (other !== undefined && other.startsWith(at) && (ignores ??= await ignoresCase())) {
        path = other;
        out.set(folder.id, other.slice(at.length));
      }
      await visit(folder.id, `${path}/`);
    }
  };
  await visit(null, '');
  return out;
}

/** Whether a disk ignores case, by reading a file it has (the smallest) under its name in the other case. */
export async function diskIgnoresCase(read: (path: string) => Promise<unknown>, files: readonly { path: string; size: number }[], also: string): Promise<boolean> {
  const listed = new Set(files.map((f) => f.path));
  const flip = (path: string) => (/[a-z]/.test(path) ? path.replace(/[a-z]/g, (c) => c.toUpperCase()) : path.replace(/[A-Z]/g, (c) => c.toLowerCase()));
  const probe = [...files].sort((a, b) => a.size - b.size).find((f) => flip(f.path) !== f.path && !listed.has(flip(f.path)));
  return read(flip(probe?.path ?? also)).then(
    () => true,
    () => false,
  );
}

