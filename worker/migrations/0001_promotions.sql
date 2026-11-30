-- Non-destructive initial schema for centrally collected promotions.
-- All scraped records enter as pending_review. Only a separate human verification
-- process may change status to 'verified'; the public API never publishes drafts.
CREATE TABLE IF NOT EXISTS promotions (
  id TEXT PRIMARY KEY,
  retailer TEXT NOT NULL,
  zone TEXT NOT NULL,
  kind TEXT,
  mechanic TEXT,
  value REAL,
  valid_from TEXT,
  valid_through TEXT,
  weekdays_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(weekdays_json)),
  store_ids_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(store_ids_json)),
  payment_method_ids_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(payment_method_ids_json)),
  eans_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(eans_json)),
  excluded_eans_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(excluded_eans_json)),
  minimum_purchase_cents INTEGER CHECK (minimum_purchase_cents IS NULL OR minimum_purchase_cents >= 0),
  cap_cents INTEGER CHECK (cap_cents IS NULL OR cap_cents >= 0),
  cap_period_key TEXT,
  benefit_type TEXT,
  channel TEXT,
  branch_ids_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(branch_ids_json)),
  membership_id TEXT,
  source_url TEXT NOT NULL,
  legal_url TEXT,
  observed_at TEXT NOT NULL,
  verified_at TEXT,
  status TEXT NOT NULL DEFAULT 'pending_review'
    CHECK (status IN ('pending_review', 'verified', 'rejected', 'expired')),
  payload_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(payload_json)),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_promotions_zone_status_dates
  ON promotions (zone, status, valid_from, valid_through);

CREATE INDEX IF NOT EXISTS idx_promotions_retailer_status
  ON promotions (retailer, status, updated_at);

CREATE INDEX IF NOT EXISTS idx_promotions_verification
  ON promotions (status, verified_at);
