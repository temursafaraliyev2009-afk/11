-- ═══════════════════════════════════════════════════════════════════════════
-- SAVATCHI MIGRATION: 20261216010000_exact_gram_unit_stock_precision.sql (LOCAL ONLY)
-- Maqsad:
--   1. Avvalgi 20261207_atomic_stock_delta_and_cancel_sale.sql migratsiyasidagi
--      ROUND(..., 3) tufayli kelib chiqqan gramm qoldig'i siljishini (masalan:
--      1500g - 500g -> 0.667, keyingi 500g -> 0.334 = 501g) bartaraf etish.
--   2. Barcha RPC imzolari va qaytish formatini 100% saqlagan holda (additive /
--      CREATE OR REPLACE FUNCTION) _pos_apply_stock_updates ichida:
--      - stock aniqligini ROUND(..., 6) ga oshirish;
--      - "gramm" mahsulotlari uchun metadata.stockGrams va stock ustunini
--        bir vaqtda atomik sinxronlash (delta_grams yoki snapped delta orqali).
--   3. pos_cancel_sale_with_stock_rpc server fallbackida ham soldGrams ni
--      delta_grams sifatida tiklash.
-- ESLATMA: Production Supabase'ga ruxsatsiz yuborilmasin. Idempotent va mos.
-- ═══════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public._pos_apply_stock_updates(
  p_store_id TEXT,
  p_stock_updates JSONB
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_item JSONB;
  v_prod_id TEXT;
  v_op_id TEXT;
  v_claimed_op TEXT;
  v_raw_delta TEXT;
  v_raw_delta_grams TEXT;
  v_raw_new_stock_grams TEXT;
  v_delta NUMERIC;
  v_delta_grams NUMERIC;
  v_candidate_stock NUMERIC;
  v_candidate_grams NUMERIC;
  v_new_stock NUMERIC;
  v_new_grams NUMERIC;
  v_old_grams NUMERIC;
  v_unit_weight NUMERIC;
  v_raw_unit_w TEXT;
  v_raw_meta_sg TEXT;
  v_meta_sg NUMERIC;
  v_is_gram BOOLEAN;
  v_status TEXT;
  v_next_metadata JSONB;
  v_prod RECORD;
BEGIN
  IF p_stock_updates IS NULL OR jsonb_typeof(p_stock_updates) <> 'array' THEN
    RETURN;
  END IF;

  FOR v_item IN SELECT value FROM jsonb_array_elements(p_stock_updates)
  LOOP
    v_prod_id := NULLIF(trim(COALESCE(v_item->>'id', '')), '');
    IF v_prod_id IS NULL THEN
      CONTINUE;
    END IF;

    -- Idempotency: agar op_id berilgan va avval qo'llangan bo'lsa, qayta delta yozilmaydi
    v_op_id := NULLIF(trim(COALESCE(v_item->>'op_id', '')), '');
    IF v_op_id IS NOT NULL THEN
      v_claimed_op := NULL;
      INSERT INTO public.pos_stock_applied_ops (store_id, op_id)
      VALUES (p_store_id, v_op_id)
      ON CONFLICT (store_id, op_id) DO NOTHING
      RETURNING op_id INTO v_claimed_op;

      IF v_claimed_op IS NULL THEN
        CONTINUE;
      END IF;
    END IF;

    SELECT unit, stock, status, store_type, metadata
    INTO v_prod
    FROM public.products
    WHERE store_id = p_store_id AND id = v_prod_id
    FOR UPDATE;

    IF NOT FOUND THEN
      CONTINUE;
    END IF;

    v_is_gram := lower(btrim(coalesce(v_prod.unit, ''))) IN ('gramm', 'gram', 'gr', 'g');
    v_next_metadata := COALESCE(v_prod.metadata, '{}'::jsonb);

    IF v_is_gram THEN
      -- Standart 1 dona og'irligini aniqlash (default 1000 g)
      v_unit_weight := 1000;
      IF v_next_metadata ? 'unitWeightGrams' THEN
        v_raw_unit_w := btrim(coalesce(v_next_metadata->>'unitWeightGrams', ''));
        IF v_raw_unit_w ~ '^\d+(\.\d{1,3})?$' AND v_raw_unit_w::NUMERIC > 0 THEN
          v_unit_weight := v_raw_unit_w::NUMERIC;
        END IF;
      END IF;

      -- Hozirgi jami grammni aniqlash (metadata.stockGrams stock bilan mos bo'lsa ustuvor)
      v_old_grams := ROUND(GREATEST(0, COALESCE(v_prod.stock, 0)) * v_unit_weight, 3);
      IF v_next_metadata ? 'stockGrams' THEN
        v_raw_meta_sg := btrim(coalesce(v_next_metadata->>'stockGrams', ''));
        IF v_raw_meta_sg ~ '^\d+(\.\d{1,3})?$' THEN
          v_meta_sg := v_raw_meta_sg::NUMERIC;
          IF ABS((v_meta_sg / v_unit_weight) - COALESCE(v_prod.stock, 0)) <= 0.002 THEN
            v_old_grams := ROUND(GREATEST(0, v_meta_sg), 3);
          END IF;
        END IF;
      END IF;

      v_raw_delta_grams := NULLIF(trim(COALESCE(v_item->>'delta_grams', '')), '');
      v_raw_delta := NULLIF(trim(COALESCE(v_item->>'delta', '')), '');
      v_raw_new_stock_grams := NULLIF(trim(COALESCE(v_item->>'new_stock_grams', '')), '');

      IF v_raw_delta_grams IS NOT NULL THEN
        v_delta_grams := v_raw_delta_grams::NUMERIC;
        v_candidate_grams := v_old_grams + v_delta_grams;
        IF v_delta_grams < 0 AND v_candidate_grams < -0.01 THEN
          RAISE EXCEPTION 'Omborda yetarli qoldiq mavjud emas (%): mavjud % g, so''ralgan % g.',
            v_prod_id, v_old_grams, ABS(v_delta_grams)
            USING ERRCODE = '23514';
        END IF;
        v_new_grams := trim_scale(ROUND(GREATEST(0, v_candidate_grams), 3));
        v_new_stock := trim_scale(ROUND(v_new_grams / v_unit_weight, 6));
      ELSIF v_raw_delta IS NOT NULL THEN
        v_delta := v_raw_delta::NUMERIC;
        v_candidate_stock := COALESCE(v_prod.stock, 0) + v_delta;
        IF v_delta < 0 AND v_candidate_stock < -0.0001 THEN
          RAISE EXCEPTION 'Omborda yetarli qoldiq mavjud emas (%): mavjud %, so''ralgan %.',
            v_prod_id, COALESCE(v_prod.stock, 0), ABS(v_delta)
            USING ERRCODE = '23514';
        END IF;
        v_delta_grams := v_delta * v_unit_weight;
        -- 6 xonali kasr dona deltasidan kelgan butun grammga yaqin shovqinni (masalan -0.333333 * 1500 = -499.9995) tuzatish
        IF ABS(v_delta_grams - ROUND(v_delta_grams, 0)) <= 0.015 THEN
          v_delta_grams := ROUND(v_delta_grams, 0);
        END IF;
        v_new_grams := trim_scale(ROUND(GREATEST(0, v_old_grams + v_delta_grams), 3));
        v_new_stock := trim_scale(ROUND(v_new_grams / v_unit_weight, 6));
      ELSIF v_raw_new_stock_grams IS NOT NULL THEN
        v_new_grams := trim_scale(ROUND(GREATEST(0, v_raw_new_stock_grams::NUMERIC), 3));
        v_new_stock := trim_scale(ROUND(v_new_grams / v_unit_weight, 6));
      ELSE
        v_new_stock := trim_scale(ROUND(GREATEST(0, COALESCE((v_item->>'new_stock')::NUMERIC, 0)), 6));
        v_new_grams := trim_scale(ROUND(GREATEST(0, v_new_stock * v_unit_weight), 3));
      END IF;

      v_next_metadata := jsonb_set(v_next_metadata, '{stockGrams}', to_jsonb(v_new_grams), true);
    ELSE
      v_raw_delta := NULLIF(trim(COALESCE(v_item->>'delta', '')), '');
      IF v_raw_delta IS NOT NULL THEN
        v_delta := v_raw_delta::NUMERIC;
        v_candidate_stock := COALESCE(v_prod.stock, 0) + v_delta;
        IF v_delta < 0 AND v_candidate_stock < -0.0001 THEN
          RAISE EXCEPTION 'Omborda yetarli qoldiq mavjud emas (%): mavjud %, so''ralgan %.',
            v_prod_id, COALESCE(v_prod.stock, 0), ABS(v_delta)
            USING ERRCODE = '23514';
        END IF;
        v_new_stock := trim_scale(ROUND(GREATEST(0, v_candidate_stock), 6));
      ELSE
        v_new_stock := trim_scale(ROUND(GREATEST(0, COALESCE((v_item->>'new_stock')::NUMERIC, 0)), 6));
      END IF;
    END IF;

    v_status := public.resolve_product_status_sql(
      p_store_id,
      v_prod.status,
      v_new_stock,
      v_prod.store_type,
      v_next_metadata
    );

    UPDATE public.products
    SET
      stock = v_new_stock,
      status = v_status,
      metadata = v_next_metadata,
      updated_at = now()
    WHERE store_id = p_store_id AND id = v_prod_id;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public._pos_apply_stock_updates(TEXT, JSONB) FROM PUBLIC, anon, authenticated;

-- Savdo bekor qilinganda note ichidagi soldGrams ni ham aniq delta_grams sifatida tiklash
CREATE OR REPLACE FUNCTION public.pos_cancel_sale_with_stock_rpc(
  p_store_id TEXT,
  p_sale_id TEXT,
  p_stock_updates JSONB DEFAULT '[]'::jsonb,
  p_op_id TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_sale_id TEXT;
  v_deleted RECORD;
  v_effective_updates JSONB := '[]'::jsonb;
  v_item JSONB;
  v_prod_id TEXT;
  v_norm_updates JSONB := '[]'::jsonb;
  v_note_prefix CONSTANT TEXT := '__SAVATCHI_SALE_V1__:';
  v_note_payload JSONB;
  v_raw_qty NUMERIC;
  v_raw_grams NUMERIC;
  v_idx INTEGER := 0;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_store_member(p_store_id) THEN
    RAISE EXCEPTION 'Ruxsat rad etildi: foydalanuvchi ushbu do''kon a''zosi emas (%).', p_store_id
      USING ERRCODE = '42501';
  END IF;

  v_sale_id := NULLIF(trim(COALESCE(p_sale_id, '')), '');
  IF v_sale_id IS NULL THEN
    RAISE EXCEPTION 'Savdo ID si bo''sh bo''lishi mumkin emas.' USING ERRCODE = '22P02';
  END IF;

  DELETE FROM public.sales
  WHERE store_id = p_store_id AND id = v_sale_id
  RETURNING * INTO v_deleted;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'ok', true,
      'id', v_sale_id,
      'already_cancelled', true,
      'restored', false
    );
  END IF;

  IF COALESCE(v_deleted.is_debt_collection, false) = true
     OR COALESCE(v_deleted.is_returned, false) = true
     OR COALESCE(v_deleted.status, '') IN ('Qaytarilgan', 'Bekor qilingan') THEN
    RETURN jsonb_build_object(
      'ok', true,
      'id', v_sale_id,
      'already_cancelled', false,
      'restored', false
    );
  END IF;

  IF p_stock_updates IS NOT NULL AND jsonb_typeof(p_stock_updates) = 'array' AND jsonb_array_length(p_stock_updates) > 0 THEN
    v_effective_updates := p_stock_updates;
  ELSE
    IF v_deleted.note IS NOT NULL AND left(v_deleted.note, length(v_note_prefix)) = v_note_prefix THEN
      BEGIN
        v_note_payload := substr(v_deleted.note, length(v_note_prefix) + 1)::JSONB;
        IF v_note_payload ? 'items' AND jsonb_typeof(v_note_payload->'items') = 'array' THEN
          FOR v_item IN SELECT value FROM jsonb_array_elements(v_note_payload->'items')
          LOOP
            v_prod_id := NULLIF(trim(COALESCE(v_item->>'productId', v_item->>'product_id', '')), '');
            v_raw_qty := COALESCE((v_item->>'qty')::NUMERIC, 0);
            v_raw_grams := CASE
              WHEN COALESCE((v_item->>'isGramUnitSale')::BOOLEAN, false) = true
                   AND NULLIF(trim(COALESCE(v_item->>'soldGrams', '')), '') IS NOT NULL
                THEN (v_item->>'soldGrams')::NUMERIC
              ELSE NULL
            END;
            IF v_prod_id IS NOT NULL AND (v_raw_qty > 0 OR COALESCE(v_raw_grams, 0) > 0) THEN
              v_effective_updates := v_effective_updates || jsonb_build_array(
                jsonb_strip_nulls(
                  jsonb_build_object(
                    'id', v_prod_id,
                    'delta', v_raw_qty,
                    'delta_grams', v_raw_grams
                  )
                )
              );
            END IF;
          END LOOP;
        END IF;
      EXCEPTION WHEN others THEN
        v_effective_updates := '[]'::jsonb;
      END;
    END IF;

    IF jsonb_array_length(v_effective_updates) = 0 AND NULLIF(trim(COALESCE(v_deleted.product_id, '')), '') IS NOT NULL THEN
      v_raw_qty := COALESCE(
        NULLIF(trim(COALESCE(v_note_payload->'meta'->>'exactQty', '')), '')::NUMERIC,
        v_deleted.quantity::NUMERIC,
        1
      );
      v_raw_grams := CASE
        WHEN COALESCE((v_note_payload->'meta'->>'isGramUnitSale')::BOOLEAN, false) = true
             AND NULLIF(trim(COALESCE(v_note_payload->'meta'->>'soldGrams', '')), '') IS NOT NULL
          THEN (v_note_payload->'meta'->>'soldGrams')::NUMERIC
        ELSE NULL
      END;
      IF v_raw_qty > 0 OR COALESCE(v_raw_grams, 0) > 0 THEN
        v_effective_updates := jsonb_build_array(
          jsonb_strip_nulls(
            jsonb_build_object(
              'id', v_deleted.product_id,
              'delta', v_raw_qty,
              'delta_grams', v_raw_grams
            )
          )
        );
      END IF;
    END IF;
  END IF;

  FOR v_item IN SELECT value FROM jsonb_array_elements(v_effective_updates)
  LOOP
    v_prod_id := NULLIF(trim(COALESCE(v_item->>'id', '')), '');
    IF v_prod_id IS NULL THEN
      CONTINUE;
    END IF;
    v_idx := v_idx + 1;
    v_norm_updates := v_norm_updates || jsonb_build_array(
      jsonb_strip_nulls(
        v_item || jsonb_build_object(
          'op_id',
          COALESCE(
            NULLIF(trim(COALESCE(v_item->>'op_id', '')), ''),
            COALESCE(NULLIF(trim(COALESCE(p_op_id, '')), ''), 'sale_cancel:' || v_sale_id)
              || ':' || v_prod_id || ':' || v_idx::TEXT
          )
        )
      )
    );
  END LOOP;

  IF jsonb_array_length(v_norm_updates) > 0 THEN
    PERFORM public._pos_apply_stock_updates(p_store_id, v_norm_updates);
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'id', v_sale_id,
    'already_cancelled', false,
    'restored', jsonb_array_length(v_norm_updates) > 0
  );
END;
$$;

REVOKE ALL ON FUNCTION public.pos_cancel_sale_with_stock_rpc(TEXT, TEXT, JSONB, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_cancel_sale_with_stock_rpc(TEXT, TEXT, JSONB, TEXT) TO authenticated;
