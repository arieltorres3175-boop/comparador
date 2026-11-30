-- Source-level recheck schedule. The daily workflow checks D1 first and
-- launches a browser only when at least one source is due.
CREATE TABLE IF NOT EXISTS promotion_source_schedule (
  id TEXT PRIMARY KEY,
  retailer TEXT NOT NULL,
  zone TEXT NOT NULL,
  section_key TEXT NOT NULL,
  source_url TEXT NOT NULL,
  next_check_at TEXT NOT NULL,
  valid_through TEXT,
  last_checked_at TEXT,
  recurrence_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(recurrence_json)),
  check_reason TEXT NOT NULL DEFAULT 'unknown_validity_weekly_safety_refresh',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused')),
  payload_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(payload_json)),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_promotion_source_due
  ON promotion_source_schedule (status, next_check_at, retailer, zone);
