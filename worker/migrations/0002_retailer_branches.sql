-- Verified supermarket branch directory.
-- Coordinates are optional until independently geocoded and checked.
-- Only records manually promoted to 'verified' are exposed to users.
CREATE TABLE IF NOT EXISTS retailer_branches (
  id TEXT PRIMARY KEY,
  retailer TEXT NOT NULL,
  external_store_id TEXT,
  name TEXT NOT NULL,
  address TEXT NOT NULL,
  locality TEXT NOT NULL,
  province TEXT NOT NULL,
  postal_code TEXT,
  latitude REAL,
  longitude REAL,
  source_url TEXT NOT NULL,
  observed_at TEXT NOT NULL,
  verified_at TEXT,
  status TEXT NOT NULL DEFAULT 'pending_review'
    CHECK (status IN ('pending_review', 'verified', 'rejected')),
  payload_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(payload_json)),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (
    (latitude IS NULL AND longitude IS NULL) OR
    (latitude IS NOT NULL AND longitude IS NOT NULL
      AND latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180)
  )
);

CREATE INDEX IF NOT EXISTS idx_retailer_branches_verified_geo
  ON retailer_branches (status, latitude, longitude);

CREATE INDEX IF NOT EXISTS idx_retailer_branches_locality
  ON retailer_branches (retailer, province, locality, status);
