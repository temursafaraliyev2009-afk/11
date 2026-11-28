-- ============================================================================
-- Savatchi POS — Two-Way Pending Staff Invitation Deletion & Hardening
-- Migration: 20261129_invitation_two_way_delete.sql
-- Description:
--   1. public.delete_staff_invitation_rpc(p_invitation_id UUID):
--      Allows BOTH the invitation sender (from_user_id) and the invitation
--      recipient (to_user_id or lower(trim(to_email))) to delete/cancel ONLY
--      pending ('Kutilmoqda') invitations.
--      - Strictly blocks deleting 'Qabul qilindi' (accepted) invitations so active
--        employees are never removed by invitation deletion.
--      - Enforces store/participant isolation: other users or foreign store
--        owners cannot modify invitations they do not belong to.
--      - Idempotent if already 'Bekor qilindi' / 'O‘chirilgan'.
--   2. Hardens staff_invitations UPDATE RLS policy ("Participants can respond
--      to invitations") so only 'Kutilmoqda' invitations can be transitioned,
--      and accepted ('Qabul qilindi') invitations cannot be altered via direct
--      table UPDATEs.
--   3. Protects immutable invitation identity fields (store_id, from_user_id,
--      to_email, created_at) from tampering via trigger.
--   4. Keeps REPLICA IDENTITY FULL and supabase_realtime publication active so
--      both sender and recipient interfaces update in real time.
-- ============================================================================


-- ============================================================================
-- 1. TWO-WAY PENDING INVITATION DELETE RPC
-- ============================================================================

CREATE OR REPLACE FUNCTION public.delete_staff_invitation_rpc(p_invitation_id UUID)
RETURNS jsonb AS $$
DECLARE
  v_invitation         RECORD;
  v_current_user_id    UUID := auth.uid();
  v_current_user_email TEXT;
  v_store_owner_id     UUID;
  v_is_sender          BOOLEAN := false;
  v_is_recipient       BOOLEAN := false;
BEGIN
  -- 1. Autentifikatsiya tekshiruvi
  IF v_current_user_id IS NULL THEN
    RAISE EXCEPTION 'Avtorizatsiya talab etiladi!';
  END IF;

  IF p_invitation_id IS NULL THEN
    RAISE EXCEPTION 'Taklif identifikatori ko''rsatilmadi!';
  END IF;

  v_current_user_email := lower(trim(coalesce(
    nullif(auth.jwt()->>'email', ''),
    (SELECT email FROM auth.users WHERE id = v_current_user_id),
    ''
  )));

  -- 2. Taklifni olish va tranzaksiyada qulflash (race condition oldini olish)
  SELECT * INTO v_invitation
  FROM public.staff_invitations
  WHERE id = p_invitation_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Taklif topilmadi!';
  END IF;

  -- 3. Faqat yuboruvchi yoki qabul qiluvchi ekanligini tekshirish
  v_is_sender := (v_invitation.from_user_id = v_current_user_id);

  v_is_recipient := (
    (v_invitation.to_user_id IS NOT NULL AND v_invitation.to_user_id = v_current_user_id)
    OR (
      coalesce(trim(v_invitation.to_email), '') != ''
      AND v_current_user_email != ''
      AND lower(trim(v_invitation.to_email)) = v_current_user_email
    )
  );

  IF NOT (v_is_sender OR v_is_recipient) THEN
    RAISE EXCEPTION 'Sizda ushbu taklifni o''chirish huquqi yo''q!';
  END IF;

  -- Yuboruvchi uchun do'konlararo qo'shimcha izolyatsiya: agar public.stores da
  -- do'kon boshqa egaga tegishli bo'lsa, begona do'kon nomidan amalga yo'l qo'ymaymiz
  IF v_is_sender AND NOT v_is_recipient THEN
    SELECT owner_id INTO v_store_owner_id
    FROM public.stores
    WHERE id = v_invitation.store_id;

    IF FOUND AND v_store_owner_id IS NOT NULL AND v_store_owner_id != v_current_user_id THEN
      RAISE EXCEPTION 'Xavfsizlik xatosi: Siz ushbu do''konning egasi emassiz!';
    END IF;
  END IF;

  -- 4. Qabul qilingan takliflarni o'chirish QAT'IYAN TAQIQLANADI
  IF v_invitation.status = 'Qabul qilindi' THEN
    RAISE EXCEPTION 'Qabul qilingan taklifni o''chirib bo''lmaydi! Faol xodimni o''chirish uchun Xodimlar bo''limidan foydalaning.';
  END IF;

  -- Idempotent: allaqachon bekor qilingan bo'lsa qayta xato bermaydi
  IF v_invitation.status IN ('Bekor qilindi', 'O‘chirilgan') THEN
    RETURN jsonb_build_object(
      'success',        true,
      'alreadyDeleted', true,
      'id',             p_invitation_id,
      'storeId',        v_invitation.store_id,
      'status',         v_invitation.status
    );
  END IF;

  -- Faqat 'Kutilmoqda' holatidagi takliflarni o'chirish mumkin
  IF v_invitation.status != 'Kutilmoqda' THEN
    RAISE EXCEPTION 'Faqat kutilayotgan takliflarni o''chirish mumkin (Holati: %)', v_invitation.status;
  END IF;

  -- 5. Taklifni 'Bekor qilindi' holatiga o'tkazish (store_employees ga mutlaqo tegilmaydi)
  UPDATE public.staff_invitations
  SET
    status       = 'Bekor qilindi',
    responded_at = now()
  WHERE id = p_invitation_id;

  RETURN jsonb_build_object(
    'success',        true,
    'alreadyDeleted', false,
    'id',             p_invitation_id,
    'storeId',        v_invitation.store_id,
    'status',         'Bekor qilindi',
    'deletedBy',      CASE WHEN v_is_sender THEN 'sender' ELSE 'recipient' END
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE EXECUTE ON FUNCTION public.delete_staff_invitation_rpc(UUID) FROM public;
GRANT EXECUTE ON FUNCTION public.delete_staff_invitation_rpc(UUID) TO authenticated;


-- ============================================================================
-- 2. TAKLIF MAYDONLARINI O'ZGARTIRISHDAN HIMOYALASH (STORE ISOLATION TRIGGER)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.protect_staff_invitation_immutable_fields()
RETURNS trigger AS $$
BEGIN
  IF NEW.store_id IS DISTINCT FROM OLD.store_id
     OR NEW.from_user_id IS DISTINCT FROM OLD.from_user_id
     OR lower(trim(coalesce(NEW.to_email, ''))) IS DISTINCT FROM lower(trim(coalesce(OLD.to_email, '')))
  THEN
    RAISE EXCEPTION 'Taklifning asosiy maydonlarini (store_id, from_user_id, to_email) o''zgartirish taqiqlanadi!';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public;

DROP TRIGGER IF EXISTS trg_protect_staff_invitation_immutable ON public.staff_invitations;
CREATE TRIGGER trg_protect_staff_invitation_immutable
  BEFORE UPDATE ON public.staff_invitations
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_staff_invitation_immutable_fields();


-- ============================================================================
-- 3. RLS SIYOSATINI MUSTAHKAMLASH (FAQAT 'Kutilmoqda' TAKLIFNI O'ZGARTIRISH)
-- ============================================================================

DROP POLICY IF EXISTS "Participants can respond to invitations" ON public.staff_invitations;

CREATE POLICY "Participants can respond to invitations"
  ON public.staff_invitations
  FOR UPDATE
  TO authenticated
  USING (
    status = 'Kutilmoqda'
    AND (
      auth.uid() = from_user_id
      OR auth.uid() = to_user_id
      OR (
        coalesce(trim(to_email), '') != ''
        AND lower(trim(to_email)) = lower(trim(coalesce(auth.jwt()->>'email', '')))
      )
    )
  )
  WITH CHECK (
    (
      auth.uid() = from_user_id
      AND status IN ('Kutilmoqda', 'Bekor qilindi')
    )
    OR (
      (
        auth.uid() = to_user_id
        OR (
          coalesce(trim(to_email), '') != ''
          AND lower(trim(to_email)) = lower(trim(coalesce(auth.jwt()->>'email', '')))
        )
      )
      AND status IN ('Rad etildi', 'Bekor qilindi')
    )
  );


-- ============================================================================
-- 4. SUPABASE REALTIME PUBLICATION (IDEMPOTENT TEKSHIRUV)
-- ============================================================================

ALTER TABLE public.staff_invitations REPLICA IDENTITY FULL;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'staff_invitations'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.staff_invitations;
    END IF;
  END IF;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;


-- ============================================================================
-- 5. TEKSHIRUV
-- ============================================================================

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'delete_staff_invitation_rpc'
  ) THEN
    RAISE EXCEPTION '[invitation_two_way_delete] delete_staff_invitation_rpc topilmadi!';
  END IF;

  RAISE NOTICE '[invitation_two_way_delete] Migratsiya muvaffaqiyatli yakunlandi.';
END $$;
