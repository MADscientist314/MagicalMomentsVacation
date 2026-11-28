-- AI cost log: one row per AI call (tokens, web searches, estimated cost) and one per trip started (no cost).
-- conversation_id is deliberately not a foreign key: deleting a trip must not erase what it cost.
-- Nothing here is client text: only counts, the model, which tool ran and when.
CREATE TABLE usage_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  month TEXT NOT NULL,                -- "YYYY-MM" (UTC)
  kind TEXT NOT NULL CHECK (kind IN ('trip_started', 'trip', 'chat', 'deliverable', 'draft', 'quote', 'image')),
  tool TEXT,                          -- e.g. adventure-planner, proposal, revise-itinerary, inbox-helper, quote-read
  conversation_id TEXT,               -- the trip or chat it belongs to, when there is one
  model TEXT,                         -- the model that actually answered
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens INTEGER NOT NULL DEFAULT 0,
  cache_write_tokens INTEGER NOT NULL DEFAULT 0,
  web_searches INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL NOT NULL DEFAULT 0,   -- list price, estimated from the counts above
  created_at INTEGER NOT NULL
);

CREATE INDEX usage_events_month ON usage_events (month, kind);
CREATE INDEX usage_events_conversation ON usage_events (conversation_id);
