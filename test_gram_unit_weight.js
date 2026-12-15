import assert from 'assert';
import fs from 'fs';
import {
  DEFAULT_GRAM_UNIT_WEIGHT,
  isGramUnit,
  isGramUnitProduct,
  resolveProductUnitWeightGrams,
  parseGramUnitWeightInput,
  calculateGramUnitProductPricing,
  formatGramUnitDualQty,
  getProductTotalGrams,
  applyGramUnitStockDelta,
  splitGramUnitStockParts,
  formatGramUnitStockLines,
  formatProductStockDisplay,
  formatSaleItemQtyDisplay,
  isKgProductForGramSale,
  calculateWeightedProductPricing,
  roundStockQty
} from './src/utils/weightUtils.js';
import {
  createEmptySlots,
  setSlotProductSelection,
  updateSlotQuantity,
  calculateSlotsSummary,
  validateAndBuildQuickSale,
  expandInitialProductToSlots
} from './src/utils/quickSaleUtils.js';
import {
  toDBProduct,
  fromDBProduct,
  toDBSale,
  fromDBSale,
  formatRpcStockUpdates
} from './src/services/supabaseDataService.js';
import {
  enqueueOutboxOp,
  reconcileEntityWithCloud,
  hasPendingStockChangeForProduct,
  removeOutboxOp,
  readOutboxQueue,
  writeOutboxQueue
} from './src/services/syncOutbox.js';
import {
  buildProductDiffDetails,
  buildSaleActivitySummary
} from './src/utils/activityUtils.js';

let passed = 0;
function runTest(name, fn) {
  try {
    fn();
    passed++;
    console.log(`✅ PASS: ${name}`);
  } catch (err) {
    console.error(`❌ FAIL: ${name}\n`, err);
    process.exitCode = 1;
  }
}

runTest('1. Gramm mahsulot qo‘shish (Kolbasa 1400g = 50 000 so‘m) va Supabase metadata roundtrip', () => {
  const inputWeight = parseGramUnitWeightInput('1400');
  assert.strictEqual(inputWeight.ok, true);
  assert.strictEqual(inputWeight.grams, 1400);

  const product = {
    id: 'prod-kolbasa',
    name: 'Kolbasa',
    category: 'Go‘sht mahsulotlari',
    unit: 'gramm',
    unitWeightGrams: inputWeight.grams,
    price: 50000,
    costPrice: 38000,
    stock: 5,
    storeType: 'food'
  };

  assert.strictEqual(isGramUnitProduct(product), true);
  assert.strictEqual(isKgProductForGramSale(product, 'food'), false);

  const dbRow = toDBProduct(product, 'store-1');
  assert.strictEqual(dbRow.unit, 'gramm');
  assert.strictEqual(dbRow.metadata.unitWeightGrams, 1400);

  const restored = fromDBProduct({ ...dbRow, updated_at: '2026-12-14T10:00:00Z' });
  assert.strictEqual(restored.unit, 'gramm');
  assert.strictEqual(restored.unitWeightGrams, 1400);
  assert.strictEqual(restored.stock, 5);
  assert.strictEqual(formatProductStockDisplay(restored), '5 dona · 7 000 gramm');
});

runTest('2. Bo‘sh qoldirilganda standart 1000 gramm ishlatilishi va noto‘g‘ri qiymatlar rad etilishi', () => {
  assert.deepStrictEqual(parseGramUnitWeightInput(''), {
    ok: true,
    isEmpty: true,
    grams: DEFAULT_GRAM_UNIT_WEIGHT
  });
  assert.deepStrictEqual(parseGramUnitWeightInput(null), {
    ok: true,
    isEmpty: true,
    grams: 1000
  });
  assert.strictEqual(parseGramUnitWeightInput('0').ok, false);
  assert.strictEqual(parseGramUnitWeightInput('-500').ok, false);
  assert.strictEqual(parseGramUnitWeightInput('abc').ok, false);

  const legacyRow = {
    id: 'prod-legacy-gramm',
    store_id: 'store-1',
    name: 'Eski ziravor',
    unit: 'gramm',
    stock: 2,
    price: 12000,
    metadata: {}
  };
  const restoredLegacy = fromDBProduct(legacyRow);
  assert.strictEqual(restoredLegacy.unitWeightGrams, 1000);
  assert.strictEqual(resolveProductUnitWeightGrams(restoredLegacy), 1000);
  assert.strictEqual(formatProductStockDisplay(restoredLegacy), '2 dona · 2 000 gramm');
});

runTest('3. Yangi savdo hisob-kitobi: 700g = 25 000 so‘m (0,5 dona) va 1400g = 50 000 so‘m (1 dona)', () => {
  const kolbasa = {
    id: 'prod-kolbasa',
    name: 'Kolbasa',
    unit: 'gramm',
    unitWeightGrams: 1400,
    price: 50000,
    costPrice: 38000,
    stock: 5
  };

  const pricing700 = calculateGramUnitProductPricing(kolbasa, 700);
  assert.strictEqual(pricing700.grams, 700);
  assert.strictEqual(pricing700.donaQty, 0.5);
  assert.strictEqual(pricing700.finalTotal, 25000);
  assert.strictEqual(formatGramUnitDualQty(pricing700.donaQty, pricing700.grams), '0,5 dona · 700 gramm');

  const pricing1400 = calculateGramUnitProductPricing(kolbasa, 1400);
  assert.strictEqual(pricing1400.grams, 1400);
  assert.strictEqual(pricing1400.donaQty, 1);
  assert.strictEqual(pricing1400.finalTotal, 50000);
  assert.strictEqual(formatGramUnitDualQty(pricing1400.donaQty, pricing1400.grams), '1 dona · 1 400 gramm');

  // 2 dona = 2 800 gramm tekshiruvi
  assert.strictEqual(formatProductStockDisplay({ ...kolbasa, stock: 2 }), '2 dona · 2 800 gramm');

  // Single-mode quick sale payload + stock deduction
  const saleRes = validateAndBuildQuickSale({
    isSlotsExpanded: false,
    selectedProduct: 'prod-kolbasa',
    saleQty: '700',
    products: [kolbasa],
    storeType: 'food'
  });
  assert.strictEqual(saleRes.ok, true);
  assert.strictEqual(saleRes.payload.total, 25000);
  assert.strictEqual(saleRes.payload.qty, 0.5);
  assert.strictEqual(saleRes.payload.items[0].isGramUnitSale, true);
  assert.strictEqual(saleRes.payload.items[0].soldGrams, 700);
  assert.strictEqual(saleRes.payload.items[0].unitWeightGrams, 1400);
  assert.strictEqual(saleRes.payload.items[0].unitStandardPrice, 50000);

  const remainingStock = roundStockQty(kolbasa.stock - saleRes.payload.items[0].qty);
  assert.strictEqual(remainingStock, 4.5);
  assert.strictEqual(formatProductStockDisplay({ ...kolbasa, stock: remainingStock }), '4,5 dona · 6 300 gramm');
});

runTest('4. 30-slotli ko‘p mahsulotli savdoda gramm mahsulot (700g + 2100g limit va chegirma)', () => {
  const prods = [
    { id: 'kolbasa', name: 'Kolbasa', unit: 'gramm', unitWeightGrams: 1400, price: 50000, costPrice: 35000, stock: 2, discountPercent: 10 },
    { id: 'non', name: 'Non', unit: 'dona', price: 4000, costPrice: 2500, stock: 10 }
  ];

  let slots = expandInitialProductToSlots('kolbasa', '700', prods, [], 'food');
  assert.strictEqual(slots[0].isGramUnitSale, true);
  assert.strictEqual(slots[0].qty, 700);

  slots = setSlotProductSelection(slots, 1, 'non', prods, [], 'food');
  slots = setSlotProductSelection(slots, 2, 'kolbasa', prods, [], 'food');
  assert.strictEqual(slots[2].qty, '');

  // Qolgan zaxira 2 dona (2800g) - 700g = 2100g. 2500g kiritilsa 2100g ga cheklanadi
  slots = updateSlotQuantity(slots, 2, 2500, prods, [], 'food');
  assert.strictEqual(slots[2].qty, 2100);

  const summary = calculateSlotsSummary(slots, prods, [], 'food');
  assert.strictEqual(summary.canSubmit, true);
  // slot0: 50000 * 700 / 1400 = 25000, -10% = 22500 (0.5 dona)
  // slot1: 4000 (1 dona)
  // slot2: 50000 * 2100 / 1400 = 75000, -10% = 67500 (1.5 dona)
  assert.strictEqual(summary.totalAmount, 22500 + 4000 + 67500);
});

runTest('5. Tarixiy snapshot: standart og‘irlik keyinroq o‘zgartirilganda eski savdo va chek o‘zgarmasligi', () => {
  const kolbasaV1 = {
    id: 'prod-kolbasa',
    name: 'Kolbasa',
    unit: 'gramm',
    unitWeightGrams: 1400,
    price: 50000,
    stock: 5
  };

  const saleRes = validateAndBuildQuickSale({
    isSlotsExpanded: false,
    selectedProduct: 'prod-kolbasa',
    saleQty: 700,
    products: [kolbasaV1],
    storeType: 'food'
  });
  const saleRecord = {
    id: 's-1',
    productId: 'prod-kolbasa',
    product: 'Kolbasa',
    unit: 'gramm',
    qty: 0.5,
    price: 50000,
    total: 25000,
    isGramUnitSale: true,
    soldGrams: 700,
    unitWeightGrams: 1400,
    unitStandardPrice: 50000,
    items: saleRes.payload.items,
    paymentType: 'Naqd',
    seller: 'Ali'
  };

  // Supabase savdo envelope roundtrip
  const dbSale = toDBSale(saleRecord, 'store-1');
  const loadedSale = fromDBSale({ ...dbSale, updated_at: '2026-12-14T12:00:00Z' });
  assert.strictEqual(loadedSale.isGramUnitSale, true);
  assert.strictEqual(loadedSale.soldGrams, 700);
  assert.strictEqual(loadedSale.unitWeightGrams, 1400);
  assert.strictEqual(loadedSale.qty, 0.5);
  assert.strictEqual(loadedSale.items[0].soldGrams, 700);
  assert.strictEqual(loadedSale.items[0].unitWeightGrams, 1400);

  // Keyinroq mahsulot standart og'irligi 1400 -> 2000 g ga o'zgartirildi
  const kolbasaV2 = { ...kolbasaV1, unitWeightGrams: 2000, stock: 4.5 };
  const diff = buildProductDiffDetails(kolbasaV1, kolbasaV2);
  assert.ok(diff.changes.some(c => c.field === 'unitWeightGrams' && c.after.includes('2 000 gramm')));

  // Eski savdo yozuvi va faoliyat tarixi ESKI 1400g / 700g / 0,5 dona snapshotini saqlashi shart
  assert.strictEqual(formatSaleItemQtyDisplay(loadedSale.items[0], kolbasaV2), '0,5 dona · 700 gramm');
  const activitySummary = buildSaleActivitySummary(loadedSale, [
    { id: 'prod-kolbasa', name: 'Kolbasa', oldStock: 5, newStock: 4.5, unit: 'gramm', unitWeightGrams: 1400 }
  ]);
  assert.strictEqual(activitySummary.items[0].soldGrams, 700);
  assert.strictEqual(activitySummary.items[0].unitWeightGrams, 1400);
  assert.ok(activitySummary.detail.includes('0,5 dona · 700 gramm'), `Detailda dual qiymat bo'lishi kerak: ${activitySummary.detail}`);
  assert.ok(activitySummary.detail.includes('25 000 so‘m'), `Detailda summa bo'lishi kerak: ${activitySummary.detail}`);
  assert.ok(activitySummary.changes[0].before.includes('5 dona · 7 000 gramm'));
  assert.ok(activitySummary.changes[0].after.includes('4,5 dona · 6 300 gramm'));
});

runTest('6. Boshqa o‘lchov birliklari (kg, dona) o‘zgarmaganligi', () => {
  const kgProd = { id: 'olma', name: 'Olma', unit: 'kg', price: 15000, stock: 10 };
  assert.strictEqual(isGramUnitProduct(kgProd), false);
  assert.strictEqual(isKgProductForGramSale(kgProd, 'food'), true);
  assert.strictEqual(calculateWeightedProductPricing(kgProd, 500).finalTotal, 7500);
  assert.strictEqual(formatProductStockDisplay(kgProd), '10 kg');

  const donaProd = { id: 'non', name: 'Non', unit: 'dona', price: 4000, stock: 12 };
  assert.strictEqual(isGramUnitProduct(donaProd), false);
  assert.strictEqual(formatProductStockDisplay(donaProd), '12 dona');
});

runTest('7. Dashboard "TEZKOR AMALLAR" 1-3 kartalar yaxshilangani va 4-karta tegilmaganligi', () => {
  const dashSrc = fs.readFileSync('./src/pages/Dashboard.jsx', 'utf8');
  const startIdx = dashSrc.indexOf('{/* Tile 1: Yangi savdo */}');
  const tile4Idx = dashSrc.indexOf('{/* Tile 4: Buyurtma qo\'shish */}');
  const endIdx = dashSrc.indexOf('</div>\n          </div>\n        </div>\n\n        {/* Column 2:', tile4Idx);
  assert.ok(startIdx > 0 && tile4Idx > startIdx && endIdx > tile4Idx, 'TEZKOR AMALLAR bloklari topilishi kerak');

  const firstThreeBlock = dashSrc.slice(startIdx, tile4Idx);
  assert.ok(firstThreeBlock.includes('bg-gradient-to-b from-emerald-50/95'), 'Tile 1 gradient yaxshilangan bo‘lishi kerak');
  assert.ok(firstThreeBlock.includes('dark:from-emerald-950/50'), 'Tile 1 dark/kechki tema qo‘llab-quvvatlashi kerak');
  assert.ok(firstThreeBlock.includes('dark:from-blue-950/50'), 'Tile 2 dark/kechki tema qo‘llab-quvvatlashi kerak');
  assert.ok(firstThreeBlock.includes('dark:from-amber-950/50'), 'Tile 3 dark/kechki tema qo‘llab-quvvatlashi kerak');

  const tile4Block = dashSrc.slice(tile4Idx, endIdx);
  assert.ok(
    tile4Block.includes('className="bg-purple-50/80 dark:bg-purple-950/35 hover:bg-purple-100 dark:hover:bg-purple-950/55 p-4 rounded-2xl text-center border border-purple-100 dark:border-purple-700/40 transition-all group flex flex-col items-center justify-center space-y-2 cursor-pointer"'),
    '4-karta (Buyurtma qo‘shish) dizayniga umuman tegilmagan bo‘lishi shart'
  );
  assert.ok(dashSrc.includes('isGramUnitProduct(p) ? formatProductStockDisplay(p)'), 'Dashboard ombor qoldig‘i dual ko‘rsatilishi kerak');
});

runTest('8. Ombor va tahrirlash oynasi gramm qoldig‘i formati (1500g barcha misollar + 30-slot qidiruv)', () => {
  const cases = [
    { stock: 46700 / 1500, expectedWhole: 31, expectedRem: 200, expectedLines: ['31 dona', '200 gramm'] },
    { stock: 99.667, expectedWhole: 99, expectedRem: 1000.5, expectedLines: ['99 dona', '1 000,5 gramm'] },
    { stock: 30, expectedWhole: 30, expectedRem: 0, expectedLines: ['30 dona'] },
    { stock: 31, expectedWhole: 31, expectedRem: 0, expectedLines: ['31 dona'] },
    { stock: 1, expectedWhole: 1, expectedRem: 0, expectedLines: ['1 dona'] },
    { stock: 0.8, expectedWhole: 0, expectedRem: 1200, expectedLines: ['1 200 gramm'] }
  ];

  for (const c of cases) {
    const res = formatGramUnitStockLines(c.stock, 1500);
    assert.strictEqual(res.wholeUnits, c.expectedWhole, `wholeUnits mismatch for stock=${c.stock}`);
    assert.strictEqual(res.remainderGrams, c.expectedRem, `remainderGrams mismatch for stock=${c.stock}`);
    assert.ok(res.remainderGrams >= 0 && res.remainderGrams < 1500, '0 <= ortiqcha gramm < unitWeightGrams sharti');
    assert.deepStrictEqual(res.lines, c.expectedLines, `lines mismatch for stock=${c.stock}`);
  }

  const invSrc = fs.readFileSync('./src/pages/Inventory.jsx', 'utf8');
  const invPageSrc = fs.readFileSync('./src/pages/InventoryPage.jsx', 'utf8');
  const modalSrc = fs.readFileSync('./src/components/QuickActionModal.jsx', 'utf8');

  assert.ok(invSrc.includes('formatGramUnitStockLines(\n                        { ...editingProduct, stock: stockNum, unitWeightGrams: wc.grams }') || invSrc.includes('formatGramUnitStockLines('), 'Edit modal bir xil yordamchidan foydalanishi kerak');
  assert.ok(!invSrc.includes('formatGramUnitDualQty(stockNum'), 'Edit modal eski kasr dona formatini ishlatmasligi kerak');
  assert.ok(!invSrc.includes('Standart: 1000 g') && !invPageSrc.includes('Standart: 1000 g') && !modalSrc.includes('Standart: 1000 g'), 'Standart: 1000 g yozuvi Bo‘sh qolsa: 1000 g ga almashtirilgan bo‘lishi kerak');
  assert.ok(invSrc.includes('Bo‘sh qolsa: 1000 g') && invPageSrc.includes('Bo‘sh qolsa: 1000 g') && modalSrc.includes('Bo‘sh qolsa: 1000 g'));
  assert.ok(modalSrc.includes('data-testid="pos-slots-search-input"'), '30 talik slotlar ustida qidiruv maydoni mavjud bo‘lishi kerak');
});

runTest('9. Gramm mahsulotlari qoldiq hisoblash barcha 6 ta jadval ssenariysi + ketma-ket savdo va bekor qilish', () => {
  const scenarios = [
    { unitW: 1500, initialGrams: 1500, sellGrams: 500, expectedRemaining: 1000, expectedPrice: 10000 },
    { unitW: 1500, initialGrams: 1500, sellGrams: 700, expectedRemaining: 800, expectedPrice: 14000 },
    { unitW: 1500, initialGrams: 3000, sellGrams: 500, expectedRemaining: 2500, expectedPrice: 10000 },
    { unitW: 1400, initialGrams: 7000, sellGrams: 700, expectedRemaining: 6300, expectedPrice: 15000 },
    { unitW: 1000, initialGrams: 5000, sellGrams: 250, expectedRemaining: 4750, expectedPrice: 7500 },
    { unitW: 1400, initialGrams: 2800, sellGrams: 1400, expectedRemaining: 1400, expectedPrice: 30000 }
  ];

  for (const s of scenarios) {
    const prod = {
      id: `p-${s.unitW}-${s.initialGrams}`,
      name: 'Test mahsulot',
      unit: 'gramm',
      unitWeightGrams: s.unitW,
      price: 30000,
      stock: roundStockQty(s.initialGrams / s.unitW),
      stockGrams: s.initialGrams
    };

    const saleBuild = validateAndBuildQuickSale({
      isSlotsExpanded: false,
      selectedProduct: prod.id,
      saleQty: s.sellGrams,
      products: [prod],
      storeType: 'food'
    });
    assert.strictEqual(saleBuild.ok, true, `Sotuv muvaffaqiyatli bo‘lishi kerak (${s.sellGrams}g)`);
    assert.strictEqual(saleBuild.payload.total, s.expectedPrice, 'Savdo summasi aniq bo‘lishi kerak');

    const deduct = applyGramUnitStockDelta(prod, -s.sellGrams);
    assert.strictEqual(deduct.newGrams, s.expectedRemaining, `${s.initialGrams} - ${s.sellGrams} = ${s.expectedRemaining}`);

    const afterProd = { ...prod, stock: deduct.newStock, stockGrams: deduct.newGrams };
    const parts = splitGramUnitStockParts(afterProd);
    assert.strictEqual(parts.totalGrams, s.expectedRemaining);
    assert.strictEqual(parts.wholeUnits, Math.floor(s.expectedRemaining / s.unitW));
    assert.strictEqual(parts.remainderGrams, s.expectedRemaining % s.unitW);

    // Savdoni bekor qilganda qoldiq aynan boshlang'ich holatga qaytishi kerak
    const restored = applyGramUnitStockDelta(afterProd, s.sellGrams);
    assert.strictEqual(restored.newGrams, s.initialGrams);
    assert.strictEqual(restored.newStock, roundStockQty(s.initialGrams / s.unitW));
  }

  // Ketma-ket sotuvlar: 1500g -> -500g -> 1000g -> -500g -> 500g (hech qachon 501g emas!)
  let seqProd = { id: 'seq-1', name: 'Kolbasa', unit: 'gramm', unitWeightGrams: 1500, price: 30000, stock: 1, stockGrams: 1500 };
  const s1 = applyGramUnitStockDelta(seqProd, -500);
  assert.strictEqual(s1.newGrams, 1000);
  seqProd = { ...seqProd, stock: s1.newStock, stockGrams: s1.newGrams };

  const s2 = applyGramUnitStockDelta(seqProd, -500);
  assert.strictEqual(s2.newGrams, 500);
  assert.notStrictEqual(s2.newGrams, 501);
  seqProd = { ...seqProd, stock: s2.newStock, stockGrams: s2.newGrams };

  // Ikkala savdoni ketma-ket bekor qilish -> yana 1500g (1 dona)
  const r2 = applyGramUnitStockDelta(seqProd, 500);
  assert.strictEqual(r2.newGrams, 1000);
  const r1 = applyGramUnitStockDelta({ ...seqProd, stock: r2.newStock, stockGrams: r2.newGrams }, 500);
  assert.strictEqual(r1.newGrams, 1500);
  assert.strictEqual(r1.newStock, 1);
});

runTest('10. SyncOutbox 6-xona aniqligi, yangi additive SQL migratsiya va 30-slot JAMI HISOB', () => {
  const outboxSrc = fs.readFileSync('./src/services/syncOutbox.js', 'utf8');
  const oldSqlSrc = fs.readFileSync('./supabase/migrations/20261207_atomic_stock_delta_and_cancel_sale.sql', 'utf8');
  const newSqlSrc = fs.readFileSync('./supabase/migrations/20261216010000_exact_gram_unit_stock_precision.sql', 'utf8');
  const modalSrc = fs.readFileSync('./src/components/QuickActionModal.jsx', 'utf8');
  const storeSrc = fs.readFileSync('./src/context/StoreContext.jsx', 'utf8');

  assert.ok(!outboxSrc.includes('toFixed(3)'), 'syncOutbox.js da 3 xonali stock yaxlitlashi qolmasligi kerak');
  assert.ok(oldSqlSrc.includes('ROUND(GREATEST(0, v_candidate_stock), 3)'), 'Avval bajarilgan 20261207 migratsiya fayli qayta yozilmagan bo‘lishi kerak');
  assert.ok(newSqlSrc.includes('CREATE OR REPLACE FUNCTION public._pos_apply_stock_updates('), 'Yangi additive migratsiya _pos_apply_stock_updates ni yangilashi kerak');
  assert.ok(newSqlSrc.includes('ROUND(GREATEST(0, v_candidate_stock), 6)'), 'Yangi additive migratsiyada 6 xonali stock aniqligi bo‘lishi kerak');
  assert.ok(newSqlSrc.includes('delta_grams') && newSqlSrc.includes("'{stockGrams}'"), 'Yangi migratsiyada DB metadata.stockGrams va delta_grams qo‘llab-quvvatlanishi kerak');
  assert.ok(newSqlSrc.includes('CREATE OR REPLACE FUNCTION public.pos_cancel_sale_with_stock_rpc('), 'Bekor qilish RPC ham delta_grams ni tiklashi kerak');
  assert.ok(storeSrc.includes('applyGramUnitStockDelta('));

  const jamiBlockStart = modalSrc.indexOf('data-testid="sale-total-display"');
  const jamiBlockEnd = modalSrc.indexOf('</div>', jamiBlockStart);
  const jamiBlock = modalSrc.slice(jamiBlockStart, jamiBlockEnd);
  assert.ok(!jamiBlock.includes("t('unitPiece', 'dona')"), 'JAMI HISOB blokida dona ko‘rsatkichi olib tashlangan bo‘lishi kerak');
});

runTest('11. DB RPC va offline syncOutbox: 1500g - 500g = 1000g (va 1000g - 500g = 500g) mosligi', () => {
  // 1) formatRpcStockUpdates + toDBProduct/fromDBProduct roundtrip
  const initialProd = {
    id: 'prod-1500',
    storeId: 'store-food',
    name: 'Pishloq (1500g)',
    unit: 'gramm',
    unitWeightGrams: 1500,
    price: 30000,
    stock: 1,
    stockGrams: 1500,
    status: 'Kam'
  };
  const d1 = applyGramUnitStockDelta(initialProd, -500);
  const rpcUpdates1 = formatRpcStockUpdates([{
    id: initialProd.id,
    delta: d1.stockDelta,
    deltaGrams: -500,
    newStock: d1.newStock,
    newStockGrams: d1.newGrams,
    product: { ...initialProd, stockGrams: d1.newGrams },
    storeType: 'food',
    opId: 'sale_create:s1:prod-1500'
  }]);
  assert.strictEqual(rpcUpdates1[0].delta_grams, -500);
  assert.strictEqual(rpcUpdates1[0].new_stock_grams, 1000);
  assert.strictEqual(rpcUpdates1[0].new_stock, 0.666667);

  // 2) Simulyatsiya: SQL _pos_apply_stock_updates (20261216010000 migratsiya mantiqi bo'yicha)
  const simulateDbApplyStock = (dbRow, upd) => {
    const meta = { ...(dbRow.metadata || {}) };
    const unitW = Number(meta.unitWeightGrams) || 1000;
    const oldStock = Number(dbRow.stock) || 0;
    let oldGrams = Math.round(oldStock * unitW * 1000) / 1000;
    if (meta.stockGrams !== undefined && Math.abs((Number(meta.stockGrams) / unitW) - oldStock) <= 0.002) {
      oldGrams = Math.round(Number(meta.stockGrams) * 1000) / 1000;
    }
    let deltaGrams;
    if (upd.delta_grams !== undefined && upd.delta_grams !== null) {
      deltaGrams = Number(upd.delta_grams);
    } else {
      let calc = Number(upd.delta) * unitW;
      if (Math.abs(calc - Math.round(calc)) <= 0.015) calc = Math.round(calc);
      deltaGrams = calc;
    }
    const newGrams = Math.max(0, Math.round((oldGrams + deltaGrams) * 1000) / 1000);
    const newStock = roundStockQty(newGrams / unitW);
    return {
      ...dbRow,
      stock: newStock,
      metadata: { ...meta, stockGrams: newGrams }
    };
  };

  let dbProd = toDBProduct(initialProd, 'store-food');
  // Savdo #1: 1500g - 500g -> aynan 1000g
  dbProd = simulateDbApplyStock(dbProd, rpcUpdates1[0]);
  assert.strictEqual(dbProd.metadata.stockGrams, 1000);
  assert.strictEqual(dbProd.stock, 0.666667);
  const loadedAfter1 = fromDBProduct(dbProd);
  assert.strictEqual(loadedAfter1.stockGrams, 1000);
  assert.deepStrictEqual(formatGramUnitStockLines(loadedAfter1).lines, ['1 000 gramm']);

  // Savdo #2 (delta_grams bo'lmagan pos_adjust_product_stock_rpc yo'lidan ham tekshiramiz!)
  dbProd = simulateDbApplyStock(dbProd, { id: 'prod-1500', delta: -0.333333 });
  assert.strictEqual(dbProd.metadata.stockGrams, 500, '2-sotuvdan keyin ham 501g emas, aynan 500g qolishi shart');
  assert.strictEqual(dbProd.stock, 0.333333);

  // Bekor qilish (delta_grams: +500 x2) -> yana aynan 1500g (1 dona)
  dbProd = simulateDbApplyStock(dbProd, { id: 'prod-1500', delta: 0.333333, delta_grams: 500 });
  assert.strictEqual(dbProd.metadata.stockGrams, 1000);
  dbProd = simulateDbApplyStock(dbProd, { id: 'prod-1500', delta: 0.333334, delta_grams: 500 });
  assert.strictEqual(dbProd.metadata.stockGrams, 1500);
  assert.strictEqual(dbProd.stock, 1);

  // 3) Offline syncOutbox navbat + applyOutboxOverlay tekshiruvi
  const storeMem = {};
  globalThis.localStorage = {
    getItem: (k) => (k in storeMem ? storeMem[k] : null),
    setItem: (k, v) => { storeMem[k] = String(v); },
    removeItem: (k) => { delete storeMem[k]; }
  };
  const uid = 'u-test-gram';
  const sid = 'store-food';
  writeOutboxQueue(uid, []);
  enqueueOutboxOp({
    userId: uid,
    storeId: sid,
    entity: 'products',
    action: 'updateStock',
    recordId: initialProd.id,
    payload: { delta: -0.333333, deltaGrams: -500, newStock: 0.666667, newStockGrams: 1000, storeType: 'food' }
  });
  enqueueOutboxOp({
    userId: uid,
    storeId: sid,
    entity: 'products',
    action: 'updateStock',
    recordId: initialProd.id,
    payload: { delta: -0.333334, deltaGrams: -500, newStock: 0.333333, newStockGrams: 500, storeType: 'food' }
  });
  const queued = readOutboxQueue(uid);
  assert.strictEqual(queued.length, 1);
  assert.strictEqual(queued[0].payload.deltaGrams, -1000);

  const overlaid = reconcileEntityWithCloud(uid, sid, 'products', [initialProd], [initialProd]);
  assert.strictEqual(overlaid[0].stockGrams, 500);
  assert.strictEqual(overlaid[0].stock, 0.333333);
});

runTest('12. Offline F5, preserveServerStock, Realtime, op_id idempotency, bekor qilish va parallel savdo', () => {
  const storeMem = {};
  globalThis.localStorage = {
    getItem: (k) => (k in storeMem ? storeMem[k] : null),
    setItem: (k, v) => { storeMem[k] = String(v); },
    removeItem: (k) => { delete storeMem[k]; }
  };
  const uid = 'u-sync-7';
  const sid = 'store-food-sync';
  const baseProd = {
    id: 'p-gram-sync',
    storeId: sid,
    name: 'Pishloq (1500g)',
    unit: 'gramm',
    unitWeightGrams: 1500,
    price: 30000,
    stock: 1,
    stockGrams: 1500,
    status: 'Kam'
  };

  // 1) Offline 500g savdo -> localStorage 1000g -> F5 (boot local cache + server cloudList) -> 1000g (2x kamaymasin!)
  writeOutboxQueue(uid, []);
  const d500 = applyGramUnitStockDelta(baseProd, -500);
  const localOptimisticProd = { ...baseProd, stock: d500.newStock, stockGrams: d500.newGrams };
  const saleOp = enqueueOutboxOp({
    userId: uid,
    storeId: sid,
    entity: 'sales',
    action: 'upsert',
    recordId: 'sale-off-1',
    payload: {
      record: { id: 'sale-off-1', productId: baseProd.id, soldGrams: 500 },
      stockUpdates: [{ id: baseProd.id, delta: d500.stockDelta, deltaGrams: -500, newStock: d500.newStock, newStockGrams: d500.newGrams, opId: 'sale_create:sale-off-1:p-gram-sync' }]
    }
  });
  // F5 boot (source: 'local'): allaqachon 1000g -> qayta -500g ayirilmasin!
  const bootList = reconcileEntityWithCloud(uid, sid, 'products', [localOptimisticProd], [localOptimisticProd], { source: 'local' });
  assert.strictEqual(bootList[0].stockGrams, 1000, 'Boot F5 lokal 1000g ni ikki marta kamaytirmasligi kerak');
  // Cloud load (source: 'cloud'): serverda hali 1500g -> outbox sales stockUpdates qo'llanib 1000g chiqadi!
  const f5CloudList = reconcileEntityWithCloud(uid, sid, 'products', [baseProd], bootList, { source: 'cloud' });
  assert.strictEqual(f5CloudList[0].stockGrams, 1000, 'F5 da eski server qoldig‘i emas 1000g ko‘rinishi kerak');
  assert.strictEqual(f5CloudList[0].stock, 0.666667);

  // 2) Internet tiklanib savdo 1 marta yuborilgach -> outbox tozalanadi va lokal === server (1000g)
  removeOutboxOp(uid, saleOp.opId);
  const serverAfterSale = { ...baseProd, stock: 0.666667, stockGrams: 1000 };
  const afterFlush = reconcileEntityWithCloud(uid, sid, 'products', [serverAfterSale], f5CloudList, { source: 'cloud' });
  assert.strictEqual(afterFlush[0].stockGrams, 1000);
  assert.strictEqual(afterFlush[0].stock, 0.666667);

  // 3) Offline narx tahrirlash + parallel terminalda savdo (preserveServerStock RPC/fallback simulyatsiyasi)
  const metaRpcSql = fs.readFileSync('./supabase/migrations/20261216020000_preserve_server_stock_metadata_rpc.sql', 'utf8');
  assert.ok(metaRpcSql.includes('pos_upsert_product_metadata_preserve_stock_rpc') && metaRpcSql.includes("- 'stockGrams'"));
  enqueueOutboxOp({
    userId: uid,
    storeId: sid,
    entity: 'products',
    action: 'upsert',
    recordId: baseProd.id,
    payload: {
      record: { ...baseProd, price: 35000, stockGrams: 1500 },
      preserveServerStock: true
    }
  });
  // Boshqa terminal 1000g ga tushirgan server row bilan birlashtirganda narx 35000, stockGrams esa 1000 saqlanadi!
  const pendingState = hasPendingStockChangeForProduct(uid, sid, baseProd.id);
  assert.strictEqual(pendingState.hasStockChange, false);
  assert.strictEqual(pendingState.hasMetadataUpsert, true);
  const preservedMerge = reconcileEntityWithCloud(uid, sid, 'products', [serverAfterSale], f5CloudList, { source: 'cloud' });
  assert.strictEqual(preservedMerge[0].price, 35000);
  assert.strictEqual(preservedMerge[0].stockGrams, 1000, 'Eski 1500 stockGrams serverdagi 1000 ustidan yozilmasligi kerak');
  assert.strictEqual(preservedMerge[0].stock, 0.666667);
  writeOutboxQueue(uid, []);

  // 4) Realtime orqali fromDBProduct + yangi stockGrams kelishi (va eski row da stockGrams yo'q bo'lsa tozalanishi)
  const rtNormalized = fromDBProduct({
    id: baseProd.id,
    store_id: sid,
    name: baseProd.name,
    unit: 'gramm',
    stock: 0.666667,
    price: 35000,
    metadata: { unitWeightGrams: 1500, stockGrams: 1000 }
  });
  assert.strictEqual(rtNormalized.stockGrams, 1000);
  const rtNoSg = fromDBProduct({
    id: baseProd.id,
    store_id: sid,
    name: baseProd.name,
    unit: 'gramm',
    stock: 2,
    price: 35000,
    metadata: { unitWeightGrams: 1500 }
  });
  assert.strictEqual(Object.prototype.hasOwnProperty.call(rtNoSg, 'stockGrams'), false);
  assert.strictEqual(getProductTotalGrams(rtNoSg), 3000);

  // 5-7) Bir xil op_id takrorlanmasligi, bekor qilishda aniq tiklanish va parallel savdolar (simulyatsiya)
  const simOps = new Set();
  const simApply = (row, upd) => {
    const key = `${upd.op_id}`;
    if (key && simOps.has(key)) return row;
    if (key) simOps.add(key);
    const dRes = applyGramUnitStockDelta(fromDBProduct(row), upd.delta_grams);
    return { ...row, stock: dRes.newStock, metadata: { ...row.metadata, stockGrams: dRes.newGrams } };
  };
  let simDb = toDBProduct(baseProd, sid);
  // Parallel #1 (500g) + retry with same op_id -> faqat 1 marta ayriladi (1000g)
  simDb = simApply(simDb, { op_id: 'sale_create:s1:p1', delta_grams: -500 });
  simDb = simApply(simDb, { op_id: 'sale_create:s1:p1', delta_grams: -500 });
  assert.strictEqual(simDb.metadata.stockGrams, 1000);
  // Parallel #2 (300g) -> 700g
  simDb = simApply(simDb, { op_id: 'sale_create:s2:p1', delta_grams: -300 });
  assert.strictEqual(simDb.metadata.stockGrams, 700);
  // Bekor qilish #1 (+500g) -> 1200g, bekor qilish #2 (+300g) -> 1500g
  simDb = simApply(simDb, { op_id: 'sale_cancel:s1:p1', delta_grams: 500 });
  simDb = simApply(simDb, { op_id: 'sale_cancel:s2:p1', delta_grams: 300 });
  assert.strictEqual(simDb.metadata.stockGrams, 1500);
  assert.strictEqual(simDb.stock, 1);
});

console.log(`\nBarcha gramm o'lchov birligi testlari tugadi: ${passed}/12 muvaffaqiyatli.`);
