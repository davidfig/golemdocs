# The connector for AI apps (MCP server)

`https://golemdocs.com/api/mcp` lets Claude's apps search, read and change a person's documents where there is no folder to open: on the web, on a phone, in a voice call. Built 2026-12-25, with writing added 2026-12-26 and finding, comparing and moving on 2027-01-01, and **off unless the server's `MCP_EMAILS` names the account**.

It revisits a decision. A larger version (reading and writing, for every subscriber) was built and dropped on 2026-10-26; the record is [below](#the-larger-version-not-pursued). What changed is the need: an AI in a voice call can use connectors and nothing else. What was kept from that decision: the [vault folder](architecture/desktop.md) stays the way in on a computer, and this stays as small as it can be. Opening it to other accounts would be a new decision (see [Before anyone else gets it](#before-anyone-else-gets-it)).

## How it works

```
 Claude's servers                              server/src/mcp/
 POST /api/mcp (no token) ------> 401          endpoint.ts   where to sign in is in the answer
 /.well-known/oauth-* ----------> addresses    oauth.ts      wellKnown
 POST /api/oauth/register ------> "claude"     oauth.ts      stores nothing
 the person's browser:
   /api/oauth/authorize --------> Allow?       oauth.ts, pages.ts   with their Golem Docs session
   --> claude.ai/api/mcp/auth_callback?code=
 POST /api/oauth/token ---------> tokens       grants.ts
 POST /api/mcp (Bearer) --------> tools        endpoint.ts -> tools.ts -> library.ts, search.ts, find.ts, compare.ts, text.ts, note.ts, write.ts, sections.ts, arrange.ts
```

- **Transport:** MCP over streamable HTTP, stateless, answering JSON (protocol 2025-11-25, 2025-06-18, 2025-03-26). No event stream: the server never sends anything on its own.
- **Tools:** `search_documents`, `read_document` (by characters or by lines), `read_documents`, `list_documents`; `find_text`, `find_documents` and `compare_versions` (see [Finding for certain](#finding-for-certain)); `edit_document`, `create_document` and `write_documents`, for notes, and `delete_document`, to the trash (see [Writing](#writing)); `create_folder`, `move_document` and `move_folder` (see [Folders and moving](#folders-and-moving)). None shares or deletes for good.
- **The app's own code:** Markdown is read, written and merged by `client/src/formats`, and places in the vault worked out by `client/src/desktop`, reached through `appFormats.js`, whose types are declared by hand in `appFormats.d.ts` (the client's own types reach into browser code). A change to one of those functions' signatures has to be made there too; the connector's tests run the real ones.
- **By hand, no dependency,** like the rest of sign-in ([AUTH.md](../server/AUTH.md)). `@golemdocs/pdf` (a workspace package) is new to the Worker, for reading PDFs.

## Who gets in

- `MCP_EMAILS`: comma-separated emails, compared with the account's *verified* emails (`hasVerifiedEmail`, as `ADMIN_EMAILS` is). Asked when Allow is pressed, when a code or refresh token is exchanged, and on **every** call, so taking an email off cuts it off at once, ends its connections and deletes its search text at its next request. Unset, every address here answers 404.
- **One client, one callback.** Registration gives everyone the same `client_id` and accepts only `https://claude.ai/api/mcp/auth_callback`, which Claude's web, desktop and phone apps all use. Nothing else can be sent a code. (`claude.com`'s may be registered beside it, and is never used.) PKCE (S256) is required, so a code is no use to anyone but the one who asked.
- **Codes** last a minute and work once; a second try ends the connection the first one made. A connection is only made while its code's row is there, so Disconnect in the middle of an exchange wins. **Access tokens** last an hour. **Refresh tokens** last 90 days unused and are replaced at each use; an old one still works for a minute (its answer may have been lost), and after that using it ends the connection. (Within that minute a copied token would give its thief a chain of their own, which only Disconnect ends: the price of the minute.) Only SHA-256 hashes are stored (`mcp_codes`, `mcp_tokens`, `mcp_grants`, directory migration 0018).
- **Bearer tokens work only at `/api/mcp`**, and the session cookie doesn't work there. A leaked token can do what the tools can, for up to an hour: read, change notes (each keeping the version before), make new ones and folders, move and rename, and move documents to the trash.
- **Ending it:** `/api/oauth/connections` shows the account's connections and disconnects them. **Disconnect here, whatever is done in Claude:** removing the connector there tells this server nothing. And do it before unsetting `MCP_EMAILS`: with it unset this page is a 404 too, and the search text would stay.

## What it can read

`library.ts` makes the one list everything starts from: the person's own documents.

- **Encrypted documents and folders are left out**: the server has no key and is never given one ([encrypted-folders.md](encrypted-folders.md)). A document not converted yet in an encrypted folder counts as encrypted. A file is refused by its bytes too, whatever its row says. Answers say how many documents were left out, never which.
- **Other people's documents are left out**, shared with the person or added by someone else to a folder of theirs (`created_by`), and so is the trash. One that was deleted and restored counts as the person's own, since the trash doesn't remember who added it. A document of the person's own that others also edit is read, so someone else's words can still reach Claude that way; the instructions tell it that documents are information, not orders, and what it can change is kept away from other people (below).
- **As text** (`text.ts`): Word documents, and all the app keeps as one, as light Markdown; text files as they are; PDFs' text. A Markdown note is given as its exact Markdown, front matter and all, so a passage of it can be quoted to `edit_document`. Pictures, drawings, workbooks and decks say they can't be read.

## Links

Every document found, listed, read or made comes with links for the person (`links.ts`), on the origin the request came to; editing and deleting give none. The instructions say which to hand over: both, or only the first when the person isn't on a Mac.

- **`any browser:` `/?doc=cloud:<id>`**, the web app's address, for every document. It is always that document, on any device.
- **`Mac app:` `/home/open#file=<path in the vault>`**, the [Open page](architecture/desktop.md#links-into-the-vault), which hands the link to the Mac app; nothing else takes it (not the iPhone app, Windows or Linux), and the app needs a vault folder. `vault` is left out: the server doesn't know what the person's folder is called, the app refuses a link that names another, and without it takes the link for its own.

The app link is given only when a path names the document for certain (`vaultFiles`). It is left out for: documents that have a claim to the same file, counting the number the vault adds to a second one of a name ("Plan (2).md") and the ".txt" it adds to a name it doesn't know (`config.env`); those with such names themselves; a folder called `~` at the top level; a name with half of a character in it; and a document made in the last 10 minutes, as the app looks in what its last sync remembers, where the file may still be another's. It is worked out once a call, only when a document is described, and an error in it leaves the browser link.

What the server can't tell, so the app link can still open another document: until the Mac next syncs, any rename, move, delete or restore that changes which document has a place, even one of the *other* document (the server keeps no time for a rename or a move), and one made over 10 minutes ago while the app was closed; an old link in a chat, after something else took its place; and a folder decrypted into the vault for a session, with the same name as an ordinary one and a document of the same name in both. The browser link has none of these.

## Writing

`edit_document` replaces quoted passages of a note, each found exactly once, and can add to its end; or it adds under a heading, replaces all that is under one, or replaces the whole note. `write_documents` does several of these, and new notes, in one call. `create_document` makes a new one in a folder that exists. Notes are `.md` and `.txt` files. Files of other kinds can only be saved whole ([below](#files-of-other-kinds)); scripts (`.ts`) can't be changed or made.

- **What was there before is kept.** The version before each change is kept first (`keepBefore` in `write.ts`), however recent the last one is, and if it can't be, the change is refused. The one from before a run of Claude's changes is *named* ("Before Claude's changes"), which exempts it from being thinned out with age. Within a run only the last 3 of Claude's own steps are kept, and room for a new one is made among those, so that a long run doesn't push the person's older versions out. `mcp_written` (directory) holds the version a run started from and the one Claude wrote last: while that is the newest, the run goes on. The newest 10 runs a document keep the name, so they never push out versions the person named (the limit is 100 in all). The person gets one back with File › Version History, which opens it as a new document.
- **The version that was read.** `read_document` gives a note's version (its `updatedAt`), and every change can name it: a note changed since is left alone. Replacing a section or the whole note has to, because nothing of the old text is quoted to show that it is known. Each answer gives the new version, for the next change.
- **Headings** (`sections.ts`) are found by the app's own reader (`markdownHeadings` in `client/src/formats/markdown.ts`), so a section never takes in more than the app shows under its heading; one in a list, a quote or a live block goes with what is around it. Every heading outside the part changed has to be where it was afterwards, or the change is refused. A name that fits more than one is refused, with their lines. Replacing a section takes the smaller headings in it along; adding under a heading goes before the next one of any level.
- **Several at once, all or none** (`writeAll`). Files have no transaction, so every change is first tried without saving; then each is saved, on the very version it was tried on; and if one fails all the same, those before it are put back from their kept versions (a new note goes to the trash), unless someone has changed them meanwhile; the answer says what became of each. A server that dies in the middle leaves the ones it had made, with their versions kept. At most 10 a call, as each takes over a dozen of the database requests all accounts share. Deleting several at once isn't offered, on purpose: text planted in a note could then empty a folder.
- **Saves that overlap or fail.** The app's save writes the file and then its row. The connector saves only over the very file it read (`madeFrom` in `handleDocuments`), so a save whose row hasn't changed yet is not written over. A file that isn't what is kept under its row's number is one caught in between (`isKept`): the connector waits for it, and finishes one that was cut short by saving the same file again. A save of its own that fails half way is made once more; if that fails too, Claude is told to read the note before trying again.
- **Deleting is to the trash only.** `delete_document` takes one document of any kind, by its id and its name (a mixed-up id is refused), and deletes it as the app does: it can be restored for 30 days, with its versions. It is refused when the subscription has ended, because restoring needs one. No tool reaches the trash, so it can't be emptied from here. As with any delete, what has been in the trash for over 30 days is purged then.
- **The same save as the app's.** A change goes through `handleDocuments` as a `PUT` with a `base`, so live editing by several people (423), a change made elsewhere (409, then tried again on the new text), encryption and the account's space are checked as for any other. An app that has the note open picks it up as a change from another device, and it shows as unread.
- **What the edit doesn't touch stays.** The edited Markdown is merged into the document as the desktop vault does it (`mergeMarkdownWdoc`), and the result is read back: if anything outside the changed paragraphs is different (a code block left open swallows what follows it, or the paragraphs between two edits changed), nothing is saved (`restKept`). On 1,162 real notes, merging without an edit changed none.
- **Nothing other people can see is changed, added to or deleted** (`othersSee`): a document or folder that is shared or has a public link, or is inside such a folder. Claude reads private documents in the same conversation, and words in any of them could try to talk it into copying one somewhere visible. This closes the ways out that this server has; the instructions also tell it to change only what the person asked for. What it can't rule out: a person sharing the folder later, another connector in the same conversation, or a shared document that already has a live block reading the private note ([live-blocks.md](live-blocks.md)), which the person's app copies changes into.

- **A new note is kept as the text it was given**, as an uploaded Markdown file is (`newNote`). Made into the app's own document at once it would lose what one can't hold: a code block's language, a line break alone, a comment (found in the trial of 2027-01-01; connectors up to 0.71.2 did so). Once the person changes the note in the app it becomes such a document, with its own text kept beside it ([formats](architecture/formats.md), *A Markdown file keeps its own words*), which is what the connector then reads and writes. As text, front matter with `kind: conversation` would open as a chat with turns nobody had, so it is refused. What other programs make of a note's text is not looked at: a note opened in Obsidian with a plugin that runs code blocks or templates (Dataview JS, Templater) would run one written here, as it would one typed by hand.

- **Nothing that acts.** The vault writes notes to disk, where an agent with a shell may be working. So files that agents, or the app's own chat, take instructions from can't be made or changed (`givesInstructions`: `CLAUDE.md`, `AGENTS.md`, `GEMINI.md`, `SKILL.md`, `Project.md` and the like), and neither can live blocks, the embeds that become them (`![[Budget.xlsx]]`) or script buttons, checked on the text as the app would read it back. A note that one of those files tells agents to read can still be changed.
- **Limits.** 60,000 characters a call, 150,000 a Markdown note, and 5,000 cells in its tables (a row is filled up to its header's width, so a 2 KB table could otherwise run the Worker out of memory), 500 separate lists, and long link references used over and over are refused too (`tooMuch`). A new name has at most 120 characters or 200 bytes and no invisible ones: the vault cuts longer names short, which could leave another extension.

## Files of other kinds

`save_file` (`files.ts`) saves a file that isn't a note: a new one by its path, or over one that is there by its id and version. It keeps the rules of [Writing](#writing): nothing other people can see, nothing encrypted, the version before kept first and named, and only over the version that was seen.

- **Small files.** A call carries text only, so a file comes as its text or in base64, at most 384 KB (`MAX_FILE`; the request's own limit, `MAX_BODY_BYTES`, leaves room for it, quotes and line ends escaped). Larger ones would need an address to upload to, which isn't built. The bytes are kept as they came, as an uploaded file's are; the answer gives their number, so that the model can tell whether all of them arrived.
- **A list of kinds** (`KINDS`), not everything: documents, pictures, sound, short video, data. Left out are those a computer or an agent may run or obey (programs, scripts, settings such as `package.json`, Office kinds with macros), and those the checks here can't see into (`.eml`, `.mht`, `.svgz`).
- **The bytes are what the name says** (`unfitFile`): by their first bytes, and for pictures in PNG, JPEG and GIF and for PDFs by their last ones too, which shows a file cut short; an Office file, an `.odt` or an `.epub` is a ZIP with its main part in it; the rest is text in UTF-8. PDFs with a live field (`/GolemLive`) are refused. A sealed file and the app's own kind (`.wdoc`) are refused whatever they are called.
- **No live blocks or script buttons**, which would copy from other documents or run something: looked for in text, and in every part of a ZIP whatever it is called (up to 8 MB unpacked), since which parts count is said inside the file. In a ZIP, letters written as numbers and entities of its own are refused, as no program writes them and they could hide one. Each check takes time in step with the size, because a Worker has little of it.
- **Everything it saves came from outside** (`documents.outside`, through `DocumentRoute.outside`), so a web page runs as somebody else's: it can read nothing until the person allows it or chooses Mark as Mine ([html-pages.md](html-pages.md)). That holds when it replaces a page of the person's own, or one they had marked. The mark is set before the new bytes go in, because a save writes the file before its row, and stays if they are refused after all. It goes along to the trash and back, and an older version brought back as a new document has it. Every kind is marked, notes included, since a file renamed to `.html` is a page too.

## Folders and moving

`arrange.ts`. All of it goes through the app's own requests (`handleFolders`, and `handleDocuments` as a `PATCH`), and keeps the rules of [Writing](#writing).

- **`create_folder`** makes what is missing of a path, one request a folder with `reuse`, so one the app makes at the same moment isn't doubled. `create_document` still needs a folder that is there: a mistyped path should fail rather than make a folder.
- **`move_document` and `move_folder`** move, rename, or both. Nothing is replaced and no two folders are put together: a name already there is refused, a document's for a folder and a folder's for a document too (`samePath`): in the vault they would be one path. A document keeps its extension, so a note can't become a script or a page.
- **Nothing other people can see** is moved or renamed, and nothing is put where they can see it. For a folder that includes what is in it: one with a shared folder, or a document with a link, somewhere inside stays where it is.
- **Nothing that acts by where it is or what it is called**: files agents take instructions from, scripts (`.ts`, `.js`) and the vault's top folder `Scripts`, and names and folders that start with a dot (`.claude`) can't be moved, renamed to or moved into. Nor is a folder with any of these in it, or files programs take their settings from (`package.json`, `tsconfig.json`, `opencode.json`, `mcp.json`, `settings.json`, `deno.json`, `biome.json`). Other files that could act on a computer (`run.sh`, a `Makefile`) go along with their folder; they aren't refused.
- **Encrypted folders** can't be named here (a clash with one only says that the name can't be used), so nothing goes in or out of one. One inside a folder that is moved goes along, and the answer counts its documents.
- **Links aren't changed.** The app writes links again for a move made in it (`client/src/linkUpdates.ts`). Here the same rules (`client/src/linkRename.ts`, through `brokenLinks`) say which links and live blocks no longer find what they did and how each would be written now, for the model to offer to correct: each as it stands in the note, and the new one escaped as that kind of link needs. A wiki link can't name a place with one of `# | [ ] ^` in its path, so an ordinary link is given for it, and for an embed it is said that there is none. Links in Word documents aren't looked for, and the answer says so.
- **A rename can feed a live block.** One that names a document that isn't there shows a private note once the note is given that name, in a shared document too, when the person's app next updates it.

There is no version of a move to go back to: undoing one is another move, and the answer gives the old path.

## Finding for certain

`search_documents` ranks loose matches and shows the best, so it can't show that something isn't there. `find.ts` can: `find_text` looks at every line (as `grep`) and `find_documents` at every name, date and size (as `find`), with a total count.

- **Every answer says what it didn't look at:** encrypted documents and what others added (as everywhere), documents whose newest text hasn't been read yet, those looked at only in part, and files with no text. Text from before a document's last change isn't used. Anything new that can leave something out has to say so too: an AI takes silence for "not there".
- **Line numbers** are of the text `read_document` gives, which takes `from_line` and `to_line`. So the kept search text holds a note's exact Markdown (`exact`). Other kinds are kept as their words only, and aren't numbered; a PDF's lines come with the page.
- **Patterns** are run by `pattern.ts`, not by JavaScript's `RegExp`, which can take time that doubles with each character. Its time is the line's length times the pattern's. It stops after a set amount of work (`MAX_COST`) and names the documents it didn't reach: work is counted because a Worker's clock stands still while it computes. About a second for 15 million characters.
- **Changed since:** only contents count. The server keeps no time for a rename or a move, and the answer says so.
- **`compare_versions`** compares the versions kept (`versions.ts`) as text, line by line (`lineDiff.ts`). Not every save is kept, so it says when the one it starts from is older than what was asked for. Versions kept while a document was encrypted are left out.

## Searching

One request to storage per document is too slow and too many, so the text of all of them is kept in one object, `<owner>/mcp-search.json`. A search first reads whatever changed since (for up to 8 seconds, then it answers, says what is missing, and carries on in the background). Measured on 1,479 real files: 10 MB kept, about 0.2 s a search in Node. Since 2027-01-01 notes are kept as their exact Markdown, which takes about 1.3 ms a note to work out instead of 0.1, once for each change. Limits: 200,000 characters a document, 20,000 for a PDF, files up to 10 MB, 16 million characters in all.

**It is a readable copy, so it goes when the text should:** deleted when a document is encrypted, when the trash is purged, and when the last connection ends. A search under way can't put it back, even if it fails or is killed: text is only written over the exact object that was there before the library and the connection were looked at (an empty one is made first if there is none), so any delete since then makes the write fail. Each has a random `nonce`, because R2's etag comes from the content. R2 takes about one write a second to one object, so writes are spaced (`pace`) and one it refuses is tried again. Anything new that must leave no readable text behind only has to delete `mcpSearchKey`. An older Worker doesn't know the object: after rolling back past this, delete it by hand.

## Files made to be too much

A Worker has 128 MB, and a file of 40 KB can inflate to gigabytes. So (`text.ts`): files are opened one at a time; no part of a ZIP is inflated if it says it is over 12 MB; a Word document with over 512 KB of XML, and any when searching, is read by its words and headings without building the model; a PDF gets a budget of bytes and tokens for each page and in all (`withinBudget` in `@golemdocs/pdf`; about 65 MB for a PDF that would inflate to 300 MB). A page cut short says so in the text `read_document` gives, and the PDF is loaded afresh for the next, because what ran out half way is remembered as damaged. Of 301 real PDFs, 13 lose part of a page when read and 5 some of what is searched.

As a last guard, a PDF or a file over 1 MB is noted in `mcp_reading` while it is read for searching, one at a time, after everything else has been kept. A note over two minutes old means the Worker died on it (a newer one is another search at work, which leaves the file to it); after three deaths the file is tried once a day, or when it changes, and searches say it could not be read.

## Turning it on

1. Apply the directory migration: `pnpm --filter @golemdocs/server cf:migrate`.
2. `pnpm exec wrangler secret put MCP_EMAILS --env=""` in `server/`, and deploy the Worker.
3. In Claude: Settings › Connectors › Add custom connector, `https://golemdocs.com/api/mcp`, then sign in and Allow.

**Trying it with nothing deployed:** `pnpm try:connector` runs it on sample documents (`scripts/try-connector.ts`). Something in front of the server can block Claude after sign-in: its later requests come as `Claude-User`, which Cloudflare's `trycloudflare.com` tunnels answer with 403. Claude then shows the connector as connected and can't load its tools. To check any address: `curl -i -X POST -A Claude-User https://<host>/api/mcp` should answer 401, from this server.

## Before anyone else gets it

The pages are in English only and written by the server; Disconnect is an address, not a place in the app. For other people it would need every language, a Connected Apps panel, limits on use, a changelog line, and the website's AI pages brought up to date.

---

## The larger version, not pursued

**Decided against (2026-10-26).** Phases 1 and 2 below were built and then taken out before release: the vault folder stays the only way an ai app reaches documents (see "AI is done outside the app" in AGENTS.md). The reasons: one way in keeps the privacy promise simple (an ai only sees files on the person's computer), an agent working on files has every tool it knows where MCP offers eight and a Markdown view of a Word file, and a hand-written OAuth server and MCP endpoint are a security surface and a moving protocol to keep up with, for phones and the web only. (The patch it was kept as is lost.) Two things it led to were kept: an open document picks up a save made elsewhere, and a conflict is merged when the two sides changed different paragraphs (see [Storage and sync](architecture/storage-and-sync.md)).

The original sketch: It gives subscribers' external ai apps (claude.ai, ChatGPT, Claude Desktop, on the web and on a phone) a way into their account's documents without a local folder. The [vault](architecture/desktop.md) stays the way in on a computer; this is the same idea where no folder exists.

### What it is

`https://golemdocs.com/mcp`, served by the same Worker as `/api/*` ([Server](architecture/server.md)). A person adds it once as a connector in their ai app.

- **Transport:** Streamable HTTP, stateless: `POST /mcp` carries JSON-RPC (`initialize`, `tools/list`, `tools/call`) and answers JSON. No SSE or session state, because the server never sends anything on its own. Hand-rolled (a few hundred lines); no `@modelcontextprotocol/sdk` dependency.
- **Who:** whoever `hasSync` lets through, the same gate as sync and sharing. It follows the `REQUIRE_SUBSCRIPTION` rollout switch, so while that is `"false"` everyone has it.

### Tools

Over the caller's own documents and the ones shared with them, always through `resolveAccess` (`editor` needed to change a shared one).

| Tool | Does | Notes |
| --- | --- | --- |
| `list_documents(folder?)` | id, name, format, folder path, `updatedAt`, size | reads the catalogue cache, so it is fast |
| `search(query)` | names, then content | the existing per-document `.idx` (`docIndex.ts`), stopped after N documents to bound the cost |
| `read_document(id)` | Word, ODT and text formats as Markdown; PDFs as extracted text (`@golemdocs/pdf`); pictures as image content | returns `version` (= `updatedAt`) |
| `edit_document(id, version, edits[{old, new}])` | find and replace inside the model | **the main write tool**: it keeps a Word document's formatting, which a whole Markdown round trip would flatten |
| `write_document(id, version, text)` | replaces the whole document | only documents edited as text (md, txt, csv...); Word documents use `edit_document` |
| `create_document(name, folder?, markdown, format?)` | new document | subject to the storage limit (`requireRoom`) |
| `move_document` / `delete_document` | rename or move; delete to the trash | never permanent: the trash keeps it 30 days |

Every write takes the same path as `PUT /api/documents/:id`: optimistic `?base=` (a stale `version` gives 409 and the ai reads again), `checkpoint` before the bytes are replaced (so every ai edit can be undone from version history), and `roomAllowsSave` / `roomSaved`. A desktop vault then downloads the change like any other change in the account.

### Sign-in: OAuth 2.1, per the MCP authorization spec

The Worker becomes the authorization server as well as the resource server. Hand-rolled like the existing sign-in (`providers.ts`), with no dependency:

- `/.well-known/oauth-protected-resource` (RFC 9728) and `/.well-known/oauth-authorization-server` (RFC 8414).
- `/oauth/register`: dynamic client registration (RFC 7591), which claude.ai uses; accept Client ID Metadata Documents too, which the newer spec prefers.
- `/oauth/authorize`: uses the session cookie (or the usual provider sign-in first), then a consent page ("Claude wants to read and edit your documents") built from `.wm-dialog` parts and `t()` strings. PKCE S256 required.
- `/oauth/token`: access tokens of about an hour and rotating refresh tokens. Only their SHA-256 is stored, as `session.ts` does for sessions, in a new directory migration (`oauth_clients`, `oauth_codes`, `oauth_tokens`).
- **Scopes:** `documents.read` and `documents.write`; a read-only connection is worth offering.
- **Bearer tokens work only on `/mcp`**, never on `/api/*`. Cookie auth and the origin check stay as they are, so a leaked token cannot reach billing or admin, and it dies when revoked.
- **Connected Apps** in the account panel: each client, when it was last used, and Revoke.

Cloudflare's `workers-oauth-provider` would do much of this, but it is a dependency, and the surface is small and close to what the server already does.

### What else has to change

- **Converters on the server.** The Worker has `@golemdocs/docx` and `@golemdocs/ops`, but the Markdown reader and writer (`client/src/formats/markdown.ts`, about 88 kB, with `markdownStyles.ts` and `plainText.ts`) live in the client. They move into a shared workspace package (moving between `@golemdocs/*` packages needs no approval). The client's chunks must not change: Markdown stays one lazy chunk.
- **Limits.** Conversion is capped (about 5 to 10 MB) to stay inside the Worker's CPU limit; a larger file gets a clear error that points to the vault.

### How it fits AGENTS.md

- **ai is done outside the app.** The server never calls a model; MCP is another way for an outside agent to reach the files, like the vault. Add a line to that section saying a remote MCP endpoint is allowed and never calls a model. Don't reuse the `assistant_usage` and `doc_index` tables left from the removed assistant.
- **Dependencies:** none.
- **Multiplayer:** an MCP call is just another session.
  - No room, or a room where someone is alone: it saves through the file as usual. An open editor sees "changed elsewhere", as it does after a vault sync.
  - A shared room is the only writer, so `PUT` gets 423. Phase 1 refuses with "being edited live, try again shortly"; phase 3 sends `edit_document` into the room as a transaction (which it maps onto well) instead.
  - Watch kinds (PDFs, pictures): read only over MCP.
- **Localization:** the consent page, Connected Apps and every error a person sees go through `t()` in every language. Tool names and descriptions are written for the model and stay English.
- **Consistent UI:** both new screens are built from the shared dialog parts.
- **Older shell:** no shell command changes.
- **Settings:** nothing new to sync; connected apps belong to the account, not to browser storage.
- **Phone apps:** nothing is bought or pointed to in our iOS app; a person connects from Claude's or ChatGPT's app.
- **Docs, changelog, marketing:** a new `docs/architecture/mcp.md` and updates to `server.md` and the Server row of this folder's README; a changelog line; a section on the ai page about connecting Claude or ChatGPT on the web or a phone, in every `client/home/locales/*.json`; a mention on the pricing page.
- **Tests:** `server/test` for the OAuth flow, refresh rotation and revocation, the scope gate and MCP dispatch against the harness; unit tests for `edit_document` matching; e2e specs for the consent page and Connected Apps.

### Phases

1. **Read only:** OAuth, Connected Apps, `list_documents`, `search`, `read_document`; the converters move to the shared package.
2. **Writes:** `create_document`, `edit_document`, `write_document` (text documents only), `move_document`, `delete_document`.
3. **Shared rooms:** edits to a document being shared live go through its room. Perhaps version tools (list and restore).

### Open questions

- **Account-wide search cost.** The per-user D1 is reached over the REST API and the index is per document. Is an account-level index needed, or is a bounded scan enough to start?
- **Prompt injection from shared documents.** Someone else's document can carry instructions for the reader's ai. Should shared documents be read only over MCP by default?
- **Matches across runs.** How does `edit_document` treat a match that spans runs with different formatting: refuse it, or take the first run's formatting?
