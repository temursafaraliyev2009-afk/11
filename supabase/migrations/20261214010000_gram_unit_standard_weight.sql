-- ═══════════════════════════════════════════════════════════════════════
-- SAVATCHI — GRAMM O'LCHOV BIRLIGI UCHUN 1 DONA STANDART OG'IRLIK HIMOYASI
-- Migration: 20261214010000_gram_unit_standard_weight.sql
-- (LOCAL ONLY — Production Supabase'da ruxsatsiz bajarilmasin)
-- Izoh: Additive va idempotent migratsiya. Mavjud narx, zaxira va RLS
-- siyosatlariga tegmaydi. `unitWeightGrams` qiymati `products.metadata`
-- ichida saqlanadi (bo'sh qoldirilganda standart 1000 gramm ishlatiladi).
-- ═══════════════════════════════════════════════════════════════════════

CREATE INDEX IF NOT EXISTS idx_products_store_unit_weight_grams_meta
  ON public.products (store_id, ((metadata->>'unitWeightGrams')))
  WHERE metadata ? 'unitWeightGrams';

CREATE OR REPLACE FUNCTION public.validate_product_unit_weight_grams_metadata()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_raw TEXT;
  v_weight NUMERIC;
BEGIN
  IF NEW.metadata IS NULL OR NOT (NEW.metadata ? 'unitWeightGrams') THEN
    RETURN NEW;
  END IF;

  v_raw := btrim(coalesce(NEW.metadata->>'unitWeightGrams', ''));
  IF v_raw = '' THEN
    RETURN NEW;
  END IF;

  IF v_raw !~ '^\d+(\.\d{1,3})?$' THEN
    RAISE EXCEPTION 'Invalid unitWeightGrams metadata value: %', v_raw;
  END IF;

  v_weight := v_raw::NUMERIC;
  IF v_weight <= 0 THEN
    RAISE EXCEPTION 'unitWeightGrams must be > 0 (got %)', v_weight;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_products_validate_unit_weight_grams_metadata ON public.products;
CREATE TRIGGER trg_products_validate_unit_weight_grams_metadata
  BEFORE INSERT OR UPDATE ON public.products
  FOR EACH ROW
  EXECUTE FUNCTION public.validate_product_unit_weight_grams_metadata();

COMMENT ON FUNCTION public.validate_product_unit_weight_grams_metadata() IS
  'Savatchi gramm o''lchov birligidagi mahsulotlarning metadata.unitWeightGrams qiymatini (> 0) tekshiradi';
