-- 025: rooms.booking_fee — the booking fee of each room. The code already uses it (app/api/rooms, app/api/rooms/[id],
--   app/api/rooms/batch, app/api/owner/rooms/[id]/detail, lib/bookings via bookingFeeFor in lib/billing) but no migration
--   added it, so a database without it fails on booking requests and room saves ("Unknown column 'booking_fee'").
-- Adds only — existing rows get NULL, which the code reads as the default fee (COALESCE(booking_fee, 1000) /
--   bookingFeeFor). No row is changed. Safe to run again: the column is added only when information_schema shows it is
--   missing (a server that already has it is left as it is).
-- Type: DECIMAL(10,2) NULL, the same as the other money columns of rooms.
-- Run: mysql -u <user> -p <db> < db/migrations/025_rooms_booking_fee.up.sql

SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'rooms' AND COLUMN_NAME = 'booking_fee');
SET @sql := IF(@has = 0,
  'ALTER TABLE rooms ADD COLUMN booking_fee DECIMAL(10,2) NULL',
  'SELECT ''025: rooms.booking_fee already exists — skipped'' AS note');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
