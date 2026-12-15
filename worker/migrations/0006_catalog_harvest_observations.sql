-- Preserve public catalogue harvests as partial observations, separate from live prices
-- and from the promotion-verification pipeline. No row in these tables can publish a promotion.
CREATE TABLE IF NOT EXISTS catalog_harvest_runs (
  id TEXT PRIMARY KEY,
  retailer TEXT NOT NULL CHECK (retailer IN ('Carrefour', 'Jumbo', 'Disco', 'Vea', 'DIA', 'ChangoMás')),
  source_url TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'running'
    CHECK (status IN ('running', 'partial_sampled', 'partial_with_errors', 'source_unavailable')),
  coverage TEXT NOT NULL DEFAULT 'partial_sampled',
  complete INTEGER NOT NULL DEFAULT 0 CHECK (complete = 0),
  categories_discovered INTEGER NOT NULL DEFAULT 0,
  categories_sampled INTEGER NOT NULL DEFAULT 0,
  pages_fetched INTEGER NOT NULL DEFAULT 0,
  product_count INTEGER NOT NULL DEFAULT 0,
  failure_count INTEGER NOT NULL DEFAULT 0,
  started_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at TEXT,
  payload_json TEXT NOT NULL DEFAULT '{}'
);

CREATE INDEX IF NOT EXISTS idx_catalog_harvest_runs_retailer_started
  ON catalog_harvest_runs(retailer, started_at DESC);

CREATE TABLE IF NOT EXISTS catalog_harvest_products (
  retailer TEXT NOT NULL CHECK (retailer IN ('Carrefour', 'Jumbo', 'Disco', 'Vea', 'DIA', 'ChangoMás')),
  ean TEXT NOT NULL CHECK (length(ean) BETWEEN 8 AND 14),
  external_product_id TEXT,
  external_item_id TEXT,
  canonical_name TEXT,
  brand TEXT,
  variant TEXT,
  category_id TEXT,
  category_name TEXT,
  product_url TEXT,
  source_url TEXT NOT NULL,
  first_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  seen_count INTEGER NOT NULL DEFAULT 1,
  last_run_id TEXT NOT NULL,
  PRIMARY KEY (retailer, ean)
);

CREATE INDEX IF NOT EXISTS idx_catalog_harvest_products_brand
  ON catalog_harvest_products(retailer, brand);
CREATE INDEX IF NOT EXISTS idx_catalog_harvest_products_category
  ON catalog_harvest_products(retailer, category_name);

CREATE TABLE IF NOT EXISTS catalog_harvest_observations (
  retailer TEXT NOT NULL,
  ean TEXT NOT NULL,
  run_id TEXT NOT NULL REFERENCES catalog_harvest_runs(id),
  observed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  product_json TEXT NOT NULL,
  PRIMARY KEY (retailer, ean, run_id),
  FOREIGN KEY (retailer, ean)
    REFERENCES catalog_harvest_products(retailer, ean)
);

CREATE INDEX IF NOT EXISTS idx_catalog_harvest_observations_run
  ON catalog_harvest_observations(run_id);
