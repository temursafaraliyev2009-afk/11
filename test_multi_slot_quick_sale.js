// test_multi_slot_quick_sale.js
// Savatchi — Yangi savdoda 30 ta mahsulot sloti (Tezkor savdo) to'liq test to'plami

import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  MAX_SALE_SLOTS,
  ALLOWED_QUICK_SALE_PAYMENT_TYPES,
  createEmptySlots,
  getUsedQtyInOtherSlots,
  getMaxAllowedQtyForSlot,
  expandInitialProductToSlots,
  setSlotProductSelection,
  updateSlotQuantity,
  calculateSlotsSummary,
  validateAndBuildQuickSale
} from './src/utils/quickSaleUtils.js';

import {
  getSaleFinancials,
  aggregateSalesFinancials,
  buildPeriodFinancialReports
} from './src/utils/financeUtils.js';

import { toDBSale, fromDBSale } from './src/services/supabaseDataService.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

console.log('================================================================');
console.log('SAVATCHI — YANGI SAVDODA 30 TA MAHSULOT SLOTI TESTLARI');
console.log('================================================================\n');

let passed = 0;
let failed = 0;

function runTest(name, fn) {
  try {
    fn();
    console.log(`✅ [PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`❌ [FAIL] ${name}`);
    console.error(`   Error: ${err.message || err}`);
    failed++;
  }
}

// 35 ta namuna mahsulot yaratamiz (30 ta alohida mahsulot bilan savdo testlari uchun)
const sampleProducts = Array.from({ length: 35 }, (_, i) => ({
  id: `prod-${i + 1}`,
  name: `Mahsulot ${i + 1}`,
  unit: i % 3 === 0 ? 'kg' : 'dona',
  price: (i + 1) * 5000,
  costPrice: (i + 1) * 3500,
  stock: 20 + i,
  emoji: '📦'
}));
sampleProducts.push({
  id: 'prod-zero',
  name: 'Tugagan tovar',
  unit: 'dona',
  price: 10000,
  costPrice: 7000,
  stock: 0,
  emoji: '📦'
});

// Store simulation (addSale + stock deduction + sales history + rollback on error)
function createStoreSimulator(initialProducts) {
  let products = initialProducts.map(p => ({ ...p }));
  let sales = [];

  function addSale(saleData, sellerName = 'Sotuvchi') {
    const hasItems = Array.isArray(saleData?.items) && saleData.items.length > 0;
    const stockDeltaMap = new Map();

    if (hasItems) {
      for (const item of saleData.items) {
        const qty = Math.floor(Number(item.qty));
        if (!Number.isFinite(qty) || qty < 1) {
          throw new Error('Miqdor kamida 1 bo‘lishi kerak');
        }
        if (item.productId) {
          stockDeltaMap.set(item.productId, (stockDeltaMap.get(item.productId) || 0) + qty);
        }
      }
      for (const [prodId, needed] of stockDeltaMap.entries()) {
        const prod = products.find(p => p.id === prodId);
        if (!prod) throw new Error('Mahsulot topilmadi');
        if (needed > prod.stock) {
          throw new Error(`Omborda yetarli qoldiq yo‘q: ${prod.name}`);
        }
      }
    }

    const totalQty = hasItems
      ? saleData.items.reduce((s, it) => s + Number(it.qty), 0)
      : Number(saleData.qty || 1);
    const grandTotal = hasItems
      ? saleData.items.reduce((s, it) => s + Number(it.total), 0)
      : Number(saleData.total || 0);
    const totalCostSum = hasItems
      ? saleData.items.reduce((s, it) => s + Number(it.costPrice) * Number(it.qty), 0)
      : Number(saleData.costPrice || 0) * totalQty;

    const newSale = {
      id: `s-${Date.now()}-${sales.length + 1}`,
      date: '2026-11-25',
      time: '12:30',
      productId: hasItems && saleData.items.length === 1 ? saleData.items[0].productId : null,
      product: hasItems
        ? (saleData.items.length === 1
            ? saleData.items[0].productName
            : saleData.items.slice(0, 3).map(it => it.productName).join(', ') + (saleData.items.length > 3 ? ` (+${saleData.items.length - 3} ta)` : ''))
        : saleData.productName,
      qty: totalQty,
      unit: hasItems && saleData.items.length === 1 ? saleData.items[0].unit : 'dona',
      price: totalQty > 0 ? Math.round(grandTotal / totalQty) : 0,
      costPrice: totalQty > 0 ? Number((totalCostSum / totalQty).toFixed(2)) : 0,
      costStatus: 'exact',
      total: grandTotal,
      items: hasItems ? saleData.items.map(it => ({ ...it })) : undefined,
      seller: sellerName,
      paymentType: saleData.paymentType || 'Naqd',
      saleType: 'retail',
      isDebtCollection: false,
      storeId: 'store-test-1'
    };

    sales = [newSale, ...sales];
    products = products.map(p => {
      const deduct = stockDeltaMap.get(p.id);
      if (!deduct) return p;
      return { ...p, stock: Math.max(0, p.stock - deduct) };
    });

    return newSale;
  }

  return {
    addSale,
    getProducts: () => products,
    getSales: () => sales
  };
}

// 1. Birinchi mahsulot tanlanmaganda ↴ tugmasi ishlamasligi
runTest('1. Birinchi mahsulot tanlanmaganda ↴ tugmasi ishlamasligi va slotlar ochilmasligi', () => {
  const expanded = expandInitialProductToSlots('', 1, sampleProducts);
  assert.strictEqual(expanded, null, 'Tanlanmagan mahsulotda expand null qaytarishi kerak');

  const zeroStockExpanded = expandInitialProductToSlots('prod-zero', 1, sampleProducts);
  assert.strictEqual(zeroStockExpanded, null, 'Qoldig‘i 0 bo‘lgan mahsulotda expand null qaytarishi kerak');

  const modalSrc = fs.readFileSync(path.join(__dirname, 'src/components/QuickActionModal.jsx'), 'utf8');
  assert.ok(modalSrc.includes('disabled={!selectedProduct}'), '↴ tugmasi selectedProduct yo‘q paytda disabled bo‘lishi kerak');
  assert.ok(modalSrc.includes('>↴<') || modalSrc.includes('\n                      ↴\n'), 'Tugmada faqat ↴ belgisi bo‘lishi kerak');
});

// 2. Mahsulot tanlanganda ↴ tugmasi faollashishi
runTest('2. Birinchi mahsulot tanlanganda ↴ tugmasi va savdo holati faollashishi', () => {
  const expanded = expandInitialProductToSlots('prod-1', 1, sampleProducts);
  assert.ok(Array.isArray(expanded), 'Mahsulot tanlanganda expand massiv qaytarishi kerak');
  assert.strictEqual(expanded.length, 30, 'Jami slotlar soni qat’iy 30 ta bo‘lishi kerak');
});

// 3 & 4 & 5. Tugma bosilganda birinchi mahsulot va miqdori 1-slotga o'tishi, qolgan 29 slot bo'sh ochilishi
runTest('3-5. ↴ bosilganda 1-mahsulot va uning miqdori 1-slotga o‘tishi hamda 29 bo‘sh slot ochilishi', () => {
  const initialQty = 4;
  const slots = expandInitialProductToSlots('prod-2', initialQty, sampleProducts);

  assert.strictEqual(slots.length, MAX_SALE_SLOTS, '30 ta slot yaratilishi shart');
  assert.strictEqual(slots[0].slotNumber, 1);
  assert.strictEqual(slots[0].productId, 'prod-2', '1-slotda birinchi mahsulot bo‘lishi kerak');
  assert.strictEqual(slots[0].qty, 4, 'Avval tanlangan miqdor 1-slotga saqlanib o‘tishi kerak');

  for (let i = 1; i < 30; i++) {
    assert.strictEqual(slots[i].slotNumber, i + 1);
    assert.strictEqual(slots[i].productId, '', `${i + 1}-slot dastlab bo‘sh bo‘lishi kerak`);
    assert.strictEqual(slots[i].qty, '', `${i + 1}-slot miqdori dastlab bo‘sh bo‘lishi kerak`);
  }
});

// 6. Bo'sh slotga miqdor kiritib bo'lmasligi (na tugma, na klaviatura)
runTest('6. Bo‘sh slotga miqdor kiritib bo‘lmasligi va summaga ta’sir qilmasligi', () => {
  let slots = createEmptySlots(30);
  const afterAttempt1 = updateSlotQuantity(slots, 3, 5, sampleProducts);
  assert.strictEqual(afterAttempt1[3].qty, '', 'Bo‘sh slot miqdori o‘zgarmasligi kerak');

  const afterAttemptNeg = updateSlotQuantity(slots, 0, -2, sampleProducts);
  assert.strictEqual(afterAttemptNeg[0].qty, '', 'Bo‘sh slotga manfiy qiymat ham kirmasligi kerak');

  const summary = calculateSlotsSummary(afterAttempt1, sampleProducts);
  assert.strictEqual(summary.totalAmount, 0);
  assert.strictEqual(summary.canSubmit, false);

  const modalSrc = fs.readFileSync(path.join(__dirname, 'src/components/QuickActionModal.jsx'), 'utf8');
  assert.ok(modalSrc.includes('disabled={!isSlotActive}'), 'Bo‘sh slot inputi disabled bo‘lishi kerak');
  assert.ok(modalSrc.includes('readOnly={!isSlotActive}'), 'Bo‘sh slot inputi readOnly bo‘lishi kerak');
  assert.ok(modalSrc.includes('(e) => e.preventDefault()'), 'Bo‘sh slotda klaviatura kiritish bloklanishi kerak');
});

// 7. Mahsulot tanlanganda slot faollashishi, tozalanganda nofaolga qaytishi, 0..stock chegaralari
runTest('7. Mahsulot tanlanganda slot faollashishi, standart 1 dona bo‘lishi va tozalanganda qaytishi', () => {
  let slots = expandInitialProductToSlots('prod-1', 2, sampleProducts);
  // 2-slotga mahsulot tanlaymiz
  slots = setSlotProductSelection(slots, 1, 'prod-3', sampleProducts);
  assert.strictEqual(slots[1].productId, 'prod-3');
  assert.strictEqual(slots[1].qty, 1, 'Yangi tanlangan mahsulot miqdori standart 1 bo‘lishi kerak');

  // Miqdorni 0 dan kichik qilishga urinish
  slots = updateSlotQuantity(slots, 1, -5, sampleProducts);
  assert.strictEqual(slots[1].qty, 0, 'Miqdor 0 dan kichik bo‘lmasligi kerak');

  // Miqdorni qoldiqdan katta qilishga urinish (prod-3 stock = 22)
  slots = updateSlotQuantity(slots, 1, 999, sampleProducts);
  assert.strictEqual(slots[1].qty, 22, 'Miqdor ombor qoldig‘idan oshmasligi kerak');

  // Bir xil mahsulotni 3-slotga ham qo'shib qoldiq taqsimotini tekshirish
  slots = updateSlotQuantity(slots, 1, 15, sampleProducts); // prod-3 dan 15 ta 2-slotda
  slots = setSlotProductSelection(slots, 2, 'prod-3', sampleProducts); // 3-slotga yana prod-3
  assert.strictEqual(slots[2].qty, 1);
  const maxForSlot3 = getMaxAllowedQtyForSlot(slots, 2, 'prod-3', sampleProducts);
  assert.strictEqual(maxForSlot3, 7, '3-slot uchun qolgan maksimal qoldiq 22 - 15 = 7 bo‘lishi kerak');
  slots = updateSlotQuantity(slots, 2, 10, sampleProducts);
  assert.strictEqual(slots[2].qty, 7, 'Bir xil mahsulot bir nechta slotda umumiy qoldiqdan oshmasligi kerak');

  // Mahsulotni tozalash -> miqdor ham tozalanishi va slot yana nofaol bo'lishi kerak
  slots = setSlotProductSelection(slots, 2, '', sampleProducts);
  assert.strictEqual(slots[2].productId, '');
  assert.strictEqual(slots[2].qty, '');
});

// 8 & 9 & 10 & 11. 1 ta, 5 ta va 30 ta mahsulot bilan savdo, jami summa, Naqd/Karta, ombor qoldig'i kamayishi
runTest('8a. 1 ta mahsulot bilan savdo (dastlabki rejim + Naqd)', () => {
  const sim = createStoreSimulator(sampleProducts);
  const res = validateAndBuildQuickSale({
    isSlotsExpanded: false,
    selectedProduct: 'prod-1', // price 5000, stock 20
    saleQty: 3,
    slots: createEmptySlots(),
    products: sim.getProducts(),
    paymentType: 'Naqd',
    sellerName: 'Aziza'
  });
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.payload.total, 15000);
  const saved = sim.addSale(res.payload, 'Aziza');
  assert.strictEqual(sim.getSales().length, 1, '1 ta savdo yozuvi yaratilishi kerak');
  assert.strictEqual(saved.total, 15000);
  assert.strictEqual(saved.paymentType, 'Naqd');
  assert.strictEqual(sim.getProducts().find(p => p.id === 'prod-1').stock, 17, 'Ombor 20 -> 17 ga kamayishi kerak');
});

runTest('8b. 5 ta mahsulot bilan savdo (Karta to‘lovi, har bir mahsulot va jami summa aniq)', () => {
  const sim = createStoreSimulator(sampleProducts);
  let slots = expandInitialProductToSlots('prod-1', 2, sim.getProducts()); // 2 * 5000 = 10000
  slots = setSlotProductSelection(slots, 1, 'prod-2', sim.getProducts());  // 1 * 10000 = 10000
  slots = setSlotProductSelection(slots, 2, 'prod-3', sim.getProducts());  // 1 * 15000 = 15000
  slots = updateSlotQuantity(slots, 2, 3, sim.getProducts());              // 3 * 15000 = 45000
  slots = setSlotProductSelection(slots, 3, 'prod-4', sim.getProducts());  // 1 * 20000 = 20000
  slots = setSlotProductSelection(slots, 4, 'prod-5', sim.getProducts());  // 1 * 25000 = 25000
  slots = updateSlotQuantity(slots, 4, 2, sim.getProducts());              // 2 * 25000 = 50000

  const expectedTotal = 10000 + 10000 + 45000 + 20000 + 50000; // 135,000
  const expectedUnits = 2 + 1 + 3 + 1 + 2; // 9

  const res = validateAndBuildQuickSale({
    isSlotsExpanded: true,
    slots,
    products: sim.getProducts(),
    paymentType: 'Karta',
    sellerName: 'Sardor'
  });
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.payload.items.length, 5);
  assert.strictEqual(res.payload.qty, expectedUnits);
  assert.strictEqual(res.payload.total, expectedTotal);

  const saved = sim.addSale(res.payload, 'Sardor');
  assert.strictEqual(sim.getSales().length, 1, '5 ta mahsulot bitta savdo yozuvi sifatida saqlanishi kerak');
  assert.strictEqual(saved.items.length, 5);
  assert.strictEqual(saved.total, expectedTotal);
  assert.strictEqual(saved.paymentType, 'Karta');

  // Ombor qoldiqlari har bir mahsulot bo'yicha alohida kamayganini tekshirish
  const afterProds = sim.getProducts();
  assert.strictEqual(afterProds.find(p => p.id === 'prod-1').stock, 18);
  assert.strictEqual(afterProds.find(p => p.id === 'prod-2').stock, 20);
  assert.strictEqual(afterProds.find(p => p.id === 'prod-3').stock, 19);
  assert.strictEqual(afterProds.find(p => p.id === 'prod-4').stock, 22);
  assert.strictEqual(afterProds.find(p => p.id === 'prod-5').stock, 22);
});

runTest('8c. 30 ta mahsulot (to‘liq 30 slot) bilan bitta savdo va ombor kamayishi', () => {
  const sim = createStoreSimulator(sampleProducts);
  let slots = expandInitialProductToSlots('prod-1', 1, sim.getProducts());
  for (let idx = 1; idx < 30; idx++) {
    slots = setSlotProductSelection(slots, idx, `prod-${idx + 1}`, sim.getProducts());
    if (idx % 2 === 1) {
      slots = updateSlotQuantity(slots, idx, 2, sim.getProducts());
    }
  }

  let expectedTotal = 0;
  let expectedUnits = 0;
  for (let i = 0; i < 30; i++) {
    const qty = i === 0 ? 1 : (i % 2 === 1 ? 2 : 1);
    const price = (i + 1) * 5000;
    expectedTotal += qty * price;
    expectedUnits += qty;
  }

  const res = validateAndBuildQuickSale({
    isSlotsExpanded: true,
    slots,
    products: sim.getProducts(),
    paymentType: 'Naqd',
    sellerName: 'Temur'
  });
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.payload.items.length, 30, 'Barcha 30 ta slot item bo‘lishi kerak');
  assert.strictEqual(res.payload.total, expectedTotal);
  assert.strictEqual(res.payload.qty, expectedUnits);

  const saved = sim.addSale(res.payload, 'Temur');
  assert.strictEqual(sim.getSales().length, 1, '30 ta mahsulot ham bitta savdo operatsiyasi bo‘lishi kerak');
  assert.strictEqual(saved.items.length, 30);
  assert.strictEqual(saved.total, expectedTotal);

  for (let i = 0; i < 30; i++) {
    const origStock = 20 + i;
    const expectedUsed = i === 0 ? 1 : (i % 2 === 1 ? 2 : 1);
    const curStock = sim.getProducts().find(p => p.id === `prod-${i + 1}`).stock;
    assert.strictEqual(curStock, origStock - expectedUsed, `prod-${i + 1} ombor qoldig‘i aniq kamayishi kerak`);
  }
});

// 11b. Xatolik holatida ombor miqdori o'zgarmasligi
runTest('11b. Xatolik (qoldiq yetishmasligi yoki noto‘g‘ri miqdor) holatida ombor o‘zgarmasligi', () => {
  const sim = createStoreSimulator(sampleProducts);
  const beforeStocks = sim.getProducts().map(p => ({ id: p.id, stock: p.stock }));

  // Ombor qoldig'idan oshiq miqdorli soxta payload bilan xato keltirib chiqaramiz
  let errorCaught = false;
  try {
    sim.addSale({
      items: [
        { productId: 'prod-1', productName: 'Mahsulot 1', qty: 2, price: 5000, total: 10000, costPrice: 3500 },
        { productId: 'prod-2', productName: 'Mahsulot 2', qty: 999, price: 10000, total: 9990000, costPrice: 7000 }
      ],
      paymentType: 'Naqd'
    });
  } catch (e) {
    errorCaught = true;
  }

  assert.strictEqual(errorCaught, true, 'Oshiq miqdorda xatolik tashlanishi shart');
  assert.strictEqual(sim.getSales().length, 0, 'Xatolik bo‘lganda savdo yozilmasligi kerak');
  const afterStocks = sim.getProducts().map(p => ({ id: p.id, stock: p.stock }));
  assert.deepStrictEqual(afterStocks, beforeStocks, 'Xatolikda prod-1 ham, prod-2 ham ombor miqdori umuman o‘zgarmasligi kerak!');
});

// 12. Savdo tarixi, hisobotlar, mahsulot tannarxi va Supabase sinxronlash (round-trip)
runTest('12. Hisobotlar (tannarx, foyda, grafik) va Supabase sinxronlash (30 ta mahsulot bilan)', () => {
  const sim = createStoreSimulator(sampleProducts);
  let slots = expandInitialProductToSlots('prod-1', 2, sim.getProducts()); // rev 10,000, cost 7,000
  slots = setSlotProductSelection(slots, 1, 'prod-2', sim.getProducts());  // rev 10,000, cost 7,000
  slots = setSlotProductSelection(slots, 2, 'prod-3', sim.getProducts());  // rev 15,000, cost 10,500
  const val = validateAndBuildQuickSale({
    isSlotsExpanded: true,
    slots,
    products: sim.getProducts(),
    paymentType: 'Karta',
    sellerName: 'Temur'
  });
  const savedSale = sim.addSale(val.payload, 'Temur');

  // Supabase DB serializatsiya + deserializatsiya (toDBSale -> fromDBSale)
  const dbRow = toDBSale(savedSale, 'store-test-1');
  assert.strictEqual(dbRow.payment_type, 'Karta');
  assert.strictEqual(dbRow.quantity, 4);
  assert.strictEqual(dbRow.total, 35000);
  const restoredSale = fromDBSale(dbRow);
  assert.ok(Array.isArray(restoredSale.items), 'fromDBSale items massivini tiklashi kerak');
  assert.strictEqual(restoredSale.items.length, 3);
  assert.strictEqual(restoredSale.items[2].qty, 1);
  assert.strictEqual(restoredSale.items[2].total, 15000);

  // financeUtils tekshiruvi
  const fin = getSaleFinancials(restoredSale, sampleProducts);
  assert.strictEqual(fin.revenue, 35000);
  assert.strictEqual(fin.cost, 24500, '3 ta mahsulot tannarxi yig‘indisi aniq 24 500 bo‘lishi kerak');
  assert.strictEqual(fin.profit, 10500, 'Yalpi foyda 35 000 - 24 500 = 10 500 bo‘lishi kerak');
  assert.strictEqual(fin.cardSales, 35000);
  assert.strictEqual(fin.cashSales, 0);

  const agg = aggregateSalesFinancials([restoredSale], sampleProducts, '2026-11-25');
  assert.strictEqual(agg.count, 1, 'Barcha 3 mahsulot bitta savdo operatsiyasi hisoblanadi');
  assert.strictEqual(agg.itemsSold, 4, 'Sotilgan jami dona 4 ta');
  assert.strictEqual(agg.revenue, 35000);
  assert.strictEqual(agg.cost, 24500);
  assert.strictEqual(agg.profit, 10500);

  const periodReports = buildPeriodFinancialReports([restoredSale], sampleProducts, new Date('2026-11-25T15:00:00+05:00'));
  assert.strictEqual(periodReports['Bugun'].currentRevenue, 35000);
  assert.strictEqual(periodReports['Bugun'].cost, 24500);
  assert.strictEqual(periodReports['Bugun'].profit, 10500);
  assert.strictEqual(periodReports['Bugun'].salesCount, 1);

  // Reports, Sales, Dashboard, DashboardHeader va ReceiptModal multi-item unpack qo'llab-quvvatlashi
  const reportsSrc = fs.readFileSync(path.join(__dirname, 'src/pages/Reports.jsx'), 'utf8');
  const salesSrc = fs.readFileSync(path.join(__dirname, 'src/pages/Sales.jsx'), 'utf8');
  const dashboardSrc = fs.readFileSync(path.join(__dirname, 'src/pages/Dashboard.jsx'), 'utf8');
  const receiptSrc = fs.readFileSync(path.join(__dirname, 'src/components/ReceiptModal.jsx'), 'utf8');
  assert.ok(reportsSrc.includes('Array.isArray(s.items)'), 'Reports.jsx ko‘p mahsulotli savdoni mahsulotlar kesimida ochishi kerak');
  assert.ok(salesSrc.includes('Array.isArray(s.items)'), 'Sales.jsx topProductsList da ko‘p mahsulotli savdoni ochishi kerak');
  assert.ok(dashboardSrc.includes('Array.isArray(s.items)'), 'Dashboard.jsx bugungi mahsulotlar tahlilida ko‘p mahsulotli savdoni ochishi kerak');
  assert.ok(receiptSrc.includes('Array.isArray(sale.items)'), 'ReceiptModal.jsx chekda barcha mahsulotlarni ko‘rsatishi kerak');
});

// 13. UI cheklovlari tekshiruvi: Qarz/Boshqa va ✓ olib tashlanganligi
runTest('13. UI cheklovlari: Qarz/Boshqa olib tashlangani, ✓ yo‘qligi, Naqd/Karta/Pul o\'tkazmasi va dark/blue uslub', () => {
  const modalSrc = fs.readFileSync(path.join(__dirname, 'src/components/QuickActionModal.jsx'), 'utf8');
  const saleSection = modalSrc.slice(modalSrc.indexOf('{/* 1. SALE FORM */}'), modalSrc.indexOf('{/* 2. DEBT FORM */}'));

  assert.ok(!saleSection.includes('✓'), 'Tasdiqlash tugmasida ✓ belgisi bo‘lmasligi kerak');
  assert.ok(!saleSection.includes('<Check'), 'Check ikonkasi ishlatilmasligi kerak');
  assert.ok(!saleSection.includes('Qarz'), 'Tezkor savdoda Qarz tanlovi bo‘lmasligi kerak');
  assert.ok(!saleSection.includes('Boshqa'), 'Tezkor savdoda Boshqa tanlovi bo‘lmasligi kerak');
  assert.ok(!saleSection.includes('Lightbulb'), 'Lampochka ikonkasi qo‘shilmasligi kerak');
  assert.ok(
    saleSection.includes("'Naqd'") && saleSection.includes("'Karta'") && saleSection.includes("Pul o'tkazmasi"),
    'Naqd, Karta va Pul o\'tkazmasi bo‘lishi kerak'
  );
  assert.ok(saleSection.includes('max-h-[290px]') && saleSection.includes('overflow-y-auto'), 'Slotlar konteyneri ichki scroll bilan cheklangan bo‘lishi kerak');
  assert.ok(saleSection.includes('sm:grid-cols-2'), 'Slotlar ikki ustunli maketda bo‘lishi kerak');
  assert.deepStrictEqual(ALLOWED_QUICK_SALE_PAYMENT_TYPES, ['Naqd', 'Karta', "Pul o'tkazmasi"]);
});

console.log('\n================================================================');
console.log(`NATIJA: ${passed + failed} ta test | ✅ ${passed} PASS | ❌ ${failed} FAIL`);
console.log('================================================================');

if (failed > 0) process.exit(1);
process.exit(0);
