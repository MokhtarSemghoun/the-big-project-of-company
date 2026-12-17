-- Production workspace core (P1): additive, repeat-safe, forward-only.
-- 1) Add the optional note column the recording form uses.
-- 2) Add the dedicated production_operator role (no user is assigned here).
-- 3) Seed the 17 supplied product dimensions for workshop 8 (ATELIER LAOUATE)
--    without touching the existing product id = 1 or any other row.
-- 4) Link the seeded products (and the preserved id = 1 product) to line 1.
-- No DELETE, no UPDATE, no column removal and no legacy table change.

SET @ddl = (SELECT IF(
  COUNT(*) = 0,
  'ALTER TABLE production_pieces ADD COLUMN notes VARCHAR(500) NULL AFTER rejected_quantity',
  'SELECT 1'
)
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'production_pieces'
  AND COLUMN_NAME = 'notes');
PREPARE p1_stmt FROM @ddl;
EXECUTE p1_stmt;
DEALLOCATE PREPARE p1_stmt;

INSERT INTO roles (code, name)
SELECT 'production_operator', 'Production operator'
WHERE NOT EXISTS (SELECT 1 FROM roles WHERE code = 'production_operator');

-- Deduplicate on workshop + product_code OR an existing product_name carrying
-- the same dimension. Existing rows are never updated or overwritten, so
-- product id = 1 (product_code "3", product_name "400/100/1.65") is preserved.
INSERT INTO workshop_products (workshop_id, product_code, product_name, product_type, is_active, created_by_user_id)
SELECT 8, candidate.code, NULL, NULL, 1, NULL
FROM (
  SELECT '400/100/1.65' AS code
  UNION ALL SELECT '350/100/1.65'
  UNION ALL SELECT '700/30/3'
  UNION ALL SELECT '650/67/3'
  UNION ALL SELECT '300/67/3'
  UNION ALL SELECT '200/1.7/1.8'
  UNION ALL SELECT '200/1.8/1.8'
  UNION ALL SELECT '200/100/2'
  UNION ALL SELECT '300/100/1.85'
  UNION ALL SELECT '400/100/1.85'
  UNION ALL SELECT '300/100/1.95'
  UNION ALL SELECT '200/12/2'
  UNION ALL SELECT '250/15/2'
  UNION ALL SELECT '200/100/1.55'
  UNION ALL SELECT '200/2/1.8'
  UNION ALL SELECT '250/2/2'
  UNION ALL SELECT '250/12/2'
) AS candidate
WHERE NOT EXISTS (
  SELECT 1 FROM workshop_products existing
  WHERE existing.workshop_id = 8
    AND (existing.product_code = candidate.code OR existing.product_name = candidate.code)
);

INSERT IGNORE INTO production_line_products (line_id, product_id)
SELECT line.id, product.id
FROM production_lines line
JOIN workshop_products product ON product.workshop_id = line.workshop_id
WHERE line.id = 1
  AND line.workshop_id = 8
  AND (
    product.product_code IN (
      '400/100/1.65', '350/100/1.65', '700/30/3', '650/67/3',
      '300/67/3', '200/1.7/1.8', '200/1.8/1.8', '200/100/2',
      '300/100/1.85', '400/100/1.85', '300/100/1.95', '200/12/2',
      '250/15/2', '200/100/1.55', '200/2/1.8', '250/2/2', '250/12/2'
    )
    OR product.product_name = '400/100/1.65'
  );
