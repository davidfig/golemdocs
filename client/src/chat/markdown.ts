// A model's reply, from Markdown to the page (docs/ai-chat.md). Small on purpose: paragraphs, headings, lists, quotes, code blocks,
// tables, rules, and inline emphasis, code, strike-through and links. Everything is text in DOM nodes: nothing is ever parsed as
// HTML, and links go only to http, https and mailto addresses. `parseMarkdown` is pure (tested); `renderMarkdown` builds the DOM.

export type Inline =
  | { t: 'text'; text: string }
  | { t: 'code'; text: string }
  | { t: 'strong' | 'em' | 'del'; children: Inline[] }
  | { t: 'link'; href: string; children: Inline[] }
  | { t: 'br' };

export type Block =
  | { t: 'p'; inline: Inline[] }
  | { t: 'h'; level: number; inline: Inline[] }
  | { t: 'code'; lang: string; text: string }
  | { t: 'list'; ordered: boolean; start: number; items: Block[][] }
  | { t: 'quote'; blocks: Block[] }
  | { t: 'table'; head: Inline[][]; rows: Inline[][][]; align: ('left' | 'center' | 'right' | null)[] }
  | { t: 'hr' };

const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([^`\s]*)/;
const HEADING = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const HR = /^ {0,3}([-*_])(\s*\1){2,}\s*$/;
const BULLET = /^( {0,3})([-*+])\s+(.*)$/;
const ORDERED = /^( {0,3})(\d{1,9})[.)]\s+(.*)$/;
const QUOTE = /^ {0,3}>\s?(.*)$/;
const TABLE_RULE = /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/;

export function parseMarkdown(source: string): Block[] {
  return blocks(source.replace(/\r\n?/g, '\n').split('\n'));
}

function blocks(lines: string[]): Block[] {
  const out: Block[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) out.push({ t: 'p', inline: inline(para.join('\n')) });
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) {
      flush();
      continue;
    }
    const fence = FENCE.exec(line);
    if (fence) {
      flush();
      const mark = fence[1];
      const body: string[] = [];
      i++;
      while (i < lines.length && !new RegExp(`^ {0,3}${mark[0]}{${mark.length},}\\s*$`).test(lines[i])) body.push(lines[i++]);
      out.push({ t: 'code', lang: fence[2] ?? '', text: body.join('\n') });
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      flush();
      out.push({ t: 'h', level: heading[1].length, inline: inline(heading[2]) });
      continue;
    }
    if (HR.test(line)) {
      flush();
      out.push({ t: 'hr' });
      continue;
    }
    if (QUOTE.test(line)) {
      flush();
      const body: string[] = [];
      while (i < lines.length && lines[i].trim() && QUOTE.test(lines[i])) body.push(QUOTE.exec(lines[i++])![1]);
      i--;
      out.push({ t: 'quote', blocks: blocks(body) });
      continue;
    }
    const item = BULLET.exec(line) ?? ORDERED.exec(line);
    if (item && (para.length === 0 || item[2] === '1' || !/\d/.test(item[2]))) {
      flush();
      const ordered = /\d/.test(item[2]);
      const start = ordered ? Number(item[2]) : 1;
      const items: string[][] = [];
      const indent = item[1].length;
      while (i < lines.length) {
        const l = lines[i];
        const m = (ordered ? ORDERED : BULLET).exec(l);
        if (m && m[1].length <= indent + 1) {
          items.push([m[3]]);
          i++;
          continue;
        }
        if (!l.trim()) {
          // A blank line ends the list unless the next line carries on an item (indented) or starts another.
          const next = lines[i + 1] ?? '';
          if (/^\s{2,}\S/.test(next) || (ordered ? ORDERED : BULLET).test(next)) {
            items[items.length - 1].push('');
            i++;
            continue;
          }
          break;
        }
        if (/^\s{2,}/.test(l) || (!FENCE.test(l) && !HEADING.test(l) && !BULLET.test(l) && !ORDERED.test(l) && !QUOTE.test(l))) {
          items[items.length - 1].push(l.replace(/^ {1,4}/, ''));
          i++;
          continue;
        }
        break;
      }
      i--;
      out.push({ t: 'list', ordered, start, items: items.map((it) => blocks(it)) });
      continue;
    }
    if (line.includes('|') && TABLE_RULE.test(lines[i + 1] ?? '') && !para.length) {
      const head = cells(line);
      const align = cells(lines[i + 1]).map((c) => (c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : c.startsWith(':') ? 'left' : null));
      const rows: Inline[][][] = [];
      i += 2;
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) rows.push(cells(lines[i++]).map(inline));
      i--;
      out.push({ t: 'table', head: head.map(inline), rows, align });
      continue;
    }
    para.push(line);
  }
  flush();
  return out;
}

function cells(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  const out: string[] = [];
  let cell = '';
  for (let i = 0; i < trimmed.length; i++) {
    if (trimmed[i] === '\\' && trimmed[i + 1] === '|') {
      cell += '|';
      i++;
    } else if (trimmed[i] === '|') {
      out.push(cell.trim());
      cell = '';
    } else cell += trimmed[i];
  }
  out.push(cell.trim());
  return out;
}

/**
 * How much of a reply still being written is settled: the text up to the start of the last whole line that follows a blank line,
 * where nothing still to come can change how what is before it reads (not inside a code block, not between two items of one list,
 * not before an indented line). A reply being written draws that part once and redraws only what follows (`ChatController`).
 */
export function settledLength(source: string): number {
  const lines = source.split('\n');
  const listy = (line: string) => BULLET.test(line) || ORDERED.test(line) || /^\s/.test(line);
  let fence: string | null = null;
  let last = '';
  let cut = 0;
  for (let i = 0, at = 0; i < lines.length - 1; at += lines[i].length + 1, i++) {
    const line = lines[i];
    if (fence) {
      if (new RegExp(`^ {0,3}${fence[0]}{${fence.length},}\\s*$`).test(line)) fence = null;
      continue;
    }
    if (!line.trim()) continue;
    const blankBefore = i > 0 && !lines[i - 1].trim();
    if (blankBefore && !/^\s/.test(line) && !((BULLET.test(line) || ORDERED.test(line)) && listy(last))) cut = at;
    const open = FENCE.exec(line);
    if (open) fence = open[1];
    last = line;
  }
  return cut;
}

const SAFE_LINK = /^(https?:|mailto:)/i;

export function inline(text: string): Inline[] {
  const out: Inline[] = [];
  let plain = '';
  const push = (node: Inline) => {
    if (plain) out.push({ t: 'text', text: plain });
    plain = '';
    out.push(node);
  };
  for (let i = 0; i < text.length; ) {
    const c = text[i];
    if (c === '\\' && i + 1 < text.length && /[\\`*_{}[\]()#+\-.!|~<>]/.test(text[i + 1])) {
      plain += text[i + 1];
      i += 2;
      continue;
    }
    if (c === '\n') {
      if (plain.endsWith('  ') || plain.endsWith('\\')) {
        plain = plain.replace(/(\s+|\\)$/, '');
        push({ t: 'br' });
      } else plain += ' ';
      i++;
      continue;
    }
    if (c === '`') {
      const ticks = /^`+/.exec(text.slice(i))![0];
      const end = text.indexOf(ticks, i + ticks.length);
      if (end > 0) {
        push({ t: 'code', text: text.slice(i + ticks.length, end).replace(/^ (.*) $/, '$1') });
        i = end + ticks.length;
        continue;
      }
    }
    if (c === '[') {
      const close = matching(text, i, '[', ']');
      if (close > 0 && text[close + 1] === '(') {
        const end = text.indexOf(')', close + 2);
        if (end > 0) {
          const href = text.slice(close + 2, end).trim().split(/\s+/)[0].replace(/^<|>$/g, '');
          const label = inline(text.slice(i + 1, close));
          if (SAFE_LINK.test(href)) push({ t: 'link', href, children: label });
          else for (const n of label) push(n);
          i = end + 1;
          continue;
        }
      }
    }
    if (c === '<') {
      const auto = /^<((?:https?:|mailto:)[^\s<>]+)>/i.exec(text.slice(i));
      if (auto) {
        push({ t: 'link', href: auto[1], children: [{ t: 'text', text: auto[1].replace(/^mailto:/i, '') }] });
        i += auto[0].length;
        continue;
      }
    }
    if (c === 'h' && /^https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"]/i.test(text.slice(i)) && !/\w$/.test(plain)) {
      const url = /^https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"]/i.exec(text.slice(i))![0];
      push({ t: 'link', href: url, children: [{ t: 'text', text: url }] });
      i += url.length;
      continue;
    }
    const emphasis = /^(\*\*|__|~~|\*|_)/.exec(text.slice(i));
    if (emphasis) {
      const mark = emphasis[1];
      // `_` inside a word (snake_case) is just a character.
      const intraword = mark[0] === '_' && /\w/.test(text[i - 1] ?? '');
      const end = intraword ? -1 : closing(text, i + mark.length, mark);
      if (end > i + mark.length) {
        const children = inline(text.slice(i + mark.length, end));
        push({ t: mark === '~~' ? 'del' : mark.length === 2 ? 'strong' : 'em', children });
        i = end + mark.length;
        continue;
      }
    }
    plain += c;
    i++;
  }
  if (plain) out.push({ t: 'text', text: plain });
  return out;
}

function matching(text: string, from: number, open: string, close: string): number {
  let depth = 0;
  for (let i = from; i < text.length; i++) {
    if (text[i] === '\\') i++;
    else if (text[i] === open) depth++;
    else if (text[i] === close && --depth === 0) return i;
  }
  return -1;
}

function closing(text: string, from: number, mark: string): number {
  if (/\s/.test(text[from] ?? ' ')) return -1;
  for (let i = from + 1; i <= text.length - mark.length; i++) {
    if (text[i] === '\\') {
      i++;
      continue;
    }
    if (text[i] === '`') {
      const end = text.indexOf('`', i + 1);
      if (end > 0) i = end;
      continue;
    }
    if (text.startsWith(mark, i) && !/\s/.test(text[i - 1]) && (mark.length === 2 || text[i + 1] !== mark[0])) {
      if (mark[0] === '_' && /\w/.test(text[i + mark.length] ?? '')) continue;
      return i;
    }
  }
  return -1;
}

// --- DOM ------------------------------------------------------------------------------------------------------------------------

/** Puts a reply's Markdown into `into` (replacing what it held), as elements with the `wm-chat-md` styles. */
export function renderMarkdown(into: HTMLElement, source: string, labels: { copy: string; copied: string }, copy: (text: string) => void): void {
  const doc = into.ownerDocument;
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, ...children: Node[]): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    for (const child of children) node.append(child);
    return node;
  };
  const inlines = (nodes: Inline[]): Node[] =>
    nodes.map((n) => {
      switch (n.t) {
        case 'text':
          return doc.createTextNode(n.text);
        case 'code':
          return el('code', doc.createTextNode(n.text));
        case 'br':
          return el('br');
        case 'link': {
          const a = el('a', ...inlines(n.children));
          a.href = n.href;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          return a;
        }
        default:
          return el(n.t === 'strong' ? 'strong' : n.t === 'em' ? 'em' : 'del', ...inlines(n.children));
      }
    });
  const render = (list: Block[]): Node[] =>
    list.map((b) => {
      switch (b.t) {
        case 'p':
          return el('p', ...inlines(b.inline));
        case 'h':
          // Inside a reply, headings are small: the page's own heading levels stay the chat's.
          return el(`h${Math.min(6, b.level + 2)}` as 'h3', ...inlines(b.inline));
        case 'hr':
          return el('hr');
        case 'quote':
          return el('blockquote', ...render(b.blocks));
        case 'list': {
          const list = el(b.ordered ? 'ol' : 'ul', ...b.items.map((item) => el('li', ...render(item))));
          if (b.ordered && b.start !== 1) list.setAttribute('start', String(b.start));
          return list;
        }
        case 'code': {
          const box = el('div');
          box.className = 'wm-chat-code';
          const bar = el('div');
          bar.className = 'wm-chat-code-bar';
          const lang = el('span', doc.createTextNode(b.lang));
          const button = el('button', doc.createTextNode(labels.copy));
          button.type = 'button';
          button.className = 'wm-chat-link-button';
          button.addEventListener('click', () => {
            copy(b.text);
            button.textContent = labels.copied;
            setTimeout(() => (button.textContent = labels.copy), 1500);
          });
          bar.append(lang, button);
          const pre = el('pre', el('code', doc.createTextNode(b.text)));
          box.append(bar, pre);
          return box;
        }
        case 'table': {
          const row = (cells: Inline[][], tag: 'th' | 'td') =>
            el(
              'tr',
              ...cells.map((c, i) => {
                const cell = el(tag, ...inlines(c));
                if (b.align[i]) cell.style.textAlign = b.align[i]!;
                return cell;
              }),
            );
          const wrap = el('div', el('table', el('thead', row(b.head, 'th')), el('tbody', ...b.rows.map((r) => row(r, 'td')))));
          wrap.className = 'wm-chat-table';
          return wrap;
        }
      }
    });
  into.replaceChildren(...render(parseMarkdown(source)));
}
