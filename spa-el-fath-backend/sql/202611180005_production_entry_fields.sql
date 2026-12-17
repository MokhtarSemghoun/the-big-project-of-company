-- Production entry fields. All changes are additive and repeat-safe.
-- Existing rows keep their meaning: one piece row equals quantity 1.
SET @ddl = 'ALTER TABLE production_sessions MODIFY COLUMN machine_id INT UNSIGNED NULL';
PREPARE p2_stmt FROM @ddl;
EXECUTE p2_stmt;
DEALLOCATE PREPARE p2_stmt;

SET @ddl = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE production_sessions ADD COLUMN line_id BIGINT UNSIGNED NULL AFTER machine_id', 'SELECT 1') FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'production_sessions' AND COLUMN_NAME = 'line_id');
PREPARE p2_stmt FROM @ddl;
EXECUTE p2_stmt;
DEALLOCATE PREPARE p2_stmt;

SET @ddl = (SELECT IF(COUNT(*) = 0, 'CREATE INDEX idx_ps_line ON production_sessions (line_id)', 'SELECT 1') FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'production_sessions' AND INDEX_NAME = 'idx_ps_line');
PREPARE p2_stmt FROM @ddl;
EXECUTE p2_stmt;
DEALLOCATE PREPARE p2_stmt;

SET @ddl = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE production_sessions ADD COLUMN line_key BIGINT UNSIGNED GENERATED ALWAYS AS (COALESCE(line_id, 0)) STORED AFTER line_id', 'SELECT 1') FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'production_sessions' AND COLUMN_NAME = 'line_key');
PREPARE p2_stmt FROM @ddl;
EXECUTE p2_stmt;
DEALLOCATE PREPARE p2_stmt;

SET @ddl = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE production_sessions ADD COLUMN machine_key BIGINT UNSIGNED GENERATED ALWAYS AS (COALESCE(machine_id, 0)) STORED AFTER machine_id', 'SELECT 1') FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'production_sessions' AND COLUMN_NAME = 'machine_key');
PREPARE p2_stmt FROM @ddl;
EXECUTE p2_stmt;
DEALLOCATE PREPARE p2_stmt;

SET @ddl = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE production_sessions ADD CONSTRAINT fk_ps_line FOREIGN KEY (line_id) REFERENCES production_lines(id) ON DELETE RESTRICT', 'SELECT 1') FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'production_sessions' AND CONSTRAINT_NAME = 'fk_ps_line' AND CONSTRAINT_TYPE = 'FOREIGN KEY');
PREPARE p2_stmt FROM @ddl;
EXECUTE p2_stmt;
DEALLOCATE PREPARE p2_stmt;

SET @ddl = (SELECT IF(
  (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'production_sessions' AND INDEX_NAME = 'uq_ps_session_key') > 0,
  'SELECT 1',
  IF(
    (SELECT COUNT(*) FROM (SELECT workshop_id, production_date, initial_shift, line_key, machine_key, COUNT(*) AS c FROM production_sessions GROUP BY workshop_id, production_date, initial_shift, line_key, machine_key HAVING c > 1) AS duplicates) > 0,
    'SELECT 1',
    'CREATE UNIQUE INDEX uq_ps_session_key ON production_sessions (workshop_id, production_date, initial_shift, line_key, machine_key)'
  )
));
PREPARE p2_stmt FROM @ddl;
EXECUTE p2_stmt;
DEALLOCATE PREPARE p2_stmt;

SET @ddl = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE production_pieces ADD COLUMN quantity DECIMAL(14,3) NOT NULL DEFAULT 1 AFTER product_type', 'SELECT 1') FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'production_pieces' AND COLUMN_NAME = 'quantity');
PREPARE p2_stmt FROM @ddl;
EXECUTE p2_stmt;
DEALLOCATE PREPARE p2_stmt;

SET @ddl = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE production_pieces ADD COLUMN reference_id BIGINT UNSIGNED NULL AFTER quantity', 'SELECT 1') FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'production_pieces' AND COLUMN_NAME = 'reference_id');
PREPARE p2_stmt FROM @ddl;
EXECUTE p2_stmt;
DEALLOCATE PREPARE p2_stmt;

SET @ddl = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE production_pieces ADD COLUMN line_id BIGINT UNSIGNED NULL AFTER reference_id', 'SELECT 1') FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'production_pieces' AND COLUMN_NAME = 'line_id');
PREPARE p2_stmt FROM @ddl;
EXECUTE p2_stmt;
DEALLOCATE PREPARE p2_stmt;

SET @ddl = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE production_pieces ADD COLUMN target_quantity DECIMAL(14,3) NULL AFTER line_id', 'SELECT 1') FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'production_pieces' AND COLUMN_NAME = 'target_quantity');
PREPARE p2_stmt FROM @ddl;
EXECUTE p2_stmt;
DEALLOCATE PREPARE p2_stmt;

SET @ddl = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE production_pieces ADD COLUMN accepted_quantity DECIMAL(14,3) NULL AFTER target_quantity', 'SELECT 1') FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'production_pieces' AND COLUMN_NAME = 'accepted_quantity');
PREPARE p2_stmt FROM @ddl;
EXECUTE p2_stmt;
DEALLOCATE PREPARE p2_stmt;

SET @ddl = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE production_pieces ADD COLUMN rejected_quantity DECIMAL(14,3) NULL AFTER accepted_quantity', 'SELECT 1') FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'production_pieces' AND COLUMN_NAME = 'rejected_quantity');
PREPARE p2_stmt FROM @ddl;
EXECUTE p2_stmt;
DEALLOCATE PREPARE p2_stmt;

SET @ddl = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE production_pieces ADD CONSTRAINT fk_pp_reference FOREIGN KEY (reference_id) REFERENCES product_references(id) ON DELETE RESTRICT ON UPDATE CASCADE', 'SELECT 1') FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'production_pieces' AND CONSTRAINT_NAME = 'fk_pp_reference' AND CONSTRAINT_TYPE = 'FOREIGN KEY');
PREPARE p2_stmt FROM @ddl;
EXECUTE p2_stmt;
DEALLOCATE PREPARE p2_stmt;

SET @ddl = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE production_pieces ADD CONSTRAINT fk_pp_line FOREIGN KEY (line_id) REFERENCES production_lines(id) ON DELETE RESTRICT ON UPDATE CASCADE', 'SELECT 1') FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'production_pieces' AND CONSTRAINT_NAME = 'fk_pp_line' AND CONSTRAINT_TYPE = 'FOREIGN KEY');
PREPARE p2_stmt FROM @ddl;
EXECUTE p2_stmt;
DEALLOCATE PREPARE p2_stmt;

SET @ddl = (SELECT IF(COUNT(*) = 0, 'CREATE INDEX idx_pp_reference ON production_pieces (reference_id)', 'SELECT 1') FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'production_pieces' AND INDEX_NAME = 'idx_pp_reference');
PREPARE p2_stmt FROM @ddl;
EXECUTE p2_stmt;
DEALLOCATE PREPARE p2_stmt;

SET @ddl = (SELECT IF(COUNT(*) = 0, 'CREATE INDEX idx_pp_line ON production_pieces (line_id)', 'SELECT 1') FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'production_pieces' AND INDEX_NAME = 'idx_pp_line');
PREPARE p2_stmt FROM @ddl;
EXECUTE p2_stmt;
DEALLOCATE PREPARE p2_stmt;

SET @ddl = (SELECT IF(COUNT(*) = 0, 'CREATE INDEX idx_pp_session_created ON production_pieces (production_session_id, created_at)', 'SELECT 1') FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'production_pieces' AND INDEX_NAME = 'idx_pp_session_created');
PREPARE p2_stmt FROM @ddl;
EXECUTE p2_stmt;
DEALLOCATE PREPARE p2_stmt;
