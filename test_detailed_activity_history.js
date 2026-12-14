// test_detailed_activity_history.js
// Savatchi — Batafsil Faoliyat Tarixi (Audit Log) Unit, Regression va Isolation Testlari
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  buildStructuredActivity,
  buildProductDiffDetails,
  buildSaleActivitySummary,
  resolveActorRole,
  normalizePaymentMethodLabel,
  normalizeActivityRecord,
  filterActivitiesList,
  sanitizeSnapshotValue
} from './src/utils/activityUtils.js';
import { reconcileEntityWithCloud, enqueueOutboxOp } from './src/services/syncOutbox.js';
import { fromDBActivity, activities as dbActivitiesSvc } from './src/services/supabaseDataService.js';

// Mock localStorage for Node execution
const memStorage = new Map();
globalThis.localStorage = {
  getItem: (k) => (memStorage.has(k) ? memStorage.get(k) : null),
  setItem: (k, v) => memStorage.set(k, String(v)),
  removeItem: (k) => memStorage.delete(k),
  clear: () => memStorage.clear()
};

import { sendStaffInvitation, rejectStaffInvitation, deletePendingStaffInvitation } from './src/services/mailService.js';

let passed = 0;
function testCase(name, fn) {
  try {
    fn();
    console.log(`✅ [PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`❌ [FAIL] ${name}:`, err);
    process.exitCode = 1;
  }
}

async function testAsyncCase(name, fn) {
  try {
    await fn();
    console.log(`✅ [PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`❌ [FAIL] ${name}:`, err);
    process.exitCode = 1;
  }
}

console.log('====================================================================');
console.log('SAVATCHI — BATAFSIL FAOLIYAT TARIXI (AUDIT LOG) TEST TO‘PLAMI');
console.log('====================================================================\n');

testCase('1. Actor role resolution distinguishes Egasi and Xodim clearly', () => {
  const owner = resolveActorRole({ isOwner: true, isEmployee: false, rawRole: "Do‘kon egasi" });
  assert.equal(owner.actorRoleType, 'Egasi');
  assert.equal(owner.actorRole, 'Egasi');

  const cashier = resolveActorRole({ isOwner: false, isEmployee: true, rawRole: 'Kassir' });
  assert.equal(cashier.actorRoleType, 'Xodim');
  assert.equal(cashier.actorRole, 'Xodim (Kassir)');

  const plainEmp = resolveActorRole({ isOwner: false, isEmployee: true, rawRole: 'Xodim' });
  assert.equal(plainEmp.actorRoleType, 'Xodim');
  assert.equal(plainEmp.actorRole, 'Xodim');
});

testCase('2. Sanitization strips secrets, passwords, tokens, and internal UUIDs', () => {
  const dirty = {
    name: 'Banan',
    price: 15000,
    password: 'secret123',
    access_token: 'jwt-xyz',
    refreshToken: 'ref-abc',
    ownerId: '11111111-1111-4111-8111-111111111111',
    internalUuid: '22222222-2222-4222-8222-222222222222'
  };
  const clean = sanitizeSnapshotValue(dirty);
  assert.equal(clean.name, 'Banan');
  assert.equal(clean.price, 15000);
  assert.equal(clean.password, undefined);
  assert.equal(clean.access_token, undefined);
  assert.equal(clean.refreshToken, undefined);
  assert.equal(clean.ownerId, undefined);
  assert.equal(clean.internalUuid, undefined);
});

testCase('3. Product diff detects price, costPrice, unit, stock, and Kam/Yetarli threshold changes', () => {
  const oldProd = {
    id: 'p1',
    name: 'Banan',
    category: 'Meva',
    unit: 'kg',
    price: 12000,
    costPrice: 9000,
    stock: 10,
    lowStockThreshold: 2,
    sufficientStockThreshold: 5,
    discountPercent: 0
  };
  const newProd = {
    ...oldProd,
    price: 15000,
    costPrice: 10500,
    stock: 18,
    lowStockThreshold: 3,
    sufficientStockThreshold: 8
  };
  const diff = buildProductDiffDetails(oldProd, newProd);
  assert.equal(diff.category, 'Ombor');
  assert.equal(diff.before.price, 12000);
  assert.equal(diff.after.price, 15000);
  assert.equal(diff.before.costPrice, 9000);
  assert.equal(diff.after.costPrice, 10500);
  assert.ok(diff.changes.some((c) => c.field === 'price' && c.diff.includes('+3')));
  assert.ok(diff.changes.some((c) => c.field === 'stock' && c.diff.includes('+8 kg')));
  assert.ok(diff.changes.some((c) => c.field === 'lowStockThreshold'));
  assert.ok(diff.changes.some((c) => c.field === 'sufficientStockThreshold'));
});

testCase('4. Pure discount attach, change, and removal log under Chegirma with price snapshots', () => {
  const baseProd = { id: 'p2', name: 'Olma', price: 10000, costPrice: 7000, stock: 20, unit: 'kg', discountPercent: 0 };
  const attached = buildProductDiffDetails(baseProd, { ...baseProd, discountPercent: 20 });
  assert.equal(attached.category, 'Chegirma');
  assert.equal(attached.actionType, 'discount');
  assert.ok(attached.action.includes('Chegirma biriktirildi'));
  assert.equal(attached.before.effectivePrice, 10000);
  assert.equal(attached.after.effectivePrice, 8000);

  const removed = buildProductDiffDetails({ ...baseProd, discountPercent: 20 }, { ...baseProd, discountPercent: 0 });
  assert.equal(removed.category, 'Chegirma');
  assert.ok(removed.action.includes('Chegirma olib tashlandi'));
  assert.equal(removed.before.discountPercent, 20);
  assert.equal(removed.after.effectivePrice, 10000);
});

testCase('5. Sale summary preserves weighted items (gram), discounts, 0 so‘m bonuses, agreedTotal & paymentType', () => {
  const sale = {
    id: 's-101',
    product: 'Banan, Non',
    paymentType: "Bank o'tkazmasi",
    autoTotal: 15000,
    agreedTotal: 14000,
    total: 14000,
    items: [
      {
        productName: 'Banan',
        qty: 0.5,
        unit: 'kg',
        isWeighted: true,
        weightGrams: 500,
        pricePerKg: 20000,
        price: 16000,
        discountPercent: 20,
        originalPrice: 10000,
        discountedPrice: 8000,
        total: 8000
      },
      {
        productName: 'Non',
        qty: 1,
        unit: 'dona',
        isBonus: true,
        price: 0,
        total: 0
      }
    ]
  };
  const summary = buildSaleActivitySummary(sale, [{ name: 'Banan', oldStock: 10, newStock: 9.5, unit: 'kg' }]);
  assert.equal(summary.paymentType, "Pul o'tkazmasi");
  assert.equal(summary.totals.autoTotal, 15000);
  assert.equal(summary.totals.agreedTotal, 14000);
  assert.equal(summary.totals.finalTotal, 14000);
  assert.ok(summary.detail.includes('500 gramm'));
  assert.ok(summary.detail.includes('−20%'));
  assert.ok(summary.detail.includes('BONUS — 0 so‘m'));
  assert.ok(summary.detail.includes("Pul o'tkazmasi"));
  assert.equal(summary.changes[0].before, '10 kg');
  assert.equal(summary.changes[0].after, '9.5 kg');
});

testCase('6. Legacy logs normalize safely without inventing missing before/after details', () => {
  const legacyAct = {
    id: 'act-old-1',
    user: 'Ali',
    action: 'Eski xarajat',
    detail: "To'lov: Bank o'tkazmasi",
    category: 'Xarajat',
    time: '14:20',
    date: '1-yanvar 2026',
    timestamp: 1767260000000
  };
  const normalized = normalizeActivityRecord(legacyAct);
  assert.equal(normalized.detail, "To'lov: Pul o'tkazmasi");
  assert.equal(normalized.before, null);
  assert.equal(normalized.after, null);
  assert.equal(normalized.changes, null);
  assert.equal(normalized.actorRole, null);
});

testCase('7. Filter engine supports user, category, actionType, storeId, date range & item text', () => {
  const act1 = buildStructuredActivity({
    storeId: 'store-a',
    storeName: 'Oziq Markaz',
    user: 'Vali',
    actorRole: 'Xodim (Kassir)',
    category: 'Savdo',
    actionType: 'create',
    action: 'Savdo amalga oshirildi: Olma',
    detail: 'Olma × 2 kg',
    entityName: 'Olma',
    items: [{ name: 'Olma', qty: 2, unit: 'kg', price: 10000, total: 20000 }],
    now: new Date('2026-12-05T10:00:00+05:00')
  });
  const act2 = buildStructuredActivity({
    storeId: 'store-b',
    storeName: 'Texno Do‘kon',
    user: 'Hasan',
    actorRole: 'Egasi',
    category: 'Xarajat',
    actionType: 'delete',
    action: 'Xarajat o‘chirildi: Svet',
    detail: '50 000 so‘m',
    entityName: 'Svet',
    now: new Date('2026-12-01T10:00:00+05:00')
  });

  const list = [act1, act2];
  assert.equal(filterActivitiesList(list, { selectedUser: 'Vali' }).length, 1);
  assert.equal(filterActivitiesList(list, { selectedCategory: 'Xarajat' }).length, 1);
  assert.equal(filterActivitiesList(list, { selectedActionType: 'delete' }).length, 1);
  assert.equal(filterActivitiesList(list, { selectedStoreId: 'store-a' }).length, 1);
  assert.equal(filterActivitiesList(list, { dateFrom: '2026-12-04', dateTo: '2026-12-06' }).length, 1);
  assert.equal(filterActivitiesList(list, { searchQuery: 'Olma' }).length, 1);
});

testCase('8. Outbox reconcile preserves offline insert activities & deduplicates on F5 cloud sync', () => {
  localStorage.clear();
  const uid = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const sid = 'store-sync-1';
  const offlineAct = buildStructuredActivity({
    id: 'act-offline-1',
    storeId: sid,
    storeName: 'Markaz',
    user: 'Tester',
    category: 'Ombor',
    action: 'Narx o‘zgardi'
  });
  enqueueOutboxOp({
    userId: uid,
    storeId: sid,
    entity: 'activities',
    action: 'insert',
    recordId: offlineAct.id,
    payload: { record: offlineAct },
    coalesce: false
  });

  // Cloud empty before flush: offline activity stays visible!
  const beforeFlush = reconcileEntityWithCloud(uid, sid, 'activities', [], [offlineAct]);
  assert.equal(beforeFlush.length, 1);
  assert.equal(beforeFlush[0].id, 'act-offline-1');

  // Cloud already contains same activity: NO duplicate!
  const withCloudMatch = reconcileEntityWithCloud(uid, sid, 'activities', [offlineAct], [offlineAct]);
  assert.equal(withCloudMatch.length, 1);
});

testCase('9. Supabase fromDBActivity round-trips entityId, entityType & structured meta JSONB', () => {
  const row = {
    id: 'act-db-1',
    store_id: 'store-1',
    user_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    user_name: 'Sardor',
    action: 'Mahsulot narxi o‘zgartirildi: Banan',
    detail: '12 000 -> 15 000 so‘m',
    category: 'Ombor',
    entity_type: 'product',
    entity_id: 'prod-1',
    timestamp_ms: 1765000000000,
    time: '12:00',
    date: '6-dekabr 2026',
    meta: {
      storeName: 'Oziq Markaz',
      actorRole: 'Egasi',
      actorRoleType: 'Egasi',
      actionType: 'update',
      entityName: 'Banan',
      status: 'Yetarli',
      exactTime: '12:00:45',
      isoDate: '2026-12-06',
      before: { price: 12000 },
      after: { price: 15000 },
      changes: [{ field: 'price', label: 'Sotish narxi', before: '12 000 so‘m', after: '15 000 so‘m', diff: '+3 000 so‘m' }]
    }
  };
  const hydrated = fromDBActivity(row);
  assert.equal(hydrated.storeName, 'Oziq Markaz');
  assert.equal(hydrated.actorRole, 'Egasi');
  assert.equal(hydrated.entityType, 'product');
  assert.equal(hydrated.entityId, 'prod-1');
  assert.equal(hydrated.exactTime, '12:00:45');
  assert.equal(hydrated.before.price, 12000);
  assert.equal(hydrated.after.price, 15000);
  assert.equal(hydrated.changes.length, 1);
});

await testAsyncCase('10. Staff invitation send & cancel log structured activities cleanly', async () => {
  localStorage.clear();
  const ownerId = 'owner-inv-1';
  const storeId = 'store-inv-1';
  const inv = sendStaffInvitation({
    storeId,
    storeName: 'Baraka Market',
    storeType: 'food',
    fromUser: { id: ownerId, name: 'Azizbek', email: 'aziz@savatchi.uz' },
    targetAccount: { id: 'emp-acc-1', displayName: 'Dilnoza', email: 'dilnoza@savatchi.uz' }
  });
  const actKey = `savatchi_${ownerId}_activities_${storeId}`;
  let logs = JSON.parse(localStorage.getItem(actKey) || '[]');
  assert.equal(logs.length, 1);
  assert.equal(logs[0].category, 'Xodimlar');
  assert.equal(logs[0].actorRole, 'Egasi');
  assert.equal(logs[0].storeName, 'Baraka Market');
  assert.equal(logs[0].status, 'Kutilmoqda');
  assert.ok(logs[0].action.includes('Dilnoza'));

  await deletePendingStaffInvitation(inv.id, { id: ownerId, displayName: 'Azizbek', email: 'aziz@savatchi.uz' });
  logs = JSON.parse(localStorage.getItem(actKey) || '[]');
  assert.equal(logs.length, 2);
  assert.equal(logs[0].status, 'Bekor qilindi');
  assert.equal(logs[0].changes[0].before, 'Kutilmoqda');
  assert.equal(logs[0].changes[0].after, 'Bekor qilindi');
});

testCase('11. StoreContext & ActivityHistory structural guards (post-success logging, RBAC & hooks)', () => {
  const storeSrc = fs.readFileSync(path.resolve('./src/context/StoreContext.jsx'), 'utf8');
  const histSrc = fs.readFileSync(path.resolve('./src/pages/ActivityHistory.jsx'), 'utf8');
  const pageSrc = fs.readFileSync(path.resolve('./src/pages/ActivityHistoryPage.jsx'), 'utf8');

  assert.ok(storeSrc.includes('skipActivityLog: true'), 'Installment internal addSale must skip duplicate Savdo logs');
  assert.ok(storeSrc.includes('buildProductDiffDetails'), 'StoreContext must use buildProductDiffDetails');
  assert.ok(storeSrc.includes('buildSaleActivitySummary'), 'StoreContext must use buildSaleActivitySummary');
  assert.ok(histSrc.includes('if (isEmployee)'), 'ActivityHistory must preserve employee access restriction');
  assert.ok(histSrc.includes("selectedStoreId: currentStore?.id || 'all'"), 'ActivityHistory must scope activities strictly to currentStore.id');
  assert.ok(!histSrc.includes('Batafsil') && !histSrc.includes('expandedId'), 'ActivityHistory must NOT have Batafsil button or collapsible panel');
  assert.ok(!pageSrc.includes('Batafsil') && !pageSrc.includes('expandedId'), 'ActivityHistoryPage must NOT have Batafsil button or collapsible panel');
  // Hooks order guard in ActivityHistoryPage: useMemo before early return
  assert.ok(pageSrc.indexOf('useMemo(') < pageSrc.indexOf('if (isEmployee)'), 'ActivityHistoryPage hooks must precede early return');
});

console.log(`\nNATIJA: ${passed}/11 activity history unit tests PASSED`);
