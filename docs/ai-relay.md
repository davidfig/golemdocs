# AI relay: the chat on the website, with a computer's models

The AI chat ([ai-chat.md](ai-chat.md)) reaches models only through the desktop shell, which keeps the API keys (see "The model runs
outside the app" in AGENTS.md). The relay lets a browser (or a phone, later) use the models of one of the person's own computers:
the desktop app there lends them, and the relay carries the requests between the two. A desktop app signed in uses it too, for the
models of the account's other computers, beside its own. This is milestone M4.

## The shape

- **The browser runs the chat.** The conversation file, the context, the tools (against the account's documents, as Files sees
  them), the approval cards and the writing of the conversation all happen in the browser, exactly as in the desktop app. Nothing in
  the chat changes: it gets an `LlmBridge` like any other (`chat/relay/remote.ts`), whose calls go over the relay instead of to a shell.
- **The desktop app has both.** Signed in, its chat lists this computer's own models first (through its shell, as without the relay),
  then those the account's other computers lend (`chat/relay/combined.ts`). A relayed model's id has a `:` and a shell's never does
  (llm.rs), so each call goes by its id. Its own remote leaves out its own device (`exclude`), so a computer that lends never lists its
  models twice. Setting models up, Ollama and the chat's web fetches stay its own.
- **A computer lends its models.** A desktop app with *Let my other devices use these models* on (Options › AI) is a **host**: it
  tells the relay which models it has (their names, never their keys or addresses) and answers the calls that come in through its own
  shell, as if the chat were its own (`chat/relay/host.ts`). The keys never leave its Keychain, and the page code on either side never
  sees one.
- **The relay only routes.** One Durable Object per account (`server/src/relay.ts`, rules in `relayCore.ts`), at `/api/relay`, joined
  by the account's signed-in sessions as a host or a remote. It keeps the list of hosts and passes envelopes between a remote and a host
  of the same account. It reads none of them, stores nothing and keeps no log.

```
browser (chat, tools, conversation file)          relay (per account)              desktop app (host)
  RelayRemote.stream(provider, body) ──to-host──▶  checks the host is there  ──▶  RelayHost → shell llm_stream (key added)
           ◀── each line, then done ◀──to-remote──  passes it back           ◀──  the provider's streamed lines
```

## What a remote can ask

Only what the chat needs to talk to a model, and nothing that changes the host:

| Call | On the host |
| --- | --- |
| `models` | `llm_models` for one of its providers |
| `stream` | `llm_stream`: the request body the remote built (`requestBody`), each line sent back, then the status |
| `cancel` | `llm_cancel` for a call of that remote |
| `fetch` | `web_fetch` (the chat's `web_fetch` tool), with the shell's own checks: public addresses only |

The list of providers comes from the host's `offer`. Setting a model up, removing one, Ollama's setup and its downloads are not
callable: they are done on the computer, in Options › AI. A remote's provider ids are the host's, prefixed by the host's device id
(`<device>:<provider>`; a device id has no `:`), so a chat remembers its model across reconnects, and two computers' models stay apart.

## Protocol

Two layers. The relay's own messages (`RelayClientMessage`, `RelayServerMessage` in `@golemdocs/ops`'s `relay.ts`):

- host → relay: `offer { device, name, providers }` (on connecting, and whenever its models change).
- relay → remote: `hosts { hosts: [{ device, name, providers }] }` (on connecting, and whenever a host comes, goes or changes).
- remote → relay: `to-host { device, call, data, last }`; relay → host: `from-remote { remote, call, data, last }`.
- host → relay: `to-remote { remote, call, data, last }`; relay → remote: `from-host { device, call, data, last }`.
- relay → host: `remote-gone { remote }` (that remote's calls are cancelled).

The `data` of the envelopes is the call layer (`chat/relay/protocol.ts`), JSON of `call`, `line`, `done`, `fail` and `cancel`, cut into
pieces of at most `PIECE_CHARS` (a request with a long conversation, or a fetched file, is bigger than a WebSocket message may be) and
joined again on the other side; `last` marks the final piece.

## Rules

- **Opt in on the computer.** A desktop app is a host only while its *Let my other devices use these models* is on. It is off at
  first, kept on that computer (not synced), and shown with the computer's name, which the remote shows beside each model.
- **Same account only.** The relay is the account's own object, joined by a signed-in session (the origin checked, as a room's is).
- **Bounded.** A message is at most `MAX_RELAY_MESSAGE_CHARS`; a host takes at most `MAX_CALLS` calls at once from one remote and runs
  only the calls in the table above. A remote's calls end when it goes (`remote-gone`), and a host's when it goes (the remote fails
  them at once, saying the computer can't be reached). At most `MAX_PEERS` sessions join one account's relay.
- **One host per device.** A device id connecting again replaces its earlier connection.
- **Through our server.** What the chat sends a model (the conversation, the documents it read) passes through the relay on its way
  to the computer. It is carried over TLS and never stored or logged, but it does leave the browser for our server, which a chat in
  the desktop app does not: the setting says so where it is turned on. A model on the computer (Ollama) is reached from the browser
  this way too, so its text leaves the computer only for the browser that asked.

## In the page

- `chat/enabled.ts` decides which bridge the chat gets (`aiBridge`). Signed out: the shell's in the desktop app, and none in a browser.
  Signed in: a `RelayRemote` made the first time a chat asks for one, alone in a browser, and joined to the shell's by `withRelay` in
  the desktop app (whose model list waits only 1.5 seconds for the relay, since its own models are there anyway). `aiOn` says whether AI shows without connecting to anything.
  `updateRelay` (from `connect()` in `main.ts` and the AI switch) closes the remote when signed out or AI is off, and starts or stops this
  computer's `RelayHost` as *Let my other devices use these models* says. `offerModelsAgain` runs on `PROVIDERS_CHANGED`.
- `chat/relay/lend.ts` keeps the setting, the computer's name and its lasting device id in `localStorage`, out of `SYNCED_KEYS`.
- `chat/relay/connection.ts` connects again on its own (1, 2, 5, 10, then every 30 seconds), except after `replaced` or `badMessage`.
- `RelayRemote.providers` waits up to 5 seconds for the first `hosts`, then lists `<model> on <computer>`; each change of the hosts
  fires `PROVIDERS_CHANGED`, so an open chat reads its models again. It has `remote: true`, which the chat reads to leave out its
  Set Up a Model… buttons (models are set up on the computer) and to say "No computer is lending you its models" with none. `save`,
  `remove` and Ollama's setup reject; Options has no AI tab in a browser (`aiShell` is null there).
- Tests: `client/test/relay.test.ts` (a host and a remote through `RelayCore` over fake sockets, and the desktop app's combined
  bridge), `server/test/relayCore.test.ts`, and `e2e/chat/relay.spec.ts` (a desktop page with a stand-in shell lending to a browser,
  and to another desktop page, of the same account, through the real server).

## Later

- End-to-end encryption between a remote and a host (the relay then only sees envelopes).
- Phones (iOS): the same remote, in the app's web view.
- Approving a host's use by device (pairing), and seeing which devices use it, with passkeys (M5).
