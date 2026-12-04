// Cut, copy and paste in a drawing. What is copied goes on the clipboard as an SVG document of its own, the size of the drawing it
// came from, holding the picked nodes where they were (a node inside a group keeps the group's transform) and the drawing's defs
// (the gradients, patterns and masks they may use). So it pastes into another drawing, or into any program that reads SVG, and
// SVG copied from elsewhere pastes into a drawing too.

import { copyNode, nodeAt, outermost, parentMatrix, transformNodes } from './edit.ts';
import type { NodePath } from './edit.ts';
import { invert } from './matrix.ts';
import type { XmlElement, XmlNode } from '@golemdocs/docx';
import type { Scene, SceneNode } from './model.ts';
import { uniqueId, usedIds } from './gradientEdit.ts';
import { readSvg } from './svgRead.ts';
import { writeSvg } from './svgWrite.ts';

/** The picked nodes as an SVG document, or null when nothing is picked. */
export function copiedSvg(scene: Scene, paths: readonly NodePath[]): string | null {
  const picked = outermost(paths).filter((p) => nodeAt(scene, p));
  if (!picked.length) return null;
  const out: Scene = structuredClone({ ...scene, children: [] });
  for (const path of picked) {
    out.children.push(structuredClone(nodeAt(scene, path)!));
    // Out of its groups, it takes their transform with it.
    transformNodes(out, [[out.children.length - 1]], parentMatrix(scene, path));
  }
  return writeSvg(out);
}

/** Whether clipboard text is an SVG document (what a drawing pastes). */
export const isSvgText = (text: string): boolean => /^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE[^>]*>\s*)?<svg[\s>]/i.test(text);

/**
 * Puts the nodes of an SVG document on top of a group's children (or of the drawing), where they were in it, and adds its defs.
 * A def whose id the drawing already has is left out when it is the same as the drawing's (pasting into the drawing it came from);
 * when it differs (another drawing's `linearGradient1`), it is added under a new id and everything pasted that refers to it is
 * changed to match. Returns their paths, or null when the text is not an SVG document with something in it.
 */
export function pasteSvg(scene: Scene, text: string, parent: NodePath = []): NodePath[] | null {
  let from: Scene;
  try {
    from = readSvg(text);
  } catch {
    return null;
  }
  if (!from.children.length) return null;
  const list = parent.length ? (nodeAt(scene, parent) as { children?: Scene['children'] } | undefined)?.children : scene.children;
  if (!list) return null;
  const renames = mergeDefs(scene, from.defs);
  const ref = (id: string): string => renames.get(id) ?? id;
  for (const [id, node] of Object.entries(from.defined)) {
    // Kept as the drawing's when the def it came from was the same as the drawing's.
    if (!renames.has(id) && scene.defined[id]) continue;
    scene.defined[ref(id)] = { ...renameNode(node, renames), id: ref(id) };
  }
  for (let i = 0; i < from.children.length; i++) from.children[i] = renameNode(from.children[i], renames);
  const paths: NodePath[] = [];
  for (const node of from.children) {
    list.push(copyNode(node));
    paths.push([...parent, list.length - 1]);
  }
  // In a group, they keep their place in the drawing: the group's transform is taken back out.
  if (parent.length) {
    const back = invert(parentMatrix(scene, paths[0]));
    if (back) transformNodes(scene, paths, back);
  }
  return paths;
}

/** The elements `defs` holds, looking through `defs` elements without an id (as a file's `<defs>` is kept). */
const units = (defs: readonly XmlElement[]): XmlElement[] =>
  defs.flatMap((e) => (e.name === 'defs' && !e.attrs.id ? units(e.children.filter((c): c is XmlElement => typeof c !== 'string')) : [e]));

const idsIn = (e: XmlElement, out: string[] = []): string[] => {
  if (e.attrs.id) out.push(e.attrs.id);
  for (const c of e.children) if (typeof c !== 'string') idsIn(c, out);
  return out;
};

/** An element as text that ignores attribute order and the white space between elements, for telling two defs apart. */
const canonical = (e: XmlElement): string =>
  JSON.stringify([
    e.name,
    Object.entries(e.attrs).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    e.children.filter((c) => typeof c !== 'string' || c.trim() !== '').map((c) => (typeof c === 'string' ? c : canonical(c))),
  ]);

/** A value with its `url(#id)` references renamed. */
const renameUrls = (value: string, renames: ReadonlyMap<string, string>): string =>
  renames.size ? value.replace(/url\(\s*(['"]?)#([^'")\s]+)\1\s*\)/g, (all, quote: string, id: string) => (renames.has(id) ? `url(${quote}#${renames.get(id)}${quote})` : all)) : value;

const renameAttrs = (attrs: Record<string, string>, renames: ReadonlyMap<string, string>, ownId: boolean): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(attrs)) {
    if (ownId && name === 'id') out[name] = renames.get(value) ?? value;
    else if ((name === 'href' || name === 'xlink:href') && value.startsWith('#') && renames.has(value.slice(1))) out[name] = `#${renames.get(value.slice(1))}`;
    else out[name] = renameUrls(value, renames);
  }
  return out;
};

const renameElement = (e: XmlElement, renames: ReadonlyMap<string, string>): XmlElement => ({
  name: e.name,
  attrs: renameAttrs(e.attrs, renames, true),
  children: e.children.map((c) => (typeof c === 'string' ? c : renameElement(c, renames))),
});

const renameStyle = (style: Record<string, string>, renames: ReadonlyMap<string, string>): Record<string, string> =>
  Object.fromEntries(Object.entries(style).map(([k, v]) => [k, renameUrls(v, renames)]));

/** A copy of a node with its references to defs renamed (its own id is left to the caller). */
function renameNode(node: SceneNode, renames: ReadonlyMap<string, string>): SceneNode {
  if (!renames.size) return node;
  const out = { ...node, style: renameStyle(node.style, renames), attrs: renameAttrs(node.attrs, renames, false) } as SceneNode;
  if (out.kind === 'group') out.children = out.children.map((c) => renameNode(c, renames));
  else if (out.kind === 'use') out.href = renames.get(out.href) ?? out.href;
  else if (out.kind === 'text') out.runs = out.runs.map((r) => ({ ...r, style: renameStyle(r.style, renames) }));
  else if (out.kind === 'raw') out.element = renameElement(out.element, renames);
  return out;
}

/**
 * Adds pasted defs to a drawing and returns the ids it gave new names. A def the drawing has under the same id is left out when
 * the two are the same once the references in it are renamed; any other id the drawing already uses is renamed, which can make
 * a def that referred to it differ in turn, so this runs until nothing more changes.
 */
function mergeDefs(scene: Scene, defs: readonly XmlElement[]): Map<string, string> {
  const taken = usedIds(scene);
  const theirs = new Map<string, XmlElement>();
  for (const e of units(scene.defs)) for (const id of idsIn(e)) if (!theirs.has(id)) theirs.set(id, find(e, id)!);
  const incoming = units(defs);
  // What the new names must not be: the drawing's ids, every pasted one, and the names already given.
  const reserved: XmlElement[] = [...defs];
  const renames = new Map<string, string>();
  const rename = (id: string): void => {
    const name = uniqueId({ ...scene, defs: [...scene.defs, ...reserved] }, id.replace(/\d+$/, '') || 'id');
    renames.set(id, name);
    reserved.push({ name: 'reserved', attrs: { id: name }, children: [] });
  };
  const same = (e: XmlElement): boolean => {
    const id = e.attrs.id;
    const mine = id && !renames.has(id) ? theirs.get(id) : undefined;
    return !!mine && canonical(renameElement(e, renames)) === canonical(mine);
  };
  for (let changed = true; changed; ) {
    changed = false;
    for (const e of incoming) {
      if (same(e)) continue;
      for (const id of idsIn(e)) if (taken.has(id) && !renames.has(id)) rename(id), (changed = true);
    }
  }
  const keep = (e: XmlElement): XmlElement | null => {
    if (e.name !== 'defs' || e.attrs.id) return same(e) ? null : renameElement(e, renames);
    const children = e.children.flatMap((c): XmlNode[] => {
      const kept = typeof c === 'string' ? c : keep(c);
      return kept === null ? [] : [kept];
    });
    return children.some((c) => typeof c !== 'string') ? { ...e, children } : null;
  };
  for (const def of defs) {
    const added = keep(def);
    if (added) scene.defs.push(added);
  }
  return renames;
}

const find = (e: XmlElement, id: string): XmlElement | undefined => {
  if (e.attrs.id === id) return e;
  for (const c of e.children) {
    const found = typeof c === 'string' ? undefined : find(c, id);
    if (found) return found;
  }
  return undefined;
};
