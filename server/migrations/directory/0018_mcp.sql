-- The connector for AI apps (docs/mcp-server.md): who has connected Claude to their account. Only hashes of codes and tokens are kept.
--
-- mcp_grants: one per connection a person allowed. Deleting it ends the connection: its tokens stop working at once.
CREATE TABLE mcp_grants (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL,
  created_at   INTEGER NOT NULL,
  last_used_at INTEGER
);
CREATE INDEX mcp_grants_user ON mcp_grants (user_id);

-- mcp_codes: an authorization code, good once and for a minute. grant_id is set when it is exchanged, so a second try is known.
CREATE TABLE mcp_codes (
  code_hash    TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL,
  challenge    TEXT NOT NULL,
  redirect_uri TEXT NOT NULL,
  expires_at   INTEGER NOT NULL,
  grant_id     TEXT
);

-- mcp_tokens: access and refresh tokens. used_at is when a refresh token was first exchanged for new ones.
CREATE TABLE mcp_tokens (
  token_hash TEXT PRIMARY KEY,
  grant_id   TEXT NOT NULL,
  kind       TEXT NOT NULL CHECK (kind IN ('access', 'refresh')),
  expires_at INTEGER NOT NULL,
  used_at    INTEGER
);
CREATE INDEX mcp_tokens_grant ON mcp_tokens (grant_id);
CREATE INDEX mcp_tokens_expires ON mcp_tokens (expires_at);

-- mcp_reading: a file about to be read for searching, which takes a lot of memory for some. The row goes when it has been read; one that
-- stays for minutes means the Worker died reading it, so after a few of those it is tried once a day, or when it changes.
CREATE TABLE mcp_reading (
  user_id     TEXT NOT NULL,
  document_id TEXT NOT NULL,
  updated_at  INTEGER NOT NULL,
  tries       INTEGER NOT NULL,
  started_at  INTEGER NOT NULL,
  PRIMARY KEY (user_id, document_id)
);

-- mcp_written: the version of a document that Claude last wrote (updated_at), and the one its run of changes started from
-- (started_at). While it is still the newest, Claude is changing its own text; otherwise
-- what it is about to change is the person's, and is kept as a named version first.
CREATE TABLE mcp_written (
  user_id     TEXT NOT NULL,
  document_id TEXT NOT NULL,
  started_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  PRIMARY KEY (user_id, document_id)
);
