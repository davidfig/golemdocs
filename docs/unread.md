# Unread documents

A document that changed since the person last looked at it is marked as unread: a dot and a bold name in the Files sidebar (and a dot on every folder that holds one), a "New" badge on the Documents screen, and "New" beside it in File › Open Recent. Unread lists every unread document, newest first, pinned above Trash in the Files sidebar. What one device marks, every device of the account shows.

What makes a document unread is a change from outside the app: an agent writing in the desktop vault folder (a new daily digest, a comment added to a note), the AI chat or a script changing a note that isn't open, or another person saving a shared document. What the person writes in the app never makes anything unread, on any device. Moving or renaming a document never does either.

## How it works

```
 the account (server/src/seen.ts)                    the app (client/src/unread.ts, UnreadStore)
 seen_marks: doc_id -> version seen (0: unread)  <-- POST /api/seen { read, unread, all }   (marks, sent together after 500 ms)
 seen_baseline: everything before T is seen      --> GET  /api/seen                         (on sign-in, and when another device marked)
 catalogue change count, newest seen_at          --> GET  /api/changes                      (every 45 s on screen, and on focus)
```

- **The version is the document's `updatedAt`.** The server's clock, raised by every save (`MAX(now, updatedAt + 1)`) and left alone by a move or a rename (`PATCH /api/documents`, on purpose: clients tell content changes by it). So a document is unread when its `updatedAt` is later than the version last seen (`isUnreadVersion`). Its id stays the same through moves and renames, so nothing needs following.
- **The baseline.** Made the first time the account is asked (`seen_baseline`), so what was there before the feature counts as read. Mark All as Read moves it to now and empties `seen_marks`, which keeps the table small; past `MAX_MARKS` the marks made longest ago are dropped (those documents fall back on the baseline).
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
- **A folder:** Mark Folder as Read, at any depth, offered only while it holds something unread (its dot). **Everything:** Mark All as Read, only in the menu of Unread in the Files sidebar. Few items on purpose: one per menu at most.
- Mark as Read by hand (`UnreadStore.markReadByHand`) also sees the open document's comments.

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

Opening a document that is unread shows what changed since the version the person last saw: its new or changed text highlighted in green on the page, and a note at the bottom of the window saying how many changes are highlighted and how many passages are gone, with Show Removed Text… listing them. Closing the note takes the highlights away; so does typing in the document (the marks would no longer be on the text they were about).

**Keeping the version last seen.** History thins its checkpoints (versions.ts), so the version the person saw would usually be gone. A save that replaces a version the person had seen (`sawVersion` in `seen.ts`: their mark is at it, or it is older than the baseline), when it is not the person's own, checkpoints it whatever the rules say, as `pinned` (migration 16). A pinned version is never thinned (`prune` leaves it) and goes last when the account needs room (`freeHistory`). It is let go of (back to the rules) once a newer version is seen (`/api/seen`'s `read`), and all of them by Mark All as Read. "Not the person's own": the app sends `mine=1` with what the person wrote (`saveDocument` / `saveChunked` from `library.ts`, unless `ownChange` says the AI chat or a script wrote it, and a room's upload while alone); the vault sync, the AI chat's writes, scripts and other accounts don't. So the person's typing never keeps a copy, and one outside change after another keeps only the one version they saw.

**Comparing.** `markOpenSeen` notes each document opened unread (its mark, or the baseline), and `compareWanted` (main.ts) waits until the open copy holds the account's newest version, finds the version seen (the one at the mark, or the newest before the baseline), downloads it (opening it if it is sealed: an encrypted document is compared on the device, unlocked) and sends it to the layout worker (`changedSince`). The worker reads it as it reads any file, and `changesSince` (`ops/src/changesSince.ts`) compares the two bodies by their text: paragraphs matched whole, then a changed stretch paired old with new while a pair shares at least half of its telling words (four letters or more), each pair compared word by word (punctuation its own word). It always has an answer, unlike `diffDocuments`, which must rebuild the new document exactly. The marks (`sinceMarks`) are drawn like an outside change's flash, but not faded (`SelectionUpdate.changes.still`).

**What is compared:** the person's own documents that are laid out as flowing text (Word, Markdown, and the other text formats). PDFs, pictures, workbooks, slides, drawings, plain text, audio and video only show as unread; so do documents shared with the person (their history is the owner's). A change only to formatting, pictures or comments has no text to show: the note says it changed, but not in its text.

## Moves in the vault folder

The vault follows a moved file as a rename when its bytes match exactly one file (`renameCloud`), keeping its id. When it can't (two files alike), the move is a delete and a new document. `syncVault` pairs a document it deleted with one it made from the same bytes in the same sync (`pairReplaced`, `SyncReport.replaced`), and the app marks the new one read if the old one was (`UnreadStore.carryOver`). A file moved *and* edited is new content, so showing it unread is right.

## Known limits

- An edit made with another editor (Obsidian, vim) on the vault folder looks exactly like an agent's, so it is unread too.
- A shared folder's documents (the folders shared with the person) and documents shared with them are marked by their `updatedAt` like any other, but `/api/changes` counts only the person's own documents: a change to someone else's shows at the next listing.
- What changed is shown for text only, and only for the person's own documents (see "What changed").
- A document marked unread by hand has no version to compare with: it opens with no highlights.

## Key files

| Path | Role |
| --- | --- |
| `server/src/seen.ts` | `/api/seen`, `/api/seen/comments` and `/api/changes`; tables `seen_marks`, `seen_baseline` and `seen_comments` (migration 15 in `schema.ts`) |
| `client/src/unread.ts` | `isUnreadVersion`, `foldersWithUnread`, `commentKey`, `commentSeen`, `UnreadStore` (load, look, mark, send, comments), `uploaded` and `wroteFromOutside` |
| `client/src/ui/filesPanel.ts` | the dots, Unread, Mark as Read / Unread, Mark Folder as Read, Mark All as Read |
| `client/src/ui/dashboard.ts` | the "New" badges and the same menu items |
| `client/src/desktop/vaultSync.ts` | `pairReplaced`, `SyncReport.replaced` |
| `server/src/versions.ts`, `server/src/documents.ts` | `pin`: the version last seen kept by an outside save; `mine=1` on the app's own saves |
| `ops/src/changesSince.ts` | the comparison: new text as ranges, gone text as passages |
| `client/src/ui/changedSinceNotice.ts` | the note and Show Removed Text… |
