/**
 * test_global_f5_refresh_stability.js
 *
 * SAVATCHI — Global Refresh / F5, Outbox, Persistent Undo & Multi-Module Stability Test Suite
 * Tekshiradi:
 * 1. Hydration himoyasi, stale store request rad etilishi, boshqa qurilmada o'chirish & tombstone himoyasi
 * 2. Persistent Sync Outbox navbati, birlashtirish (coalescing), idempotent to'lovlar va qayta urinish tasnifi
 * 3. 5 soniyalik Undo Delete F5 / PWA yopilishida saqlanishi (pagehide da majburiy o'chirish YO'Q)
 * 4. Mahsulot metadata (imei/size/color), Sale isReturned/status, Installment cancel/restore, Activity round-trip
 * 5. React Hooks tartibi (Debts, DebtorsPage, Expenses), /store/seller/* real StoreContext bog'lanishi
 * 6. Auth offline-fallback belgilari, ProtectedRoute storesHydrated/raf2, App URL ?tab= va PWA manifest
 */

import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Mock localStorage / window for Node environment BEFORE importing ES modules that inspect globals lazily
function createMockLocalStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(String(k), String(v)),
    removeItem: (k) => map.delete(k),
    clear: () => map.clear(),
    key: (i) => Array.from(map.keys())[i] ?? null,
    get length() { return map.size; },
    _dump: () => Object.fromEntries(map.entries())
  };
}

global.localStorage = createMockLocalStorage();
global.window = {
  dispatchEvent: () => true,
  addEventListener: () => {},
  removeEventListener: () => {}
};

const outbox = await import('./src/services/syncOutbox.js');
const svc = await import('./src/services/supabaseDataService.js');

let passed = 0;
let failed = 0;

function testCase(name, fn) {
  try {
    localStorage.clear();
    fn();
    console.log(`✅ [PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`❌ [FAIL] ${name}:`, err.message);
    failed++;
  }
}

console.log('===================================================================');
console.log('SAVATCHI — GLOBAL REFRESH / F5 STABILITY REGRESSION SUITE');
console.log('===================================================================\n');

// ── 1. SYNC OUTBOX QUEUE, COALESCING & F5 DURABILITY ─────────────────────────
testCase('1.1 First & chained CRUD enqueue synchronously to localStorage Outbox and survive simulated F5', () => {
  const userId = '11111111-1111-4111-8111-111111111111';
  const storeId = 'store_phone_101';

  outbox.enqueueOutboxOp({
    userId,
    storeId,
    entity: 'stores',
    action: 'upsert',
    recordId: storeId,
    payload: { record: { id: storeId, name: 'Test Store', type: 'phone', ownerId: userId } }
  });

  outbox.enqueueOutboxOp({
    userId,
    storeId,
    entity: 'products',
    action: 'upsert',
    recordId: 'prod-1',
    payload: { record: { id: 'prod-1', storeId, name: 'iPhone 15', price: 12000000, stock: 5 } }
  });

  // Update stock while still offline -> should coalesce cleanly into the pending upsert payload!
  outbox.enqueueOutboxOp({
    userId,
    storeId,
    entity: 'products',
    action: 'updateStock',
    recordId: 'prod-1',
    payload: { newStock: 3 }
  });

  // Simulate F5 / reload reading fresh from localStorage
  const reloaded = outbox.readOutboxQueue(userId);
  assert.strictEqual(reloaded.length, 2, 'Store upsert + 1 coalesced product upsert should remain');
  assert.strictEqual(reloaded[0].entity, 'stores', 'Store ensures first in FIFO order before child writes');
  assert.strictEqual(reloaded[1].action, 'upsert', 'updateStock should merge into pending product upsert');
  assert.strictEqual(reloaded[1].payload.record.stock, 3, 'Coalesced product upsert must carry newest stock=3');
  assert.strictEqual(reloaded[1].payload.record.status, 'Kam', 'Stock status updated accurately on coalesce');
});

testCase('1.2 Enqueueing delete cancels unconfirmed upserts and adds tombstone preventing cloud resurrection on F5', () => {
  const userId = '11111111-1111-4111-8111-111111111111';
  const storeId = 'store_food_202';

  outbox.enqueueOutboxOp({
    userId,
    storeId,
    entity: 'debts',
    action: 'upsert',
    recordId: 'd-99',
    payload: { record: { id: 'd-99', name: 'Ali', amount: 50000 } }
  });

  outbox.enqueueOutboxOp({
    userId,
    storeId,
    entity: 'debts',
    action: 'delete',
    recordId: 'd-99',
    payload: { id: 'd-99' }
  });

  const queue = outbox.readOutboxQueue(userId);
  assert.strictEqual(queue.length, 1, 'Pending upsert should be dropped when delete is enqueued');
  assert.strictEqual(queue[0].action, 'delete');

  // Simulated stale cloud fetch after F5 still returns d-99 -> reconcileEntityWithCloud must suppress it!
  const staleCloud = [{ id: 'd-99', name: 'Ali', amount: 50000 }, { id: 'd-100', name: 'Vali', amount: 25000 }];
  const reconciled = outbox.reconcileEntityWithCloud(userId, storeId, 'debts', staleCloud, []);
  assert.strictEqual(reconciled.length, 1, 'Deleted row with pending tombstone must NOT resurrect after F5');
  assert.strictEqual(reconciled[0].id, 'd-100');
});

testCase('1.3 Multi-device deletion (empty cloud [] or removed row) reconciles cleanly without resurrection', () => {
  const userId = '11111111-1111-4111-8111-111111111111';
  const storeId = 'store_clothing_303';
  const existingLocal = [
    { id: 'p-synced-1', name: 'Kurtka', price: 300000 },
    { id: 'p-offline-unsynced', name: 'Yangi Shim', price: 180000 }
  ];

  // p-offline-unsynced is in Outbox, p-synced-1 was deleted on Device B -> cloud returns []
  outbox.enqueueOutboxOp({
    userId,
    storeId,
    entity: 'products',
    action: 'upsert',
    recordId: 'p-offline-unsynced',
    payload: { record: existingLocal[1] }
  });

  const reconciledEmptyCloud = outbox.reconcileEntityWithCloud(userId, storeId, 'products', [], existingLocal);
  assert.strictEqual(reconciledEmptyCloud.length, 1);
  assert.strictEqual(reconciledEmptyCloud[0].id, 'p-offline-unsynced', 'Offline unsynced item kept; remote-deleted item removed');

  // Once outbox confirms and removes p-offline-unsynced, cloud [] produces clean []
  const op = outbox.readOutboxQueue(userId)[0];
  outbox.removeOutboxOp(userId, op.opId);
  const reconciledAllDeleted = outbox.reconcileEntityWithCloud(userId, storeId, 'products', [], existingLocal);
  assert.strictEqual(reconciledAllDeleted.length, 0, 'Genuine cloud [] reconciles to [] cleanly');
});

testCase('1.4 Non-coalescing addPayment ops preserve sequential FIFO order for multiple payments offline', () => {
  const userId = '11111111-1111-4111-8111-111111111111';
  const storeId = 'store_food_404';
  const p1 = svc.generateUUIDv4();
  const p2 = svc.generateUUIDv4();

  outbox.enqueueOutboxOp({
    userId, storeId, entity: 'debts', action: 'addPayment', recordId: p1, coalesce: false,
    payload: { debtId: 'd-1', paymentUuid: p1, amount: 10000 }
  });
  outbox.enqueueOutboxOp({
    userId, storeId, entity: 'debts', action: 'addPayment', recordId: p2, coalesce: false,
    payload: { debtId: 'd-1', paymentUuid: p2, amount: 20000 }
  });

  const q = outbox.readOutboxQueue(userId);
  assert.strictEqual(q.length, 2, 'Two distinct payment operations must both stay in FIFO queue');
  assert.notStrictEqual(q[0].payload.paymentUuid, q[1].payload.paymentUuid);
});

testCase('1.5 isRetryableCloudError classifies network/JWT vs SQL/RLS rejections accurately', () => {
  assert.strictEqual(outbox.isRetryableCloudError(new Error('TypeError: Failed to fetch')), true);
  assert.strictEqual(outbox.isRetryableCloudError({ message: 'JWT expired', code: 'PGRST301' }), true);
  assert.strictEqual(outbox.isRetryableCloudError({ message: 'new row violates row-level security policy', code: '42501' }), false);
  assert.strictEqual(outbox.isRetryableCloudError({ message: 'duplicate key value', code: '23505' }), false);
});

// ── 2. PERSISTENT 5-SECOND UNDO DELETE ACROSS F5 / PWA CLOSE ────────────────
testCase('2.1 Pending Undo Delete persists across simulated F5 and restores countdown without pagehide auto-commit', () => {
  const userId = '11111111-1111-4111-8111-111111111111';
  const storeId = 'store_food_505';

  outbox.savePendingUndoDelete(userId, {
    undoId: 'u-1',
    userId,
    storeId,
    entityType: 'products',
    itemId: 'prod-undo-1',
    title: 'Mahsulot o‘chirilmoqda...',
    successMessage: 'Mahsulot muvaffaqiyatli o‘chirildi.',
    durationMs: 5000,
    remainingMs: 5000,
    savedAt: Date.now()
  });

  // Pagehide freeze simulation after 1.5s
  outbox.updatePendingUndoDelete(userId, 'u-1', { remainingMs: 3500 });

  // After F5: item still pending undo (NOT in confirmed outbox yet!)
  const restored = outbox.readPendingUndoDeletes(userId);
  assert.strictEqual(restored.length, 1);
  assert.strictEqual(restored[0].itemId, 'prod-undo-1');
  assert.strictEqual(restored[0].remainingMs, 3500);
  assert.strictEqual(outbox.readOutboxQueue(userId).length, 0, 'Unconfirmed undo must NOT push delete into outbox on pagehide');

  // If user cancels after F5 -> removed cleanly
  outbox.removePendingUndoDelete(userId, 'u-1');
  assert.strictEqual(outbox.readPendingUndoDeletes(userId).length, 0);
});

// ── 3. CLOUD DATA MAPPER ROUND-TRIPS ─────────────────────────────────────────
testCase('3.1 toDBProduct / fromDBProduct preserves metadata attributes (brand, imei, size, color, expiryDate, sku)', () => {
  const product = {
    id: 'prod-phone-1',
    name: 'iPhone 15 Pro',
    category: 'Smartfonlar',
    unit: 'dona',
    stock: 7,
    price: 14500000,
    costPrice: 12000000,
    storeType: 'phone',
    brand: 'Apple',
    model: 'A3101',
    storage: '256GB',
    ram: '8GB',
    color: 'Natural Titanium',
    imei: '354892019283745',
    warranty: '12 oy',
    barcode: '8800123456',
    sku: 'IP15P-256-NT'
  };

  const dbRow = svc.toDBProduct(product, 'store_1');
  assert.strictEqual(dbRow.metadata.imei, '354892019283745');
  assert.strictEqual(dbRow.metadata.storage, '256GB');
  assert.strictEqual(dbRow.barcode, '8800123456');

  const restored = svc.fromDBProduct(dbRow);
  assert.strictEqual(restored.brand, 'Apple');
  assert.strictEqual(restored.imei, '354892019283745');
  assert.strictEqual(restored.storage, '256GB');
  assert.strictEqual(restored.color, 'Natural Titanium');
  assert.strictEqual(restored.warranty, '12 oy');
  assert.strictEqual(restored.sku, 'IP15P-256-NT');
});

testCase('3.2 toDBSale / fromDBSale persists isReturned & status both with and without items', () => {
  const singleCancelledSale = {
    id: 's-ret-1',
    productId: 'p-1',
    product: 'Muddatli savdo SH-101',
    qty: 1,
    price: 1000000,
    total: 1000000,
    saleType: 'installment_contract',
    contractId: 'INS-101',
    isReturned: true,
    status: 'Bekor qilingan',
    note: 'Mijoz bekor qildi'
  };
  const dbRow = svc.toDBSale(singleCancelledSale, 'store_1');
  const restored = svc.fromDBSale(dbRow);
  assert.strictEqual(restored.isReturned, true);
  assert.strictEqual(restored.status, 'Bekor qilingan');
  assert.strictEqual(restored.note, 'Mijoz bekor qildi');

  const multiSale = {
    id: 's-multi-1',
    product: 'Non, Sut',
    qty: 3,
    price: 10000,
    total: 30000,
    items: [
      { productId: 'p1', productName: 'Non', qty: 2, price: 5000, total: 10000 },
      { productId: 'p2', productName: 'Sut', qty: 1, price: 20000, total: 20000 }
    ]
  };
  const restoredMulti = svc.fromDBSale(svc.toDBSale(multiSale, 'store_1'));
  assert.strictEqual(restoredMulti.items.length, 2);
  assert.strictEqual(restoredMulti.isReturned, undefined);
});

testCase('3.3 toDBInstallment / fromDBInstallment persists cancelReason, returnedToStock, cancelledAt & restoredAt', () => {
  const cancelledContract = {
    id: 'INS-500',
    contractNumber: 'SH-500',
    customerName: 'Otabek',
    totalAmount: 2000000,
    status: 'cancelled',
    notes: 'Original note',
    cancelReason: 'Mijoz qaytardi',
    returnedToStock: true,
    cancelledAt: '2026-11-29T10:00:00.000Z',
    cancelledByName: 'Ali'
  };

  const dbRow = svc.toDBInstallment(cancelledContract, 'store_1');
  assert.strictEqual(dbRow.note, 'Original note', 'Plain human-readable note column stays clean');
  const restored = svc.fromDBInstallment(dbRow);
  assert.strictEqual(restored.status, 'Bekor qilingan');
  assert.strictEqual(restored.notes, 'Original note');
  assert.strictEqual(restored.cancelReason, 'Mijoz qaytardi');
  assert.strictEqual(restored.returnedToStock, true);
  assert.strictEqual(restored.cancelledByName, 'Ali');
});

testCase('3.4 fromDBActivity maps Supabase activity rows to UI shape cleanly', () => {
  const mapped = svc.fromDBActivity({
    id: 'act-123',
    store_id: 'store_1',
    user_id: '11111111-1111-4111-8111-111111111111',
    user_name: 'Sardor',
    action: 'Savdo amalga oshirildi',
    detail: '50,000 so‘m',
    category: 'Savdo',
    time: '14:20',
    date: '29-noyabr 2026',
    timestamp_ms: 1795944000000
  });
  assert.strictEqual(mapped.id, 'act-123');
  assert.strictEqual(mapped.user, 'Sardor');
  assert.strictEqual(mapped.category, 'Savdo');
  assert.strictEqual(mapped.timestamp, 1795944000000);
});

// ── 4. SOURCE INVARIANTS ACROSS ALL FIXED MODULES ────────────────────────────
const readSrc = (rel) => fs.readFileSync(path.join(__dirname, rel), 'utf8');

testCase('4.1 StoreContext: no updatedTarget inside setState updaters; Promise-returning CRUD; activities hydrated & subscribed', () => {
  const code = readSrc('src/context/StoreContext.jsx');
  assert.ok(!code.includes('let updatedTarget = null;'), 'React 18 setState updater mutation bug must not exist');
  assert.ok(code.includes('reconcileEntityWithCloud'), 'Cloud reconciliation with outbox must exist');
  assert.ok(code.includes("applyCloudEntity('activities', cloud.activities"), 'Activities must be hydrated from Cloud');
  assert.ok(code.includes('hasValidCloudJwtSession'), 'JWT check must run before Cloud writes');
  assert.ok(code.includes('ensureStoreExistsBeforeWrite'), 'Store assurance must reject/retry cleanly instead of FK failure');
  assert.ok(code.includes('storesHydrated'), 'storesHydrated must be exposed for ProtectedRoute/RootRedirect');
  assert.ok(code.includes('const updateEmployeeRole = async'), 'updateEmployeeRole must persist asynchronously to Cloud');
});

testCase('4.2 ToastContext: NO pagehide/beforeunload auto-commit; resumes pending undo & surfaces cloud errors', () => {
  const code = readSrc('src/context/ToastContext.jsx');
  assert.ok(code.includes('freezeUndoRemaining'), 'pagehide must only freeze remaining countdown');
  assert.ok(!code.includes("addEventListener('pagehide', prev =>") && code.includes("window.addEventListener('pagehide', freezeUndoRemaining)"), 'pagehide listener must use freezeUndoRemaining');
  assert.ok(code.includes("window.addEventListener('savatchi_pending_undo_ready'"), 'ToastContext must restore Undo countdown after F5');
  assert.ok(code.includes("window.addEventListener('savatchi_cloud_event'"), 'ToastContext must listen to savatchi_cloud_event errors');
});

testCase('4.3 Hooks ordering fixed in Debts.jsx, DebtorsPage.jsx & Expenses.jsx', () => {
  const debtsCode = readSrc('src/pages/Debts.jsx');
  const firstHookDebts = debtsCode.indexOf('useState(');
  const earlyReturnDebts = debtsCode.indexOf('if (!isDebtsAllowed)');
  assert.ok(firstHookDebts > 0 && earlyReturnDebts > firstHookDebts, 'Debts.jsx hooks must execute BEFORE early return');

  const debtorsCode = readSrc('src/pages/DebtorsPage.jsx');
  const firstHookDebtors = debtorsCode.indexOf('useState(');
  const earlyReturnDebtors = debtorsCode.indexOf('if (!isDebtsAllowed)');
  assert.ok(firstHookDebtors > 0 && earlyReturnDebtors > firstHookDebtors, 'DebtorsPage.jsx hooks must execute BEFORE early return');

  const expensesCode = readSrc('src/pages/Expenses.jsx');
  assert.ok(!expensesCode.includes('useMemo(() => { setCurrentPage(1);'), 'Expenses.jsx must use useEffect for setCurrentPage(1)');
  assert.ok(expensesCode.includes('useEffect(() => { setCurrentPage(1); }'), 'Expenses.jsx page reset must use useEffect');
});

testCase('4.4 /store/seller/* pages wired cleanly to StoreContext (zero hardcoded mocks)', () => {
  const salesPage = readSrc('src/pages/SalesPage.jsx');
  assert.ok(!salesPage.includes("from '../data/products'"), 'SalesPage must not use hardcoded mock PRODUCTS');
  assert.ok(salesPage.includes('await addSale('), 'SalesPage checkout must await StoreContext.addSale');

  const invPage = readSrc('src/pages/InventoryPage.jsx');
  assert.ok(!invPage.includes("from '../data/products'"), 'InventoryPage must not use hardcoded mock PRODUCTS');
  assert.ok(invPage.includes('await addProduct(') && invPage.includes('await deleteProduct('), 'InventoryPage must use StoreContext CRUD');

  const debtorsPage = readSrc('src/pages/DebtorsPage.jsx');
  assert.ok(!debtorsPage.includes('Azizbek Rahimov'), 'DebtorsPage must not contain fake hardcoded debtors');
  assert.ok(debtorsPage.includes('await addDebt(') && debtorsPage.includes('await payDebt('), 'DebtorsPage must use StoreContext CRUD');
});

testCase('4.5 Auth, ProtectedRoute, App URL tab sync & PWA manifest invariants', () => {
  const authCode = readSrc('src/context/AuthContext.jsx');
  assert.ok(authCode.includes('isOfflineFallback: true'), 'Offline restored accounts must be tagged isOfflineFallback');
  assert.ok(authCode.includes("event === 'INITIAL_SESSION'"), 'onAuthStateChange must enforce !rememberMe on INITIAL_SESSION');

  const routeCode = readSrc('src/routes/ProtectedRoute.jsx');
  assert.ok(routeCode.includes('cancelAnimationFrame(raf2)'), 'ProtectedRoute must cancel both raf1 and raf2 on cleanup');
  assert.ok(routeCode.includes('storesHydrated === false'), 'ProtectedRoute must wait for cloud stores restoration');

  const appCode = readSrc('src/App.jsx');
  assert.ok(appCode.includes('useSearchParams'), 'DashboardLayout must sync activeTab with URL ?tab=');
  assert.ok(appCode.includes("if (!storesHydrated || !selectedStoreId || currentStore?.isInitialEmpty) return;"), 'DashboardLayout must not reset restricted tabs while store is hydrating');

  const html = readSrc('index.html');
  assert.ok(html.includes('manifest.webmanifest') && html.includes('theme-night') && html.includes('theme-twilight'), 'index.html must link PWA manifest & align theme pre-hydration script');
  assert.ok(fs.existsSync(path.join(__dirname, 'public/manifest.webmanifest')), 'public/manifest.webmanifest must exist');

  const mainCode = readSrc('src/main.jsx');
  assert.ok(mainCode.includes('RootErrorBoundary'), 'main.jsx must wrap App in ErrorBoundary');

  const sql = readSrc('supabase/migrations/20261130_atomic_pos_ops_and_public_orders.sql');
  assert.ok(sql.includes('pos_upsert_sale_with_stock_rpc') && sql.includes('create_public_storefront_order_rpc'), '20261130 migration must define atomic POS & public order RPCs');
});

testCase('4.6 StoreContext: Cloud reads & Realtime gated on valid JWT + verified store membership (no RLS [] wipe on F5)', () => {
  const code = readSrc('src/context/StoreContext.jsx');
  assert.ok(code.includes('const verifyStoreMembershipInCloud = useCallback('), 'verifyStoreMembershipInCloud helper must exist');
  assert.ok(code.includes("supabase.rpc('is_store_member'"), 'verifyStoreMembershipInCloud must verify membership via is_store_member RPC');
  assert.ok(code.includes('check_store_id: storeId'), 'is_store_member RPC must pass check_store_id argument name matching SQL signature');
  assert.ok(code.includes('String(data.session.user.id) === String(uid)'), 'hasValidCloudJwtSession must verify JWT user.id matches activeUserIdRef');
  assert.ok(code.includes('const hasJwt = await hasValidCloudJwtSession();') && code.includes('const storeVerified = await verifyStoreMembershipInCloud(sId);'), 'Data Isolation Effect must gate loadStoreData on hasJwt and storeVerified');
  assert.ok(code.includes('authUser?.isOfflineFallback'), 'Realtime & store restoration effects must skip offline fallback accounts');
  assert.ok(code.indexOf('if (!storeVerified)') < code.indexOf('const cloud = await loadStoreData(sId);'), 'storeVerified check must execute BEFORE loadStoreData(sId)');
});

testCase('4.7 SettingsModal single source (updateStoreName), scoped Expense types, PWA SW & Back/Forward tab ref', () => {
  const storeCode = readSrc('src/context/StoreContext.jsx');
  assert.ok(storeCode.includes('const updateStoreName = useCallback(async'), 'StoreContext must implement updateStoreName');
  assert.ok(storeCode.includes('updateStoreName,'), 'StoreContext must expose updateStoreName');

  const settingsCode = readSrc('src/components/SettingsModal.jsx');
  assert.ok(settingsCode.includes('currentStore?.name || user.storeName'), 'SettingsModal must prioritize currentStore.name as source of truth');
  assert.ok(settingsCode.includes('await updateStoreName(trimmedStoreName'), 'SettingsModal must update store name via StoreContext.updateStoreName');

  const expensesCode = readSrc('src/pages/Expenses.jsx');
  assert.ok(expensesCode.includes('getExpenseTypesStorageKey'), 'Expenses.jsx must scope expenseTypes per userId & storeId');
  assert.ok(expensesCode.includes('loadScopedExpenseTypes'), 'Expenses.jsx must reload scoped expenseTypes across store switches');

  const appCode = readSrc('src/App.jsx');
  assert.ok(appCode.includes('didInitUrlSyncRef'), 'App.jsx must use mount-scoped ref for Back/Forward tab sync instead of global window flag');

  const swCode = readSrc('public/sw.js');
  assert.ok(swCode.includes("req.mode === 'navigate'") && swCode.includes('url.origin !== self.location.origin'), 'public/sw.js must use network-first navigation and skip Supabase/cross-origin requests');

  const mainCode = readSrc('src/main.jsx');
  assert.ok(mainCode.includes("navigator.serviceWorker.register('/sw.js')"), 'main.jsx must register /sw.js in production');
});

testCase('4.8 Storefront Order ID UUID collision safety, async error handling & public RPC server price check', () => {
  const seen = new Set();
  for (let i = 0; i < 500; i++) {
    const id = `ORD-${svc.generateUUIDv4()}`;
    assert.ok(/^ORD-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id), `Generated order ID must be UUIDv4-based: ${id}`);
    assert.ok(!seen.has(id), 'Order IDs must never collide across 500 generations');
    seen.add(id);
  }

  const cartCode = readSrc('src/context/CartContext.jsx');
  assert.ok(!cartCode.includes('Math.floor(1000 + Math.random() * 9000)'), 'CartContext must NOT use 4-digit random ORD-1000..9999 IDs');
  assert.ok(cartCode.includes('generateStorefrontOrderId') && cartCode.includes('generateUUIDv4'), 'CartContext must use UUID-based generateStorefrontOrderId');
  assert.ok(cartCode.includes('const createOrder = async'), 'CartContext.createOrder must be async to await server validation');
  assert.ok(cartCode.includes('await createPublicStorefrontOrder('), 'CartContext.createOrder must await Cloud RPC before clearing cart or showing success');

  const checkoutCode = readSrc('src/components/CheckoutModal.jsx');
  assert.ok(checkoutCode.includes('await createOrder(formData)'), 'CheckoutModal must await createOrder before setting isSuccess');
  assert.ok(checkoutCode.includes('setIsSuccess(false)') && checkoutCode.includes('submitError'), 'CheckoutModal must surface error instead of showing success when save fails');

  const svcCode = readSrc('src/services/supabaseDataService.js');
  assert.ok(svcCode.includes('crypto.getRandomValues'), 'generateUUIDv4 must use crypto.getRandomValues as cryptographic fallback');
  assert.ok(svcCode.includes('!res?.data?.ok'), 'createPublicStorefrontOrder must reject when RPC does not return ok: true');

  const sql = readSrc('supabase/migrations/20261130_atomic_pos_ops_and_public_orders.sql');
  assert.ok(!sql.includes('ON CONFLICT (store_id, id) DO NOTHING'), 'create_public_storefront_order_rpc must NOT silently swallow conflicts with DO NOTHING');
  assert.ok(sql.includes('FROM public.products') && sql.includes('WHERE store_id = p_store_id AND id = v_prod_id'), 'create_public_storefront_order_rpc must compute prices from store-scoped public.products');
  assert.ok(sql.includes('RETURNING id INTO v_inserted_id'), 'create_public_storefront_order_rpc must verify actual INSERT before returning ok: true');
});

console.log('\n===================================================================');
console.log(`NATIJA: ${passed} PASSED, ${failed} FAILED (Jami: ${passed + failed})`);
console.log('===================================================================');
if (failed > 0) process.exit(1);
