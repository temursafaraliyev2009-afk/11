-- ============================================================================
-- Savatchi POS — Invitation Acceptance & Owner-Wide Staffing Removal Fix
-- Migration: 20261127_invitation_accept_fix.sql
-- Description:
--   1. public.is_store_owner_for_invite(): Server-side ownership check that
--      verifies public.stores first, and if missing, checks authoritative
--      Owner-Wide links (store_employees.owner_id, prior non-conflicting
--      invitations / owner profiles) while strictly blocking active employees
--      or foreign-store hijacking. Never blindly trusts from_user_id.
--   2. public.is_store_member(): Prevents staff_invitations from overriding an
--      explicit stores.owner_id mismatch.
--   3. public.accept_staff_invitation_rpc(): Verifies recipient, locks row
--      (FOR UPDATE), verifies sender ownership server-side via stores or
--      Owner-Wide architecture, creates stores record if verified & missing,
--      adds store_employees row, and marks invitation 'Qabul qilindi'.
--   4. public.remove_store_employee_rpc(): Supports deleting an employee from
--      ANY store owned by v_caller_id (not just the original p_store_id row),
--      deletes all store_employees rows across ALL of that owner's stores,
--      cancels invitations owner-wide, resets profiles.role safely without
--      touching auth.users, historical sales/debts/activities, or other owners.
--   5. Hardens staff_invitations & store_employees RLS policies (no USING(true)).
--   6. Enables Supabase Realtime + REPLICA IDENTITY FULL for store_employees
--      and staff_invitations so active sessions sync immediately.
-- Idempotent: Safe to run repeatedly; preserves all old migrations.
-- ============================================================================


-- ============================================================================
-- 1. SERVER-SIDE OWNER VERIFICATION HELPER
-- ============================================================================

CREATE OR REPLACE FUNCTION public.is_store_owner_for_invite(
  check_store_id TEXT,
  check_user_id  UUID
)
RETURNS BOOLEAN AS $$
DECLARE
  v_store_owner_id UUID;
  v_emp_owner_id   UUID;
  v_user_email     TEXT;
BEGIN
  IF check_user_id IS NULL OR check_store_id IS NULL OR trim(check_store_id) = '' THEN
    RETURN FALSE;
  END IF;

  -- A) Eng ustuvor va rasmiy manba: public.stores
  SELECT owner_id INTO v_store_owner_id
  FROM public.stores
  WHERE id = check_store_id;

  IF FOUND THEN
    RETURN (v_store_owner_id = check_user_id);
  END IF;

  -- Foydalanuvchi emailini olish (auth.users fallback bilan)
  SELECT lower(trim(coalesce(
    nullif(auth.jwt()->>'email', ''),
    (SELECT email FROM auth.users WHERE id = check_user_id),
    ''
  ))) INTO v_user_email;

  -- B) Do'kon hali public.stores ga yozilmagan bo'lsa, Owner-Wide staffing bog'lanishini tekshirish:
  -- B1) store_employees jadvalida shu store_id uchun allaqachon rasmiy owner_id bormi?
  SELECT owner_id INTO v_emp_owner_id
  FROM public.store_employees
  WHERE store_id = check_store_id
    AND owner_id IS NOT NULL
  ORDER BY joined_at DESC NULLS LAST
  LIMIT 1;

  IF FOUND THEN
    RETURN (v_emp_owner_id = check_user_id);
  END IF;

  -- B2) Tekshirilayotgan foydalanuvchi hozirda BOSHQA egaga faol Xodim bo'lsa -> RAD ETISH!
  --     Faol xodim begona yoki yangi do'konga egadek taklif bera olmaydi.
  IF EXISTS (
    SELECT 1 FROM public.store_employees se
    WHERE (se.user_id = check_user_id OR (v_user_email != '' AND lower(trim(se.email)) = v_user_email))
      AND se.status = 'Faol'
      AND (se.owner_id IS NULL OR se.owner_id != check_user_id)
  ) THEN
    RETURN FALSE;
  END IF;

  -- B3) Shu store_id uchun boshqa egaga tegishli faol/qabul qilingan taklif bormi?
  IF EXISTS (
    SELECT 1 FROM public.staff_invitations si
    WHERE si.store_id = check_store_id
      AND si.from_user_id != check_user_id
      AND si.status IN ('Kutilmoqda', 'Qabul qilindi')
  ) THEN
    RETURN FALSE;
  END IF;

  -- B4) Owner-Wide arxitekturasidagi ishonchli egasi ekanligini tasdiqlash:
  --     (boshqa do'konlar egasi, mavjud jamoa egasi, oldingi taklif egasi yoki active_store_id / Owner roli)
  IF EXISTS (SELECT 1 FROM public.stores s WHERE s.owner_id = check_user_id)
     OR EXISTS (SELECT 1 FROM public.store_employees se WHERE se.owner_id = check_user_id)
     OR EXISTS (SELECT 1 FROM public.staff_invitations si WHERE si.store_id = check_store_id AND si.from_user_id = check_user_id)
     OR EXISTS (
       SELECT 1 FROM public.profiles p
       WHERE p.id = check_user_id
         AND (
           p.active_store_id = check_store_id
           OR p.role IN ('Do''kon egasi', 'Do‘kon egasi', 'Magazin egasi', 'Admin')
         )
     )
  THEN
    RETURN TRUE;
  END IF;

  RETURN FALSE;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path = public;

REVOKE EXECUTE ON FUNCTION public.is_store_owner_for_invite(TEXT, UUID) FROM public;
GRANT EXECUTE ON FUNCTION public.is_store_owner_for_invite(TEXT, UUID) TO authenticated;


-- ============================================================================
-- 2. is_store_member() FUNKSIYASINI MUSTAHKAMLASH (OWNER-WIDE ISOLATION)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.is_store_member(check_store_id TEXT)
RETURNS BOOLEAN AS $$
DECLARE
  v_uid            UUID := auth.uid();
  v_email          TEXT;
  v_store_owner_id UUID;
BEGIN
  IF v_uid IS NULL OR check_store_id IS NULL OR trim(check_store_id) = '' THEN
    RETURN FALSE;
  END IF;

  v_email := lower(trim(coalesce(
    nullif(auth.jwt()->>'email', ''),
    (SELECT email FROM auth.users WHERE id = v_uid),
    ''
  )));

  -- Rasmiy do'kon egasini public.stores dan aniqlash
  SELECT owner_id INTO v_store_owner_id
  FROM public.stores
  WHERE id = check_store_id;

  -- 1. Do'kon egasining o'zi (stores.owner_id bo'yicha)
  IF v_store_owner_id IS NOT NULL THEN
    IF v_store_owner_id = v_uid THEN
      RETURN TRUE;
    END IF;

    -- OWNER-WIDE MEMBERSHIP:
    -- Xodim shu Owner'ga tegishli istalgan do'konda 'Faol' bo'lsa ruxsat
    IF EXISTS (
      SELECT 1 FROM public.store_employees se
      WHERE se.owner_id = v_store_owner_id
        AND (se.user_id = v_uid OR (v_email != '' AND lower(trim(se.email)) = v_email))
        AND se.status = 'Faol'
    ) THEN
      RETURN TRUE;
    END IF;

    -- Do'konning aniq egasi boshqa odam -> begonalarga ruxsat YO'Q
    RETURN FALSE;
  END IF;

  -- 2. stores jadvalida topilmagan eski/migratsiya qilinmagan do'konlar uchun:
  --    Faqat shu do'konning egasi (staff_invitations.from_user_id) yoki to'g'ridan-to'g'ri faol xodim
  IF EXISTS (
    SELECT 1 FROM public.staff_invitations si
    WHERE si.store_id = check_store_id AND si.from_user_id = v_uid
  ) AND NOT EXISTS (
    SELECT 1 FROM public.store_employees se
    WHERE (se.user_id = v_uid OR (v_email != '' AND lower(trim(se.email)) = v_email))
      AND se.status = 'Faol'
      AND (se.owner_id IS NULL OR se.owner_id != v_uid)
  ) THEN
    RETURN TRUE;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.store_employees se
    WHERE se.store_id = check_store_id
      AND (se.user_id = v_uid OR (v_email != '' AND lower(trim(se.email)) = v_email))
      AND se.status = 'Faol'
  ) THEN
    RETURN TRUE;
  END IF;

  RETURN FALSE;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path = public;

REVOKE EXECUTE ON FUNCTION public.is_store_member(TEXT) FROM public;
GRANT EXECUTE ON FUNCTION public.is_store_member(TEXT) TO authenticated;


-- ============================================================================
-- 3. accept_staff_invitation_rpc NI XAVFSIZ YANGILASH
--    - from_user_id ni ko'r-ko'rona qabul qilmaydi; server darajasida tekshiradi.
--    - stores da do'kon topilmasa, Owner-Wide bog'lanish orqali tasdiqlaydi.
--    - Email/user_id va takroriy qabul qilish tekshiruvlarini qat'iy bajaradi.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.accept_staff_invitation_rpc(p_invitation_id UUID)
RETURNS jsonb AS $$
DECLARE
  v_invitation         RECORD;
  v_current_user_id    UUID := auth.uid();
  v_current_user_email TEXT;
  v_store_owner_id     UUID;
  v_emp_owner_id       UUID;
  v_new_emp_id         UUID;
BEGIN
  -- 1. Autentifikatsiya tekshiruvi
  IF v_current_user_id IS NULL THEN
    RAISE EXCEPTION 'Avtorizatsiya talab etiladi!';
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

  -- 3. Taklif holati tekshiruvi (ikkinchi marta qabul qilish bloklanadi)
  IF v_invitation.status != 'Kutilmoqda' THEN
    RAISE EXCEPTION 'Ushbu taklif allaqachon ko''rib chiqilgan (Holati: %)', v_invitation.status;
  END IF;

  -- 4. O'z taklifini o'zi qabul qilishini bloklash
  IF v_invitation.from_user_id = v_current_user_id THEN
    RAISE EXCEPTION 'O''z taklifingizni xodim sifatida qabul qila olmaysiz!';
  END IF;

  -- 5. Qabul qiluvchi tekshiruvi — faqat tegishli email yoki akkaunt egasi qabul qilsin
  IF (v_invitation.to_user_id IS NOT NULL AND v_invitation.to_user_id != v_current_user_id)
     OR (coalesce(trim(v_invitation.to_email), '') != '' AND lower(trim(v_invitation.to_email)) != v_current_user_email)
     OR (v_invitation.to_user_id IS NULL AND coalesce(trim(v_invitation.to_email), '') = '')
  THEN
    RAISE EXCEPTION 'Siz ushbu taklifning qabul qiluvchisi emassiz!';
  END IF;

  -- 6. SERVER DARAJASIDA DO'KON EGASINI ANIQLASH VA TEKSHIRISH
  --    a) Birinchi manba: public.stores
  SELECT owner_id INTO v_store_owner_id
  FROM public.stores
  WHERE id = v_invitation.store_id;

  IF FOUND AND v_store_owner_id IS NOT NULL THEN
    IF v_store_owner_id != v_invitation.from_user_id THEN
      RAISE EXCEPTION 'Xavfsizlik xatosi: Taklif yuborgan foydalanuvchi ushbu do''konning haqiqiy egasi emas!';
    END IF;
  ELSE
    -- b) stores da do'kon topilmadi: Owner-Wide staffing bog'lanishi orqali tasdiqlash
    SELECT owner_id INTO v_emp_owner_id
    FROM public.store_employees
    WHERE store_id = v_invitation.store_id
      AND owner_id IS NOT NULL
    ORDER BY joined_at DESC NULLS LAST
    LIMIT 1;

    IF v_emp_owner_id IS NOT NULL THEN
      IF v_emp_owner_id != v_invitation.from_user_id THEN
        RAISE EXCEPTION 'Xavfsizlik xatosi: Taklif yuborgan foydalanuvchi ushbu do''konning haqiqiy egasi emas!';
      END IF;
      v_store_owner_id := v_emp_owner_id;
    ELSE
      -- from_user_id ko'r-ko'rona qabul qilinmaydi: server helper orqali tekshiriladi
      IF NOT public.is_store_owner_for_invite(v_invitation.store_id, v_invitation.from_user_id) THEN
        RAISE EXCEPTION 'Do''kon topilmadi yoki taklif yuborgan foydalanuvchining egalik huquqi tasdiqlanmadi!';
      END IF;
      v_store_owner_id := v_invitation.from_user_id;
    END IF;

    -- Tasdiqlangan Owner-Wide do'kon uchun public.stores da yozuv mavjudligini ta'minlash
    -- (boshqa qurilmada readEmployeeStore, products/sales FK va RLS ishlashi uchun)
    INSERT INTO public.stores (id, owner_id, name, type)
    VALUES (
      v_invitation.store_id,
      v_store_owner_id,
      coalesce(nullif(trim(v_invitation.store_name), ''), 'Savatchi Do''koni'),
      coalesce(nullif(trim(v_invitation.store_type), ''), 'food')
    )
    ON CONFLICT (id) DO NOTHING;
  END IF;

  -- 7. Guard bypass flagini yoqish (BEFORE UPDATE trigger uchun)
  PERFORM set_config('savatchi.bypass_employee_guard', 'on', true);

  -- 8. store_employees ga haqiqiy bog'lanishni yaratish yoki yangilash
  INSERT INTO public.store_employees (
    store_id,
    owner_id,
    user_id,
    name,
    email,
    role,
    status,
    joined_at
  ) VALUES (
    v_invitation.store_id,
    v_store_owner_id,
    v_current_user_id,
    coalesce(
      nullif(trim(auth.jwt()->>'name'), ''),
      (SELECT nullif(trim(display_name), '') FROM public.profiles WHERE id = v_current_user_id),
      split_part(v_current_user_email, '@', 1)
    ),
    v_current_user_email,
    'Xodim',
    'Faol',
    now()
  )
  ON CONFLICT (store_id, email) DO UPDATE SET
    owner_id  = EXCLUDED.owner_id,
    role      = 'Xodim',
    status    = 'Faol',
    user_id   = EXCLUDED.user_id,
    joined_at = now()
  RETURNING id INTO v_new_emp_id;

  -- 9. Taklif holatini 'Qabul qilindi' ga o'tkazish
  UPDATE public.staff_invitations
  SET
    status       = 'Qabul qilindi',
    to_user_id   = v_current_user_id,
    responded_at = now()
  WHERE id = p_invitation_id;

  -- 10. Xodim va Owner profil rollarini sinxronlash
  UPDATE public.profiles
  SET role = 'Xodim', updated_at = now()
  WHERE id = v_current_user_id;

  UPDATE public.profiles
  SET role = 'Do‘kon egasi', updated_at = now()
  WHERE id = v_store_owner_id
    AND role = 'Foydalanuvchi';

  -- 11. Guard bypass flagini o'chirish
  PERFORM set_config('savatchi.bypass_employee_guard', 'off', true);

  RETURN jsonb_build_object(
    'success',    true,
    'storeId',    v_invitation.store_id,
    'ownerId',    v_store_owner_id,
    'employeeId', v_new_emp_id,
    'role',       'Xodim'
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE EXECUTE ON FUNCTION public.accept_staff_invitation_rpc(UUID) FROM public;
GRANT EXECUTE ON FUNCTION public.accept_staff_invitation_rpc(UUID) TO authenticated;


-- ============================================================================
-- 4. remove_store_employee_rpc NI OWNER-WIDE VA KROSS-DO'KON UCHUN TUZATISH
--    Muammo: Egasi xodimni 2-do'kondan o'chirmoqchi bo'lganda, xodim yozuvi
--    store_employees jadvalida faqat 1-do'kon store_id bilan saqlangan bo'lsa,
--    WHERE store_id = p_store_id 'Xodim topilmadi!' qaytarib qolardi.
--    Yechim: Xodimni egasining (v_caller_id) BARCHA do'konlari bo'ylab qidiradi
--    va shu egaga tegishli BARCHA do'konlardagi xodim yozuvlarini o'chiradi.
--    Boshqa egalarning do'konlari va tarixiy savdo/qarz/faoliyatga tegmaydi!
-- ============================================================================

CREATE OR REPLACE FUNCTION public.remove_store_employee_rpc(
  p_store_id       TEXT,
  p_employee_id    UUID DEFAULT NULL,
  p_employee_email TEXT DEFAULT NULL
)
RETURNS jsonb AS $$
DECLARE
  v_caller_id           UUID := auth.uid();
  v_caller_email        TEXT;
  v_employee            RECORD;
  v_is_owner            BOOLEAN := false;
  v_deleted_count       INT := 0;
  v_remaining_emp_count INT := 0;
BEGIN
  -- 1. Autentifikatsiya tekshiruvi
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Avtorizatsiya talab etiladi!';
  END IF;

  v_caller_email := lower(trim(coalesce(
    nullif(auth.jwt()->>'email', ''),
    (SELECT email FROM auth.users WHERE id = v_caller_id),
    ''
  )));

  -- 2. Haqiqiy Owner ekanligini tekshirish
  IF public.is_store_owner_for_invite(p_store_id, v_caller_id) THEN
    v_is_owner := true;
  END IF;

  -- Agar p_store_id stores da bo'lmasa ham, xodim yozuvida owner_id = v_caller_id bo'lsa
  IF NOT v_is_owner AND NOT EXISTS (
    SELECT 1 FROM public.stores WHERE id = p_store_id AND owner_id != v_caller_id
  ) AND EXISTS (
    SELECT 1 FROM public.store_employees
    WHERE owner_id = v_caller_id
      AND (
        (p_employee_id IS NOT NULL AND (id = p_employee_id OR user_id = p_employee_id))
        OR (p_employee_email IS NOT NULL AND lower(trim(email)) = lower(trim(p_employee_email)))
      )
  ) THEN
    v_is_owner := true;
  END IF;

  IF NOT v_is_owner THEN
    RAISE EXCEPTION 'Faqat do''kon egasi xodimlarni o''chirish huquqiga ega!';
  END IF;

  -- 3. O'chiriladigan xodimni egasining BARCHA do'konlari bo'ylab aniqlash
  SELECT * INTO v_employee
  FROM public.store_employees
  WHERE (
      owner_id = v_caller_id
      OR store_id = p_store_id
      OR store_id IN (SELECT id FROM public.stores WHERE owner_id = v_caller_id)
    )
    AND (
      (p_employee_id IS NOT NULL AND (user_id = p_employee_id OR id = p_employee_id))
      OR (p_employee_email IS NOT NULL AND lower(trim(email)) = lower(trim(p_employee_email)))
    )
  ORDER BY CASE WHEN store_id = p_store_id THEN 0 ELSE 1 END, joined_at DESC NULLS LAST
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Xodim topilmadi!';
  END IF;

  -- 4. Do'kon egasini o'z jamoasidan o'chirib yuborishdan himoya
  IF (v_employee.user_id IS NOT NULL AND v_employee.user_id = v_caller_id)
     OR (v_caller_email != '' AND lower(trim(v_employee.email)) = v_caller_email)
  THEN
    RAISE EXCEPTION 'Do''kon egasini xodimlar ro''yxatidan o''chirib bo''lmaydi!';
  END IF;

  -- 5. Guard bypass flagini yoqish
  PERFORM set_config('savatchi.bypass_employee_guard', 'on', true);

  -- 6. OWNER-WIDE O'CHIRISH:
  --    Faqat shu egaga (v_caller_id) va uning do'konlariga tegishli yozuvlar o'chiriladi.
  --    Boshqa egaga tegishli store_employees yozuvlariga mutlaqo tegilmaydi!
  DELETE FROM public.store_employees
  WHERE (
      owner_id = v_caller_id
      OR store_id = p_store_id
      OR store_id IN (SELECT id FROM public.stores WHERE owner_id = v_caller_id)
    )
    AND (
      id = v_employee.id
      OR (v_employee.user_id IS NOT NULL AND user_id = v_employee.user_id)
      OR (coalesce(trim(v_employee.email), '') != '' AND lower(trim(email)) = lower(trim(v_employee.email)))
    );

  GET DIAGNOSTICS v_deleted_count = ROW_COUNT;

  -- 7. Shu egaga tegishli barcha do'konlardagi takliflarni 'Bekor qilindi' holatiga o'tkazish
  UPDATE public.staff_invitations
  SET
    status       = 'Bekor qilindi',
    responded_at = now()
  WHERE (
      from_user_id = v_caller_id
      OR store_id IN (SELECT id FROM public.stores WHERE owner_id = v_caller_id)
    )
    AND status IN ('Kutilmoqda', 'Qabul qilindi')
    AND (
      (v_employee.user_id IS NOT NULL AND to_user_id = v_employee.user_id)
      OR (coalesce(trim(v_employee.email), '') != '' AND lower(trim(to_email)) = lower(trim(v_employee.email)))
    );

  -- 8. Agar bu xodim boshqa HЕCH QAYSI egada faol bo'lmasa, profil rolini 'Foydalanuvchi'ga qaytarish
  --    (Auth akkaunti o'chirilmaydi; savdo, qarz, faoliyat tarixi saqlanadi)
  IF v_employee.user_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.store_employees
      WHERE user_id = v_employee.user_id
        AND status  = 'Faol'
    ) THEN
      UPDATE public.profiles
      SET role = 'Foydalanuvchi', updated_at = now()
      WHERE id = v_employee.user_id AND role = 'Xodim';
    END IF;
  END IF;

  -- 9. Agar egasida boshqa faol xodim qolmagan bo'lsa, egasining profil rolini 'Foydalanuvchi'ga qaytarish
  SELECT COUNT(*) INTO v_remaining_emp_count
  FROM public.store_employees
  WHERE owner_id = v_caller_id
    AND status = 'Faol';

  IF v_remaining_emp_count = 0 THEN
    UPDATE public.profiles
    SET role = 'Foydalanuvchi', updated_at = now()
    WHERE id = v_caller_id
      AND role IN ('Do''kon egasi', 'Do‘kon egasi', 'Magazin egasi');
  END IF;

  -- 10. Guard bypass flagini qayta o'chirish
  PERFORM set_config('savatchi.bypass_employee_guard', 'off', true);

  RETURN jsonb_build_object(
    'success',                 true,
    'message',                 format('Xodim egasining barcha do''konlaridan o''chirildi (%s ta yozuv)', v_deleted_count),
    'ownerId',                 v_caller_id,
    'employeeUserId',          v_employee.user_id,
    'employeeEmail',           v_employee.email,
    'deletedCount',            v_deleted_count,
    'remainingEmployeesCount', v_remaining_emp_count
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE EXECUTE ON FUNCTION public.remove_store_employee_rpc(TEXT, UUID, TEXT) FROM public;
GRANT EXECUTE ON FUNCTION public.remove_store_employee_rpc(TEXT, UUID, TEXT) TO authenticated;


-- ============================================================================
-- 5. RLS SIYOSATLARI (USING(true) ISHLATMASDAN, QAT'IY HIMOYA BILAN)
-- ============================================================================

-- A) staff_invitations INSERT: Server-side owner verification
DROP POLICY IF EXISTS "Store owners can send invitations" ON public.staff_invitations;

CREATE POLICY "Store owners can send invitations"
  ON public.staff_invitations
  FOR INSERT
  TO authenticated
  WITH CHECK (
    auth.uid() = from_user_id
    AND from_user_id IS NOT NULL
    AND public.is_store_owner_for_invite(store_id, auth.uid())
  );

-- B) staff_invitations SELECT: Faqat taklif ishtirokchilari ko'ra oladi
DROP POLICY IF EXISTS "Users can view relevant invitations" ON public.staff_invitations;

CREATE POLICY "Users can view relevant invitations"
  ON public.staff_invitations
  FOR SELECT
  TO authenticated
  USING (
    auth.uid() = from_user_id
    OR auth.uid() = to_user_id
    OR lower(trim(to_email)) = lower(trim(coalesce(auth.jwt()->>'email', '')))
  );

-- C) staff_invitations UPDATE: Faqat taklif ishtirokchilari
DROP POLICY IF EXISTS "Participants can respond to invitations" ON public.staff_invitations;

CREATE POLICY "Participants can respond to invitations"
  ON public.staff_invitations
  FOR UPDATE
  TO authenticated
  USING (
    auth.uid() = from_user_id
    OR auth.uid() = to_user_id
    OR lower(trim(to_email)) = lower(trim(coalesce(auth.jwt()->>'email', '')))
  )
  WITH CHECK (
    auth.uid() = from_user_id
    OR auth.uid() = to_user_id
    OR lower(trim(to_email)) = lower(trim(coalesce(auth.jwt()->>'email', '')))
  );

-- D) stores SELECT: Owner-Wide a'zolar (egasi boshqa do'konga o'tganda readEmployeeStore ishlashi uchun)
DROP POLICY IF EXISTS "Store members and owner can view store" ON public.stores;

CREATE POLICY "Store members and owner can view store"
  ON public.stores
  FOR SELECT
  TO authenticated
  USING (
    auth.uid() = owner_id
    OR public.is_store_member(id)
  );

-- E) store_employees SELECT: Egasi, xodimning o'zi yoki shu do'kon/jamoa a'zosi ko'ra oladi
DROP POLICY IF EXISTS "Store members and owners can view store employees" ON public.store_employees;

CREATE POLICY "Store members and owners can view store employees"
  ON public.store_employees
  FOR SELECT
  TO authenticated
  USING (
    owner_id = auth.uid()
    OR user_id = auth.uid()
    OR lower(trim(email)) = lower(trim(coalesce(auth.jwt()->>'email', '')))
    OR public.is_store_member(store_id)
  );


-- ============================================================================
-- 6. SUPABASE REALTIME PUBLICATION (Xodim o'chirilganda boshqa qurilmalarda sinxronlash)
-- ============================================================================

ALTER TABLE public.store_employees REPLICA IDENTITY FULL;
ALTER TABLE public.staff_invitations REPLICA IDENTITY FULL;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'store_employees'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.store_employees;
    END IF;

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
-- 7. TEKSHIRUV
-- ============================================================================

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'is_store_owner_for_invite'
  ) THEN
    RAISE EXCEPTION '[invitation_accept_fix] is_store_owner_for_invite topilmadi!';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'accept_staff_invitation_rpc'
  ) THEN
    RAISE EXCEPTION '[invitation_accept_fix] accept_staff_invitation_rpc topilmadi!';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'remove_store_employee_rpc'
  ) THEN
    RAISE EXCEPTION '[invitation_accept_fix] remove_store_employee_rpc topilmadi!';
  END IF;

  RAISE NOTICE '[invitation_accept_fix] Migratsiya muvaffaqiyatli yakunlandi.';
END $$;
