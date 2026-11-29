// A stored document's contents as the chat's model reads them (docs/ai-chat.md, Tools): a text file as it is, a word-processing
// document as Markdown, anything else with words (a workbook, a deck, a PDF's text) as its lines. Part of the chat's chunk.

import { isPlainText } from '@golemdocs/docx';
import { segmentsFromBytes, wordDocumentFromBytes } from '../formats/docBytes.ts';

export async function storedText(bytes: ArrayBuffer): Promise<string | null> {
  if (isPlainText(new Uint8Array(bytes))) return new TextDecoder().decode(bytes);
  const doc = await wordDocumentFromBytes(bytes).catch(() => null);
  if (doc) return (await import('../formats/markdown.ts')).documentToMarkdown(doc);
  const segments = await segmentsFromBytes(bytes).catch(() => null);
  return segments?.length ? segments.map((s) => s.text).join('\n') : null;
}
