-- 025 rollback: removes rooms.booking_fee. THIS DELETES EACH ROOM'S BOOKING FEE (rooms fall back to the default fee),
-- including on servers where the column existed before 025. Only run it on a database where 025 itself added it.
-- Safe to run again: the column is dropped only when present.
-- Run: mysql -u <user> -p <db> < db/migrations/025_rooms_booking_fee.down.sql

SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'rooms' AND COLUMN_NAME = 'booking_fee');
SET @sql := IF(@has = 1,
  'ALTER TABLE rooms DROP COLUMN booking_fee',
  'SELECT ''025 down: rooms.booking_fee not present — skipped'' AS note');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
