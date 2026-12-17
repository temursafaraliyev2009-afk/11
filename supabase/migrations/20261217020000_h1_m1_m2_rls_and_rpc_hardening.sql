-- =============================================================================
-- Migration: 20261217020000_h1_m1_m2_rls_and_rpc_hardening.sql
-- Purpose : Additive security hardening for audit findings H1, M1, M2:
--   H1: Separate Owner vs Employee RLS permissions on store tables & activities
--       - Drop activities_delete_store_members ({public} -> is_store_member)
--       - Restrict DELETE on activities and all 10 store operational tables to
--         is_store_owner(store_id) FOR authenticated
--       - Scope activities SELECT to owner OR own rows (user_id = auth.uid())
--       - Scope SELECT/INSERT/UPDATE on store tables from {public} to authenticated
--   M1: Harden get_owner_active_store(uuid) and revoke anon EXECUTE grants on
--       internal, staffing, and POS RPCs (keep create_public_storefront_order_rpc
--       callable by anon, authenticated for customer storefront checkout)
--   M2: Drop open profiles SELECT USING (true) policy; scope profiles SELECT
--       to own/team/invite participants; add exact-match RPC
--       find_profile_by_identifier_rpc(text) without leaking active_store_id
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Owner check helper (strictly aligned with is_store_member / stores.owner_id)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_store_owner(check_store_id TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid            UUID := auth.uid();
  v_store_owner_id UUID;
  v_emp_owner_id   UUID;
  v_email          TEXT;
BEGIN
  IF v_uid IS NULL OR check_store_id IS NULL OR trim(check_store_id) = '' THEN
    RETURN FALSE;
  END IF;

  -- Primary authoritative source: public.stores
  SELECT owner_id INTO v_store_owner_id
  FROM public.stores
  WHERE id = check_store_id;

  IF FOUND THEN
    RETURN (v_store_owner_id = v_uid);
  END IF;

  -- Fallback for unmigrated legacy stores not yet in public.stores
  SELECT se.owner_id INTO v_emp_owner_id
  FROM public.store_employees se
  WHERE se.store_id = check_store_id
    AND se.owner_id IS NOT NULL
  ORDER BY se.joined_at DESC NULLS LAST
  LIMIT 1;

  IF FOUND THEN
    RETURN (v_emp_owner_id = v_uid);
  END IF;

  v_email := lower(trim(coalesce(
    nullif(auth.jwt()->>'email', ''),
    (SELECT email FROM auth.users WHERE id = v_uid),
    ''
  )));

  -- Reject if caller is an active employee of another owner
  IF EXISTS (
    SELECT 1 FROM public.store_employees se
    WHERE (se.user_id = v_uid OR (v_email <> '' AND lower(trim(se.email)) = v_email))
      AND se.status = 'Faol'
      AND (se.owner_id IS NULL OR se.owner_id <> v_uid)
  ) THEN
    RETURN FALSE;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.staff_invitations si
    WHERE si.store_id = check_store_id
      AND si.from_user_id = v_uid
  ) THEN
    RETURN TRUE;
  END IF;

  RETURN FALSE;
END;
$$;

-- ---------------------------------------------------------------------------
-- 2. H1: Activities & store operational table RLS hardening
-- ---------------------------------------------------------------------------

-- 2a. activities: Owner sees all & can delete; Employee inserts & sees own only
DROP POLICY IF EXISTS "activities_delete_store_members" ON public.activities;
DROP POLICY IF EXISTS "activities_delete_store_owner" ON public.activities;
DROP POLICY IF EXISTS "activities_select_store_members" ON public.activities;
DROP POLICY IF EXISTS "activities_select_owner_or_own" ON public.activities;
DROP POLICY IF EXISTS "activities_insert_store_members" ON public.activities;

CREATE POLICY "activities_select_owner_or_own" ON public.activities
  FOR SELECT TO authenticated
  USING (
    public.is_store_owner(store_id)
    OR (public.is_store_member(store_id) AND user_id = auth.uid())
  );

CREATE POLICY "activities_insert_store_members" ON public.activities
  FOR INSERT TO authenticated
  WITH CHECK (public.is_store_member(store_id));

CREATE POLICY "activities_delete_store_owner" ON public.activities
  FOR DELETE TO authenticated
  USING (public.is_store_owner(store_id));

-- 2b. products: restrict DELETE to Owner (preserve member view/insert/update)
DROP POLICY IF EXISTS "Store members can delete products" ON public.products;
DROP POLICY IF EXISTS "Store owners can delete products" ON public.products;

CREATE POLICY "Store owners can delete products" ON public.products
  FOR DELETE TO authenticated
  USING (public.is_store_owner(store_id));

-- 2c. product_promotions: restrict DELETE to Owner
DROP POLICY IF EXISTS "product_promotions_delete_store_members" ON public.product_promotions;
DROP POLICY IF EXISTS "product_promotions_delete_store_owner" ON public.product_promotions;

CREATE POLICY "product_promotions_delete_store_owner" ON public.product_promotions
  FOR DELETE TO authenticated
  USING (public.is_store_owner(store_id));

-- 2d. sales: move {public} -> authenticated, restrict DELETE to Owner
DROP POLICY IF EXISTS "sales_select_store_members" ON public.sales;
DROP POLICY IF EXISTS "sales_insert_store_members" ON public.sales;
DROP POLICY IF EXISTS "sales_update_store_members" ON public.sales;
DROP POLICY IF EXISTS "sales_delete_store_members" ON public.sales;
DROP POLICY IF EXISTS "sales_delete_store_owner" ON public.sales;

CREATE POLICY "sales_select_store_members" ON public.sales
  FOR SELECT TO authenticated
  USING (public.is_store_member(store_id));

CREATE POLICY "sales_insert_store_members" ON public.sales
  FOR INSERT TO authenticated
  WITH CHECK (public.is_store_member(store_id));

CREATE POLICY "sales_update_store_members" ON public.sales
  FOR UPDATE TO authenticated
  USING (public.is_store_member(store_id))
  WITH CHECK (public.is_store_member(store_id));

CREATE POLICY "sales_delete_store_owner" ON public.sales
  FOR DELETE TO authenticated
  USING (public.is_store_owner(store_id));

-- 2e. debts: move {public} -> authenticated, restrict DELETE to Owner
DROP POLICY IF EXISTS "debts_select_store_members" ON public.debts;
DROP POLICY IF EXISTS "debts_insert_store_members" ON public.debts;
DROP POLICY IF EXISTS "debts_update_store_members" ON public.debts;
DROP POLICY IF EXISTS "debts_delete_store_members" ON public.debts;
DROP POLICY IF EXISTS "debts_delete_store_owner" ON public.debts;

CREATE POLICY "debts_select_store_members" ON public.debts
  FOR SELECT TO authenticated
  USING (public.is_store_member(store_id));

CREATE POLICY "debts_insert_store_members" ON public.debts
  FOR INSERT TO authenticated
  WITH CHECK (public.is_store_member(store_id));

CREATE POLICY "debts_update_store_members" ON public.debts
  FOR UPDATE TO authenticated
  USING (public.is_store_member(store_id))
  WITH CHECK (public.is_store_member(store_id));

CREATE POLICY "debts_delete_store_owner" ON public.debts
  FOR DELETE TO authenticated
  USING (public.is_store_owner(store_id));

-- 2f. debt_payments: move {public} -> authenticated, restrict DELETE to Owner
DROP POLICY IF EXISTS "debt_payments_select" ON public.debt_payments;
DROP POLICY IF EXISTS "debt_payments_insert" ON public.debt_payments;
DROP POLICY IF EXISTS "debt_payments_delete" ON public.debt_payments;
DROP POLICY IF EXISTS "debt_payments_delete_owner" ON public.debt_payments;

CREATE POLICY "debt_payments_select" ON public.debt_payments
  FOR SELECT TO authenticated
  USING (public.is_store_member(store_id));

CREATE POLICY "debt_payments_insert" ON public.debt_payments
  FOR INSERT TO authenticated
  WITH CHECK (public.is_store_member(store_id));

CREATE POLICY "debt_payments_delete_owner" ON public.debt_payments
  FOR DELETE TO authenticated
  USING (public.is_store_owner(store_id));

-- 2g. orders: move {public} -> authenticated, restrict DELETE to Owner
DROP POLICY IF EXISTS "orders_select_store_members" ON public.orders;
DROP POLICY IF EXISTS "orders_insert_store_members" ON public.orders;
DROP POLICY IF EXISTS "orders_update_store_members" ON public.orders;
DROP POLICY IF EXISTS "orders_delete_store_members" ON public.orders;
DROP POLICY IF EXISTS "orders_delete_store_owner" ON public.orders;

CREATE POLICY "orders_select_store_members" ON public.orders
  FOR SELECT TO authenticated
  USING (public.is_store_member(store_id));

CREATE POLICY "orders_insert_store_members" ON public.orders
  FOR INSERT TO authenticated
  WITH CHECK (public.is_store_member(store_id));

CREATE POLICY "orders_update_store_members" ON public.orders
  FOR UPDATE TO authenticated
  USING (public.is_store_member(store_id))
  WITH CHECK (public.is_store_member(store_id));

CREATE POLICY "orders_delete_store_owner" ON public.orders
  FOR DELETE TO authenticated
  USING (public.is_store_owner(store_id));

-- 2h. rentals: move {public} -> authenticated, restrict DELETE to Owner
DROP POLICY IF EXISTS "rentals_select_store_members" ON public.rentals;
DROP POLICY IF EXISTS "rentals_insert_store_members" ON public.rentals;
DROP POLICY IF EXISTS "rentals_update_store_members" ON public.rentals;
DROP POLICY IF EXISTS "rentals_delete_store_members" ON public.rentals;
DROP POLICY IF EXISTS "rentals_delete_store_owner" ON public.rentals;

CREATE POLICY "rentals_select_store_members" ON public.rentals
  FOR SELECT TO authenticated
  USING (public.is_store_member(store_id));

CREATE POLICY "rentals_insert_store_members" ON public.rentals
  FOR INSERT TO authenticated
  WITH CHECK (public.is_store_member(store_id));

CREATE POLICY "rentals_update_store_members" ON public.rentals
  FOR UPDATE TO authenticated
  USING (public.is_store_member(store_id))
  WITH CHECK (public.is_store_member(store_id));

CREATE POLICY "rentals_delete_store_owner" ON public.rentals
  FOR DELETE TO authenticated
  USING (public.is_store_owner(store_id));

-- 2i. installment_contracts: move {public} -> authenticated, restrict DELETE to Owner
DROP POLICY IF EXISTS "installments_select_store_members" ON public.installment_contracts;
DROP POLICY IF EXISTS "installments_insert_store_members" ON public.installment_contracts;
DROP POLICY IF EXISTS "installments_update_store_members" ON public.installment_contracts;
DROP POLICY IF EXISTS "installments_delete_store_members" ON public.installment_contracts;
DROP POLICY IF EXISTS "installments_delete_store_owner" ON public.installment_contracts;

CREATE POLICY "installments_select_store_members" ON public.installment_contracts
  FOR SELECT TO authenticated
  USING (public.is_store_member(store_id));

CREATE POLICY "installments_insert_store_members" ON public.installment_contracts
  FOR INSERT TO authenticated
  WITH CHECK (public.is_store_member(store_id));

CREATE POLICY "installments_update_store_members" ON public.installment_contracts
  FOR UPDATE TO authenticated
  USING (public.is_store_member(store_id))
  WITH CHECK (public.is_store_member(store_id));

CREATE POLICY "installments_delete_store_owner" ON public.installment_contracts
  FOR DELETE TO authenticated
  USING (public.is_store_owner(store_id));

-- 2j. installment_payments: move {public} -> authenticated, restrict DELETE to Owner
DROP POLICY IF EXISTS "inst_payments_select" ON public.installment_payments;
DROP POLICY IF EXISTS "inst_payments_insert" ON public.installment_payments;
DROP POLICY IF EXISTS "inst_payments_delete" ON public.installment_payments;
DROP POLICY IF EXISTS "inst_payments_delete_owner" ON public.installment_payments;

CREATE POLICY "inst_payments_select" ON public.installment_payments
  FOR SELECT TO authenticated
  USING (public.is_store_member(store_id));

CREATE POLICY "inst_payments_insert" ON public.installment_payments
  FOR INSERT TO authenticated
  WITH CHECK (public.is_store_member(store_id));

CREATE POLICY "inst_payments_delete_owner" ON public.installment_payments
  FOR DELETE TO authenticated
  USING (public.is_store_owner(store_id));

-- 2k. expenses: move {public} -> authenticated, restrict DELETE to Owner
DROP POLICY IF EXISTS "expenses_select_store_members" ON public.expenses;
DROP POLICY IF EXISTS "expenses_insert_store_members" ON public.expenses;
DROP POLICY IF EXISTS "expenses_update_store_members" ON public.expenses;
DROP POLICY IF EXISTS "expenses_delete_store_members" ON public.expenses;
DROP POLICY IF EXISTS "expenses_delete_store_owner" ON public.expenses;

CREATE POLICY "expenses_select_store_members" ON public.expenses
  FOR SELECT TO authenticated
  USING (public.is_store_member(store_id));

CREATE POLICY "expenses_insert_store_members" ON public.expenses
  FOR INSERT TO authenticated
  WITH CHECK (public.is_store_member(store_id));

CREATE POLICY "expenses_update_store_members" ON public.expenses
  FOR UPDATE TO authenticated
  USING (public.is_store_member(store_id))
  WITH CHECK (public.is_store_member(store_id));

CREATE POLICY "expenses_delete_store_owner" ON public.expenses
  FOR DELETE TO authenticated
  USING (public.is_store_owner(store_id));

-- ---------------------------------------------------------------------------
-- 3. M1: Harden get_owner_active_store & revoke anon EXECUTE grants
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_owner_active_store(owner_uuid UUID)
RETURNS TEXT
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_caller_id    UUID := auth.uid();
  v_caller_email TEXT;
  v_store_id     TEXT;
BEGIN
  IF v_caller_id IS NULL OR owner_uuid IS NULL THEN
    RETURN NULL;
  END IF;

  IF v_caller_id <> owner_uuid THEN
    v_caller_email := lower(trim(coalesce(
      nullif(auth.jwt()->>'email', ''),
      (SELECT email FROM auth.users WHERE id = v_caller_id),
      ''
    )));

    IF NOT EXISTS (
      SELECT 1
      FROM public.store_employees se
      WHERE se.owner_id = owner_uuid
        AND se.status = 'Faol'
        AND (
          se.user_id = v_caller_id
          OR (v_caller_email <> '' AND lower(trim(se.email)) = v_caller_email)
        )
    ) THEN
      RETURN NULL;
    END IF;
  END IF;

  SELECT active_store_id INTO v_store_id
  FROM public.profiles
  WHERE id = owner_uuid;

  RETURN v_store_id;
END;
$$;

-- Revoke anon (and PUBLIC) EXECUTE on internal, staffing, and POS RPCs
REVOKE ALL ON FUNCTION public.get_owner_active_store(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_owner_active_store(UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.is_store_member(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_store_member(TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.is_store_owner(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_store_owner(TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.is_store_owner_for_invite(TEXT, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_store_owner_for_invite(TEXT, UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.accept_staff_invitation_rpc(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accept_staff_invitation_rpc(UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.delete_staff_invitation_rpc(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_staff_invitation_rpc(UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.remove_store_employee_rpc(TEXT, UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.remove_store_employee_rpc(TEXT, UUID, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.pos_adjust_product_stock_rpc(TEXT, TEXT, NUMERIC, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_adjust_product_stock_rpc(TEXT, TEXT, NUMERIC, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.pos_cancel_sale_with_stock_rpc(TEXT, TEXT, JSONB, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_cancel_sale_with_stock_rpc(TEXT, TEXT, JSONB, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.pos_delete_rental_with_stock_rpc(TEXT, TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_delete_rental_with_stock_rpc(TEXT, TEXT, JSONB) TO authenticated;

REVOKE ALL ON FUNCTION public.pos_installment_contract_op_rpc(TEXT, JSONB, JSONB, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_installment_contract_op_rpc(TEXT, JSONB, JSONB, JSONB) TO authenticated;

REVOKE ALL ON FUNCTION public.pos_upsert_product_metadata_preserve_stock_rpc(TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_upsert_product_metadata_preserve_stock_rpc(TEXT, JSONB) TO authenticated;

REVOKE ALL ON FUNCTION public.pos_upsert_rental_with_stock_rpc(TEXT, JSONB, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_upsert_rental_with_stock_rpc(TEXT, JSONB, JSONB) TO authenticated;

REVOKE ALL ON FUNCTION public.pos_upsert_sale_with_stock_rpc(TEXT, JSONB, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_upsert_sale_with_stock_rpc(TEXT, JSONB, JSONB) TO authenticated;

-- Storefront checkout RPC must remain callable by anon & authenticated
REVOKE ALL ON FUNCTION public.create_public_storefront_order_rpc(TEXT, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_public_storefront_order_rpc(TEXT, JSONB) TO anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. M2: Replace open profiles SELECT policy & add exact-match invite lookup RPC
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "Authenticated users can search profiles" ON public.profiles;
DROP POLICY IF EXISTS "Users can view own or team profiles" ON public.profiles;

CREATE POLICY "Users can view own or team profiles" ON public.profiles
  FOR SELECT TO authenticated
  USING (
    auth.uid() = id
    OR EXISTS (
      SELECT 1 FROM public.store_employees se
      WHERE se.owner_id = auth.uid()
        AND se.user_id = profiles.id
    )
    OR EXISTS (
      SELECT 1 FROM public.store_employees se
      JOIN public.stores s ON s.id = se.store_id
      WHERE s.owner_id = auth.uid()
        AND se.user_id = profiles.id
    )
    OR EXISTS (
      SELECT 1 FROM public.store_employees se
      WHERE se.owner_id = profiles.id
        AND se.status = 'Faol'
        AND (
          se.user_id = auth.uid()
          OR (
            coalesce(nullif(auth.jwt()->>'email', ''), '') <> ''
            AND lower(trim(se.email)) = lower(trim(auth.jwt()->>'email'))
          )
        )
    )
    OR EXISTS (
      SELECT 1
      FROM public.store_employees se_me
      JOIN public.store_employees se_peer ON se_peer.owner_id = se_me.owner_id
      WHERE se_me.status = 'Faol'
        AND se_peer.status = 'Faol'
        AND (
          se_me.user_id = auth.uid()
          OR (
            coalesce(nullif(auth.jwt()->>'email', ''), '') <> ''
            AND lower(trim(se_me.email)) = lower(trim(auth.jwt()->>'email'))
          )
        )
        AND se_peer.user_id = profiles.id
    )
    OR EXISTS (
      SELECT 1 FROM public.staff_invitations si
      WHERE si.status = 'Kutilmoqda'
        AND (
          (si.from_user_id = auth.uid() AND si.to_user_id = profiles.id)
          OR (si.to_user_id = auth.uid() AND si.from_user_id = profiles.id)
        )
    )
  );

-- Exact-match employee search RPC (no wildcard enumeration, no active_store_id)
CREATE OR REPLACE FUNCTION public.find_profile_by_identifier_rpc(p_identifier TEXT)
RETURNS TABLE (
  id UUID,
  email TEXT,
  display_name TEXT,
  first_name TEXT,
  last_name TEXT,
  phone TEXT,
  photo_url TEXT,
  role TEXT,
  email_verified BOOLEAN,
  created_at TIMESTAMPTZ
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid          UUID := auth.uid();
  v_query        TEXT := trim(coalesce(p_identifier, ''));
  v_phone_digits TEXT;
BEGIN
  IF v_uid IS NULL OR v_query = '' THEN
    RETURN;
  END IF;

  IF position('@' IN v_query) > 0 THEN
    RETURN QUERY
    SELECT p.id, p.email, p.display_name, p.first_name, p.last_name,
           p.phone, p.photo_url, p.role, p.email_verified, p.created_at
    FROM public.profiles p
    WHERE lower(trim(coalesce(p.email, ''))) = lower(v_query)
    LIMIT 1;
    RETURN;
  END IF;

  v_phone_digits := regexp_replace(v_query, '\D', '', 'g');
  IF length(v_phone_digits) >= 7 THEN
    RETURN QUERY
    SELECT p.id, p.email, p.display_name, p.first_name, p.last_name,
           p.phone, p.photo_url, p.role, p.email_verified, p.created_at
    FROM public.profiles p
    WHERE trim(coalesce(p.phone, '')) = v_query
       OR regexp_replace(coalesce(p.phone, ''), '\D', '', 'g') = v_phone_digits
       OR (
         length(v_phone_digits) >= 9
         AND length(regexp_replace(coalesce(p.phone, ''), '\D', '', 'g')) >= 9
         AND right(regexp_replace(coalesce(p.phone, ''), '\D', '', 'g'), 9) = right(v_phone_digits, 9)
       )
    LIMIT 1;
    RETURN;
  END IF;

  IF v_query ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RETURN QUERY
    SELECT p.id, p.email, p.display_name, p.first_name, p.last_name,
           p.phone, p.photo_url, p.role, p.email_verified, p.created_at
    FROM public.profiles p
    WHERE p.id = v_query::UUID
    LIMIT 1;
    RETURN;
  END IF;

  RETURN;
END;
$$;

REVOKE ALL ON FUNCTION public.find_profile_by_identifier_rpc(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.find_profile_by_identifier_rpc(TEXT) TO authenticated;
