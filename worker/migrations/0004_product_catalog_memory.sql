-- Persistent product-to-retailer mapping for exact, repeatable shopping-list lookups.
-- This is catalogue memory, not a cached price: every saved-list lookup refreshes
-- the current retailer price and stock from the live catalogue.
CREATE TABLE IF NOT EXISTS product_catalog_memory (
  retailer TEXT NOT NULL,
  ean TEXT NOT NULL CHECK (length(ean) BETWEEN 8 AND 14 AND ean NOT GLOB '*[^0-9]*'),
  external_product_id TEXT,
  external_item_id TEXT,
  product_url TEXT,
  canonical_name TEXT NOT NULL,
  brand TEXT,
  variant TEXT,
  image_url TEXT,
  last_query TEXT NOT NULL,
  last_price REAL CHECK (last_price IS NULL OR last_price > 0),
  stock INTEGER CHECK (stock IS NULL OR stock >= 0),
  first_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  successful_lookups INTEGER NOT NULL DEFAULT 1 CHECK (successful_lookups >= 1),
  PRIMARY KEY (retailer, ean)
);
CREATE INDEX IF NOT EXISTS idx_product_catalog_memory_ean
  ON product_catalog_memory (ean);
CREATE INDEX IF NOT EXISTS idx_product_catalog_memory_last_seen
  ON product_catalog_memory (retailer, last_seen_at);
