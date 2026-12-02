// What a page or file the chat's `web_fetch` brought back is to the model (docs/ai-chat.md, Tools): a web page as its reading matter
// in Markdown (formats/html.ts' `readablePage`, without the site's menus and the like), any other text as it is, and nothing for a
// file that isn't text (a PDF, a picture), which can only be saved. Part of the chat's chunk; the HTML reader is loaded when a page
// is read.

/** A page as the shell fetched it (desktop/bridge.ts' `WebPage`). */
export interface FetchedPage {
  status: number;
  url: string;
  contentType: string;
  bytes: Uint8Array;
  truncated: boolean;
}

/** A fetched page as the model reads it. `html`: it was a web page, so `text` is its reading matter as Markdown. */
export interface PageText {
  title: string;
  text: string;
  html: boolean;
}

/** A content type without its parameters, in lower case. */
export const mediaType = (contentType: string): string => contentType.split(';')[0]!.trim().toLowerCase();

const charsetOf = (contentType: string): string | null => /;\s*charset\s*=\s*"?([\w.:-]+)/i.exec(contentType)?.[1] ?? null;

/** The charset a page names in a `<meta>` near its start. */
function metaCharset(bytes: Uint8Array): string | null {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 4096));
  return /<meta[^>]+charset\s*=\s*["']?\s*([\w.:-]+)/i.exec(head)?.[1] ?? null;
}

function decode(bytes: Uint8Array, charset: string | null): string {
  try {
    return new TextDecoder(charset ?? 'utf-8').decode(bytes);
  } catch {
    return new TextDecoder('utf-8').decode(bytes);
  }
}

const looksLikeHtml = (bytes: Uint8Array): boolean => /^\s*(<!doctype html|<html|<head|<body)/i.test(new TextDecoder('latin1').decode(bytes.subarray(0, 512)));

/** Whether a fetched file is text the model can read (a page, plain text, JSON...), rather than a file to save (a PDF, a picture). */
export function isText(page: Pick<FetchedPage, 'contentType' | 'bytes'>): boolean {
  const type = mediaType(page.contentType);
  if (!type) return looksLikeHtml(page.bytes);
  return type.startsWith('text/') || /[+/](json|xml|xhtml\+xml|javascript|yaml|x-yaml|csv|markdown)$/.test(type) || type === 'application/json';
}

/** A fetched page or file as the model reads it; null when it isn't text. */
export async function pageText(page: Pick<FetchedPage, 'contentType' | 'bytes' | 'url'>): Promise<PageText | null> {
  if (!isText(page)) return null;
  const type = mediaType(page.contentType);
  const html = type === 'text/html' || type === 'application/xhtml+xml' || (!type && looksLikeHtml(page.bytes));
  const text = decode(page.bytes, charsetOf(page.contentType) ?? (html ? metaCharset(page.bytes) : null));
  if (!html) return { title: '', text, html: false };
  const [{ readablePage }, { documentToMarkdown }] = await Promise.all([import('../formats/html.ts'), import('../formats/markdown.ts')]);
  const { title, document } = await readablePage(text, page.url);
  return { title, text: documentToMarkdown(document).trim(), html: true };
}
