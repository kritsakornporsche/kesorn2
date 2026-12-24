-- 024 rollback: removes rooms.amenities and rooms.ready_to_occupy_date. THIS DELETES THEIR DATA (room items lists and
-- ready dates), including on servers where the columns existed before 024 (added by the old setup scripts).
-- Only run it on a database where 024 itself added them. Safe to run again: each column is dropped only when present.
-- Run: mysql -u <user> -p <db> < db/migrations/024_rooms_amenities_ready_date.down.sql

SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'rooms' AND COLUMN_NAME = 'ready_to_occupy_date');
SET @sql := IF(@has = 1,
  'ALTER TABLE rooms DROP COLUMN ready_to_occupy_date',
  'SELECT ''024 down: rooms.ready_to_occupy_date not present — skipped'' AS note');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'rooms' AND COLUMN_NAME = 'amenities');
SET @sql := IF(@has = 1,
  'ALTER TABLE rooms DROP COLUMN amenities',
  'SELECT ''024 down: rooms.amenities not present — skipped'' AS note');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
