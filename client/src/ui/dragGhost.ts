/**
 * The picture under the pointer while a row is dragged. Left to itself the browser photographs the element where it is, and
 * inside the Files sidebar WebKit (Safari, the desktop app) leaves out all but the parts that paint in a layer of their own (a name's
 * dimmed extension): a folder showed nothing at all. So the element is copied onto the page's top level, on a background of its own,
 * photographed there, and taken away again.
 */
export function setDragGhost(e: DragEvent, el: HTMLElement, opts: { scope?: string; count?: string } = {}): void {
  const data = e.dataTransfer;
  if (!data || typeof data.setDragImage !== 'function') return;
  const rect = el.getBoundingClientRect();
  const ghost = el.cloneNode(true) as HTMLElement;
  ghost.removeAttribute('id');
  ghost.querySelectorAll('[id]').forEach((n) => n.removeAttribute('id'));
  ghost.classList.remove('wm-dragging', 'wm-drop', 'wm-files-menu-target');
  ghost.setAttribute('aria-hidden', 'true');
  const wrap = document.createElement('div');
  // `scope`: the class of the list the element came from, so the rules written for its rows still apply to the copy.
  wrap.className = opts.scope ? `${opts.scope} wm-drag-ghost` : 'wm-drag-ghost';
  wrap.style.width = `${Math.round(rect.width)}px`;
  // Where the element is, so the pointer keeps its place on it; WebKit photographs only what is inside the window.
  wrap.style.left = `${Math.round(rect.left)}px`;
  wrap.style.top = `${Math.round(rect.top)}px`;
  wrap.append(ghost);
  // Several dragged together: how many, under the one the pointer is on.
  if (opts.count) wrap.append(Object.assign(document.createElement('div'), { className: 'wm-drag-ghost-count', textContent: opts.count }));
  document.body.append(wrap);
  data.setDragImage(wrap, Math.max(0, e.clientX - rect.left), Math.max(0, e.clientY - rect.top));
  // The browser has its photograph once this event is over.
  setTimeout(() => wrap.remove(), 0);
}
