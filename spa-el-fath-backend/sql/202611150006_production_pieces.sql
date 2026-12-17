-- Migration: 202611150003_production_pieces
-- Additive, repeat-safe: records individual produced pieces with weight and timestamp.
-- Purpose: Piece-by-piece recording replaces aggregate quantity fields.
-- Each piece has its own weight, timestamp, product, and shift association.
-- Historical snapshots of product_code and product_type are stored so future catalog edits
-- do not change old production records.

CREATE TABLE IF NOT EXISTS production_pieces (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  production_session_id BIGINT UNSIGNED NOT NULL,
  workshop_id SMALLINT UNSIGNED NOT NULL,
  machine_id INT UNSIGNED NOT NULL,
  product_id BIGINT UNSIGNED NOT NULL,
  product_code VARCHAR(50) NOT NULL,
  product_type VARCHAR(100),
  shift ENUM('day','evening','night') NOT NULL,
  weight DECIMAL(10,3) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  idempotency_key VARCHAR(100) NOT NULL,
  CONSTRAINT fk_pp_session FOREIGN KEY (production_session_id) REFERENCES production_sessions(id) ON DELETE RESTRICT,
  CONSTRAINT fk_pp_workshop FOREIGN KEY (workshop_id) REFERENCES workshops(id) ON DELETE RESTRICT,
  CONSTRAINT fk_pp_machine FOREIGN KEY (machine_id) REFERENCES machines(id) ON DELETE RESTRICT,
  CONSTRAINT fk_pp_product_id FOREIGN KEY (product_id) REFERENCES workshop_products(id) ON DELETE RESTRICT,
  CONSTRAINT uq_pp_idempotency UNIQUE (idempotency_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Indexes for session locking and piece recording performance:
CREATE INDEX idx_pp_session ON production_pieces (production_session_id);
CREATE INDEX idx_pp_workshop_date ON production_pieces (workshop_id, production_session_id);
CREATE INDEX idx_pp_machine_date ON production_pieces (machine_id, production_session_id);
CREATE INDEX idx_pp_product_shift ON production_pieces (product_code, shift);
CREATE INDEX idx_pp_created_at ON production_pieces (created_at);

-- Notes:
-- - ON DELETE RESTRICT on all FK references prevents deleting sessions/products/machines
--   that have production history, preserving data integrity.
-- - product_id is NOT NULL — every production piece must reference a valid catalog product.
--   ON DELETE RESTRICT prevents deleting a product that has production pieces.
-- - product_code and product_type are stored as denormalized snapshots per piece — future catalog
--   edits (name/type changes) do NOT affect historical piece records.
-- - idempotency_key has a UNIQUE constraint — the UNIQUE constraint automatically creates the
--   index; a separate ordinary INDEX idx_pp_idempotency is redundant and has been removed.
-- - weight is DECIMAL(10,3) allowing up to 999.999 kg with 3 decimal places (e.g., 2.450 kg).
-- - shift records which shift (day/evening/night) was active when this piece was recorded.