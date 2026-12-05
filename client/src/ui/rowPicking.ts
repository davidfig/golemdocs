// Picking several rows of a list with the mouse or the keyboard, the one rule every list that can hold a selection follows (the layers
// panel, the Files sidebar, the Documents screen): a click picks one row; with Ctrl or Cmd it is added, or taken away again; with Shift
// every row from the anchor (the last row clicked) to it is picked, added to what was picked with Ctrl or Cmd too. Free of the DOM.

export interface Picked {
  picked: Set<string>;
  /** Where the next Shift-click's range starts. */
  anchor: string | null;
}

export interface PickKeys {
  /** Ctrl or Cmd: add to (or take from) what is picked. */
  add: boolean;
  /** Shift: from the anchor to here. */
  range: boolean;
}

/**
 * What is picked after `clicked` is clicked with `keys`, in a list shown in `order`. `pickable` leaves rows out of a range (a layers
 * panel's locked rows); the row clicked itself is always taken.
 */
export function pickRow(order: readonly string[], before: Picked, clicked: string, keys: PickKeys, pickable: (id: string) => boolean = () => true): Picked {
  if (keys.range && before.anchor !== null) {
    const from = order.indexOf(before.anchor);
    const to = order.indexOf(clicked);
    if (from >= 0 && to >= 0) {
      const range = order.slice(Math.min(from, to), Math.max(from, to) + 1).filter(pickable);
      // The anchor stays, so a second Shift-click changes the range rather than starting another.
      return { picked: keys.add ? new Set([...before.picked, ...range]) : new Set(range), anchor: before.anchor };
    }
  }
  if (keys.add) {
    const picked = new Set(before.picked);
    if (picked.has(clicked)) picked.delete(clicked);
    else picked.add(clicked);
    return { picked, anchor: clicked };
  }
  return { picked: new Set([clicked]), anchor: clicked };
}
