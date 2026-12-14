-- ═══════════════════════════════════════════════════════════════════════════
-- SAVATCHI MIGRATION: 20261207_atomic_stock_delta_and_cancel_sale.sql (LOCAL ONLY)
-- Maqsad:
--   4. INVENTORY: Mijoz va SQL darajasida yagona Kam/Yetarli/Tugagan chegaralari
--      (>10 kabi eski fallback o'rniga individual metadata + store_type default)
--      hamda parallel savdo/tahrirlashda atomik nisbiy delta (stock + delta) bilan
--      bir-birini bosib ketishning oldini olish + retry idempotency.
--   5. CANCEL SALE: Savdoni o'chirish va mahsulot qoldiqlarini tiklashni bitta
--      atomik PostgreSQL tranzaksiyasida (pos_cancel_sale_with_stock_rpc) bajarish,
--      takroriy bekor qilishda qayta zaxira oshib ketishini bloklash.
-- ESLATMA: Production Supabase'ga avtomatik yuborilmasin. Idempotent va additive.
-- ═══════════════════════════════════════════════════════════════════════════

-- 1. Stock delta operatsiyalari uchun idempotency jurnali
CREATE TABLE IF NOT EXISTS public.pos_stock_applied_ops (
  store_id   TEXT NOT NULL,
  op_id      TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT pk_pos_stock_applied_ops PRIMARY KEY (store_id, op_id),
  CONSTRAINT fk_pos_stock_ops_store FOREIGN KEY (store_id)
    REFERENCES public.stores(id) ON DELETE CASCADE
);

ALTER TABLE public.pos_stock_applied_ops ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.pos_stock_applied_ops FROM PUBLIC, anon, authenticated;

-- 2. Mijoz (stockThresholdUtils.js) bilan 100% mos yagona SQL status funksiyasi
CREATE OR REPLACE FUNCTION public.resolve_product_status_sql(
  p_store_id   TEXT,
  p_status     TEXT,
  p_stock      NUMERIC,
  p_store_type TEXT,
  p_metadata   JSONB
)
RETURNS TEXT
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_stock NUMERIC := COALESCE(p_stock, 0);
  v_raw_low TEXT;
  v_raw_suff TEXT;
  v_low NUMERIC;
  v_suff NUMERIC;
  v_effective_type TEXT;
  v_norm TEXT;
  v_default_suff NUMERIC := 5;
BEGIN
  IF p_status = 'Nofaol' THEN
    RETURN 'Nofaol';
  END IF;

  IF v_stock <= 0 THEN
    RETURN 'Tugagan';
  END IF;

  IF p_metadata IS NOT NULL THEN
    IF p_metadata ? 'lowStockThreshold' THEN
      v_raw_low := btrim(coalesce(p_metadata->>'lowStockThreshold', ''));
      IF v_raw_low ~ '^\d+(\.\d{1,6})?$' THEN
        v_low := v_raw_low::NUMERIC;
      END IF;
    END IF;

    IF p_metadata ? 'sufficientStockThreshold' THEN
      v_raw_suff := btrim(coalesce(p_metadata->>'sufficientStockThreshold', ''));
      IF v_raw_suff ~ '^\d+(\.\d{1,6})?$' THEN
        v_suff := v_raw_suff::NUMERIC;
      END IF;
    END IF;
  END IF;

  IF v_suff IS NOT NULL AND v_low IS NOT NULL AND v_low >= 0 AND v_suff > v_low THEN
    IF v_stock < v_suff THEN
      RETURN 'Kam';
    ELSE
      RETURN 'Yetarli';
    END IF;
  END IF;

  -- Individual chegaralar bo'lmaganda do'kon turi bo'yicha standart chegaralar (stockThresholdUtils.js bilan bir xil)
  v_effective_type := NULLIF(btrim(coalesce(p_store_type, '')), '');
  IF v_effective_type IS NULL AND p_store_id IS NOT NULL THEN
    SELECT s.type INTO v_effective_type FROM public.stores s WHERE s.id = p_store_id LIMIT 1;
  END IF;
  v_norm := lower(btrim(coalesce(v_effective_type, 'food')));

  IF v_norm IN ('phone') OR v_norm LIKE '%telefon%' OR v_norm LIKE '%smartfon%' OR v_norm LIKE '%tech%' THEN
    v_default_suff := 2;
  ELSIF v_norm IN ('clothing', 'sport', 'household')
     OR v_norm LIKE '%kiyim%' OR v_norm LIKE '%fashion%'
     OR v_norm LIKE '%sport%'
     OR v_norm LIKE '%ro‘zg‘or%' OR v_norm LIKE '%rozgor%' OR v_norm LIKE '%uy-ro%' OR v_norm LIKE '%uy ro%' THEN
    v_default_suff := 3;
  ELSIF v_norm IN ('flower', 'cosmetics')
     OR v_norm LIKE '%gul%' OR v_norm LIKE '%flower%'
     OR v_norm LIKE '%kosmetik%' OR v_norm LIKE '%beauty%' THEN
    v_default_suff := 4;
  ELSIF v_norm IN ('accessories', 'construction')
     OR v_norm LIKE '%aksessuar%' OR v_norm LIKE '%aksesuar%'
     OR v_norm LIKE '%qurilish%' OR v_norm LIKE '%building%' THEN
    v_default_suff := 6;
  ELSE
    -- 'food' va fallback: low = 4, sufficient = 5
    v_default_suff := 5;
  END IF;

  IF v_stock < v_default_suff THEN
    RETURN 'Kam';
  END IF;
  RETURN 'Yetarli';
END;
$$;

REVOKE ALL ON FUNCTION public.resolve_product_status_sql(TEXT, TEXT, NUMERIC, TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.resolve_product_status_sql(TEXT, TEXT, NUMERIC, TEXT, JSONB) TO authenticated;

-- 3. Trigger funksiyasini yagona resolve_product_status_sql bilan moslashtirish
CREATE OR REPLACE FUNCTION public.sync_product_status()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.status := public.resolve_product_status_sql(
    NEW.store_id,
    NEW.status,
    NEW.stock,
    NEW.store_type,
    NEW.metadata
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_product_status ON public.products;
CREATE TRIGGER trg_sync_product_status
  BEFORE INSERT OR UPDATE OF stock, min_stock, store_type, metadata ON public.products
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_product_status();

-- 4. _pos_apply_stock_updates: qatorni FOR UPDATE bilan qulflab atomik delta + individual threshold status qo'llash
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
  v_delta NUMERIC;
  v_candidate_stock NUMERIC;
  v_new_stock NUMERIC;
  v_status TEXT;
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

    SELECT stock, status, store_type, metadata
    INTO v_prod
    FROM public.products
    WHERE store_id = p_store_id AND id = v_prod_id
    FOR UPDATE;

    IF NOT FOUND THEN
      CONTINUE;
    END IF;

    v_raw_delta := NULLIF(trim(COALESCE(v_item->>'delta', '')), '');
    IF v_raw_delta IS NOT NULL THEN
      v_delta := v_raw_delta::NUMERIC;
      v_candidate_stock := COALESCE(v_prod.stock, 0) + v_delta;
      IF v_delta < 0 AND v_candidate_stock < -0.0001 THEN
        RAISE EXCEPTION 'Omborda yetarli qoldiq mavjud emas (%): mavjud %, so''ralgan %.',
          v_prod_id, COALESCE(v_prod.stock, 0), ABS(v_delta)
          USING ERRCODE = '23514';
      END IF;
      v_new_stock := trim_scale(ROUND(GREATEST(0, v_candidate_stock), 3));
    ELSE
      v_new_stock := trim_scale(ROUND(GREATEST(0, COALESCE((v_item->>'new_stock')::NUMERIC, 0)), 3));
    END IF;

    v_status := public.resolve_product_status_sql(
      p_store_id,
      v_prod.status,
      v_new_stock,
      v_prod.store_type,
      v_prod.metadata
    );

    UPDATE public.products
    SET
      stock = v_new_stock,
      status = v_status,
      updated_at = now()
    WHERE store_id = p_store_id AND id = v_prod_id;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public._pos_apply_stock_updates(TEXT, JSONB) FROM PUBLIC, anon, authenticated;

-- 5. Omborni atomik oshirish/kamaytirish RPC (parallel terminal va offline replay uchun xavfsiz)
CREATE OR REPLACE FUNCTION public.pos_adjust_product_stock_rpc(
  p_store_id TEXT,
  p_product_id TEXT,
  p_delta NUMERIC,
  p_op_id TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_prod_id TEXT;
  v_updated RECORD;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_store_member(p_store_id) THEN
    RAISE EXCEPTION 'Ruxsat rad etildi: foydalanuvchi ushbu do''kon a''zosi emas (%).', p_store_id
      USING ERRCODE = '42501';
  END IF;

  v_prod_id := NULLIF(trim(COALESCE(p_product_id, '')), '');
  IF v_prod_id IS NULL THEN
    RAISE EXCEPTION 'Mahsulot ID si bo''sh bo''lishi mumkin emas.' USING ERRCODE = '22P02';
  END IF;

  PERFORM public._pos_apply_stock_updates(
    p_store_id,
    jsonb_build_array(
      jsonb_strip_nulls(
        jsonb_build_object(
          'id', v_prod_id,
          'delta', COALESCE(p_delta, 0),
          'op_id', NULLIF(trim(COALESCE(p_op_id, '')), '')
        )
      )
    )
  );

  SELECT id, stock, status INTO v_updated
  FROM public.products
  WHERE store_id = p_store_id AND id = v_prod_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'id', v_prod_id);
  END IF;

  RETURN jsonb_build_object('ok', true, 'id', v_updated.id, 'stock', v_updated.stock, 'status', v_updated.status);
END;
$$;

REVOKE ALL ON FUNCTION public.pos_adjust_product_stock_rpc(TEXT, TEXT, NUMERIC, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_adjust_product_stock_rpc(TEXT, TEXT, NUMERIC, TEXT) TO authenticated;

-- 6. Savdoni atomik bekor qilish + mahsulot qoldiqlarini tiklash RPC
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

  -- Bir martalik atomik o'chirish: agar allaqachon o'chirilgan/bekor qilingan bo'lsa,
  -- takroran zaxira oshirilishiga yo'l qo'ymaydi.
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

  -- Qarz undiruvi yoki allaqachon qaytarilgan/bekor qilingan yozuv bo'lsa zaxirani qayta qo'shmaymiz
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
    -- Zaxira ro'yxati yuborilmagan bo'lsa, savdo note konverti yoki asosiy ustunlardan tiklash
    IF v_deleted.note IS NOT NULL AND left(v_deleted.note, length(v_note_prefix)) = v_note_prefix THEN
      BEGIN
        v_note_payload := substr(v_deleted.note, length(v_note_prefix) + 1)::JSONB;
        IF v_note_payload ? 'items' AND jsonb_typeof(v_note_payload->'items') = 'array' THEN
          FOR v_item IN SELECT value FROM jsonb_array_elements(v_note_payload->'items')
          LOOP
            v_prod_id := NULLIF(trim(COALESCE(v_item->>'productId', v_item->>'product_id', '')), '');
            v_raw_qty := COALESCE((v_item->>'qty')::NUMERIC, 0);
            IF v_prod_id IS NOT NULL AND v_raw_qty > 0 THEN
              v_effective_updates := v_effective_updates || jsonb_build_array(
                jsonb_build_object('id', v_prod_id, 'delta', v_raw_qty)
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
      IF v_raw_qty > 0 THEN
        v_effective_updates := jsonb_build_array(
          jsonb_build_object('id', v_deleted.product_id, 'delta', v_raw_qty)
        );
      END IF;
    END IF;
  END IF;

  -- Har bir qatorga deterministik idempotency op_id biriktiramiz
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
