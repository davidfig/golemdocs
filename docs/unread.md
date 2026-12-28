# Unread documents

A document that changed since the person last looked at it is marked as unread: a dot and a bold name in the Files sidebar (and a dot on every folder that holds one), a "New" badge on the Documents screen, and "New" beside it in File › Open Recent. Unread lists every unread document, newest first, pinned above Trash in the Files sidebar. What one device marks, every device of the account shows.

What makes a document unread is a change from outside the app: an agent writing in the desktop vault folder (a new daily digest, a comment added to a note), the AI chat or a script changing a note that isn't open, or another person saving a shared document. What the person writes in the app never makes anything unread, on any device. Moving or renaming a document never does either.

## How it works

```
 the account (server/src/seen.ts)                    the app (client/src/unread.ts, UnreadStore)
 seen_marks: doc_id -> version seen (negative: unread since, -version seen)  <-- POST /api/seen { read, unread, all }   (marks, sent together after 500 ms)
 seen_baseline: everything before T is seen      --> GET  /api/seen                         (on sign-in, and when another device marked)
 catalogue change count, newest seen_at          --> GET  /api/changes                      (every 45 s on screen, and on focus)
```

- **The version is the document's `updatedAt`.** The server's clock, raised by every save (`MAX(now, updatedAt + 1)`) and left alone by a move or a rename (`PATCH /api/documents`, on purpose: clients tell content changes by it). So a document is unread when its `updatedAt` is later than the version last seen (`isUnreadVersion`). Its id stays the same through moves and renames, so nothing needs following.
- **The baseline.** Made the first time the account is asked (`seen_baseline`), so what was there before the feature counts as read. Mark All as Read moves it to now and empties `seen_marks`, which keeps the table small; past `MAX_MARKS` the marks made longest ago are dropped (those documents fall back on the baseline).
- **The first count is a baseline, and the library is read again with it.** The library is listed before the first `/api/changes` answer comes, so a save made in between (an agent's, another device's) would otherwise show only after the next change: the first answer always lists the library again (`UnreadStore.look`).
- **Marks only go forward** (`version = MAX(...)`), except Mark as Unread, which sets 0 until the document is next seen. Only a mark that changes something moves `seen_at`, which other devices watch through `/api/changes`.
- **Marks don't touch the document lists.** They are written with `UserDb.all`, not `run`, so the cached catalogue stays and the change count (`UserDb.changeCount`) moves only for documents and folders.
- Without the person's own database (signed out, or no sync) nothing is kept and nothing is unread. Guests' documents are only ever changed by them.

## What the app marks as seen

The server never decides what is the person's own: the app marks it.

- **What is opened** (`markOpenSeen` in `main.ts`): a document is seen when it is opened, at the newest version known (`SavedInfo.cloudUpdatedAt` or the account's listed `updatedAt`, whichever is later; a shared document's `updatedAt`). A change from elsewhere that arrives while it is open (an agent's reply put into the open note) is not seen: it stays unread until the person opens it again or marks it. The exception is a document edited live with others (`room.mode === 'shared'`), where every version is seen, since they watched it come in. Each open version is marked once, so Mark as Unread on the open document holds.
- **The person's own uploads** (`uploaded` in `library.ts`, `UnreadStore.ownSave`): a save sent from this app, a new document, an import, a conflicted copy. Only if what the save was based on had been seen: an upload merged with a change made elsewhere (`mergeWithCloud`) is based on that change, which stays unread until it is looked at.
- **Not the AI chat or scripts.** Their writes go through `storeVaultDocument` like the person's, so they say so (`wroteFromOutside`): `chat/host.ts` for `create_note`, `edit_document` on a closed note and `web_fetch`'s `save_to`, and `ScriptsApp.store` for live-block scripts. The next upload of that copy leaves the document unread.
- **Not the vault.** The desktop vault sync saves straight to the account (`VaultCloud.replace` and `create`), never through `uploaded`, so an agent's edit in the vault folder is unread.

## Marking by hand

- **A document:** Mark as Read or Mark as Unread in its menu in the Files sidebar and on the Documents screen, and for the open document File › Mark as Read / Mark as Unread (`file.toggleRead`, Shift+Mod+U as in Mail; its menu label follows `ChromeState.unread` through `CommandSpec.labelFor`). Mark as Unread on the open document holds until it is opened again, so it works as a flag to come back to.
- **A folder:** Mark Folder as Read, at any depth, offered only while it holds something unread (its dot). **Everything:** Mark All as Read, in the menu of Unread in the Files sidebar and in the menu of the sidebar's empty part (there only while something is unread, grouped with Collapse All). Few items on purpose: one per menu at most.
- Mark as Read by hand (`UnreadStore.markReadByHand`) also sees the open document's comments.

## Updates not tracked

Don’t Track Updates, in a document's or folder's menu (Files sidebar and Documents screen; `ui/updatesItem.ts`), keeps it from ever showing as unread; Track Updates turns it back on. A folder's covers everything in it at any depth, and what is inside then has a disabled item naming the folder.

- **The account keeps the ids** (`seen_muted`, migration 17; `SeenAnswer.muted`; `mute` and `unmute` in `POST /api/seen`), so every device agrees. Mark All as Read leaves them. Turning one on or off moves the baseline's `changed_at`, so other devices hear of it.
- **Marks are still kept** while updates aren't tracked; only what shows changes (`updatesOf`, `isUnreadEntry`). Mark as Read and Mark as Unread aren't offered, and opening the document doesn't show what changed since it was last seen.
- **Turning it back on starts from now:** what changed meanwhile is marked read (`setUpdatesTracked` in `main.ts`).
- New comments inside an open document, and changes that arrive while it is open, show as usual.
- A document the vault sync makes again under a new id keeps its choice (`carryOver`).

## Comments

Which comments in an open document are new (the comments UI draws them: a "New" badge, a dot on the margin marker, unseen threads first in Next and Previous).

- **A comment is known by its author, date and text** (`commentKey`, a short hash), not its id: a Markdown note's comments (CriticMarkup, `formats/markdown.ts`) get their ids when it is read, so ids differ on every device. An edited comment (an agent's "On it." turned into its answer, with a new date) is a new one.
- **Shown in** the Comments pane and the margin markers (`ui/commentUnread.ts`, wired in `main.ts` with `useCommentRecord(unread, …)`): a "New" badge, a dot on the speech bubble, a count in the pane's title, and Next going to new threads first.
- **The account keeps the keys seen in each document** (`seen_comments`, `GET`/`POST /api/seen/comments`), so every device agrees. Mark All as Read forgets them all.
- **Seen** (`commentSeen`): the person's own (by the name `commentAuthor` gives new comments); one whose key is kept; every comment of a document unchanged since the version seen before this visit (the marks as the account gave them when the app started, `firstMarks`: opening the document moves its mark, so the mark itself can't tell); one dated at or before that version (or the baseline), which covers documents from before comments were kept and a document marked read while closed; and, in a document with no record yet, one with no date. The ones seen without a look are recorded so they stay seen.
- **What the UI tells the store:** `trackComments(docId, comments)` each time the open document's comments change (it reads the record once, then holds the document unread on every device while any comment is new, and lets it go when the last is seen); `unreadComments(docId, comments)` for the ids to mark (pure, empty until the record is read); `markCommentsSeen(docId, comments)` once a thread has been looked at (open in the Comments pane, or its hover card up, for a second). Opening the document doesn't see its comments.
- **Encrypted documents** keep no comment record: no hash of their text goes to the account, and nothing in them shows as new.
- A date the agent got wrong (behind the server's clock) can make a new reply look old in a document with no record yet. Once a document has a record, only the keys decide.

## What changed

Opening a document that is unread shows what changed since the version the person last saw, and so does a change made outside the app while the document is open (an agent writing to the vault folder, the AI chat, another device's save): new or changed text is highlighted on the page, a small red triangle marks each place where text is gone, and a note at the bottom of the window says how many **sections** changed. A section is changes that follow one another in the document: paragraphs with changes, with at most one unchanged paragraph between them (`changeSections` in `ops/src/changeSet.ts`). Previous Change and Next Change put the caret at the start of each section in turn and read out what is new and gone in it (`goToSince` in the layout worker, `announce()`), which is the way through them from the keyboard or with a screen reader; F6 reaches the note as it does the other notes. **Show Removed Text**, a toggle on the note, draws the gone text where it was, struck through in red, in the document itself, which stays editable (`syncShown` in the layout worker gives it to the layout as `ShownText`; whole paragraphs show as lines of their own). A right click on a change (or the menu key at the caret) offers Accept Change, Reject Change, Accept All Changes and Reject All Changes: accepting takes the change from the set, rejecting undoes it in one edit (`rejectOps`). See [track-changes.md](track-changes.md). Neither colour alone says what a change is: gone text is struck through, and the triangle is a shape; in a contrast theme the highlight and the triangle take the theme's text colour.

**The change set.** The worker keeps one set of changes per open document (`OpenDocument.review`): new text as ranges and gone text as passages at the place they were, both by paragraph id. It moves with the text through every edit, whoever makes it: `Replica.onMapping` reports how positions moved after each change (an edit here, undo and redo, an outside change, others' edits in a room), and `mapChanges` follows it. A range grows with text typed inside it but not at its ends, so the person's own typing is never marked as a change, and it no longer takes the marks away; a range whose text is deleted goes, and when nothing is left the worker tells the page (`review` with null) and the note goes. Closing the note (the ×) is how the person says they are done: the set goes (`clearSince`).

**Changes from outside while open.** `refresh` (the vault sync, an account save from another device or the AI chat, a script) reads the open document's paragraphs before the outside change goes in (`oldParagraphs`), applies it as edits as before, and compares (`changesFrom`), adding what it changed to the set: an agent's run of saves adds up in one note. Each such change tells the page `fresh`, and the note says the document is still being changed until nothing has come for a few seconds; it is not read out again for each save. Two kinds stay as they were, highlighted for a moment only: a live block brought up to date from its source (`quiet`), and the person's own edit made in the Markdown Source view (`undoable`). The changes shown already are followed into the new text by comparing words too (`carryChanges`, `showAfter` in the worker), matched exactly as `changesFrom` matches them, so each word that came since the first change is either kept with its mark or marked as new; the edits' own mapping can't do this, since they replace a paragraph from its first difference to its last, with any marks between. A change that edits can't make (a new picture) opens the document again (`openStored`): the new document takes over what the old one showed the same way (`again` in the `open` message, `openedAgain`), so it is highlighted as well. The AI chat's `edit_document` on the open document is an edit here, not a `refresh`: it brackets its replacements with `outsideChanges(true/false)`, and the worker follows the changes shown and compares the paragraphs from before with those after in the same way (`showAfter`), adding a part to the set that remembers the undo depth it began at (`undoneBelow`). Undo below that depth drops the part, so undoing the chat's edit takes its marks away too; Redo does not bring them back.

**Marked unread keeps what was seen.** Marking a document unread (by hand, or held for a comment not seen yet) stores the opposite of the version last seen (the baseline's, for one never marked), so the version to compare with is still known: `isUnreadVersion` counts any mark at or below 0 as unread, `lastSeenVersion` gives the version back, and `sawVersion` on the server counts it as seen. A mark of 0, from before this, knows no version. A document held for its comments stays held (`UnreadStore.held`): opening it doesn't mark it read until its comments are seen, and a hold is put back if another device read it meanwhile.

**Keeping the version last seen.** History thins its checkpoints (versions.ts), so the version the person saw would usually be gone. A save that replaces a version the person had seen (`sawVersion` in `seen.ts`: their mark is at it, or it is older than the baseline), when it is not the person's own, checkpoints it whatever the rules say, as `pinned` (migration 16). A pinned version is never thinned (`prune` leaves it) and goes last when the account needs room (`freeHistory`). It is let go of (back to the rules) once a newer version is seen (`/api/seen`'s `read`), and all of them by Mark All as Read. "Not the person's own": the app sends `mine=1` with what the person wrote (`saveDocument` / `saveChunked` from `library.ts`, unless `ownChange` says the AI chat or a script wrote it, and a room's upload while alone); the vault sync, the AI chat's writes, scripts and other accounts don't. So the person's typing never keeps a copy, and one outside change after another keeps only the one version they saw.

**Comparing.** `markOpenSeen` waits for the account's marks (it runs again when they arrive, so a document open when the page loads is compared too), notes each document opened unread with the version last seen, and leaves it unread for now: `compareWanted` (main.ts) waits until the open copy holds the account's newest version, finds the version seen (the newest at or before it), downloads it, and only then marks the document read, since that releases the pinned copy. A document closed, or edited, before it is compared is marked read without comparing (the person's own typing would show as new). It downloads it (opening it if it is sealed: an encrypted document is compared on the device, unlocked) and sends it to the layout worker (`changedSince`). The worker reads it as it reads any file (a note's embeds resolved, as in the open note), and `changesSince` (`ops/src/changesSince.ts`) compares the two bodies by their text: paragraphs matched whole, then a changed stretch paired old with new while a pair shares at least half of its telling words (four letters or more), each pair compared word by word (punctuation its own word). Past about 2,000 changed paragraphs a full comparison is too costly, so paragraphs found once on each side are matched first and the stretches between them compared the same way; a budget on the word-by-word work marks whole paragraphs past it, since the worker is shared by every open document. It always has an answer, unlike `diffDocuments`, which must rebuild the new document exactly. The marks (`sinceMarks`) are drawn like an outside change's flash, but not faded (`SelectionUpdate.changes.still`).

**What is compared:** the person's own documents that are laid out as flowing text (Word, Markdown, and the other text formats). PDFs, pictures, workbooks, slides, drawings, plain text, audio and video only show as unread; so do documents shared with the person (their history is the owner's). A change only to formatting, pictures or comments has no text to show: the note says no text changed.

## Moves in the vault folder

The vault follows a moved file as a rename when its bytes match exactly one file (`renameCloud`), keeping its id. When it can't (two files alike), the move is a delete and a new document. `syncVault` pairs a document it deleted with one it made from the same bytes in the same sync (`pairReplaced`, `SyncReport.replaced`), and the app marks the new one read if the old one was (`UnreadStore.carryOver`). A file moved *and* edited is new content, so showing it unread is right.

## Known limits

- An edit made with another editor (Obsidian, vim) on the vault folder looks exactly like an agent's, so it is unread too.
- A shared folder's documents (the folders shared with the person) and documents shared with them are marked by their `updatedAt` like any other, but `/api/changes` counts only the person's own documents: a change to someone else's shows at the next listing.
- A folder the vault sync makes again under a new id (renamed outside the app in a way it can't follow) is tracked again.
- What changed is shown for text only, and only for the person's own documents (see "What changed").
- Gone text marks where it was, but a change shown later on top of it can't tell an earlier change from the document's own text: text an agent added and then removed again shows as removed.
- With the same document in two panes, a merge of an outside change with typing is shown in the pane it was typed in; the other pane keeps the changes it showed, without new ones (it can't tell the outside change from the typing).
- A document marked unread before marks kept the version seen (a mark of 0) has no version to compare with: it opens with no highlights.

## Key files

| Path | Role |
| --- | --- |
| `server/src/seen.ts` | `/api/seen`, `/api/seen/comments` and `/api/changes`; tables `seen_marks`, `seen_baseline` and `seen_comments` (migration 15 in `schema.ts`), `seen_muted` (17) |
| `client/src/unread.ts` | `isUnreadVersion`, `foldersWithUnread`, `commentKey`, `commentSeen`, `UnreadStore` (load, look, mark, send, comments), `uploaded` and `wroteFromOutside` |
| `client/src/ui/filesPanel.ts` | the dots, Unread, Mark as Read / Unread, Mark Folder as Read, Mark All as Read |
| `client/src/ui/updatesItem.ts` | Track Updates / Don’t Track Updates, for both of them |
| `client/src/ui/dashboard.ts` | the "New" badges and the same menu items |
| `client/src/desktop/vaultSync.ts` | `pairReplaced`, `SyncReport.replaced` |
| `server/src/versions.ts`, `server/src/documents.ts` | `pin`: the version last seen kept by an outside save; `mine=1` on the app's own saves |
| `ops/src/changesSince.ts` | the comparison: new text as ranges, gone text as passages and where they were |
| `ops/src/changeSet.ts` | the change set by paragraph id: `mapChanges`, `joinChanges`, `changeSections`, `changeAt`, `rejectOps` |
| `client/src/ui/changedSinceNotice.ts` | the note: how many sections, Previous / Next Change, Show Removed Text |
