-- ═══════════════════════════════════════════════════════════════════════
-- SAVATCHI — MAHSULOTLARGA FOIZLI CHEGIRMA HIMOYASI VA INDEKS
-- Migration: 20261206_product_discount_guard.sql (LOCAL ONLY — Production'ga ruxsatsiz yuborilmasin)
-- Izoh: Additive va idempotent migratsiya. Mavjud narx, zaxira va RLS siyosatlariga tegmaydi.
-- Chegirma foizi mahsulot metadata->>'discountPercent' maydonida (0..99) saqlanadi.
-- ═══════════════════════════════════════════════════════════════════════

CREATE INDEX IF NOT EXISTS idx_products_store_discount_meta
  ON public.products (store_id, ((metadata->>'discountPercent')))
  WHERE metadata ? 'discountPercent';

CREATE OR REPLACE FUNCTION public.validate_product_discount_metadata()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_raw TEXT;
  v_pct NUMERIC;
BEGIN
  IF NEW.metadata IS NULL OR NOT (NEW.metadata ? 'discountPercent') THEN
    RETURN NEW;
  END IF;

  v_raw := btrim(coalesce(NEW.metadata->>'discountPercent', ''));
  IF v_raw = '' THEN
    RETURN NEW;
  END IF;

  IF v_raw !~ '^\d+(\.\d{1,2})?$' THEN
    RAISE EXCEPTION 'Invalid discountPercent metadata value: %', v_raw;
  END IF;

  v_pct := v_raw::NUMERIC;
  IF v_pct < 0 OR v_pct >= 100 THEN
    RAISE EXCEPTION 'discountPercent must be >= 0 and < 100 (got %)', v_pct;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_products_validate_discount_metadata ON public.products;
CREATE TRIGGER trg_products_validate_discount_metadata
  BEFORE INSERT OR UPDATE ON public.products
  FOR EACH ROW
  EXECUTE FUNCTION public.validate_product_discount_metadata();

COMMENT ON FUNCTION public.validate_product_discount_metadata() IS
  'Savatchi mahsulotlarining metadata.discountPercent qiymatini 0..99 oralig''ida server tomonidan tekshiradi';
