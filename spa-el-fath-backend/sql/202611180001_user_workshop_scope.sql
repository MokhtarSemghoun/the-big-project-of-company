-- Production scope for users.
-- Additive and repeat-safe. No backfill: NULL means no workshop assigned.
SET @ddl = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE users ADD COLUMN workshop_id SMALLINT UNSIGNED NULL AFTER role_id', 'SELECT 1') FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'workshop_id');
PREPARE p2_stmt FROM @ddl;
EXECUTE p2_stmt;
DEALLOCATE PREPARE p2_stmt;

SET @ddl = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE users ADD INDEX idx_users_workshop (workshop_id)', 'SELECT 1') FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND INDEX_NAME = 'idx_users_workshop');
PREPARE p2_stmt FROM @ddl;
EXECUTE p2_stmt;
DEALLOCATE PREPARE p2_stmt;

SET @ddl = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE users ADD CONSTRAINT fk_users_workshop FOREIGN KEY (workshop_id) REFERENCES workshops(id) ON DELETE SET NULL ON UPDATE CASCADE', 'SELECT 1') FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND CONSTRAINT_NAME = 'fk_users_workshop' AND CONSTRAINT_TYPE = 'FOREIGN KEY');
PREPARE p2_stmt FROM @ddl;
EXECUTE p2_stmt;
DEALLOCATE PREPARE p2_stmt;
