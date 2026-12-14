// test_product_discounts.js
// Savatchi — Mahsulotlarga foizli chegirma tizimi bo'yicha to'liq unit va integratsiya testlari
import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

import {
  MIN_DISCOUNT_PERCENT,
  MAX_DISCOUNT_PERCENT,
  parseDiscountPercentInput,
  normalizeDiscountPercent,
  calculateProductDiscountPricing,
  formatDiscountBadge,
  formatProductNameWithDiscount
} from './src/utils/discountUtils.js';
import {
  createEmptySlots,
  setSlotProductSelection,
  updateSlotQuantity,
  calculateSlotsSummary,
  validateAndBuildQuickSale
} from './src/utils/quickSaleUtils.js';
import { computeInventoryPairedLayout } from './src/utils/promotionUtils.js';
import {
  getSaleFinancials,
  aggregateSalesFinancials,
  getPaidSaleBreakdownLines
} from './src/utils/financeUtils.js';
import {
  toDBProduct,
  fromDBProduct,
  toDBSale,
  fromDBSale
} from './src/services/supabaseDataService.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let passed = 0;
let failed = 0;

function runTest(name, fn) {
  try {
    fn();
    console.log(`✅ [PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`❌ [FAIL] ${name}`);
    console.error('   ->', err?.stack || err?.message || err);
    failed++;
  }
}

console.log('================================================================');
console.log('SAVATCHI — FOIZLI CHEGIRMA TIZIMI TESTLARI');
console.log('================================================================\n');

// 1. Validatsiya: 0, 10, 20, 30, kasr, manfiy, NaN va 100% bloklanishi
runTest('1. Chegirma validatsiyasi: 0..99 ruxsat etilishi, manfiy va 100%+ bloklanishi', () => {
  assert.strictEqual(MIN_DISCOUNT_PERCENT, 0);
  assert.strictEqual(MAX_DISCOUNT_PERCENT, 99);

  assert.deepStrictEqual(parseDiscountPercentInput(''), { ok: true, percent: 0, isCleared: true });
  assert.deepStrictEqual(parseDiscountPercentInput('0'), { ok: true, percent: 0, isCleared: true });
  assert.strictEqual(parseDiscountPercentInput('10').percent, 10);
  assert.strictEqual(parseDiscountPercentInput('20').percent, 20);
  assert.strictEqual(parseDiscountPercentInput('30').percent, 30);
  assert.strictEqual(parseDiscountPercentInput('99').percent, 99);

  assert.strictEqual(parseDiscountPercentInput('-5').ok, false);
  assert.strictEqual(parseDiscountPercentInput('100').ok, false);
  assert.strictEqual(parseDiscountPercentInput('120').ok, false);
  assert.strictEqual(parseDiscountPercentInput('abc').ok, false);
  assert.strictEqual(normalizeDiscountPercent('100'), 0);
  assert.strictEqual(normalizeDiscountPercent('-1'), 0);
});

// 2. Aniq hisob-kitob va yaxlitlash (1 dona va ko'p dona bir xil qoida)
runTest('2. Narx va chegirma formulasi (10 000 * 20% = 8 000, 3 dona = 24 000) va yaxlitlash', () => {
  const banan = { id: 'p-banan', name: 'Banan', price: 10000, costPrice: 6000, stock: 20, discountPercent: 20 };
  const pr = calculateProductDiscountPricing(banan);
  assert.strictEqual(pr.hasDiscount, true);
  assert.strictEqual(pr.originalPrice, 10000);
  assert.strictEqual(pr.discountPercent, 20);
  assert.strictEqual(pr.discountAmount, 2000);
  assert.strictEqual(pr.discountedPrice, 8000);
  assert.strictEqual(pr.discountedPrice * 3, 24000);

  // Yaxlitlash izchilligi: bir dona narx (132) * 3 = 396
  const oddProd = { id: 'p-odd', price: 155, discountPercent: 15 };
  const prOdd = calculateProductDiscountPricing(oddProd);
  assert.strictEqual(prOdd.discountAmount, 23); // round(155 * 0.15 = 23.25) -> 23
  assert.strictEqual(prOdd.discountedPrice, 132);
  assert.strictEqual(prOdd.discountedPrice * 3, 396);

  // 10%, 30% va chegirmasiz holat
  assert.strictEqual(calculateProductDiscountPricing({ price: 10000, discountPercent: 10 }).discountedPrice, 9000);
  assert.strictEqual(calculateProductDiscountPricing({ price: 10000, discountPercent: 30 }).discountedPrice, 7000);
  const plain = calculateProductDiscountPricing({ price: 10000, discountPercent: 0 });
  assert.strictEqual(plain.hasDiscount, false);
  assert.strictEqual(plain.discountedPrice, 10000);

  assert.strictEqual(formatDiscountBadge(20), '−20%');
  assert.strictEqual(formatProductNameWithDiscount('Banan', 20), '−20% Banan');
  assert.strictEqual(formatProductNameWithDiscount('Banan', 0), 'Banan');
});

// 3. Chegirmani o'zgartirish (bitta faol chegirma), olib tashlash va katalog narxini o'zgartirish mosligi
runTest('3. Bitta faol chegirma (ustma-ust qo‘shilmaslik), olib tashlash va narx o‘zgarganda moslash', () => {
  const baseProd = { id: 'p-1', name: 'Olma', price: 10000, costPrice: 7000, stock: 15, discountPercent: 20 };
  // Avval 20% -> 8000; yangi chegirma 30% kiritilsa, ustma-ust emas balki 30% almashtiradi -> 7000
  const replaced = { ...baseProd, discountPercent: normalizeDiscountPercent(30) };
  assert.strictEqual(calculateProductDiscountPricing(replaced).discountedPrice, 7000);
  assert.strictEqual(replaced.price, 10000, 'Asosiy katalog narxi o‘zgarmasligi shart');
  assert.strictEqual(replaced.costPrice, 7000, 'Tannarx o‘zgarmasligi shart');

  // Katalog narxi 20 000 ga o'zgartirilsa, 30% chegirma 14 000 ga moslashadi
  const priceUpdated = { ...replaced, price: 20000 };
  assert.strictEqual(calculateProductDiscountPricing(priceUpdated).discountedPrice, 14000);

  // 0% bilan olib tashlash -> 20 000 oddiy narx
  const cleared = { ...priceUpdated, discountPercent: normalizeDiscountPercent(0) };
  assert.strictEqual(calculateProductDiscountPricing(cleared).hasDiscount, false);
  assert.strictEqual(calculateProductDiscountPricing(cleared).discountedPrice, 20000);
});

// 4. POS slotlarida chegirma, miqdor o'zgartirish va bonus mahsulotlar 0 so'm qolishi
runTest('4. POS 30-slot: chegirmali summa, miqdor o‘zgarishi va 2+1 / Sut 2+2 bonuslari 0 so‘m qolishi', () => {
  const prods = [
    { id: 'banan', name: 'Banan', price: 10000, costPrice: 6000, stock: 20, unit: 'kg', discountPercent: 20 },
    { id: 'non', name: 'Non', price: 4000, costPrice: 2500, stock: 20, unit: 'dona', discountPercent: 25 },
    { id: 'sut', name: 'Sut', price: 12000, costPrice: 8000, stock: 20, unit: 'litr', discountPercent: 10 },
    { id: 'suv', name: 'Suv', price: 5000, costPrice: 3000, stock: 20, unit: 'dona', discountPercent: 0 }
  ];
  const promos = [
    { id: 'pr-21', mainProductId: 'banan', bonusProductId: 'non', mainQty: 2, bonusQty: 1, promoType: '2+1', isActive: true },
    { id: 'pr-sut', mainProductId: 'sut', bonusProductId: 'sut', mainQty: 2, bonusQty: 2, promoType: '2+2', isActive: true }
  ];

  // Banan 2 kg (2*8000 = 16000) + Non bonus (1 dona = 0 so'm, Non da 25% bo'lsa ham!)
  let slots = createEmptySlots();
  slots = setSlotProductSelection(slots, 0, 'banan', prods, promos);
  slots = updateSlotQuantity(slots, 0, 2, prods, promos);
  let sum = calculateSlotsSummary(slots, prods, promos);
  assert.strictEqual(sum.totalAmount, 16000);
  assert.strictEqual(sum.paidItems[0].originalPrice, 10000);
  assert.strictEqual(sum.paidItems[0].discountPercent, 20);
  assert.strictEqual(sum.paidItems[0].discountedPrice, 8000);
  assert.strictEqual(sum.bonusItems.length, 1);
  assert.strictEqual(sum.bonusItems[0].price, 0);
  assert.strictEqual(sum.bonusItems[0].total, 0);
  assert.strictEqual(sum.bonusItems[0].discountPercent, 0);

  // Miqdor 3 ga oshirilganda -> 24 000; Sut 2 dona (2*10800 = 21 600) + 2 bonus Sut (0 so'm)
  slots = updateSlotQuantity(slots, 0, 3, prods, promos);
  slots = setSlotProductSelection(slots, 2, 'sut', prods, promos);
  slots = updateSlotQuantity(slots, 2, 2, prods, promos);
  slots = setSlotProductSelection(slots, 4, 'suv', prods, promos);
  slots = updateSlotQuantity(slots, 4, 1, prods, promos);
  sum = calculateSlotsSummary(slots, prods, promos);
  assert.strictEqual(sum.totalAmount, 24000 + 21600 + 5000); // 50 600
  const bonusSut = sum.bonusItems.find(b => b.productId === 'sut');
  assert.strictEqual(bonusSut.qty, 2);
  assert.strictEqual(bonusSut.price, 0);
  assert.strictEqual(bonusSut.total, 0);
  assert.strictEqual(bonusSut.discountPercent, 0);

  // Miqdor 1 ga kamaytirilsa -> Banan 8 000, bonus yo'qoladi
  slots = updateSlotQuantity(slots, 0, 1, prods, promos);
  sum = calculateSlotsSummary(slots, prods, promos);
  assert.strictEqual(sum.totalAmount, 8000 + 21600 + 5000);
  assert.strictEqual(sum.bonusItems.length, 1); // faqat Sut bonusi qoladi
});

// 5. "Jami hisob" vs "Kelishilgan summa" + Naqd/Karta + Finance + Historical Snapshot
runTest('5. Jami hisob vs Kelishilgan summa, Naqd/Karta, foyda va tarixiy nusxa o‘zgarmasligi', () => {
  const prods = [
    { id: 'banan', name: 'Banan', price: 10000, costPrice: 6000, stock: 20, unit: 'dona', discountPercent: 20 }
  ];

  // Kelishilgan summa bo'sh -> finalSaleTotal = 24 000 (chegirmali jami)
  const autoSale = validateAndBuildQuickSale({
    isSlotsExpanded: false,
    selectedProduct: 'banan',
    saleQty: 3,
    products: prods,
    promotions: [],
    paymentType: 'Naqd'
  });
  assert.strictEqual(autoSale.ok, true);
  assert.strictEqual(autoSale.payload.autoTotal, 24000);
  assert.strictEqual(autoSale.payload.total, 24000);

  // Kelishilgan summa 22 000 kiritilganda -> autoTotal 24 000 saqlanadi, finalSaleTotal = 22 000 (Karta)
  const agreedSale = validateAndBuildQuickSale({
    isSlotsExpanded: false,
    selectedProduct: 'banan',
    saleQty: 3,
    products: prods,
    promotions: [],
    paymentType: 'Karta',
    agreedTotal: 22000
  });
  assert.strictEqual(agreedSale.ok, true);
  assert.strictEqual(agreedSale.payload.autoTotal, 24000);
  assert.strictEqual(agreedSale.payload.agreedTotal, 22000);
  assert.strictEqual(agreedSale.payload.total, 22000);

  // Yalpi foyda: 24 000 - (6 000 * 3) = 6 000; kelishilgan 22 000 da -> 22 000 - 18 000 = 4 000
  const finAuto = getSaleFinancials({ ...autoSale.payload, date: '2026-12-05' }, prods);
  assert.strictEqual(finAuto.revenue, 24000);
  assert.strictEqual(finAuto.cashSales, 24000);
  assert.strictEqual(finAuto.cost, 18000);
  assert.strictEqual(finAuto.grossProfit, 6000);

  const finAgreed = getSaleFinancials({ ...agreedSale.payload, date: '2026-12-05' }, prods);
  assert.strictEqual(finAgreed.revenue, 22000);
  assert.strictEqual(finAgreed.cardSales, 22000);
  assert.strictEqual(finAgreed.cost, 18000);
  assert.strictEqual(finAgreed.grossProfit, 4000);

  const agg = aggregateSalesFinancials([
    { ...autoSale.payload, date: '2026-12-05' },
    { ...agreedSale.payload, date: '2026-12-05' }
  ], prods, '2026-12-05');
  assert.strictEqual(agg.revenue, 46000);
  assert.strictEqual(agg.cashSales, 24000);
  assert.strictEqual(agg.cardSales, 22000);
  assert.strictEqual(agg.grossProfit, 10000);

  // getPaidSaleBreakdownLines tarixiy chegirma ma'lumotlarini saqlab qolishi
  const lines = getPaidSaleBreakdownLines(agreedSale.payload);
  assert.strictEqual(lines[0].discountPercent, 20);
  assert.strictEqual(lines[0].originalPrice, 10000);
  assert.strictEqual(lines[0].total, 22000);

  // Supabase roundtrip (toDBProduct/fromDBProduct & toDBSale/fromDBSale) va tarixiy izolyatsiya
  const dbProd = toDBProduct(prods[0], 'store-A');
  assert.strictEqual(dbProd.price, 10000);
  assert.strictEqual(dbProd.metadata.discountPercent, 20);
  const restoredProd = fromDBProduct({ ...dbProd, cost_price: 6000 });
  assert.strictEqual(restoredProd.price, 10000);
  assert.strictEqual(restoredProd.discountPercent, 20);

  // Chegirma olib tashlanganda DB metadata dan tozalanadi
  const clearedDbProd = toDBProduct({ ...prods[0], discountPercent: 0 }, 'store-A');
  assert.strictEqual(clearedDbProd.metadata.discountPercent, undefined);
  assert.strictEqual(fromDBProduct({ ...clearedDbProd, cost_price: 6000 }).discountPercent, 0);

  // Eski savdoni Supabase ga yozib o'qigandan keyin katalog narxi/chegirmasi o'zgarsa ham tarixiy savdo o'zgarmaydi
  const dbSale = toDBSale({ ...autoSale.payload, id: 'sale-h1', product: 'Banan', price: 8000, originalPrice: 10000, discountPercent: 20, discountAmount: 2000, date: '2026-12-05' }, 'store-A');
  const restoredSale = fromDBSale(dbSale);
  assert.strictEqual(restoredSale.total, 24000);
  assert.strictEqual(restoredSale.discountPercent, 20);
  assert.strictEqual(restoredSale.originalPrice, 10000);
  assert.strictEqual(restoredSale.items[0].discountPercent, 20);
  assert.strictEqual(restoredSale.items[0].originalPrice, 10000);
  assert.strictEqual(restoredSale.items[0].discountedPrice, 8000);

  // Katalog mahsulotini keyinroq 0% ga tushirsak ham eski savdo moliyasi 24 000 qoladi
  const updatedCatalog = [{ ...prods[0], price: 15000, discountPercent: 0 }];
  const finHistoryAfterCatalogChange = getSaleFinancials(restoredSale, updatedCatalog);
  assert.strictEqual(finHistoryAfterCatalogChange.revenue, 24000);
  assert.strictEqual(finHistoryAfterCatalogChange.grossProfit, 6000);
});

// 6. Ombor juft slotlari va chegirma UI statik tekshiruvi
runTest('6. Ombor juft slotlari zaxirasi buzilmagan va UI elementlari (ikonka, lenta, edit, chek) mavjud', () => {
  const prods = [
    { id: 'banan', name: 'Banan', price: 10000, stock: 5, discountPercent: 20 },
    { id: 'non', name: 'Non', price: 4000, stock: 2, discountPercent: 0 }
  ];
  const promos = [
    { id: 'pr-1', mainProductId: 'banan', bonusProductId: 'non', mainQty: 2, bonusQty: 1, promoType: '2+1', isActive: true }
  ];
  const layout = computeInventoryPairedLayout(prods, promos);
  assert.strictEqual(layout.pairedGroups[0].mainQty, 4);
  assert.strictEqual(layout.pairedGroups[0].bonusQty, 2);
  assert.strictEqual(layout.normalItems[0].displayStock, 1);

  const invSrc = fs.readFileSync(path.join(__dirname, 'src/pages/Inventory.jsx'), 'utf8');
  const invPageSrc = fs.readFileSync(path.join(__dirname, 'src/pages/InventoryPage.jsx'), 'utf8');
  const discModalSrc = fs.readFileSync(path.join(__dirname, 'src/components/ProductDiscountModal.jsx'), 'utf8');
  const receiptSrc = fs.readFileSync(path.join(__dirname, 'src/components/ReceiptModal.jsx'), 'utf8');

  // Chegirma tugmasi 🔗 chap tomonida va matnsiz (faqat ikonka)
  const discBtnIdx = invSrc.indexOf('data-testid="ombor-discount-btn"');
  const promoBtnIdx = invSrc.indexOf('data-testid="ombor-promo-link-btn"');
  assert.ok(discBtnIdx > -1 && promoBtnIdx > discBtnIdx, 'Chegirma tugmasi 🔗 chap tomonida bo‘lishi kerak');
  assert.ok(invSrc.includes('PriceTagPercentIcon') && invPageSrc.includes('PriceTagPercentIcon'));
  assert.ok(invSrc.includes('edit-product-discount-input'), 'Edit oynasida chegirma inputi bo‘lishi kerak');
  assert.ok(invSrc.includes('inventory-discount-ribbon-') && invPageSrc.includes('inventory-discount-ribbon-'));
  assert.ok(discModalSrc.includes('product-discount-modal') && discModalSrc.includes('discount-remove-btn'));
  assert.ok(receiptSrc.includes('hasItemDiscount') && receiptSrc.includes('Bepul bonus'));
});

console.log('\n================================================================');
console.log(`NATIJA: ${passed + failed} ta test | ✅ ${passed} PASS | ❌ ${failed} FAIL`);
console.log('================================================================');
if (failed > 0) process.exit(1);
