-- Migration: 202611150001_workshop_products
-- Additive, repeat-safe: creates product catalog per workshop.
-- Purpose: Workshop managers define their own product types/codes.
-- Each workshop has its own catalog; users must not see products of unauthorized workshops.

CREATE TABLE IF NOT EXISTS workshop_products (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  workshop_id SMALLINT UNSIGNED NOT NULL,
  product_code VARCHAR(50) NOT NULL,
  product_name VARCHAR(200),
  product_type VARCHAR(100),
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_by_user_id BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uk_workshop_product (workshop_id, product_code),
  CONSTRAINT fk_wp_workshop FOREIGN KEY (workshop_id) REFERENCES workshops(id) ON DELETE RESTRICT,
  CONSTRAINT fk_wp_user FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Notes:
-- - ON DELETE RESTRICT on workshop_id prevents deleting a workshop that has products,
--   preserving product history.
-- - created_by_user_id is nullable with SET NULL so it can be cleared if the user is deleted.
-- - UNIQUE constraint ensures no duplicate product codes within a workshop.
-- - is_active soft-deletes products (0/1) rather than physical deletion.