-- Allow production pieces to be recorded without a machine.
-- Additive schema relaxation only: no data is read, changed or removed.
SET @ddl = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE production_pieces MODIFY COLUMN machine_id INT UNSIGNED NULL', 'SELECT 1') FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'production_pieces' AND COLUMN_NAME = 'machine_id' AND IS_NULLABLE = 'YES');
PREPARE p3_stmt FROM @ddl;
EXECUTE p3_stmt;
DEALLOCATE PREPARE p3_stmt;
