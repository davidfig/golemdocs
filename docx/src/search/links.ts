// SPDX-License-Identifier: MIT
// Links from one document to another stored document, the way a wiki links pages: by title. A link
// is an ordinary hyperlink whose address is `doc:` and the title (`doc:Project Plan`, with `#Section`
// after it when it points into the page). Titles, not ids, so a link means the same in the wiki
// text it was written in, in Markdown (`[plan](doc:Project Plan)`), and after the document is moved
// to another browser or account. The app resolves a title against the documents it has stored.
//
// The search index lists the titles each document links to (see `DocIndex.l`), so that renaming or
// moving a document can find the documents whose links to update without reading them.

import type { Inline, Paragraph } from '../model/types.ts';

export const DOC_SCHEME = 'doc:';

/** What an embedded picture's name (and an embedded note's content control's tag) starts with: `embed:<what was written between the brackets>`. */
export const EMBED_PREFIX = 'embed:';

/**
 * What a live block's content control's tag starts with: `live:<source> stamp=<hash>`, where the source is a document's title
 * and maybe `#` and a part of it (`Budget.xlsx#Expenses`). A live block shows a result computed from that document and kept up
 * to date, so the document counts as linked to (and a rename of it rewrites the tag).
 */
export const LIVE_PREFIX = 'live:';

/** What follows a live tag's source: who made it (`by=`, optional) and its stamp (optional). */
export const TAG_TAIL = /(?: by=[0-9a-z]+)?(?: stamp=[0-9a-z]*)?$/;

/**
 * The title a live block's source names: what comes before its part (`#Expenses`) and its options (`?where=…`). A built-in
 * block (`@list:Characters?columns=role`) names no document, so the whole address stands for it.
 */
export function sourceTitle(source: string): string {
  if (/^\s*@/.test(source)) return source.trim();
  const end = source.search(/[#?]/);
  return (end < 0 ? source : source.slice(0, end)).trim();
}

/** A built-in count's address (`@count:Novel.docx?of=words`): what it counts is a document's title (or a folder's path). */
const COUNT = /^(\s*@count:)([^?]*)/i;

const decodeTarget = (s: string): string => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

/**
 * The title a link (or a live block's source) names, as a rename sees it: the title `sourceTitle` gives, except that a built-in
 * count names the document it counts (`@count:Novel.docx?of=words` → `Novel.docx`), so renaming the document rewrites the block.
 * Other built-in blocks name a folder, not a document, so their whole address stands for them, as in `sourceTitle`.
 */
export function linkTitle(title: string): string {
  const count = COUNT.exec(title);
  return (count && decodeTarget(count[2]).trim()) || title;
}

/** A built-in block's address up to its options (`@list:Characters`): what it reads is a folder's path (a count's may be a document's title). */
const BUILTIN = /^(\s*@(list|count|timeline):)([^?]*)/i;

/**
 * The key under which a rename names a folder's new path, in the same map as documents' new titles: `@folder:<path as written>`.
 * Only a built-in block's address reads it (no title starts with `@folder:`), so a link to a document of the same name is left alone.
 */
export const folderRenameKey = (path: string): string => `@folder:${path}`;

/**
 * A live block's source (`Budget.xlsx#Expenses stamp=…`, stamp optional) or an embed's address before its `|`, with the title it
 * names (as `linkTitle` gives it) renamed by `renames`, the rest kept as it is; null when it names none of them. A built-in
 * block's folder (`@list:Characters?…`) is renamed by its `folderRenameKey`; a count's target by its title first.
 */
export function renamedSource(source: string, renames: ReadonlyMap<string, string>): string | null {
  const stamp = TAG_TAIL.exec(source);
  const body = stamp ? source.slice(0, stamp.index) : source;
  const tail = stamp ? stamp[0] : '';
  const builtin = BUILTIN.exec(body);
  if (builtin) {
    const target = decodeTarget(builtin[3]).trim();
    const next = (builtin[2].toLowerCase() === 'count' ? renames.get(target) : undefined) ?? renames.get(folderRenameKey(target));
    // Written as builtinAddress.ts writes a target: what would end it escaped.
    const escaped = next?.replace(/[%&?=#|\]\[]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`);
    return escaped ? `${builtin[1]}${escaped}${body.slice(builtin[0].length)}${tail}` : null;
  }
  if (/^\s*@/.test(body)) return null;
  const title = sourceTitle(body);
  const next = title && renames.get(title);
  if (!next) return null;
  const at = body.indexOf(title);
  return `${body.slice(0, at)}${next}${body.slice(at + title.length)}${tail}`;
}

/** The title a live block's tag names, or null when the text is no live block's tag. */
export function liveTitle(tag: string | undefined): string | null {
  if (!tag?.startsWith(LIVE_PREFIX)) return null;
  return sourceTitle(tag.slice(LIVE_PREFIX.length).replace(TAG_TAIL, '')) || null;
}

/** The tag of a content control (a Word sdt), or undefined. */
export function sdtTag(shell: { name: string; children: (string | { name: string; attrs: Record<string, string>; children: unknown[] })[] }): string | undefined {
  if (shell.name !== 'w:sdt') return undefined;
  for (const c of shell.children) {
    if (typeof c === 'string' || c.name !== 'w:sdtPr') continue;
    for (const t of c.children as typeof shell.children) if (typeof t !== 'string' && t.name === 'w:tag') return t.attrs['w:val'];
  }
  return undefined;
}

/** The address of a link to the document called `title`. */
export function docAddress(title: string, section?: string): string {
  return `${DOC_SCHEME}${title}${section ? `#${section}` : ''}`;
}

/** The title and section a `doc:` address names, or null when it is any other kind of address. */
export function parseDocAddress(url: string): { title: string; section: string } | null {
  if (!url.toLowerCase().startsWith(DOC_SCHEME)) return null;
  // Other formats may have escaped spaces and the like in the address (Markdown's %20).
  let rest = url.slice(DOC_SCHEME.length);
  try {
    rest = decodeURIComponent(rest);
  } catch {
    // Not escaped: as written.
  }
  const hash = rest.indexOf('#');
  const title = (hash < 0 ? rest : rest.slice(0, hash)).trim();
  return title ? { title, section: hash < 0 ? '' : rest.slice(hash + 1) } : null;
}

/** The title an embed's body (`Note#Heading|300`, as written between the brackets) names. */
export function embedTitle(body: string): string {
  const bar = body.indexOf('|');
  return sourceTitle(bar < 0 ? body : body.slice(0, bar));
}

/** The titles of the documents a paragraph's inline live blocks show, each once, in order. */
export function liveInlineTitles(paragraph: Paragraph): string[] {
  const found = new Set<string>();
  const walk = (inlines: readonly Inline[]) => {
    for (const inline of inlines) {
      if (inline.kind === 'wrapper') {
        const live = liveTitle(sdtTag(inline.shell));
        if (live) found.add(live);
        else walk(inline.children);
      } else if (inline.kind === 'hyperlink') walk(inline.children);
    }
  };
  walk(paragraph.children);
  return [...found];
}

/** The titles of the documents a paragraph links to (hyperlinks to `doc:` addresses and embedded pictures), each once, in order. */
export function docLinkTitles(paragraph: Paragraph): string[] {
  const found = new Set<string>();
  const walk = (inlines: readonly Inline[]) => {
    for (const inline of inlines) {
      if (inline.kind === 'hyperlink') {
        const doc = inline.url ? parseDocAddress(inline.url) : null;
        if (doc) found.add(doc.title);
        walk(inline.children);
      } else if (inline.kind === 'wrapper') {
        const live = liveTitle(sdtTag(inline.shell));
        if (live) found.add(linkTitle(live));
        walk(inline.children);
      }
      else if (inline.kind === 'run') {
        for (const item of inline.content) {
          if (item.kind !== 'drawing' || !item.name?.startsWith(EMBED_PREFIX)) continue;
          const title = embedTitle(item.name.slice(EMBED_PREFIX.length));
          if (title) found.add(linkTitle(title));
        }
      }
    }
  };
  walk(paragraph.children);
  return [...found];
}

/** An embed's address that only a live block can show (kept in step with isLiveSourceName in the client's live/liveMarks.ts). */
const LIVE_ONLY = /\.(xlsx|xlsm|csv|tsv)\s*(?:[#?]|$)|#\s*(?:table|chart|field):|\.pdf\s*#\s*page:|^\s*@(?:list|count|timeline|run):|^\s*\/?Scripts\/[^?#]+\.m?[tj]s\s*(?:\?|$)/i;

/** Where each kind of link in plain text starts; `textLinks` finds where it ends. */
const LINK_START = /(!?\[\[)|(\]\()doc:|(<!-- golem:live )|(data-golem-live=")/gi;

/** Where `text` is next in `line`, asked from places further and further along it: the line is read once for all of them. */
function nextIn(line: string, text: string): (from: number) => number {
  let at = -2;
  return (from) => {
    if (at !== -1 && at < from) at = line.indexOf(text, Math.max(0, from));
    return at;
  };
}

export interface TextLink {
  kind: 'link' | 'embed' | 'doc' | 'marker' | 'attribute';
  /** What it names, as written. */
  body: string;
}

/**
 * The links in a line of plain text: `[[…]]`, `![[…]]`, `](doc:…)`, `<!-- golem:live … -->` and `data-golem-live="…"`. A whole file may be one
 * line, and anyone may have written it, so one left open never has the rest of the line read again (as a regular expression would).
 */
export function* textLinks(line: string): Generator<TextLink> {
  const [bracket, paren, comment, quote, newline] = [']', ')', ' -->', '"', '\n'].map((text) => nextIn(line, text));
  const starts = new RegExp(LINK_START);
  for (let m = starts.exec(line); m; m = starts.exec(line)) {
    const from = m.index + (m[2] ?? m[0]).length;
    // (At least one character, and all but an attribute's on one line.)
    const end = (m[1] ? bracket : m[2] ? paren : m[3] ? comment : quote)(m[2] ? from + 'doc:'.length : m[3] ? from + 1 : from);
    const broken = m[4] ? -1 : newline(from);
    if (end <= from || (broken >= 0 && broken < end) || (m[1] && line[end + 1] !== ']') || (m[2] && end === from + 'doc:'.length)) {
      starts.lastIndex = m.index + 1;
      continue;
    }
    yield { kind: m[1] ? (m[1].startsWith('!') ? 'embed' : 'link') : m[2] ? 'doc' : m[3] ? 'marker' : 'attribute', body: line.slice(from, end) };
    starts.lastIndex = end + (m[1] ? 2 : 1);
  }
}

/**
 * The titles a line of a file kept as plain text links to, as it is written there: `[[Title]]` and `![[Title]]` (wiki links and
 * embeds), Markdown's `[words](doc:Title)`, and live block markers (Markdown's comments, HTML's attribute). A Markdown file not
 * yet saved by the app is kept as the text it was uploaded as, so this is how the index knows what it links to.
 */
export function textLinkTitles(line: string): string[] {
  return textTitles(line, false);
}

/** The titles a line of a file kept as plain text names in live block markers (Markdown's comments, HTML's attribute). */
export function textLiveTitles(line: string): string[] {
  return /golem|!\[\[/.test(line) ? textTitles(line, true) : [];
}

/** A Markdown marker's source as written: `%25` and `%2D` stand for `%` and `-` (client/src/live/markdownMarks.ts). */
export const decodeMarkerSource = (text: string): string => text.replace(/%(25|2D)/gi, (_m, hex: string) => (hex === '25' ? '%' : '-'));

function textTitles(line: string, liveOnly: boolean): string[] {
  if (!line.includes('[[') && !line.includes('doc:') && !line.includes('golem')) return [];
  const found = new Set<string>();
  for (const { kind, body } of textLinks(line)) {
    // A plain embed is a live block's source only when only a live block can show it (Markdown reads it as one).
    if (liveOnly && (kind === 'link' || kind === 'doc' || (kind === 'embed' && !LIVE_ONLY.test(body.split('|')[0])))) continue;
    const title =
      kind === 'doc'
        ? parseDocAddress(body)?.title
        : kind === 'marker' || kind === 'attribute'
          ? liveTitle(LIVE_PREFIX + (kind === 'marker' ? decodeMarkerSource(body) : body.replace(/&amp;/g, '&').replace(/&quot;/g, '"')))
          : embedTitle(body);
    // A live block's source as written (a built-in block's whole address: the graph reads it); a link's, as a rename sees it.
    if (title) found.add(liveOnly ? title : linkTitle(title));
  }
  return [...found];
}
