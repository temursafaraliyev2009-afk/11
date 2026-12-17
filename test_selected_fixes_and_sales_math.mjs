import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  getProductTotalGrams,
  splitGramUnitStockParts,
  composeGramUnitStockFromParts,
  applyGramUnitStockDelta,
  formatGramUnitStockLines
} from './src/utils/weightUtils.js';
import {
  createEmptySlots,
  setSlotProductSelection,
  updateSlotQuantity,
  validateAndBuildQuickSale
} from './src/utils/quickSaleUtils.js';
import {
  fromDBProduct,
  toDBSale,
  decodeSaleNoteAndItems
} from './src/services/supabaseDataService.js';
import {
  isInsufficientStockCloudError,
  rollbackRejectedSaleState,
  enqueueOutboxOp,
  readOutboxQueue,
  writeOutboxQueue
} from './src/services/syncOutbox.js';
import {
  getSaleFinancials,
  aggregateSalesFinancials,
  buildPeriodFinancialReports,
  calculateReportPeriodExpenses,
  applyExpensesToReportChart
} from './src/utils/financeUtils.js';

let passed = 0;
let failed = 0;
function check(name, fn) {
  try {
    fn();
    console.log(`✅ [PASS] ${name}`);
    passed += 1;
  } catch (err) {
    console.error(`❌ [FAIL] ${name}:`, err?.message || err);
    failed += 1;
  }
}

// ── 1. LEGACY GRAM PRODUCT & EDIT MODAL PRECISION ──
check('1. Legacy gram product missing metadata.stockGrams backfilled cleanly in fromDBProduct', () => {
  const dbRow = {
    id: 'p-legacy-gram',
    store_id: 's-1',
    name: 'Pishloq',
    price: 45000,
    cost_price: 30000,
    stock: 2,
    unit: 'gramm',
    category: 'Oziq-ovqat',
    metadata: { unitWeightGrams: 1500 } // missing stockGrams
  };
  const prod = fromDBProduct(dbRow);
  assert.equal(prod.unitWeightGrams, 1500);
  assert.equal(getProductTotalGrams(prod), 3000);
  assert.equal(splitGramUnitStockParts(prod).totalGrams, 3000);
});

check('2. 0.015g snap & splitGramUnitStockParts / composeGramUnitStockFromParts (no 99.583 fractional dona)', () => {
  // 149500.5g @ 1500g => 99 dona + 1000.5g
  const parts1 = splitGramUnitStockParts({ stock: 99.667, stockGrams: 149500.5, unitWeightGrams: 1500 }, 1500);
  assert.equal(parts1.wholeUnits, 99);
  assert.equal(parts1.remainderGrams, 1000.5);
  assert.deepEqual(
    formatGramUnitStockLines({ stock: 99.667, stockGrams: 149500.5, unitWeightGrams: 1500 }, 1500).lines,
    ['99 dona', '1 000,5 gramm']
  );

  // Compose back from integer 99 + 1000.5g
  const composed = composeGramUnitStockFromParts(99, 1000.5, 1500);
  assert.equal(composed.wholeUnits, 99);
  assert.equal(composed.remainderGrams, 1000.5);
  assert.equal(composed.stockGrams, 149500.5);

  // 1500g - 500g = 1000g -> 0 whole + 1000g; 99 ta + 500g -> 99 whole + 500g
  const parts2 = splitGramUnitStockParts({ stock: 99.333333, stockGrams: 149000, unitWeightGrams: 1500 }, 1500);
  assert.equal(parts2.wholeUnits, 99);
  assert.equal(parts2.remainderGrams, 500);

  // 0.015g snap: 0.333333 * 1500 = 499.9995 -> snaps to 500
  const snapped = getProductTotalGrams({ stock: 0.333333, unitWeightGrams: 1500 }, 1500);
  assert.equal(snapped, 500);
});

check('3. quickSaleUtils single-item gram maxGrams allows selling exact 500g when 500g remains (not 499g)', () => {
  const prod = {
    id: 'p-gram-500',
    name: 'Kolbasa',
    price: 30000,
    costPrice: 21000,
    stock: 0.333333,
    stockGrams: 500,
    unit: 'gramm',
    unitWeightGrams: 1500
  };
  const res = validateAndBuildQuickSale({
    isSlotsExpanded: false,
    selectedProduct: prod.id,
    saleQty: '500',
    products: [prod],
    promotions: [],
    paymentType: 'Naqd'
  });
  assert.equal(res.ok, true, res.error || 'Expected 500g sale to succeed');
  assert.equal(res.payload.items[0].soldGrams, 500);
  assert.equal(res.payload.total, 10000);
});

// ── 2. OFFLINE OVERSELL, OUTBOX LOCK & STATIC INVARIANTS ──
check('4. Offline oversell detection & rollbackRejectedSaleState restores stock & removes only rejected sale', () => {
  assert.equal(isInsufficientStockCloudError({ code: '23514', message: 'Omborda yetarli qoldiq yo‘q' }), true);
  assert.equal(isInsufficientStockCloudError({ code: '500', message: 'Failed to fetch' }), false);

  const rejectedSale = {
    id: 'sale-rejected',
    items: [{ productId: 'p1', qty: 1, isGramUnitSale: true, soldGrams: 500 }]
  };
  const validSale = { id: 'sale-valid', productId: 'p1', qty: 1 };
  const products = [{ id: 'p1', stock: 0, stockGrams: 0, unit: 'gramm', unitWeightGrams: 1500 }];

  const { nextSales, nextProducts } = rollbackRejectedSaleState(rejectedSale, [rejectedSale, validSale], products);
  assert.equal(nextSales.length, 1);
  assert.equal(nextSales[0].id, 'sale-valid');
  assert.equal(nextProducts[0].stockGrams, 500);
  assert.equal(Math.round(nextProducts[0].stock * 1000) / 1000, 0.333);
});

check('5. toDBSale preserves exactQty when qty <= 0 (L3) & StoreContext/UI/LOW invariants', () => {
  const dbZeroSale = toDBSale({ id: 's-0', productName: 'To‘lov', qty: 0, price: 50000, total: 50000 }, 'store-1');
  const decoded = decodeSaleNoteAndItems(dbZeroSale.note);
  assert.equal(decoded.meta.exactQty, 0);

  const storeCtx = fs.readFileSync(path.resolve('src/context/StoreContext.jsx'), 'utf8');
  assert.ok(storeCtx.includes('while (flushLockRef.current)'), 'Outbox flush must use while(flushLockRef.current)');
  assert.ok(storeCtx.includes('isInsufficientStockCloudError(err)'), 'Outbox flush must handle oversell errors');
  assert.ok(!storeCtx.includes('Number(saleData.qty) !== undefined'), 'L2 NaN bug must be removed');

  const authSrv = fs.readFileSync(path.resolve('server/authServer.js'), 'utf8');
  assert.ok(!authSrv.includes('cors({ origin: true'), 'CORS origin:true must be replaced by allowlist');
  assert.ok(authSrv.includes('allowedCorsOrigins'), 'CORS allowlist missing');

  const sidebar = fs.readFileSync(path.resolve('src/components/Sidebar.jsx'), 'utf8');
  assert.ok(sidebar.includes('aria-expanded={isOthersOpen}'), 'Sidebar Boshqalar button missing aria-expanded');

  const sw = fs.readFileSync(path.resolve('public/sw.js'), 'utf8');
  assert.ok(sw.includes('savatchi-app-shell-v2'), 'sw.js cache version must be bumped to v2');

  const inst = fs.readFileSync(path.resolve('src/pages/Installments.jsx'), 'utf8');
  assert.ok(!inst.includes('Kiyim-kechak</strong> do\'konlari uchun mo\'ljallangan'), 'Installments notice should list 4 allowed store types');

  const dash = fs.readFileSync(path.resolve('src/pages/Dashboard.jsx'), 'utf8');
  assert.ok(!dash.includes("{formatSaleItemQtyDisplay(sale)} • {sale.seller || 'Sotuvchi'}"), 'Dashboard today-modal-sales-list must not render qty/seller');

  const salesPage = fs.readFileSync(path.resolve('src/pages/Sales.jsx'), 'utf8');
  assert.ok(salesPage.includes('productNamesSet'), 'Sales.jsx must track unique productNamesSet for Sotilgan tovarlar');

  const reportsPage = fs.readFileSync(path.resolve('src/pages/Reports.jsx'), 'utf8');
  assert.ok(!reportsPage.includes('"Sof rentabellik"'), 'Reports.jsx must not contain Sof rentabellik');
});

// ── 3. ALL 12 INDEPENDENT SALES & FINANCIAL MATH SCENARIOS ──
const todayStr = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Tashkent' });

const baseProducts = [
  { id: 'p-olma', name: 'Olma', price: 10000, costPrice: 7000, stock: 50, unit: 'dona' },
  { id: 'p-banan', name: 'Banan', price: 20000, costPrice: 14000, stock: 30, unit: 'dona' },
  { id: 'p-chegirma', name: 'Sharbat', price: 10000, costPrice: 6000, discountPercent: 20, stock: 20, unit: 'dona' },
  { id: 'p-bonus', name: 'Sovg‘a stakan', price: 5000, costPrice: 2000, stock: 40, unit: 'dona' },
  { id: 'p-kolbasa', name: 'Kolbasa', price: 30000, costPrice: 21000, stock: 1, stockGrams: 1500, unit: 'gramm', unitWeightGrams: 1500 }
];

check('Math Scenario 1: Single product sale (1x Olma @ 10 000, cost 7 000 => rev 10 000, cost 7 000, profit 3 000)', () => {
  const res = validateAndBuildQuickSale({
    isSlotsExpanded: false,
    selectedProduct: 'p-olma',
    saleQty: '1',
    products: baseProducts,
    promotions: [],
    paymentType: 'Naqd'
  });
  assert.equal(res.ok, true);
  assert.equal(res.payload.total, 10000);
  const fin = getSaleFinancials({ ...res.payload, date: todayStr }, baseProducts);
  assert.equal(fin.revenue, 10000);
  assert.equal(fin.cost, 7000);
  assert.equal(fin.profit, 3000);
});

check('Math Scenario 2: Multiple product types in one sale (2x Olma + 1x Banan => rev 40 000, cost 28 000, profit 12 000)', () => {
  let slots = createEmptySlots(30);
  slots = setSlotProductSelection(slots, 0, 'p-olma', baseProducts, []);
  slots = updateSlotQuantity(slots, 0, 2, baseProducts, []);
  slots = setSlotProductSelection(slots, 1, 'p-banan', baseProducts, []);
  slots = updateSlotQuantity(slots, 1, 1, baseProducts, []);
  const res = validateAndBuildQuickSale({ isSlotsExpanded: true, slots, products: baseProducts, promotions: [], paymentType: 'Karta' });
  assert.equal(res.ok, true);
  assert.equal(res.payload.total, 40000);
  const fin = getSaleFinancials({ ...res.payload, date: todayStr }, baseProducts);
  assert.equal(fin.revenue, 40000);
  assert.equal(fin.cost, 28000);
  assert.equal(fin.profit, 12000);
});

check('Math Scenario 3: Multiple quantity of one product (5x Olma => rev 50 000, cost 35 000, profit 15 000)', () => {
  const res = validateAndBuildQuickSale({ isSlotsExpanded: false, selectedProduct: 'p-olma', saleQty: '5', products: baseProducts, promotions: [], paymentType: 'Naqd' });
  assert.equal(res.ok, true);
  assert.equal(res.payload.total, 50000);
  const fin = getSaleFinancials({ ...res.payload, date: todayStr }, baseProducts);
  assert.equal(fin.revenue, 50000);
  assert.equal(fin.cost, 35000);
  assert.equal(fin.profit, 15000);
});

check('Math Scenario 4: Discounted sale (2x Sharbat @ 10 000 with 20% off => 8 000 x 2 = 16 000, cost 12 000, profit 4 000)', () => {
  const res = validateAndBuildQuickSale({ isSlotsExpanded: false, selectedProduct: 'p-chegirma', saleQty: '2', products: baseProducts, promotions: [], paymentType: 'Naqd' });
  assert.equal(res.ok, true);
  assert.equal(res.payload.total, 16000);
  const fin = getSaleFinancials({ ...res.payload, date: todayStr }, baseProducts);
  assert.equal(fin.revenue, 16000);
  assert.equal(fin.cost, 12000);
  assert.equal(fin.profit, 4000);
});

check('Math Scenario 5: Promotion sale (1+1 same product Olma => 1 paid + 1 bonus, rev 10 000, paid cost 7 000, profit 3 000)', () => {
  const promos = [{ id: 'pr-1', mainProductId: 'p-olma', mainQty: 1, bonusProductId: 'p-olma', bonusQty: 1, promoType: '1+1', isActive: true }];
  let slots = createEmptySlots(30);
  slots = setSlotProductSelection(slots, 0, 'p-olma', baseProducts, promos);
  slots = updateSlotQuantity(slots, 0, 1, baseProducts, promos);
  const res = validateAndBuildQuickSale({ isSlotsExpanded: true, slots, products: baseProducts, promotions: promos, paymentType: 'Naqd' });
  assert.equal(res.ok, true);
  assert.equal(res.payload.total, 10000);
  assert.equal(res.payload.bonusItems.length, 1);
  assert.equal(res.payload.bonusItems[0].total, 0);
  const fin = getSaleFinancials({ ...res.payload, date: todayStr }, baseProducts);
  assert.equal(fin.revenue, 10000);
  assert.equal(fin.cost, 7000);
  assert.equal(fin.profit, 3000);
});

check('Math Scenario 6: Cross-product bonus item (2x Banan + 1x Sovg‘a stakan bonus => rev 40 000, paid cost 28 000, profit 12 000)', () => {
  const promos = [{ id: 'pr-2', mainProductId: 'p-banan', mainQty: 2, bonusProductId: 'p-bonus', bonusQty: 1, promoType: '2+1', isActive: true }];
  let slots = createEmptySlots(30);
  slots = setSlotProductSelection(slots, 0, 'p-banan', baseProducts, promos);
  slots = updateSlotQuantity(slots, 0, 2, baseProducts, promos);
  const res = validateAndBuildQuickSale({ isSlotsExpanded: true, slots, products: baseProducts, promotions: promos, paymentType: 'Naqd' });
  assert.equal(res.ok, true);
  assert.equal(res.payload.total, 40000);
  const bonusItems = res.payload.items.filter(i => i.isBonus);
  assert.equal(bonusItems.length, 1);
  assert.equal(bonusItems[0].total, 0);
  const fin = getSaleFinancials({ ...res.payload, date: todayStr }, baseProducts);
  assert.equal(fin.revenue, 40000);
  assert.equal(fin.cost, 28000);
  assert.equal(fin.profit, 12000);
});

check('Math Scenario 7: Agreed total (Kelishilgan summa 35 000 on 40 000 auto => rev 35 000, cost 28 000, profit 7 000)', () => {
  let slots = createEmptySlots(30);
  slots = setSlotProductSelection(slots, 0, 'p-banan', baseProducts, []);
  slots = updateSlotQuantity(slots, 0, 2, baseProducts, []);
  const res = validateAndBuildQuickSale({
    isSlotsExpanded: true,
    slots,
    products: baseProducts,
    promotions: [],
    paymentType: 'Naqd',
    agreedTotal: 35000
  });
  assert.equal(res.ok, true);
  assert.equal(res.payload.total, 35000);
  assert.equal(res.payload.agreedTotal, 35000);
  const fin = getSaleFinancials({ ...res.payload, date: todayStr }, baseProducts);
  assert.equal(fin.revenue, 35000);
  assert.equal(fin.cost, 28000);
  assert.equal(fin.profit, 7000);
});

check('Math Scenario 8: Cash, Card & Transfer payment splits aggregate accurately', () => {
  const sCash = { id: 's1', productId: 'p-olma', qty: 1, price: 10000, total: 10000, costPrice: 7000, paymentType: 'Naqd', date: todayStr };
  const sCard = { id: 's2', productId: 'p-banan', qty: 1, price: 20000, total: 20000, costPrice: 14000, paymentType: 'Karta', date: todayStr };
  const sTrans = { id: 's3', productId: 'p-olma', qty: 3, price: 10000, total: 30000, costPrice: 7000, paymentType: "Pul o'tkazmasi", date: todayStr };
  const agg = aggregateSalesFinancials([sCash, sCard, sTrans], baseProducts, todayStr);
  assert.equal(agg.revenue, 60000);
  assert.equal(agg.cashSales, 10000);
  assert.equal(agg.cardSales, 20000);
  assert.equal(agg.transferSales, 30000);
  assert.equal(agg.cost, 42000);
  assert.equal(agg.profit, 18000);
});

check('Math Scenario 9: Gram-unit sale (1500g @ 30 000, sell 500g => rev 10 000, cost 7 000, profit 3 000, 1000g left)', () => {
  const res = validateAndBuildQuickSale({
    isSlotsExpanded: false,
    selectedProduct: 'p-kolbasa',
    saleQty: '500',
    products: baseProducts,
    promotions: [],
    paymentType: 'Naqd'
  });
  assert.equal(res.ok, true);
  assert.equal(res.payload.total, 10000);
  const fin = getSaleFinancials({ ...res.payload, date: todayStr }, baseProducts);
  assert.equal(fin.revenue, 10000);
  assert.equal(fin.cost, 7000);
  assert.equal(fin.profit, 3000);
  const after = applyGramUnitStockDelta(baseProducts[4], -500, 1500);
  assert.equal(after.newGrams, 1000);
});

check('Math Scenario 10: Cancelled sale contributes 0 to revenue/cost/profit & restores exact gram stock', () => {
  const cancelled = {
    id: 's-cancel',
    productId: 'p-kolbasa',
    qty: 0.333333,
    soldGrams: 500,
    isGramUnitSale: true,
    total: 10000,
    status: 'Qaytarilgan',
    date: todayStr
  };
  const fin = getSaleFinancials(cancelled, baseProducts);
  assert.equal(fin.revenue, 0);
  assert.equal(fin.cost, 0);
  assert.equal(fin.profit, 0);
  const restored = applyGramUnitStockDelta({ ...baseProducts[4], stock: 0.666667, stockGrams: 1000 }, 500, 1500);
  assert.equal(restored.newGrams, 1500);
});

check('Math Scenario 11: Consecutive sales + expenses (expenses reduce Yalpi foyda ONLY, NEVER Savdo tushumi)', () => {
  const s1 = { id: 's-a', productId: 'p-olma', qty: 2, price: 10000, total: 20000, costPrice: 7000, paymentType: 'Naqd', date: todayStr };
  const s2 = { id: 's-b', productId: 'p-banan', qty: 1, price: 20000, total: 20000, costPrice: 14000, paymentType: 'Karta', date: todayStr };
  const rep = buildPeriodFinancialReports([s1, s2], baseProducts, new Date());
  const periodExp = calculateReportPeriodExpenses([{ id: 'e1', amount: 5000, date: todayStr }], 'Bugun', new Date());
  assert.equal(rep['Bugun'].currentRevenue, 40000);
  assert.equal(rep['Bugun'].cost, 28000);
  assert.equal(rep['Bugun'].profit, 12000);
  assert.equal(periodExp, 5000);
  // Adjusted Yalpi foyda = 12000 - 5000 = 7000; Savdo tushumi stays 40000
  assert.equal(rep['Bugun'].profit - periodExp, 7000);
  const chart = applyExpensesToReportChart(rep['Bugun'].chartData, [{ id: 'e1', amount: 5000, date: todayStr }], 'Bugun', new Date());
  const totalChartRev = chart.reduce((s, p) => s + p.savdo, 0);
  const totalChartFoyda = chart.reduce((s, p) => s + p.foyda, 0);
  assert.equal(totalChartRev, 40000);
  assert.equal(totalChartFoyda, 7000);
});

check('Math Scenario 12: Offline outbox op_id idempotency & no double-counting in queue', () => {
  const mem = new Map();
  globalThis.localStorage = {
    getItem: (k) => mem.get(k) ?? null,
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k)
  };
  writeOutboxQueue('u-1', []);
  enqueueOutboxOp({
    opId: 'op-sale-1',
    userId: 'u-1',
    storeId: 's-1',
    entity: 'sales',
    action: 'upsert',
    recordId: 'sale-offline-1',
    payload: { record: { id: 'sale-offline-1', total: 10000 } }
  });
  enqueueOutboxOp({
    opId: 'op-sale-1',
    userId: 'u-1',
    storeId: 's-1',
    entity: 'sales',
    action: 'upsert',
    recordId: 'sale-offline-1',
    payload: { record: { id: 'sale-offline-1', total: 10000 } }
  });
  const q = readOutboxQueue('u-1');
  assert.equal(q.length, 1);
  assert.equal(q[0].opId, 'op-sale-1');
});

console.log(`\nSUMMARY: ${passed} PASS, ${failed} FAIL`);
if (failed > 0) process.exit(1);
