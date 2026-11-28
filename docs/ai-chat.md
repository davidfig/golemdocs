# AI chat

Plan agreed 2026-11-28, M1 being built on its branch. Golem Docs gets a chat that looks and works like claude.ai. The model runs
outside the app (a cloud API, or a local runtime such as Jan or Ollama); Golem Docs owns the conversation and its context. The full
plan, its reasons and the decisions behind it are kept in the owner's notes ("Local Brain Sync - Plan"); this doc is how the app does it.

## Rules

- **The model runs outside the app.** Golem Docs never downloads, manages or runs models. It calls an endpoint the person sets up:
  Anthropic's Messages API, or any OpenAI-compatible `/v1/chat/completions` (Jan, Ollama, LM Studio, `llama-server`, other clouds).
- **Every model call goes through the native shell** (`desktop/src-tauri/src/llm.rs`). WebKit refuses requests from golemdocs.com to
  `localhost`, so the page can't reach local runtimes, and an API key must never be readable by page code. The shell keeps each
  provider's key in the system Keychain, bound to that provider's address: the page can name a provider, never read its key or send it
  somewhere else.
- **A conversation is a Markdown document**, and the computer that runs it is the only one that writes it. Nothing about it is special
  to storage or sync: it is kept, synced, versioned and encrypted like any other note.
- **The plain website has no chat yet.** It can't reach the shell. Remote conversations (a browser or phone driving a chat that runs on
  a computer) come later, over a relay; see *Later*.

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
| Bridge | `client/src/desktop/bridge.ts` (`llmBridge`) | Typed calls; a shell without these commands is "too old" |
| Providers | `client/src/chat/providers.ts` | Builds each API's request body and reads its stream (text deltas, token counts, stop reason); pure, tested |
| Conversation | `client/src/chat/conversation.ts` | Parses and writes the file; pure, tested |
| Markdown in replies | `client/src/chat/markdown.ts` | A small, escaping Markdown-to-DOM renderer for replies (paragraphs, headings, lists, quotes, code, emphasis, links); pure, tested |
| Chat panel | `client/src/chat/view.ts`, `entry.ts` | The claude.ai-style panel (`ChatController`), its own lazily loaded chunk with `chat.css` |
| Chat list | `client/src/chat/list.ts` | The chats, newest first, the one shown marked; the panel's drop-down today, the Chats pane later |
| Dock | `client/src/chat/mount.ts` | Places the panel on the right of `#workspace` with a resize handle, keeps it open or shut and its width; temporary, until panes |
| Options › AI | `client/src/ui/aiOptions.ts` (a tab of `optionsDialog.ts`, desktop only) | Adding a provider: Anthropic with a key, or an OpenAI-compatible address with an optional key |
| Wiring | `client/src/main.ts` (`chatDock`, `openConversation`, `readChat`) | Reads and saves chats in the vault, opens a conversation file in the panel (leaving the document open), File › New Chat and View › Chat (`newChat`, `toggleChat` in `chromeHost.ts`), the F6 stop, `window.chatView.state()` and `.file()` |

## The panel

The chat is a panel docked on the right of the window, beside whatever document is open, so a chat and a document are read side by
side. View › Chat (⌘⇧K) shows and hides it; File › New Chat shows it with an empty chat. Its left edge is a handle that sizes it (drag,
arrow keys, double-click for the usual width), and it stays open, at its width, from one start to the next. Opening a conversation file
from the vault shows it in the panel and leaves the document where it was.

**Temporary placement.** The dock (`chat/mount.ts`) is all that knows where the panel sits. The pane system ([panes.md](panes.md))
replaces it with the Chat and Chats pane kinds, built from the same `ChatController` and `ChatList`; nothing else changes.

Laid out like claude.ai:

- **Header:** the chat's name, which drops down the list of chats, wherever they are in the vault (newest first, the one shown marked), then
  New Chat and Close.
- **The conversation:** the person's turns in rounded bubbles, the model's replies as plain text set in the app's fonts, rendered from
  Markdown. Each reply has Copy, and the last one has Retry.
- **Bottom, the composer:** a box that grows with its text, Enter to send and Shift+Enter for a new line, the model to use, and Send
  (Stop while a reply streams). An empty chat shows the composer in the middle of the panel under a greeting, as claude.ai does.
- **Several at once:** a reply keeps streaming, and is saved, when another chat is shown; showing its chat again picks it up.
- **Without a model** it says so and offers Options › AI. **In a browser** the chat isn't offered.

Keyboard and screen readers: the panel (`complementary`, "Chat panel") is one F6 stop, landing in the composer; the conversation is a
`log` region, and a finished reply is announced. The list closes with Escape or a press elsewhere. Every control is one of the shared
ones (`wm-button`, `iconButton`, `choiceButton`, `wm-input`).

## Sending a turn

1. The person's turn is added to the conversation and the file is saved (and named, if it's the first).
2. The request is built from the whole conversation (M1 sends every turn; compaction comes with M2's context budget).
3. `llm_stream` runs it through the shell; each streamed event comes back on the request's channel and is parsed by `providers.ts`.
4. The reply grows on screen as it arrives. When it ends (or is stopped), it is written to the file once, with the token counts added
   to the front matter, and saved.

A failure shows under the conversation with Retry; nothing half-written is saved unless the person stopped it, which keeps what came.

## Milestones

| | What | Status |
| --- | --- | --- |
| M1 | Chat view, conversation files, providers through the shell (Anthropic and OpenAI-compatible) | Building |
| M2 | Projects (`Project.md`), the open document and selection as context, a token budget and compaction, read-only tools | — |
| M3 | Tools that change documents, approved by the person; subagents | — |
| M4 | Remote conversations over a per-account relay: one host writes, paired devices send turns | — |
| M5 | Commands on the host, recipes, approvals by passkey or Face ID / Touch ID | — |

## Not done

- iOS: the commands are registered for the desktop shell only.
- The plain website: no chat (needs the relay, M4).
- The model has no tools yet: it sees only the conversation, and can't read, rename or change anything (M2, M3).
- A conversation is never edited in a room: one computer writes it (M4 brings the relay for other devices).
- Attachments, artifacts, projects, search across chats.
