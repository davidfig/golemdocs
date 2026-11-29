// A document pane's elements (docs/panes-stage-4.md, step 3): the rulers and the viewport the document is drawn in, as the first
// pane's are in index.html. The first pane keeps its ids (`#document`, `#viewport`...), which the page and its tests find it by; the
// styles match the classes too (`:is(#viewport, .wm-viewport)`), so a pane made here looks the same. It has no canvas (every pane
// is drawn on the one canvas) and no textarea (the one textarea goes to the active pane).

/** A document pane's elements: `el` holds the rest. */
export interface DocumentPaneDom {
  el: HTMLElement;
  ruler: HTMLElement;
  vruler: HTMLElement;
  viewport: HTMLElement;
}

/** Makes the elements of another document pane. */
export function makeDocumentPane(): DocumentPaneDom {
  const el = document.createElement('div');
  el.className = 'wm-document';
  const ruler = document.createElement('div');
  ruler.className = 'wm-ruler';
  ruler.hidden = true;
  const row = document.createElement('div');
  row.className = 'wm-document-row';
  const vruler = document.createElement('div');
  vruler.className = 'wm-vruler';
  vruler.hidden = true;
  // A region named after its document (`main.ts` keeps the name current): the page's one `main` landmark is the first pane's.
  const viewport = document.createElement('div');
  viewport.className = 'wm-viewport';
  viewport.setAttribute('role', 'region');
  row.append(vruler, viewport);
  el.append(ruler, row);
  return { el, ruler, vruler, viewport };
}
