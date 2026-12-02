// The pane layout as data (see docs/panes.md): a tree of splits, side by side ('row') or one above another ('column'), ending
// in groups, each a stack of panes shown as tabs. Everything here is pure: the pane system (panes/paneSystem.ts) keeps one of
// these, changes it only through these functions, and draws it with `place`, so every move, resize and restore is testable
// without a browser.

export type Direction = 'row' | 'column';
export type Edge = 'left' | 'right' | 'top' | 'bottom';

/** One pane: what it shows (`kind`, see panes/kinds.ts) and what it keeps to be shown again. */
export interface PaneRef {
  id: string;
  kind: string;
  state?: unknown;
}

/** A stack of panes; `active` is the one shown. */
export interface Group {
  type: 'group';
  id: string;
  panes: PaneRef[];
  active: number;
}

/**
 * Children side by side or one above another. `sizes` are each child's size in CSS px when the layout was last drawn: on a
 * window of another size the difference goes to the children that grow (the document), so the side panes keep their width.
 */
export interface Split {
  type: 'split';
  direction: Direction;
  children: Layout[];
  sizes: number[];
}

export type Layout = Split | Group;

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Where a pane is put: into a group (at `index`, at the end when left out) or, with `edge`, beside it in a new group. */
export interface Target {
  group: string;
  edge?: Edge;
  index?: number;
}

/** The size a new group takes when nothing better is known. */
export const DEFAULT_SIZE = 240;

const axis = (edge: Edge): Direction => (edge === 'left' || edge === 'right' ? 'row' : 'column');
const before = (edge: Edge): boolean => edge === 'left' || edge === 'top';

// --- Reading ------------------------------------------------------------------------------------------

/** The groups, in reading order (left to right, top to bottom). */
export function groups(layout: Layout): Group[] {
  return layout.type === 'group' ? [layout] : layout.children.flatMap(groups);
}

/** The panes, in reading order. */
export function panes(layout: Layout): PaneRef[] {
  return groups(layout).flatMap((g) => g.panes);
}

export function findGroup(layout: Layout, id: string): Group | null {
  return groups(layout).find((g) => g.id === id) ?? null;
}

/** The group a pane is in, and where in it. */
export function findPane(layout: Layout, paneId: string): { group: Group; index: number } | null {
  for (const group of groups(layout)) {
    const index = group.panes.findIndex((p) => p.id === paneId);
    if (index >= 0) return { group, index };
  }
  return null;
}

/** The split holding `node` directly, and where in it; null for the root. */
export function parentOf(layout: Layout, node: Layout): { split: Split; index: number } | null {
  if (layout.type === 'group') return null;
  const index = layout.children.indexOf(node);
  if (index >= 0) return { split: layout, index };
  for (const child of layout.children) {
    const found = parentOf(child, node);
    if (found) return found;
  }
  return null;
}

// --- Changing ------------------------------------------------------------------------------------------
// Every change works on a copy and returns it normalized: no empty groups, no split of one child, and no split directly
// inside a split of the same direction (its children join the outer one).

export function clone(layout: Layout): Layout {
  return structuredClone(layout);
}

/** Tidies the tree after a change; null when no pane is left. */
export function normalize(layout: Layout): Layout | null {
  if (layout.type === 'group') {
    if (!layout.panes.length) return null;
    layout.active = Math.max(0, Math.min(layout.panes.length - 1, layout.active));
    return layout;
  }
  const children: Layout[] = [];
  const sizes: number[] = [];
  layout.children.forEach((child, i) => {
    const size = layout.sizes[i] ?? DEFAULT_SIZE;
    const tidy = normalize(child);
    if (!tidy) return;
    if (tidy.type === 'split' && tidy.direction === layout.direction) {
      // Its children share its size, in their proportions.
      const total = sum(tidy.sizes) || 1;
      tidy.children.forEach((c, j) => {
        children.push(c);
        sizes.push((size * tidy.sizes[j]) / total);
      });
      return;
    }
    children.push(tidy);
    sizes.push(size);
  });
  if (!children.length) return null;
  if (children.length === 1) return children[0];
  layout.children = children;
  layout.sizes = sizes;
  return layout;
}

/**
 * Puts a pane into the layout at `target`; `size` is the new group's, when it makes one, or `'half'` to share the room of the
 * group it goes beside equally with it (a second document beside the first).
 */
export function insert(layout: Layout, pane: PaneRef, target: Target, newGroupId: string, size: number | 'half' = DEFAULT_SIZE): Layout {
  const root = clone(layout);
  const group = findGroup(root, target.group);
  if (!group) return root;
  if (!target.edge) {
    const index = Math.max(0, Math.min(group.panes.length, target.index ?? group.panes.length));
    group.panes.splice(index, 0, pane);
    group.active = index;
    return normalize(root)!;
  }
  const fresh: Group = { type: 'group', id: newGroupId, panes: [pane], active: 0 };
  return normalize(beside(root, group, fresh, target.edge, size))!;
}

/**
 * Puts `node` beside `anchor` (anywhere in `root`) on `edge`, taking `size` from the anchor, or with `'half'` half of the anchor's
 * size, so the two share its room equally. Returns the new root.
 */
export function beside(root: Layout, anchor: Layout, node: Layout, edge: Edge, size: number | 'half' = DEFAULT_SIZE): Layout {
  const direction = axis(edge);
  const parent = parentOf(root, anchor);
  if (size === 'half') {
    if (parent && parent.split.direction === direction) {
      const { split, index } = parent;
      const half = split.sizes[index] / 2;
      split.sizes[index] = half;
      const at = before(edge) ? index : index + 1;
      split.children.splice(at, 0, node);
      split.sizes.splice(at, 0, half);
      return root;
    }
    const half = (parent ? parent.split.sizes[parent.index] : DEFAULT_SIZE * 4) / 2;
    const split: Split = { type: 'split', direction, children: before(edge) ? [node, anchor] : [anchor, node], sizes: [half, half] };
    if (!parent) return split;
    parent.split.children[parent.index] = split;
    return root;
  }
  // Along a split that already runs this way, the new part asks for its own size and the anchor keeps its: sizes are what each part
  // wants, and placing them gives what is over or short to the part that grows (the document), so a side pane put beside another
  // doesn't halve it.
  if (parent && parent.split.direction === direction) {
    const { split, index } = parent;
    const at = before(edge) ? index : index + 1;
    split.children.splice(at, 0, node);
    split.sizes.splice(at, 0, size);
    return root;
  }
  if (!parent && anchor.type === 'split' && anchor.direction === direction) {
    if (before(edge)) {
      anchor.children.unshift(node);
      anchor.sizes.unshift(size);
    } else {
      anchor.children.push(node);
      anchor.sizes.push(size);
    }
    return root;
  }
  const whole = parent ? parent.split.sizes[parent.index] : size * 4;
  const share = Math.min(size, whole / 2);
  const split: Split = {
    type: 'split',
    direction,
    children: before(edge) ? [node, anchor] : [anchor, node],
    sizes: before(edge) ? [share, whole - share] : [whole - share, share],
  };
  if (!parent) return split;
  parent.split.children[parent.index] = split;
  return root;
}

/** Takes a pane out; null when it was the last. */
export function remove(layout: Layout, paneId: string): Layout | null {
  const root = clone(layout);
  const found = findPane(root, paneId);
  if (!found) return root;
  const { group, index } = found;
  group.panes.splice(index, 1);
  if (group.active > index || group.active >= group.panes.length) group.active = Math.max(0, group.active - 1);
  return normalize(root);
}

/** Moves a pane to `target` (into a group, or beside one in a new group). */
export function move(layout: Layout, paneId: string, target: Target, newGroupId: string): Layout {
  const found = findPane(layout, paneId);
  if (!found) return layout;
  const { group, index } = found;
  // Beside its own group when it is the only pane there: nothing moves.
  if (target.group === group.id && target.edge && group.panes.length === 1) return layout;
  if (target.group === group.id && !target.edge) {
    const root = clone(layout);
    const same = findGroup(root, group.id)!;
    const [pane] = same.panes.splice(index, 1);
    const to = Math.max(0, Math.min(same.panes.length, (target.index ?? same.panes.length) - (target.index !== undefined && target.index > index ? 1 : 0)));
    same.panes.splice(to, 0, pane);
    same.active = to;
    return root;
  }
  const pane = group.panes[index];
  // The size it had, when its whole group goes.
  let size = DEFAULT_SIZE;
  if (group.panes.length === 1) {
    const parent = parentOf(layout, group);
    if (parent) size = parent.split.sizes[parent.index];
  }
  // Taken out first, leaving its group's place to its neighbours; the target group is always another, so it survives.
  const without = remove(layout, paneId);
  if (!without) return layout;
  return insert(without, pane, target, newGroupId, size);
}

/**
 * Swaps two panes' places. Each alone in its group: the groups trade places, each taking its size with it (a narrow side pane
 * stays narrow wherever it goes). Otherwise the panes trade places among the tabs, and each is shown where it lands.
 */
export function swap(layout: Layout, a: string, b: string): Layout {
  const one = findPane(layout, a);
  const two = findPane(layout, b);
  if (!one || !two || a === b) return layout;
  const root = clone(layout);
  const g1 = findGroup(root, one.group.id)!;
  const g2 = findGroup(root, two.group.id)!;
  if (g1 === g2) {
    [g1.panes[one.index], g1.panes[two.index]] = [g1.panes[two.index], g1.panes[one.index]];
    g1.active = g1.active === one.index ? two.index : g1.active === two.index ? one.index : g1.active;
    return root;
  }
  if (g1.panes.length === 1 && g2.panes.length === 1) {
    const p1 = parentOf(root, g1);
    const p2 = parentOf(root, g2);
    if (!p1 || !p2) return layout;
    const [s1, s2] = [p1.split.sizes[p1.index], p2.split.sizes[p2.index]];
    p1.split.children[p1.index] = g2;
    p2.split.children[p2.index] = g1;
    // Along one split the sizes go with the groups; across splits (one above, one beside) each keeps the room of its place.
    if (p1.split.direction === p2.split.direction) {
      p1.split.sizes[p1.index] = s2;
      p2.split.sizes[p2.index] = s1;
    }
    return root;
  }
  [g1.panes[one.index], g2.panes[two.index]] = [g2.panes[two.index], g1.panes[one.index]];
  g1.active = one.index;
  g2.active = two.index;
  return root;
}

/** Makes a pane the one shown in its group. */
export function activate(layout: Layout, paneId: string): Layout {
  const found = findPane(layout, paneId);
  if (!found || found.group.active === found.index) return layout;
  const root = clone(layout);
  findGroup(root, found.group.id)!.active = found.index;
  return root;
}

/** Gives every child of each split (or only of the split holding `node`) the same size. */
export function evenOut(layout: Layout, node?: Layout, drawn?: Map<string, number[]>): Layout {
  const root = clone(layout);
  // With the sizes as drawn, only the children shown share their room; one not shown (drawn 0) keeps its size for later.
  const even = (split: Split, path: number[]) => {
    const now = drawn?.get(path.join('/'));
    const shown = split.children.map((_, i) => !now || now[i] > 0);
    const count = shown.filter(Boolean).length;
    if (!count) return;
    const room = split.sizes.reduce((a, s, i) => a + (shown[i] ? (now ? now[i] : s) : 0), 0);
    split.sizes = split.sizes.map((s, i) => (shown[i] ? room / count : s));
  };
  const walk = (n: Layout, path: number[]) => {
    if (n.type === 'group') return;
    even(n, path);
    n.children.forEach((c, i) => walk(c, [...path, i]));
  };
  if (!node) {
    walk(root, []);
    return root;
  }
  // `node` is from `layout`: find its copy by its place.
  const path = pathTo(layout, node);
  const copy = path && at(root, path);
  if (!path || !copy) return root;
  if (copy.type === 'split') even(copy, path);
  else if (path.length) even(at(root, path.slice(0, -1)) as Split, path.slice(0, -1));
  return root;
}

/** The indexes from the root down to `node`. */
export function pathTo(layout: Layout, node: Layout, path: number[] = []): number[] | null {
  if (layout === node) return path;
  if (layout.type === 'group') return null;
  for (let i = 0; i < layout.children.length; i++) {
    const found = pathTo(layout.children[i], node, [...path, i]);
    if (found) return found;
  }
  return null;
}

export function at(layout: Layout, path: readonly number[]): Layout | null {
  let node: Layout = layout;
  for (const i of path) {
    if (node.type !== 'split' || !node.children[i]) return null;
    node = node.children[i];
  }
  return node;
}

/**
 * Moves the divider between children `index` and `next` of the split at `path` by `by` px, within their minimum sizes. `from` is
 * their sizes as drawn (a drag starts from what is on the screen, not from what was kept).
 */
export function resize(layout: Layout, path: readonly number[], index: number, next: number, by: number, from?: readonly [number, number], min: (node: Layout, direction: Direction) => number = () => 0): Layout {
  const root = clone(layout);
  const split = at(root, path);
  if (!split || split.type !== 'split' || index < 0 || next <= index || next >= split.children.length) return root;
  const a = from?.[0] ?? split.sizes[index];
  const b = from?.[1] ?? split.sizes[next];
  const lo = min(split.children[index], split.direction) - a;
  const hi = b - min(split.children[next], split.direction);
  const d = Math.max(Math.min(lo, 0), Math.min(Math.max(hi, 0), by));
  split.sizes[index] = a + d;
  split.sizes[next] = b - d;
  return root;
}

// --- Placing --------------------------------------------------------------------------------------------

export interface PlaceOptions {
  /** A group that is not shown takes no room (none of its panes has anything to show now). */
  hidden?: (group: Group) => boolean;
  /** The least room a group needs. */
  min?: (group: Group) => { width: number; height: number };
  /** A group that takes the room the others leave (the document's); with none, every child grows in proportion. */
  grows?: (group: Group) => boolean;
  /** The width of a divider. */
  divider?: number;
}

export interface Divider {
  /** The split it is in, by path from the root, and the shown children it is between. */
  path: number[];
  index: number;
  next: number;
  direction: Direction;
  rect: Rect;
  /** The sizes of the two children it is between, as drawn. */
  sizes: [number, number];
}

export interface Placed {
  groups: Map<string, Rect>;
  dividers: Divider[];
  /** Each split's children's sizes as drawn, by path ('' the root), so a drag starts from what is on the screen. */
  sizes: Map<string, number[]>;
}

/** Where each group and divider goes in `box`. Hidden groups are left out of `groups`. */
export function place(layout: Layout, box: Rect, options: PlaceOptions = {}): Placed {
  const hidden = options.hidden ?? (() => false);
  const minOf = options.min ?? (() => ({ width: 0, height: 0 }));
  const grows = options.grows ?? (() => false);
  const gap = options.divider ?? 4;
  const placed: Placed = { groups: new Map(), dividers: [], sizes: new Map() };

  const shown = (node: Layout): boolean => (node.type === 'group' ? !hidden(node) : node.children.some(shown));
  const growing = (node: Layout): boolean => (node.type === 'group' ? grows(node) : node.children.some((c) => shown(c) && growing(c)));
  const least = (node: Layout, direction: Direction): number => {
    if (node.type === 'group') {
      const m = minOf(node);
      return direction === 'row' ? m.width : m.height;
    }
    const visible = node.children.filter(shown);
    if (node.direction === direction) return visible.reduce((s, c) => s + least(c, direction), 0) + gap * Math.max(0, visible.length - 1);
    return Math.max(0, ...visible.map((c) => least(c, direction)));
  };

  const walk = (node: Layout, rect: Rect, path: number[]) => {
    if (node.type === 'group') {
      placed.groups.set(node.id, rect);
      return;
    }
    const row = node.direction === 'row';
    const visible = node.children.map((c, i) => ({ c, i })).filter(({ c }) => shown(c));
    if (!visible.length) return;
    const length = (row ? rect.width : rect.height) - gap * (visible.length - 1);
    const sizes = fit(
      visible.map(({ i }) => Math.max(0, node.sizes[i] ?? DEFAULT_SIZE)),
      visible.map(({ c }) => growing(c)),
      visible.map(({ c }) => least(c, node.direction)),
      Math.max(0, length),
    );
    placed.sizes.set(path.join('/'), node.children.map((_, i) => {
      const k = visible.findIndex((v) => v.i === i);
      return k < 0 ? 0 : sizes[k];
    }));
    let offset = row ? rect.x : rect.y;
    visible.forEach(({ c, i }, k) => {
      const size = sizes[k];
      const child = row ? { x: offset, y: rect.y, width: size, height: rect.height } : { x: rect.x, y: offset, width: rect.width, height: size };
      walk(c, child, [...path, i]);
      offset += size;
      if (k < visible.length - 1) {
        const next = visible[k + 1];
        placed.dividers.push({
          path,
          // Between this child and the next shown one: hidden ones between them keep their size.
          index: i,
          next: next.i,
          direction: node.direction,
          rect: row ? { x: offset, y: rect.y, width: gap, height: rect.height } : { x: rect.x, y: offset, width: rect.width, height: gap },
          sizes: [size, sizes[k + 1]],
        });
        offset += gap;
      }
    });
  };
  if (shown(layout)) walk(layout, box, []);
  return placed;
}

/**
 * Sizes that fill `length`: the difference from the wanted sizes goes to the children that grow (or to all, in proportion,
 * when none does), and no child goes under its minimum while there is room for it.
 */
export function fit(wanted: number[], grows: boolean[], mins: number[], length: number): number[] {
  const n = wanted.length;
  if (!n) return [];
  const sizes = [...wanted];
  const growers = grows.some(Boolean) ? grows.map((g) => g) : grows.map(() => true);
  const spread = (amount: number, who: boolean[]) => {
    const weights = sizes.map((s, i) => (who[i] ? Math.max(s, 1) : 0));
    const total = sum(weights);
    if (!total) return;
    sizes.forEach((_, i) => (sizes[i] += (amount * weights[i]) / total));
  };
  spread(length - sum(sizes), growers);
  // Below a minimum: room is taken back from the others, the largest first, as far as their own minimums allow.
  if (sum(mins) <= length) {
    for (let pass = 0; pass < n; pass++) {
      const short = sizes.reduce((s, size, i) => s + Math.max(0, mins[i] - size), 0);
      if (short < 0.5) break;
      sizes.forEach((size, i) => (sizes[i] = Math.max(size, mins[i])));
      const spare = sizes.map((size, i) => Math.max(0, size - mins[i]));
      const total = sum(spare);
      if (!total) break;
      sizes.forEach((_, i) => (sizes[i] -= (short * spare[i]) / total));
    }
  } else {
    // Not enough room for every minimum: in proportion to them.
    const total = sum(mins) || 1;
    mins.forEach((m, i) => (sizes[i] = (length * m) / total));
  }
  // Whole pixels, the rounding left on the last.
  const rounded = sizes.map((s) => Math.max(0, Math.round(s)));
  rounded[n - 1] = Math.max(0, rounded[n - 1] + Math.round(length) - sum(rounded));
  return rounded;
}

/** The sizes as drawn, kept in the layout (after a resize of the window, the next drag starts from what was shown). */
export function remember(layout: Layout, sizes: Map<string, number[]>): Layout {
  const root = clone(layout);
  const walk = (node: Layout, path: number[]) => {
    if (node.type === 'group') return;
    const drawn = sizes.get(path.join('/'));
    if (drawn) node.sizes = node.sizes.map((s, i) => (drawn[i] ? drawn[i] : s));
    node.children.forEach((c, i) => walk(c, [...path, i]));
  };
  walk(root, []);
  return root;
}

/** The group next to `groupId` on `edge`, by where they are drawn: the one sharing most of that side. */
export function neighbour(placed: Placed, groupId: string, edge: Edge): string | null {
  const from = placed.groups.get(groupId);
  if (!from) return null;
  let best: { id: string; overlap: number; distance: number } | null = null;
  for (const [id, r] of placed.groups) {
    if (id === groupId) continue;
    const horizontal = edge === 'left' || edge === 'right';
    const distance = edge === 'left' ? from.x - (r.x + r.width) : edge === 'right' ? r.x - (from.x + from.width) : edge === 'top' ? from.y - (r.y + r.height) : r.y - (from.y + from.height);
    if (distance < -1) continue;
    const overlap = horizontal ? Math.min(from.y + from.height, r.y + r.height) - Math.max(from.y, r.y) : Math.min(from.x + from.width, r.x + r.width) - Math.max(from.x, r.x);
    if (overlap <= 0) continue;
    if (!best || distance < best.distance - 1 || (Math.abs(distance - best.distance) <= 1 && overlap > best.overlap)) best = { id, overlap, distance };
  }
  return best?.id ?? null;
}

// --- Keeping ---------------------------------------------------------------------------------------------

/** A layout read back from storage, checked; null when it is not one. Panes of kinds `known` does not accept are left out. */
export function parse(value: unknown, known: (kind: string) => boolean): Layout | null {
  const ids = new Set<string>();
  const read = (node: unknown, depth: number): Layout | null => {
    if (!node || typeof node !== 'object' || depth > 32) return null;
    const n = node as Record<string, unknown>;
    if (n.type === 'group') {
      if (typeof n.id !== 'string' || ids.has(n.id) || !Array.isArray(n.panes)) return null;
      ids.add(n.id);
      const list: PaneRef[] = [];
      for (const p of n.panes as unknown[]) {
        const pane = p as Record<string, unknown> | null;
        if (!pane || typeof pane.id !== 'string' || typeof pane.kind !== 'string' || ids.has(pane.id) || !known(pane.kind)) continue;
        ids.add(pane.id);
        list.push({ id: pane.id, kind: pane.kind, ...(pane.state !== undefined && { state: pane.state }) });
      }
      return { type: 'group', id: n.id, panes: list, active: typeof n.active === 'number' ? n.active : 0 };
    }
    if (n.type === 'split') {
      if ((n.direction !== 'row' && n.direction !== 'column') || !Array.isArray(n.children)) return null;
      const children: Layout[] = [];
      const sizes: number[] = [];
      (n.children as unknown[]).forEach((c, i) => {
        const child = read(c, depth + 1);
        if (!child) return;
        children.push(child);
        const size = Array.isArray(n.sizes) ? Number((n.sizes as unknown[])[i]) : NaN;
        sizes.push(Number.isFinite(size) && size >= 0 ? size : DEFAULT_SIZE);
      });
      return { type: 'split', direction: n.direction, children, sizes };
    }
    return null;
  };
  const layout = read(value, 0);
  return layout && normalize(layout);
}

function sum(values: readonly number[]): number {
  return values.reduce((s, v) => s + v, 0);
}
