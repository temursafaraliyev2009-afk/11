// test_invitation_fix.cjs
// Savatchi — Xodimlik taklifi qabul qilish muammosi tuzatish testlari
// Muammo 1: Multi-device (localStorage bo'sh) → cloud dan qidirish
// Muammo 2: RPC bloklist ro'yxati to'liqligi
// Muammo 3: Email katta/kichik harf moslik
// Muammo 4: Takroriy qabul qilish bloklanishi
// Muammo 5: Noto'g'ri email bilan qabul qilish bloklanishi

const assert = require('assert');

console.log('====================================================');
console.log('SAVATCHI: INVITATION FIX TESTLARI');
console.log('====================================================');

let passed = 0;
let failed = 0;

function runTest(name, fn) {
  try {
    const result = fn();
    if (result && typeof result.then === 'function') {
      return result.then(() => {
        console.log(`✅ [PASS] ${name}`);
        passed++;
      }).catch(err => {
        console.error(`❌ [FAIL] ${name}`);
        console.error('  ', err.message);
        failed++;
      });
    }
    console.log(`✅ [PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`❌ [FAIL] ${name}`);
    console.error('  ', err.message);
    failed++;
  }
  return Promise.resolve();
}

// =====================================================================
// MOCK SETUP
// =====================================================================
class LocalStorageMock {
  constructor() { this.store = {}; }
  getItem(key) { return this.store[key] !== undefined ? this.store[key] : null; }
  setItem(key, value) { this.store[key] = String(value); }
  removeItem(key) { delete this.store[key]; }
  clear() { this.store = {}; }
  get length() { return Object.keys(this.store).length; }
  key(index) { return Object.keys(this.store)[index] || null; }
}

const mockStorage = new LocalStorageMock();
globalThis.localStorage = mockStorage;
globalThis.window = {
  dispatchEvent: () => true,
  addEventListener: () => {},
  removeEventListener: () => {}
};
globalThis.CustomEvent = class CustomEvent {
  constructor(name, options) { this.name = name; this.detail = options?.detail; }
};

// Mock supabase client
let mockRpcImpl = async (funcName) => {
  if (funcName === 'accept_staff_invitation_rpc') {
    return { data: { success: true, storeId: 'store-test-001', ownerId: 'user-a-uuid', employeeId: '00000000-0000-0000-0000-000000000099', role: 'Xodim' }, error: null };
  }
  return { data: null, error: { message: 'Unknown RPC' } };
};

let mockCloudInvitations = [];

const makeInvQueryBuilder = () => {
  const result = { data: mockCloudInvitations, error: null };
  const builder = {
    order: () => builder,
    or: () => builder,
    ilike: () => builder,
    eq: () => builder,
    limit: () => Promise.resolve(result),
    maybeSingle: () => Promise.resolve({ data: mockCloudInvitations[0] || null, error: null }),
    then: (resolve, reject) => Promise.resolve(result).then(resolve, reject),
    catch: (fn) => Promise.resolve(result).catch(fn)
  };
  return builder;
};

const mockSupabase = {
  auth: {
    getSession: async () => ({
      data: { session: { user: { id: 'user-b-uuid', email: 'worker_b@test.com' } } }
    })
  },
  rpc: async (funcName, params) => mockRpcImpl(funcName, params),
  from: (table) => ({
    select: () => makeInvQueryBuilder(),
    upsert: () => ({
      select: () => ({ maybeSingle: () => Promise.resolve({ data: null, error: null }) })
    }),
    insert: () => ({
      select: () => ({ maybeSingle: () => Promise.resolve({ data: null, error: null }) })
    }),
    update: () => ({ eq: () => Promise.resolve({ error: null }) })
  })
};

// Hook both CJS and ESM imports of supabase & accountService so Node 24 ESM tests mock cleanly
const Module = require('module');
const path = require('path');

if (typeof Module.registerHooks === 'function') {
  Module.registerHooks({
    load(url, context, nextLoad) {
      if (url.endsWith('/src/lib/supabase.js')) {
        return {
          shortCircuit: true,
          format: 'module',
          source: `
            export const isSupabaseConfigured = true;
            export const supabase = {
              auth: { getSession: (...a) => globalThis.__TEST_MOCK_SB__.auth.getSession(...a) },
              rpc: (...a) => globalThis.__TEST_MOCK_SB__.rpc(...a),
              from: (...a) => globalThis.__TEST_MOCK_SB__.from(...a)
            };
          `
        };
      }
      return nextLoad(url, context);
    }
  });
}

globalThis.__TEST_MOCK_SB__ = mockSupabase;

const originalRequire = Module.prototype.require;
Module.prototype.require = function(id) {
  if (id === '../lib/supabase.js' || id === '../lib/supabase') {
    return { supabase: mockSupabase, isSupabaseConfigured: true };
  }
  return originalRequire.apply(this, arguments);
};

// Mock accounts store
const accounts = {};

// =====================================================================
// TESTS
// =====================================================================

async function runAllTests() {

  // Helper: get mailService functions freshly
  // Clear require cache for mailService to get fresh state each test block
  function getMailService() {
    const path = require.resolve('./src/services/mailService.js');
    delete require.cache[path];
    return require('./src/services/mailService.js');
  }

  // ─── TEST 1: Taklif localStorage da bor → qabul qilish ─────────────────────
  await runTest('1. Taklif localStorage da bor — xodim qabul qilishi', async () => {
    mockStorage.clear();
    const ms = getMailService();

    const invId1 = 'aaaaaaaa-0000-4000-8000-000000000001';
    const invitation = {
      id: invId1,
      type: 'staff_invitation',
      storeId: 'store-test-001',
      storeName: 'Test Do\'koni',
      storeType: 'food',
      fromUser: { id: 'user-a-uuid', name: 'Owner A', email: 'owner_a@test.com' },
      toUser: { id: 'user-b-uuid', name: 'Worker B', email: 'worker_b@test.com' },
      initialRole: 'Xodim',
      status: 'Kutilmoqda',
      createdAt: new Date().toISOString()
    };
    ms.saveMailMessages([invitation]);

    const currentUser = { id: 'user-b-uuid', email: 'worker_b@test.com', role: 'Foydalanuvchi' };
    const result = await ms.acceptStaffInvitation(invId1, currentUser);

    assert.ok(result, 'Natija qaytishi kerak');
    assert.strictEqual(result.newEmployee.email, 'worker_b@test.com', 'Email mos kelishi kerak');
    assert.strictEqual(result.newEmployee.role, 'Xodim', 'Rol Xodim bo\'lishi kerak');

    // Taklif holati yangilangan bo'lishi kerak
    const msgs = ms.getAllMailMessages();
    const inv = msgs.find(m => m.id === invId1);
    assert.strictEqual(inv.status, 'Qabul qilindi', 'Taklif holati Qabul qilindi bo\'lishi kerak');
  });

  // ─── TEST 2: Taklif localStorage da YO'Q (multi-device) → cloud dan qidirib qabul qilishi ─
  await runTest('2. Multi-device: localStorage bo\'sh — cloud dan topib qabul qilishi', async () => {
    mockStorage.clear();
    const invId2 = 'bbbbbbbb-0000-4000-8000-000000000002';
    mockCloudInvitations = [{
      id: invId2,
      store_id: 'store-test-002',
      store_name: 'Cloud Do\'koni',
      store_type: 'food',
      from_user_id: 'user-a-uuid',
      from_user_name: 'Owner A',
      from_user_email: 'owner_a@test.com',
      to_user_id: 'user-b-uuid',
      to_email: 'worker_b@test.com',
      initial_role: 'Xodim',
      status: 'Kutilmoqda',
      created_at: new Date().toISOString(),
      responded_at: null
    }];
    mockRpcImpl = async () => ({
      data: { success: true, storeId: 'store-test-002', ownerId: 'user-a-uuid', employeeId: 'cccccccc-0000-4000-8000-000000000099', role: 'Xodim' },
      error: null
    });

    const ms = getMailService();
    const currentUser = { id: 'user-b-uuid', email: 'worker_b@test.com', role: 'Foydalanuvchi' };
    const result = await ms.acceptStaffInvitation(invId2, currentUser);

    assert.strictEqual(result.invitation.status, 'Qabul qilindi');
    assert.strictEqual(result.newEmployee.storeId, 'store-test-002');
    mockCloudInvitations = [];
  });

  // ─── TEST 3: Email katta harf → kichik harf normalizatsiya ──────────────────
  await runTest('3. Email case-insensitive: WORKER_B@TEST.COM ham qabul qilishi', async () => {
    mockStorage.clear();
    mockRpcImpl = async () => ({
      data: { success: true, storeId: 'store-test-001', ownerId: 'user-a-uuid', employeeId: 'dddddddd-0000-4000-8000-000000000099', role: 'Xodim' },
      error: null
    });
    const ms = getMailService();

    const invId3 = 'cccccccc-0000-4000-8000-000000000003';
    const invitation = {
      id: invId3,
      type: 'staff_invitation',
      storeId: 'store-test-001',
      storeName: 'Test Do\'koni',
      storeType: 'food',
      fromUser: { id: 'user-a-uuid', name: 'Owner A', email: 'owner_a@test.com' },
      toUser: { id: 'user-b-uuid', name: 'Worker B', email: 'worker_b@test.com' },
      initialRole: 'Xodim',
      status: 'Kutilmoqda',
      createdAt: new Date().toISOString()
    };
    ms.saveMailMessages([invitation]);

    // Katta harf bilan login qilgan foydalanuvchi
    const currentUser = { id: 'user-b-uuid', email: 'WORKER_B@TEST.COM', role: 'Foydalanuvchi' };
    const result = await ms.acceptStaffInvitation(invId3, currentUser);
    assert.ok(result, 'Katta harf email bilan ham qabul qilinishi kerak');
    assert.strictEqual(result.newEmployee.role, 'Xodim');
  });

  // ─── TEST 4: Noto'g'ri email → rad etilish ───────────────────────────────────
  await runTest('4. Noto\'g\'ri email bilan qabul qilish bloklanishi', async () => {
    mockStorage.clear();
    const ms = getMailService();

    const invitation = {
      id: 'inv-wrong-004',
      type: 'staff_invitation',
      storeId: 'store-test-001',
      storeName: 'Test Do\'koni',
      storeType: 'food',
      fromUser: { id: 'user-a-uuid', name: 'Owner A', email: 'owner_a@test.com' },
      toUser: { id: 'user-b-uuid', name: 'Worker B', email: 'worker_b@test.com' },
      initialRole: 'Xodim',
      status: 'Kutilmoqda',
      createdAt: new Date().toISOString()
    };
    ms.saveMailMessages([invitation]);

    // Boshqa email bilan login qilgan foydalanuvchi
    const wrongUser = { id: 'user-c-uuid', email: 'intruder@test.com', role: 'Foydalanuvchi' };
    let threw = false;
    try {
      await ms.acceptStaffInvitation('inv-wrong-004', wrongUser);
    } catch (err) {
      threw = true;
      assert.ok(err.message.includes('qabul qiluvchisi emassiz'), `Xato xabar noto'g'ri: ${err.message}`);
    }
    assert.ok(threw, 'Noto\'g\'ri email bilan qabul qilish rad etilishi kerak');
  });

  // ─── TEST 5: Takroriy qabul qilish bloklanishi ───────────────────────────────
  await runTest('5. Allaqachon qabul qilingan taklifni qayta qabul qilish bloklanishi', async () => {
    mockStorage.clear();
    const ms = getMailService();

    const invitation = {
      id: 'inv-dup-005',
      type: 'staff_invitation',
      storeId: 'store-test-001',
      storeName: 'Test Do\'koni',
      storeType: 'food',
      fromUser: { id: 'user-a-uuid', name: 'Owner A', email: 'owner_a@test.com' },
      toUser: { id: 'user-b-uuid', name: 'Worker B', email: 'worker_b@test.com' },
      initialRole: 'Xodim',
      status: 'Qabul qilindi', // Allaqachon qabul qilingan
      createdAt: new Date().toISOString(),
      respondedAt: new Date().toISOString()
    };
    ms.saveMailMessages([invitation]);

    const currentUser = { id: 'user-b-uuid', email: 'worker_b@test.com', role: 'Xodim' };
    let threw = false;
    try {
      await ms.acceptStaffInvitation('inv-dup-005', currentUser);
    } catch (err) {
      threw = true;
      assert.ok(err.message.includes('allaqachon'), `Xato xabar noto'g'ri: ${err.message}`);
    }
    assert.ok(threw, 'Takroriy qabul qilish bloklanishi kerak');
  });

  // ─── TEST 6: Do'kon egasi taklifni qabul qila olmasligi ─────────────────────
  await runTest('6. Do\'kon egasi xodimlik taklifini qabul qila olmasligi', async () => {
    mockStorage.clear();
    const ms = getMailService();

    const invitation = {
      id: 'inv-owner-006',
      type: 'staff_invitation',
      storeId: 'store-test-001',
      storeName: 'Test Do\'koni',
      storeType: 'food',
      fromUser: { id: 'user-a-uuid', name: 'Owner A', email: 'owner_a@test.com' },
      toUser: { id: 'user-b-uuid', name: 'Worker B', email: 'worker_b@test.com' },
      initialRole: 'Xodim',
      status: 'Kutilmoqda',
      createdAt: new Date().toISOString()
    };
    ms.saveMailMessages([invitation]);

    // Do'kon egasi
    const ownerUser = { id: 'user-b-uuid', email: 'worker_b@test.com', role: "Do'kon egasi" };
    let threw = false;
    try {
      await ms.acceptStaffInvitation('inv-owner-006', ownerUser);
    } catch (err) {
      threw = true;
      assert.ok(err.message.includes('egasi'), `Xato xabar noto'g'ri: ${err.message}`);
    }
    assert.ok(threw, 'Do\'kon egasi xodimlik taklifini qabul qila olmasligi kerak');
  });

  // ─── TEST 7: Topilmagan taklif → xato ───────────────────────────────────────
  await runTest('7. Mavjud bo\'lmagan taklif ID → xato', async () => {
    mockStorage.clear();
    const ms = getMailService();
    ms.saveMailMessages([]); // bo'sh

    const currentUser = { id: 'user-b-uuid', email: 'worker_b@test.com', role: 'Foydalanuvchi' };
    let threw = false;
    try {
      await ms.acceptStaffInvitation('inv-nonexistent-999', currentUser);
    } catch (err) {
      threw = true;
      assert.ok(err.message.includes('topilmadi'), `Xato xabar noto'g'ri: ${err.message}`);
    }
    assert.ok(threw, 'Mavjud bo\'lmagan taklif xato qaytarishi kerak');
  });

  // ─── TEST 8: RPC xato bersa, taklif Qabul qilindi deb belgilanmasligi ───────
  await runTest('8. RPC xato berganda taklif Qabul qilindi deb belgilanmaydi (No False Success)', async () => {
    mockStorage.clear();
    const ms = getMailService();
    const invId8 = 'eeeeeeee-0000-4000-8000-000000000008';
    ms.saveMailMessages([{
      id: invId8,
      type: 'staff_invitation',
      storeId: 'store-test-rpc-err',
      storeName: 'Test Do\'koni',
      storeType: 'food',
      fromUser: { id: 'user-a-uuid', name: 'Owner A', email: 'owner_a@test.com' },
      toUser: { id: 'user-b-uuid', name: 'Worker B', email: 'worker_b@test.com' },
      initialRole: 'Xodim',
      status: 'Kutilmoqda',
      createdAt: new Date().toISOString()
    }]);

    mockRpcImpl = async () => ({
      data: null,
      error: { message: "Do'kon topilmadi yoki taklif yuborgan foydalanuvchining egalik huquqi tasdiqlanmadi!" }
    });

    const currentUser = { id: 'user-b-uuid', email: 'worker_b@test.com', role: 'Foydalanuvchi' };
    let threw = false;
    try {
      await ms.acceptStaffInvitation(invId8, currentUser);
    } catch (err) {
      threw = true;
    }
    assert.ok(threw, 'RPC xato berganda acceptStaffInvitation xato qaytarishi shart');
    const msgsAfter = ms.getAllMailMessages();
    const invAfter = msgsAfter.find(m => m.id === invId8);
    assert.strictEqual(invAfter.status, 'Kutilmoqda', 'RPC muvaffaqiyatsiz bo\'lsa status Kutilmoqda qolishi kerak!');
    assert.strictEqual(ms.getStoreEmployeesFromStorage('store-test-rpc-err').length, 0, 'Xodim ro\'yxatga qo\'shilmasligi kerak!');
  });

  // ─── TEST 9: MailboxModal async yuklash ─────────────────────────────────────
  await runTest('9. MailboxModal.jsx async yuklash (getUserMailMessagesAsync)', () => {
    const content = require('fs').readFileSync('src/components/MailboxModal.jsx', 'utf8');
    assert.ok(content.includes('getUserMailMessagesAsync'), 'getUserMailMessagesAsync import mavjud bo\'lishi kerak');
    assert.ok(content.includes('const loadMessages = async'), 'loadMessages async bo\'lishi kerak');
    assert.ok(content.includes('await getUserMailMessagesAsync'), 'getUserMailMessagesAsync await bilan chaqirilishi kerak');
    assert.ok(content.includes('isLoadingMessages'), 'Loading holati mavjud bo\'lishi kerak');
  });

  // ─── TEST 10: Yangi migratsiya fayli server-side tekshiruvlar bilan mavjud ─────
  await runTest('10. Yangi migratsiya fayli mavjud va server-side tekshiruvlar bilan to\'g\'ri', () => {
    const fs = require('fs');
    const migPath = 'supabase/migrations/20261127_invitation_accept_fix.sql';
    assert.ok(fs.existsSync(migPath), 'Migratsiya fayli mavjud bo\'lishi kerak');
    const content = fs.readFileSync(migPath, 'utf8');
    assert.ok(content.includes('is_store_owner_for_invite'), 'Server-side ownership helper mavjud');
    assert.ok(content.includes('accept_staff_invitation_rpc'), 'RPC funksiyasi migratsiyada mavjud');
    assert.ok(content.includes('remove_store_employee_rpc'), 'Owner-Wide remove RPC migratsiyada mavjud');
    assert.ok(content.includes('Store owners can send invitations'), 'INSERT RLS siyosati mavjud');
    assert.ok(!content.includes('USING (true)'), 'RLS USING(true) bilan zaiflashtirilmagan');
  });

  // ─── TEST 11: Mavjud lifecycle testlar ─────────────────────────────────────
  await runTest('11. test_invitation_lifecycle.js barcha testlari o\'tadi', async () => {
    // Bu testni alohida ishga tushiramiz
    const { execSync } = require('child_process');
    try {
      execSync('node test_invitation_lifecycle.js', { encoding: 'utf8', timeout: 15000 });
    } catch (err) {
      const output = err.stdout || err.stderr || err.message;
      // Exit code 1 faqat Supabase env ogohlantirishi uchun bo'lsa OK
      if (output.includes('5/5 ta sinov muvaffaqiyatli')) {
        return; // OK
      }
      throw new Error('test_invitation_lifecycle.js muvaffaqiyatsiz:\n' + output.slice(-500));
    }
  });

  // ─── TEST 12: isOwner fix saqlanganligini tekshirish ─────────────────────────
  await runTest('12. StoreContext.jsx isOwner fix saqlanganligini tekshirish', () => {
    const content = require('fs').readFileSync('src/context/StoreContext.jsx', 'utf8');
    assert.ok(
      content.includes('!currentStore?.isEmployeeStore') || content.includes('currentStore?.role !== \'Xodim\''),
      'isOwner fallback fix StoreContext.jsx da saqlanishi kerak'
    );
  });

  // Final report
  console.log('====================================================');
  console.log(`NATIJA: ${passed}/${passed + failed} ta sinov muvaffaqiyatli o'tdi!`);
  if (failed > 0) {
    console.log(`MUVAFFAQIYATSIZ: ${failed} ta sinov`);
  }
  console.log('====================================================');
  process.exit(failed > 0 ? 1 : 0);
}

runAllTests().catch(err => {
  console.error('Test suite xatosi:', err);
  process.exit(1);
});
