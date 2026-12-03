# AI chat

Plan agreed 2026-11-28, M1 being built on its branch. Golem Docs gets a chat that looks and works like claude.ai. The model runs
outside the app (a cloud API, or a local runtime such as Jan or Ollama); Golem Docs owns the conversation and its context. The full
plan, its reasons and the decisions behind it are kept in the owner's notes ("Local Brain Sync - Plan"); this doc is how the app does it.

## Rules

- **The model runs outside the app.** Golem Docs never runs, bundles or installs a model or a runtime. It calls an endpoint the person
  sets up: Anthropic's Messages API, or any OpenAI-compatible `/v1/chat/completions` (Ollama, Jan, LM Studio, `llama-server`, other
  clouds). For a model on this computer it guides the person to Ollama and asks Ollama to download one (see *A model on this
  computer*); Ollama does the downloading and running.
- **Every model call goes through the native shell** (`desktop/src-tauri/src/llm.rs`). WebKit refuses requests from golemdocs.com to
  `localhost`, so the page can't reach local runtimes, and an API key must never be readable by page code. The shell keeps each
  provider's key in the system Keychain, bound to that provider's address: the page can name a provider, never read its key or send it
  somewhere else.
- **A conversation is a Markdown document**, and the computer that runs it is the only one that writes it. Nothing about it is special
  to storage or sync: it is kept, synced, versioned and encrypted like any other note.
- **Off until released.** Everything here is behind the "AI chat" switch in Admin › Debug (`ai` in `client/src/debug.ts`, kept in this
  browser only), so it can be on main and used for a while before anyone else sees it. `client/src/chat/enabled.ts` is the one check
  (`aiBridge`, `aiOn`, `aiShell` for what only the desktop app has): the menus, the chat panes, Options › AI, File › New Project, chats shown as chats in Files and on the Documents
  screen all go through it, never `llmBridge` directly. With it off a chat's file opens as the Markdown it is. The e2e specs in
  `e2e/chat/` turn it on. Its What's New lines wait in *What's New, when it ships* below, not in `CHANGELOG.md`, which everyone sees.
- **On the website, through the relay.** A browser can't reach a shell, so signed in, its chat uses the models of one of the person's
  computers that lends them, through a per-account relay ([ai-relay.md](ai-relay.md)): the chat runs in the browser as it does in the
  app, and only the model calls go to the computer. Signed out, a browser has no AI. The desktop app, signed in, lists the models
  the account's other computers lend after its own.

## The conversation file

```markdown
---
kind: conversation
provider: anthropic
model: claude-sonnet-5-5
created: 2026-11-28T14:05:00-08:00
tokens_in: 1834
tokens_out: 412
---

## David

How does compaction work?

## claude-sonnet-5-5

The file is the record; the prompt is rebuilt from it each turn.
```

- `kind: conversation` is what makes a Markdown file open as a chat. Any other Markdown file opens as a document.
- **Chats live anywhere.** A chat is known by its contents, not its folder, so one can be filed beside the documents it is about
  (which is what later milestones draw context from). Each save of a `.md` records whether it is a conversation
  (`SavedInfo.conversation`, from `isConversationFile` in `chat/conversation.ts`, which reads only the start of the file); copies saved
  before that was kept are read once (`checkConversations` in `main.ts`). The chat list, and how a file is shown, follow that flag.
- **Shown as chats.** In the Files sidebar and on the Documents screen, a chat has a speech-bubble icon (`chat` in `ui/fileIcons.ts`),
  its name without `.md`, and "(chat)" for screen readers (`isChat` on the library host). Its right-click menu adds **Open as
  Document**, which opens it as Markdown instead of in the panel, for the rest of the session (`asDocumentIds` in `main.ts`).
- Each turn is a level-2 heading naming who spoke (the person's name, or the model), then the turn's Markdown. A reply's own headings
  are written one level down (`###` and below), so a turn is always found by its `##`.
- New chats start in `AI/Conversations/`, named after the first message; they can be moved anywhere and stay chats. After the first
  reply the model is asked for a short title (`TITLE_REQUEST`, cleaned by `titleFromReply` in `conversation.ts`: reasoning, quotes,
  "Title:" and full stops dropped), and the file is renamed to it unless the person has renamed it meanwhile. A failed request changes
  nothing.
- **Renaming:** Rename heads the panel's drop-down, and double-click or F2 on the chat's name does the same: the name becomes a field
  in the header (Enter or leaving it renames the file, Escape cancels). The file is never renamed over another in its folder.
- Parsed and written by `client/src/chat/conversation.ts` (pure, tested).
- **Kept as text.** The chat panel saves the file's Markdown itself (`storeVaultDocument`, apart from the open document), as an uploaded Markdown file is kept, never as a `.wdoc`; the vault
  codec keeps a conversation as its Markdown both ways (`fromVaultFile`), so a file an agent appended to on disk stays a conversation.
  Only a Markdown file kept as text opens as a chat: one opened as a document (and saved as one) stays a document.

## Pieces

| Piece | File | What it does |
| --- | --- | --- |
| Shell commands | `desktop/src-tauri/src/llm.rs` | Providers (kept in the app's config folder), keys (Keychain), streaming requests (`reqwest`, a Tauri `Channel` per request), cancelling, listing models |
| Bridge | `client/src/desktop/bridge.ts` (`llmBridge`, its `ollama`) | Typed calls; a shell without these commands is "too old" |
| Ollama commands | `desktop/src-tauri/src/llm.rs` (`ollama_status`, `ollama_request`, `ollama_pull`, `ollama_open_download`) | Whether Ollama is installed and running and the computer's memory; Ollama's own API on `localhost:11434` only, and only `version`, `tags`, `ps`, `show`, `create`; a download streamed through a `Channel` and stopped by `llm_cancel`; Ollama's download page in the browser |
| Fetching pages | `desktop/src-tauri/src/web.rs` (`web_fetch`) | The chat's `web_fetch`: `http`/`https` to public addresses only (each address checked, the connection pinned to the checked ones, every redirect checked again; never this computer or the local network), no cookies or sign-ins, 20 MB, 5 redirects, 30 seconds, stopped by `llm_cancel`; the bytes back as base64 |
| Reading pages | `client/src/chat/webPage.ts`, `readablePage` in `client/src/formats/html.ts` | A fetched page's reading matter as Markdown: its `<main>`, else its longest `<article>`, else its body, without menus, the site's header and footer, sidebars, forms, scripts, cookie notices and share buttons, links made whole; other text decoded by its charset; anything else (a PDF, a picture) is a file to save |
| Local models | `client/src/chat/localModels.ts` | The models offered, the one recommended for the memory, the context window, Golem's copy's name, reading Ollama's answers and download progress; pure, tested |
| Local setup | `client/src/ui/localModelSetup.ts` | The guided setup, shown in Add a Model under "On This Computer" |
| Providers | `client/src/chat/providers.ts` | Builds each API's request body (tools, tool calls and results included) and reads its stream (text deltas, tool calls, token counts, stop reason); pure, tested |
| Tools | `client/src/chat/tools.ts` | The model's tools, run against a `ToolHost` (the vault as `chat/host.ts` gives it), the approval preview, projects' system prompt, the tool lines in the file; pure, tested |
| Conversation | `client/src/chat/conversation.ts` | Parses and writes the file; pure, tested |
| Markdown in replies | `client/src/chat/markdown.ts` | A small, escaping Markdown-to-DOM renderer for replies (paragraphs, headings, lists, quotes, code, emphasis, links); pure, tested |
| Chat panel | `client/src/chat/view.ts`, `entry.ts` | The claude.ai-style panel (`ChatController`, one per chat pane), its own lazily loaded chunk with `chat.css`. What the panels share is module-level there: the models (`Models`, read once for all), the panels (`panels`) and the chats with a reply still coming (`live`) |
| Chat list | `client/src/chat/list.ts`, `list.css` | The chats, newest first, the one in the chat pane last used marked: the Chats pane. Small and loaded with the pane kinds, styles included |
| Panes | `client/src/chat/mount.ts` | The Chat pane kind (`chat`, any number) and the Chats pane (`chats`, one): makes a `ChatController` for each chat pane, keeps which chat each shows in the layout, knows the chat pane last used, and opens chats for Window › Chat, Chats and New Chat Pane, File › New Chat, the Chats pane and a conversation opened from the vault |
| Options › AI | `client/src/ui/aiOptions.ts` (a tab of `optionsDialog.ts`, desktop only) | The models set up, each with Edit… and Remove (which asks first: the model's key leaves the keychain with it), and Add a Model…. Adding or changing one is a dialog of its own over Options: on this computer (the local setup), Anthropic with a key, or another server's OpenAI-compatible address with an optional key |
| Host | `client/src/chat/host.ts` (`chatHost`, `ChatDocument`) | What the panel is given of the app: reads and saves chats in the vault, gives the tools the vault (`vaultText`, `editVaultText`), finds a chat's project, and reaches the open document only through `ChatDocument` (its kind, text, selection, and for a formatted document its outline, select, paste and delete; for a text file, Replace), so nothing else of the chat knows which editor shows it |
| Wiring | `client/src/main.ts` (`openChatDocument`, `chatHost`, `chatPane`, `openConversation`) | Builds the `ChatDocument` from the editor that is showing, hands `chatHost` the library, opens a conversation file in the panel (leaving the document open), File › New Chat, Window › Chat, Chats and New Chat Pane (`newChat`, `toggleChat`, `toggleChats`, `newChatPane` in `chromeHost.ts`), `window.chatView.state()` (the chat pane last used), `.states()` (every chat pane) and `.file()` |

## The panel

A chat is a pane ([panes.md](panes.md)), the Chat kind, first shown on the right of the document, so a chat and a document are
read side by side. Like any pane it can be moved, stacked as a tab, sized by its divider (pointer or arrow keys) and reached with F6,
and the layout keeps it from one start to the next. Where the app has no AI (a browser signed out), a kept chat pane is dormant and
takes no room.

- **Several chat panes**, each showing one chat, and **a chat in one pane at most**: opening a chat already shown brings its pane
  forward instead (two panes writing one file would undo each other). Each pane's tab is its chat's name, and the layout keeps which
  chat each pane shows (its state, `{ key }`), so a restart shows them again.
- **The chat pane last used** (pressed or typed in, or opened last) is where chats open: File › New Chat starts one there, and the
  Chats pane and a conversation opened from the vault show theirs there. Window › New Chat Pane starts a chat in a new pane beside it.
- **Window › Chat** (⌘⇧K) shows and hides the chat pane last used; with none, it makes one showing the chat the last one closed on.
  Its header's close button closes a pane. A pane closed while a reply is still coming lets it go on and be saved; showing its chat
  again, in any pane, picks it up.
- **The Chats pane** (Window › Chats, or All Chats in a chat's drop-down) lists every chat, wherever it is in the vault, newest first,
  the one in the chat pane last used marked, with New Chat in its header. Picking a chat opens it where chats open; with ⌥ (Alt),
  Alt+Enter, or Open in New Pane from its menu (a right-click, or the menu key), in a new pane beside it. It is first placed left of
  the chat pane.
- **The models are read once** for all the panes (`Models` in `view.ts`), and again when Options › AI changes them.

Laid out like claude.ai:

- **Header:** the chat's name, which drops down the chat's actions (Rename, Continue in New Chat, All Chats), then New Chat.
- **The conversation:** the person's turns in rounded bubbles, the model's replies as plain text set in the app's fonts, rendered from
  Markdown. Each reply has Copy, and the last one has Retry.
- **Bottom, the composer:** a box that grows with its text, Enter to send and Shift+Enter for a new line, the model to use, and Send
  (Stop while a reply streams). An empty chat shows the composer in the middle of the panel under a greeting, as claude.ai does.
- **Several at once:** a reply keeps streaming, and is saved, when another chat is shown in its pane or the pane is closed; showing
  its chat again, in any pane, picks it up.
- **Without a model** it says so and offers Options › AI. **In a browser** it says no computer is lending its models, with no button
  (they are set up on the computer); signed out, the chat isn't offered.

Keyboard and screen readers: each panel (`complementary`, named for its chat: "Chat: {name}") is one F6 stop, landing in the
composer; the conversation is a `log` region, and a finished reply is announced. The drop-down (a group, "Chat actions") takes the
keyboard when it opens, Up and Down go through it, and it closes with Escape or a press elsewhere. The Chats pane is an F6 stop of its
own (a `navigation`, "Chats"), with Up and Down through the chats. Every control is one of the shared ones (`wm-button`,
`iconButton`, `choiceButton`, `wm-input`, `showPopupMenu`).

## Sending a turn

1. The person's turn is added to the conversation and the file is saved (and named, if it's the first).
2. The request is built from the conversation: every turn, or, once the chat has been summarised, its notes and the person's earlier
   messages (as the system prompt) and the turns after them. If that would not fit the model's context window, the older turns are summarised first (see
   *Long chats*).
3. `llm_stream` runs it through the shell; each streamed event comes back on the request's channel and is parsed by `providers.ts`.
4. If the model called tools, each is run (see *Tools*), their results are sent back with the request so far, and the model is asked
   again, until it answers without calling one.
5. The reply grows on screen as it arrives, at most once a frame: what is settled (up to the last paragraph nothing still to come
   can change, `settledLength` in `markdown.ts`) is drawn once and kept, and only the text after it is drawn again. When it ends (or is stopped), it is written to the file once, with the token counts added
   to the front matter, and saved.

What a request holds, in order, so that what changes least comes first (a local server reuses its work on a request's unchanged
start, and Anthropic's API is asked to cache it, `cache_control`): the system prompt (what the model can do, the project's
instructions, the summary of earlier messages), the conversation, then the open document, put before the newest of the person's
messages.

A failure shows under the conversation with Retry; nothing half-written is saved unless the person stopped it, which keeps what came.

## The open document

The model sees what the person is working on: the document open beside the chat, and the text selected in it. Both show as quiet
toggles in the bar under the message box, beside the model ("Sent with your message", `showAttached`): a click leaves one out (it
stays there struck through, `aria-pressed="false"`) and another click sends it again. They are never hidden while they go along:
with a cloud model, the document's text leaves the computer with every message.

- **The document** goes with every request, as it stands at that moment, before the newest message (`documentSystem` in
  `chat/context.ts`, `withDocument` in `chat/view.ts`): its name, and its contents as Markdown (a word-processing document), its text (a text file, a deck), or its
  name alone (a workbook, a picture, audio, a page). It gets at most half the request's room (`documentBudget`) and is cut there,
  with a note that the rest was left out; summarising long chats keeps room for it (`planCompaction`'s `extra`). It is never kept in
  the chat's file. Left out, it stays out until another document is open.
- **The selection** goes with the next message only: it is quoted at the start of the person's turn as a Markdown quote
  (`withSelection`, at most a quarter of the room), and the file keeps it so, so a later reading of the chat still knows what "this"
  meant. The panel shows the quote apart, above the message (`splitSelection`). Left out, it stays out until the selection changes.
- The host gives the panel both (`document()`, cheap, read when the panel is used and every second while it shows; and
  `documentText()`, read when a request is sent), from the word-processing document's selection, or the text editor's.

## Projects

A project is a folder with a `Project.md` in it. Its text (without its front matter) is the project's instructions, sent in the system
prompt of every request of every chat in that folder or below it, read afresh each time, so an edit to it counts from the next message.
It works like a `CLAUDE.md`, so Claude Code and Golem Docs can share one.

- **New Project.** File › New Project (and New Project in the Files sidebar's right-click menus) asks nothing: it makes a folder named
  New Project (New Project 2… when taken) where New Folder would (`FilesPanel.newProjectHere`), writes its Project.md, and puts the
  folder's name up to be changed. The Project.md is a copy of `AI/Project Template.md` when the vault has one (front matter and
  all), else a short built-in one (`chat.project.template`, which tells the person what to write and to keep the project's notes
  in its folder: `fillProject` in `main.ts`). Offered where chats are (the desktop app). The documents in the folder are the
  project's memory: there is no other store.

- **Linked notes.** The first 12 notes its `[[links]]` name (`PROJECT_NOTES`; each once, embeds left out) go with it, each in a
  `<note path="…">` (`projectPrompt` and `projectSystem` in `tools.ts`); every other note it links to is named, so the model knows it
  is there and can read it with `read_document` when it is relevant. Link order is priority. The project takes at most half of the
  open document's share of the room: the instructions up to a quarter, the notes the rest, each cut to fit; notes with no room left
  are named with the others.
- **Search.** In a project, `search_vault` puts the project's own documents first (`projectTools`), for helpers too.
- **Model.** `model:` in the front matter (and `provider:`, an id or a label, to pick among several) names the model a new chat in the
  project starts with: its exact id, else the only one it begins (`projectModel`). It applies until the chat's first message, and
  not once a model is picked in the chat. Front matter is read once per project and forgotten when the vault changes.
  When it names none of the models set up (or reachable), the chat's note under the message box says so until the chat begins or a
  model is picked (`projectMissing` in `view.ts`), with Set Up a Model…: otherwise a misspelt name would go unnoticed.
- **Nested projects stack**, as `CLAUDE.md` files do: a project inside another (`ChatProject.outer`, found by `projectIn`) is sent
  the outer Project.md files' instructions first, each in a `<project folder="…">`, then its own, with "where they differ, the inner
  one's apply". Its own come first for the room (the outer ones share what is left of the quarter, nearest first), and so do its
  links. `model:` is the nearest one that names one (`projectNamesModel` in `view.ts`). The chat still belongs to, and is saved in,
  the innermost project.
- A chat's project is the nearest folder, from the chat's file up, that holds a `Project.md` (`projectIn` in `chat/host.ts`). A chat not
  yet saved takes the open document's project, or the project it was begun in, and its file is made in `<project>/Conversations/`
  instead of `AI/Conversations/`.
- **The Chats pane** groups the chats by project (`groupChats` in `list.ts`): the group with the newest chat first, then the projects
  with no chat yet, by name; the chats in no project are "Other chats" (just "Recents" when there are no projects). Each project's
  heading has New Chat in that project (`ChatPane.newChat(project)`, which moves an empty chat shown there).
- The bar under the message box shows it ("Project: <name>"); it can't be left out, since it is where the chat is. Moving the chat
  out of the folder takes it out of the project.

## Tools

The model can look in the vault and, when the person allows it, change it (`tools.ts`). Tools are offered in each request (Anthropic's
`tools`, OpenAI-compatible `tools` of type `function`); the calls come back in the stream and run in the page, through what the app
already does. Small models choose worse from a long list, so a model with a window under `ALL_TOOLS_WINDOW` (32k tokens) is offered
the eight of `CORE_TOOLS` (all but `find_files` and `links`), and a larger one all of them (`chatTools`).

| Tool | What it does | Through |
| --- | --- | --- |
| `list_folder` | A folder's folders and documents, with the dates they changed; with `depth` (up to 6), the folders inside as an indented tree | the library |
| `find_files` | Documents and folders by a part of the name or a `*`/`?` pattern (`namePattern`), anywhere or under a folder | the library |
| `read_document` | A document as Markdown or text: the open one as it stands, any other as saved. `from` and `to` read a stretch of lines; one cut short says the line to go on from (`readLines`) | the worker's `convert`, the text editor, or the stored bytes (`vaultText`) |
| `search_vault` | By words (the default): the best matches for words or #tags, with the text around each. By `phrase` or `regex`: every matching line, as `path:line: text`, case ignored, at most 100 lines and 3,000 documents read (`grep`). A regex reads only notes and text files (`VaultDocument.plain`); a phrase also reads the formatted documents the index finds its words in. `folder` and `files` narrow all three | the search index (`SearchLibrary`); for a phrase or regex, each document's text, as `read_document` has it, so its line numbers agree |
| `links` | The documents a document links to (`[[…]]` and Markdown links to `.md`, `linkTargets`, read from its text) and those that link to it | its text; the search index's links (`SearchLibrary.links`) for the others, so a document not indexed yet is missing |
| `read_chat` | A chat's messages word for word, numbered from 1 (notes on earlier messages are not numbered), without their tool lines, as many as fit the result's budget, then where to go on ("Call read_chat again with from 9"). Without a chat, this chat, and by default its messages before the latest notes, the ones the model has only as notes; another chat by its name (exactly, or a part only one chat has; else the newest are offered) and all of it. Not offered to helpers | `readChat`, `findChat` in `tools.ts` (pure, tested); the chat as a panel or a reply still coming holds it, else its file (`readChatByModel`) |
| `create_note` | A new Markdown note (its folders too), never over a document | `storeVaultDocument` |
| `edit_document` | Replaces a passage (`find`, `replace`), or several of one document at once (`edits`, up to `MAX_EDITS`, 20), each found exactly once and none overlapping another: all are made, or none | Every passage is found before any is changed (`editsOf` in `tools.ts`; `editText` and `locatePassages` in `chat/docEdit.ts`). In the open formatted document: each passage (quoted as Markdown) found among its paragraphs, even across several (`locatePassage`), selected, and the replacement's Markdown pasted over it as HTML (`markdownHtml`), so lists and bold come through; the last passage first, so the places found for the others still hold, and Undo takes back one passage a step. In the text editor: its Replace (several as one replacement of the whole text, one Undo). Otherwise a new version of a text file kept as text |
| `move_note` | Moves and/or renames a document or folder to `to` (a whole path; into a folder keeping its name when `to` ends in `/` or is one; a document's extension kept when `to` has none, `moveTarget`). Never over another, never a folder into itself; the folders on the way are made | `ChatApp.places.move` in `main.ts`: `moveEntries`, then `renameListed`, or `updateFolder`, as the Files sidebar does, so folderOps' link keeper writes the links to it again in the background. Into or out of an encrypted folder is refused (the person is asked about keys there), and a vault-only file is the file manager's |
| `delete_note` | Sends a document, or a folder with everything in it, to Trash (the account's, kept 30 days, or this browser's) | `ChatApp.places.trash`: `deleteListed`, and `removeFolderTree` for a folder, as Files' Delete |
| `web_fetch` | A web page as Markdown, without the site around it, a stretch at a time (`from`, as `read_document`); or, with `save_to`, saved in the vault: a page as a Markdown note headed with where it came from, a file (a PDF, a picture) as it is, never over a document (" 2" is added). Larger windows only | `LlmBridge.fetch` (the shell's `web_fetch`), `pageText`, `webAnswer` and `savePath` in `tools.ts`, `ToolHost.save` |
| `delegate` | A helper: the same model, a fresh context and the reading tools, giving back only its answer | the same loop (`runHelper`) |
| `rename_chat` | Renames the chat at once (not asked about: the chat is the model's own, and its name is easily changed back) | `ChatHost.rename`, as the header's Rename (`renameByModel`) |

- **Asking first.** `create_note` and `edit_document` don't run unasked: the reply shows a card ("Make the note …?", "Change …?") with
  what it would make, or what goes and what comes (each passage of an edit of several under "Passage 1 of 3"), and Don't Allow, Allow for This Chat and Allow, the keyboard on Allow. Escape, and
  Stop, are no. A no goes back to the model as declined. A formatted document that isn't open isn't changed (its Markdown is not the
  document): the model is told to ask the person to open it. A move's card ("Move … to …?", "Rename … to …?") names the documents
  whose links will follow it, and a delete's ("Move … to Trash?") how many documents a folder holds, that Trash can restore it, and
  the documents whose links will then lead nowhere (`previewChange`, from the search index, brought up to date first).
- **One card per step, all or nothing.** The changes the model asks for in one step (several calls in one answer) are previewed
  together before any is made (`previewStep`), and those that need asking share one card: "Make these 3 changes?", each change under
  its own question in the order asked. Allow makes them all, Don't Allow (or Escape, or Stop) declines them all; a card with a move or
  a delete has no Allow for This Chat. A change that can't be made (its preview fails) is not on the card; it goes back to the model
  as it is. Since every preview is made first, a change that relies on an earlier one in the same step (a note made, then moved) is
  previewed as if the earlier hadn't happened, and the model is told it wasn't found; it can try again in its next step.
- **Said truly.** A change is "changed" only once it is: an edit whose `find` and `replace` are the same is refused ("nothing to
  change"), and one to the open document is reported done only when its paragraphs show the new text, within about two seconds
  ("did not take" otherwise). The answer tells the model how the passage now reads, so a small model need not read the document
  again (and lose track) to find out.
- **Nothing said twice.** An edit whose replacement holds a whole paragraph (20 characters or more) that is already in the document
  outside the quoted passage is refused ("would repeat text", `repeatsOutside` in `chat/docEdit.ts`): a model that quotes a list's
  first item and writes the whole list would leave the rest twice. The answer asks it to quote the whole passage.
- **Only real calls are steps.** Earlier replies go back to the model with their tool steps as the calls they were and what each
  gave (`replyMessages`: the call's main argument rebuilt from its tool line, and its outcome as the result), as the steps within a
  reply are sent; a model without tools gets them without the lines (`withoutToolLines`). A small model (Jan's 4B) copies its own
  earlier replies: shown the lines as text, it typed one instead of calling; shown the text alone, it said "changed" without a call.
  A line the model types that looks like a tool line is escaped as it comes (`modelProse`, `> \[!tool]`), so it stays text in the
  panel and the file. The tools prompt says a change is made only by calling its tool.
- **Not asking.** Allow for This Chat makes this change and every later one in the chat without a card, until the chat is closed
  (`Session.allowChanges`, kept nowhere). Tools › Options › AI › *Make changes without asking first* does it in every chat
  (`golem.chat.changes`, `chat/changeSetting.ts`; a preference, so it follows the account). Either way each change still shows as a
  step in the reply, and the bar under the message box shows "Auto" (named "Changes: automatic"); a click on it goes back to asking (for the chat, or turns
  the option off). `move_note` and `delete_note` ask every time, whatever this says, and their cards have no Allow for This Chat
  (`alwaysAsks`): a move rewrites links in other documents and a delete takes one away, neither as a step Undo takes back. Tools that
  could not be taken back (running commands) will too.
- **Fetching.** An address the person wrote in one of their messages in the chat is fetched without asking (`personGave`; a passage
  quoted from the document doesn't count). Any other (one the model found in a page or a note, or made up) is asked about every
  time: its card shows the whole address and says the AI chose it, and has no Allow for This Chat. The model reads untrusted pages and
  the vault's private notes, and an address can carry a note's text to a site (`?q=…`). Saving what is fetched (`save_to`) is asked
  about like any other change. What a site answers is said truly: an error status is reported, and a page drawn by scripts (which
  aren't run) says it has no text, so the model doesn't make up what it said.
- **Limits.** At most `MAX_STEPS` (8) rounds of calls in a reply; after that the model is asked without tools, so it answers. Each
  result is cut to a quarter of the room. A model with a window under about 4k tokens is offered no tools (they take about 1k). A
  server that refuses a request because of its tools (a model without tool support) is asked again without them, and that model is
  remembered on this computer (`golem.chat.noTools`).
- **Anthropic's answer is sent back as it came**: a step's content blocks, thinking and its signature included (`StreamReader.blocks`).
- **In the file**, each call is one line under the reply, between its paragraphs, as an Obsidian-style callout:
  `> [!tool] read_document: [[Work/Plans/Q3]] → 1,200 words` (`toolLine`). The result itself is not kept. The panel draws each line as
  a quiet step ("Read Work/Plans/Q3 — 1,200 words", `replyPieces`); later requests send the lines as text, so the model knows what it
  looked at and what it changed.

### Planned tools

Agreed 2026-12-02, not built. An outside agent working in the vault (Claude Code and the like) has a shell: `grep -rn`, `find`,
`sed -n`, `mv`, scripts. The chat's model has only the tools above, and they are coarse: it can't find an exact phrase, list a whole
tree, read past the cut in a long note, or rename, move or delete. The aim is to close that gap without a shell.

**No shell.** The model reads untrusted text (pages, PDFs, shared documents), so a shell would let one hidden instruction run anything
on the computer; a shell exists only in the desktop app, not on the website or iOS; and writes behind the app's back miss sync, open
editors and rooms, and can't change a formatted document. Separate tools instead, each with its own parameters (small local models
choose and fill these better than a command line), with names and options borrowed from grep and find so they feel familiar. Not one
"vault shell" tool that parses commands.

| Tool | What it does | Asks first |
| --- | --- | --- |
| `search_vault` (widened) | Words as now, or an exact phrase or a regex; every match with its line number, not only the best; limited to a folder or a file pattern | No |
| `find_files` | Documents and folders by name or pattern, anywhere under a folder | No |
| `list_folder` (widened) | Optionally the whole tree under the folder, to a depth | No |
| `read_document` (widened) | A stretch of lines (`from`, `to`), as `read_chat` reads messages, so a long note can be read to the end | No |
| `links` | The notes a note links to, and the notes that link to it | No |
| `edit_document` (widened) | Several passages in one call, applied together or not at all | Yes, one card for all |
| `move_note` | Renames or moves a document or folder (a rename is a move within its folder), never over another, and fixes every `[[link]]` to it; the card lists the notes whose links change | Yes |
| `delete_note` | Sends a document or folder to Trash, never deletes for good; the card says so | Yes |
| `web_fetch` | A page as Markdown, without its menus and other clutter; or, with `save_to`, the file itself (a PDF, a picture) saved in the vault by the app, since a binary file can't pass through the model | Saving asks; fetching asks unless the person gave the address (below) |
| `run_script` | JavaScript in a worker with no network and no vault: the model passes in what it has read, for counting, sorting or building a table. Stopped after a few seconds, its output capped | No |

- **A batch is approved as one.** Tidying a folder can mean ten moves: the changes a step asks for together show as one card, each
  listed, with Allow and Don't Allow for the lot (built: *One card per step* above).
- **`web_fetch` runs in the shell**, as the model calls do (a page can't fetch other sites), so it needs a new shell command, added the
  way the page survives an older shell (`isMissingCommand`, *The page runs in an older shell* in `AGENTS.md`).
- **No sending the vault out.** Private notes, untrusted pages and a way to reach the web together let a model put a note's text into
  an address it fetches. So an address the person typed or pasted into the chat is fetched at once; one the model found in a page or a
  note, or made up, asks first.
- **No `web_search`.** It needs a search service: Anthropic's own (Anthropic models only, billed per search), or another with its own
  key and account for every person. "Research this" is left to an outside agent for now; Anthropic's search may be offered to Anthropic
  models later. A fetch that fails says so, so the model doesn't make up what the page said.
- **How many tools.** These make about fourteen, above the eight a small model chooses well from. A model with a small window gets
  the core (`CORE_TOOLS`: the eight it had before, their parameters widened); new tools go to larger models only. Whether to judge
  "small" by the window alone is to be tried with a 4B model given both lists.
- **Order:** the read tools first (they help every chat and never ask), then `move_note`, `delete_note` and batch approval, then
  `web_fetch`, then `run_script`.
- **Built (2026-12-02):** the read tools (`search_vault` by phrase and regex, `find_files`, `list_folder` with `depth`,
  `read_document` by lines, `links`), and the core set for small windows (cut by window size for now; whether a small model on a large
  window should get the core too is still to try). Then `move_note` and `delete_note`, and one card, all or nothing, for the changes
  a step asks for together. Then `edit_document` with several passages. Then `web_fetch` (needs the shell with `web_fetch`: an older
  one says to update the app).

## A model on this computer

One runtime is recommended, Ollama: free and open source, with Mac and Windows installers, a server that starts itself at login on
`localhost:11434` (OpenAI-compatible at `/v1`), and an API that downloads models with progress, lists them and describes them. Jan, LM
Studio and `llama-server` still work by their address, under "Other Server".

- **Where.** Tools › Options › AI › "Add a Model…", whose first kind is "On This Computer". The chat's "Set Up a Model…" opens
  Options on the AI tab, and with no model set up yet, opens Add a Model over it at once. One implementation, `localModelSetup`. The phone app has no AI tab (`llmBridge` is null on a touch device).
- **The steps.** A status line says whether Ollama is not installed, installed but not running (found where its installers put it), or
  running, and is checked again every 3 seconds while it is shown. Not installed: "Get Ollama" opens ollama.com/download in the browser
  (the shell opens it; the Mac web view ignores `window.open`). Running: one model, recommended for the memory, with "Other models" in
  its drop-down (the others that fit, and models Ollama has already), and "Download <model> (<size>)", or "Use <model>" when Ollama has
  it. The download shows a bar (`progressBar`), announced every quarter, and Cancel; Ollama keeps what it got, so downloading again
  carries on.
- **The model.** `LOCAL_MODELS` lists models that call tools reliably (the chat's edits depend on it), all with Ollama's "tools" badge;
  it lives in page code, so a website deploy changes the picks. Picked from ollama.com/library on 2026-11-29: `qwen3:4b` (2.5 GB) below
  12 GB of memory, `qwen3:8b` (5.2 GB) below 30 GB, and `qwen3:30b` (19 GB, Qwen3-30B-A3B, a mixture of experts with 3B active, so it
  answers about as fast as the 4B) from 32 GB. One family at every size behaves alike; `qwen3:14b` and `gpt-oss:20b` are the other
  choices. A model must take no more than about two thirds of the memory to be offered.
- **The context window.** Ollama's default depends on the graphics memory (4,096 below 24 GB, 32k to 48 GB, 256k above; its FAQ
  still says 4,096), its OpenAI-compatible endpoint can't set one, and a prompt as long as the window is cut from the start without an
  error. So Golem sets it: once the model is there, it makes its own copy with `/api/create` (`{model: "qwen3:8b-16k", from:
  "qwen3:8b", parameters: {num_ctx: 16384}}`), checks with `/api/show` that the copy has that `num_ctx`, and stores the same number as
  the provider's context size. The window is 8k below 12 GB, 16k below 30 GB, 32k below 60 GB and 64k above, never more than the model
  takes (`<arch>.context_length` from `/api/show`).
- **Then.** The Ollama provider (`http://localhost:11434/v1`, or the one already set up for that server) gets the context size, the
  copy becomes the model a new chat starts with (`golem.chat.model`), and the list and any open chat read the providers again.
- **Checked against Ollama 0.40.19** (Homebrew, a 64 GB Mac, 2026-11-29): the download's lines are what `PullReader` reads (replayed
  in full); `/api/create` with `parameters: {num_ctx}` makes a copy whose `/api/show` and `/api/ps` report that window; the default
  window here was 262,144 (the 256k rule, capped by the model); a 12,930-token prompt to a 4,096 copy came back `200` with
  `prompt_tokens: 2050` and the start gone, only a "truncating input prompt" line in Ollama's log; a 2,855-token one was kept whole, so
  Golem's budget (a quarter kept for the reply) stays clear of it; the copy called a tool through `/v1`. `OLLAMA_E2E=1` runs the setup
  in `e2e/chat/localModel.spec.ts` against a real Ollama, and `cargo test -- --ignored` the shell's calls.

## Long chats

A model reads only so much at once (its context window), so a long chat is shortened before it is sent, never in the file
(`client/src/chat/context.ts`, pure and tested; run by `compact` in `chat/view.ts`).

- **Context size.** Each model set up in Tools › Options › AI has one, in tokens: Anthropic's default is 200,000, an OpenAI-compatible
  server's 8,192 (local models are often loaded with a small window; the person raises it to what their server uses). Kept on this
  computer only, by provider id (`chat/contextSetting.ts`, `golem.chat.context`), like the providers themselves.
- **Budget.** A reply keeps a quarter of the window, up to 8k tokens (`replyReserve`; sent as Anthropic's `max_tokens`); the request
  gets the rest. Tokens are estimated from the text (`estimateTokens`: about 3.5 characters a token, a token per CJK character),
  cautiously, so a chat is summarised a little early rather than refused.
- **Notes, added rather than rewritten.** When the next request would not fit, `planCompaction` keeps the latest turns as they are (up
  to a third of the room, always the last, starting with one of the person's) and the model writes notes on the turns before them,
  with the notes so far beside it (`SUMMARY_REQUEST`: only what is new). A history too long for one request is taken in pieces, each
  with notes of its own (`summaryChunks`), sent as one transcript message. The earlier notes are never rewritten: a model asked to
  rewrite its whole summary again and again shortens it until details are lost (ACE's "context collapse"; see the vault note
  *Chat Context and Compaction for Golem Docs*).
- **Combined when they grow.** Once the notes since the last summary pass a quarter of the room (`needsFold`), the model combines
  them into one summary (`foldRequest`, `FOLD_REQUEST`: later notes win). That is the only rewrite, and it is rare. If it fails, the
  notes stand as they are.
- **The person's own words.** The system prompt gives the notes (`summaryNotes`: the latest summary and the notes after it), then
  what the person wrote in the summarised turns, as written (`earlierRequests`: without quoted selections, each cut to about 200
  tokens, the newest that fit a sixth of the room). Models lose requirements given over several turns, and a summary can drop or
  blur them; stating them again in one place brings much of that back (Laban et al. 2025).
- **In the file.** Notes are a turn of their own, `## Notes on earlier messages` (`NOTES_SPEAKER`), placed before the turns they did not
  cover; a combined summary is `## Summary of earlier messages` (`SUMMARY_SPEAKER`), right after the notes it combines, and stands in
  for every turn above it. Both have role `summary`. A chat summarised before notes existed has a single summary, read the same way.
  The turns themselves stay in the file, so nothing is lost: the model reads them again word for word with `read_chat`, and so can
  an agent. A model with tools is told so twice: in the tools' system prompt, and beside the notes, with the messages' numbers
  (`chatRequest(…, tools)`); with the second, Inkling 2 Mini rereads at once rather than searching the vault first. qwen3:4b still
  guesses what it said itself, so good notes matter more than the tool for small models. The panel shows each as a folded divider,
  "Earlier messages summarised", that opens on the notes.
- While it is written, the reply's place says "Summarising earlier messages…"; Stop ends it and keeps nothing. If the model still
  answers that the request is too long (the estimate was off), the chat is summarised once more against half the window and asked
  again; after that, the failure is shown.

### Continue in New Chat

A model that has gone wrong in a long chat does better starting again with what matters gathered in one message than carrying on
(Laban et al. 2025). Continue in New Chat (the chat's drop-down, under Rename; also offered under the latest summary divider) does
that: `continueChat` in `chat/view.ts`.

- **The brief.** The model is asked for the new chat's first message, in the person's voice (`briefRequest`, `BRIEF_REQUEST` in
  `context.ts`): what they are working on, every requirement and decision still in force (later ones win), the documents by their
  paths, what is done and left, and open questions. It is given the chat as compaction would send it: the notes and what the person
  wrote in the turns not shown as the system prompt, then the newest turns that fit two thirds of the room as one transcript message
  (replies without their tool lines). The current model writes it, with the reply's whole allowance (`replyReserve`) as compaction
  has, since a model that thinks first spends much of it reasoning; a brief that comes back empty shows the failure note.
- **Thinking briefly.** For the brief and for compaction, a model on this computer (`onThisComputer`: a localhost base URL) is sent
  `reasoning_effort: "low"` (`thinkLess` in `providers.ts`). Tried on Ollama: Inkling 2 Mini reasoned 1k characters instead of 7k
  and wrote the brief in 10 s instead of 39 s, every detail kept; qwen3 ignores it. `"none"` is worse: qwen3 then writes its
  reasoning as the reply. Cloud models don't get it, since one that doesn't think may refuse the field.
- **Left unsent.** A new chat opens with the brief streaming into its message box (read-only meanwhile, "Writing the first message of
  the new chat…" as its placeholder; Stop keeps what has come). The person reads it, changes it and sends it. Nothing is saved until
  then, so leaving it costs nothing. The new chat goes where a new chat from the old one would (its project's Conversations folder,
  or AI/Conversations).
- **Linked both ways.** The new chat's front matter names the old one, `continues: "[[name]]"`, from the start. Once the new chat's
  first reply has named it, the old chat gets `continued: "[[name]]"`. Each shows its link as a line ("Continued from …" at the top,
  or over the greeting while the new chat is empty; "Continued in …" at the end) that opens the other chat. The links are wikilinks so
  Obsidian and an agent read them too; renaming a chat afterwards does not update them yet.

## Milestones

| | What | Status |
| --- | --- | --- |
| M1 | Chat view, conversation files, providers through the shell (Anthropic and OpenAI-compatible) | Built, not yet tried against a real model |
| M2 | Projects (`Project.md`), the open document and selection as context, the token budget, summarising long chats, read-only tools | Built |
| M3 | Tools that change documents, approved by the person; subagents (`delegate`) | Built |
| M4 | The website's chat uses a computer's models over a per-account relay ([ai-relay.md](ai-relay.md)) | Built |
| M5 | Commands on the host, recipes, approvals by passkey or Face ID / Touch ID | — |

## Not done

- iOS: the commands are registered for the desktop shell only.
- The local setup has not been tried in the Windows app, nor on an 8 or 16 GB computer (only the picks for them are tested). Ollama
  installed but not running is told to the person; the app doesn't start it.
- The website's chat needs a computer of the person's lending its models and open; what it sends passes through our server (no
  end-to-end encryption yet, see [ai-relay.md](ai-relay.md)). Phones don't use the relay yet.
- Tools can't run a script (`run_script`, see *Planned tools*), and change a formatted document only while it is open. `web_fetch`
  doesn't run a page's scripts (a page drawn by them has no text), can't sign in, and checks a site's addresses before it connects
  but follows no address it wasn't given (each redirect is checked). An edit of several passages to
  an open formatted document is made a passage at a time: if one doesn't take (rare: the document didn't show it within two seconds),
  those already made stay, and the model is told how many.
- Projects have no layout of panes of their own. Changes the AI makes to the project's own notes still ask first, like any other.
- A conversation is never edited in a room: the session running the chat writes it.
- Attachments, artifacts, search across chats, a "what was sent" view beyond the chips and the tool steps.

## What's New, when it ships

To release: remove the switch (`ai` in `debug.ts`, and `chat/enabled.ts` down to `llmBridge`), take the `golem.debug` line out of the
`e2e/chat/` specs, and move these lines into `CHANGELOG.md` under the next version's `### Added`.

- Chat with an AI model in the desktop app, laid out like claude.ai, in a pane beside the document you have open, which you can move, size or stack with your other panes: File › New Chat starts a chat, Window › Chat (⌘⇧K) shows or hides it, and Window › Chats lists your chats. The model names each new chat after its first reply, and you can rename a chat from its title (or with F2). Replies stream in as they are written, and Stop, Copy and Retry work as you'd expect. Set up a model in Tools › Options › AI: Anthropic with an API key, or a model running on your computer in Jan, Ollama or LM Studio. Keys stay in your Mac's keychain, and removing a model asks first, since its key goes with it. Each chat is an ordinary Markdown file in your vault, so it syncs and can be read by other apps: new chats start in the AI/Conversations folder, and you can move one next to the documents it's about. Chats show with their own icon in the Files sidebar and on the Documents screen, and right-click › Open as Document opens one as Markdown.
- Long AI chats keep going: when a chat grows too long for its model, its earlier messages are summarised and the model is sent the summary in their place, along with what you asked for in them, word for word, so it doesn't lose track of your requests. The chat's file keeps every message, and the chat shows where the summary starts (click it to read the summary). Set each model's context size in Tools › Options › AI.
- AI chats can read chats: after a long chat's earlier messages are summarised, the model can still read them word for word when it needs a detail, and it can read another chat you name, such as the one a chat continues.
- Several AI chats side by side: Window › New Chat Pane opens another chat in a pane of its own, and Window › Chats shows the list of your chats in a pane. Pick a chat there to open it in the chat you used last, or hold ⌥ (or right-click › Open in New Pane) to open it beside. Each pane remembers its chat when you restart.
- Continue in New Chat: when an AI chat has grown long or lost its way, pick Continue in New Chat from the chat's menu (or under "Earlier messages summarised"). The model writes the new chat's first message for you, with what you want and have decided so far, and leaves it in the message box to change before you send it. The two chats link to each other.
- AI chats see what you're working on: the document open beside the chat goes with each message, and text you select in it is quoted in your next one. Both show in the bar under the message box, and a click leaves either out.
- AI chats can read the web: give the AI an address and it reads the page, without the site's menus and ads, or saves it in your vault (a page as a note that says where it came from, a PDF or picture as it is). Addresses the AI finds itself are shown to you first.
- AI chats can look in your vault: the model lists folders, finds files by name, searches your documents (for words, an exact phrase or a pattern, line by line), reads them a stretch at a time and follows their links when your question needs them, and each step shows in its reply. It can also make a note, change a document, move or rename one (the links to it follow) or send one to Trash, but only after you click Allow on the change it shows you (several changes asked for at once share one card, allowed or not together; or Allow for This Chat, to stop asking in that chat; Tools › Options › AI can stop it asking at all, though moving and deleting always ask); a change to the open document can be undone with Edit › Undo. For a task that reads a lot, it can hand the reading to a helper and get back just the answer. Ask it to rename the chat and it will.
- Set up an AI model that runs on your own computer in a few clicks: Tools › Options › AI › Add a Model › On This Computer finds Ollama, a free app, links to its download if you don't have it, and downloads the model that suits your computer's memory, with its progress and a Cancel button. The model's context size is set for you, so long chats are summarised before the model would lose their start. Jan, LM Studio and other servers still work under Other Server.
- Projects for AI chats: put a Project.md in a folder, and every chat in that folder follows its instructions, along with the notes it links to. A chat you start while a document in that folder is open, or with New Chat beside the project's name in Window › Chats, is kept in the project's Conversations folder. The Chats list is grouped by project, the AI searches the project's documents first, and `model:` at the top of the Project.md picks the model its new chats start with (a new chat says so when no model of that name is set up). A project inside another follows both Project.md files, the outer one's first. File › New Project makes one in the folder you're in, from your AI/Project Template.md when you have one.
- AI chats on the website: signed in, golemdocs.com can chat with the models of one of your computers. In the Golem Docs app there, turn on Tools › Options › AI › Let my other devices use these models, and give the computer a name; the website lists its models as “Jan on Studio Mac”. API keys never leave that computer, and while the app is open, what the chat sends passes through the Golem Docs server to reach it.
