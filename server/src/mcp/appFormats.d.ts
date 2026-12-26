// What the connector uses of the app's code (appFormats.js).
import type { WordDocument } from '@golemdocs/docx';

export interface PassageEdit {
  find: string;
  replace: string;
}
export function editText(text: string, edits: readonly PassageEdit[]): { text: string } | { fail: 'notFound' | 'many' | 'overlap' | 'repeats'; at: number };

export function splitFrontMatter(source: string): { frontMatter: string | null; body: string };
export function documentToMarkdown(doc: WordDocument): string;
export function markdownToDocument(source: string): Promise<WordDocument>;
export function mergeMarkdownWdoc(previous: Uint8Array, file: Uint8Array | string): Promise<Uint8Array | null>;

export function isLiveSourceName(name: string): boolean;

export interface Wdoc {
  manifest: { version: number; lens: string; origin: string; pagesCurrent: boolean };
  document: Uint8Array | null;
  original: Uint8Array | null;
  delimited?: Uint8Array | null;
  extensions: { md?: { frontMatter?: string } };
}
export const WDOC_VERSION: number;
export function isWdoc(input: Uint8Array): boolean;
export function readWdoc(bytes: Uint8Array): Promise<Wdoc>;
export function writeWdoc(wdoc: Wdoc): Promise<Uint8Array>;
