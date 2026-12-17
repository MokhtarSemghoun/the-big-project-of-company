-- Which products each production line can make. Empty by design.
CREATE TABLE IF NOT EXISTS production_line_products (
  line_id BIGINT UNSIGNED NOT NULL,
  product_id BIGINT UNSIGNED NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (line_id, product_id),
  CONSTRAINT fk_plp_line FOREIGN KEY (line_id) REFERENCES production_lines(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT fk_plp_product FOREIGN KEY (product_id) REFERENCES workshop_products(id) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
