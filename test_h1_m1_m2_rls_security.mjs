import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

function parseEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return {};
  const out = {};
  for (const line of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

const envTest = parseEnvFile(path.resolve('.env.test.local'));
const SUPABASE_URL = process.env.SAVATCHI_TEST_SUPABASE_URL || envTest.VITE_SUPABASE_URL || 'http://127.0.0.1:54321';
const SUPABASE_ANON_KEY = process.env.SAVATCHI_TEST_SUPABASE_ANON_KEY || envTest.VITE_SUPABASE_ANON_KEY;

if (!SUPABASE_URL || SUPABASE_URL.includes('rzrrvodiegjfwtebxxvo') || !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/i.test(SUPABASE_URL)) {
  console.error('SAFETY ABORT: test_h1_m1_m2_rls_security.mjs faqat lokal Supabase muhitida ishlaydi.');
  process.exit(1);
}
if (!SUPABASE_ANON_KEY) {
  console.error('Missing local VITE_SUPABASE_ANON_KEY in .env.test.local');
  process.exit(1);
}

function psql(sql) {
  return execFileSync(
    'docker',
    ['exec', '-i', 'supabase_db_LOYIHA', 'psql', '-U', 'postgres', '-d', 'postgres', '-t', '-A', '-v', 'ON_ERROR_STOP=1'],
    { input: sql, encoding: 'utf8' }
  ).trim();
}

async function signIn(email, password) {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: {
      apikey: SUPABASE_ANON_KEY,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ email, password }),
  });
  const body = await res.json();
  if (!res.ok || !body.access_token) {
    throw new Error(`Auth failed for ${email}: ${res.status} ${JSON.stringify(body)}`);
  }
  return { token: body.access_token, userId: body.user.id, email: body.user.email };
}

async function restReq(method, pathAndQuery, { token = SUPABASE_ANON_KEY, body, prefer = 'return=representation' } = {}) {
  const headers = {
    apikey: SUPABASE_ANON_KEY,
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };
  if (prefer) headers.Prefer = prefer;
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${pathAndQuery}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: res.status, data: json };
}

const OUTSIDER_ID = '99999999-9999-4999-8999-999999999901';
const OUTSIDER_EMAIL = 'outsider.audit@savatchi.test';
const OUTSIDER_PASS = 'OutsiderPass#2026';
const OWNER_ACTIVITY_ID = 'act-rls-owner-test-001';
const EMP_ACTIVITY_ID = 'act-rls-emp-test-001';
const TEST_SALE_ID = 'sale-rls-test-001';
const TEST_EXPENSE_ID = 'exp-rls-test-001';

async function run() {
  console.log('=== H1 / M1 / M2 REAL LOCAL POSTGRESQL & JWT RLS VERIFICATION ===');

  const owner = await signIn('owner.audit@savatchi.test', 'AuditPass#2026');
  const employee = await signIn('employee.audit@savatchi.test', 'AuditPass#2026');

  const outsiderEmailPsql = OUTSIDER_EMAIL;
  void outsiderEmailPsql;

  // Create/ensure synthetic outsider user cleanly via Supabase Auth admin API using local default service role or SQL auth schema
  try {
    psql(`
      DO $$
      DECLARE
        v_instance uuid;
      BEGIN
        SELECT id INTO v_instance FROM auth.instances LIMIT 1;
        IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = '${OUTSIDER_ID}') THEN
          INSERT INTO auth.users (
            instance_id, id, aud, role, email, encrypted_password,
            email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
            created_at, updated_at, confirmation_token, email_change, email_change_token_new, recovery_token
          )
          SELECT
            coalesce(v_instance, '00000000-0000-0000-0000-000000000000'::uuid),
            '${OUTSIDER_ID}'::uuid,
            'authenticated',
            'authenticated',
            '${OUTSIDER_EMAIL}',
            crypt('${OUTSIDER_PASS}', gen_salt('bf')),
            now(),
            '{"provider":"email","providers":["email"]}'::jsonb,
            '{"full_name":"Outsider Audit"}'::jsonb,
            now(),
            now(),
            '', '', '', '';
        END IF;
      END $$;

      INSERT INTO public.profiles (id, email, display_name, first_name, role, phone, active_store_id)
      VALUES ('${OUTSIDER_ID}'::uuid, '${OUTSIDER_EMAIL}', 'Outsider Audit', 'Outsider', 'Do''kon egasi', '+998901112233', 'unrelated_store_xyz')
      ON CONFLICT (id) DO UPDATE SET
        email = EXCLUDED.email,
        phone = EXCLUDED.phone,
        active_store_id = EXCLUDED.active_store_id;

      UPDATE public.profiles SET active_store_id = 'audit_store' WHERE id = '${owner.userId}'::uuid;

      INSERT INTO public.activities (store_id, id, user_id, user_name, title, action, type)
      VALUES
        ('audit_store', '${OWNER_ACTIVITY_ID}', '${owner.userId}'::uuid, 'Owner', 'Owner audit action', 'test', 'general'),
        ('audit_store', '${EMP_ACTIVITY_ID}', '${employee.userId}'::uuid, 'Employee', 'Employee audit action', 'test', 'general')
      ON CONFLICT (store_id, id) DO NOTHING;

      INSERT INTO public.sales (store_id, id, seller_id, seller_name, product_name, quantity, unit_price, total, payment_type)
      VALUES ('audit_store', '${TEST_SALE_ID}', '${owner.userId}'::uuid, 'Owner', 'RLS Test Product', 1, 1000, 1000, 'Naqd')
      ON CONFLICT (store_id, id) DO NOTHING;

      INSERT INTO public.expenses (store_id, id, name, amount, date, payment_type)
      VALUES ('audit_store', '${TEST_EXPENSE_ID}', 'RLS Test Expense', 500, '2026-12-17', 'Naqd')
      ON CONFLICT (store_id, id) DO NOTHING;
    `);

    const outsider = await signIn(OUTSIDER_EMAIL, OUTSIDER_PASS);
    // -----------------------------------------------------------------------
    // H1: Owner vs Employee vs Outsider vs Anon table RLS checks
    // -----------------------------------------------------------------------
    const anonAct = await restReq('GET', 'activities?store_id=eq.audit_store');
    assert.ok(anonAct.status === 401 || anonAct.status === 403 || (Array.isArray(anonAct.data) && anonAct.data.length === 0),
      `Anon activities read blocked, got ${anonAct.status}`);

    const anonDelSale = await restReq('DELETE', `sales?id=eq.${TEST_SALE_ID}`);
    assert.ok(anonDelSale.status === 401 || anonDelSale.status === 403 || (Array.isArray(anonDelSale.data) && anonDelSale.data.length === 0),
      `Anon sale delete blocked, got ${anonDelSale.status}`);

    const outsiderSales = await restReq('GET', 'sales?store_id=eq.audit_store', { token: outsider.token });
    assert.equal(outsiderSales.status, 200);
    assert.equal(outsiderSales.data.length, 0, 'Outsider cannot read audit_store sales');

    const outsiderActs = await restReq('GET', 'activities?store_id=eq.audit_store', { token: outsider.token });
    assert.equal(outsiderActs.status, 200);
    assert.equal(outsiderActs.data.length, 0, 'Outsider cannot read audit_store activities');

    const empActs = await restReq('GET', `activities?store_id=eq.audit_store&id=in.(${OWNER_ACTIVITY_ID},${EMP_ACTIVITY_ID})`, { token: employee.token });
    assert.equal(empActs.status, 200);
    assert.equal(empActs.data.length, 1, 'Employee sees only own activity row, not owner row');
    assert.equal(empActs.data[0].id, EMP_ACTIVITY_ID);

    const ownerActs = await restReq('GET', `activities?store_id=eq.audit_store&id=in.(${OWNER_ACTIVITY_ID},${EMP_ACTIVITY_ID})`, { token: owner.token });
    assert.equal(ownerActs.status, 200);
    assert.equal(ownerActs.data.length, 2, 'Owner sees all store activities');

    const empDelAct = await restReq('DELETE', `activities?store_id=eq.audit_store&id=eq.${EMP_ACTIVITY_ID}`, { token: employee.token });
    assert.equal(empDelAct.data.length, 0, 'Employee CANNOT delete even own activity row');

    const empDelOwnerAct = await restReq('DELETE', `activities?store_id=eq.audit_store&id=eq.${OWNER_ACTIVITY_ID}`, { token: employee.token });
    assert.equal(empDelOwnerAct.data.length, 0, 'Employee CANNOT delete owner activity row');

    const empDelSale = await restReq('DELETE', `sales?store_id=eq.audit_store&id=eq.${TEST_SALE_ID}`, { token: employee.token });
    assert.equal(empDelSale.data.length, 0, 'Employee CANNOT delete sales row via PostgREST');

    const empDelExpense = await restReq('DELETE', `expenses?store_id=eq.audit_store&id=eq.${TEST_EXPENSE_ID}`, { token: employee.token });
    assert.equal(empDelExpense.data.length, 0, 'Employee CANNOT delete expenses row via PostgREST');

    const empReadSales = await restReq('GET', `sales?store_id=eq.audit_store&id=eq.${TEST_SALE_ID}`, { token: employee.token });
    assert.equal(empReadSales.data.length, 1, 'Employee CAN still read store sales');

    const ownerDelSale = await restReq('DELETE', `sales?store_id=eq.audit_store&id=eq.${TEST_SALE_ID}`, { token: owner.token });
    assert.equal(ownerDelSale.data.length, 1, 'Owner CAN delete store sale');

    const ownerDelAct = await restReq('DELETE', `activities?store_id=eq.audit_store&id=eq.${OWNER_ACTIVITY_ID}`, { token: owner.token });
    assert.equal(ownerDelAct.data.length, 1, 'Owner CAN delete store activity');

    // Also verify authenticated owner can invoke pos_cancel_sale_with_stock_rpc while anon is blocked
    const anonCancelSale = await restReq('POST', 'rpc/pos_cancel_sale_with_stock_rpc', {
      body: { p_store_id: 'audit_store', p_sale_id: TEST_SALE_ID, p_stock_updates: [], p_op_id: 'anon_cancel_test' }
    });
    assert.ok(anonCancelSale.status === 401 || anonCancelSale.status === 403, `Anon blocked from pos_cancel_sale_with_stock_rpc (${anonCancelSale.status})`);

    const ownerCancelSale = await restReq('POST', 'rpc/pos_cancel_sale_with_stock_rpc', {
      token: owner.token,
      body: { p_store_id: 'audit_store', p_sale_id: 'non_existent_cancel_sale_999', p_stock_updates: [], p_op_id: `owner_cancel_test_${Date.now()}` }
    });
    assert.equal(ownerCancelSale.status, 200, 'Authenticated Owner CAN call pos_cancel_sale_with_stock_rpc');

    console.log('PASS [H1]: Owner vs Employee vs Outsider vs Anon RLS verified');

    // -----------------------------------------------------------------------
    // M1: get_owner_active_store & anon RPC privilege hardening
    // -----------------------------------------------------------------------
    const anonActiveStore = await restReq('POST', 'rpc/get_owner_active_store', { body: { owner_uuid: owner.userId } });
    assert.ok(anonActiveStore.status === 401 || anonActiveStore.status === 403, `Anon blocked from get_owner_active_store (${anonActiveStore.status})`);

    const anonPosRpc = await restReq('POST', 'rpc/pos_upsert_sale_with_stock_rpc', {
      body: { p_store_id: 'audit_store', p_sale: {}, p_stock_updates: [] }
    });
    assert.ok(anonPosRpc.status === 401 || anonPosRpc.status === 403, `Anon blocked from pos_upsert_sale_with_stock_rpc (${anonPosRpc.status})`);

    const anonInviteRpc = await restReq('POST', 'rpc/find_profile_by_identifier_rpc', {
      body: { p_identifier: owner.email }
    });
    assert.ok(anonInviteRpc.status === 401 || anonInviteRpc.status === 403, `Anon blocked from find_profile_by_identifier_rpc (${anonInviteRpc.status})`);

    // Public storefront order RPC MUST remain executable by anon (non-401/403)
    const anonStorefrontOrder = await restReq('POST', 'rpc/create_public_storefront_order_rpc', {
      body: { p_store_id: 'non_existent_store_id', p_order: { customerName: 'Test', total: 1000, items: [] } }
    });
    assert.ok(anonStorefrontOrder.status !== 401 && anonStorefrontOrder.status !== 403,
      `Anon keeps access to create_public_storefront_order_rpc (got ${anonStorefrontOrder.status})`);

    const outsiderActiveStore = await restReq('POST', 'rpc/get_owner_active_store', {
      token: outsider.token,
      body: { owner_uuid: owner.userId }
    });
    assert.equal(outsiderActiveStore.status, 200);
    assert.equal(outsiderActiveStore.data, null, 'Outsider receives NULL from get_owner_active_store');

    const empActiveStore = await restReq('POST', 'rpc/get_owner_active_store', {
      token: employee.token,
      body: { owner_uuid: owner.userId }
    });
    assert.equal(empActiveStore.status, 200);
    assert.equal(empActiveStore.data, 'audit_store', 'Active employee still reads owner active_store_id');

    const ownerActiveStore = await restReq('POST', 'rpc/get_owner_active_store', {
      token: owner.token,
      body: { owner_uuid: owner.userId }
    });
    assert.equal(ownerActiveStore.status, 200);
    assert.equal(ownerActiveStore.data, 'audit_store', 'Owner reads own active_store_id');

    console.log('PASS [M1]: get_owner_active_store & anon RPC revoke verified');

    // -----------------------------------------------------------------------
    // M2: profiles SELECT USING (true) removal & find_profile_by_identifier_rpc
    // -----------------------------------------------------------------------
    const outsiderProfiles = await restReq('GET', 'profiles?select=id,email,active_store_id', { token: outsider.token });
    assert.equal(outsiderProfiles.status, 200);
    assert.equal(outsiderProfiles.data.length, 1, 'Outsider sees ONLY own profile in profiles');
    assert.equal(outsiderProfiles.data[0].id, outsider.userId);

    const ownerProfiles = await restReq('GET', `profiles?id=in.(${owner.userId},${employee.userId},${OUTSIDER_ID})&select=id,email`, { token: owner.token });
    assert.equal(ownerProfiles.status, 200);
    const ownerSeenIds = ownerProfiles.data.map((p) => p.id);
    assert.ok(ownerSeenIds.includes(owner.userId), 'Owner sees own profile');
    assert.ok(ownerSeenIds.includes(employee.userId), 'Owner sees own team employee profile');
    assert.ok(!ownerSeenIds.includes(OUTSIDER_ID), 'Owner CANNOT enumerate unrelated outsider via profiles SELECT');

    const wildcardSearch = await restReq('POST', 'rpc/find_profile_by_identifier_rpc', {
      token: owner.token,
      body: { p_identifier: 'outsider' }
    });
    assert.equal(wildcardSearch.status, 200);
    assert.equal(wildcardSearch.data.length, 0, 'Short/partial query cannot enumerate users');

    const exactEmailSearch = await restReq('POST', 'rpc/find_profile_by_identifier_rpc', {
      token: owner.token,
      body: { p_identifier: OUTSIDER_EMAIL }
    });
    assert.equal(exactEmailSearch.status, 200);
    assert.equal(exactEmailSearch.data.length, 1, 'Exact email lookup returns 1 user for invite search');
    assert.equal(exactEmailSearch.data[0].id, OUTSIDER_ID);
    assert.equal('active_store_id' in exactEmailSearch.data[0], false, 'Invite RPC does NOT expose active_store_id');

    const exactPhoneSearch = await restReq('POST', 'rpc/find_profile_by_identifier_rpc', {
      token: owner.token,
      body: { p_identifier: '901112233' }
    });
    assert.equal(exactPhoneSearch.status, 200);
    assert.equal(exactPhoneSearch.data.length, 1, 'Normalized phone lookup returns 1 user');
    assert.equal(exactPhoneSearch.data[0].id, OUTSIDER_ID);

    console.log('PASS [M2]: profiles SELECT scoping & find_profile_by_identifier_rpc verified');
    console.log('ALL H1 / M1 / M2 REAL RLS TESTS: PASS');
  } finally {
    psql(`
      DELETE FROM public.activities WHERE store_id = 'audit_store' AND id IN ('${OWNER_ACTIVITY_ID}', '${EMP_ACTIVITY_ID}');
      DELETE FROM public.sales WHERE store_id = 'audit_store' AND id = '${TEST_SALE_ID}';
      DELETE FROM public.expenses WHERE store_id = 'audit_store' AND id = '${TEST_EXPENSE_ID}';
      DELETE FROM public.profiles WHERE id = '${OUTSIDER_ID}'::uuid;
      DELETE FROM auth.users WHERE id = '${OUTSIDER_ID}'::uuid;
    `);
  }
}

run().catch((err) => {
  console.error('FAIL:', err);
  process.exit(1);
});
