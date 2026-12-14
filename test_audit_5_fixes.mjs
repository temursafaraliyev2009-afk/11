// test_audit_5_fixes.mjs
// 5 ta audit muammosi (Auth, Orders, Reports, Inventory Stock/Threshold, Cancel Sale Atomic) bo'yicha to'liq verifikatsiya testi
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  executeStrictSupabaseEmailLogin,
  executeStrictSupabaseEmailSignUp,
  resolveOfflineFallbackSession,
  saveVerifiedOfflineAuthProof,
  clearVerifiedOfflineAuthProof,
  OFFLINE_AUTH_PROOF_KEY
} from './src/utils/authLoginHelper.js';
import {
  ORDER_STATUS,
  normalizeOrderStatus,
  toDBOrderStatus,
  fromDBOrderStatus,
  isOrderOnTheWay
} from './src/utils/orderStatusUtils.js';
import { StatusMappers, cancelSaleWithStock } from './src/services/supabaseDataService.js';
import {
  buildPeriodFinancialReports,
  calculateReportPeriodExpenses,
  applyExpensesToReportChart
} from './src/utils/financeUtils.js';
import { resolveProductStatus } from './src/utils/stockThresholdUtils.js';
import {
  enqueueOutboxOp,
  reconcileEntityWithCloud,
  readOutboxQueue,
  isRetryableCloudError
} from './src/services/syncOutbox.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PG_BIN = 'C:\\Program Files\\PostgreSQL\\18\\bin';
const PSQL = path.join(PG_BIN, 'psql.exe');
let pgPort = process.env.PGPORT || '55432';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    clear: () => map.clear()
  };
}

let passed = 0;
async function test(name, fn) {
  await fn();
  console.log(`✅ [PASS] ${name}`);
  passed++;
}

// ═══════════════════════════════════════════════════════════════════════════
// 1. AUTHENTICATION — KRITIK XAVFSIZLIK TESTLARI
// ═══════════════════════════════════════════════════════════════════════════
await test('1A. To‘g‘ri parol bilan Supabase login muvaffaqiyatli o‘tadi', async () => {
  const ls = createMemoryStorage();
  const ss = createMemoryStorage();
  const mockSupabase = {
    auth: {
      signInWithPassword: async ({ email, password }) => {
        if (email === 'owner@savatchi.uz' && password === 'Secret123!') {
          return {
            data: {
              user: { id: '11111111-1111-4111-8111-111111111111', email },
              session: { access_token: 'jwt-valid-token' }
            },
            error: null
          };
        }
        return { data: { user: null, session: null }, error: { message: 'Invalid login credentials' } };
      }
    }
  };

  const res = await executeStrictSupabaseEmailLogin({
    supabaseClient: mockSupabase,
    isConfigured: true,
    email: ' OWNER@savatchi.uz ',
    password: 'Secret123!',
    rememberMe: true,
    storage: ls,
    sessionStore: ss
  });
  assert.strictEqual(res.user.email, 'owner@savatchi.uz');
  assert.strictEqual(ls.getItem('savatchi_saved_email'), 'owner@savatchi.uz');
  assert.strictEqual(ss.getItem('savatchi_session_active'), 'true');
});

await test('1B. Noto‘g‘ri parol (hatto lokal/demo email bo‘lsa ham) rad etiladi va eski kesh tozalanadi', async () => {
  const ls = createMemoryStorage();
  const ss = createMemoryStorage();
  ls.setItem('savatchi_saved_email', 'jasur@savatchi.uz');
  ss.setItem('savatchi_session_active', 'true');

  const mockSupabase = {
    auth: {
      signInWithPassword: async () => ({
        data: { user: null, session: null },
        error: { message: 'Invalid login credentials' }
      })
    }
  };

  await assert.rejects(
    () =>
      executeStrictSupabaseEmailLogin({
        supabaseClient: mockSupabase,
        isConfigured: true,
        email: 'jasur@savatchi.uz',
        password: 'wrong-password',
        rememberMe: true,
        storage: ls,
        sessionStore: ss
      }),
    /Email yoki parol noto'g'ri!/
  );
  assert.strictEqual(ls.getItem('savatchi_saved_email'), null);
  assert.strictEqual(ss.getItem('savatchi_session_active'), null);
});

await test('1C. Mavjud bo‘lmagan hisob va boshqa auth xatosi (session null / network) rad etiladi', async () => {
  const ls = createMemoryStorage();
  const ss = createMemoryStorage();

  await assert.rejects(
    () =>
      executeStrictSupabaseEmailLogin({
        supabaseClient: {
          auth: {
            signInWithPassword: async () => ({
              data: { user: { id: 'u1', email: 'ghost@savatchi.uz' }, session: null },
              error: null
            })
          }
        },
        isConfigured: true,
        email: 'ghost@savatchi.uz',
        password: 'any-password',
        storage: ls,
        sessionStore: ss
      }),
    /Email yoki parol noto'g'ri!/
  );

  await assert.rejects(
    () =>
      executeStrictSupabaseEmailLogin({
        supabaseClient: null,
        isConfigured: false,
        email: 'jasur@savatchi.uz',
        password: 'any-password',
        storage: ls,
        sessionStore: ss
      }),
    /konfiguratsiya qilinmagan/
  );
});

await test('1D. AuthContext.jsx loginWithEmail, registerWithEmail va getSession fallback xavfsizligi', () => {
  const authCode = fs.readFileSync(path.join(__dirname, 'src/context/AuthContext.jsx'), 'utf8');
  const loginFnStart = authCode.indexOf('const loginWithEmail = async');
  const loginFnEnd = authCode.indexOf('const registerWithEmail = async');
  const regFnEnd = authCode.indexOf('const logout = async');
  const loginBlock = authCode.slice(loginFnStart, loginFnEnd);
  const regBlock = authCode.slice(loginFnStart, regFnEnd);
  assert.ok(loginBlock.includes('executeStrictSupabaseEmailLogin'));
  assert.ok(!loginBlock.includes('findAccountByIdentifier'), 'loginWithEmail must NEVER call findAccountByIdentifier fallback');
  assert.ok(regBlock.includes('executeStrictSupabaseEmailSignUp'), 'registerWithEmail must use strict Supabase signUp helper');
  assert.ok(!regBlock.includes("fallbackId = 'usr-'"), 'registerWithEmail must NEVER fabricate fake usr-* local accounts on error');
  assert.ok(authCode.includes('resolveOfflineFallbackSession'), 'getSession must delegate offline checks to resolveOfflineFallbackSession');
});

await test('1E. Onlayn muhitda session=null (expired/injected savatchi_saved_email) rad etiladi; faqat haqiqiy oflayn + proof tiklanadi', () => {
  const ls = createMemoryStorage();
  ls.setItem('savatchi_saved_email', 'jasur@savatchi.uz');
  const fakeFind = (email) => ({ id: 'usr-101', uid: 'usr-101', email, displayName: 'Jasur', role: "Do'kon egasi" });

  // 1) Online + session=null (hatto savatchi_saved_email va localAcc bo'lsa ham) -> NULL!
  assert.strictEqual(
    resolveOfflineFallbackSession({
      isConfigured: true,
      hasSession: false,
      rememberMe: true,
      isOnline: true,
      getSessionError: null,
      storage: ls,
      findAccountByIdentifier: fakeFind
    }),
    null,
    'Online session=null must NEVER restore from savatchi_saved_email alone'
  );

  // 2) Offline lekin oldingi auth proof yo'q (faqat saved_email) -> NULL!
  assert.strictEqual(
    resolveOfflineFallbackSession({
      isConfigured: true,
      hasSession: false,
      rememberMe: true,
      isOnline: false,
      getSessionError: null,
      storage: ls,
      findAccountByIdentifier: fakeFind
    }),
    null,
    'Offline without prior verified Supabase auth proof must return null'
  );

  // 3) Offline + haqiqiy oldingi tasdiqlangan proof -> tiklanadi (isOfflineFallback: true)!
  saveVerifiedOfflineAuthProof({
    userId: '11111111-1111-4111-8111-111111111111',
    email: 'jasur@savatchi.uz',
    role: "Do'kon egasi",
    displayName: 'Jasur',
    storage: ls
  });
  const restored = resolveOfflineFallbackSession({
    isConfigured: true,
    hasSession: false,
    rememberMe: true,
    isOnline: false,
    getSessionError: null,
    storage: ls,
    findAccountByIdentifier: fakeFind
  });
  assert.ok(restored && restored.isOfflineFallback === true);
  assert.strictEqual(restored.id, '11111111-1111-4111-8111-111111111111');

  // 4) Lekin onlayn bo'lsa va session expired bo'lsa, hatto eski proof bo'lsa ham tiklanmaydi!
  assert.strictEqual(
    resolveOfflineFallbackSession({
      isConfigured: true,
      hasSession: false,
      rememberMe: true,
      isOnline: true,
      getSessionError: { message: 'JWT expired' },
      storage: ls,
      findAccountByIdentifier: fakeFind
    }),
    null,
    'Online expired session must require real re-authentication'
  );
  clearVerifiedOfflineAuthProof(ls);
});

await test('1F. signUp xatolarida (invalid email, weak password, disabled, rate-limit) soxta akkaunt yaratilmaydi', async () => {
  for (const errMessage of [
    'Unable to validate email address: invalid format',
    'Password should be at least 6 characters',
    'Signups not allowed for this instance',
    'Email rate limit exceeded',
    'User already registered'
  ]) {
    const ls = createMemoryStorage();
    const ss = createMemoryStorage();
    await assert.rejects(() =>
      executeStrictSupabaseEmailSignUp({
        supabaseClient: {
          auth: {
            signUp: async () => ({ data: { user: null, session: null }, error: { message: errMessage } })
          }
        },
        isConfigured: true,
        email: 'bad@test.uz',
        password: '123',
        displayName: 'Bad',
        storage: ls,
        sessionStore: ss
      })
    );
    assert.strictEqual(ls.getItem(OFFLINE_AUTH_PROOF_KEY), null);
    assert.strictEqual(ss.getItem('savatchi_session_active'), null);
  }
});

// ═══════════════════════════════════════════════════════════════════════════
// 2. ORDERS — STATUS APOSTROF NOMUVOFIQLIGI TESTLARI
// ═══════════════════════════════════════════════════════════════════════════
await test('2A. Barcha apostrof va eski status variantlari canonical "Hali yo‘lda" ga normallashadi', () => {
  const variants = ["Hali yo'lda", 'Hali yo’lda', 'Hali yoʻlda', 'Hali yo‘lda', 'pending', 'processing', 'Jarayonda', "Kuryer yo'lda"];
  for (const v of variants) {
    assert.strictEqual(normalizeOrderStatus(v), ORDER_STATUS.ON_THE_WAY, `Variant failed: ${v}`);
    assert.strictEqual(isOrderOnTheWay(v), true, `isOrderOnTheWay failed: ${v}`);
    assert.strictEqual(fromDBOrderStatus(v), ORDER_STATUS.ON_THE_WAY, `fromDB failed: ${v}`);
  }
  assert.strictEqual(StatusMappers.order.toDB('Hali yo’lda'), 'Hali yo‘lda');
  assert.strictEqual(StatusMappers.order.toDB("Hali yo'lda"), 'Hali yo‘lda');
  assert.strictEqual(StatusMappers.order.toDB('pending'), 'pending');
  assert.strictEqual(StatusMappers.order.fromDB('pending'), 'Hali yo‘lda');
});

await test('2B. Dashboard hisoblagichi va QuickActionModal bir xil canonical status ishlatadi', () => {
  const orders = [
    { id: 'ORD-1', status: 'Hali yo’lda' },
    { id: 'ORD-2', status: "Hali yo'lda" },
    { id: 'ORD-3', status: 'Hali yo‘lda' },
    { id: 'ORD-4', status: 'pending' },
    { id: 'ORD-5', status: 'Yetkazildi' }
  ];
  const pendingCount = orders.filter((o) => isOrderOnTheWay(o.status)).length;
  assert.strictEqual(pendingCount, 4);

  const qaCode = fs.readFileSync(path.join(__dirname, 'src/components/QuickActionModal.jsx'), 'utf8');
  assert.ok(qaCode.includes('ORDER_STATUS.ON_THE_WAY'), 'QuickActionModal must use canonical ORDER_STATUS.ON_THE_WAY');
  assert.ok(!qaCode.includes("'Hali yo’lda'"), 'QuickActionModal must not contain right-quote Hali yo’lda');
});

// ═══════════════════════════════════════════════════════════════════════════
// 3. REPORTS — SANA, VAQT MINTAQASI, YIL ALMASHISHI VA YAXLITLASH TESTLARI
// ═══════════════════════════════════════════════════════════════════════════
await test('3A. Yarim tundan 04:59 gacha (UTC oldingi kun) Toshkent sanasi to‘g‘ri ishlaydi', () => {
  // 2026-12-06T20:30:00Z === 2026-12-07 01:30 Asia/Tashkent (Dushanba)
  const midnightPlusOneTashkent = new Date('2026-12-06T20:30:00Z');
  const expenses = [
    { id: 'e-prev', date: '2026-12-06', amount: 40000 },
    { id: 'e-today', date: '2026-12-07', amount: 25000 }
  ];
  assert.strictEqual(calculateReportPeriodExpenses(expenses, 'Bugun', midnightPlusOneTashkent), 25000);

  const sales = [{ id: 's-today', date: '2026-12-07', time: '01:15', total: 100000, qty: 1 }];
  const reports = buildPeriodFinancialReports(sales, [], midnightPlusOneTashkent);
  assert.strictEqual(reports['Bugun'].currentRevenue, 100000);
  // 2026-12-07 is Monday -> first bar (Dush) in Hafta must hold 100000 even if process TZ were UTC Sunday
  assert.strictEqual(reports['Hafta'].chartData[0].label, 'Dush');
  assert.strictEqual(reports['Hafta'].chartData[0].dateStr, '2026-12-07');
  assert.strictEqual(reports['Hafta'].chartData[0].savdo, 100000);
});

await test('3B. Dekabr-Yanvar yil almashishi haftalik hisobotda to‘g‘ri yil va sanani oladi', () => {
  // 2027-01-01 = Juma (Toshkent). Hafta: 2026-12-28 (Dush) .. 2027-01-03 (Yak)
  const jan1Tashkent = new Date('2027-01-01T14:00:00+05:00');
  const expenses = [
    { id: 'e-dec', date: '2026-12-29', amount: 75000 },
    { id: 'e-jan', date: '2027-01-01', amount: 30000 },
    { id: 'e-next-dec', date: '2027-12-29', amount: 999000 } // kelajak yil dekabri qo'shilmasligi kerak
  ];
  const sales = [
    { id: 's-dec', date: '2026-12-29', total: 200000, qty: 1 },
    { id: 's-jan', date: '2027-01-01', total: 150000, qty: 1 }
  ];
  const weekExpenses = calculateReportPeriodExpenses(expenses, 'Hafta', jan1Tashkent);
  assert.strictEqual(weekExpenses, 105000);

  const reports = buildPeriodFinancialReports(sales, [], jan1Tashkent);
  const adjusted = applyExpensesToReportChart(reports['Hafta'].chartData, expenses, 'Hafta', jan1Tashkent);
  const tues = adjusted.find((d) => d.fullDate === 'Sesh, 29.12');
  const fri = adjusted.find((d) => d.fullDate === 'Jum, 01.01');
  assert.strictEqual(tues.xarajat, 75000);
  assert.strictEqual(fri.xarajat, 30000);
  const sumExp = adjusted.reduce((s, d) => s + d.xarajat, 0);
  assert.strictEqual(sumExp, 105000);
});

await test('3C. Soatlik grafikda yaxlitlash xatosi summalar yig‘indisini buzmaydi', () => {
  const ref = new Date('2026-11-01T13:00:00+05:00'); // 08:00, 10:00, 12:00 active = 3 slots
  const sales = [
    { id: 's1', date: '2026-11-01', time: '08:30', total: 50000, qty: 1 },
    { id: 's2', date: '2026-11-01', time: '10:30', total: 60000, qty: 1 },
    { id: 's3', date: '2026-11-01', time: '12:30', total: 70000, qty: 1 }
  ];
  const reports = buildPeriodFinancialReports(sales, [], ref);

  for (const todayExp of [10000, 100, 1, 77777]) {
    const adjusted = applyExpensesToReportChart(
      reports['Bugun'].chartData,
      [{ id: 'ex', date: '2026-11-01', amount: todayExp }],
      'Bugun',
      ref
    );
    const totalAddedExp = adjusted.reduce((sum, p) => sum + p.xarajat, 0);
    assert.strictEqual(totalAddedExp, todayExp, `Rounding drift detected for ${todayExp}`);
  }
});

// ═══════════════════════════════════════════════════════════════════════════
// 4D. OUTBOX DELTA COALESCE & THRESHOLD RECONCILE TESTI
// ═══════════════════════════════════════════════════════════════════════════
await test('4A. Outbox ketma-ket stock delta qo‘shadi hamda upsert->updateStock va updateStock->upsert tartibini buzmaydi', () => {
  globalThis.localStorage = createMemoryStorage();
  const uid = '11111111-1111-4111-8111-111111111111';
  const sid = 'store_phone_outbox';

  enqueueOutboxOp({
    userId: uid,
    storeId: sid,
    entity: 'products',
    action: 'updateStock',
    recordId: 'p1',
    payload: { delta: 4, newStock: 6, storeType: 'phone' }
  });
  enqueueOutboxOp({
    userId: uid,
    storeId: sid,
    entity: 'products',
    action: 'updateStock',
    recordId: 'p1',
    payload: { delta: -1, newStock: 5, storeType: 'phone' }
  });

  const q = readOutboxQueue(uid);
  assert.strictEqual(q.length, 1);
  assert.strictEqual(q[0].payload.delta, 3);

  // Order 1: updateStock(delta:+3) -> upsert(preserveServerStock:true, price:25000)
  enqueueOutboxOp({
    userId: uid,
    storeId: sid,
    entity: 'products',
    action: 'upsert',
    recordId: 'p1',
    payload: {
      preserveServerStock: true,
      record: { id: 'p1', name: 'Phone Pro', price: 25000, stock: 5, storeType: 'phone' }
    }
  });
  const qOrder1 = readOutboxQueue(uid);
  assert.strictEqual(qOrder1.length, 2, 'upsert must NOT delete pending updateStock delta');
  assert.strictEqual(qOrder1[0].action, 'updateStock');
  assert.strictEqual(qOrder1[0].payload.delta, 3);
  assert.strictEqual(qOrder1[1].action, 'upsert');
  assert.strictEqual(qOrder1[1].payload.preserveServerStock, true);

  // Cloud stock boshqa terminal tufayli 1 ga tushgan bo'lsa ham: 1 + 3 = 4 va yangi narx 25000 saqlanadi
  const mergedOrder1 = reconcileEntityWithCloud(
    uid,
    sid,
    'products',
    [{ id: 'p1', name: 'Phone', price: 10000, stock: 1, status: 'Kam', storeType: 'phone' }],
    []
  );
  assert.strictEqual(mergedOrder1[0].stock, 4);
  assert.strictEqual(mergedOrder1[0].price, 25000);
  assert.strictEqual(mergedOrder1[0].status, 'Yetarli');

  // Order 2: upsert(preserveServerStock:true, price:30000) -> updateStock(delta:+3)
  globalThis.localStorage = createMemoryStorage();
  enqueueOutboxOp({
    userId: uid,
    storeId: sid,
    entity: 'products',
    action: 'upsert',
    recordId: 'p2',
    payload: {
      preserveServerStock: true,
      record: { id: 'p2', name: 'Case Pro', price: 30000, stock: 10, storeType: 'accessories' }
    }
  });
  enqueueOutboxOp({
    userId: uid,
    storeId: sid,
    entity: 'products',
    action: 'updateStock',
    recordId: 'p2',
    payload: { delta: 3, newStock: 13, storeType: 'accessories' }
  });
  const qOrder2 = readOutboxQueue(uid);
  assert.strictEqual(qOrder2.length, 2, 'updateStock(delta) must NOT be swallowed into preserveServerStock upsert');
  assert.strictEqual(qOrder2[0].action, 'upsert');
  assert.strictEqual(qOrder2[1].action, 'updateStock');
  assert.strictEqual(qOrder2[1].payload.delta, 3);

  // Cloud stock boshqa terminalda 7 ga o'zgargan: 7 + 3 = 10, narx = 30000!
  const mergedOrder2 = reconcileEntityWithCloud(
    uid,
    sid,
    'products',
    [{ id: 'p2', name: 'Case', price: 15000, stock: 7, status: 'Yetarli', storeType: 'accessories' }],
    []
  );
  assert.strictEqual(mergedOrder2[0].stock, 10);
  assert.strictEqual(mergedOrder2[0].price, 30000);

  // Order 3: Yangi mahsulot (isCreate: true, stock: 10) -> tahrirlash -> delta(+2) = 12
  globalThis.localStorage = createMemoryStorage();
  enqueueOutboxOp({
    userId: uid,
    storeId: sid,
    entity: 'products',
    action: 'upsert',
    recordId: 'p-new',
    payload: { isCreate: true, record: { id: 'p-new', name: 'New Item', price: 5000, stock: 10, storeType: 'food' } }
  });
  enqueueOutboxOp({
    userId: uid,
    storeId: sid,
    entity: 'products',
    action: 'upsert',
    recordId: 'p-new',
    payload: { preserveServerStock: true, record: { id: 'p-new', name: 'New Item Edited', price: 6000, stock: 10, storeType: 'food' } }
  });
  enqueueOutboxOp({
    userId: uid,
    storeId: sid,
    entity: 'products',
    action: 'updateStock',
    recordId: 'p-new',
    payload: { delta: 2, newStock: 12, storeType: 'food' }
  });
  const qNew = readOutboxQueue(uid);
  assert.strictEqual(qNew.length, 2);
  assert.strictEqual(qNew[0].payload.isCreate, true);
  assert.strictEqual(qNew[0].payload.preserveServerStock, false);
  assert.strictEqual(qNew[0].payload.record.stock, 10);
  assert.strictEqual(qNew[1].payload.delta, 2);
  const mergedNew = reconcileEntityWithCloud(uid, sid, 'products', [], []);
  assert.strictEqual(mergedNew[0].stock, 12);
  assert.strictEqual(mergedNew[0].name, 'New Item Edited');
});

await test('5B. cancelSaleWithStock: RPC mavjud bo‘lmasa hech narsa o‘chirmaydi va MIGRATION_REQUIRED qaytaradi', async () => {
  let tableTouched = false;
  const mockClientMissingRpc = {
    rpc: async () => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.pos_cancel_sale_with_stock_rpc' } }),
    from: () => {
      tableTouched = true;
      return {};
    }
  };
  await assert.rejects(
    () => cancelSaleWithStock('store-1', 's-1', [{ id: 'p-1', delta: 1, newStock: 5 }], 'op-cancel-1', mockClientMissingRpc),
    (err) => err.code === 'MIGRATION_REQUIRED' && err.migrationRequired === true && isRetryableCloudError(err) === false
  );
  assert.strictEqual(tableTouched, false, 'Missing RPC must NEVER fall back to sales.delete + updateStock');
});

// ═══════════════════════════════════════════════════════════════════════════
// 4 & 5. EPHEMERAL POSTGRESQL 18: ATOMIC STOCK DELTA, THRESHOLDS & CANCEL SALE
// ═══════════════════════════════════════════════════════════════════════════
function runPsql(db, sql) {
  const res = spawnSync(
    PSQL,
    ['-h', '127.0.0.1', '-p', pgPort, '-U', 'postgres', '-d', db, '-w', '-X', '-v', 'ON_ERROR_STOP=1', '-t', '-A', '-c', sql],
    { encoding: 'utf8', env: { ...process.env, PGCLIENTENCODING: 'UTF8' } }
  );
  if (res.status !== 0) throw new Error(res.stderr || res.stdout);
  return (res.stdout || '').trim();
}

function runPsqlAsync(db, sql) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      PSQL,
      ['-h', '127.0.0.1', '-p', pgPort, '-U', 'postgres', '-d', db, '-w', '-X', '-v', 'ON_ERROR_STOP=1', '-t', '-A', '-c', sql],
      { env: { ...process.env, PGCLIENTENCODING: 'UTF8' } }
    );
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('close', (code) => {
      if (code !== 0) reject(new Error(err || out));
      else resolve(out.trim());
    });
  });
}

function runPsqlFile(db, filePath) {
  const res = spawnSync(
    PSQL,
    ['-h', '127.0.0.1', '-p', pgPort, '-U', 'postgres', '-d', db, '-w', '-X', '-v', 'ON_ERROR_STOP=1', '-f', filePath],
    { encoding: 'utf8', env: { ...process.env, PGCLIENTENCODING: 'UTF8' } }
  );
  if (res.status !== 0) throw new Error(`${path.basename(filePath)}: ${res.stderr || res.stdout}`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pgCheck = spawnSync(PSQL, ['--version'], { encoding: 'utf8' });
if (pgCheck.status !== 0) {
  console.warn('⚠️ psql.exe topilmadi, SQL testlari o‘tkazib yuborildi.');
} else {
  let ownedPgProc = null;
  let ownedDataDir = null;
  const readyCheck = spawnSync(path.join(PG_BIN, 'pg_isready.exe'), ['-h', '127.0.0.1', '-p', pgPort, '-U', 'postgres'], { stdio: 'ignore' });
  if (readyCheck.status !== 0) {
    pgPort = '55433';
    ownedDataDir = path.join(os.tmpdir(), `savatchi_5fixes_pg_${Date.now()}`);
    const initRes = spawnSync(path.join(PG_BIN, 'initdb.exe'), ['-D', ownedDataDir, '-U', 'postgres', '--auth=trust', '--encoding=UTF8', '--locale=C'], { encoding: 'utf8' });
    if (initRes.status !== 0) throw new Error(initRes.stderr || initRes.stdout);
    ownedPgProc = spawn(path.join(PG_BIN, 'postgres.exe'), ['-D', ownedDataDir, '-p', pgPort, '-k', os.tmpdir()], { stdio: 'ignore' });
    let ready = false;
    for (let i = 0; i < 40; i++) {
      if (spawnSync(path.join(PG_BIN, 'pg_isready.exe'), ['-h', '127.0.0.1', '-p', pgPort, '-U', 'postgres'], { stdio: 'ignore' }).status === 0) {
        ready = true;
        break;
      }
      await sleep(200);
    }
    if (!ready) throw new Error('Ephemeral PG18 ishga tushmadi');
  }

  const db = `savatchi_5fixes_${Date.now()}`;
  runPsql('postgres', `CREATE DATABASE ${db};`);
  try {
    runPsql(db, `
      DO $$ BEGIN CREATE ROLE anon NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
      DO $$ BEGIN CREATE ROLE authenticated NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
      DO $$ BEGIN CREATE ROLE service_role NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
      CREATE SCHEMA IF NOT EXISTS auth;
      CREATE TABLE IF NOT EXISTS auth.users (
        id UUID PRIMARY KEY, email TEXT,
        email_confirmed_at TIMESTAMPTZ DEFAULT now(),
        raw_user_meta_data JSONB DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now()
      );
      CREATE OR REPLACE FUNCTION auth.uid() RETURNS UUID LANGUAGE sql STABLE AS $$
        SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid;
      $$;
      CREATE OR REPLACE FUNCTION auth.role() RETURNS TEXT LANGUAGE sql STABLE AS $$
        SELECT COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), 'authenticated');
      $$;
      CREATE OR REPLACE FUNCTION auth.jwt() RETURNS JSONB LANGUAGE sql STABLE AS $$
        SELECT jsonb_build_object(
          'sub', NULLIF(current_setting('request.jwt.claim.sub', true), ''),
          'email', NULLIF(current_setting('request.jwt.claim.email', true), '')
        );
      $$;
    `);

    const migrations = fs.readdirSync(path.join(__dirname, 'supabase/migrations')).filter((f) => f.endsWith('.sql')).sort();
    for (const m of migrations) {
      runPsqlFile(db, path.join(__dirname, 'supabase/migrations', m));
    }
    // Re-run 20261207 idempotently
    runPsqlFile(db, path.join(__dirname, 'supabase/migrations/20261207_atomic_stock_delta_and_cancel_sale.sql'));

    const ownerId = '11111111-1111-4111-8111-111111111111';
    const strangerId = '22222222-2222-4222-8222-222222222222';
    const foodStore = 'store_food_5fix';
    const phoneStore = 'store_phone_5fix';

    runPsql(db, `
      INSERT INTO auth.users(id, email) VALUES ('${ownerId}', 'owner@test.uz'), ('${strangerId}', 'stranger@test.uz');
      SET LOCAL "request.jwt.claim.sub" = '${ownerId}';
      INSERT INTO public.stores(id, name, type, owner_id, owner_email) VALUES
        ('${foodStore}', 'Food 5Fix', 'food', '${ownerId}', 'owner@test.uz'),
        ('${phoneStore}', 'Phone 5Fix', 'phone', '${ownerId}', 'owner@test.uz');
    `);

    await test('4B. SQL resolve_product_status_sql va JS resolveProductStatus 100% mos', () => {
      runPsql(db, `
        INSERT INTO public.products (id, store_id, name, category, unit, price, cost_price, stock, min_stock, store_type, metadata) VALUES
          ('p-food-5', '${foodStore}', 'Olma', 'Meva', 'kg', 10000, 7000, 5, 5, 'food', '{}'::jsonb),
          ('p-phone-2', '${phoneStore}', 'Phone 2', 'Smartfon', 'dona', 1000000, 800000, 2, 5, 'phone', '{}'::jsonb),
          ('p-custom-2-10', '${foodStore}', 'Banan', 'Meva', 'kg', 20000, 15000, 9.5, 2, 'food', '{"lowStockThreshold": 2, "sufficientStockThreshold": 10}'::jsonb),
          ('p-zero', '${foodStore}', 'Tugagan', 'Meva', 'dona', 5000, 3000, 0, 4, 'food', '{}'::jsonb);
      `);
      const sFood5 = runPsql(db, `SELECT status FROM public.products WHERE id='p-food-5';`);
      const sPhone2 = runPsql(db, `SELECT status FROM public.products WHERE id='p-phone-2';`);
      const sCustom = runPsql(db, `SELECT status FROM public.products WHERE id='p-custom-2-10';`);
      const sZero = runPsql(db, `SELECT status FROM public.products WHERE id='p-zero';`);

      assert.strictEqual(sFood5, resolveProductStatus({ stock: 5, storeType: 'food' }, 'food'));
      assert.strictEqual(sFood5, 'Yetarli');
      assert.strictEqual(sPhone2, resolveProductStatus({ stock: 2, storeType: 'phone' }, 'phone'));
      assert.strictEqual(sPhone2, 'Yetarli');
      assert.strictEqual(sCustom, resolveProductStatus({ stock: 9.5, lowStockThreshold: 2, sufficientStockThreshold: 10 }, 'food'));
      assert.strictEqual(sCustom, 'Kam');
      assert.strictEqual(sZero, resolveProductStatus({ stock: 0 }, 'food'));
      assert.strictEqual(sZero, 'Tugagan');
    });

    await test('4C. Parallel terminal stock delta lar bir-birini bosmaydi, manfiy bo‘lmaydi va retry idempotent', async () => {
      runPsql(db, `
        INSERT INTO public.products (id, store_id, name, category, unit, price, cost_price, stock, min_stock, store_type, metadata)
        VALUES ('p-conc', '${foodStore}', 'Shakar', 'Oziq', 'kg', 14000, 11000, 10, 4, 'food', '{"lowStockThreshold": 4, "sufficientStockThreshold": 5}'::jsonb);
      `);

      // Ikkita parallel terminal bir vaqtda 10 qoldiqni ko'rib -3 va -4 sotmoqda (eski stale new_stock=7 va 6 bilan!)
      await Promise.all([
        runPsqlAsync(db, `
          SET LOCAL ROLE authenticated;
          SET LOCAL "request.jwt.claim.sub" = '${ownerId}';
          SELECT public.pos_upsert_sale_with_stock_rpc(
            '${foodStore}',
            '{"id":"s-conc-1","product_id":"p-conc","product_name":"Shakar","quantity":3,"unit_price":14000,"total":42000}'::jsonb,
            '[{"id":"p-conc","delta":-3,"new_stock":7,"op_id":"sale_create:s-conc-1:p-conc"}]'::jsonb
          );
        `),
        runPsqlAsync(db, `
          SET LOCAL ROLE authenticated;
          SET LOCAL "request.jwt.claim.sub" = '${ownerId}';
          SELECT public.pos_upsert_sale_with_stock_rpc(
            '${foodStore}',
            '{"id":"s-conc-2","product_id":"p-conc","product_name":"Shakar","quantity":4,"unit_price":14000,"total":56000}'::jsonb,
            '[{"id":"p-conc","delta":-4,"new_stock":6,"op_id":"sale_create:s-conc-2:p-conc"}]'::jsonb
          );
        `)
      ]);

      assert.strictEqual(runPsql(db, `SELECT stock || '|' || status FROM public.products WHERE id='p-conc';`), '3|Kam');

      // Outbox retry bilan bir xil op_id qayta yuborilsa stock qayta ayirilmaydi
      runPsql(db, `
        SET LOCAL ROLE authenticated;
        SET LOCAL "request.jwt.claim.sub" = '${ownerId}';
        SELECT public.pos_upsert_sale_with_stock_rpc(
          '${foodStore}',
          '{"id":"s-conc-1","product_id":"p-conc","product_name":"Shakar","quantity":3,"unit_price":14000,"total":42000}'::jsonb,
          '[{"id":"p-conc","delta":-3,"new_stock":7,"op_id":"sale_create:s-conc-1:p-conc"}]'::jsonb
        );
      `);
      assert.strictEqual(runPsql(db, `SELECT stock FROM public.products WHERE id='p-conc';`), '3');

      // Yetarli bo'lmagan delta (-99) manfiyga yashirilmasdan ATOMIK RAD ETILADI!
      assert.throws(() => {
        runPsql(db, `
          SET LOCAL ROLE authenticated;
          SET LOCAL "request.jwt.claim.sub" = '${ownerId}';
          SELECT public.pos_adjust_product_stock_rpc('${foodStore}', 'p-conc', -99, 'adj-over-1');
        `);
      }, /Omborda yetarli qoldiq mavjud emas/);
      assert.strictEqual(runPsql(db, `SELECT stock FROM public.products WHERE id='p-conc';`), '3');

      // Qoldiq 2 bo'lganda ikkita parallel -2 delta savdosi: biri o'tadi (0|Tugagan), ikkinchisi ATOMIK RAD ETILADI!
      runPsql(db, `
        INSERT INTO public.products (id, store_id, name, category, unit, price, cost_price, stock, min_stock, store_type, metadata)
        VALUES ('p-oversale', '${phoneStore}', 'Phone Last 2', 'Smartfon', 'dona', 2000000, 1500000, 2, 1, 'phone', '{"lowStockThreshold": 1, "sufficientStockThreshold": 2}'::jsonb);
      `);

      const parallelResults = await Promise.allSettled([
        runPsqlAsync(db, `
          SET LOCAL ROLE authenticated;
          SET LOCAL "request.jwt.claim.sub" = '${ownerId}';
          SELECT public.pos_upsert_sale_with_stock_rpc(
            '${phoneStore}',
            '{"id":"s-over-1","product_id":"p-oversale","product_name":"Phone Last 2","quantity":2,"unit_price":2000000,"total":4000000}'::jsonb,
            '[{"id":"p-oversale","delta":-2,"new_stock":0,"op_id":"sale_create:s-over-1:p-oversale"}]'::jsonb
          );
        `),
        runPsqlAsync(db, `
          SET LOCAL ROLE authenticated;
          SET LOCAL "request.jwt.claim.sub" = '${ownerId}';
          SELECT public.pos_upsert_sale_with_stock_rpc(
            '${phoneStore}',
            '{"id":"s-over-2","product_id":"p-oversale","product_name":"Phone Last 2","quantity":2,"unit_price":2000000,"total":4000000}'::jsonb,
            '[{"id":"p-oversale","delta":-2,"new_stock":0,"op_id":"sale_create:s-over-2:p-oversale"}]'::jsonb
          );
        `)
      ]);
      const fulfilled = parallelResults.filter((r) => r.status === 'fulfilled');
      const rejected = parallelResults.filter((r) => r.status === 'rejected');
      assert.strictEqual(fulfilled.length, 1, 'Exactly 1 concurrent sale of last 2 units may succeed');
      assert.strictEqual(rejected.length, 1, 'Second concurrent oversale MUST be rejected');
      assert.match(rejected[0].reason.message, /Omborda yetarli qoldiq mavjud emas/);
      assert.strictEqual(runPsql(db, `SELECT count(*) FROM public.sales WHERE product_id='p-oversale';`), '1', 'Rejected sale must roll back completely');
      assert.strictEqual(runPsql(db, `SELECT stock || '|' || status FROM public.products WHERE id='p-oversale';`), '0|Tugagan');
    });

    await test('5A. Atomic cancelSale: oddiy, bonusli va grammli savdolar tiklanadi, takroriy bekor qilinmaydi, xatoda rollback', () => {
      runPsql(db, `
        INSERT INTO public.products (id, store_id, name, category, unit, price, cost_price, stock, min_stock, store_type, metadata) VALUES
          ('p-main', '${foodStore}', 'Qaymoq', 'Sut', 'dona', 25000, 20000, 10, 4, 'food', '{"lowStockThreshold": 4, "sufficientStockThreshold": 5}'::jsonb),
          ('p-bonus', '${foodStore}', 'Non', 'Non', 'dona', 5000, 3000, 10, 4, 'food', '{"lowStockThreshold": 4, "sufficientStockThreshold": 5}'::jsonb),
          ('p-gram', '${foodStore}', 'Saryog', 'Sut', 'kg', 90000, 75000, 5, 1, 'food', '{"lowStockThreshold": 1, "sufficientStockThreshold": 2}'::jsonb);
      `);

      // Bonusli + grammli savdolar yaratish
      runPsql(db, `
        SET LOCAL ROLE authenticated;
        SET LOCAL "request.jwt.claim.sub" = '${ownerId}';
        SELECT public.pos_upsert_sale_with_stock_rpc(
          '${foodStore}',
          '{"id":"s-bonus-1","product_name":"Qaymoq + Non","quantity":3,"unit_price":25000,"total":50000}'::jsonb,
          '[{"id":"p-main","delta":-2,"op_id":"s-bonus-1:m"},{"id":"p-bonus","delta":-1,"op_id":"s-bonus-1:b"}]'::jsonb
        );
        SELECT public.pos_upsert_sale_with_stock_rpc(
          '${foodStore}',
          '{"id":"s-gram-1","product_id":"p-gram","product_name":"Saryog","quantity":1,"unit":"kg","unit_price":45000,"total":45000}'::jsonb,
          '[{"id":"p-gram","delta":-0.5,"op_id":"s-gram-1:g"}]'::jsonb
        );
      `);
      assert.strictEqual(runPsql(db, `SELECT stock FROM public.products WHERE id='p-main';`), '8');
      assert.strictEqual(runPsql(db, `SELECT stock FROM public.products WHERE id='p-bonus';`), '9');
      assert.strictEqual(runPsql(db, `SELECT stock FROM public.products WHERE id='p-gram';`), '4.5');

      // 1) Bonusli savdoni atomik bekor qilish
      const cancelBonusRes = JSON.parse(
        runPsql(db, `
          SET LOCAL ROLE authenticated;
          SET LOCAL "request.jwt.claim.sub" = '${ownerId}';
          SELECT public.pos_cancel_sale_with_stock_rpc(
            '${foodStore}',
            's-bonus-1',
            '[{"id":"p-main","delta":2,"op_id":"c-bonus-m"},{"id":"p-bonus","delta":1,"op_id":"c-bonus-b"}]'::jsonb
          );
        `).split(/\r?\n/).pop()
      );
      assert.strictEqual(cancelBonusRes.restored, true);
      assert.strictEqual(cancelBonusRes.already_cancelled, false);
      assert.strictEqual(runPsql(db, `SELECT stock FROM public.products WHERE id='p-main';`), '10');
      assert.strictEqual(runPsql(db, `SELECT stock FROM public.products WHERE id='p-bonus';`), '10');
      assert.strictEqual(runPsql(db, `SELECT count(*) FROM public.sales WHERE id='s-bonus-1';`), '0');

      // 2) Takroriy bekor qilish -> stock qayta oshmaydi!
      const repeatCancelRes = JSON.parse(
        runPsql(db, `
          SET LOCAL ROLE authenticated;
          SET LOCAL "request.jwt.claim.sub" = '${ownerId}';
          SELECT public.pos_cancel_sale_with_stock_rpc(
            '${foodStore}',
            's-bonus-1',
            '[{"id":"p-main","delta":2,"op_id":"c-bonus-m-retry"},{"id":"p-bonus","delta":1,"op_id":"c-bonus-b-retry"}]'::jsonb
          );
        `).split(/\r?\n/).pop()
      );
      assert.strictEqual(repeatCancelRes.already_cancelled, true);
      assert.strictEqual(repeatCancelRes.restored, false);
      assert.strictEqual(runPsql(db, `SELECT stock FROM public.products WHERE id='p-main';`), '10');
      assert.strictEqual(runPsql(db, `SELECT stock FROM public.products WHERE id='p-bonus';`), '10');

      // 3) Grammli savdoni bekor qilish -> 0.5 kg to'g'ri tiklanadi (4.5 -> 5)
      runPsql(db, `
        SET LOCAL ROLE authenticated;
        SET LOCAL "request.jwt.claim.sub" = '${ownerId}';
        SELECT public.pos_cancel_sale_with_stock_rpc(
          '${foodStore}',
          's-gram-1',
          '[{"id":"p-gram","delta":0.5,"op_id":"c-gram-1"}]'::jsonb
        );
      `);
      assert.strictEqual(runPsql(db, `SELECT stock FROM public.products WHERE id='p-gram';`), '5');

      // 4) RLS / begona foydalanuvchi bloklanadi + xatoda to'liq rollback
      runPsql(db, `
        SET LOCAL ROLE authenticated;
        SET LOCAL "request.jwt.claim.sub" = '${ownerId}';
        SELECT public.pos_upsert_sale_with_stock_rpc(
          '${foodStore}',
          '{"id":"s-rollback-1","product_id":"p-main","product_name":"Qaymoq","quantity":1,"unit_price":25000,"total":25000}'::jsonb,
          '[{"id":"p-main","delta":-1,"op_id":"s-rb-1"}]'::jsonb
        );
      `);
      assert.strictEqual(runPsql(db, `SELECT stock FROM public.products WHERE id='p-main';`), '9');

      // Stranger blocked
      assert.throws(() => {
        runPsql(db, `
          SET LOCAL ROLE authenticated;
          SET LOCAL "request.jwt.claim.sub" = '${strangerId}';
          SELECT public.pos_cancel_sale_with_stock_rpc('${foodStore}', 's-rollback-1', '[{"id":"p-main","delta":1}]'::jsonb);
        `);
      }, /Ruxsat rad etildi/);
      assert.strictEqual(runPsql(db, `SELECT count(*) FROM public.sales WHERE id='s-rollback-1';`), '1');
      assert.strictEqual(runPsql(db, `SELECT stock FROM public.products WHERE id='p-main';`), '9');

      // Invalid delta inside _pos_apply_stock_updates causes full PostgreSQL transaction rollback (DELETE rolled back too!)
      assert.throws(() => {
        runPsql(db, `
          SET LOCAL ROLE authenticated;
          SET LOCAL "request.jwt.claim.sub" = '${ownerId}';
          SELECT public.pos_cancel_sale_with_stock_rpc(
            '${foodStore}',
            's-rollback-1',
            '[{"id":"p-main","delta":"NOT_A_NUMBER","op_id":"c-rb-bad"}]'::jsonb
          );
        `);
      });
      assert.strictEqual(runPsql(db, `SELECT count(*) FROM public.sales WHERE id='s-rollback-1';`), '1', 'Rollback must preserve sale row on failure');
      assert.strictEqual(runPsql(db, `SELECT stock FROM public.products WHERE id='p-main';`), '9', 'Rollback must preserve product stock on failure');
    });
  } finally {
    try { runPsql('postgres', `DROP DATABASE IF EXISTS ${db} WITH (FORCE);`); } catch {}
    if (ownedPgProc) {
      try { ownedPgProc.kill('SIGKILL'); } catch {}
      await sleep(300);
      try { fs.rmSync(ownedDataDir, { recursive: true, force: true }); } catch {}
    }
  }
}

console.log(`\n🎉 ALL 5 AUDIT FIX VERIFICATION TESTS PASSED (${passed}/${passed})!`);
