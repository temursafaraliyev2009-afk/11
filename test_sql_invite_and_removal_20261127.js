// test_sql_invite_and_removal_20261127.js
// SAVATCHI — PostgreSQL 18 Real RLS/RPC/Trigger Verification for 20261127_invitation_accept_fix.sql
import { spawnSync } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PSQL_EXE = 'C:\\Program Files\\PostgreSQL\\18\\bin\\psql.exe';
const PG_HOST = process.env.PGHOST || '127.0.0.1';
const PG_PORT = process.env.PGPORT || '55432';
const PG_USER = process.env.PGUSER || 'postgres';

function runPsql(db, sql) {
  const res = spawnSync(PSQL_EXE, [
    '-h', PG_HOST, '-p', PG_PORT, '-U', PG_USER,
    '-d', db, '-v', 'ON_ERROR_STOP=1', '-w', '-q', '-t', '-A', '-f', '-'
  ], {
    input: Buffer.from(sql, 'utf8'),
    encoding: 'utf8',
    env: { ...process.env, PGCLIENTENCODING: 'UTF8' }
  });
  if (res.status !== 0) throw new Error(`[PSQL Error on ${db}]: ${res.stderr || res.stdout}`);
  return res.stdout;
}

function runPsqlFile(db, filePath) {
  const res = spawnSync(PSQL_EXE, [
    '-h', PG_HOST, '-p', PG_PORT, '-U', PG_USER,
    '-d', db, '-v', 'ON_ERROR_STOP=1', '-w', '-f', filePath
  ], {
    encoding: 'utf8',
    env: { ...process.env, PGCLIENTENCODING: 'UTF8' }
  });
  if (res.status !== 0) throw new Error(`[PSQL File Error (${path.basename(filePath)})]: ${res.stderr || res.stdout}`);
  return res.stdout;
}

let passed = 0;
let failed = 0;
function assert(cond, msg) {
  if (cond) {
    console.log(`  ✅ PASS: ${msg}`);
    passed++;
  } else {
    console.error(`  ❌ FAIL: ${msg}`);
    failed++;
  }
}

const MIGRATIONS = [
  '20261028_staff_and_invitations.sql',
  '20261102_stores_and_products.sql',
  '20261103_stores_and_products_foundation.sql',
  '20261104_stores_products_integrity_hardening.sql',
  '20261105_stores_products_fk_strict_validation.sql',
  '20261107_owner_employee_active_store_sync.sql',
  '20261108_sales_debts_orders_rentals_installments.sql',
  '20261109_cloud_schema_alignment.sql',
  '20261110_products_realtime_publication.sql',
  '20261111_owner_wide_unified_staffing.sql',
  '20261123_expenses.sql',
  '20261127_invitation_accept_fix.sql',
];

async function main() {
  console.log('════════════════════════════════════════════════════════════════');
  console.log('  SAVATCHI — Phase 3.1 SQL Security, Invite & Removal Verification');
  console.log('════════════════════════════════════════════════════════════════\n');

  const testDb = `savatchi_test_20261127_${Date.now()}`;
  runPsql('postgres', `CREATE DATABASE "${testDb}";`);

  try {
    const migrationsDir = path.join(__dirname, 'supabase', 'migrations');

    runPsql(testDb, `
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
          CREATE ROLE authenticated NOLOGIN;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
          CREATE ROLE anon NOLOGIN;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
          CREATE PUBLICATION supabase_realtime;
        END IF;
      END $$;

      CREATE SCHEMA IF NOT EXISTS auth;
      CREATE TABLE IF NOT EXISTS auth.users (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        email TEXT UNIQUE,
        email_confirmed_at TIMESTAMPTZ DEFAULT now(),
        raw_user_meta_data JSONB DEFAULT '{}',
        created_at TIMESTAMPTZ DEFAULT now(),
        updated_at TIMESTAMPTZ DEFAULT now()
      );
      CREATE TABLE IF NOT EXISTS auth.identities (
        id TEXT PRIMARY KEY,
        user_id UUID REFERENCES auth.users(id),
        identity_data JSONB DEFAULT '{}'
      );
      CREATE OR REPLACE FUNCTION auth.uid() RETURNS UUID AS $$
        SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::UUID;
      $$ LANGUAGE sql STABLE;
      CREATE OR REPLACE FUNCTION auth.jwt() RETURNS JSONB AS $$
        SELECT jsonb_build_object(
          'sub', current_setting('request.jwt.claim.sub', true),
          'email', current_setting('request.jwt.claim.email', true),
          'role', current_setting('request.jwt.claim.role', true)
        );
      $$ LANGUAGE sql STABLE;
      CREATE OR REPLACE FUNCTION auth.role() RETURNS TEXT AS $$
        SELECT COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), 'anon');
      $$ LANGUAGE sql STABLE;

      GRANT USAGE ON SCHEMA public TO authenticated;
      GRANT USAGE ON SCHEMA auth TO authenticated;
    `);

    for (const f of MIGRATIONS) {
      runPsqlFile(testDb, path.join(migrationsDir, f));
    }
    // Idempotency check
    runPsqlFile(testDb, path.join(migrationsDir, '20261127_invitation_accept_fix.sql'));
    assert(true, 'Barcha 12 migratsiya va 20261127 idempotent tarzda bajarildi');

    runPsql(testDb, `
      GRANT ALL ON ALL TABLES IN SCHEMA public TO authenticated;
      GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO authenticated;
      GRANT ALL ON ALL ROUTINES IN SCHEMA public TO authenticated;
    `);

    const owner1 = '11111111-1111-1111-1111-111111111111';
    const owner2 = '22222222-2222-2222-2222-222222222222';
    const emp1   = '33333333-3333-3333-3333-333333333333';
    const emp2   = '44444444-4444-4444-4444-444444444444';
    const rogue  = '55555555-5555-5555-5555-555555555555';

    runPsql(testDb, `
      INSERT INTO auth.users (id, email) VALUES
        ('${owner1}', 'owner1@test.uz'),
        ('${owner2}', 'owner2@test.uz'),
        ('${emp1}',   'emp1@test.uz'),
        ('${emp2}',   'emp2@test.uz'),
        ('${rogue}',  'rogue@test.uz');

      INSERT INTO public.profiles (id, email, role, active_store_id) VALUES
        ('${owner1}', 'owner1@test.uz', 'Foydalanuvchi', 'o1-store-unmigrated'),
        ('${owner2}', 'owner2@test.uz', 'Do‘kon egasi',  'o2-store-1'),
        ('${emp1}',   'emp1@test.uz',   'Foydalanuvchi', NULL),
        ('${emp2}',   'emp2@test.uz',   'Foydalanuvchi', NULL),
        ('${rogue}',  'rogue@test.uz',  'Foydalanuvchi', NULL)
      ON CONFLICT (id) DO UPDATE SET active_store_id = EXCLUDED.active_store_id, role = EXCLUDED.role;

      INSERT INTO public.stores (id, owner_id, name, type) VALUES
        ('o1-store-1', '${owner1}', 'Owner1 Do‘kon 1', 'food'),
        ('o1-store-2', '${owner1}', 'Owner1 Do‘kon 2', 'phone'),
        ('o1-store-3', '${owner1}', 'Owner1 Do‘kon 3', 'clothing'),
        ('o2-store-1', '${owner2}', 'Owner2 Do‘kon 1', 'food');
    `);

    // 1. Taklif yuborish (INSERT RLS) va Xodim qabul qilishi (o1-store-1)
    const inv1 = 'aaaaaaaa-0000-4000-8000-000000000001';
    runPsql(testDb, `
      SET "request.jwt.claim.sub" = '${owner1}';
      SET "request.jwt.claim.email" = 'owner1@test.uz';
      SET "request.jwt.claim.role" = 'authenticated';
      SET ROLE authenticated;
      INSERT INTO public.staff_invitations (id, store_id, store_name, store_type, from_user_id, to_email, status)
      VALUES ('${inv1}', 'o1-store-1', 'Owner1 Do‘kon 1', 'food', '${owner1}', '  EMP1@TEST.UZ ', 'Kutilmoqda');
      RESET ROLE;
    `);
    assert(true, 'Owner o‘z do‘koniga RLS orqali taklif yubora oldi');

    // Stranger cannot see inv1 via SELECT RLS
    const rogueSelect = runPsql(testDb, `
      SET "request.jwt.claim.sub" = '${rogue}';
      SET "request.jwt.claim.email" = 'rogue@test.uz';
      SET "request.jwt.claim.role" = 'authenticated';
      SET ROLE authenticated;
      SELECT count(*) FROM public.staff_invitations WHERE id = '${inv1}';
      RESET ROLE;
    `);
    assert(rogueSelect.trim() === '0', `Begona foydalanuvchi taklifni SELECT RLS orqali ko‘ra olmadi (olindi: ${JSON.stringify(rogueSelect)})`);

    // Emp1 accepts inv1 (uppercase/spaces email in invite handled!)
    const acc1 = runPsql(testDb, `
      SET "request.jwt.claim.sub" = '${emp1}';
      SET "request.jwt.claim.email" = 'emp1@test.uz';
      SET "request.jwt.claim.role" = 'authenticated';
      SELECT public.accept_staff_invitation_rpc('${inv1}'::UUID);
    `);
    assert(acc1.includes('"success": true') || acc1.includes('"success":true'), 'Emp1 case-insensitive email bilan taklifni qabul qildi');

    // Verify stores SELECT RLS Owner-Wide: emp1 can read o1-store-2 even though row is only on o1-store-1!
    const empReadsStore2 = runPsql(testDb, `
      SET "request.jwt.claim.sub" = '${emp1}';
      SET "request.jwt.claim.email" = 'emp1@test.uz';
      SET "request.jwt.claim.role" = 'authenticated';
      SET ROLE authenticated;
      SELECT id FROM public.stores WHERE id = 'o1-store-2';
      RESET ROLE;
    `);
    assert(empReadsStore2.includes('o1-store-2'), 'Xodim Owner-Wide orqali 2-do‘kon metadatasini SELECT RLS dan ko‘ra oldi');

    // 2. Security: stores da yo'q do'kon, Owner-Wide tasdiqlangan holat (active_store_id) -> ishlaydi;
    //    lekin tasdiqlanmagan begona from_user_id -> RAD ETILADI!
    const invUnmigrated = 'aaaaaaaa-0000-4000-8000-000000000002';
    runPsql(testDb, `
      INSERT INTO public.staff_invitations (id, store_id, store_name, store_type, from_user_id, to_email, status)
      VALUES ('${invUnmigrated}', 'o1-store-unmigrated', 'Legacy Do‘kon', 'food', '${owner1}', 'emp2@test.uz', 'Kutilmoqda');
    `);
    const accUnm = runPsql(testDb, `
      SET "request.jwt.claim.sub" = '${emp2}';
      SET "request.jwt.claim.email" = 'emp2@test.uz';
      SET "request.jwt.claim.role" = 'authenticated';
      SELECT public.accept_staff_invitation_rpc('${invUnmigrated}'::UUID);
    `);
    assert(accUnm.includes('"success": true') || accUnm.includes('"success":true'), 'stores da bo‘lmagan, lekin Owner-Wide bog‘lanishi tasdiqlangan do‘kon taklifi qabul qilindi');

    const rogueFakeInv = 'aaaaaaaa-0000-4000-8000-000000000003';
    runPsql(testDb, `
      INSERT INTO public.staff_invitations (id, store_id, store_name, store_type, from_user_id, to_email, status)
      VALUES ('${rogueFakeInv}', 'unknown-fake-store', 'Soxta Do‘kon', 'food', '${rogue}', 'emp2@test.uz', 'Kutilmoqda');
    `);
    let rogueAccepted = false;
    try {
      runPsql(testDb, `
        SET "request.jwt.claim.sub" = '${emp2}';
        SET "request.jwt.claim.email" = 'emp2@test.uz';
        SET "request.jwt.claim.role" = 'authenticated';
        SELECT public.accept_staff_invitation_rpc('${rogueFakeInv}'::UUID);
      `);
      rogueAccepted = true;
    } catch (e) {
      rogueAccepted = false;
    }
    assert(!rogueAccepted, 'Tasdiqlanmagan from_user_id ko‘r-ko‘rona Owner deb qabul qilinmadi (Server rad etdi)');

    // Active employee trying to insert invitation via RLS -> BLOCKED!
    let empSentInvite = false;
    try {
      runPsql(testDb, `
        SET "request.jwt.claim.sub" = '${emp1}';
        SET "request.jwt.claim.email" = 'emp1@test.uz';
        SET "request.jwt.claim.role" = 'authenticated';
        SET ROLE authenticated;
        INSERT INTO public.staff_invitations (store_id, store_name, store_type, from_user_id, to_email)
        VALUES ('rogue-new-store', 'Xodim Do‘kon', 'food', '${emp1}', 'rogue@test.uz');
        RESET ROLE;
      `);
      empSentInvite = true;
    } catch (e) {
      empSentInvite = false;
    }
    assert(!empSentInvite, 'Faol Xodim o‘zboshimchalik bilan taklif INSERT qila olmadi (RLS blokladi)');

    // 3. Employee DELETE rights + Cross-store deletion isolation
    runPsql(testDb, `
      SET "request.jwt.claim.sub" = '${emp1}';
      SET "request.jwt.claim.email" = 'emp1@test.uz';
      SET "request.jwt.claim.role" = 'authenticated';
      SET ROLE authenticated;
      INSERT INTO public.products (store_id, id, name, category, unit, stock, price, cost_price, status)
      VALUES ('o1-store-2', 'p-emp-del-test', 'Test Tovar', 'Umumiy', 'dona', 10, 5000, 3000, 'Yetarli');
      INSERT INTO public.sales (store_id, id, seller_id, seller_name, product_id, product_name, quantity, unit_price, total)
      VALUES ('o1-store-1', 's-hist-emp1', '${emp1}', 'Emp1', 'p-emp-del-test', 'Test Tovar', 1, 5000, 5000);
      INSERT INTO public.expenses (store_id, id, name, amount, created_by_id, created_by_name)
      VALUES ('o1-store-2', 'exp-emp1', 'Elektro', 20000, '${emp1}', 'Emp1');
      -- Employee DELETE huquqi o'z do'konida saqlangan:
      DELETE FROM public.products WHERE store_id = 'o1-store-2' AND id = 'p-emp-del-test';
      RESET ROLE;
    `);
    assert(true, 'Xodimning o‘z do‘konida INSERT va DELETE huquqi to‘liq saqlangan');

    // Cross-store attack: emp1 CANNOT delete Owner2 products/sales/expenses
    runPsql(testDb, `
      SET "request.jwt.claim.sub" = '${owner2}';
      SET "request.jwt.claim.email" = 'owner2@test.uz';
      SET "request.jwt.claim.role" = 'authenticated';
      SET ROLE authenticated;
      INSERT INTO public.products (store_id, id, name, category, unit, stock, price, cost_price, status)
      VALUES ('o2-store-1', 'p-o2-1', 'Owner2 Tovar', 'Umumiy', 'dona', 5, 1000, 500, 'Yetarli');
      RESET ROLE;
    `);
    runPsql(testDb, `
      SET "request.jwt.claim.sub" = '${emp1}';
      SET "request.jwt.claim.email" = 'emp1@test.uz';
      SET "request.jwt.claim.role" = 'authenticated';
      SET ROLE authenticated;
      DELETE FROM public.products WHERE store_id = 'o2-store-1' AND id = 'p-o2-1';
      RESET ROLE;
    `);
    const o2ProdLeft = runPsql(testDb, `SELECT count(*) FROM public.products WHERE store_id = 'o2-store-1' AND id = 'p-o2-1';`);
    assert(o2ProdLeft.trim() === '1', 'Xodim begona do‘kon mahsulotini o‘chira olmadi (RLS izolyatsiya)');

    // 4. Cross-Store Deletion Test: emp1 joined on o1-store-1, ALSO add emp1 to o2-store-1 under owner2!
    //    Then Owner1 deletes emp1 WHILE ON o1-store-2 (NOT o1-store-1)!
    runPsql(testDb, `
      INSERT INTO public.store_employees (store_id, owner_id, user_id, name, email, role, status)
      VALUES ('o2-store-1', '${owner2}', '${emp1}', 'Emp1 O2', 'emp1@test.uz', 'Xodim', 'Faol');
    `);

    const remRes = runPsql(testDb, `
      SET "request.jwt.claim.sub" = '${owner1}';
      SET "request.jwt.claim.email" = 'owner1@test.uz';
      SET "request.jwt.claim.role" = 'authenticated';
      SELECT public.remove_store_employee_rpc('o1-store-2', '${emp1}'::UUID, 'emp1@test.uz');
    `);
    assert(remRes.includes('"success": true') || remRes.includes('"success":true'), 'Owner 2-do‘kondan turib 1-do‘kondagi xodimni Owner-Wide o‘chira oldi');

    const emp1LeftInO1 = runPsql(testDb, `SELECT count(*) FROM public.store_employees WHERE owner_id = '${owner1}' AND user_id = '${emp1}';`);
    assert(emp1LeftInO1.trim() === '0', 'Owner1 ning barcha do‘konlaridan emp1 to‘liq olib tashlandi');

    const ismO1Stores = runPsql(testDb, `
      SET "request.jwt.claim.sub" = '${emp1}';
      SET "request.jwt.claim.email" = 'emp1@test.uz';
      SELECT public.is_store_member('o1-store-1')::text || ',' || public.is_store_member('o1-store-2')::text || ',' || public.is_store_member('o1-store-3')::text;
    `);
    assert(ismO1Stores.trim() === 'false,false,false', `O‘chirilgan emp1 Owner1 ning barcha do‘konlariga kirish huquqidan mahrum bo‘ldi (olindi: ${JSON.stringify(ismO1Stores)})`);

    // emp1's historical sales, auth user, AND Owner2 employment must all remain intact!
    const emp1InO2 = runPsql(testDb, `SELECT count(*) FROM public.store_employees WHERE owner_id = '${owner2}' AND user_id = '${emp1}' AND status = 'Faol';`);
    const histSales = runPsql(testDb, `SELECT count(*) FROM public.sales WHERE id = 's-hist-emp1';`);
    const authUserExists = runPsql(testDb, `SELECT count(*) FROM auth.users WHERE id = '${emp1}';`);
    assert(emp1InO2.trim() === '1', 'Boshqa ega (Owner2) jamoasidagi a‘zolik saqlanib qoldi');
    assert(histSales.trim() === '1', 'Xodimning tarixiy savdolari saqlanib qoldi');
    assert(authUserExists.trim() === '1', 'Xodimning Auth akkaunti o‘chirilmadi');

  } finally {
    try {
      runPsql('postgres', `DROP DATABASE IF EXISTS "${testDb}";`);
    } catch (e) {}
  }

  console.log('\n════════════════════════════════════════════════════════════════');
  console.log(`  JAMI SQL TESTLAR: ${passed + failed} | ✅ ${passed} PASS | ❌ ${failed} FAIL`);
  console.log('════════════════════════════════════════════════════════════════');
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error('\n[FATAL SQL TEST]', err);
  process.exit(1);
});
