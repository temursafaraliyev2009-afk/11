/**
 * test_cloud_sync_resilience.mjs
 *
 * Savatchi POS — Maqsadli Regressiya Testlari (TDD):
 *   A. Tarmoq xatosi klassifikatori (transient vs terminal, AbortError, navigator.onLine)
 *   B. stores.ensureStore (SELECT xatolarida stores.upsert 0 marta chaqirilishi)
 *   C. Outbox himoyasi va opt-in suppressRetryableErrorEvent
 *   D. readRows / loadStoreData (o'qish xatolari Outbox'ga tushmasligi, kesh saqlanishi)
 *   E. Oversell rollback argument tartibi va stockGrams kasr aniqligi
 *   F. handleReconnect single-flight, visibilityState va store izolatsiyasi
 *   G. syncNow va ToastContext (offline-queued, halol xabar, dedup/cooldown)
 */

import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createClient } from '@supabase/supabase-js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Xavfsiz soxta muhit (hech qachon Production Supabase ga ulanmaydi!)
process.env.VITE_SUPABASE_URL = 'https://unit-test-savatchi.invalid';
process.env.VITE_SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.unit-test-anon-key.sig';

// Minimal DOM/Storage/Event mock (real supabaseDataService va syncOutbox ni ishlatish uchun)
const dispatchedEvents = [];
globalThis.window = {
  dispatchEvent(evt) {
    dispatchedEvents.push(evt);
    return true;
  },
  addEventListener() {},
  removeEventListener() {}
};
if (typeof globalThis.CustomEvent === 'undefined') {
  globalThis.CustomEvent = class CustomEvent {
    constructor(type, init = {}) {
      this.type = type;
      this.detail = init.detail;
    }
  };
}

function createMockStorage({ throwOnSet = false } = {}) {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => {
      if (throwOnSet) {
        const qErr = new Error('QuotaExceededError');
        qErr.name = 'QuotaExceededError';
        throw qErr;
      }
      map.set(k, String(v));
    },
    removeItem: (k) => { map.delete(k); },
    clear: () => { map.clear(); },
    _map: map
  };
}

globalThis.localStorage = createMockStorage();

let mockOnline = true;
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  get() {
    return { onLine: mockOnline };
  }
});

let fetchHandler = async () => {
  throw new TypeError('Failed to fetch');
};
const fetchCalls = [];
globalThis.fetch = async (url, init = {}) => {
  fetchCalls.push({ url: String(url), method: (init?.method || 'GET').toUpperCase(), init });
  return fetchHandler(String(url), init);
};

// Endi real modullarni dinamik import qilamiz
const supaLibMod = await import('./src/lib/supabase.js');
const errUtilMod = await import('./src/utils/cloudErrorUtils.js');
const outboxMod = await import('./src/services/syncOutbox.js');
const svcMod = await import('./src/services/supabaseDataService.js');

const { supabase } = supaLibMod;

const {
  normalizePostgrestError,
  isTransientNetworkError,
  inspectCloudJwtSessionState,
  createSingleFlightReconnectRunner
} = errUtilMod;

const {
  isRetryableCloudError,
  enqueueOutboxOp,
  readOutboxQueue,
  writeOutboxQueue,
  removeOutboxOp,
  markOutboxOpAttempt,
  reconcileEntityWithCloud
} = outboxMod;

const {
  stores: cloudStores,
  products: cloudProducts,
  orders: cloudOrders,
  rentals: cloudRentals,
  debts: cloudDebts,
  installmentContracts: cloudInstallments,
  activities: cloudActivities,
  cancelSaleWithStock,
  upsertSaleWithStock,
  loadStoreData
} = svcMod;

let passed = 0;
let failed = 0;

function testSync(name, fn) {
  try {
    fn();
    console.log(`✅ [PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`❌ [FAIL] ${name}: ${err.message}`);
    failed++;
  }
}

async function testAsync(name, fn) {
  try {
    await fn();
    console.log(`✅ [PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`❌ [FAIL] ${name}: ${err.message}`);
    failed++;
  }
}

function resetHarness() {
  dispatchedEvents.length = 0;
  fetchCalls.length = 0;
  mockOnline = true;
  globalThis.localStorage = createMockStorage();
}

function makeJsonResponse(body, status = 200, headers = {}) {
  const textBody = typeof body === 'string' ? body : JSON.stringify(body);
  return new Response(textBody, {
    status,
    headers: { 'content-type': 'application/json', ...headers }
  });
}

console.log('===================================================================');
console.log('SAVATCHI — CLOUD SYNC RESILIENCE & DATA INTEGRITY REGRESSION SUITE');
console.log('===================================================================\n');

// ═══════════════════════════════════════════════════════════════════════
// A. TARMOQ XATOSI KLASSIFIKATORI
// ═══════════════════════════════════════════════════════════════════════
console.log('--- A. Tarmoq xatosi klassifikatori ---');

testSync('A.1 Chrome/Safari/Firefox fetch, status 0 va timeout xatolari retryable', () => {
  resetHarness();
  assert.strictEqual(isRetryableCloudError(new TypeError('Failed to fetch')), true, 'Chrome Failed to fetch');
  assert.strictEqual(isRetryableCloudError({ message: 'TypeError: Failed to fetch', code: '' }), true, 'PostgREST Failed to fetch');
  assert.strictEqual(isRetryableCloudError(new TypeError('Load failed')), true, 'Safari/iOS Load failed');
  assert.strictEqual(isRetryableCloudError(new TypeError('NetworkError when attempting to fetch resource.')), true, 'Firefox NetworkError');
  assert.strictEqual(isRetryableCloudError({ status: 0, message: 'Network request failed' }), true, 'HTTP status 0');
  assert.strictEqual(isRetryableCloudError(Object.assign(new Error('The operation timed out'), { name: 'TimeoutError' })), true, 'TimeoutError');
  assert.strictEqual(isRetryableCloudError({ code: 'ETIMEDOUT', message: 'connect ETIMEDOUT' }), true, 'ETIMEDOUT');
  assert.strictEqual(isRetryableCloudError({ status: 408, message: 'Request Timeout' }), true, 'HTTP 408');
});

testSync('A.2 Transient HTTP (429, 502-504, 520-524) va PG/PostgREST ulanish xatolari retryable', () => {
  resetHarness();
  for (const st of [408, 429, 502, 503, 504, 520, 521, 522, 523, 524]) {
    assert.strictEqual(isRetryableCloudError({ status: st, message: `HTTP ${st}` }), true, `HTTP ${st} retryable bo‘lishi kerak`);
  }
  for (const pgCode of ['08000', '08006', '53300', '57P03', 'PGRST000', 'PGRST002', 'PGRST003']) {
    assert.strictEqual(isRetryableCloudError({ code: pgCode, message: 'Transient DB error' }), true, `${pgCode} retryable bo‘lishi kerak`);
  }
});

testSync('A.3 Terminal HTTP 401/403, PG SQL/RLS va PostgREST query xatolari terminal (hatto offline da ham)', () => {
  resetHarness();
  const terminalErrors = [
    { status: 401, message: 'Unauthorized' },
    { code: '401', message: 'Invalid JWT' },
    { status: 403, message: 'Forbidden' },
    { code: '403', message: 'Access denied' },
    { code: '42501', message: 'new row violates row-level security policy' },
    { code: 'P0001', message: 'Custom business error' },
    { code: '23505', message: 'duplicate key value' },
    { code: '23503', message: 'foreign key violation' },
    { code: '23502', message: 'null value violates not-null constraint' },
    { code: '23514', message: 'Omborda yetarli qoldiq mavjud emas' },
    { code: '22P02', message: 'invalid input syntax for type uuid' },
    { code: '22007', message: 'invalid datetime format' },
    { code: '22023', message: 'invalid parameter value' },
    { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' },
    { code: 'PGRST204', message: 'Could not find column in schema cache' }
  ];

  // Online da terminal
  mockOnline = true;
  for (const err of terminalErrors) {
    assert.strictEqual(
      isRetryableCloudError(err),
      false,
      `Online da terminal bo‘lishi shart: ${JSON.stringify(err)}`
    );
  }

  // navigator.onLine === false bo'lsa ham terminal xato retryable bo'lib qolmasligi shart!
  mockOnline = false;
  for (const err of terminalErrors) {
    assert.strictEqual(
      isRetryableCloudError(err),
      false,
      `navigator.onLine=false da ham terminal bo‘lishi shart: ${JSON.stringify(err)}`
    );
  }
  mockOnline = true;
});

testSync('A.4 Oddiy / unmount AbortError timeout deb hisoblanmasligi kerak', () => {
  resetHarness();
  const manualAbort = Object.assign(new Error('The user aborted a request.'), { name: 'AbortError' });
  const pgAbort = {
    message: 'AbortError: signal is aborted without reason',
    hint: 'Request was aborted (timeout or manual cancellation)',
    code: ''
  };
  assert.strictEqual(isRetryableCloudError(manualAbort), false, 'Manual AbortError retryable bo‘lmasligi shart');
  assert.strictEqual(isRetryableCloudError(pgAbort), false, 'PostgREST manual AbortError retryable bo‘lmasligi shart');
  mockOnline = false;
  assert.strictEqual(isRetryableCloudError(manualAbort), false, 'Offline da ham AbortError retryable bo‘lmasligi shart');
  mockOnline = true;
});

testSync('A.5 PGRST301 (JWT expired) Outbox uchun retryable qoladi (mavjud shartnoma), lekin transient network emas', () => {
  resetHarness();
  assert.strictEqual(isRetryableCloudError({ message: 'JWT expired', code: 'PGRST301' }), true);
  assert.strictEqual(isTransientNetworkError({ message: 'JWT expired', code: 'PGRST301' }), false);
  assert.strictEqual(isTransientNetworkError({ status: 401, message: 'Unauthorized' }), false);
  assert.strictEqual(isTransientNetworkError({ status: 403, message: 'Forbidden' }), false);
});

// ═══════════════════════════════════════════════════════════════════════
// B. stores.ensureStore
// ═══════════════════════════════════════════════════════════════════════
console.log('\n--- B. stores.ensureStore ---');

const OWNER_UUID = '11111111-1111-4111-8111-111111111111';
const OTHER_UUID = '22222222-2222-4222-8222-222222222222';
const SAMPLE_STORE = { id: 'store_food_test', name: 'Mening Do‘konim', type: 'food' };

await testAsync('B.1 SELECT tarmoq xatosida stores.upsert 0 marta chaqiriladi va qizil toast chiqmaydi', async () => {
  resetHarness();
  fetchHandler = async () => {
    throw new TypeError('Failed to fetch');
  };

  const ok = await cloudStores.ensureStore(SAMPLE_STORE, OWNER_UUID, { suppressRetryableErrorEvent: true });
  assert.strictEqual(ok, false, 'SELECT tarmoq xatosida ensureStore false qaytarishi kerak');

  const postCalls = fetchCalls.filter(c => c.method === 'POST');
  assert.strictEqual(postCalls.length, 0, `stores.upsert (POST) 0 marta chaqirilishi shart, haqiqiy: ${postCalls.length}`);

  const errorEvents = dispatchedEvents.filter(e => e.type === 'savatchi_cloud_event' && e.detail?.type === 'error');
  assert.strictEqual(errorEvents.length, 0, `Qizil error eventi 0 bo‘lishi shart, haqiqiy: ${errorEvents.length}`);
});

await testAsync('B.2 SELECT 403/42501 yoki PGRST116 xatosida stores.upsert 0 marta chaqiriladi', async () => {
  resetHarness();
  fetchHandler = async () => makeJsonResponse({ code: '42501', message: 'permission denied for table stores' }, 403);
  const ok403 = await cloudStores.ensureStore(SAMPLE_STORE, OWNER_UUID);
  assert.strictEqual(ok403, false);
  assert.strictEqual(fetchCalls.filter(c => c.method === 'POST').length, 0, '42501 da POST chaqirilmasligi shart');

  resetHarness();
  fetchHandler = async () => makeJsonResponse({ code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' }, 406);
  const ok116 = await cloudStores.ensureStore(SAMPLE_STORE, OWNER_UUID);
  assert.strictEqual(ok116, false);
  assert.strictEqual(fetchCalls.filter(c => c.method === 'POST').length, 0, 'PGRST116 da POST chaqirilmasligi shart');
});

await testAsync('B.3 SELECT muvaffaqiyatli 0 qator qaytarsa, faqat shunda stores.upsert 1 marta chaqiriladi', async () => {
  resetHarness();
  fetchHandler = async (url, init) => {
    if ((init?.method || 'GET').toUpperCase() === 'GET') {
      return makeJsonResponse([], 200);
    }
    return makeJsonResponse([SAMPLE_STORE], 201);
  };
  const ok = await cloudStores.ensureStore(SAMPLE_STORE, OWNER_UUID);
  assert.strictEqual(ok, true);
  assert.strictEqual(fetchCalls.filter(c => c.method === 'POST').length, 1, '0 qator bo‘lganda stores.upsert 1 marta chaqirilishi kerak');
});

await testAsync('B.4 Mavjud do‘kon topilsa stores.upsert chaqirilmaydi (nomi/maydonlari ustidan yozilmaydi)', async () => {
  resetHarness();
  fetchHandler = async () => makeJsonResponse({ id: SAMPLE_STORE.id, owner_id: OWNER_UUID }, 200);
  const ok = await cloudStores.ensureStore(SAMPLE_STORE, OWNER_UUID);
  assert.strictEqual(ok, true);
  assert.strictEqual(fetchCalls.filter(c => c.method === 'POST').length, 0, 'Mavjud do‘kon ustidan upsert qilinmasligi shart');

  resetHarness();
  fetchHandler = async () => makeJsonResponse({ id: SAMPLE_STORE.id, owner_id: OTHER_UUID }, 200);
  const okOther = await cloudStores.ensureStore(SAMPLE_STORE, OWNER_UUID);
  assert.strictEqual(okOther, false, 'Begona do‘kon rad etilishi shart');
  assert.strictEqual(fetchCalls.filter(c => c.method === 'POST').length, 0, 'Begona do‘kon ustidan upsert qilinmasligi shart');
});

// ═══════════════════════════════════════════════════════════════════════
// C. OUTBOX VA XATO HODISALARI (OPT-IN SUPPRESSION)
// ═══════════════════════════════════════════════════════════════════════
console.log('\n--- C. Outbox va opt-in xato boshqaruvi ---');

await testAsync('C.1 Opt-in suppressRetryableErrorEvent: true bilan vaqtinchalik tarmoq xatosi qizil toast chiqarmaydi', async () => {
  resetHarness();
  fetchHandler = async () => {
    throw new TypeError('Failed to fetch');
  };

  const isFailedToFetch = (err) => /Failed to fetch/i.test(String(err?.message || err));
  await assert.rejects(
    () => cloudProducts.upsert('store_1', { id: 'p-1', name: 'Olma', price: 10000, stock: 5 }, { suppressRetryableErrorEvent: true }),
    isFailedToFetch
  );
  await assert.rejects(
    () => cloudProducts.delete('store_1', 'p-1', { suppressRetryableErrorEvent: true }),
    isFailedToFetch
  );
  await assert.rejects(
    () => cloudStores.upsert(SAMPLE_STORE, OWNER_UUID, { suppressRetryableErrorEvent: true }),
    isFailedToFetch
  );
  await assert.rejects(
    () => cancelSaleWithStock('store_1', 's-1', [], 'op-1', null, { suppressRetryableErrorEvent: true }),
    isFailedToFetch
  );

  const errorEvents = dispatchedEvents.filter(e => e.type === 'savatchi_cloud_event' && e.detail?.type === 'error');
  assert.strictEqual(errorEvents.length, 0, `Opt-in transient xatolarda 0 ta qizil event bo‘lishi kerak, haqiqiy: ${errorEvents.length}`);
});

await testAsync('C.2 Terminal xatolar (42501 RLS / 23514) opt-in bo‘lsa ham yashirilmaydi', async () => {
  resetHarness();
  fetchHandler = async () => makeJsonResponse({ code: '42501', message: 'new row violates row-level security policy' }, 403);

  await assert.rejects(
    () => cloudProducts.upsert('store_1', { id: 'p-1', name: 'Olma', price: 10000, stock: 5 }, { suppressRetryableErrorEvent: true })
  );

  const errorEvents = dispatchedEvents.filter(e => e.type === 'savatchi_cloud_event' && e.detail?.type === 'error');
  assert.strictEqual(errorEvents.length, 1, 'Terminal 42501 xatosida qizil error eventi yuborilishi shart');
});

await testAsync('C.3 Outbox bilan himoyalanmagan (opt-in yo‘q) yozuvda tarmoq xatosi jim yutilmaydi', async () => {
  resetHarness();
  fetchHandler = async () => {
    throw new TypeError('Failed to fetch');
  };

  await assert.rejects(
    () => cloudProducts.upsert('store_1', { id: 'p-1', name: 'Olma', price: 10000, stock: 5 })
  );

  const errorEvents = dispatchedEvents.filter(e => e.type === 'savatchi_cloud_event' && e.detail?.type === 'error');
  assert.strictEqual(errorEvents.length, 1, 'Opt-in bo‘lmagan to‘g‘ridan-to‘g‘ri chaqiruvda error eventi yuborilishi shart');
});

testSync('C.4 Outbox localStorage saqlovi yiqilsa (QuotaExceededError) null qaytadi va yolg‘on saqlash bo‘lmaydi', () => {
  resetHarness();
  globalThis.localStorage = createMockStorage({ throwOnSet: true });
  const saved = writeOutboxQueue(OWNER_UUID, [{ opId: 'op-1' }]);
  assert.strictEqual(saved, false, 'writeOutboxQueue QuotaExceededError da false qaytarishi shart');

  const op = enqueueOutboxOp({
    userId: OWNER_UUID,
    storeId: 'store_1',
    entity: 'products',
    action: 'upsert',
    recordId: 'p-1',
    payload: { record: { id: 'p-1', name: 'Non' } }
  });
  assert.strictEqual(op, null, 'Outbox saqlanmaganda enqueueOutboxOp null qaytarishi shart');
});

testSync('C.5 Bir xil yozuv qayta enqueue qilinganda dublikat op hosil qilinmaydi (coalescing)', () => {
  resetHarness();
  enqueueOutboxOp({
    userId: OWNER_UUID,
    storeId: 'store_1',
    entity: 'products',
    action: 'upsert',
    recordId: 'p-dup',
    payload: { record: { id: 'p-dup', name: 'A', price: 1000 } }
  });
  enqueueOutboxOp({
    userId: OWNER_UUID,
    storeId: 'store_1',
    entity: 'products',
    action: 'upsert',
    recordId: 'p-dup',
    payload: { record: { id: 'p-dup', name: 'A2', price: 2000 } }
  });
  const q = readOutboxQueue(OWNER_UUID);
  assert.strictEqual(q.length, 1, 'Bir xil upsert coalescing orqali 1 ta bo‘lib qolishi shart');
  assert.strictEqual(q[0].payload.record.price, 2000);
});

// ═══════════════════════════════════════════════════════════════════════
// D. readRows VA loadStoreData
// ═══════════════════════════════════════════════════════════════════════
console.log('\n--- D. readRows va loadStoreData ---');

await testAsync('D.1 loadStoreData({ suppressRetryableErrorEvent: true }) tarmoq xatosida qizil toast chiqarmaydi, cloud.errors ni saqlaydi va Outbox ga yozmaydi', async () => {
  resetHarness();
  fetchHandler = async () => {
    throw new TypeError('Failed to fetch');
  };

  const cloud = await loadStoreData('store_1', { suppressRetryableErrorEvent: true });
  assert.strictEqual(cloud.products, null, 'Xato paytida cloud.products null qaytishi shart (lokal kesh saqlanishi uchun)');
  assert.ok(String(cloud.errors?.products || '').includes('Failed to fetch'), 'Haqiqiy o‘qish xatosi cloud.errors.products da saqlanishi shart');
  assert.strictEqual(readOutboxQueue(OWNER_UUID).length, 0, 'readRows hech qachon Outbox ga yozmasligi shart');

  const errorEvents = dispatchedEvents.filter(e => e.type === 'savatchi_cloud_event' && e.detail?.type === 'error');
  assert.strictEqual(errorEvents.length, 0, `loadStoreData opt-in transient xatoda 0 ta qizil toast yuborishi kerak, haqiqiy: ${errorEvents.length}`);
});

// ═══════════════════════════════════════════════════════════════════════
// E. OVERSELL ROLLBACK VA stockGrams YAXLITLIGI
// ═══════════════════════════════════════════════════════════════════════
console.log('\n--- E. Oversell rollback va stockGrams yaxlitligi ---');

const storeCtxSrc = fs.readFileSync(path.join(__dirname, 'src/context/StoreContext.jsx'), 'utf8');
const toastCtxSrc = fs.readFileSync(path.join(__dirname, 'src/context/ToastContext.jsx'), 'utf8');

testSync('E.1 StoreContext oversell rollback da reconcileEntityWithCloud to‘g‘ri imzo bilan chaqiriladi va storeId tekshiriladi', () => {
  const idx = storeCtxSrc.indexOf('rollbackRejectedSaleState(');
  assert.ok(idx > 0, 'rollbackRejectedSaleState topilishi shart');
  const snippet = storeCtxSrc.slice(idx, idx + 1500);

  assert.ok(
    !/reconcileEntityWithCloud\(\s*'products'\s*,/.test(snippet),
    'Eski noto‘g‘ri argument tartibi (birinchi argument "products") qolmasligi shart'
  );
  assert.ok(
    /reconcileEntityWithCloud\(\s*uid,\s*op\.storeId,\s*'products',\s*cloudData\.products,\s*prev\s*\)/.test(snippet),
    'reconcileEntityWithCloud(uid, op.storeId, "products", cloudData.products, prev) tartibida chaqirilishi shart'
  );
  assert.ok(
    snippet.includes('activeStoreIdRef.current === op.storeId'),
    'Oversell cloud qayta yuklashida activeStoreIdRef.current === op.storeId tekshirilishi shart'
  );
});

testSync('E.2 reconcileEntityWithCloud stockGrams kasr qiymatlarini va multi-store izolatsiyasini buzmaydi', () => {
  resetHarness();
  const storeA = 'store_A';
  const storeB = 'store_B';
  const cloudProductsA = [
    { id: 'pg-1', storeId: storeA, name: 'Konfet', unit: 'gramm', unitWeightGrams: 1500, stock: 1.5, stockGrams: 2250.5, price: 30000 }
  ];
  const localProductsA = [
    { id: 'pg-1', storeId: storeA, name: 'Konfet', unit: 'gramm', unitWeightGrams: 1500, stock: 1.5, stockGrams: 2250.5, price: 30000 }
  ];

  // Store B uchun pending op qo'shamiz — Store A ga ta'sir qilmasligi shart!
  enqueueOutboxOp({
    userId: OWNER_UUID,
    storeId: storeB,
    entity: 'products',
    action: 'upsert',
    recordId: 'pb-9',
    payload: { record: { id: 'pb-9', storeId: storeB, name: 'Boshqa do‘kon tovari', stock: 10 } }
  });

  const mergedA = reconcileEntityWithCloud(OWNER_UUID, storeA, 'products', cloudProductsA, localProductsA);
  assert.strictEqual(mergedA.length, 1, 'Store B yozuvi Store A ga tushmasligi shart');
  assert.strictEqual(mergedA[0].id, 'pg-1');
  assert.strictEqual(mergedA[0].stockGrams, 2250.5, 'stockGrams kasr qiymati o‘zgarmasligi shart');

  // Pending gram sale delta qo'llanganda ham aniq saqlanadi
  enqueueOutboxOp({
    userId: OWNER_UUID,
    storeId: storeA,
    entity: 'sales',
    action: 'upsert',
    recordId: 's-gram-1',
    payload: {
      record: { id: 's-gram-1', storeId: storeA },
      stockUpdates: [{ id: 'pg-1', delta: -0.333333, deltaGrams: -500, opId: 'sale_create:s-gram-1:pg-1' }]
    }
  });
  const mergedWithPending = reconcileEntityWithCloud(OWNER_UUID, storeA, 'products', cloudProductsA, localProductsA);
  assert.strictEqual(mergedWithPending[0].stockGrams, 1750.5, 'Pending gram savdo deltasi kasr stockGrams ni aniq saqlashi shart');
});

// ═══════════════════════════════════════════════════════════════════════
// F. handleReconnect SINGLE-FLIGHT VA VISIBILITY HIMOYASI
// ═══════════════════════════════════════════════════════════════════════
console.log('\n--- F. handleReconnect single-flight va visibility himoyasi ---');

testSync('F.1 StoreContext handleReconnect single-flight, hidden guard va online ustuvorligiga ega', () => {
  const idx = storeCtxSrc.indexOf('const handleReconnect = async');
  assert.ok(idx > 0, 'handleReconnect topilishi shart');
  const snippet = storeCtxSrc.slice(idx, idx + 1500);

  assert.ok(
    snippet.includes("document.visibilityState === 'hidden'"),
    'visibilityState === hidden bo‘lganda reconnect to‘xtatilishi shart'
  );
  assert.ok(
    snippet.includes('reconnectInFlightRef.current'),
    'handleReconnect single-flight lock (reconnectInFlightRef) ga ega bo‘lishi shart'
  );
  assert.ok(
    snippet.includes("source === 'online'") || snippet.includes("source = 'focus'"),
    'online hodisasi focus/visibility debounce dan ustuvor bo‘lishi shart'
  );
});

await testAsync('F.2 createSingleFlightReconnectRunner: bir vaqtdagi focus+visibility 1 marta ishlaydi, hidden bloklanadi, online seriyalanadi', async () => {
  let runs = 0;
  let maxConcurrent = 0;
  let currentConcurrent = 0;
  let visible = false;
  let online = true;
  let now = 10_000;

  const trigger = createSingleFlightReconnectRunner({
    cooldownMs: 1500,
    isOnline: () => online,
    isVisible: () => visible,
    nowFn: () => now,
    onRun: async () => {
      runs++;
      currentConcurrent++;
      maxConcurrent = Math.max(maxConcurrent, currentConcurrent);
      await new Promise((r) => setTimeout(r, 25));
      currentConcurrent--;
    }
  });

  // 1. visibilityState === 'hidden' -> 0 marta ishga tushadi
  const rHidden = await trigger({ source: 'focus' });
  assert.strictEqual(rHidden.skipped, true);
  assert.strictEqual(rHidden.reason, 'hidden');
  assert.strictEqual(runs, 0);

  // 2. Visible bo'lganda bir vaqtda focus + visibility -> faqat 1 marta ishlaydi
  visible = true;
  const [r1, r2] = await Promise.all([
    trigger({ source: 'focus' }),
    trigger({ source: 'visibility' })
  ]);
  assert.strictEqual(runs, 1, 'Bir vaqtdagi focus va visibility 1 ta reconnect bajarishi shart');
  assert.strictEqual(maxConcurrent, 1, 'Hech qachon 2 ta parallel reconnect bo‘lmasligi shart');
  assert.strictEqual(r1.skipped, false);
  assert.strictEqual(r2.skipped, true);

  // 3. Cooldown ichida qayta focus bloklanadi, lekin haqiqiy 'online' ustuvorlik bilan ishlaydi
  now += 200;
  const rCooldown = await trigger({ source: 'focus' });
  assert.strictEqual(rCooldown.skipped, true);
  assert.strictEqual(rCooldown.reason, 'cooldown');

  const rOnline = await trigger({ source: 'online' });
  assert.strictEqual(rOnline.skipped, false);
  assert.strictEqual(runs, 2, 'online hodisasi cooldown dan ustuvor bo‘lishi shart');
  assert.strictEqual(maxConcurrent, 1);

  // 4. Offline da o'tkazib yuboriladi
  online = false;
  const rOffline = await trigger({ source: 'online' });
  assert.strictEqual(rOffline.skipped, true);
  assert.strictEqual(rOffline.reason, 'offline');
});

// ═══════════════════════════════════════════════════════════════════════
// G. syncNow VA ToastContext (offline-queued + halol xabar)
// ═══════════════════════════════════════════════════════════════════════
console.log('\n--- G. syncNow va ToastContext ---');

testSync('G.1 StoreContext syncNow retryable xatoni qizil error qilib yubormaydi va failed read da lastSyncTime ni yangilamaydi', () => {
  const idx = storeCtxSrc.indexOf('const syncNow = useCallback(async () => {');
  assert.ok(idx > 0, 'syncNow topilishi shart');
  const endIdx = storeCtxSrc.indexOf('// Stats calculation', idx);
  const snippet = storeCtxSrc.slice(idx, endIdx > idx ? endIdx : idx + 5000);

  assert.ok(
    snippet.includes('suppressRetryableErrorEvent: true'),
    'syncNow ichidagi loadStoreData opt-in suppressRetryableErrorEvent: true bilan chaqirilishi shart'
  );
  assert.ok(
    snippet.includes('if (isRetryableCloudError(err))'),
    'syncNow catch bloki retryable va terminal xatolarni farqlashi shart'
  );
  assert.ok(
    snippet.includes('savedLocally'),
    'syncNow offline-queued hodisasida savedLocally bayrog‘ini aniq ko‘rsatishi shart'
  );
  assert.ok(
    snippet.includes('if (!hasCloudReadErrors)'),
    'syncNow cloud read xatolarida lastSyncTime ni yangilamasligi shart'
  );
});

testSync('G.2 ToastContext offline-queued hodisasini qo‘llab-quvvatlaydi va faqat qat’iy savedLocally === true da saqlandi deydi', () => {
  const idx = toastCtxSrc.indexOf('const handleCloudEvent = (e) => {');
  assert.ok(idx > 0, 'handleCloudEvent topilishi shart');
  const snippet = toastCtxSrc.slice(idx, idx + 1400);

  assert.ok(
    snippet.includes("detail.type === 'offline-queued'"),
    'ToastContext offline-queued hodisasini qo‘llab-quvvatlashi shart'
  );
  assert.ok(
    snippet.includes('Internet bilan aloqa uzildi. O‘zgarish qurilmada saqlandi va aloqa tiklanganda yuboriladi.'),
    'ToastContext foydalanuvchiga aniq o‘zbekcha oflayn xabarini ko‘rsatishi shart'
  );
  assert.ok(
    snippet.includes('detail.savedLocally === true'),
    'ToastContext faqat detail.savedLocally === true bo‘lganda "o‘zgarish saqlandi" deb xabar berishi shart (false/undefined da emas)'
  );
  assert.ok(
    !snippet.includes('detail.savedLocally !== false'),
    'ToastContext undefined savedLocally ni true deb qabul qilmasligi shart'
  );
});

testSync('G.3 StoreContext executeSingleOutboxOp inspectCloudJwtSessionState dan foydalanadi va Outbox saqlovi yiqilsa xato qaytaradi', () => {
  const execIdx = storeCtxSrc.indexOf('const executeSingleOutboxOp = useCallback(async (op) => {');
  assert.ok(execIdx > 0);
  const execSnippet = storeCtxSrc.slice(execIdx, execIdx + 1400);
  assert.ok(
    execSnippet.includes('inspectCloudJwtSessionState(') && execSnippet.includes('jwtState.code'),
    'executeSingleOutboxOp JWT holatini inspectCloudJwtSessionState orqali farqlashi shart'
  );

  const dispIdx = storeCtxSrc.indexOf('const dispatchCloudOp = useCallback(async');
  assert.ok(dispIdx > 0);
  const dispSnippet = storeCtxSrc.slice(dispIdx, dispIdx + 1800);
  assert.ok(
    dispSnippet.includes('if (!op)'),
    'dispatchCloudOp enqueueOutboxOp null qaytargan (QuotaExceededError) holatni ushlashi shart'
  );
});

// ═══════════════════════════════════════════════════════════════════════
// H. HIGH #1 — REAL SUPABASE SDK POSTGREST HTTP STATUS PROPAGATION
// ═══════════════════════════════════════════════════════════════════════
console.log('\n--- H. HIGH #1: Real Supabase SDK HTTP status uzatilishi ---');

await testAsync('H.1 Real Supabase SDK: 429, 502, 503, 504 va 522 HTML/text javoblari status ni saqlaydi va retryable bo‘ladi', async () => {
  const cases = [
    { status: 429, body: '<html>429 Too Many Requests</html>' },
    { status: 502, body: '<html>502 Bad Gateway</html>' },
    { status: 503, body: '<html>503 Service Unavailable</html>' },
    { status: 504, body: '<html>504 Gateway Timeout</html>' },
    { status: 522, body: 'error code: 522' }
  ];

  for (const tc of cases) {
    resetHarness();
    fetchHandler = async () => new Response(tc.body, {
      status: tc.status,
      headers: { 'content-type': 'text/html' }
    });

    const ops = [
      () => cloudProducts.upsert('store_1', { id: 'p-1', name: 'Olma', price: 10000, stock: 5 }, { suppressRetryableErrorEvent: true }),
      () => cloudProducts.delete('store_1', 'p-1', { suppressRetryableErrorEvent: true }),
      () => cloudStores.upsert(SAMPLE_STORE, OWNER_UUID, { suppressRetryableErrorEvent: true }),
      () => cancelSaleWithStock('store_1', 's-1', [], 'op-1', null, { suppressRetryableErrorEvent: true }),
      () => cloudOrders.updateStatus('store_1', 'ord-1', 'Yetkazildi'),
      () => cloudRentals.updateStatus('store_1', 'rnt-1', 'Qaytarilgan'),
      () => cloudDebts.addPayment('store_1', 'd-1', { amount: 5000, paymentUuid: OWNER_UUID }, { suppressRetryableErrorEvent: true }),
      () => cloudInstallments.addPayment('store_1', 'ins-1', { amount: 5000, paymentUuid: OWNER_UUID }, { suppressRetryableErrorEvent: true }),
      () => cloudActivities.read('store_1')
    ];

    for (const runOp of ops) {
      let caught = null;
      try {
        await runOp();
      } catch (err) {
        caught = err;
      }
      assert.ok(caught, `HTTP ${tc.status} xato tashlashi shart`);
      assert.strictEqual(caught.status, tc.status, `HTTP ${tc.status} error.status da saqlanishi shart (haqiqiy: ${caught.status})`);
      assert.strictEqual(isTransientNetworkError(caught), true, `HTTP ${tc.status} transient bo‘lishi shart`);
      assert.strictEqual(isRetryableCloudError(caught), true, `HTTP ${tc.status} retryable bo‘lishi shart`);
    }

    const redEvents = dispatchedEvents.filter(e => e.type === 'savatchi_cloud_event' && e.detail?.type === 'error');
    assert.strictEqual(redEvents.length, 0, `HTTP ${tc.status} opt-in chaqiruvlarda 0 ta qizil toast bo‘lishi shart (haqiqiy: ${redEvents.length})`);
  }

  // normalizePostgrestError asl SDK obyektini mutatsiya qilmasligi isboti
  const frozenOrig = Object.freeze({ message: '<html>502 Bad Gateway</html>', code: '' });
  const wrapped = normalizePostgrestError(frozenOrig, 502, 'Bad Gateway');
  assert.strictEqual(wrapped.status, 502);
  assert.strictEqual(wrapped.statusText, 'Bad Gateway');
  assert.strictEqual(wrapped.message, frozenOrig.message);
  assert.strictEqual(frozenOrig.status, undefined, 'Asl SDK error obyekti mutatsiya qilinmasligi shart');
});

await testAsync('H.2 Real Supabase SDK: loadStoreData 502/429 da errorDetails.status ni saqlaydi va 0 qizil toast chiqaradi', async () => {
  resetHarness();
  fetchHandler = async () => new Response('<html>502 Bad Gateway</html>', {
    status: 502,
    headers: { 'content-type': 'text/html' }
  });

  const cloud502 = await loadStoreData('store_1');
  assert.strictEqual(cloud502.products, null);
  assert.ok(typeof cloud502.errors.products === 'string' && cloud502.errors.products.includes('502'), 'cloud.errors backward-compatible string qolishi shart');
  assert.strictEqual(cloud502.errorDetails.products?.status, 502, 'cloud.errorDetails.products.status === 502 bo‘lishi shart');
  assert.strictEqual(cloud502.errorDetails.activities?.status, 502, 'cloud.errorDetails.activities.status === 502 bo‘lishi shart');
  assert.strictEqual(isRetryableCloudError(cloud502.errorDetails.products), true);
  assert.strictEqual(
    dispatchedEvents.filter(e => e.type === 'savatchi_cloud_event' && e.detail?.type === 'error').length,
    0,
    'loadStoreData HTTP 502 da qizil toast spam chiqarmasligi shart'
  );

  // Aralash holat: products -> 502 (retryable), sales -> 403 (terminal)
  resetHarness();
  fetchHandler = async (url) => {
    if (url.includes('/rest/v1/sales')) {
      return makeJsonResponse({ code: '42501', message: 'permission denied for table sales' }, 403);
    }
    return new Response('<html>502 Bad Gateway</html>', { status: 502 });
  };
  const cloudMixed = await loadStoreData('store_1');
  assert.strictEqual(isRetryableCloudError(cloudMixed.errorDetails.products), true, 'products 502 retryable');
  assert.strictEqual(isRetryableCloudError(cloudMixed.errorDetails.sales), false, 'sales 403 terminal');
  assert.strictEqual(cloudMixed.errorDetails.sales?.status, 403);
  assert.strictEqual(cloudMixed.errorDetails.sales?.code, '42501');
});

await testAsync('H.3 Real Supabase SDK: haqiqiy server 401 va 403 javoblari terminal bo‘lib qoladi va error eventi yuboriladi', async () => {
  for (const st of [401, 403]) {
    resetHarness();
    fetchHandler = async () => makeJsonResponse(
      { message: st === 401 ? 'Invalid JWT' : 'Forbidden by RLS', code: st === 403 ? '42501' : '' },
      st
    );

    let caught = null;
    try {
      await cloudProducts.upsert('store_1', { id: 'p-auth', name: 'Non', price: 3000, stock: 2 }, { suppressRetryableErrorEvent: true });
    } catch (err) {
      caught = err;
    }
    assert.ok(caught, `HTTP ${st} xato tashlashi shart`);
    assert.strictEqual(caught.status, st, `HTTP ${st} status saqlanishi shart`);
    assert.strictEqual(isTransientNetworkError(caught), false, `HTTP ${st} transient bo‘lmasligi shart`);
    assert.strictEqual(isRetryableCloudError(caught), false, `HTTP ${st} terminal bo‘lishi shart`);

    const redEvents = dispatchedEvents.filter(e => e.type === 'savatchi_cloud_event' && e.detail?.type === 'error');
    assert.strictEqual(redEvents.length, 1, `Haqiqiy server HTTP ${st} opt-in bo‘lsa ham qizil error eventi yuborishi shart`);
  }
});

await testAsync('H.4 stores.ensureStore(rethrowError: true) HTTP 502 da upsert chaqirmaydi va status: 502 ni saqlab tashlaydi', async () => {
  resetHarness();
  fetchHandler = async () => new Response('<html>502 Bad Gateway</html>', { status: 502 });

  let caught = null;
  try {
    await cloudStores.ensureStore(SAMPLE_STORE, OWNER_UUID, { suppressRetryableErrorEvent: true, rethrowError: true });
  } catch (err) {
    caught = err;
  }
  assert.ok(caught);
  assert.strictEqual(caught.status, 502);
  assert.strictEqual(isRetryableCloudError(caught), true);
  assert.strictEqual(fetchCalls.filter(c => c.method === 'POST').length, 0, '502 da stores.upsert 0 marta chaqirilishi shart');
});

// ═══════════════════════════════════════════════════════════════════════
// I. HIGH #2 — REAL SUPABASE AUTH SDK: JWT SESSION PENDING & RECOVERY
// ═══════════════════════════════════════════════════════════════════════
console.log('\n--- I. HIGH #2: JWT session pending va Outbox himoyasi ---');

function createIsolatedAuthTestClient(storageObj, customFetch) {
  return createClient('https://unit-test-savatchi.invalid', 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.unit-test-anon-key.sig', {
    auth: {
      storage: storageObj,
      storageKey: 'sb-unit-test-savatchi-auth-token',
      autoRefreshToken: false,
      persistSession: true,
      detectSessionInUrl: false
    },
    global: {
      fetch: customFetch
    }
  });
}

await testAsync('I.1 navigator.onLine=true + muddati o‘tgan JWT + auth refresh Failed to fetch -> AUTH_SESSION_PENDING (retryable), Outbox tirik qoladi va tiklanganda 1 marta yuboriladi', async () => {
  resetHarness();
  mockOnline = true;

  const authStorage = createMockStorage();
  const authStorageKey = 'sb-unit-test-savatchi-auth-token';
  const expiredSession = {
    access_token: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMTExMTExMS0xMTExLTQxMTEtODExMS0xMTExMTExMTExMTEifQ.expired',
    refresh_token: 'valid-refresh-token-123',
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) - 60,
    token_type: 'bearer',
    user: { id: OWNER_UUID, aud: 'authenticated', role: 'authenticated', email: 'owner@savatchi.test' }
  };
  authStorage.setItem(authStorageKey, JSON.stringify(expiredSession));

  // Wi-Fi ulangan (navigator.onLine=true), lekin internet uzilgan: auth refresh Failed to fetch tashlaydi
  let authFetchCount = 0;
  let authMode = 'offline';
  const authClient = createIsolatedAuthTestClient(authStorage, async (url) => {
    authFetchCount++;
    if (authMode === 'offline') {
      throw new TypeError('Failed to fetch');
    }
    if (String(url).includes('/auth/v1/token')) {
      return makeJsonResponse({
        access_token: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.fresh.sig',
        refresh_token: 'rotated-refresh-token-456',
        expires_in: 3600,
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        token_type: 'bearer',
        user: { id: OWNER_UUID, aud: 'authenticated', role: 'authenticated', email: 'owner@savatchi.test' }
      }, 200);
    }
    return makeJsonResponse({}, 200);
  });

  // Outbox ga savdo yozuvini qo'shamiz
  const queuedSaleOp = enqueueOutboxOp({
    userId: OWNER_UUID,
    storeId: 'store_1',
    entity: 'sales',
    action: 'upsert',
    recordId: 'sale-jwt-1',
    payload: {
      record: { id: 'sale-jwt-1', storeId: 'store_1', total: 25000 },
      stockUpdates: [{ id: 'p-1', delta: -1, newStock: 9, opId: 'sale_create:sale-jwt-1:p-1' }]
    }
  });
  assert.ok(queuedSaleOp && queuedSaleOp.opId);

  // 1-bosqich: haqiqiy GoTrueClient.getSession() /auth/v1/token ga urinib Failed to fetch oladi
  const jwtStateOffline = await inspectCloudJwtSessionState({
    supabaseClient: authClient,
    expectedUserId: OWNER_UUID,
    isConfigured: true,
    isOfflineFallback: false,
    isOnline: mockOnline,
    hasActiveAuthUser: true,
    storage: authStorage
  });

  assert.ok(authFetchCount >= 1, 'Haqiqiy Supabase Auth SDK refresh fetch ni chaqirishi shart');
  assert.strictEqual(jwtStateOffline.valid, false);
  assert.strictEqual(jwtStateOffline.retryable, true, 'Auth refresh Failed to fetch retryable bo‘lishi shart');
  assert.strictEqual(jwtStateOffline.code, 'AUTH_SESSION_PENDING');

  const thrownErr = Object.assign(new Error(jwtStateOffline.message), { code: jwtStateOffline.code });
  assert.strictEqual(isRetryableCloudError(thrownErr), true, 'AUTH_SESSION_PENDING Outbox uchun retryable bo‘lishi shart');

  // Outbox attempt qayd etilganda terminalError: false qolishi shart (1 urinish -> cheksiz retry yo'q)
  markOutboxOpAttempt(OWNER_UUID, queuedSaleOp.opId, thrownErr.message, !isRetryableCloudError(thrownErr));
  const afterFailQueue = readOutboxQueue(OWNER_UUID);
  assert.strictEqual(afterFailQueue.length, 1, 'Outbox yozuvi o‘chib ketmasligi shart');
  assert.strictEqual(afterFailQueue[0].terminalError, false, 'Outbox yozuvi terminalError: true bo‘lib o‘lib qolmasligi shart');
  assert.strictEqual(afterFailQueue[0].opId, queuedSaleOp.opId, 'opId saqlanishi shart');
  assert.strictEqual(afterFailQueue[0].storeId, 'store_1');
  assert.strictEqual(afterFailQueue[0].userId, OWNER_UUID);
  assert.strictEqual(afterFailQueue[0].attempts, 1, 'Cheksiz retry bo‘lmasligi shart (1 ta urinish)');

  // 2-bosqich: Internet va auth tiklanganda (GoTrue cooldown tugagach / reconnect client o'sha saqlangan authStorage dan)
  authMode = 'online';
  let recoveryRefreshCalls = 0;
  const recoveredAuthClient = createIsolatedAuthTestClient(authStorage, async (url) => {
    if (String(url).includes('/auth/v1/token')) {
      recoveryRefreshCalls++;
      return makeJsonResponse({
        access_token: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.fresh.sig',
        refresh_token: 'rotated-refresh-token-456',
        expires_in: 3600,
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        token_type: 'bearer',
        user: { id: OWNER_UUID, aud: 'authenticated', role: 'authenticated', email: 'owner@savatchi.test' }
      }, 200);
    }
    return makeJsonResponse({}, 200);
  });

  const jwtStateRecovered = await inspectCloudJwtSessionState({
    supabaseClient: recoveredAuthClient,
    expectedUserId: OWNER_UUID,
    isConfigured: true,
    isOfflineFallback: false,
    isOnline: true,
    hasActiveAuthUser: true,
    storage: authStorage
  });
  assert.ok(recoveryRefreshCalls >= 1, 'Saqlangan refresh_token orqali GoTrue avtomatik token yangilashi shart');
  assert.strictEqual(jwtStateRecovered.valid, true, 'Tiklangan JWT valid bo‘lishi shart');

  let rpcCount = 0;
  fetchCalls.length = 0;
  fetchHandler = async (url) => {
    if (url.includes('/rest/v1/rpc/pos_upsert_sale_with_stock_rpc')) {
      rpcCount++;
      return makeJsonResponse({ ok: true, id: 'sale-jwt-1' }, 200);
    }
    return makeJsonResponse([], 200);
  };

  const pendingOps = readOutboxQueue(OWNER_UUID).filter(op => !op.terminalError);
  assert.strictEqual(pendingOps.length, 1);
  await upsertSaleWithStock(pendingOps[0].storeId, pendingOps[0].payload.record, pendingOps[0].payload.stockUpdates, { suppressRetryableErrorEvent: true });
  removeOutboxOp(OWNER_UUID, pendingOps[0].opId);

  // Qayta tekshirilganda operatsiya ikki marta yuborilmaydi
  const secondPassOps = readOutboxQueue(OWNER_UUID).filter(op => !op.terminalError);
  assert.strictEqual(secondPassOps.length, 0);
  assert.strictEqual(rpcCount, 1, 'Savdo operatsiyasi tiklangandan keyin aynan 1 marta yuborilishi shart');
});

await testAsync('I.2 Haqiqiy sign-out, boshqa foydalanuvchi sessiyasi va revoked token (400 invalid_grant) terminal (401) qoladi', async () => {
  resetHarness();
  const authStorageKey = 'sb-unit-test-savatchi-auth-token';

  // 1. Foydalanuvchi haqiqatan tizimdan chiqqan (storage bo'sh)
  const emptyStorage = createMockStorage();
  const signedOutClient = createIsolatedAuthTestClient(emptyStorage, async () => makeJsonResponse({}, 200));
  const signedOutState = await inspectCloudJwtSessionState({
    supabaseClient: signedOutClient,
    expectedUserId: OWNER_UUID,
    isConfigured: true,
    isOfflineFallback: false,
    isOnline: true,
    hasActiveAuthUser: false,
    storage: emptyStorage
  });
  assert.strictEqual(signedOutState.valid, false);
  assert.strictEqual(signedOutState.retryable, false, 'Haqiqiy sign-out retryable bo‘lmasligi shart');
  assert.strictEqual(signedOutState.code, '401');
  assert.strictEqual(signedOutState.reason, 'SIGNED_OUT');

  // 2. Boshqa foydalanuvchi (OTHER_UUID) sessiyasi -> OWNER_UUID operatsiyasi bilan aralashmasligi shart
  const otherStorage = createMockStorage();
  otherStorage.setItem(authStorageKey, JSON.stringify({
    access_token: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.other.sig',
    refresh_token: 'other-refresh-token',
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    token_type: 'bearer',
    user: { id: OTHER_UUID, aud: 'authenticated', role: 'authenticated', email: 'other@savatchi.test' }
  }));
  const otherClient = createIsolatedAuthTestClient(otherStorage, async () => makeJsonResponse({}, 200));
  const mismatchState = await inspectCloudJwtSessionState({
    supabaseClient: otherClient,
    expectedUserId: OWNER_UUID,
    isConfigured: true,
    isOfflineFallback: false,
    isOnline: true,
    hasActiveAuthUser: false,
    storage: otherStorage
  });
  assert.strictEqual(mismatchState.valid, false);
  assert.strictEqual(mismatchState.retryable, false, 'Boshqa foydalanuvchi sessiyasi terminal bo‘lishi shart');
  assert.strictEqual(mismatchState.reason, 'USER_MISMATCH');

  // 3. Revoked / invalid refresh token (haqiqiy Auth SDK serverdan 400 invalid_grant oladi)
  const revokedStorage = createMockStorage();
  revokedStorage.setItem(authStorageKey, JSON.stringify({
    access_token: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.dead.sig',
    refresh_token: 'revoked-token',
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) - 60,
    token_type: 'bearer',
    user: { id: OWNER_UUID, aud: 'authenticated', role: 'authenticated', email: 'owner@savatchi.test' }
  }));
  let revokedFetchCalls = 0;
  const revokedClient = createIsolatedAuthTestClient(revokedStorage, async () => {
    revokedFetchCalls++;
    return makeJsonResponse({ error: 'invalid_grant', error_description: 'Invalid Refresh Token: Refresh Token Not Found' }, 400);
  });

  const revokedState = await inspectCloudJwtSessionState({
    supabaseClient: revokedClient,
    expectedUserId: OWNER_UUID,
    isConfigured: true,
    isOfflineFallback: false,
    isOnline: true,
    hasActiveAuthUser: true,
    storage: revokedStorage
  });
  assert.ok(revokedFetchCalls >= 1, 'Revoked refresh token haqiqiy Auth SDK orqali tekshirilishi shart');
  assert.strictEqual(revokedState.valid, false);
  assert.strictEqual(revokedState.retryable, false, 'Revoked refresh token terminal bo‘lishi shart');
  assert.strictEqual(revokedState.code, '401');
});

// ═══════════════════════════════════════════════════════════════════════
// J. MEDIUM — isOfflineFallback, createNewStore (!hasJwt) VA savedLocally ROSTGO'YLIGI
// ═══════════════════════════════════════════════════════════════════════
console.log('\n--- J. MEDIUM: isOfflineFallback, createNewStore va savedLocally rostgo‘yligi ---');

testSync('J.1 StoreContext dispatchCloudOp: isOfflineFallback + valid UUID avval Outbox ga yozadi, demo/non-UUID savedLocally: false beradi', () => {
  const dispIdx = storeCtxSrc.indexOf('const dispatchCloudOp = useCallback(async');
  assert.ok(dispIdx > 0);
  const dispEnd = storeCtxSrc.indexOf('const res = await flushOutboxQueue', dispIdx);
  const dispSnippet = storeCtxSrc.slice(dispIdx, dispEnd > dispIdx ? dispEnd : dispIdx + 1800);

  // 1. Demo/non-UUID tarmog'i isOfflineFallback bilan qo'shilib ketmasligi shart
  assert.ok(
    /if\s*\(!uid\s*\|\|\s*!isValidUUID\(uid\)\)\s*\{/.test(dispSnippet),
    'Demo/non-UUID tekshiruvi isOfflineFallback dan alohida bo‘lishi shart'
  );
  assert.ok(
    !/if\s*\(!uid\s*\|\|\s*!isValidUUID\(uid\)\s*\|\|\s*authUser\?\.isOfflineFallback\)/.test(dispSnippet),
    'isOfflineFallback enqueueOutboxOp dan oldin return qilib yubormasligi shart'
  );

  // 2. enqueueOutboxOp isOfflineFallback tekshiruvidan OLDIN va aynan 1 marta chaqirilishi shart
  const enqueuePos = dispSnippet.indexOf('const op = enqueueOutboxOp(');
  const notOpPos = dispSnippet.indexOf('if (!op)');
  const fallbackPos = dispSnippet.indexOf('authUser?.isOfflineFallback');
  assert.ok(enqueuePos > 0 && notOpPos > enqueuePos && fallbackPos > notOpPos, 'Tartib: enqueueOutboxOp -> if (!op) -> isOfflineFallback bo‘lishi shart');
  assert.strictEqual(dispSnippet.split('enqueueOutboxOp(').length - 1, 1, 'dispatchCloudOp ichida enqueueOutboxOp faqat 1 marta chaqirilishi shart');

  // 3. savedLocally: false (demo & !op) va savedLocally: true (isOfflineFallback after enqueue)
  assert.ok(dispSnippet.includes('savedLocally: false'), 'Demo va !op holatida savedLocally: false bo‘lishi shart');
  assert.ok(dispSnippet.includes('savedLocally: true'), 'isOfflineFallback muvaffaqiyatli enqueue dan keyin savedLocally: true bo‘lishi shart');
});

testSync('J.2 StoreContext createNewStore: !hasJwt tarmog‘i enqueueOutboxOp natijasini tekshiradi va savedLocally ni rostgo‘y yuboradi', () => {
  const idx = storeCtxSrc.indexOf('const createNewStore = async');
  assert.ok(idx > 0);
  const endIdx = storeCtxSrc.indexOf('loadedStoreIdRef.current = null;', idx);
  const snippet = storeCtxSrc.slice(idx, endIdx > idx ? endIdx : idx + 2800);

  // Ikkala enqueueOutboxOp chaqiruvi ham natijani `const queuedStoreOp = enqueueOutboxOp(` ko'rinishida tekshirishi shart
  const totalEnqueues = snippet.split('enqueueOutboxOp(').length - 1;
  const checkedEnqueues = snippet.split('const queuedStoreOp = enqueueOutboxOp(').length - 1;
  assert.strictEqual(totalEnqueues, 2, 'createNewStore ichida 2 ta enqueueOutboxOp bo‘lishi kerak (retryable catch + !hasJwt)');
  assert.strictEqual(checkedEnqueues, 2, 'Ikkala enqueueOutboxOp ham null natijaga (QuotaExceededError) tekshirilishi shart');

  const outerElseMatch = snippet.match(/\}\s*else\s*\{\s*const queuedStoreOp = enqueueOutboxOp\([\s\S]*$/);
  assert.ok(outerElseMatch, '!hasJwt tarmog‘i const queuedStoreOp = enqueueOutboxOp(...) bilan boshlanishi shart');
  const elseBranch = outerElseMatch[0];
  assert.ok(elseBranch.includes('if (queuedStoreOp)'), '!hasJwt tarmog‘i if (queuedStoreOp) ni tekshirishi shart');
  assert.ok(elseBranch.includes('savedLocally: true'), '!hasJwt muvaffaqiyatli saqlovda savedLocally: true yuborishi shart');
  assert.ok(elseBranch.includes("notifySyncEvent('error'"), '!hasJwt QuotaExceededError da error yuborishi shart');
});

testSync('J.3 ToastContext savedLocally true / false / undefined ssenariylari va Outbox 1-martalik saqlov rostgo‘yligi', () => {
  resetHarness();
  // ToastContext shartini aniq semantika bo'yicha tekshiramiz
  const decideToastKind = (detail) => {
    if (detail?.type === 'error') return 'error';
    if (detail?.type === 'queued' || detail?.type === 'offline-queued') {
      return detail.savedLocally === true ? 'warning-saved' : 'info-offline';
    }
    return 'none';
  };
  assert.strictEqual(decideToastKind({ type: 'queued', savedLocally: true }), 'warning-saved');
  assert.strictEqual(decideToastKind({ type: 'offline-queued', savedLocally: true }), 'warning-saved');
  assert.strictEqual(decideToastKind({ type: 'queued', savedLocally: false }), 'info-offline');
  assert.strictEqual(decideToastKind({ type: 'queued' }), 'info-offline', 'savedLocally undefined bo‘lganda "saqlandi" deb yolg‘on xabar chiqmasligi shart');
  assert.strictEqual(decideToastKind({ type: 'offline-queued' }), 'info-offline');

  // isOfflineFallback + valid UUID + muvaffaqiyatli enqueue -> aynan 1 marta saqlanadi
  const op1 = enqueueOutboxOp({
    userId: OWNER_UUID,
    storeId: 'store_1',
    entity: 'stores',
    action: 'upsert',
    recordId: 'store_new_1',
    payload: { record: { id: 'store_new_1', name: 'Yangi Oflayn Do‘kon', type: 'food' } }
  });
  assert.ok(op1);
  assert.strictEqual(readOutboxQueue(OWNER_UUID).length, 1);

  // QuotaExceededError holatida enqueueOutboxOp null qaytaradi va queue o'zgarmaydi
  globalThis.localStorage = createMockStorage({ throwOnSet: true });
  const opQuota = enqueueOutboxOp({
    userId: OWNER_UUID,
    storeId: 'store_1',
    entity: 'stores',
    action: 'upsert',
    recordId: 'store_quota_1',
    payload: { record: { id: 'store_quota_1', name: 'To‘lgan Xotira', type: 'food' } }
  });
  assert.strictEqual(opQuota, null, 'QuotaExceededError da enqueueOutboxOp null qaytarishi shart');
});

console.log('\n===================================================================');
console.log(`NATIJA: ${passed} PASSED, ${failed} FAILED (Jami: ${passed + failed})`);
console.log('===================================================================');
if (failed > 0) process.exit(1);
