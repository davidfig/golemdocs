# Golem Docs documentation

Start with the [architecture overview](architecture.md): the goals, the packages, and how an edit travels from a keystroke to the screen and the server. Then read the detailed doc for the area you are working in. For setup, running locally and deploying, see the [root README](../README.md); for the rules every change follows, see [AGENTS.md](../AGENTS.md).

## Architecture

| Doc | Covers |
| --- | --- |
| [Overview and goals](architecture.md) | What the app is for, the package map, threads, life of an edit |
| [Rendering](architecture/rendering.md) | WebGL renderer, MSDF font atlases and font pages, camera, Page Grid, hit-testing |
| [Layout](architecture/layout.md) | Layout engine, incremental relayout, the layout worker and its messages |
| [Document model and editing](architecture/document-model.md) | Commands to operations, undo and redo, selection, clipboard, find and replace, the other editors |
| [Formats](architecture/formats.md) | `FormatHandler` registry, the `.wdoc` container, DOCX, ODT, PDF, Markdown, conversion loss, adding a format |
| [Storage and sync](architecture/storage-and-sync.md) | IndexedDB, local and cloud copies, ownership, the upload queue, offline behavior, settings sync |
| [Audio and video](architecture/media.md) | The player, waveform, captions, links to a moment, files over 50 MB played in place |
| [Desktop app](architecture/desktop.md) | The Tauri shell, the vault folder and how it syncs with the account |
| [Releasing the desktop app](architecture/desktop-release.md) | Installer builds on a tag, Apple signing and notarization, what is not done yet |
| [Server](architecture/server.md) | Worker routing, sign-in, D1 and R2 layout, sharing, billing, search, environments |
| [Collaboration](architecture/collaboration.md) | Rooms, the central log, handoff and settle, one gateway and one transport |
| [Accessibility](architecture/accessibility.md) | Screen readers and the canvas: the textarea mirror, the reading layer, contrast and motion |
| [UI](architecture/ui.md) | App shell, actions and commands, shared components, spelling, the home site |
| [Build and testing](architecture/build-and-testing.md) | Workspace, lazy chunks, unit and e2e tests, CI, deploy, release |
| [DrawingML shapes](architecture/drawingml.md) | The shapes, pictures and text boxes slides and sheets share: reading by local name, drawing (`ShapeBuilder`), writing, the object and text editor (`ShapeEditor`), the shape picker |
| [Automation API](architecture/automation.md) | `window.golem`: how agents and tests run commands and read the document, selection and dialogs |
| [Embeddable viewer](architecture/viewer.md) | The read-only viewer: in other apps (satchel.email) and for documents shared view-only; its API and messages, build, font set, running it sandboxed |

## Feature and subsystem docs

| Doc | Covers |
| --- | --- |
| [track-changes.md](track-changes.md) | Changes shown in the document itself: removed text drawn where it was, accepting and rejecting changes; the plan for Track Changes in Word files |
| [recent.md](recent.md) | Recent: the documents opened lately, kept in this browser and, with sync, in the account so every device shares one list |
| [unread.md](unread.md) | Unread documents: what changed since the person last looked, kept in the account so every device agrees; what counts as the person's own |
| [history.md](history.md) | Version history (this browser's and the account's), the shared retention rules, and the trash |
| [chunked-storage.md](chunked-storage.md) | Content-defined chunking and delta uploads for files of 2 MiB or more |
| [edit-journal.md](edit-journal.md) | Keeping the edits made since the last save through a reload, a closed tab or a crash |
| [undo-history.md](undo-history.md) | Undo and Redo after a reload: each document's undo steps kept on the device with its saved copy |
| [text-files.md](text-files.md) | The large text and log editor (50 MB files): design, status and measurements |
| [pdf-editing.md](pdf-editing.md) | Fill In and Edit PDF modes |
| [spreadsheets.md](spreadsheets.md) | Plan for `.xlsx`: column-major model, memory-image cache, formula engine, hashed tile pyramid zoomable to under 1% |
| [media.md](media.md) | The plan behind the audio and video viewers |
| [audio-editing.md](audio-editing.md) | Editing one audio file: the decisions, the limits, what could come next |
| [slides.md](slides.md) | Slides (`.pptx`), built on its branch; the plan for the rest: own model with master/layout inheritance, reusing the vector editor, document text layout and sheet charts; presenting |
| [live-blocks.md](live-blocks.md) | Plan: computed blocks kept up to date across the vault, in every document type: sources, hosts, the vault graph, where updates run |
| [ai-chat.md](ai-chat.md) | The AI chat, laid out like claude.ai: conversations as Markdown files, models reached through the desktop shell (Anthropic or OpenAI-compatible, local or cloud), keys in the Keychain; milestones M1–M5 |
| [ai-relay.md](ai-relay.md) | The AI relay: the website's chat uses the models of one of the person's computers, through a per-account Durable Object that only routes; keys stay on the computer |
| [panes.md](panes.md) | Plan: a pane system (any number of resizable, movable panes holding documents, chats, Files, Pages, Comments, Search) and several documents open at once, in six stages |
| [html-pages.md](html-pages.md) | Plan: HTML pages that run in the app in a sandbox, embed parts of other documents by live-block addresses, and can be shared; own and foreign pages and what each may do |
| [panes.md](panes.md) | The pane system: splits, tabbed groups, moving and resizing panes, pane kinds; stage 1 built, then several documents at once in stages |
| [panes-stage-2.md](panes-stage-2.md) | Stage 2 of the panes: what `main.ts` holds per document, per view and for the app, and the steps that move it into a `DocumentSession` |
| [panes-stage-3.md](panes-stage-3.md) | Stage 3 of the panes: a second document pane beside the first, for reading; the worker's documents by number, drawing in a pane's rectangle, the active document |
| [panes-stage-4.md](panes-stage-4.md) | Stage 4 of the panes: two documents, each editable; the canvas and pointers per pane, editors per pane, the active document, opening and saving per pane |
| [folder-sharing.md](folder-sharing.md) | Plan: sharing a folder to view or edit, by email or public link, with links working inside it and copies in the recipient's vault |
| [encrypted-folders.md](encrypted-folders.md) | Encrypting documents and folders you have: sealed in the browser with per-item keys, synced as blobs, unlocked per session with a key the person keeps |
| [localization.md](localization.md) | Strings, languages, spelling dictionaries, adding a language |
| [../server/AUTH.md](../server/AUTH.md) | Sign-in provider setup |
| [self-hosting.md](self-hosting.md) | Running your own server on your own Cloudflare account: setup, settings (`SINGLE_DATABASE`, `ALLOWED_EMAILS`, `LINK_*`), updates, limits |

## Package READMEs

[docx](../docx/README.md), [ops](../ops/README.md), [pdf](../pdf/README.md), [script](../script/README.md). `layout`, `editor` and `odt` have none yet; their architecture docs above stand in.

## Status and ongoing work

| Doc | What it tracks |
| --- | --- |
| [actions-status.md](actions-status.md) | Which menu and toolbar actions work, and what is still disabled |
| [mcp-server.md](mcp-server.md) | The connector Claude uses to search and read documents, and change notes, where there is no vault folder (off unless `MCP_EMAILS` is set), and the larger version that was not pursued |
| [open-source-readiness.md](open-source-readiness.md) | The open-source audit and the licensing decision (AGPL app, MIT libraries, CLA) |
| [../CHANGELOG.md](../CHANGELOG.md) | Released and unreleased user-visible changes; the `Unreleased` heading is the current work log |

Known loose ends, as of 2026-10-05:

- Large text files: opening a filter's matches as a document is not done, and a Windows-1252 file is saved as UTF-8 ([text-files.md](text-files.md)).
- Shared PDFs, pictures and drawings resolve conflicts per object (last writer wins), and page moves in a shared PDF are not available.
- `.doc` (Word 97) imports but does not export.
- The subscription gate is built but off (`REQUIRE_SUBSCRIPTION` is `"false"` in `server/wrangler.jsonc`).
- `main.ts` (about 4,600 lines) and `layoutWorker.ts` (about 2,800 lines) are large and hold much of the app's wiring.

Docs that disagree with the code:

- `ops/README.md` still describes the removed dev-server and SharedWorker rooms.
- The comment in `server/wrangler.jsonc` says cloud documents are off in the `local` environment; they work there.

## Keeping these docs current

Each architecture doc lists its key files, so a change that moves or renames one should update that table. When you finish a piece of work, update the matching status doc or the changelog rather than adding a new note.
