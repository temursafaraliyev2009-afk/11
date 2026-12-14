import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  ALLOWED_PROMO_TYPES,
  buildPromoTypeInfo,
  validatePromotionDraft,
  resolvePromotionsForPaidItems,
  computeInventoryPromotionBreakdown,
  computeInventoryPairedLayout
} from './src/utils/promotionUtils.js';
import {
  createEmptySlots,
  expandInitialProductToSlots,
  setSlotProductSelection,
  updateSlotQuantity,
  calculateSlotsSummary,
  validateAndBuildQuickSale,
  MAX_SALE_SLOTS
} from './src/utils/quickSaleUtils.js';
import { getSaleFinancials, aggregateSalesFinancials, getPaidSaleBreakdownLines } from './src/utils/financeUtils.js';
import { encodeSaleNoteWithItems, decodeSaleNoteAndItems, toDBSale, fromDBSale } from './src/services/supabaseDataService.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let passed = 0;
let failed = 0;

function runTest(name, fn) {
  try {
    fn();
    console.log(`✅ [PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`❌ [FAIL] ${name}`);
    console.error(`   Error: ${err.message}`);
    failed++;
  }
}

console.log('================================================================');
console.log('SAVATCHI — MAHSULOT BOG‘LASH VA BONUS AKSIYA TESTLARI');
console.log('================================================================\n');

const sampleProducts = [
  { id: 'prod-cream', name: 'Qaymoq', price: 25000, costPrice: 18000, stock: 40, unit: 'dona', emoji: '🥛' },
  { id: 'prod-bread', name: 'Non', price: 5000, costPrice: 3000, stock: 50, unit: 'dona', emoji: '🍞' },
  { id: 'prod-milk', name: 'Sut', price: 12000, costPrice: 9000, stock: 30, unit: 'litr', emoji: '🍼' },
  { id: 'prod-tea', name: 'Choy', price: 15000, costPrice: 10000, stock: 25, unit: 'quti', emoji: '🍵' },
  { id: 'prod-sugar', name: 'Shakar', price: 14000, costPrice: 11000, stock: 3, unit: 'kg', emoji: '🍬' }
];

// 1. 12 ta ruxsat etilgan aksiya turi va taqiqlangan turlar
runTest('1. Barcha 12 ta ruxsat etilgan aksiya turi qabul qilinishi va 2+3 kabilar bloklanishi', () => {
  assert.strictEqual(ALLOWED_PROMO_TYPES.length, 12);
  for (const combo of ALLOWED_PROMO_TYPES) {
    const [m, b] = combo.split('+').map(Number);
    const info = buildPromoTypeInfo(m, b);
    assert.strictEqual(info.isValid, true, `${combo} ruxsat etilishi kerak`);
    assert.strictEqual(info.promoType, combo);

    const draftCheck = validatePromotionDraft(
      { mainProductId: 'prod-cream', bonusProductId: 'prod-bread', mainQty: m, bonusQty: b }
    );
    assert.strictEqual(draftCheck.ok, true, `${combo} draft validatsiyadan o‘tishi kerak`);
  }

  for (const [m, b] of [[2, 3], [6, 1], [0, 1], [1, 0], [3, 4], [2.5, 1]]) {
    const invalidDraft = validatePromotionDraft(
      { mainProductId: 'prod-cream', bonusProductId: 'prod-bread', mainQty: m, bonusQty: b }
    );
    assert.strictEqual(invalidDraft.ok, false, `${m}+${b} bloklanishi shart`);
  }
});

// 2. Bir xil mahsulotga aksiya (Sut -> Sut 2+2) ruxsati
runTest('2. Bir xil mahsulotni o‘ziga bonus qilish (Sut -> Sut 2+2)', () => {
  const selfPromo = validatePromotionDraft(
    { mainProductId: 'prod-milk', bonusProductId: 'prod-milk', mainQty: 2, bonusQty: 2 }
  );
  assert.strictEqual(selfPromo.ok, true);
  assert.strictEqual(selfPromo.promoType, '2+2');

  const promos = [
    { id: 'pr-milk', mainProductId: 'prod-milk', bonusProductId: 'prod-milk', mainQty: 2, bonusQty: 2, promoType: '2+2', isActive: true }
  ];
  const slots = expandInitialProductToSlots('prod-milk', 2, sampleProducts, promos);
  const summary = calculateSlotsSummary(slots, sampleProducts, promos);
  assert.strictEqual(summary.totalAmount, 24000, 'Faqat 2 ta sotilgan Sut puli hisoblanishi kerak');
  assert.strictEqual(summary.bonusItems.length, 1);
  assert.strictEqual(summary.bonusItems[0].qty, 2, '2+2 da 2 ta Sut bonus bo‘lishi kerak');
  assert.strictEqual(slots[0].isPromoMain, true);
  assert.strictEqual(slots[1].isBonus, true);
  assert.strictEqual(slots[1].productId, 'prod-milk');
  assert.strictEqual(slots[1].qty, 2);
});

// 3. To'liq guruh chegarasi va proporsional ko'payish (2+1 -> 1:0, 2:1, 3:1, 4:2) hamda kamayganda yangilanish
runTest('3. Proporsional bonus hisoblash (2+1 -> 4 ta = 2 bonus) va miqdor kamayganda qayta hisob', () => {
  const promos = [
    { id: 'pr-21', mainProductId: 'prod-cream', bonusProductId: 'prod-bread', mainQty: 2, bonusQty: 1, promoType: '2+1', isActive: true }
  ];

  // Qty = 1 -> 0 bonus
  let slots = expandInitialProductToSlots('prod-cream', 1, sampleProducts, promos);
  assert.strictEqual(slots[1].productId, '');
  assert.ok(!slots[0].isPromoMain);

  // Qty = 4 -> 2 bonus
  slots = updateSlotQuantity(slots, 0, 4, sampleProducts, promos);
  let sum = calculateSlotsSummary(slots, sampleProducts, promos);
  assert.strictEqual(sum.totalAmount, 100000);
  assert.strictEqual(sum.bonusItems[0].qty, 2, '4 ta Qaymoqqa 2 ta Non bonus berilishi kerak');
  assert.strictEqual(slots[1].isBonus, true);
  assert.strictEqual(slots[1].qty, 2);

  // Qty kamaytirildi -> 3 ta (faqat 1 ta to'liq guruh -> 1 ta bonus)
  slots = updateSlotQuantity(slots, 0, 3, sampleProducts, promos);
  sum = calculateSlotsSummary(slots, sampleProducts, promos);
  assert.strictEqual(sum.bonusItems[0].qty, 1);
  assert.strictEqual(slots[1].qty, 1);

  // Main mahsulot o'chirildi -> bonus yo'qoladi
  slots = setSlotProductSelection(slots, 0, '', sampleProducts, promos);
  sum = calculateSlotsSummary(slots, sampleProducts, promos);
  assert.strictEqual(sum.bonusItems.length, 0);
  assert.strictEqual(slots[1].productId, '');
  assert.ok(!slots[1].isBonus);
});

// 4. Bir nechta asosiy slot bitta aksiyani yopishi (Slot 1: 1 Qaymoq + Slot 2: 1 Qaymoq -> 2+1 = Slot 3 Non bonus + ikkita sariq chiziq)
runTest('4. Bir nechta slot yig‘indisi aksiyani faollashtirishi va sariq chiziq ulanishlari', () => {
  const promos = [
    { id: 'pr-21', mainProductId: 'prod-cream', bonusProductId: 'prod-bread', mainQty: 2, bonusQty: 1, promoType: '2+1', isActive: true }
  ];
  let slots = expandInitialProductToSlots('prod-cream', 1, sampleProducts, promos);
  slots = setSlotProductSelection(slots, 1, 'prod-cream', sampleProducts, promos);

  const sum = calculateSlotsSummary(slots, sampleProducts, promos);
  assert.strictEqual(slots[0].isPromoMain, true);
  assert.strictEqual(slots[1].isPromoMain, true);
  assert.strictEqual(slots[2].isBonus, true);
  assert.strictEqual(slots[2].productId, 'prod-bread');
  assert.strictEqual(slots[2].qty, 1);
  assert.strictEqual(sum.connections.length, 2, 'Ikkala asosiy slotdan bonus slotga chiziq chizilishi kerak');
  assert.deepStrictEqual(sum.connections.map(c => [c.fromSlot, c.toSlot]), [[1, 3], [2, 3]]);
});

// 5. Bir xil asosiy mahsulotga 2 ta raqobatdosh aksiya -> deterministic ustuvorlik (bitta pullik birlikka ikki marta bonus bermaslik) va rekursiyasizlik
runTest('5. Raqobatdosh aksiyalarda deterministic ustuvorlik va bonusdan qayta bonus chiqmasligi', () => {
  const promos = [
    { id: 'pr-low', mainProductId: 'prod-cream', bonusProductId: 'prod-bread', mainQty: 2, bonusQty: 1, promoType: '2+1', isActive: true, createdAt: '2026-12-01T10:00:00Z' },
    { id: 'pr-high', mainProductId: 'prod-cream', bonusProductId: 'prod-tea', mainQty: 2, bonusQty: 2, promoType: '2+2', isActive: true, createdAt: '2026-12-01T10:05:00Z' },
    // Zanjirli aksiya (Non -> Choy 1+1): Non bonus bo'lib tushganda qayta Choy bermasligi kerak!
    { id: 'pr-chain', mainProductId: 'prod-bread', bonusProductId: 'prod-tea', mainQty: 1, bonusQty: 1, promoType: '1+1', isActive: true }
  ];

  // 2 ta Qaymoq sotilganda higher reward/ratio (2+2) ustunlik qilib pr-high ishlaydi, pr-low ga ortiqcha Qaymoq qolmaydi
  const res = resolvePromotionsForPaidItems({
    paidEntries: [{ slotNumber: 1, productId: 'prod-cream', qty: 2 }],
    promotions: promos,
    products: sampleProducts
  });
  assert.strictEqual(res.bonusAwards.length, 1);
  assert.strictEqual(res.bonusAwards[0].promoId, 'pr-high');
  assert.strictEqual(res.bonusAwards[0].bonusProductId, 'prod-tea');
  assert.strictEqual(res.bonusAwards[0].bonusQty, 2);

  // pr-low bilan Non bonus chiqqanda ham Non -> Choy zanjiri ishlamasligi shart
  const chainRes = resolvePromotionsForPaidItems({
    paidEntries: [{ slotNumber: 1, productId: 'prod-cream', qty: 2 }],
    promotions: [promos[0], promos[2]],
    products: sampleProducts
  });
  assert.strictEqual(chainRes.bonusAwards.length, 1);
  assert.strictEqual(chainRes.bonusAwards[0].bonusProductId, 'prod-bread');
});

// 6. Qat'iy 30 ta slot limiti + 30 slot to'lganda ogohlantirish va hisobni saqlab qolish
runTest('6. 30 ta slot limiti qat’iy saqlanishi va slot yetmaganda ogohlantirish + hisob ishlashi', () => {
  const manyProducts = [];
  for (let i = 1; i <= 32; i++) {
    manyProducts.push({ id: `p-${i}`, name: `Mahsulot ${i}`, price: 1000, costPrice: 500, stock: 20, unit: 'dona' });
  }
  const promo = [{ id: 'pr-30', mainProductId: 'p-1', bonusProductId: 'p-31', mainQty: 1, bonusQty: 1, promoType: '1+1', isActive: true }];

  let slots = createEmptySlots(MAX_SALE_SLOTS);
  for (let i = 0; i < 30; i++) {
    slots[i] = { ...slots[i], productId: `p-${i + 1}`, qty: 1, isBonus: false };
  }

  const summary = calculateSlotsSummary(slots, manyProducts, promo);
  assert.strictEqual(slots.length, 30, 'Slotlar soni hech qachon 30 tadan oshmasligi kerak');
  assert.ok(summary.warnings.some(w => String(w).includes('30 ta slot to‘lgani')), '30 ta slot to‘lganda ogohlantirish chiqishi kerak');

  const built = validateAndBuildQuickSale({
    isSlotsExpanded: true,
    slots,
    products: manyProducts,
    promotions: promo,
    paymentType: 'Naqd',
    sellerName: 'Kassir'
  });
  assert.strictEqual(built.ok, true);
  assert.ok(built.warnings.some(w => String(w).includes('30 ta slot to‘lgani')), 'build natijasida ham ogohlantirish bo‘lishi kerak');
  assert.strictEqual(built.payload.items.filter(it => it.isBonus).length, 1, 'Bonus mahsulot baribir savdo items va ombor yechimiga kiritilishi kerak');
  assert.strictEqual(built.payload.total, 30000, '30 ta pullik mahsulot summasi, bonus 0 so‘m');
});

// 7. Moliya va chek kodlash: bonus revenue/foyda ga kirmasligi + encode/decode saqlanishi
runTest('7. Bonus mahsulot tushum/foyda hisobotini buzmasligi va Supabase JSON kodlashida saqlanishi', () => {
  const promos = [
    { id: 'pr-11', mainProductId: 'prod-cream', bonusProductId: 'prod-bread', mainQty: 2, bonusQty: 1, promoType: '2+1', isActive: true }
  ];
  const slots = expandInitialProductToSlots('prod-cream', 2, sampleProducts, promos);
  const built = validateAndBuildQuickSale({
    isSlotsExpanded: true,
    slots,
    products: sampleProducts,
    promotions: promos,
    paymentType: 'Karta',
    sellerName: 'Test Kassir'
  });
  assert.strictEqual(built.ok, true);
  assert.strictEqual(built.payload.items.length, 2);
  const paidLine = built.payload.items.find(it => !it.isBonus);
  const bonusLine = built.payload.items.find(it => it.isBonus);
  assert.strictEqual(paidLine.total, 50000);
  assert.strictEqual(bonusLine.price, 0);
  assert.strictEqual(bonusLine.total, 0);

  const mockSale = {
    id: 'sale-promo-1',
    date: '2026-12-04',
    paymentType: 'Karta',
    total: 50000,
    qty: 2,
    items: built.payload.items
  };

  const fin = getSaleFinancials(mockSale, sampleProducts);
  assert.strictEqual(fin.revenue, 50000, 'Tushum faqat pullik mahsulotniki bo‘lishi kerak');
  assert.strictEqual(fin.profitStatus, 'exact', 'Bonus costStatus not_applicable bo‘lsa ham aniq hisob buzilmasligi kerak');
  assert.strictEqual(fin.cost, 36000, '2 × 18000 = 36000 pullik mahsulot tannarxi');
  assert.strictEqual(fin.profit, 14000, 'Sof yalpi foyda 50000 - 36000 = 14000');

  const agg = aggregateSalesFinancials([mockSale], sampleProducts);
  assert.strictEqual(agg.revenue, 50000);
  assert.strictEqual(agg.profit, 14000);
  assert.strictEqual(agg.itemsSold, 2, 'Faqat 2 ta pullik mahsulot sotildi, bonus bepul');

  const encoded = encodeSaleNoteWithItems('', mockSale.items);
  const decoded = decodeSaleNoteAndItems(encoded);
  assert.strictEqual(decoded.items.length, 2);
  assert.strictEqual(decoded.items[1].isBonus, true);
  assert.strictEqual(decoded.items[1].price, 0);
  assert.strictEqual(decoded.items[1].total, 0);
  assert.strictEqual(decoded.items[1].promoType, '2+1');
});

// 8. Static source verification (UI constraints, Ombor 🔗 button, soddalashtirilgan 30-slot, cancelSale guard)
runTest('8. UI komponentlari va StoreContext himoyalari (🔗 tugma, qizil/yashil slot, soddalashtirilgan bonus, bekor qilish)', () => {
  const invSrc = fs.readFileSync(path.join(__dirname, 'src/pages/Inventory.jsx'), 'utf8');
  const invPageSrc = fs.readFileSync(path.join(__dirname, 'src/pages/InventoryPage.jsx'), 'utf8');
  const modalSrc = fs.readFileSync(path.join(__dirname, 'src/components/QuickActionModal.jsx'), 'utf8');
  const ctxSrc = fs.readFileSync(path.join(__dirname, 'src/context/StoreContext.jsx'), 'utf8');
  const repSrc = fs.readFileSync(path.join(__dirname, 'src/pages/Reports.jsx'), 'utf8');
  const finUtilsSrc = fs.readFileSync(path.join(__dirname, 'src/utils/financeUtils.js'), 'utf8');
  const salesPageSrc = fs.readFileSync(path.join(__dirname, 'src/pages/SalesPage.jsx'), 'utf8');
  const receiptSrc = fs.readFileSync(path.join(__dirname, 'src/components/ReceiptModal.jsx'), 'utf8');

  assert.ok(invSrc.includes('ombor-promo-link-btn') && invSrc.includes('🔗'), 'Inventory.jsx da 🔗 tugmasi bo‘lishi kerak');
  assert.ok(invPageSrc.includes('ombor-promo-link-btn') && invPageSrc.includes('🔗'), 'InventoryPage.jsx da 🔗 tugmasi bo‘lishi kerak');
  assert.ok(!modalSrc.includes('promo-svg-connectors') && !modalSrc.includes('savatchi-yellow-glow'), 'Sariq SVG chiziqlar va glow effektlari olib tashlangan bo‘lishi kerak');
  assert.ok(modalSrc.includes('border-rose-500') && modalSrc.includes('border-emerald-400'), 'Qizil asosiy va yashil bonus slot ranglari bo‘lishi kerak');
  assert.ok(!modalSrc.includes('Bepul aksiya') && !modalSrc.includes('🎁'), 'Bonus slotida "Bepul aksiya" va 🎁 bo‘lmasligi kerak');
  assert.ok(modalSrc.includes('overflow-y-auto overflow-x-hidden'), '30 ta slot hududida gorizontal scroll olib tashlangan bo‘lishi kerak');
  const saleSection = modalSrc.slice(modalSrc.indexOf('{/* 1. SALE FORM */}'), modalSrc.indexOf('{/* 2. DEBT FORM */}'));
  assert.ok(!saleSection.includes('({p.stock}') && !saleSection.includes('({rem}'), 'Yangi savdo mahsulot ro‘yxatida qoldiq soni ko‘rsatilmasligi kerak');
  assert.ok(!saleSection.includes('Omborda:'), 'Yangi savdoda "Omborda:" qoldiq yozuvi bo‘lmasligi kerak');
  assert.ok(saleSection.includes('Kelishilgan summa') && saleSection.includes('agreed-total-input'), '"Kelishilgan summa" maydoni mavjud bo‘lishi kerak');
  assert.ok(!saleSection.includes("t('navSeller', 'Sotuvchi')"), '"Sotuvchi" maydoni "Kelishilgan summa" bilan almashtirilgan bo‘lishi kerak');
  const expandedSection = modalSrc.slice(modalSrc.indexOf('pos-slots-grid'));
  assert.ok(!expandedSection.includes('Bonus mahsulotlar'), '30 talik slot hududi ostida "Bonus mahsulotlar" bo‘limi olib tashlangan bo‘lishi kerak');
  assert.ok(!expandedSection.includes('Bonus {slot.promoType'), 'Bonus badge faqat "Bonus" bo‘lishi kerak');
  assert.ok(ctxSrc.includes('restoredCancelledSaleIdsRef') && ctxSrc.includes("case 'sales': return await cancelSale(itemId);"), 'StoreContext da bekor qilishda ikki marta tiklanmaslik himoyasi bo‘lishi kerak');
  assert.ok(repSrc.includes('getPaidSaleBreakdownLines') && finUtilsSrc.includes('.filter(it => !it?.isBonus)'), 'Reports.jsx va financeUtils bonus mahsulotlarni pullik sotuv ro‘yxatidan ajratishi kerak');
  assert.ok(salesPageSrc.includes('resolvePromotionsForPaidItems') && salesPageSrc.includes('Bonus mahsulotlar'), 'SalesPage.jsx da ham bonus aksiyalari ishlashi kerak');
  assert.ok(receiptSrc.includes('it.isBonus') && receiptSrc.includes('Bepul bonus'), 'ReceiptModal.jsx da bonus mahsulot 0 so‘m bilan alohida ko‘rinishi kerak');
});

// 9. Kelishilgan summa (agreedTotal) -> finalSaleTotal, Jami hisob (autoTotal) mustaqilligi, Naqd/Karta va moliya
runTest('9. Kelishilgan summa: Jami hisob 3600 qolishi, savdo 4000/3000/3600 bilan saqlanishi, Naqd/Karta, foyda va chek', () => {
  const prods = [
    { id: 'p-1', name: 'Mahsulot A', price: 1800, costPrice: 1200, stock: 10, unit: 'dona', emoji: '📦' },
    { id: 'p-2', name: 'Bonus B', price: 500, costPrice: 300, stock: 10, unit: 'dona', emoji: '📦' }
  ];
  const promos = [
    { id: 'pr-a', mainProductId: 'p-1', bonusProductId: 'p-2', mainQty: 2, bonusQty: 1, promoType: '2+1', isActive: true }
  ];

  // A. Bo'sh kelishilgan summa -> finalSaleTotal = calculatedTotal (3600)
  const autoBuilt = validateAndBuildQuickSale({
    isSlotsExpanded: false,
    selectedProduct: 'p-1',
    saleQty: 2,
    products: prods,
    promotions: promos,
    paymentType: 'Naqd',
    agreedTotal: ''
  });
  assert.strictEqual(autoBuilt.ok, true);
  assert.strictEqual(autoBuilt.payload.total, 3600);
  assert.strictEqual(autoBuilt.payload.autoTotal, 3600);
  assert.strictEqual(autoBuilt.payload.agreedTotal, undefined);
  assert.strictEqual(autoBuilt.payload.bonusItems.length, 1);
  assert.strictEqual(autoBuilt.payload.bonusItems[0].total, 0);

  // B. Kelishilgan summa = 4000 (Naqd) -> autoTotal 3600 qoladi, finalSaleTotal = 4000
  const agreed4000 = validateAndBuildQuickSale({
    isSlotsExpanded: false,
    selectedProduct: 'p-1',
    saleQty: 2,
    products: prods,
    promotions: promos,
    paymentType: 'Naqd',
    agreedTotal: 4000
  });
  assert.strictEqual(agreed4000.ok, true);
  assert.strictEqual(agreed4000.payload.total, 4000, 'Kelishilgan 4000 finalSaleTotal sifatida saqlanishi kerak');
  assert.strictEqual(agreed4000.payload.autoTotal, 3600, 'Jami hisob (autoTotal) 3600 bo‘lib qolishi kerak');
  assert.strictEqual(agreed4000.payload.agreedTotal, 4000);
  assert.strictEqual(agreed4000.payload.paymentType, 'Naqd');
  assert.strictEqual(agreed4000.payload.bonusItems[0].total, 0);

  // C. Kelishilgan summa = 3000 (30-slot rejimida, Karta) -> autoTotal 3600, finalSaleTotal = 3000
  let slots = expandInitialProductToSlots('p-1', 2, prods, promos);
  const agreed3000 = validateAndBuildQuickSale({
    isSlotsExpanded: true,
    slots,
    products: prods,
    promotions: promos,
    paymentType: 'Karta',
    agreedTotal: 3000
  });
  assert.strictEqual(agreed3000.ok, true);
  assert.strictEqual(agreed3000.payload.total, 3000);
  assert.strictEqual(agreed3000.payload.autoTotal, 3600);
  assert.strictEqual(agreed3000.payload.agreedTotal, 3000);
  assert.strictEqual(agreed3000.payload.paymentType, 'Karta');
  assert.strictEqual(agreed3000.payload.items.find(it => it.isBonus).total, 0);

  // Manfiy kelishilgan summa bloklanadi
  const negRes = validateAndBuildQuickSale({
    isSlotsExpanded: false,
    selectedProduct: 'p-1',
    saleQty: 1,
    products: prods,
    agreedTotal: -500
  });
  assert.strictEqual(negRes.ok, false);

  // E/G. Moliya va yalpi foyda: Naqd 4000 (4000 - 2400 = 1600) va Karta 3000 (3000 - 2400 = 600)
  const mockSaleNaqd = {
    id: 'sale-agreed-4000',
    date: '2026-12-05',
    paymentType: 'Naqd',
    total: 4000,
    agreedTotal: 4000,
    autoTotal: 3600,
    qty: 2,
    items: agreed4000.payload.items
  };
  const finNaqd = getSaleFinancials(mockSaleNaqd, prods);
  assert.strictEqual(finNaqd.revenue, 4000);
  assert.strictEqual(finNaqd.cashSales, 4000);
  assert.strictEqual(finNaqd.cardSales, 0);
  assert.strictEqual(finNaqd.cost, 2400);
  assert.strictEqual(finNaqd.profit, 1600);

  const mockSaleKarta = {
    id: 'sale-agreed-3000',
    date: '2026-12-05',
    paymentType: 'Karta',
    total: 3000,
    agreedTotal: 3000,
    autoTotal: 3600,
    qty: 2,
    items: agreed3000.payload.items
  };
  const finKarta = getSaleFinancials(mockSaleKarta, prods);
  assert.strictEqual(finKarta.revenue, 3000);
  assert.strictEqual(finKarta.cardSales, 3000);
  assert.strictEqual(finKarta.cashSales, 0);
  assert.strictEqual(finKarta.cost, 2400);
  assert.strictEqual(finKarta.profit, 600);

  const breakdownLines = getPaidSaleBreakdownLines(mockSaleNaqd);
  assert.strictEqual(breakdownLines.length, 1);
  assert.strictEqual(breakdownLines[0].total, 4000);
  assert.strictEqual(breakdownLines[0].costPrice, 1200);

  // Supabase serializatsiyasi toDBSale / fromDBSale hamda ReceiptModal tekshiruvi
  const dbRow = toDBSale(mockSaleNaqd, 'store-1');
  assert.strictEqual(dbRow.total, 4000);
  const restored = fromDBSale(dbRow);
  assert.strictEqual(restored.total, 4000);
  assert.strictEqual(restored.agreedTotal, 4000);
  assert.strictEqual(restored.autoTotal, 3600);
  assert.strictEqual(restored.items.filter(it => it.isBonus).length, 1);

  const receiptSrc = fs.readFileSync(path.join(__dirname, 'src/components/ReceiptModal.jsx'), 'utf8');
  assert.ok(receiptSrc.includes('Mahsulotlar jami') && receiptSrc.includes('JAMI TO‘LANDI'), 'Chekda mahsulotlar jami va yakuniy to‘lov ajratib ko‘rsatilishi kerak');
});

// 10. Ombor (Inventory) aksiya zaxira ajratishi: 2+1 (5 va 2), tugashi, qayta to'ldirilishi, pauza, o'chirish, 2+2 va ko'p aksiya
runTest('10. Ombor aksiya vizual ajratishi: 2+1 (5/2 -> 4 Aksiya, 2 Bonus, 1 oddiy), tugashi, pauza, 2+2 va ko‘p aksiya', () => {
  // 1) Faol 2+1 aksiyasi: 5 ta asosiy, 2 ta bonus -> 2 to'liq guruh -> 4 Aksiya, 1 oddiy; 2 Bonus
  const prods = [
    { id: 'm-1', name: 'Asosiy', stock: 5, unit: 'dona' },
    { id: 'b-1', name: 'Bonus', stock: 2, unit: 'dona' }
  ];
  const promos = [
    { id: 'pr-1', mainProductId: 'm-1', bonusProductId: 'b-1', mainQty: 2, bonusQty: 1, promoType: '2+1', isActive: true }
  ];

  const alloc1 = computeInventoryPromotionBreakdown(prods, promos);
  assert.strictEqual(alloc1.get('m-1').hasAksiya, true);
  assert.strictEqual(alloc1.get('m-1').aksiyaQty, 4);
  assert.strictEqual(alloc1.get('m-1').normalQty, 1);
  assert.strictEqual(alloc1.get('b-1').hasBonus, true);
  assert.strictEqual(alloc1.get('b-1').bonusQty, 2);
  assert.strictEqual(alloc1.get('b-1').normalQty, 0);

  // 2) Bonus mahsulot tugaganda (0 dona) -> ikkala mahsulot ham oddiy ko'rinishga qaytadi
  const allocDepleted = computeInventoryPromotionBreakdown(
    [{ id: 'm-1', stock: 5 }, { id: 'b-1', stock: 0 }],
    promos
  );
  assert.strictEqual(allocDepleted.get('m-1').hasAksiya, false);
  assert.strictEqual(allocDepleted.get('m-1').aksiyaQty, 0);
  assert.strictEqual(allocDepleted.get('m-1').normalQty, 5);
  assert.strictEqual(allocDepleted.get('b-1').hasBonus, false);
  assert.strictEqual(allocDepleted.get('b-1').bonusQty, 0);

  // 3) Bonus zaxirasi qayta to'ldirilganda -> belgilar avtomatik qaytadi (Bonus=3 -> 2 ta guruh -> 4 Aksiya, 2 Bonus + 1 oddiy)
  const allocRefilled = computeInventoryPromotionBreakdown(
    [{ id: 'm-1', stock: 5 }, { id: 'b-1', stock: 3 }],
    promos
  );
  assert.strictEqual(allocRefilled.get('m-1').aksiyaQty, 4);
  assert.strictEqual(allocRefilled.get('b-1').bonusQty, 2);
  assert.strictEqual(allocRefilled.get('b-1').normalQty, 1);

  // 4) Aksiya pauzaga qo'yilganda (isActive=false) yoki o'chirilganda -> oddiy ko'rinish, zaxira o'zgarmas
  const allocPaused = computeInventoryPromotionBreakdown(prods, [{ ...promos[0], isActive: false }]);
  assert.strictEqual(allocPaused.get('m-1').hasAksiya, false);
  assert.strictEqual(allocPaused.get('m-1').totalStock, 5);
  assert.strictEqual(allocPaused.get('b-1').hasBonus, false);
  assert.strictEqual(allocPaused.get('b-1').totalStock, 2);

  const allocDeleted = computeInventoryPromotionBreakdown(prods, []);
  assert.strictEqual(allocDeleted.get('m-1').hasAksiya, false);
  assert.strictEqual(allocDeleted.get('b-1').hasBonus, false);

  // 5) Bir xil mahsulot o'ziga bog'langan holat (Sut -> Sut 2+2, stock=9 -> 2 guruh: 4 Aksiya + 4 Bonus + 1 oddiy; stock=3 -> 0)
  const selfPromo = [{ id: 'pr-s', mainProductId: 'sut', bonusProductId: 'sut', mainQty: 2, bonusQty: 2, promoType: '2+2', isActive: true }];
  const allocSelf9 = computeInventoryPromotionBreakdown([{ id: 'sut', stock: 9 }], selfPromo);
  assert.strictEqual(allocSelf9.get('sut').hasAksiya, true);
  assert.strictEqual(allocSelf9.get('sut').hasBonus, true);
  assert.strictEqual(allocSelf9.get('sut').aksiyaQty, 4);
  assert.strictEqual(allocSelf9.get('sut').bonusQty, 4);
  assert.strictEqual(allocSelf9.get('sut').normalQty, 1);

  const allocSelf3 = computeInventoryPromotionBreakdown([{ id: 'sut', stock: 3 }], selfPromo);
  assert.strictEqual(allocSelf3.get('sut').hasAksiya, false);
  assert.strictEqual(allocSelf3.get('sut').hasBonus, false);
  assert.strictEqual(allocSelf3.get('sut').normalQty, 3);

  // 6) Bir nechta aksiya bitta asosiy mahsulotga -> deterministik ustuvorlik (3+1 1-o'rinda, qolgan 2 ta bilan 2+1 2-o'rinda, ikki marta hisoblanmaydi)
  const multiProds = [
    { id: 'main', stock: 5 },
    { id: 'bonA', stock: 5 },
    { id: 'bonB', stock: 5 }
  ];
  const multiPromos = [
    { id: 'pr-21', mainProductId: 'main', bonusProductId: 'bonA', mainQty: 2, bonusQty: 1, promoType: '2+1', isActive: true },
    { id: 'pr-31', mainProductId: 'main', bonusProductId: 'bonB', mainQty: 3, bonusQty: 1, promoType: '3+1', isActive: true }
  ];
  const allocMulti = computeInventoryPromotionBreakdown(multiProds, multiPromos);
  assert.strictEqual(allocMulti.get('main').aksiyaQty, 5, '3 ta pr-31 ga + 2 ta pr-21 ga = jami 5 (ikki marta ajratilmasin)');
  assert.strictEqual(allocMulti.get('bonB').bonusQty, 1);
  assert.strictEqual(allocMulti.get('bonA').bonusQty, 1);
  assert.strictEqual(allocMulti.get('main').normalQty, 0);
});

// 11. Ombor juft slotlari (Paired Slots: Aksiya ustida -> Bonus ostida + ortib qolgan qoldiq alohida oddiy slotda)
runTest('11. Ombor juft slotlari: Banan(5)/Non(2) 2+1 -> juft (4 Aksiya / 2 Bonus) + 1 Banan alohida oddiy slotda', () => {
  const prods = [
    { id: 'banan', name: 'Banan', stock: 5, price: 20000, unit: 'dona' },
    { id: 'non', name: 'Non', stock: 2, price: 4000, unit: 'dona' },
    { id: 'sut', name: 'Sut', stock: 9, price: 12000, unit: 'litr' },
    { id: 'choy', name: 'Choy', stock: 7, price: 15000, unit: 'quti' }
  ];
  const promos = [
    { id: 'pr-bn', mainProductId: 'banan', bonusProductId: 'non', mainQty: 2, bonusQty: 1, promoType: '2+1', isActive: true },
    { id: 'pr-sut', mainProductId: 'sut', bonusProductId: 'sut', mainQty: 2, bonusQty: 2, promoType: '2+2', isActive: true }
  ];

  const layout = computeInventoryPairedLayout(prods, promos);
  assert.strictEqual(layout.pairedGroups.length, 2, '2 ta faol aksiya juftligi shakllanishi kerak');

  // 2+1 Banan -> Non juftligi: 4 Aksiya + 2 Bonus
  const bnPair = layout.pairedGroups.find(g => g.promo.id === 'pr-bn');
  assert.strictEqual(bnPair.mainQty, 4, 'Banan aksiya slotida faqat 4 dona ko‘rinishi kerak');
  assert.strictEqual(bnPair.bonusQty, 2, 'Non bonus slotida 2 dona ko‘rinishi kerak');

  // Sut -> Sut 2+2 juftligi: 4 Aksiya + 4 Bonus
  const sutPair = layout.pairedGroups.find(g => g.promo.id === 'pr-sut');
  assert.strictEqual(sutPair.mainQty, 4);
  assert.strictEqual(sutPair.bonusQty, 4);
  assert.strictEqual(sutPair.isSameProduct, true);

  // Alohida oddiy slotlar: Banan qolgan 1 dona, Sut qolgan 1 litr, Choy to'liq 7 quti; Non (2-2=0) oddiy slotda chiqmaydi!
  const remBanan = layout.normalItems.find(it => it.product.id === 'banan');
  const remNon = layout.normalItems.find(it => it.product.id === 'non');
  const remSut = layout.normalItems.find(it => it.product.id === 'sut');
  const remChoy = layout.normalItems.find(it => it.product.id === 'choy');
  assert.strictEqual(remBanan.displayStock, 1, 'Ortib qolgan 1 dona Banan alohida oddiy slotda turishi shart');
  assert.strictEqual(remBanan.isSplitRemainder, true);
  assert.strictEqual(remNon, undefined, 'Non to‘liq (2/2) bonusga ketgani uchun oddiy qator qo‘shilmasligi kerak');
  assert.strictEqual(remSut.displayStock, 1, 'Sutdan ortib qolgan 1 litr alohida oddiy slotda chiqishi kerak');
  assert.strictEqual(remChoy.displayStock, 7);

  // Zaxira saqlanish qonuni (double-count yo'q): barcha slotlardagi yig'indi === haqiqiy ombor qoldig'i
  for (const p of prods) {
    const inPairs = layout.pairedGroups.reduce(
      (acc, g) => acc + (g.mainProduct.id === p.id ? g.mainQty : 0) + (g.bonusProduct.id === p.id ? g.bonusQty : 0),
      0
    );
    const inNormal = layout.normalItems.filter(it => it.product.id === p.id).reduce((acc, it) => acc + it.displayStock, 0);
    assert.strictEqual(inPairs + inNormal, p.stock, `${p.name} slot yig‘indisi haqiqiy zaxiraga (${p.stock}) teng bo‘lishi shart`);
  }

  // Yetarli zaxira yo'q / pauza -> pairedGroups bo'sh, oddiy qatorlar to'liq zaxira bilan chiqadi
  const noBonusLayout = computeInventoryPairedLayout(
    [{ id: 'banan', stock: 5 }, { id: 'non', stock: 0 }],
    [promos[0]]
  );
  assert.strictEqual(noBonusLayout.pairedGroups.length, 0);
  assert.strictEqual(noBonusLayout.normalItems.length, 2);
  assert.strictEqual(noBonusLayout.normalItems.find(i => i.product.id === 'banan').displayStock, 5);
  assert.strictEqual(noBonusLayout.normalItems.find(i => i.product.id === 'non').displayStock, 0);

  // UI statik tekshiruvi: ustma-ust juft slotlar va sariq/glow yo'qligi
  const invSrc = fs.readFileSync(path.join(__dirname, 'src/pages/Inventory.jsx'), 'utf8');
  const invPageSrc = fs.readFileSync(path.join(__dirname, 'src/pages/InventoryPage.jsx'), 'utf8');
  assert.ok(invSrc.includes('ombor-paired-slots-section') && invSrc.includes('ombor-pair-connector-'));
  assert.ok(invPageSrc.includes('ombor-paired-slots-section') && invPageSrc.includes('ombor-pair-connector-'));
  assert.ok(!invSrc.includes('yellow-glow') && !invSrc.includes('#facc15'));
});

// 12. Juft slotlarda "Holat", minus (-) va plus (+) yo‘qligi; oddiy slotlarda esa saqlanganligi
runTest('12. Ombor juft slotlaridan "Holat", "-" va "+" olib tashlangan; oddiy slotlarda saqlangan', () => {
  const invSrc = fs.readFileSync(path.join(__dirname, 'src/pages/Inventory.jsx'), 'utf8');
  const invPageSrc = fs.readFileSync(path.join(__dirname, 'src/pages/InventoryPage.jsx'), 'utf8');

  const pairStart = invSrc.indexOf('data-testid="ombor-paired-slots-section"');
  const normalTableStart = invSrc.indexOf('<div className="overflow-x-auto">', pairStart);
  assert.ok(pairStart > -1 && normalTableStart > pairStart, 'Inventory.jsx da paired va normal bo‘limlar ajratilgan bo‘lishi kerak');

  const pairedSection = invSrc.slice(pairStart, normalTableStart);
  const normalSection = invSrc.slice(normalTableStart, invSrc.indexOf('</table>', normalTableStart));

  assert.ok(!pairedSection.includes('MinusCircle'), 'Juft slotlarda minus (-) tugmasi bo‘lmasligi kerak');
  assert.ok(!pairedSection.includes('PlusCircle'), 'Juft slotlarda plus (+) tugmasi bo‘lmasligi kerak');
  assert.ok(!pairedSection.includes('adjustStock'), 'Juft slotlarda adjustStock boshqaruvi bo‘lmasligi kerak');
  assert.ok(!pairedSection.includes('getStatusBadge') && !pairedSection.includes('getStatusLabel'), 'Juft slotlarda Holat belgisi bo‘lmasligi kerak');

  assert.ok(normalSection.includes('MinusCircle') && normalSection.includes('PlusCircle'), 'Oddiy slotlarda - va + saqlangan bo‘lishi kerak');
  assert.ok(normalSection.includes('adjustStock'), 'Oddiy slotlarda adjustStock saqlangan bo‘lishi kerak');
  assert.ok(normalSection.includes('getStatusBadge') && normalSection.includes('getStatusLabel'), 'Oddiy slotlarda Holat belgisi saqlangan bo‘lishi kerak');

  // Seller omborida ham juft slotlarda - / + / Holat yo‘qligini tekshirish
  const spStart = invPageSrc.indexOf('data-testid="ombor-paired-slots-section"');
  const spTableStart = invPageSrc.indexOf('<table', spStart);
  const spPaired = invPageSrc.slice(spStart, spTableStart);
  assert.ok(!spPaired.includes('MinusCircle') && !spPaired.includes('PlusCircle') && !spPaired.includes('getStatusBadge'));
});

console.log('\n================================================================');
console.log(`NATIJA: ${passed + failed} ta test | ✅ ${passed} PASS | ❌ ${failed} FAIL`);
console.log('================================================================');
if (failed > 0) process.exit(1);
