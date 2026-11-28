-- Savatchi POS — Orders: Add expected_arrival_date column
-- Migration: 20261128_orders_expected_arrival_date.sql
-- Description:
--   Adds expected_arrival_date (DATE) column to public.orders.
--   This column stores the expected delivery date for each order,
--   replacing the previous "Holat" (Status) select in the order form.
--   The column is nullable (not all orders have a known arrival date).
-- Prerequisites:
--   - 20261108_sales_debts_orders_rentals_installments.sql (orders table)
--   - 20261109_cloud_schema_alignment.sql (product, supplier, qty columns)
-- Safety:
--   - ADD COLUMN IF NOT EXISTS: fully idempotent, safe to re-run.
--   - No existing data is modified or deleted.
--   - No existing columns are altered.
--   - No RLS policies are changed.
--   - No DELETE permissions are affected.
-- ============================================================================

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS expected_arrival_date DATE;

-- Optional index for overdue-order queries (Dashboard alert performance)
CREATE INDEX IF NOT EXISTS idx_orders_expected_arrival
  ON public.orders(store_id, expected_arrival_date)
  WHERE expected_arrival_date IS NOT NULL;

-- Comment for documentation
COMMENT ON COLUMN public.orders.expected_arrival_date IS
  'Expected delivery/arrival date for the order. NULL means not set. '
  'Used to detect overdue orders on the Dashboard.';
