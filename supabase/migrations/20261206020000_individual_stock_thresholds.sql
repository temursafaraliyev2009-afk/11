-- ═══════════════════════════════════════════════════════════════════════
-- SAVATCHI — INDIVIDUAL "MIQDOR HISOBI" (KAM / YETARLI) CHEGARALARI VA STATUS
-- Migration: 20261206_individual_stock_thresholds.sql (LOCAL ONLY — Production'ga yuborilmasin)
-- Izoh: Additive va idempotent migratsiya.
--   - products.metadata.lowStockThreshold va sufficientStockThreshold ni tekshiradi (low >= 0, sufficient > low)
--   - sync_product_status() funksiyasini individual chegaralarga moslashtiradi:
--     stock <= 0 => 'Tugagan'
--     0 < stock < sufficientStockThreshold => 'Kam'
--     stock >= sufficientStockThreshold => 'Yetarli'
-- ═══════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.validate_product_stock_thresholds_metadata()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_raw_low TEXT;
  v_raw_suff TEXT;
  v_low NUMERIC;
  v_suff NUMERIC;
BEGIN
  IF NEW.metadata IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.metadata ? 'lowStockThreshold' THEN
    v_raw_low := btrim(coalesce(NEW.metadata->>'lowStockThreshold', ''));
    IF v_raw_low <> '' THEN
      IF v_raw_low !~ '^-?\d+(\.\d{1,6})?$' THEN
        RAISE EXCEPTION 'Invalid lowStockThreshold metadata value: %', v_raw_low;
      END IF;
      v_low := v_raw_low::NUMERIC;
      IF v_low < 0 THEN
        RAISE EXCEPTION 'lowStockThreshold must be >= 0 (got %)', v_low;
      END IF;
    END IF;
  END IF;

  IF NEW.metadata ? 'sufficientStockThreshold' THEN
    v_raw_suff := btrim(coalesce(NEW.metadata->>'sufficientStockThreshold', ''));
    IF v_raw_suff <> '' THEN
      IF v_raw_suff !~ '^-?\d+(\.\d{1,6})?$' THEN
        RAISE EXCEPTION 'Invalid sufficientStockThreshold metadata value: %', v_raw_suff;
      END IF;
      v_suff := v_raw_suff::NUMERIC;
      IF v_low IS NOT NULL AND v_suff <= v_low THEN
        RAISE EXCEPTION 'sufficientStockThreshold (%) must be strictly greater than lowStockThreshold (%)', v_suff, v_low;
      END IF;
      IF NEW.min_stock IS NOT NULL AND v_low IS NULL AND v_suff <= NEW.min_stock THEN
        RAISE EXCEPTION 'sufficientStockThreshold (%) must be > min_stock (%)', v_suff, NEW.min_stock;
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_products_validate_stock_thresholds ON public.products;
CREATE TRIGGER trg_products_validate_stock_thresholds
  BEFORE INSERT OR UPDATE ON public.products
  FOR EACH ROW
  EXECUTE FUNCTION public.validate_product_stock_thresholds_metadata();

CREATE OR REPLACE FUNCTION public.sync_product_status()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_suff NUMERIC;
  v_raw_suff TEXT;
BEGIN
  IF NEW.status != 'Nofaol' THEN
    IF NEW.stock <= 0 THEN
      NEW.status := 'Tugagan';
    ELSE
      v_raw_suff := CASE
        WHEN NEW.metadata IS NOT NULL AND (NEW.metadata ? 'sufficientStockThreshold')
          THEN btrim(coalesce(NEW.metadata->>'sufficientStockThreshold', ''))
        ELSE NULL
      END;

      IF v_raw_suff IS NOT NULL AND v_raw_suff ~ '^\d+(\.\d{1,6})?$' THEN
        v_suff := v_raw_suff::NUMERIC;
        IF NEW.stock < v_suff THEN
          NEW.status := 'Kam';
        ELSE
          NEW.status := 'Yetarli';
        END IF;
      ELSIF NEW.stock <= coalesce(NEW.min_stock, 5) THEN
        NEW.status := 'Kam';
      ELSE
        NEW.status := 'Yetarli';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_product_status ON public.products;
CREATE TRIGGER trg_sync_product_status
  BEFORE INSERT OR UPDATE OF stock, min_stock, metadata ON public.products
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_product_status();
