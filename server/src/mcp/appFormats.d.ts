// What the connector uses of the app's code (appFormats.js).
import type { WordDocument } from '@golemdocs/docx';

export interface PassageEdit {
  find: string;
  replace: string;
}
export function editText(text: string, edits: readonly PassageEdit[]): { text: string } | { fail: 'notFound' | 'many' | 'overlap' | 'repeats'; at: number };

export interface PlacedFolder {
  id: string;
  name: string;
  parentId?: string | null;
}
export function makeWebLink(origin: string, link: { vault?: string; file: string; heading?: string; line?: number }): string;
export function folderPaths(folders: readonly PlacedFolder[]): Map<string, string>;
export function pathKey(path: string): string;
export function safeName(name: string): string;
export function sourceFromFile(name: string, bytes: ArrayBuffer): { kind: string } | null;

export function isConversation(markdown: string): boolean;
export function isConversationFile(name: string, bytes: Uint8Array): boolean;

export function splitFrontMatter(source: string): { frontMatter: string | null; body: string };
export function markdownFile(document: WordDocument, extensions: Wdoc['extensions']): Promise<string>;
export function markdownHeadings(source: string): Promise<{ level: number; text: string; line: number; next: number }[]>;
export function markdownToDocument(source: string): Promise<WordDocument>;
export function mergeMarkdownWdoc(previous: Uint8Array, file: Uint8Array | string): Promise<Uint8Array | null>;

export function isLiveSourceName(name: string): boolean;

export interface Wdoc {
  manifest: { version: number; lens: string; origin: string; pagesCurrent: boolean };
  document: Uint8Array | null;
  original: Uint8Array | null;
  delimited?: Uint8Array | null;
  extensions: { md?: { frontMatter?: string }; mdSource?: { text: string } };
}
export const WDOC_VERSION: number;
export function isWdoc(input: Uint8Array): boolean;
export function readWdoc(bytes: Uint8Array): Promise<Wdoc>;
export function writeWdoc(wdoc: Wdoc): Promise<Uint8Array>;

export interface PlacedDoc {
  key: string;
  name: string;
  folders: string[];
}
export interface LibrarySnapshot {
  docs: { key: string; name: string; folderId: string | null }[];
  folders: { id: string; name: string; parentId: string | null }[];
}
export type LibraryChange =
  | { kind: 'folders'; changes: { id: string; name?: string; parentId?: string | null }[] }
  | { kind: 'move'; keys: string[]; to: string | null }
  | { kind: 'rename'; key: string; name: string };
export interface TitleLookup<T> {
  byTitle: Map<string, T[]>;
  byName: Map<string, T[]>;
}
export function titleLookup<T extends { name: string }>(documents: readonly T[]): TitleLookup<T>;
export function findByTitle<T extends { name: string }>(title: string, documents: readonly T[] | TitleLookup<T>, places?: { folderNames: (d: T) => readonly string[]; from?: readonly string[] }): T | undefined;
type Renames = Map<string, Map<string, string>>;
export function afterChange(before: LibrarySnapshot, change: LibraryChange): LibrarySnapshot;
export function placedDocs(snapshot: LibrarySnapshot): PlacedDoc[];
export function retargets(before: readonly PlacedDoc[], after: readonly PlacedDoc[], links: ReadonlyMap<string, readonly string[]>): Renames;
export function folderRetargets(before: LibrarySnapshot, after: LibrarySnapshot, links: ReadonlyMap<string, readonly string[]>): Renames;
export function mergeRetargets(...plans: ReadonlyMap<string, ReadonlyMap<string, string>>[]): Renames;
