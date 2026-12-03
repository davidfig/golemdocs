// Cut, copy and paste in a drawing. What is copied goes on the clipboard as an SVG document of its own, the size of the drawing it
// came from, holding the picked nodes where they were (a node inside a group keeps the group's transform) and the drawing's defs
// (the gradients, patterns and masks they may use). So it pastes into another drawing, or into any program that reads SVG, and
// SVG copied from elsewhere pastes into a drawing too.

import { copyNode, nodeAt, outermost, parentMatrix, transformNodes } from './edit.ts';
import type { NodePath } from './edit.ts';
import { invert } from './matrix.ts';
import type { XmlElement } from '@golemdocs/docx';
import type { Scene } from './model.ts';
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
 * Puts the nodes of an SVG document on top of a group's children (or of the drawing), where they were in it, and adds its defs
 * that the drawing doesn't have (by id). Returns their paths, or null when the text is not an SVG document with something in it.
 */
export function pasteSvg(scene: Scene, text: string, parent: NodePath = []): NodePath[] | null {
  let from: Scene;
  try {
    from = readSvg(text);
  } catch {
    return null;
  }
  if (!from.children.length) return null;
  const ids = new Set<string>();
  const collect = (e: XmlElement): void => {
    if (e.attrs.id) ids.add(e.attrs.id);
    for (const c of e.children) if (typeof c !== 'string') collect(c);
  };
  scene.defs.forEach(collect);
  // A `defs` element keeps only what the drawing has no id for; anything else is added unless its id is there.
  const fresh = (e: XmlElement): XmlElement | null => {
    if (e.attrs.id) return ids.has(e.attrs.id) ? null : e;
    if (e.name !== 'defs') return e;
    const children = e.children.filter((c) => typeof c === 'string' || fresh(c) !== null);
    return children.some((c) => typeof c !== 'string') ? { ...e, children } : null;
  };
  for (const def of from.defs) {
    const added = fresh(def);
    if (added) scene.defs.push(added), collect(added);
  }
  for (const [id, node] of Object.entries(from.defined)) scene.defined[id] ??= node;
  const list = parent.length ? (nodeAt(scene, parent) as { children?: Scene['children'] } | undefined)?.children : scene.children;
  if (!list) return null;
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
