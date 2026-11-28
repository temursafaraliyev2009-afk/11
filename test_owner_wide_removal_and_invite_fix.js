// test_owner_wide_removal_and_invite_fix.js
// SAVATCHI — Xodimlik taklifi qabul qilish va Owner-Wide o'chirish integratsion testlari
import assert from 'assert';
import fs from 'fs';

console.log('================================================================');
console.log('SAVATCHI: INVITATION ACCEPT & OWNER-WIDE REMOVAL SUITE');
console.log('================================================================');

class LocalStorageMock {
  constructor() { this.store = {}; }
  getItem(key) { return this.store[key] !== undefined ? this.store[key] : null; }
  setItem(key, value) { this.store[key] = String(value); }
  removeItem(key) { delete this.store[key]; }
  clear() { this.store = {}; }
  get length() { return Object.keys(this.store).length; }
  key(index) { return Object.keys(this.store)[index] || null; }
}

globalThis.localStorage = new LocalStorageMock();
globalThis.window = {
  dispatchEvent: () => true,
  addEventListener: () => {},
  removeEventListener: () => {}
};
globalThis.CustomEvent = class CustomEvent {
  constructor(name, options) { this.name = name; this.detail = options?.detail; }
};

let passed = 0;
let failed = 0;

function runTest(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      console.log(`✅ [PASS] ${name}`);
      passed++;
    })
    .catch((err) => {
      console.error(`❌ [FAIL] ${name}`);
      console.error('  ', err.message || err);
      failed++;
    });
}

async function main() {
  const mailService = await import('./src/services/mailService.js');
  const accountService = await import('./src/services/accountService.js');

  const OWNER1 = {
    id: '11111111-1111-1111-1111-111111111111',
    uid: '11111111-1111-1111-1111-111111111111',
    email: 'owner1@savatchi.uz',
    displayName: 'Owner Birinchi',
    role: "Do'kon egasi"
  };

  const OWNER2 = {
    id: '22222222-2222-2222-2222-222222222222',
    uid: '22222222-2222-2222-2222-222222222222',
    email: 'owner2@savatchi.uz',
    displayName: 'Owner Ikkinchi',
    role: "Do'kon egasi"
  };

  const EMP = {
    id: '33333333-3333-3333-3333-333333333333',
    uid: '33333333-3333-3333-3333-333333333333',
    email: 'worker@savatchi.uz',
    displayName: 'Ishchi Xodim',
    role: 'Foydalanuvchi'
  };

  const EMP2_OTHER_OWNER = {
    id: '44444444-4444-4444-4444-444444444444',
    uid: '44444444-4444-4444-4444-444444444444',
    email: 'worker2@savatchi.uz',
    displayName: 'Owner2 Xodimi',
    role: 'Foydalanuvchi'
  };

  // ── 1. Multi-store Owner-Wide Staffing: 1-do'konda qabul -> 2- va 3-do'konlarda ham ko'rinadi ──
  await runTest('1. Owner 3 ta do\'konida umumiy jamoa ishlaydi (Store-1 qabul -> Store-2, Store-3 da ko\'rinadi)', async () => {
    localStorage.clear();
    accountService.registerSystemAccount(OWNER1);
    accountService.registerSystemAccount(EMP);

    const inv = mailService.sendStaffInvitation({
      storeId: 'store-o1-1',
      storeName: 'Do‘kon 1',
      storeType: 'food',
      fromUser: OWNER1,
      targetAccount: EMP
    });

    await mailService.acceptStaffInvitation(inv.id, EMP);

    const list1 = mailService.syncStoreEmployeesWithAcceptedInvitations('store-o1-1', OWNER1.id);
    const list2 = mailService.syncStoreEmployeesWithAcceptedInvitations('store-o1-2', OWNER1.id);
    const list3 = mailService.syncStoreEmployeesWithAcceptedInvitations('store-o1-3', OWNER1.id);

    assert.strictEqual(list1.length, 1, 'Store-1 da xodim bo‘lishi kerak');
    assert.strictEqual(list2.length, 1, 'Store-2 da xodim ko‘rinishi kerak');
    assert.strictEqual(list3.length, 1, 'Store-3 da xodim ko‘rinishi kerak');
    assert.strictEqual(list2[0].email, EMP.email);
  });

  // ── 2. 1-do'kondan xodim o'chirilganda 2- va 3-do'konlardan ham yo'qolishi ──
  await runTest('2. 1-do\'kondan xodim o\'chirilganda 2- va 3-do\'kon keshlarida qayta ko\'rinmasligi', async () => {
    // Store-2 va Store-3 localStorage keshlariga avvaldan yozilgan (yuqoridagi sync orqali)
    assert.strictEqual(mailService.getStoreEmployeesFromStorage('store-o1-2').length, 1);
    assert.strictEqual(mailService.getStoreEmployeesFromStorage('store-o1-3').length, 1);

    // Endi Owner1 Store-1 dan EMP ni o'chiradi (StoreContext.deleteEmployee bajaradigan Owner-Wide amallar)
    const ownedIds = ['store-o1-1', 'store-o1-2', 'store-o1-3'];
    mailService.removeEmployeeFromOwnerLocalStores(OWNER1.id, ownedIds, EMP);
    mailService.markEmployeeDeletedOwnerWide(OWNER1.id, ownedIds, EMP);
    mailService.deactivateStoreEmployeeInvitations('store-o1-1', EMP, ownedIds, OWNER1.id);

    // Owner Store-2 va Store-3 ga o'tadi -> syncStoreEmployeesWithAcceptedInvitations chaqiriladi
    const after1 = mailService.syncStoreEmployeesWithAcceptedInvitations('store-o1-1', OWNER1.id);
    const after2 = mailService.syncStoreEmployeesWithAcceptedInvitations('store-o1-2', OWNER1.id);
    const after3 = mailService.syncStoreEmployeesWithAcceptedInvitations('store-o1-3', OWNER1.id);
    // Hattoki yangi ochilgan 4-do'konga o'tsa ham qayta chiqmaydi!
    const after4 = mailService.syncStoreEmployeesWithAcceptedInvitations('store-o1-4-new', OWNER1.id);

    assert.strictEqual(after1.length, 0, 'Store-1 da xodim qolmasligi kerak');
    assert.strictEqual(after2.length, 0, 'Store-2 ga o‘tganda xodim qayta chiqmasligi kerak');
    assert.strictEqual(after3.length, 0, 'Store-3 ga o‘tganda xodim qayta chiqmasligi kerak');
    assert.strictEqual(after4.length, 0, 'Yangi Store-4 ga o‘tganda ham xodim qayta chiqmasligi kerak');
  });

  // ── 3. Boshqa egaga (Owner 2) tegishli xodimlar va do'konlarga ta'sir qilmasligi ──
  await runTest('3. Owner1 xodimni o\'chirganda Owner2 jamoasi va takliflariga ta\'sir qilmasligi', async () => {
    accountService.registerSystemAccount(OWNER2);
    accountService.registerSystemAccount(EMP2_OTHER_OWNER);

    // EMP ham Owner2 ning xodimi bo'lgan holatni ham tekshiramiz!
    const invO2_emp = mailService.sendStaffInvitation({
      storeId: 'store-o2-1',
      storeName: 'Owner2 Do‘koni',
      storeType: 'phone',
      fromUser: OWNER2,
      targetAccount: EMP2_OTHER_OWNER
    });
    await mailService.acceptStaffInvitation(invO2_emp.id, EMP2_OTHER_OWNER);

    // EMP ga ham Owner2 taklif yuborgan bo'lsin
    const invO2_shared = mailService.sendStaffInvitation({
      storeId: 'store-o2-1',
      storeName: 'Owner2 Do‘koni',
      storeType: 'phone',
      fromUser: OWNER2,
      targetAccount: EMP
    });
    await mailService.acceptStaffInvitation(invO2_shared.id, EMP);

    // Owner1 yana EMP ni o'z do'konlaridan o'chiradi
    mailService.markEmployeeDeletedOwnerWide(OWNER1.id, ['store-o1-1', 'store-o1-2'], EMP);
    mailService.deactivateStoreEmployeeInvitations('store-o1-1', EMP, ['store-o1-1', 'store-o1-2'], OWNER1.id);

    // Owner2 ning store-o2-1 jamoasi va EMP taklifi 100% saqlanishi kerak!
    const o2List = mailService.syncStoreEmployeesWithAcceptedInvitations('store-o2-1', OWNER2.id);
    assert.strictEqual(o2List.length, 2, 'Owner2 ning ikkala xodimi ham saqlanishi kerak');
    const msgs = mailService.getAllMailMessages();
    const o2Inv = msgs.find(m => m.id === invO2_shared.id);
    assert.strictEqual(o2Inv.status, 'Qabul qilindi', 'Owner2 ning taklifi bekor qilinmasligi kerak');
  });

  // ── 4. Tarixiy savdo, qarz, faoliyat va Auth akkaunt saqlanishi ──
  await runTest('4. Xodim o\'chirilganda tarixiy savdolar, qarzlar va Auth akkaunti saqlanishi', async () => {
    const saleKey = `savatchi_${OWNER1.id}_sales_store-o1-1`;
    const debtKey = `savatchi_${OWNER1.id}_debts_store-o1-1`;
    localStorage.setItem(saleKey, JSON.stringify([{ id: 's-hist-1', seller: EMP.displayName, total: 50000 }]));
    localStorage.setItem(debtKey, JSON.stringify([{ id: 'd-hist-1', name: 'Mijoz', amount: 20000 }]));

    mailService.removeEmployeeFromOwnerLocalStores(OWNER1.id, ['store-o1-1', 'store-o1-2'], EMP);
    mailService.markEmployeeDeletedOwnerWide(OWNER1.id, ['store-o1-1', 'store-o1-2'], EMP);

    const empAccount = accountService.findAccountByIdentifier(EMP.email);
    assert.ok(empAccount && empAccount.email === EMP.email, 'Xodim akkaunti o‘chirilmasligi kerak');
    const savedSales = JSON.parse(localStorage.getItem(saleKey));
    const savedDebts = JSON.parse(localStorage.getItem(debtKey));
    assert.strictEqual(savedSales.length, 1, 'Tarixiy savdo saqlanishi kerak');
    assert.strictEqual(savedDebts.length, 1, 'Tarixiy qarz saqlanishi kerak');
  });

  // ── 5. Qayta taklif yuborish (re-hire) deleted tombstonelarni tozalashi ──
  await runTest('5. O\'chirilgan xodimni qayta taklif qilganda deleted tombstone tozalanib qabul qilinishi', async () => {
    // Avval Owner1 EMP ni o'chirgan edi; endi qayta taklif yuboradi
    const reInv = mailService.sendStaffInvitation({
      storeId: 'store-o1-1',
      storeName: 'Do‘kon 1',
      storeType: 'food',
      fromUser: OWNER1,
      targetAccount: EMP
    });
    const res = await mailService.acceptStaffInvitation(reInv.id, EMP);
    assert.strictEqual(res.invitation.status, 'Qabul qilindi');
    const list1 = mailService.syncStoreEmployeesWithAcceptedInvitations('store-o1-1', OWNER1.id);
    assert.strictEqual(list1.length, 1, 'Qayta taklifdan keyin xodim Store-1 da ko‘rinishi kerak');
  });

  // ── 6. Kodda xavfsizlik, isOwner, DELETE huquqlari va RPC talablari tekshiruvi ──
  await runTest('6. Kod va migratsiyada isOwner fix, DELETE huquqi va no-false-accept saqlangan', async () => {
    const mailCode = fs.readFileSync('src/services/mailService.js', 'utf8');
    const storeCtxCode = fs.readFileSync('src/context/StoreContext.jsx', 'utf8');
    const sqlCode = fs.readFileSync('supabase/migrations/20261127_invitation_accept_fix.sql', 'utf8');

    // No false RPC fallback
    assert.ok(!mailCode.includes('RPC non-fatal'), 'mailService RPC xatosini yutib yubormasligi kerak');
    // Uses isStoreOwnerRole (curly + straight apostrophe safe)
    assert.ok(mailCode.includes('isStoreOwnerRole'), 'mailService isStoreOwnerRole dan foydalanishi kerak');
    // Preserves isOwner fallback fix
    assert.ok(storeCtxCode.includes('!currentStore?.isEmployeeStore'), 'isOwner fallback fix saqlanishi kerak');
    // Preserves Employee removal Owner-Wide & Realtime revocation
    assert.ok(storeCtxCode.includes('revokeEmployeeAccessForOwner'), 'StoreContext da xodim sessiyasini bekor qilish funksiyasi bo‘lishi kerak');
    assert.ok(storeCtxCode.includes('markEmployeeDeletedOwnerWide'), 'deleteEmployee Owner-Wide tombstone ishlatishi kerak');
    // SQL server-side verification (from_user_id ko'r-ko'rona emas!)
    assert.ok(sqlCode.includes('is_store_owner_for_invite'), 'SQL server-side ownership helper mavjud bo‘lishi kerak');
    assert.ok(!sqlCode.includes('USING (true)'), 'RLS USING(true) ishlatilmasligi kerak');
    assert.ok(sqlCode.includes('OWNER-WIDE'), 'remove_store_employee_rpc Owner-Wide o‘chirishni bajarishi kerak');

    // Check employee DELETE rights preserved in previous migrations (20261108 / 20261123)
    const expSql = fs.readFileSync('supabase/migrations/20261123_expenses.sql', 'utf8');
    const coreSql = fs.readFileSync('supabase/migrations/20261108_sales_debts_orders_rentals_installments.sql', 'utf8');
    assert.ok(expSql.includes('FOR DELETE USING (public.is_store_member(store_id))'));
    assert.ok(coreSql.includes('FOR DELETE USING (public.is_store_member(store_id))'));
  });

  console.log('================================================================');
  console.log(`NATIJA: ${passed}/${passed + failed} ta sinov PASS (${failed} ta FAIL)`);
  console.log('================================================================');
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error('FATAL TEST ERROR:', e);
  process.exit(1);
});
