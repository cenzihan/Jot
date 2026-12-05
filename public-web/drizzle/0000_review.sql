CREATE TABLE IF NOT EXISTS review_sessions (
  id TEXT PRIMARY KEY,
  state TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 0,
  expires INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS review_session_expiry ON review_sessions (expires);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS review_budgets (
  bucket TEXT PRIMARY KEY,
  used INTEGER NOT NULL DEFAULT 0
);
