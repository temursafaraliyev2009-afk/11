// test_food_gram_sales.js
// Savatchi — Faqat Oziq-ovqat do'konidagi "kg" mahsulotlarni grammda sotish tizimi testlari
import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

import {
  isFoodStoreType,
  isKgProductForGramSale,
  parseGramWeightInput,
  getMaxGramsForKgStock,
  gramsToKg,
  roundStockQty,
  calculateWeightedProductPricing
} from './src/utils/weightUtils.js';
import {
  createEmptySlots,
  expandInitialProductToSlots,
  setSlotProductSelection,
  updateSlotQuantity,
  getMaxAllowedQtyForSlot,
  calculateSlotsSummary,
  validateAndBuildQuickSale
} from './src/utils/quickSaleUtils.js';
import { computeInventoryPairedLayout } from './src/utils/promotionUtils.js';
import { getSaleFinancials, aggregateSalesFinancials } from './src/utils/financeUtils.js';
import { toDBSale, fromDBSale } from './src/services/supabaseDataService.js';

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
console.log('SAVATCHI — OZIQ-OVQAT GRAMM BO‘YICHA SOTUV TESTLARI');
console.log('================================================================\n');

// 1. Do'kon turi va o'lchov birligi filtri (faqat food + unit === 'kg')
runTest('1. Faqat Oziq-ovqat ("food") va unit="kg" mahsulotlarda gramm rejimi yoqilishi ("gramm"/"dona"/boshqa 8 do‘kon o‘zgarmas)', () => {
  assert.strictEqual(isFoodStoreType('food'), true);
  assert.strictEqual(isKgProductForGramSale({ id: '1', unit: 'kg' }, 'food'), true);
  assert.strictEqual(isKgProductForGramSale({ id: '1', unit: 'KG' }, 'food'), true);

  // "gramm" va "dona" va boshqa birliklar Oziq-ovqatda ham eski tartibda qoladi!
  assert.strictEqual(isKgProductForGramSale({ id: '2', unit: 'gramm' }, 'food'), false);
  assert.strictEqual(isKgProductForGramSale({ id: '3', unit: 'dona' }, 'food'), false);
  assert.strictEqual(isKgProductForGramSale({ id: '4', unit: 'litr' }, 'food'), false);

  // Qolgan 8 ta do'kon turida unit="kg" bo'lsa ham mutlaqo yoqilmaydi!
  const otherStores = ['phone', 'clothing', 'cosmetics', 'construction', 'household', 'sport', 'accessories', 'flower'];
  for (const st of otherStores) {
    assert.strictEqual(isFoodStoreType(st), false, `${st} food emas`);
    assert.strictEqual(isKgProductForGramSale({ id: 'x', unit: 'kg' }, st), false, `${st} da gramm input chiqmasligi shart`);
  }
});

// 2. Narx hisoblash formulasi: 1 kg banan = 15 000 so'm
runTest('2. Narx hisoblash: 15 000/kg -> 500g=7 500, 250g=3 750, 750g=11 250, 1000g=15 000; 20 000/kg olma -> 250g=5 000, 750g=15 000', () => {
  const banan = { id: 'banan', name: 'Banan', price: 15000, costPrice: 10000, stock: 10, unit: 'kg' };
  const olma = { id: 'olma', name: 'Olma', price: 20000, costPrice: 14000, stock: 10, unit: 'kg' };

  assert.strictEqual(calculateWeightedProductPricing(banan, 500).finalTotal, 7500);
  assert.strictEqual(calculateWeightedProductPricing(banan, 250).finalTotal, 3750);
  assert.strictEqual(calculateWeightedProductPricing(banan, 750).finalTotal, 11250);
  assert.strictEqual(calculateWeightedProductPricing(banan, 1000).finalTotal, 15000);

  assert.strictEqual(calculateWeightedProductPricing(olma, 250).finalTotal, 5000);
  assert.strictEqual(calculateWeightedProductPricing(olma, 750).finalTotal, 15000);
});

// 3. Validatsiya: bo'sh, 0, manfiy, kasr gramm va qoldiqdan oshib ketishni bloklash
runTest('3. Faqat musbat butun gramm ruxsati va qoldiqdan oshmasligi', () => {
  assert.strictEqual(parseGramWeightInput('').ok, false);
  assert.strictEqual(parseGramWeightInput('0').ok, false);
  assert.strictEqual(parseGramWeightInput('-500').ok, false);
  assert.strictEqual(parseGramWeightInput('12.5').ok, false);
  assert.strictEqual(parseGramWeightInput('500').grams, 500);

  assert.strictEqual(getMaxGramsForKgStock(0.5), 500);
  assert.strictEqual(getMaxGramsForKgStock(1.25), 1250);
  assert.strictEqual(gramsToKg(500), 0.5);
  assert.strictEqual(gramsToKg(250), 0.25);

  const lowStockBanan = [{ id: 'banan', name: 'Banan', price: 15000, stock: 0.4, unit: 'kg' }];
  const tooMuch = validateAndBuildQuickSale({
    isSlotsExpanded: false,
    selectedProduct: 'banan',
    saleQty: 500,
    products: lowStockBanan,
    storeType: 'food'
  });
  assert.strictEqual(tooMuch.ok, false);

  const emptyWeight = validateAndBuildQuickSale({
    isSlotsExpanded: false,
    selectedProduct: 'banan',
    saleQty: '',
    products: lowStockBanan,
    storeType: 'food'
  });
  assert.strictEqual(emptyWeight.ok, false);
});

// 4. Ombor birligi "kg" vs "gramm" (standart 1000g fallback) va "dona", hamda chegirma bilan gramm hisobi
runTest('4. Chegirma bilan kg gramm hisobi (15 000 * 500g = 7 500, -20% = 6 000), "gramm" (1000g fallback) va "dona" mahsulotlar', () => {
  const prods = [
    { id: 'banan', name: 'Banan', price: 15000, costPrice: 10000, stock: 10, unit: 'kg', discountPercent: 20 },
    { id: 'ziravor', name: 'Ziravor', price: 50000, costPrice: 30000, stock: 20, unit: 'gramm' },
    { id: 'non', name: 'Non', price: 4000, costPrice: 2500, stock: 20, unit: 'dona' }
  ];

  // Banan (kg, 20% chegirma) + Non (dona) 30-slotda
  let slots = createEmptySlots();
  slots = setSlotProductSelection(slots, 0, 'banan', prods, [], 'food');
  assert.strictEqual(slots[0].qty, '', 'kg mahsulot tanlanganda og‘irlik kiritilguncha bo‘sh turishi kerak');
  let sumBefore = calculateSlotsSummary(slots, prods, [], 'food');
  assert.strictEqual(sumBefore.canSubmit, false, 'Og‘irliksiz savdoni tasdiqlab bo‘lmasin');

  slots = updateSlotQuantity(slots, 0, 500, prods, [], 'food');
  slots = setSlotProductSelection(slots, 1, 'ziravor', prods, [], 'food');
  assert.strictEqual(slots[1].qty, '', 'unit="gramm" mahsulot tanlanganda ham gramm kiritilguncha bo‘sh turishi kerak');
  assert.strictEqual(slots[1].isGramUnitSale, true);
  assert.strictEqual(slots[1].unitWeightGrams, 1000, 'Og‘irligi yo‘q eski gramm mahsulot 1000g standart qabul qilinadi');
  slots = updateSlotQuantity(slots, 1, 500, prods, [], 'food');
  slots = setSlotProductSelection(slots, 2, 'non', prods, [], 'food'); // default 1 dona

  const summary = calculateSlotsSummary(slots, prods, [], 'food');
  assert.strictEqual(summary.canSubmit, true);
  // 6000 (banan 500g -20%) + 25000 (50 000 * 500g / 1000g ziravor) + 4000 (non 1) = 35 000
  assert.strictEqual(summary.totalAmount, 6000 + 25000 + 4000);

  const bananItem = summary.paidItems.find(i => i.productId === 'banan');
  assert.strictEqual(bananItem.isWeighted, true);
  assert.strictEqual(bananItem.weightGrams, 500);
  assert.strictEqual(bananItem.qty, 0.5); // Ombordan aniq 0.5 kg ayiriladi!
  assert.strictEqual(bananItem.originalPrice, 7500);
  assert.strictEqual(bananItem.discountPercent, 20);
  assert.strictEqual(bananItem.discountAmount, 1500);
  assert.strictEqual(bananItem.total, 6000);

  // Ziravor (unit="gramm") isWeighted emas (kg dan ajralib turadi), 1000g fallback bilan 500g = 0.5 dona
  const ziravorItem = summary.paidItems.find(i => i.productId === 'ziravor');
  assert.strictEqual(ziravorItem.isWeighted, undefined);
  assert.strictEqual(ziravorItem.isGramUnitSale, true);
  assert.strictEqual(ziravorItem.unitWeightGrams, 1000);
  assert.strictEqual(ziravorItem.soldGrams, 500);
  assert.strictEqual(ziravorItem.qty, 0.5);
  assert.strictEqual(ziravorItem.total, 25000);

  // Boshqa do'konda ("construction") unit="kg" mahsulot grammga kirmaydi: default 1, 1*price
  const constrSale = validateAndBuildQuickSale({
    isSlotsExpanded: false,
    selectedProduct: 'banan',
    saleQty: 2,
    products: [{ id: 'banan', name: 'Sement', price: 15000, stock: 10, unit: 'kg' }],
    storeType: 'construction'
  });
  assert.strictEqual(constrSale.ok, true);
  assert.strictEqual(constrSale.payload.total, 30000);
  assert.strictEqual(constrSale.payload.items[0].isWeighted, undefined);
});

// 5. Bonus aksiya + gramm + Jami hisob vs Kelishilgan summa + Moliya + Supabase roundtrip
runTest('5. Bonus aksiya bilan gramm, Kelishilgan summa, Yalpi foyda va Supabase snapshot (F5)', () => {
  const prods = [
    { id: 'banan', name: 'Banan', price: 15000, costPrice: 10000, stock: 5, unit: 'kg' },
    { id: 'non', name: 'Non', price: 4000, costPrice: 2500, stock: 10, unit: 'dona' }
  ];
  const promos = [
    { id: 'pr-1', mainProductId: 'banan', bonusProductId: 'non', mainQty: 2, bonusQty: 1, promoType: '2+1', isActive: true }
  ];

  // 2 000 gramm (2 kg) Banan sotilsa -> 30 000 so'm + 1 dona Non bonus (0 so'm)
  let slots = expandInitialProductToSlots('banan', 2000, prods, promos, 'food');
  const built = validateAndBuildQuickSale({
    isSlotsExpanded: true,
    slots,
    products: prods,
    promotions: promos,
    paymentType: 'Naqd',
    agreedTotal: 28000,
    storeType: 'food'
  });
  assert.strictEqual(built.ok, true);
  assert.strictEqual(built.payload.autoTotal, 30000);
  assert.strictEqual(built.payload.agreedTotal, 28000);
  assert.strictEqual(built.payload.total, 28000);
  assert.strictEqual(built.payload.bonusItems.length, 1);
  assert.strictEqual(built.payload.bonusItems[0].price, 0);

  // Yana bir xil 500g Banan savdosida Yalpi foyda: revenue 7500, cost = 10000 * 0.5 = 5000 -> grossProfit = 2500
  const halfKgBuilt = validateAndBuildQuickSale({
    isSlotsExpanded: false,
    selectedProduct: 'banan',
    saleQty: 500,
    products: prods,
    promotions: [],
    paymentType: 'Karta',
    storeType: 'food'
  });
  assert.strictEqual(halfKgBuilt.ok, true);
  const fin = getSaleFinancials({ ...halfKgBuilt.payload, date: '2026-12-06' }, prods);
  assert.strictEqual(fin.revenue, 7500);
  assert.strictEqual(fin.cardSales, 7500);
  assert.strictEqual(fin.cost, 5000);
  assert.strictEqual(fin.grossProfit, 2500);

  // Supabase roundtrip: 0.5 kg kasr qty aniq tiklanishi shart
  const dbRow = toDBSale({ ...halfKgBuilt.payload, id: 's-gram-1', product: 'Banan', price: 15000, date: '2026-12-06' }, 'store-food');
  const restored = fromDBSale(dbRow);
  assert.strictEqual(restored.qty, 0.5);
  assert.strictEqual(restored.isWeighted, true);
  assert.strictEqual(restored.weightGrams, 500);
  assert.strictEqual(restored.pricePerKg, 15000);
  assert.strictEqual(restored.items[0].qty, 0.5);
  assert.strictEqual(restored.items[0].weightGrams, 500);

  // Katalog narxi keyin 25 000 ga o'zgarsa ham tarixiy savdo 7 500 / foyda 2 500 qolishi
  const updatedCatalog = [{ ...prods[0], price: 25000, discountPercent: 30 }];
  const finAfter = getSaleFinancials(restored, updatedCatalog);
  assert.strictEqual(finAfter.revenue, 7500);
  assert.strictEqual(finAfter.grossProfit, 2500);

  // Ombor juft slotlari qoldig'i: 4.5 kg Banan + 1 dona Non -> 2+1 da 2 kg Aksiya + 2.5 kg oddiy qolishi
  const invLayout = computeInventoryPairedLayout([{ ...prods[0], stock: 4.5 }, { ...prods[1], stock: 1 }], promos);
  assert.strictEqual(invLayout.pairedGroups[0].mainQty, 2);
  assert.strictEqual(invLayout.normalItems.find(i => i.product.id === 'banan').displayStock, 2.5);
});

// 6. StoreContext, QuickActionModal, SalesPage va ReceiptModal statik tekshiruvi
runTest('6. UI va StoreContext himoyalari (gramm input, bekor qilishda kasr tiklash, chek)', () => {
  const modalSrc = fs.readFileSync(path.join(__dirname, 'src/components/QuickActionModal.jsx'), 'utf8');
  const ctxSrc = fs.readFileSync(path.join(__dirname, 'src/context/StoreContext.jsx'), 'utf8');
  const receiptSrc = fs.readFileSync(path.join(__dirname, 'src/components/ReceiptModal.jsx'), 'utf8');
  const salesPageSrc = fs.readFileSync(path.join(__dirname, 'src/pages/SalesPage.jsx'), 'utf8');

  assert.ok(modalSrc.includes('pos-initial-weight-input') && modalSrc.includes('pos-slot-weight-input-'));
  assert.ok(modalSrc.includes('isKgProductForGramSale'));
  assert.ok(ctxSrc.includes('roundStockQty') && ctxSrc.includes('it.isWeighted || it.isGramUnitSale || (rawQ > 0 && rawQ % 1 !== 0)'));
  assert.ok(receiptSrc.includes('weightGrams') && receiptSrc.includes('gramm'));
  assert.ok(salesPageSrc.includes('seller-cart-weight-') && salesPageSrc.includes('isKgProductForGramSale'));
});

console.log('\n================================================================');
console.log(`NATIJA: ${passed + failed} ta test | ✅ ${passed} PASS | ❌ ${failed} FAIL`);
console.log('================================================================');
if (failed > 0) process.exit(1);
