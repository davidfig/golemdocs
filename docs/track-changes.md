# Changes in place, and Track Changes

Plan, 2026-12-06. Step 1 and step 2 are built (see [As built](#as-built)); step 3 is still to do.

Changes to a document show in the document itself, where the person is editing it, not in a copy in a dialog. New text is
highlighted, and removed text can be shown struck through where it was. A right click on a change accepts or rejects it. Two kinds
of change use this, and they stay two kinds:

| | What changed since you last looked | Track Changes |
| --- | --- | --- |
| What it is | The document compared with the version the person last saw (docs/unread.md, "What changed") | Revisions recorded in the document as it is edited, with author and time |
| Who sees it | Only the person: it is never saved | Everyone who opens the file |
| Formats | Every text document laid out as flowing text: Word, Markdown, the other text formats | Word (`w:ins` / `w:del`), later ODT. Markdown and text files can't hold revisions |
| Ends | The person dismisses the note (or accepts or rejects every change) | Every revision accepted or rejected |

They must not be merged. Turning what changed since you last looked into revisions would write markup into the file each time an
unread document is opened: everyone else would see one person's unread marks, and agents reading `.md` files in the vault would find
markup. So the two share one way to show changes and one way to accept and reject them, and keep their own storage.

## The three steps

1. **Removed text in place.** The "What changed" note's Review Changes… button opened a copy of the document in a dialog. It becomes
   a toggle, **Show Removed Text**: while it is on, every removed passage is drawn where it was, struck through in red, in the live
   document, which stays editable. Off, the document looks as it did: new text highlighted, a small red triangle where text is gone.
2. **Accept and reject.** A right click (or the menu key, Shift+F10) on a change offers Accept Change and Reject Change, and Accept All
   Changes and Reject All Changes. Accepting takes the mark away. Rejecting undoes the change as an ordinary edit (the removed text is
   put back, the new text deleted): one undo step, merged with others' edits in a room like any other.
3. **Track Changes in Word files.** Tools › Track Changes (already in the menus, not yet hooked up) records what the person types and
   deletes as revisions while it is on. Revisions already in a Word file show through the same drawing as step 1, with the same
   Accept and Reject as step 2.

Steps 1 and 2 work on the change set the app already keeps, so the hard part (text on the page that is not in the document) is
proved on data that exists before files start carrying revisions.

## Text that is shown but is not in the document

The layout engine already lays out text that differs from the model: a field's result stands for its field's positions, and a tracked
deletion (`w:del`) takes model positions without being drawn. Each stretch of laid-out text is a `SourceSpan` (`layout/src/offsets.ts`)
saying which model positions it stands for. Shown text is one more case: a span of `modelLength` 0, at the model offset where the
removed text was.

- **What the layout is given.** `LayoutSession.setShownText(map)` takes, for each paragraph that has any, a list of `ShownText`
  (`offset`, `text`, run `properties`). It lays out again only the paragraphs whose list changed. `TextCollector` (`layout/src/runs.ts`)
  puts each in as it reaches its offset, splitting a run of text there, with its own style (the text's formatting at that place, plus
  struck through in red).
- **The caret goes round it.** Clicking in it puts the caret at its offset (`toModel` maps a position in a span of no model length to
  the span's offset). Left and Right step over it (`charRange` in `editor/src/navigation.ts` skips spans of no model length), so the
  caret never stops inside text that is not there to edit. Typing at its offset goes after it.
- **Nothing else sees it.** Find, spelling, word count, copying, the screen reader's reading layer, saving and collaboration all read the
  model, so shown text is never in any of them. Previous and Next Change read out what was removed (`goToSince`), which is the
  screen reader's way to it.
- **Whole paragraphs** removed are shown as lines of their own in the paragraph they were next to (before it, or after it), not as
  paragraphs: their paragraph style (a heading's size) is not shown. Step 3 needs real deleted paragraphs, which a `w:del` paragraph
  mark gives: they are laid out then as the paragraphs they are.

## Accept and reject

Accepting drops the change from the set. Rejecting plans the edits that undo it (`rejectOps` in `ops/src/changeSet.ts`): new text is
deleted, a paragraph that is all new and has a paragraph before it in the same container goes with it, and removed text is put back
where it was, in the formatting of the text there (whole paragraphs as paragraphs, with their own properties, as the copy did).
Edits go from the end of each paragraph back, so none moves another still to come. The worker drops the changes from the set before it
applies the edit, so the text put back is not then shown as new.

The menu finds the change under the pointer by position: new text whose range holds the point, or removed text at the point's offset.
Only an editable document offers it.

## Step 3, still to do

- **Recording.** While Track Changes is on, the editor's commands plan revisions instead of plain edits: typed text goes in a `w:ins`
  wrapper with the author and date; deleting text that is not the person's own insertion wraps it in `w:del` instead of removing it
  (deleting one's own insertion removes it, as Word does). Paragraph marks inserted and deleted are `w:ins` / `w:del` in the paragraph
  mark's run properties. Formatting changes (`w:rPrChange`) come later.
- **Operations.** New ops to wrap and unwrap a range in a revision wrapper, so revisions merge in a room like other edits.
- **Showing.** `w:del` content is laid out as shown text (struck through, the author's colour) while changes are shown, and skipped as
  today while they are hidden. `w:ins` is drawn underlined in the author's colour. The editor treats `w:del` content as it treats shown
  text now: the caret goes round it.
- **Accept and Reject** use the same menu: accepting an insertion unwraps it, accepting a deletion removes its content; rejecting does
  the opposite.
- **Formats.** Markdown and plain text files keep no revisions: Track Changes is disabled for them (`trackChanges` in `ui/formats.ts`
  already says which formats offer it).

## As built

Steps 1 and 2.

| Path | Role |
| --- | --- |
| `layout/src/runs.ts`, `layout/src/paragraph.ts` | `ShownText`: text laid out at a model offset, standing for no model positions |
| `layout/src/document.ts` | `LayoutSession.setShownText`: the shown text by paragraph; lays out again what changed |
| `editor/src/navigation.ts` | `charRange`: Left and Right step over spans of no model length |
| `ops/src/changeSet.ts` | `rejectOps`, `changeAt`, `withoutChanges`: rejecting, finding and dropping changes |
| `client/src/layout/layoutWorker.ts` | `showRemoved`, `syncShown`, `changeAtPoint`, `acceptChange`, `rejectChange` |
| `client/src/ui/changedSinceNotice.ts` | the note's Show Removed Text toggle |
| `client/src/main.ts` | the right-click menu's Accept and Reject items |
