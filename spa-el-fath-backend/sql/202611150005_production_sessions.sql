-- Migration: 202611150002_production_sessions
-- Additive, repeat-safe: tracks production sessions per workshop/machine/date.
-- Purpose: A production session groups multiple production activities together.
-- User selects workshop, machine, date, and initial shift once.
-- current_shift may change during the session (shift changes affect only new pieces).

CREATE TABLE IF NOT EXISTS production_sessions (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  workshop_id SMALLINT UNSIGNED NOT NULL,
  machine_id INT UNSIGNED NOT NULL,
  production_date DATE NOT NULL,
  initial_shift ENUM('day','evening','night') NOT NULL DEFAULT 'day',
  current_shift ENUM('day','evening','night') NOT NULL DEFAULT 'day',
  created_by_user_id BIGINT UNSIGNED NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_ps_workshop FOREIGN KEY (workshop_id) REFERENCES workshops(id) ON DELETE RESTRICT,
  CONSTRAINT fk_ps_machine FOREIGN KEY (machine_id) REFERENCES machines(id) ON DELETE RESTRICT,
  CONSTRAINT fk_ps_user FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Notes:
-- - ON DELETE RESTRICT on workshop_id and machine_id prevents deleting a workshop/machine
--   that has active production sessions, preserving production history.
-- - created_by_user_id is NOT NULL with RESTRICT so if a user is deleted, their sessions
--   cannot be deleted; they remain as historical orphan references (or are handled by app logic).
-- - production_date is set once at session start and never changes.
-- - current_shift may be updated via shift-change workflow; new pieces record the active shift.