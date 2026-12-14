-- ═══════════════════════════════════════════════════════════════════════
-- SAVATCHI — OZIQ-OVQAT DO‘KONI UCHUN GRAMM BO‘YICHA SOTUV HIMOYASI
-- Migration: 20261206_food_gram_sales.sql (LOCAL ONLY — Production'ga ruxsatsiz yuborilmasin)
-- Izoh: Additive va idempotent migratsiya. Mavjud jadvallarni o'zgartirmaydi,
--   sales.note konvertidagi og'irlik snapshotini (weightGrams > 0, pricePerKg >= 0) tekshiradi.
-- ═══════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.validate_weighted_sale_note()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_prefix CONSTANT TEXT := '__SAVATCHI_SALE_V1__:';
  v_payload JSONB;
  v_meta JSONB;
  v_item JSONB;
  v_grams NUMERIC;
  v_kg_price NUMERIC;
BEGIN
  IF NEW.note IS NULL OR left(NEW.note, length(v_prefix)) <> v_prefix THEN
    RETURN NEW;
  END IF;

  BEGIN
    v_payload := substr(NEW.note, length(v_prefix) + 1)::JSONB;
  EXCEPTION WHEN others THEN
    RETURN NEW;
  END;

  v_meta := v_payload->'meta';
  IF v_meta IS NOT NULL AND coalesce((v_meta->>'isWeighted')::BOOLEAN, false) THEN
    v_grams := coalesce((v_meta->>'weightGrams')::NUMERIC, 0);
    v_kg_price := coalesce((v_meta->>'pricePerKg')::NUMERIC, 0);
    IF v_grams <= 0 OR v_grams <> floor(v_grams) THEN
      RAISE EXCEPTION 'Weighted sale meta weightGrams must be a positive integer (got %)', v_grams;
    END IF;
    IF v_kg_price < 0 THEN
      RAISE EXCEPTION 'Weighted sale meta pricePerKg must be >= 0 (got %)', v_kg_price;
    END IF;
  END IF;

  IF v_payload ? 'items' AND jsonb_typeof(v_payload->'items') = 'array' THEN
    FOR v_item IN SELECT value FROM jsonb_array_elements(v_payload->'items')
    LOOP
      IF coalesce((v_item->>'isWeighted')::BOOLEAN, false) THEN
        v_grams := coalesce((v_item->>'weightGrams')::NUMERIC, 0);
        v_kg_price := coalesce((v_item->>'pricePerKg')::NUMERIC, 0);
        IF v_grams <= 0 OR v_grams <> floor(v_grams) THEN
          RAISE EXCEPTION 'Weighted sale item weightGrams must be a positive integer (got %)', v_grams;
        END IF;
        IF v_kg_price < 0 THEN
          RAISE EXCEPTION 'Weighted sale item pricePerKg must be >= 0 (got %)', v_kg_price;
        END IF;
      END IF;
    END LOOP;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sales_validate_weighted_note ON public.sales;
CREATE TRIGGER trg_sales_validate_weighted_note
  BEFORE INSERT OR UPDATE ON public.sales
  FOR EACH ROW
  EXECUTE FUNCTION public.validate_weighted_sale_note();

COMMENT ON FUNCTION public.validate_weighted_sale_note() IS
  'Savatchi Oziq-ovqat do''konidagi gramm asosidagi savdo snapshotlarini (musbat butun gramm va >=0 kg narx) tekshiradi';
