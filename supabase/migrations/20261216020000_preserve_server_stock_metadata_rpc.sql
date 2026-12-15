-- ═══════════════════════════════════════════════════════════════════════════
-- SAVATCHI MIGRATION: 20261216020000_preserve_server_stock_metadata_rpc.sql (LOCAL ONLY)
-- Maqsad:
--   Oddiy mahsulot ma'lumotlari (nomi, narxi, chegirma va b.) tahrirlanganda
--   serverdagi eng yangi `stock` va `metadata.stockGrams` qiymatlarini atomik
--   ravishda saqlab qolish (offline mijozdagi eski `stockGrams` snapshoti
--   boshqa terminalda sotilgan/o'zgartirilgan qoldiq ustidan yozilib ketmasin).
-- ESLATMA: Production Supabase'ga ruxsatsiz yuborilmasin. Idempotent va additive.
-- ═══════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.pos_upsert_product_metadata_preserve_stock_rpc(
  p_store_id TEXT,
  p_product JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_prod_id TEXT;
  v_existing RECORD;
  v_in_meta JSONB;
  v_next_meta JSONB;
  v_next_status TEXT;
  v_explicit_status TEXT;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_store_member(p_store_id) THEN
    RAISE EXCEPTION 'Ruxsat rad etildi: foydalanuvchi ushbu do''kon a''zosi emas (%).', p_store_id
      USING ERRCODE = '42501';
  END IF;

  v_prod_id := NULLIF(trim(COALESCE(p_product->>'id', '')), '');
  IF v_prod_id IS NULL THEN
    RAISE EXCEPTION 'Mahsulot ID si bo''sh bo''lishi mumkin emas.' USING ERRCODE = '22P02';
  END IF;

  SELECT id, stock, status, store_type, metadata
  INTO v_existing
  FROM public.products
  WHERE store_id = p_store_id AND id = v_prod_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'id', v_prod_id, 'not_found', true);
  END IF;

  v_in_meta := COALESCE(p_product->'metadata', '{}'::jsonb) - 'stockGrams';
  IF v_existing.metadata IS NOT NULL AND (v_existing.metadata ? 'stockGrams') THEN
    v_next_meta := jsonb_set(v_in_meta, '{stockGrams}', v_existing.metadata->'stockGrams', true);
  ELSE
    v_next_meta := v_in_meta;
  END IF;

  v_explicit_status := NULLIF(trim(COALESCE(p_product->>'status', '')), '');
  IF v_explicit_status = 'Nofaol' THEN
    v_next_status := 'Nofaol';
  ELSE
    v_next_status := public.resolve_product_status_sql(
      p_store_id,
      v_existing.status,
      v_existing.stock,
      COALESCE(NULLIF(trim(COALESCE(p_product->>'store_type', '')), ''), v_existing.store_type),
      v_next_meta
    );
  END IF;

  UPDATE public.products
  SET
    name = COALESCE(NULLIF(trim(COALESCE(p_product->>'name', '')), ''), name),
    category = COALESCE(p_product->>'category', category),
    unit = COALESCE(p_product->>'unit', unit),
    price = COALESCE((p_product->>'price')::NUMERIC, price),
    cost_price = COALESCE((p_product->>'cost_price')::NUMERIC, cost_price),
    min_stock = COALESCE((p_product->>'min_stock')::NUMERIC, min_stock),
    status = v_next_status,
    emoji = COALESCE(p_product->>'emoji', emoji),
    image_url = CASE WHEN p_product ? 'image_url' THEN p_product->>'image_url' ELSE image_url END,
    barcode = CASE WHEN p_product ? 'barcode' THEN p_product->>'barcode' ELSE barcode END,
    sku = CASE WHEN p_product ? 'sku' THEN p_product->>'sku' ELSE sku END,
    store_type = COALESCE(NULLIF(trim(COALESCE(p_product->>'store_type', '')), ''), store_type),
    metadata = v_next_meta,
    updated_at = now()
  WHERE store_id = p_store_id AND id = v_prod_id;

  RETURN jsonb_build_object(
    'ok', true,
    'id', v_prod_id,
    'stock', v_existing.stock,
    'status', v_next_status,
    'metadata', v_next_meta
  );
END;
$$;

REVOKE ALL ON FUNCTION public.pos_upsert_product_metadata_preserve_stock_rpc(TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_upsert_product_metadata_preserve_stock_rpc(TEXT, JSONB) TO authenticated;
