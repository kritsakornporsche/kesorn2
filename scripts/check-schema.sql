-- check-schema.sql — read-only check before deploying / running migrations (only SELECTs; nothing is written).
-- Lists every table / column the app code uses that the database it runs on does not have. Prints one row "ครบ" when
-- nothing is missing. The list is the columns that migrations 001–023 do not add (the base schema came from setup
-- scripts removed in c1f5251; see docs/review/schema-gaps-29d.md on the dev machine) plus the columns of 023, 024 and 025.
-- A table row with column NULL checks that the table exists.
-- Run: mysql -u <user> -p <db> < scripts/check-schema.sql
-- Items: 105

WITH expected (tbl, col) AS (
            SELECT 'announcements', 'category'
  UNION ALL SELECT 'announcements', 'is_active'
  UNION ALL SELECT 'announcement_reads', 'tenant_id'
  UNION ALL SELECT 'bills', 'room_number'
  UNION ALL SELECT 'bills', 'water_units'
  UNION ALL SELECT 'bills', 'electric_units'
  UNION ALL SELECT 'bills', 'water_amount'
  UNION ALL SELECT 'bills', 'electric_amount'
  UNION ALL SELECT 'bills', 'room_amount'
  UNION ALL SELECT 'bills', 'bill_type'
  UNION ALL SELECT 'bills', 'slip_verified'
  UNION ALL SELECT 'bills', 'slip_verified_at'
  UNION ALL SELECT 'bills', 'slip_data'
  UNION ALL SELECT 'bills', 'slipok_trans_ref'
  UNION ALL SELECT 'bills', 'common_fee'
  UNION ALL SELECT 'bills', 'penalty_amount'
  UNION ALL SELECT 'bills', 'days_overdue'
  UNION ALL SELECT 'bills', 'is_first_bill'
  UNION ALL SELECT 'bill_corrections', NULL
  UNION ALL SELECT 'booking_progress', 'user_email'
  UNION ALL SELECT 'booking_progress', 'current_step'
  UNION ALL SELECT 'booking_progress', 'booking_data'
  UNION ALL SELECT 'booking_progress', 'updated_at'
  UNION ALL SELECT 'chat_messages', 'image_url'
  UNION ALL SELECT 'cleaning_jobs', 'cost'
  UNION ALL SELECT 'cleaning_jobs', 'bill_id'
  UNION ALL SELECT 'cleaning_jobs', 'job_type'
  UNION ALL SELECT 'contracts', 'contract_file_url'
  UNION ALL SELECT 'contracts', 'renewal_requested'
  UNION ALL SELECT 'contracts', 'renewal_note'
  UNION ALL SELECT 'contracts', 'parent_contract_id'
  UNION ALL SELECT 'contracts', 'slip_url'
  UNION ALL SELECT 'contracts', 'id_card_number'
  UNION ALL SELECT 'contracts', 'tenant_address'
  UNION ALL SELECT 'contracts', 'id_card_image'
  UNION ALL SELECT 'contracts', 'parent_phone'
  UNION ALL SELECT 'conversations', 'guest_id'
  UNION ALL SELECT 'dormitory_packages', NULL
  UNION ALL SELECT 'dormitory_profile', 'name'
  UNION ALL SELECT 'dormitory_profile', 'address'
  UNION ALL SELECT 'dormitory_profile', 'phone'
  UNION ALL SELECT 'dormitory_profile', 'tax_id'
  UNION ALL SELECT 'dormitory_profile', 'promptpay_name'
  UNION ALL SELECT 'dormitory_profile', 'ocr_api_key'
  UNION ALL SELECT 'dormitory_profile', 'ocr_provider'
  UNION ALL SELECT 'dormitory_profile', 'common_fee'
  UNION ALL SELECT 'dormitory_registry', 'owner_email'
  UNION ALL SELECT 'dormitory_registry', 'owner_name'
  UNION ALL SELECT 'dormitory_registry', 'name'
  UNION ALL SELECT 'dormitory_rules', 'description'
  UNION ALL SELECT 'dormitory_rules', 'category'
  UNION ALL SELECT 'dormitory_rules', 'fine_amount'
  UNION ALL SELECT 'dormitory_rules', 'sort_order'
  UNION ALL SELECT 'dormitory_rules', 'updated_at'
  UNION ALL SELECT 'keepers', 'name'
  UNION ALL SELECT 'keepers', 'email'
  UNION ALL SELECT 'keepers', 'phone'
  UNION ALL SELECT 'maintenance_requests', 'cost'
  UNION ALL SELECT 'maintenance_requests', 'bill_id'
  UNION ALL SELECT 'maintenance_requests', 'notes'
  UNION ALL SELECT 'maintenance_requests', 'photo_url'
  UNION ALL SELECT 'meter_readings', 'units_used'
  UNION ALL SELECT 'meter_readings', 'photo_url'
  UNION ALL SELECT 'move_out_requests', 'desired_date'
  UNION ALL SELECT 'move_out_requests', 'promptpay_target'
  UNION ALL SELECT 'move_out_requests', 'promptpay_name'
  UNION ALL SELECT 'move_out_requests', 'bank_name'
  UNION ALL SELECT 'move_out_requests', 'contract_id'
  UNION ALL SELECT 'move_out_requests', 'deposit_amount'
  UNION ALL SELECT 'move_out_requests', 'unpaid_bills_total'
  UNION ALL SELECT 'move_out_requests', 'penalty_amount'
  UNION ALL SELECT 'move_out_requests', 'net_refund_amount'
  UNION ALL SELECT 'move_out_requests', 'is_contract_completed'
  UNION ALL SELECT 'move_out_requests', 'refund_qr_payload'
  UNION ALL SELECT 'move_out_requests', 'inspection_notes'
  UNION ALL SELECT 'move_out_requests', 'refunded_at'
  UNION ALL SELECT 'move_out_requests', 'electric_prev_unit'
  UNION ALL SELECT 'move_out_requests', 'electric_new_unit'
  UNION ALL SELECT 'move_out_requests', 'electric_units_used'
  UNION ALL SELECT 'move_out_requests', 'electric_amount'
  UNION ALL SELECT 'move_out_requests', 'water_amount'
  UNION ALL SELECT 'move_out_requests', 'common_fee'
  UNION ALL SELECT 'move_out_requests', 'room_rent_amount'
  UNION ALL SELECT 'move_out_requests', 'extra_damage_amount'
  UNION ALL SELECT 'move_out_requests', 'extra_damage_note'
  UNION ALL SELECT 'move_out_requests', 'total_expenses'
  UNION ALL SELECT 'move_out_requests', 'ready_to_occupy_date'
  UNION ALL SELECT 'move_out_requests', 'move_out_type'
  UNION ALL SELECT 'move_out_requests', 'settlement_type'
  UNION ALL SELECT 'move_out_requests', 'settlement_status'
  UNION ALL SELECT 'notifications', 'type'
  UNION ALL SELECT 'notifications', 'link'
  UNION ALL SELECT 'rooms', 'ready_to_occupy_date'
  UNION ALL SELECT 'rooms', 'deposit_amount'
  UNION ALL SELECT 'rooms', 'water_rate'
  UNION ALL SELECT 'rooms', 'common_fee'
  UNION ALL SELECT 'tenants', 'name'
  UNION ALL SELECT 'tenants', 'email'
  UNION ALL SELECT 'tenants', 'phone'
  UNION ALL SELECT 'tenants', 'address'
  UNION ALL SELECT 'users', 'bio'
  UNION ALL SELECT 'users', 'parent_phone'
  UNION ALL SELECT 'users', 'party_data'
  UNION ALL SELECT 'rooms', 'amenities'
  UNION ALL SELECT 'rooms', 'booking_fee'
),
missing AS (
  SELECT e.tbl, e.col
  FROM expected e
  WHERE (e.col IS NULL AND NOT EXISTS (
          SELECT 1 FROM information_schema.TABLES t
          WHERE t.TABLE_SCHEMA = DATABASE() AND CONVERT(t.TABLE_NAME USING utf8mb4) COLLATE utf8mb4_general_ci = CONVERT(e.tbl USING utf8mb4) COLLATE utf8mb4_general_ci))
     OR (e.col IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM information_schema.COLUMNS c
          WHERE c.TABLE_SCHEMA = DATABASE() AND CONVERT(c.TABLE_NAME USING utf8mb4) COLLATE utf8mb4_general_ci = CONVERT(e.tbl USING utf8mb4) COLLATE utf8mb4_general_ci
            AND CONVERT(c.COLUMN_NAME USING utf8mb4) COLLATE utf8mb4_general_ci = CONVERT(e.col USING utf8mb4) COLLATE utf8mb4_general_ci))
)
SELECT CONCAT('ขาด: ', tbl, '.', IFNULL(col, '* (ทั้งตาราง)')) AS result FROM missing
UNION ALL
SELECT CONCAT('ครบ (', (SELECT COUNT(*) FROM expected), ' รายการ)') FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM missing);
