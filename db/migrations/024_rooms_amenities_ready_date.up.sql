-- 024: two rooms columns the code already uses but no earlier migration added.
--   amenities            — items in the room as a JSON text array (app/owner/rooms, app/api/rooms, lib/inspections,
--                          app/explore/room). Stored with JSON.stringify and read with JSON.parse, so plain text.
--   ready_to_occupy_date — date a room under Maintenance becomes bookable again (app/api/rooms: compared with
--                          CURRENT_DATE(); the form sends YYYY-MM-DD).
-- Before this, they came from setup scripts that were removed in c1f5251: scripts/init_single_db.js created
-- rooms.amenities (longtext) and scripts/migrate-rule-16.js added rooms.ready_to_occupy_date (DATE NULL).
-- Adds only — existing rows get NULL; no row is changed. Safe to run again: each column is added only when
-- information_schema shows it is missing (a server that already has it, as kesorn_db on the dev machine does,
-- is left as it is).
-- Types: same as the dev database (amenities LONGTEXT NULL, ready_to_occupy_date DATE NULL); LONGTEXT works on MySQL
-- and MariaDB.
-- Run: mysql -u <user> -p <db> < db/migrations/024_rooms_amenities_ready_date.up.sql

SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'rooms' AND COLUMN_NAME = 'amenities');
SET @sql := IF(@has = 0,
  'ALTER TABLE rooms ADD COLUMN amenities LONGTEXT NULL',
  'SELECT ''024: rooms.amenities already exists — skipped'' AS note');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'rooms' AND COLUMN_NAME = 'ready_to_occupy_date');
SET @sql := IF(@has = 0,
  'ALTER TABLE rooms ADD COLUMN ready_to_occupy_date DATE NULL',
  'SELECT ''024: rooms.ready_to_occupy_date already exists — skipped'' AS note');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
