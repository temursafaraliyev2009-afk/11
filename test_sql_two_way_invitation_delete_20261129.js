// test_sql_two_way_invitation_delete_20261129.js
// SAVATCHI — PostgreSQL 18 Real SQL RLS/RPC/Trigger Verification for 20261129_invitation_two_way_delete.sql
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

function assertSqlThrows(db, sql, msg) {
  let threw = false;
  try {
    runPsql(db, sql);
  } catch (e) {
    threw = true;
  }
  assert(threw, msg);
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
  '20261128_orders_expected_arrival_date.sql',
  '20261129_invitation_two_way_delete.sql',
];

async function main() {
  console.log('════════════════════════════════════════════════════════════════');
  console.log('  SAVATCHI — PostgreSQL 18: Two-Way Invitation Delete Verification');
  console.log('════════════════════════════════════════════════════════════════\n');

  const testDb = `savatchi_test_20261129_${Date.now()}`;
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
    // Idempotency: run 20261129 twice
    runPsqlFile(testDb, path.join(migrationsDir, '20261129_invitation_two_way_delete.sql'));
    assert(true, 'Barcha 14 migratsiya va 20261129 idempotent tarzda bajarildi');

    runPsql(testDb, `
      GRANT ALL ON ALL TABLES IN SCHEMA public TO authenticated;
      GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO authenticated;
      GRANT ALL ON ALL ROUTINES IN SCHEMA public TO authenticated;
    `);

    const owner1  = '11111111-1111-4111-8111-111111111111';
    const owner2  = '22222222-2222-4222-8222-222222222222';
    const emp1    = '33333333-3333-4333-8333-333333333333';
    const emp2    = '44444444-4444-4444-8444-444444444444';
    const stranger = '55555555-5555-4555-8555-555555555555';

    runPsql(testDb, `
      INSERT INTO auth.users (id, email) VALUES
        ('${owner1}',   'owner1@test.uz'),
        ('${owner2}',   'owner2@test.uz'),
        ('${emp1}',     'emp1@test.uz'),
        ('${emp2}',     'emp2@test.uz'),
        ('${stranger}', 'stranger@test.uz');

      INSERT INTO public.stores (id, owner_id, name, type) VALUES
        ('o1-store', '${owner1}', 'Owner1 Do‘kon', 'food'),
        ('o2-store', '${owner2}', 'Owner2 Do‘kon', 'food');
    `);

    // 1. Sender (owner1) pending taklif yaratadi va o'zi delete_staff_invitation_rpc bilan o'chiradi
    const inv1 = 'aaaaaaaa-0000-4000-8000-000000000001';
    runPsql(testDb, `
      SET "request.jwt.claim.sub" = '${owner1}';
      SET "request.jwt.claim.email" = 'owner1@test.uz';
      SET "request.jwt.claim.role" = 'authenticated';
      SET ROLE authenticated;
      INSERT INTO public.staff_invitations (id, store_id, store_name, store_type, from_user_id, to_email, status)
      VALUES ('${inv1}', 'o1-store', 'Owner1 Do‘kon', 'food', '${owner1}', 'emp1@test.uz', 'Kutilmoqda');
      RESET ROLE;
    `);
    const delBySender = runPsql(testDb, `
      SET "request.jwt.claim.sub" = '${owner1}';
      SET "request.jwt.claim.email" = 'owner1@test.uz';
      SET "request.jwt.claim.role" = 'authenticated';
      SET ROLE authenticated;
      SELECT public.delete_staff_invitation_rpc('${inv1}'::UUID);
      RESET ROLE;
    `);
    assert(delBySender.includes('"Bekor qilindi"') && delBySender.includes('"sender"'), 'Yuboruvchi (Owner1) pending taklifni RPC orqali o‘chira oldi');

    // Endi emp1 o'chirilgan taklifni qabul qila olmasligi kerak
    assertSqlThrows(testDb, `
      SET "request.jwt.claim.sub" = '${emp1}';
      SET "request.jwt.claim.email" = 'emp1@test.uz';
      SET "request.jwt.claim.role" = 'authenticated';
      SET ROLE authenticated;
      SELECT public.accept_staff_invitation_rpc('${inv1}'::UUID);
      RESET ROLE;
    `, 'O‘chirilgan taklifni qabul qiluvchi accept_staff_invitation_rpc bilan qabul qila olmadi');

    // 2. Recipient (emp1) to_user_id=NULL bo'lgan pending taklifni email orqali delete_staff_invitation_rpc bilan o'chiradi
    const inv2 = 'aaaaaaaa-0000-4000-8000-000000000002';
    runPsql(testDb, `
      INSERT INTO public.staff_invitations (id, store_id, store_name, store_type, from_user_id, to_user_id, to_email, status)
      VALUES ('${inv2}', 'o1-store', 'Owner1 Do‘kon', 'food', '${owner1}', NULL, '  EMP1@TEST.UZ ', 'Kutilmoqda');
    `);
    const delByRecipient = runPsql(testDb, `
      SET "request.jwt.claim.sub" = '${emp1}';
      SET "request.jwt.claim.email" = 'emp1@test.uz';
      SET "request.jwt.claim.role" = 'authenticated';
      SET ROLE authenticated;
      SELECT public.delete_staff_invitation_rpc('${inv2}'::UUID);
      RESET ROLE;
    `);
    assert(delByRecipient.includes('"Bekor qilindi"') && delByRecipient.includes('"recipient"'), 'Qabul qiluvchi (Emp1, to_user_id=NULL) email mosligi bilan taklifni RPC orqali o‘chira oldi');

    // Idempotent second delete returns alreadyDeleted: true
    const delTwice = runPsql(testDb, `
      SET "request.jwt.claim.sub" = '${owner1}';
      SET "request.jwt.claim.email" = 'owner1@test.uz';
      SET "request.jwt.claim.role" = 'authenticated';
      SET ROLE authenticated;
      SELECT public.delete_staff_invitation_rpc('${inv2}'::UUID);
      RESET ROLE;
    `);
    assert(delTwice.includes('"alreadyDeleted": true') || delTwice.includes('"alreadyDeleted":true'), 'Ikkinchi tomon allaqachon o‘chirilgan taklifda xatosiz idempotent javob oldi');

    // 3. Security: Stranger and Owner2 CANNOT delete Owner1 pending invitation
    const inv3 = 'aaaaaaaa-0000-4000-8000-000000000003';
    runPsql(testDb, `
      INSERT INTO public.staff_invitations (id, store_id, store_name, store_type, from_user_id, to_user_id, to_email, status)
      VALUES ('${inv3}', 'o1-store', 'Owner1 Do‘kon', 'food', '${owner1}', '${emp1}', 'emp1@test.uz', 'Kutilmoqda');
    `);
    assertSqlThrows(testDb, `
      SET "request.jwt.claim.sub" = '${owner2}';
      SET "request.jwt.claim.email" = 'owner2@test.uz';
      SET "request.jwt.claim.role" = 'authenticated';
      SET ROLE authenticated;
      SELECT public.delete_staff_invitation_rpc('${inv3}'::UUID);
      RESET ROLE;
    `, 'Owner2 begona do‘kon taklifini RPC orqali o‘chira olmadi (Store Isolation)');
    assertSqlThrows(testDb, `
      SET "request.jwt.claim.sub" = '${stranger}';
      SET "request.jwt.claim.email" = 'stranger@test.uz';
      SET "request.jwt.claim.role" = 'authenticated';
      SET ROLE authenticated;
      SELECT public.delete_staff_invitation_rpc('${inv3}'::UUID);
      RESET ROLE;
    `, 'Begona foydalanuvchi taklifni RPC orqali o‘chira olmadi');

    // Direct RLS UPDATE by stranger/owner2 -> 0 rows affected
    runPsql(testDb, `
      SET "request.jwt.claim.sub" = '${owner2}';
      SET "request.jwt.claim.email" = 'owner2@test.uz';
      SET "request.jwt.claim.role" = 'authenticated';
      SET ROLE authenticated;
      UPDATE public.staff_invitations SET status = 'Bekor qilindi' WHERE id = '${inv3}';
      RESET ROLE;
    `);
    const stAfterRogueUpd = runPsql(testDb, `SELECT status FROM public.staff_invitations WHERE id = '${inv3}';`);
    assert(stAfterRogueUpd.trim() === 'Kutilmoqda', 'Direct RLS UPDATE bilan begona Owner taklifni o‘zgartira olmadi');

    // 4. Qabul qilingan taklifni o'chirish QAT'IYAN bloklanadi & faol xodim saqlanadi
    runPsql(testDb, `
      SET "request.jwt.claim.sub" = '${emp1}';
      SET "request.jwt.claim.email" = 'emp1@test.uz';
      SET "request.jwt.claim.role" = 'authenticated';
      SET ROLE authenticated;
      SELECT public.accept_staff_invitation_rpc('${inv3}'::UUID);
      RESET ROLE;
    `);
    assertSqlThrows(testDb, `
      SET "request.jwt.claim.sub" = '${owner1}';
      SET "request.jwt.claim.email" = 'owner1@test.uz';
      SET "request.jwt.claim.role" = 'authenticated';
      SET ROLE authenticated;
      SELECT public.delete_staff_invitation_rpc('${inv3}'::UUID);
      RESET ROLE;
    `, 'Qabul qilingan taklifni Owner delete_staff_invitation_rpc orqali o‘chira olmadi');
    assertSqlThrows(testDb, `
      SET "request.jwt.claim.sub" = '${emp1}';
      SET "request.jwt.claim.email" = 'emp1@test.uz';
      SET "request.jwt.claim.role" = 'authenticated';
      SET ROLE authenticated;
      SELECT public.delete_staff_invitation_rpc('${inv3}'::UUID);
      RESET ROLE;
    `, 'Qabul qilingan taklifni Employee delete_staff_invitation_rpc orqali o‘chira olmadi');

    // Direct RLS UPDATE on accepted invitation must affect 0 rows!
    runPsql(testDb, `
      SET "request.jwt.claim.sub" = '${owner1}';
      SET "request.jwt.claim.email" = 'owner1@test.uz';
      SET "request.jwt.claim.role" = 'authenticated';
      SET ROLE authenticated;
      UPDATE public.staff_invitations SET status = 'Bekor qilindi' WHERE id = '${inv3}';
      RESET ROLE;
    `);
    const stAccepted = runPsql(testDb, `SELECT status FROM public.staff_invitations WHERE id = '${inv3}';`);
    const activeEmpCount = runPsql(testDb, `SELECT count(*) FROM public.store_employees WHERE store_id = 'o1-store' AND user_id = '${emp1}' AND status = 'Faol';`);
    assert(stAccepted.trim() === 'Qabul qilindi', 'Qabul qilingan taklif statusi Direct RLS UPDATE bilan ham o‘zgarmadi');
    assert(activeEmpCount.trim() === '1', 'Faol xodim yozuvi saqlanib qoldi');

    // 5. Sender cannot self-approve via RLS & immutable store_id trigger works
    const inv4 = 'aaaaaaaa-0000-4000-8000-000000000004';
    runPsql(testDb, `
      INSERT INTO public.staff_invitations (id, store_id, store_name, store_type, from_user_id, to_user_id, to_email, status)
      VALUES ('${inv4}', 'o1-store', 'Owner1 Do‘kon', 'food', '${owner1}', '${emp2}', 'emp2@test.uz', 'Kutilmoqda');
    `);
    assertSqlThrows(testDb, `
      SET "request.jwt.claim.sub" = '${owner1}';
      SET "request.jwt.claim.email" = 'owner1@test.uz';
      SET "request.jwt.claim.role" = 'authenticated';
      SET ROLE authenticated;
      UPDATE public.staff_invitations SET status = 'Qabul qilindi' WHERE id = '${inv4}';
      RESET ROLE;
    `, 'Yuboruvchi to‘g‘ridan-to‘g‘ri UPDATE bilan taklifni Qabul qilindi qila olmadi (RLS WITH CHECK blokladi)');
    assertSqlThrows(testDb, `
      SET "request.jwt.claim.sub" = '${owner1}';
      SET "request.jwt.claim.email" = 'owner1@test.uz';
      SET "request.jwt.claim.role" = 'authenticated';
      SET ROLE authenticated;
      UPDATE public.staff_invitations SET store_id = 'o2-store', status = 'Bekor qilindi' WHERE id = '${inv4}';
      RESET ROLE;
    `, 'Taklifning store_id maydonini o‘zgartirishga urinish trigger tomonidan bloklandi');

    // 6. Recipient direct UPDATE fallback (Rad etildi & Bekor qilindi) still works
    runPsql(testDb, `
      SET "request.jwt.claim.sub" = '${emp2}';
      SET "request.jwt.claim.email" = 'emp2@test.uz';
      SET "request.jwt.claim.role" = 'authenticated';
      SET ROLE authenticated;
      UPDATE public.staff_invitations SET status = 'Rad etildi', responded_at = now() WHERE id = '${inv4}';
      RESET ROLE;
    `);
    const stRejected = runPsql(testDb, `SELECT status FROM public.staff_invitations WHERE id = '${inv4}';`);
    assert(stRejected.trim() === 'Rad etildi', 'Qabul qiluvchi pending taklifni Rad etildi qila oldi');

    // Rejected invitation cannot be deleted as pending anymore
    assertSqlThrows(testDb, `
      SET "request.jwt.claim.sub" = '${owner1}';
      SET "request.jwt.claim.email" = 'owner1@test.uz';
      SET "request.jwt.claim.role" = 'authenticated';
      SET ROLE authenticated;
      SELECT public.delete_staff_invitation_rpc('${inv4}'::UUID);
      RESET ROLE;
    `, 'Rad etilgan taklifni pending sifatida o‘chirish rad etildi');

    // 7. Bir xil UUID bilan takroriy UPSERT (retry) testi: Kutilmoqda bo'lsa muvaffaqiyatli, Qabul qilindi bo'lsa BLOKLANADI
    const invUpsert = 'aaaaaaaa-0000-4000-8000-000000000005';
    runPsql(testDb, `
      SET "request.jwt.claim.sub" = '${owner1}';
      SET "request.jwt.claim.email" = 'owner1@test.uz';
      SET "request.jwt.claim.role" = 'authenticated';
      SET ROLE authenticated;
      INSERT INTO public.staff_invitations (id, store_id, store_name, store_type, from_user_id, from_user_name, to_user_id, to_email, status)
      VALUES ('${invUpsert}', 'o1-store', 'Owner1 Do‘kon', 'food', '${owner1}', 'Owner 1', '${emp2}', 'emp2@test.uz', 'Kutilmoqda')
      ON CONFLICT (id) DO UPDATE SET
        store_name = EXCLUDED.store_name,
        status = EXCLUDED.status;
      -- Retry UPSERT xuddi shu UUID bilan:
      INSERT INTO public.staff_invitations (id, store_id, store_name, store_type, from_user_id, from_user_name, to_user_id, to_email, status)
      VALUES ('${invUpsert}', 'o1-store', 'Owner1 Do‘kon Yangi', 'food', '${owner1}', 'Owner 1', '${emp2}', 'emp2@test.uz', 'Kutilmoqda')
      ON CONFLICT (id) DO UPDATE SET
        store_name = EXCLUDED.store_name,
        status = EXCLUDED.status;
      RESET ROLE;
    `);
    const upsertedName = runPsql(testDb, `SELECT store_name || ':' || status FROM public.staff_invitations WHERE id = '${invUpsert}';`);
    assert(upsertedName.trim() === 'Owner1 Do‘kon Yangi:Kutilmoqda', 'Bir xil UUID bilan takroriy Kutilmoqda UPSERT (retry) sender uchun ishladi');

    // Qabul qilingan taklif (inv3) ustidan retry UPSERT qilishga urinish RLS USING tomonidan BLOKLANISHI kerak!
    assertSqlThrows(testDb, `
      SET "request.jwt.claim.sub" = '${owner1}';
      SET "request.jwt.claim.email" = 'owner1@test.uz';
      SET "request.jwt.claim.role" = 'authenticated';
      SET ROLE authenticated;
      INSERT INTO public.staff_invitations (id, store_id, store_name, store_type, from_user_id, to_user_id, to_email, status)
      VALUES ('${inv3}', 'o1-store', 'Soxta Qayta Ochish', 'food', '${owner1}', '${emp1}', 'emp1@test.uz', 'Kutilmoqda')
      ON CONFLICT (id) DO UPDATE SET
        store_name = EXCLUDED.store_name,
        status = EXCLUDED.status;
      RESET ROLE;
    `, 'Qabul qilingan taklif ustidan bir xil UUID bilan takroriy UPSERT RLS USING tomonidan bloklandi');

    // 8. protect_staff_invitation_immutable_fields() funksiyasida search_path = public o'rnatilganligini tekshirish
    const fnCfg = runPsql(testDb, `
      SELECT coalesce(array_to_string(p.proconfig, ','), '')
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.proname = 'protect_staff_invitation_immutable_fields';
    `);
    assert(fnCfg.trim().includes('search_path=public'), `protect_staff_invitation_immutable_fields search_path=public bilan himoyalangan (olindi: ${fnCfg.trim()})`);

    // 9. Qabul qiluvchi direct UPDATE bilan statusni Qabul qilindi qila olmasligi & Rad etilgan inv4 ustida sender retry UPSERT bloklanishi
    assertSqlThrows(testDb, `
      SET "request.jwt.claim.sub" = '${emp2}';
      SET "request.jwt.claim.email" = 'emp2@test.uz';
      SET "request.jwt.claim.role" = 'authenticated';
      SET ROLE authenticated;
      UPDATE public.staff_invitations SET status = 'Qabul qilindi' WHERE id = '${invUpsert}';
      RESET ROLE;
    `, 'Qabul qiluvchi direct UPDATE bilan taklifni Qabul qilindi qila olmadi (RLS WITH CHECK blokladi)');

    assertSqlThrows(testDb, `
      SET "request.jwt.claim.sub" = '${owner1}';
      SET "request.jwt.claim.email" = 'owner1@test.uz';
      SET "request.jwt.claim.role" = 'authenticated';
      SET ROLE authenticated;
      INSERT INTO public.staff_invitations (id, store_id, store_name, store_type, from_user_id, to_user_id, to_email, status)
      VALUES ('${inv4}', 'o1-store', 'Rad etilganni Qayta Ochish', 'food', '${owner1}', '${emp2}', 'emp2@test.uz', 'Kutilmoqda')
      ON CONFLICT (id) DO UPDATE SET status = 'Kutilmoqda';
      RESET ROLE;
    `, 'Rad etilgan taklif ustidan sender UPSERT bilan Kutilmoqda ga qaytara olmadi (RLS USING blokladi)');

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
