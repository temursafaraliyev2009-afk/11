-- ═══════════════════════════════════════════════════════════════════════
-- SAVATCHI — MAHSULOT AKSIYALARI VA AVTOMATIK BONUS TIZIMI
-- Migration: 20261204_product_promotions.sql (LOCAL ONLY — Production'ga ruxsatsiz yuborilmasin)
-- ═══════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS public.product_promotions (
  store_id          TEXT NOT NULL,
  id                TEXT NOT NULL,
  main_product_id   TEXT NOT NULL,
  main_product_name TEXT NOT NULL DEFAULT '',
  bonus_product_id  TEXT NOT NULL,
  bonus_product_name TEXT NOT NULL DEFAULT '',
  main_qty          INTEGER NOT NULL CHECK (main_qty >= 1 AND main_qty <= 5),
  bonus_qty         INTEGER NOT NULL CHECK (bonus_qty >= 1 AND bonus_qty <= 3),
  promo_type        TEXT NOT NULL CHECK (
    promo_type IN (
      '1+1','2+1','3+1','4+1','5+1',
      '1+2','1+3','2+2','3+2','4+2','5+2','3+3'
    )
    AND promo_type = (main_qty::TEXT || '+' || bonus_qty::TEXT)
  ),
  is_active         BOOLEAN NOT NULL DEFAULT true,
  created_by_id     UUID,
  created_by_name   TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),

  PRIMARY KEY (store_id, id)
);

CREATE INDEX IF NOT EXISTS idx_product_promotions_store_main
  ON public.product_promotions (store_id, main_product_id);

CREATE INDEX IF NOT EXISTS idx_product_promotions_store_active
  ON public.product_promotions (store_id, is_active);

-- Row Level Security (RLS)
ALTER TABLE public.product_promotions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "product_promotions_select_store_members" ON public.product_promotions;
CREATE POLICY "product_promotions_select_store_members"
  ON public.product_promotions
  FOR SELECT
  TO authenticated
  USING (public.is_store_member(store_id));

DROP POLICY IF EXISTS "product_promotions_insert_store_members" ON public.product_promotions;
CREATE POLICY "product_promotions_insert_store_members"
  ON public.product_promotions
  FOR INSERT
  TO authenticated
  WITH CHECK (public.is_store_member(store_id));

DROP POLICY IF EXISTS "product_promotions_update_store_members" ON public.product_promotions;
CREATE POLICY "product_promotions_update_store_members"
  ON public.product_promotions
  FOR UPDATE
  TO authenticated
  USING (public.is_store_member(store_id))
  WITH CHECK (public.is_store_member(store_id));

DROP POLICY IF EXISTS "product_promotions_delete_store_members" ON public.product_promotions;
CREATE POLICY "product_promotions_delete_store_members"
  ON public.product_promotions
  FOR DELETE
  TO authenticated
  USING (public.is_store_member(store_id));

-- Trigger: updated_at avtomatik yangilash
DROP TRIGGER IF EXISTS trg_product_promotions_updated_at ON public.product_promotions;
CREATE TRIGGER trg_product_promotions_updated_at
  BEFORE UPDATE ON public.product_promotions
  FOR EACH ROW
  EXECUTE FUNCTION public.set_current_timestamp_updated_at();

-- Grants: faqat autentifikatsiyadan o'tgan foydalanuvchilar (anon ruxsati bloklangan)
REVOKE ALL ON public.product_promotions FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.product_promotions TO authenticated;

-- Realtime (idempotent)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.product_promotions;
  END IF;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

COMMENT ON TABLE public.product_promotions IS 'Savatchi do''konlaridagi mahsulot bog''lash va avtomatik bonus aksiyalari (store_id bo''yicha izolyatsiya qilingan)';
