# Recent

Recent lists the documents the person opened lately, newest first. It is pinned at the bottom of the Files sidebar, above Trash (and below Unread, when something is unread), and opening it shows the list in place of the tree, the way Unread and Trash do. File › Open Recent lists the same documents in the same order. With sync, every device of the account shares one list: a document opened on the laptop is at the top on the phone.

"Opened" means opened, not changed: a document only read moves to the top, and one that another person or an agent changed doesn't. (Unread is the list of what changed; see [unread.md](unread.md).)

## How it works

```
 the account (server/src/recent.ts)                   the app (client/src/recentDocs.ts, RecentDocs)
 recent_opens: doc_id -> opened_at (server clock) <-- POST /api/recent { opened: [{ id, age }], remove, clear }  (1 s after the first open)
                                                  --> GET  /api/recent                    (on sign-in, on focus after 30 s, and on opening Recent)
                                                       this browser: localStorage golem.recent.v1, one list per person (and one signed out)
```

- **What is noted** (`noteRecent` in `main.ts`, from `showSync`, which runs whenever what is open changes): each document opened in any pane, by every id it has (`local`, its copy in this browser; `cloud`, its document in the account, the person's own or one shared with them). A document is noted again only when it gains an id (first saved, or uploaded), keeping the time it was opened. Help and built-in pages, nothing open, a picture taken out of a document to edit and files that play in place are not noted.
- **One list per person in this browser.** `localStorage` keeps a list for each account and one for signed out, so someone signing in on a shared computer never sees another person's list. On signing in, what was opened signed out of the documents the account adopts (`adoptGuestDocuments`) joins the account's list (`RecentDocs.adoptGuest`).
- **The account's list.** Only with sync (`account !== null`, the person's own database): one row per document, only the id and when, never the name. A row only moves forward in time (`ON CONFLICT … WHERE excluded.opened_at > opened_at`), so two devices opening documents at once never lose each other's opens, and an old open sent late by a device that was offline changes nothing. A device sends how long ago it opened a document (`age`), not when, so its clock needn't agree with the server's; the answer's `now` puts the account's times back on the device's clock. 200 rows are kept, 100 listed.
- **Putting the two together** (`mergeAnswer`): the account's answer is the last word on the documents it keeps, so a document removed or cleared on another device goes here too. On top of it go what the account hasn't heard yet (opens, removals and a clear not sent) and what it can't keep (documents only in this browser). A document only in this browser that is uploaded later (`linkRecent`, on each library change) is sent then, at the time it was opened.
- **Sending** (`RecentDocs.flush`): one request at a time. What changes while one is on its way goes once it is answered, so a Clear Recent and an open made after it can never arrive out of order.
- **Shown** (`recentEntries` in `main.ts`): each item matched to the library by either id, the person's own documents first and then those shared with them (`library.shared`, as a `sharedEntry` row keyed `shared:<id>`), so a deleted document, or one that is no longer shared, simply isn't listed. At most 30. Documents in a folder shared with the person aren't in the library, so they aren't listed.
- **Forgotten** when a document is deleted for good (`deleteRecent`, from the trash's purge), so it no longer takes a place in the account's list. One only in the trash keeps its row, in case it is put back.
- Without sync (signed out, or signed in without a subscription) the list is this browser's only, and nothing is sent.

## In the sidebar

- Each row is a tree row (`FilesPanel.row`): the same icon, the open document marked, the same menu, Alt-click to open to the side. Where it is ("Folder/Sub") and when it was opened ("Opened: 5 minutes ago") are in its tooltip and `aria-description`, as Unread says where.
- A row's menu ends with Remove from Recent and Clear Recent; Recent's own menu has Open and Clear Recent; several picked rows get Remove from Recent too.
- A document shared with the person (`isSharedWithMe`) opens as it does from the Documents screen (`shared:<id>`), and its menu has only Open, Open to the Side, the unread marks and the Recent items: renaming, moving, deleting and sharing it are the owner's, and it can't be dragged into a folder.
- Escape or the back arrow goes back to the tree, with the keyboard on Recent.

## Key files

| Path | Role |
| --- | --- |
| `server/src/recent.ts` | `/api/recent`; table `recent_opens` (migration 18 in `schema.ts`) |
| `client/src/recentDocs.ts` | `noteOpen`, `mergeAnswer`, `pending`, `resolve` (pure, tested in `client/test/recentDocs.test.ts`) and `RecentDocs` (this browser's lists, load, flush) |
| `client/src/main.ts` | `noteRecent`, `linkRecent`, `recentEntries`; File › Open Recent (`saved`) |
| `client/src/ui/filesPanel.ts` | the Recent entry and list (`enterRecent`, `recentRows`) |
