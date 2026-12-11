-- Distinguish an explicitly unlimited promotion cap from a missing/unknown cap.
ALTER TABLE promotions
  ADD COLUMN cap_is_unlimited INTEGER NOT NULL DEFAULT 0
  CHECK (cap_is_unlimited IN (0, 1));
