// The links in a comment's text: [[wikilinks]] to other documents (`[[Title]]`, `[[Title#Heading]]`, `[[Title|shown text]]`) and web
// addresses, so a comment's text can be followed as a document's links are (an agent's reply links to the note it wrote). Free of the DOM.

import { docAddress } from '@golemdocs/docx';

/** A piece of a comment's text: plain, or a link to `href` (a `doc:` address or a web address). */
export type CommentRun = { text: string; href?: string };

/** `[[Title#Section|Shown]]`: no brackets or line breaks inside. */
const WIKI = /\[\[([^[\]\n|#]+)(?:#([^[\]\n|]*))?(?:\|([^[\]\n]+))?\]\]/g;
/** A web address: http(s), up to a space or a bracket that can't be in one. */
const URL_RE = /\bhttps?:\/\/[^\s<>"'[\]]+/g;
/** Punctuation that ends a sentence rather than the address it follows. */
const TRAILING = /[.,;:!?)]+$/;

export function commentRuns(text: string): CommentRun[] {
  const found: { start: number; end: number; run: CommentRun }[] = [];
  for (const m of text.matchAll(WIKI)) {
    const title = m[1].trim();
    if (!title) continue;
    const section = m[2]?.trim();
    const shown = m[3]?.trim() || (section ? `${title} › ${section}` : title);
    found.push({ start: m.index!, end: m.index! + m[0].length, run: { text: shown, href: docAddress(title, section || undefined) } });
  }
  for (const m of text.matchAll(URL_RE)) {
    let url = m[0];
    // A ")" closes the address only when it opened a "(" inside it (a Wikipedia address keeps its own).
    const trail = TRAILING.exec(url)?.[0] ?? '';
    let cut = trail.length;
    while (cut > 0 && trail[trail.length - cut] === ')' && (url.slice(0, url.length - cut).match(/\(/g)?.length ?? 0) > (url.slice(0, url.length - cut).match(/\)/g)?.length ?? 0)) cut--;
    url = url.slice(0, url.length - cut);
    const start = m.index!;
    // Inside a [[wikilink]]: that link wins.
    if (found.some((f) => start < f.end && start + url.length > f.start)) continue;
    found.push({ start, end: start + url.length, run: { text: url, href: url } });
  }
  found.sort((a, b) => a.start - b.start);
  const runs: CommentRun[] = [];
  let at = 0;
  for (const f of found) {
    if (f.start > at) runs.push({ text: text.slice(at, f.start) });
    runs.push(f.run);
    at = f.end;
  }
  if (at < text.length || !runs.length) runs.push({ text: text.slice(at) });
  return runs;
}
