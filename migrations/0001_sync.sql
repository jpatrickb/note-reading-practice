-- Sync API storage (functions/api/sync). Apply locally with `npm run api:migrate`; CI applies it to
-- the remote databases (#40).
--
-- No personal data: the sync code is stored only as a keyed hash (HMAC-SHA256), so a database leak
-- does not hand out working credentials, and a row holds just a progress code, a version and a time.

CREATE TABLE sync (
  code_hash  TEXT    PRIMARY KEY,  -- hex HMAC-SHA256 of the sync code (functions/_lib/keys.ts)
  progress   TEXT    NOT NULL,     -- the v3 progress code, as sent
  version    INTEGER NOT NULL,     -- 1 on create, +1 per write: the compare-and-set token
  updated_at INTEGER NOT NULL      -- ms since the epoch of the last write; retention counts from here
) WITHOUT ROWID;

CREATE INDEX sync_updated_at ON sync (updated_at);

-- Fixed-window request counters (functions/_lib/rateLimit.ts). Keys are keyed hashes too: no raw
-- IP addresses or codes are stored. Expired rows are swept along with old records.
CREATE TABLE rate_limit (
  key        TEXT    PRIMARY KEY,  -- "<bucket>:<hash>:<window number>"
  count      INTEGER NOT NULL,
  expires_at INTEGER NOT NULL      -- ms since the epoch when the window ends
) WITHOUT ROWID;

CREATE INDEX rate_limit_expires_at ON rate_limit (expires_at);
