-- Add production_pieces.recorded_at. Additive, repeat-safe, forward-only.
-- The backend records and queries this column; the root schema dump includes it.
-- Existing rows keep NULL recorded_at; code falls back to created_at.

SET @ddl = (SELECT IF(
  COUNT(*) = 0,
  'ALTER TABLE production_pieces ADD COLUMN recorded_at DATETIME NULL AFTER notes',
  'SELECT 1'
)
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'production_pieces'
  AND COLUMN_NAME = 'recorded_at');
PREPARE stmt_pp_recorded_at FROM @ddl;
EXECUTE stmt_pp_recorded_at;
DEALLOCATE PREPARE stmt_pp_recorded_at;

SET @ddl = (SELECT IF(
  COUNT(*) = 0,
  'CREATE INDEX idx_pp_recorded_at ON production_pieces (recorded_at)',
  'SELECT 1'
)
FROM information_schema.STATISTICS
WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'production_pieces'
  AND INDEX_NAME = 'idx_pp_recorded_at');
PREPARE stmt_pp_recorded_at_idx FROM @ddl;
EXECUTE stmt_pp_recorded_at_idx;
DEALLOCATE PREPARE stmt_pp_recorded_at_idx;
