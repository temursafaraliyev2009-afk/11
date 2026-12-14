-- ============================================================================
-- SAVATCHI MIGRATION: 20261130_atomic_pos_ops_and_public_orders.sql
-- Maqsad:
--   1. Savdo/Ijara/Muddatli to'lov ko'p jadvalli amallarini bitta PostgreSQL
--      tranzaksiyasida atomik bajarish (yarim saqlash holatlarini yo'q qilish).
--   2. Qaytarilgan savdolar (is_returned/status) va bekor qilingan shartnomalar
--      (cancel_reason/returned_to_stock) uchun ixtiyoriy ustunlar.
--   3. Onlayn vitrina (anonim xaridor) buyurtmalarini xavfsiz qabul qilish RPC.
-- Eslatma: Barcha RPC lar qat'iy is_store_member(p_store_id) tekshiruviga ega.
-- ============================================================================

-- 1. Qo'shimcha ustunlar (idempotent)
ALTER TABLE public.sales
  ADD COLUMN IF NOT EXISTS is_returned BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'Faol';

ALTER TABLE public.installment_contracts
  ADD COLUMN IF NOT EXISTS cancel_reason TEXT,
  ADD COLUMN IF NOT EXISTS returned_to_stock BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS restored_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_sales_store_returned
  ON public.sales(store_id, is_returned) WHERE is_returned = true;

-- 2. Yordamchi: mahsulot qoldiqlarini massiv bo'yicha atomik yangilash (ichki funksiya)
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
  v_new_stock NUMERIC;
  v_status TEXT;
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
    v_new_stock := GREATEST(0, COALESCE((v_item->>'new_stock')::NUMERIC, 0));
    v_status := COALESCE(
      NULLIF(trim(v_item->>'status'), ''),
      CASE WHEN v_new_stock > 10 THEN 'Yetarli' WHEN v_new_stock > 0 THEN 'Kam' ELSE 'Tugagan' END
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

-- 3. Atomik savdo + zaxira yangilash RPC
CREATE OR REPLACE FUNCTION public.pos_upsert_sale_with_stock_rpc(
  p_store_id TEXT,
  p_sale JSONB,
  p_stock_updates JSONB DEFAULT '[]'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_sale_id TEXT;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_store_member(p_store_id) THEN
    RAISE EXCEPTION 'Ruxsat rad etildi: foydalanuvchi ushbu do''kon a''zosi emas (%).', p_store_id
      USING ERRCODE = '42501';
  END IF;

  v_sale_id := NULLIF(trim(COALESCE(p_sale->>'id', '')), '');
  IF v_sale_id IS NULL THEN
    RAISE EXCEPTION 'Savdo ID si bo''sh bo''lishi mumkin emas.' USING ERRCODE = '22P02';
  END IF;

  INSERT INTO public.sales (
    store_id, id, seller_id, seller_name, product_id, product_name,
    emoji, quantity, unit, unit_price, total, cost_price, cost_status,
    cost_snapshot_date, payment_type, sale_type, is_debt_collection,
    contract_id, date, time, note, is_returned, status, updated_at
  ) VALUES (
    p_store_id,
    v_sale_id,
    NULLIF(trim(COALESCE(p_sale->>'seller_id', '')), '')::UUID,
    p_sale->>'seller_name',
    p_sale->>'product_id',
    COALESCE(p_sale->>'product_name', ''),
    COALESCE(p_sale->>'emoji', '📦'),
    COALESCE((p_sale->>'quantity')::INTEGER, 1),
    COALESCE(p_sale->>'unit', 'dona'),
    COALESCE((p_sale->>'unit_price')::NUMERIC, 0),
    COALESCE((p_sale->>'total')::NUMERIC, 0),
    NULLIF(trim(COALESCE(p_sale->>'cost_price', '')), '')::NUMERIC,
    p_sale->>'cost_status',
    NULLIF(trim(COALESCE(p_sale->>'cost_snapshot_date', '')), '')::TIMESTAMPTZ,
    COALESCE(p_sale->>'payment_type', 'Naqd'),
    COALESCE(p_sale->>'sale_type', 'retail'),
    COALESCE((p_sale->>'is_debt_collection')::BOOLEAN, false),
    NULLIF(trim(COALESCE(p_sale->>'contract_id', '')), ''),
    COALESCE(NULLIF(trim(COALESCE(p_sale->>'date', '')), '')::DATE, CURRENT_DATE),
    COALESCE(NULLIF(trim(COALESCE(p_sale->>'time', '')), '')::TIME, CURRENT_TIME),
    p_sale->>'note',
    COALESCE((p_sale->>'is_returned')::BOOLEAN, false),
    COALESCE(NULLIF(p_sale->>'status', ''), 'Faol'),
    now()
  )
  ON CONFLICT (store_id, id) DO UPDATE SET
    seller_id = EXCLUDED.seller_id,
    seller_name = EXCLUDED.seller_name,
    product_id = EXCLUDED.product_id,
    product_name = EXCLUDED.product_name,
    emoji = EXCLUDED.emoji,
    quantity = EXCLUDED.quantity,
    unit = EXCLUDED.unit,
    unit_price = EXCLUDED.unit_price,
    total = EXCLUDED.total,
    cost_price = EXCLUDED.cost_price,
    cost_status = EXCLUDED.cost_status,
    cost_snapshot_date = EXCLUDED.cost_snapshot_date,
    payment_type = EXCLUDED.payment_type,
    sale_type = EXCLUDED.sale_type,
    is_debt_collection = EXCLUDED.is_debt_collection,
    contract_id = EXCLUDED.contract_id,
    date = EXCLUDED.date,
    time = EXCLUDED.time,
    note = EXCLUDED.note,
    is_returned = EXCLUDED.is_returned,
    status = EXCLUDED.status,
    updated_at = now();

  PERFORM public._pos_apply_stock_updates(p_store_id, p_stock_updates);

  RETURN jsonb_build_object('ok', true, 'id', v_sale_id);
END;
$$;

REVOKE ALL ON FUNCTION public.pos_upsert_sale_with_stock_rpc(TEXT, JSONB, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_upsert_sale_with_stock_rpc(TEXT, JSONB, JSONB) TO authenticated;

-- 4. Atomik ijara yaratish/yangilash + zaxira RPC
CREATE OR REPLACE FUNCTION public.pos_upsert_rental_with_stock_rpc(
  p_store_id TEXT,
  p_rental JSONB,
  p_stock_updates JSONB DEFAULT '[]'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_rental_id TEXT;
  v_payments JSONB;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_store_member(p_store_id) THEN
    RAISE EXCEPTION 'Ruxsat rad etildi: foydalanuvchi ushbu do''kon a''zosi emas (%).', p_store_id
      USING ERRCODE = '42501';
  END IF;

  v_rental_id := NULLIF(trim(COALESCE(p_rental->>'id', '')), '');
  IF v_rental_id IS NULL THEN
    RAISE EXCEPTION 'Ijara ID si bo''sh bo''lishi mumkin emas.' USING ERRCODE = '22P02';
  END IF;

  IF jsonb_typeof(p_rental->'payments') = 'string' THEN
    v_payments := (p_rental->>'payments')::JSONB;
  ELSE
    v_payments := COALESCE(p_rental->'payments', '[]'::jsonb);
  END IF;

  INSERT INTO public.rentals (
    store_id, id, store_type, customer_id, customer_name, customer_phone,
    product_id, product_name, item_name, product_emoji, qty, unit,
    start_date, end_date, rental_fee, total_amount, paid_amount, remaining_amount,
    status, notes, note, payments, created_at, creator_id, creator_name, returned_date, updated_at
  ) VALUES (
    p_store_id,
    v_rental_id,
    p_rental->>'store_type',
    p_rental->>'customer_id',
    COALESCE(p_rental->>'customer_name', ''),
    p_rental->>'customer_phone',
    p_rental->>'product_id',
    COALESCE(p_rental->>'product_name', ''),
    COALESCE(p_rental->>'item_name', p_rental->>'product_name', 'Buyum'),
    COALESCE(p_rental->>'product_emoji', '📦'),
    COALESCE((p_rental->>'qty')::NUMERIC, 1),
    COALESCE(p_rental->>'unit', 'dona'),
    COALESCE(NULLIF(trim(COALESCE(p_rental->>'start_date', '')), '')::DATE, CURRENT_DATE),
    NULLIF(trim(COALESCE(p_rental->>'end_date', '')), '')::DATE,
    COALESCE((p_rental->>'rental_fee')::NUMERIC, 0),
    COALESCE((p_rental->>'total_amount')::NUMERIC, 0),
    COALESCE((p_rental->>'paid_amount')::NUMERIC, 0),
    COALESCE((p_rental->>'remaining_amount')::NUMERIC, 0),
    COALESCE(p_rental->>'status', 'Faol'),
    p_rental->>'notes',
    p_rental->>'note',
    v_payments,
    COALESCE(NULLIF(trim(COALESCE(p_rental->>'created_at', '')), '')::TIMESTAMPTZ, now()),
    NULLIF(trim(COALESCE(p_rental->>'creator_id', '')), '')::UUID,
    p_rental->>'creator_name',
    NULLIF(trim(COALESCE(p_rental->>'returned_date', '')), '')::DATE,
    now()
  )
  ON CONFLICT (store_id, id) DO UPDATE SET
    customer_name = EXCLUDED.customer_name,
    customer_phone = EXCLUDED.customer_phone,
    qty = EXCLUDED.qty,
    end_date = EXCLUDED.end_date,
    rental_fee = EXCLUDED.rental_fee,
    total_amount = EXCLUDED.total_amount,
    paid_amount = EXCLUDED.paid_amount,
    remaining_amount = EXCLUDED.remaining_amount,
    status = EXCLUDED.status,
    notes = EXCLUDED.notes,
    note = EXCLUDED.note,
    payments = EXCLUDED.payments,
    returned_date = EXCLUDED.returned_date,
    updated_at = now();

  PERFORM public._pos_apply_stock_updates(p_store_id, p_stock_updates);

  RETURN jsonb_build_object('ok', true, 'id', v_rental_id);
END;
$$;

REVOKE ALL ON FUNCTION public.pos_upsert_rental_with_stock_rpc(TEXT, JSONB, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_upsert_rental_with_stock_rpc(TEXT, JSONB, JSONB) TO authenticated;

-- 5. Atomik ijara o'chirish + zaxirani qaytarish RPC
CREATE OR REPLACE FUNCTION public.pos_delete_rental_with_stock_rpc(
  p_store_id TEXT,
  p_rental_id TEXT,
  p_stock_updates JSONB DEFAULT '[]'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_store_member(p_store_id) THEN
    RAISE EXCEPTION 'Ruxsat rad etildi: foydalanuvchi ushbu do''kon a''zosi emas (%).', p_store_id
      USING ERRCODE = '42501';
  END IF;

  DELETE FROM public.rentals WHERE store_id = p_store_id AND id = p_rental_id;
  PERFORM public._pos_apply_stock_updates(p_store_id, p_stock_updates);

  RETURN jsonb_build_object('ok', true, 'id', p_rental_id);
END;
$$;

REVOKE ALL ON FUNCTION public.pos_delete_rental_with_stock_rpc(TEXT, TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_delete_rental_with_stock_rpc(TEXT, TEXT, JSONB) TO authenticated;

-- 6. Atomik muddatli to'lov (yaratish / bekor qilish / qayta tiklash) + bog'liq savdolar + zaxira RPC
CREATE OR REPLACE FUNCTION public.pos_installment_contract_op_rpc(
  p_store_id TEXT,
  p_contract JSONB,
  p_sales JSONB DEFAULT '[]'::jsonb,
  p_stock_updates JSONB DEFAULT '[]'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_contract_id TEXT;
  v_items JSONB;
  v_schedule JSONB;
  v_payments JSONB;
  v_sale JSONB;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_store_member(p_store_id) THEN
    RAISE EXCEPTION 'Ruxsat rad etildi: foydalanuvchi ushbu do''kon a''zosi emas (%).', p_store_id
      USING ERRCODE = '42501';
  END IF;

  v_contract_id := NULLIF(trim(COALESCE(p_contract->>'id', '')), '');
  IF v_contract_id IS NULL THEN
    RAISE EXCEPTION 'Shartnoma ID si bo''sh bo''lishi mumkin emas.' USING ERRCODE = '22P02';
  END IF;

  v_items := CASE WHEN jsonb_typeof(p_contract->'items') = 'string' THEN (p_contract->>'items')::JSONB ELSE COALESCE(p_contract->'items', '[]'::jsonb) END;
  v_schedule := CASE WHEN jsonb_typeof(p_contract->'schedule') = 'string' THEN (p_contract->>'schedule')::JSONB ELSE COALESCE(p_contract->'schedule', '[]'::jsonb) END;
  v_payments := CASE WHEN jsonb_typeof(p_contract->'payments') = 'string' THEN (p_contract->>'payments')::JSONB ELSE COALESCE(p_contract->'payments', '[]'::jsonb) END;

  INSERT INTO public.installment_contracts (
    store_id, id, contract_number, store_type, customer_id, customer_name, customer_phone,
    items, products_summary, subtotal, discount, total_amount, down_payment, total_paid,
    remaining_amount, payment_count, frequency, first_payment_date, start_date,
    schedule, payments, notes, note, status, created_by_name, created_by_id,
    created_at, updated_at
  ) VALUES (
    p_store_id,
    v_contract_id,
    COALESCE(p_contract->>'contract_number', v_contract_id),
    p_contract->>'store_type',
    p_contract->>'customer_id',
    COALESCE(p_contract->>'customer_name', ''),
    p_contract->>'customer_phone',
    v_items,
    COALESCE(p_contract->>'products_summary', ''),
    COALESCE((p_contract->>'subtotal')::NUMERIC, 0),
    COALESCE((p_contract->>'discount')::NUMERIC, 0),
    COALESCE((p_contract->>'total_amount')::NUMERIC, 0),
    COALESCE((p_contract->>'down_payment')::NUMERIC, 0),
    COALESCE((p_contract->>'total_paid')::NUMERIC, 0),
    COALESCE((p_contract->>'remaining_amount')::NUMERIC, 0),
    COALESCE((p_contract->>'payment_count')::INTEGER, 3),
    COALESCE(p_contract->>'frequency', 'monthly'),
    NULLIF(trim(COALESCE(p_contract->>'first_payment_date', '')), '')::DATE,
    COALESCE(NULLIF(trim(COALESCE(p_contract->>'start_date', '')), '')::DATE, CURRENT_DATE),
    v_schedule,
    v_payments,
    p_contract->>'notes',
    p_contract->>'note',
    COALESCE(p_contract->>'status', 'active'),
    p_contract->>'created_by_name',
    NULLIF(trim(COALESCE(p_contract->>'created_by_id', '')), '')::UUID,
    COALESCE(NULLIF(trim(COALESCE(p_contract->>'created_at', '')), '')::TIMESTAMPTZ, now()),
    now()
  )
  ON CONFLICT (store_id, id) DO UPDATE SET
    total_paid = EXCLUDED.total_paid,
    remaining_amount = EXCLUDED.remaining_amount,
    schedule = EXCLUDED.schedule,
    payments = EXCLUDED.payments,
    notes = EXCLUDED.notes,
    note = EXCLUDED.note,
    status = EXCLUDED.status,
    updated_at = now();

  IF p_sales IS NOT NULL AND jsonb_typeof(p_sales) = 'array' THEN
    FOR v_sale IN SELECT value FROM jsonb_array_elements(p_sales)
    LOOP
      PERFORM public.pos_upsert_sale_with_stock_rpc(p_store_id, v_sale, '[]'::jsonb);
    END LOOP;
  END IF;

  PERFORM public._pos_apply_stock_updates(p_store_id, p_stock_updates);

  RETURN jsonb_build_object('ok', true, 'id', v_contract_id);
END;
$$;

REVOKE ALL ON FUNCTION public.pos_installment_contract_op_rpc(TEXT, JSONB, JSONB, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_installment_contract_op_rpc(TEXT, JSONB, JSONB, JSONB) TO authenticated;

-- 7. Onlayn vitrina (anonim va kirgan xaridor) buyurtma qabul qilish RPC
CREATE OR REPLACE FUNCTION public.create_public_storefront_order_rpc(
  p_store_id TEXT,
  p_order JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_order_id TEXT;
  v_customer_name TEXT;
  v_customer_phone TEXT;
  v_note TEXT;
  v_date DATE;
  v_expected_arrival_date DATE;
  v_raw_items JSONB;
  v_item JSONB;
  v_prod_id TEXT;
  v_qty_raw TEXT;
  v_qty NUMERIC;
  v_prod RECORD;
  v_line_total NUMERIC;
  v_server_total NUMERIC := 0;
  v_total_qty NUMERIC := 0;
  v_verified_items JSONB := '[]'::jsonb;
  v_product_parts TEXT[] := ARRAY[]::TEXT[];
  v_client_total_raw TEXT;
  v_client_total NUMERIC;
  v_inserted_id TEXT;
  v_qty_label TEXT;
  v_total_qty_label TEXT;
BEGIN
  IF p_store_id IS NULL OR trim(p_store_id) = '' OR NOT EXISTS (SELECT 1 FROM public.stores WHERE id = p_store_id) THEN
    RAISE EXCEPTION 'Do''kon topilmadi (%).', COALESCE(p_store_id, '') USING ERRCODE = '23503';
  END IF;

  IF p_order IS NULL OR jsonb_typeof(p_order) <> 'object' THEN
    RAISE EXCEPTION 'Buyurtma ma''lumotlari noto''g''ri formatda.' USING ERRCODE = '22023';
  END IF;

  v_order_id := NULLIF(trim(COALESCE(p_order->>'id', '')), '');
  IF v_order_id IS NULL OR char_length(v_order_id) < 3 OR char_length(v_order_id) > 128 THEN
    RAISE EXCEPTION 'Buyurtma ID si noto''g''ri yoki bo''sh.' USING ERRCODE = '22P02';
  END IF;

  v_customer_name := NULLIF(trim(COALESCE(p_order->>'customer_name', p_order->>'supplier', '')), '');
  IF v_customer_name IS NULL OR char_length(v_customer_name) < 2 OR char_length(v_customer_name) > 120 THEN
    RAISE EXCEPTION 'Mijoz ismi kamida 2 ta belgidan iborat bo''lishi kerak.' USING ERRCODE = '22023';
  END IF;

  v_customer_phone := NULLIF(trim(COALESCE(p_order->>'customer_phone', '')), '');
  IF v_customer_phone IS NOT NULL AND char_length(v_customer_phone) > 40 THEN
    RAISE EXCEPTION 'Telefon raqami uzunligi me''yordan oshdi.' USING ERRCODE = '22023';
  END IF;

  v_note := NULLIF(trim(COALESCE(p_order->>'note', '')), '');
  IF v_note IS NOT NULL AND char_length(v_note) > 1000 THEN
    RAISE EXCEPTION 'Izoh uzunligi 1000 belgidan oshmasligi kerak.' USING ERRCODE = '22023';
  END IF;

  BEGIN
    v_date := COALESCE(NULLIF(trim(COALESCE(p_order->>'date', '')), '')::DATE, CURRENT_DATE);
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'Buyurtma sanasi noto''g''ri formatda.' USING ERRCODE = '22007';
  END;

  BEGIN
    v_expected_arrival_date := NULLIF(trim(COALESCE(p_order->>'expected_arrival_date', '')), '')::DATE;
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'Yetkazib berish sanasi noto''g''ri formatda.' USING ERRCODE = '22007';
  END;

  v_raw_items := p_order->'items';
  IF v_raw_items IS NULL OR jsonb_typeof(v_raw_items) <> 'array' OR jsonb_array_length(v_raw_items) = 0 THEN
    RAISE EXCEPTION 'Buyurtma mahsulotlari (items) bo''sh bo''lishi mumkin emas.' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(v_raw_items) > 100 THEN
    RAISE EXCEPTION 'Bir buyurtmada 100 tadan ortiq mahsulot bo''lishi mumkin emas.' USING ERRCODE = '22023';
  END IF;

  FOR v_item IN SELECT value FROM jsonb_array_elements(v_raw_items)
  LOOP
    IF jsonb_typeof(v_item) <> 'object' THEN
      RAISE EXCEPTION 'Har bir buyurtma elementi obyekt bo''lishi kerak.' USING ERRCODE = '22023';
    END IF;

    v_prod_id := NULLIF(trim(COALESCE(v_item->>'product_id', v_item->>'id', '')), '');
    IF v_prod_id IS NULL THEN
      RAISE EXCEPTION 'Mahsulot ID si ko''rsatilishi shart.' USING ERRCODE = '22023';
    END IF;

    v_qty_raw := NULLIF(trim(COALESCE(v_item->>'quantity', v_item->>'qty', '')), '');
    IF v_qty_raw IS NULL OR v_qty_raw !~ '^-?[0-9]+(\.[0-9]+)?$' THEN
      RAISE EXCEPTION 'Mahsulot miqdori to''g''ri son formatida bo''lishi shart (%).', v_prod_id USING ERRCODE = '22023';
    END IF;

    v_qty := v_qty_raw::NUMERIC;
    IF v_qty IS NULL OR NOT (v_qty > 0 AND v_qty <= 100000) THEN
      RAISE EXCEPTION 'Mahsulot miqdori 0 dan katta musbat son bo''lishi shart (%).', v_prod_id USING ERRCODE = '22023';
    END IF;

    SELECT id, name, price, unit, status
    INTO v_prod
    FROM public.products
    WHERE store_id = p_store_id AND id = v_prod_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Mahsulot ushbu do''konda topilmadi (%).', v_prod_id USING ERRCODE = 'P0002';
    END IF;

    IF v_prod.status = 'Nofaol' THEN
      RAISE EXCEPTION 'Mahsulot hozirda sotuvda emas (%).', v_prod_id USING ERRCODE = '22023';
    END IF;

    IF v_prod.price IS NULL OR v_prod.price < 0 THEN
      RAISE EXCEPTION 'Mahsulot narxi yaroqsiz (%).', v_prod_id USING ERRCODE = '22023';
    END IF;

    v_line_total := ROUND(v_prod.price * v_qty, 2);
    v_server_total := v_server_total + v_line_total;
    v_total_qty := v_total_qty + v_qty;
    v_qty_label := CASE WHEN v_qty = trunc(v_qty) THEN trunc(v_qty)::TEXT ELSE v_qty::TEXT END;
    v_product_parts := array_append(v_product_parts, v_prod.name || ' (x' || v_qty_label || ')');
    v_verified_items := v_verified_items || jsonb_build_array(
      jsonb_build_object(
        'id', v_prod.id,
        'product_id', v_prod.id,
        'name', v_prod.name,
        'price', v_prod.price,
        'quantity', v_qty,
        'unit', COALESCE(v_prod.unit, 'dona'),
        'total', v_line_total
      )
    );
  END LOOP;

  IF p_order ? 'total' AND NULLIF(trim(COALESCE(p_order->>'total', '')), '') IS NOT NULL THEN
    v_client_total_raw := trim(p_order->>'total');
    IF v_client_total_raw !~ '^-?[0-9]+(\.[0-9]+)?$' THEN
      RAISE EXCEPTION 'Buyurtma summasi noto''g''ri formatda.' USING ERRCODE = '22023';
    END IF;
    v_client_total := v_client_total_raw::NUMERIC;
    IF v_client_total < 0 OR ABS(v_client_total - v_server_total) > 0.01 THEN
      RAISE EXCEPTION 'Buyurtma summasi server narxlari bilan mos kelmadi (kutilgan: %).', v_server_total
        USING ERRCODE = '22023';
    END IF;
  END IF;

  v_total_qty_label := CASE WHEN v_total_qty = trunc(v_total_qty) THEN trunc(v_total_qty)::TEXT ELSE v_total_qty::TEXT END;

  INSERT INTO public.orders (
    store_id, id, product, supplier, customer_name, customer_phone,
    date, qty, total, paid_amount, status, items, note, expected_arrival_date, updated_at
  ) VALUES (
    p_store_id,
    v_order_id,
    array_to_string(v_product_parts, ', '),
    v_customer_name,
    v_customer_name,
    v_customer_phone,
    v_date,
    v_total_qty_label || ' dona',
    v_server_total,
    0,
    'Hali yo‘lda',
    v_verified_items,
    v_note,
    v_expected_arrival_date,
    now()
  )
  RETURNING id INTO v_inserted_id;

  IF v_inserted_id IS NULL THEN
    RAISE EXCEPTION 'Buyurtma saqlanmadi (%).', v_order_id USING ERRCODE = 'P0001';
  END IF;

  RETURN jsonb_build_object('ok', true, 'id', v_inserted_id, 'total', v_server_total);
EXCEPTION
  WHEN unique_violation THEN
    RAISE EXCEPTION 'Ushbu ID li buyurtma allaqachon mavjud (%).', v_order_id USING ERRCODE = '23505';
END;
$$;

REVOKE ALL ON FUNCTION public.create_public_storefront_order_rpc(TEXT, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_public_storefront_order_rpc(TEXT, JSONB) TO anon, authenticated;
