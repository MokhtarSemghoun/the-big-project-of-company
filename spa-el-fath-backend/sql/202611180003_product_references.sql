-- Product references and their nominal weights. Empty by design.
CREATE TABLE IF NOT EXISTS product_references (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  product_id BIGINT UNSIGNED NOT NULL,
  reference_code VARCHAR(50) NOT NULL,
  reference_name VARCHAR(150) NULL,
  weight DECIMAL(10,3) NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_pr_product_code (product_id, reference_code),
  CONSTRAINT fk_pr_product FOREIGN KEY (product_id) REFERENCES workshop_products(id) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
