import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  ALLOWED_QUICK_SALE_PAYMENT_TYPES,
  normalizeQuickSalePaymentType,
  createEmptySlots,
  validateAndBuildQuickSale
} from './src/utils/quickSaleUtils.js';
import {
  isTransferPaymentType,
  getSaleFinancials,
  aggregateSalesFinancials,
  buildPeriodFinancialReports
} from './src/utils/financeUtils.js';
import { toDBSale, fromDBSale } from './src/services/supabaseDataService.js';
import { getLocalDateString } from './src/utils/dateUtils.js';

let passed = 0;
function test(name, fn) {
  try {
    fn();
    console.log(`✅ ${name}`);
    passed++;
  } catch (err) {
    console.error(`❌ ${name}:`, err?.stack || err?.message || err);
    process.exitCode = 1;
  }
}

test('1. ALLOWED_QUICK_SALE_PAYMENT_TYPES includes Naqd, Karta, and Pul o\'tkazmasi', () => {
  assert.deepStrictEqual(ALLOWED_QUICK_SALE_PAYMENT_TYPES, ['Naqd', 'Karta', "Pul o'tkazmasi"]);
  assert.strictEqual(normalizeQuickSalePaymentType('Naqd'), 'Naqd');
  assert.strictEqual(normalizeQuickSalePaymentType('Karta'), 'Karta');
  assert.strictEqual(normalizeQuickSalePaymentType("Pul o'tkazmasi"), "Pul o'tkazmasi");
  assert.strictEqual(normalizeQuickSalePaymentType('Pul o‘tkazmasi'), "Pul o'tkazmasi");
  assert.strictEqual(normalizeQuickSalePaymentType('Unknown'), 'Naqd');
});

test('2. validateAndBuildQuickSale saves Pul o\'tkazmasi without altering totals, discounts, promos, or kg->gram', () => {
  const products = [
    { id: 'p-1', name: 'Olma', unit: 'kg', price: 20000, costPrice: 12000, discountPercent: 20, stock: 10, storeType: 'food' },
    { id: 'p-2', name: 'Non', unit: 'dona', price: 4000, costPrice: 2500, stock: 20, storeType: 'food' }
  ];
  // Weighted kg->gram with 20% discount + AgreedTotal check
  const resTransfer = validateAndBuildQuickSale({
    isSlotsExpanded: false,
    selectedProduct: 'p-1',
    saleQty: '500',
    slots: createEmptySlots(),
    products,
    promotions: [],
    paymentType: "Pul o'tkazmasi",
    sellerName: 'Kassir',
    agreedTotal: undefined,
    storeType: 'food'
  });
  assert.strictEqual(resTransfer.ok, true);
  assert.strictEqual(resTransfer.payload.paymentType, "Pul o'tkazmasi");
  assert.strictEqual(resTransfer.payload.total, 8000); // 20 000 * 0.5kg = 10 000, -20% = 8 000

  // Multi-slot + Agreed Total + Pul o'tkazmasi
  const slots = createEmptySlots();
  slots[0] = { slotNumber: 1, productId: 'p-2', qty: 3 }; // 12 000
  const resAgreed = validateAndBuildQuickSale({
    isSlotsExpanded: true,
    selectedProduct: '',
    saleQty: 1,
    slots,
    products,
    promotions: [],
    paymentType: "Pul o'tkazmasi",
    sellerName: 'Kassir',
    agreedTotal: 11000,
    storeType: 'food'
  });
  assert.strictEqual(resAgreed.ok, true);
  assert.strictEqual(resAgreed.payload.paymentType, "Pul o'tkazmasi");
  assert.strictEqual(resAgreed.payload.autoTotal, 12000);
  assert.strictEqual(resAgreed.payload.agreedTotal, 11000);
  assert.strictEqual(resAgreed.payload.total, 11000);
});

test('3. financeUtils strictly separates Naqd, Karta, and Pul o\'tkazmasi with zero cross-mixing', () => {
  const today = getLocalDateString();
  const products = [{ id: 'p1', name: 'Tovar', price: 10000, costPrice: 6000 }];
  const sales = [
    { id: 's-cash', productId: 'p1', product: 'Tovar', qty: 2, price: 10000, total: 20000, costPrice: 6000, paymentType: 'Naqd', date: today },
    { id: 's-card', productId: 'p1', product: 'Tovar', qty: 1, price: 10000, total: 10000, costPrice: 6000, paymentType: 'Karta', date: today },
    { id: 's-xfer', productId: 'p1', product: 'Tovar', qty: 3, price: 10000, total: 30000, costPrice: 6000, paymentType: "Pul o'tkazmasi", date: today },
    { id: 's-coll', isDebtCollection: true, total: 15000, paymentType: "Pul o'tkazmasi", date: today },
    { id: 's-ret', isReturned: true, total: 50000, paymentType: "Pul o'tkazmasi", date: today }
  ];

  const xferFin = getSaleFinancials(sales[2], products);
  assert.strictEqual(xferFin.cashSales, 0, 'Transfer sale must NOT enter cashSales');
  assert.strictEqual(xferFin.cardSales, 0, 'Transfer sale must NOT enter cardSales');
  assert.strictEqual(xferFin.transferSales, 30000);
  assert.strictEqual(xferFin.cashReceipt, 30000);

  const agg = aggregateSalesFinancials(sales, products, today);
  assert.strictEqual(agg.cashSales, 20000);
  assert.strictEqual(agg.cardSales, 10000);
  assert.strictEqual(agg.transferSales, 45000); // 30000 sale + 15000 debt collection
  assert.strictEqual(agg.cashReceipts, 20000 + 10000 + 45000);
  assert.strictEqual(agg.revenue, 60000); // 20000 + 10000 + 30000 (collection excluded from merchandise revenue)

  const periods = buildPeriodFinancialReports(sales, products);
  assert.strictEqual(periods.Bugun.cashSales, 20000);
  assert.strictEqual(periods.Bugun.cardSales, 10000);
  assert.strictEqual(periods.Bugun.transferSales, 45000);
  assert.strictEqual(isTransferPaymentType("Bank o'tkazmasi"), true);
});

test('4. Supabase toDBSale / fromDBSale roundtrip preserves Pul o\'tkazmasi cleanly', () => {
  const sale = {
    id: 'sale-tr-1',
    product: 'Olma',
    qty: 2,
    price: 15000,
    total: 30000,
    paymentType: "Pul o'tkazmasi",
    date: '2026-12-06',
    time: '12:00'
  };
  const dbRow = toDBSale(sale, 'store-1');
  assert.strictEqual(dbRow.payment_type, "Pul o'tkazmasi");
  const restored = fromDBSale(dbRow);
  assert.strictEqual(restored.paymentType, "Pul o'tkazmasi");
  assert.strictEqual(restored.total, 30000);
});

test('5. UI files wire Pul o\'tkazmasi and Expenses handles legacy Bank o\'tkazmasi without data loss', () => {
  const quickModal = fs.readFileSync('./src/components/QuickActionModal.jsx', 'utf8');
  assert.ok(quickModal.includes('payment-type-transfer-btn'));
  assert.ok(quickModal.includes("Pul o'tkazmasi"));

  const salesPage = fs.readFileSync('./src/pages/SalesPage.jsx', 'utf8');
  assert.ok(salesPage.includes("['Naqd', 'Karta', \"Pul o'tkazmasi\"]"));

  const receiptModal = fs.readFileSync('./src/components/ReceiptModal.jsx', 'utf8');
  assert.ok(receiptModal.includes("Pul o'tkazmasi"));

  const expensesPage = fs.readFileSync('./src/pages/Expenses.jsx', 'utf8');
  assert.ok(!expensesPage.includes("<option value=\"Bank o'tkazmasi\">"), 'Bank o\'tkazmasi option must be replaced');
  assert.ok(expensesPage.includes("<option value=\"Pul o'tkazmasi\">Pul o'tkazmasi</option>"));
  assert.ok(expensesPage.includes('formatExpensePaymentLabel'), 'Legacy Bank o\'tkazmasi display mapping must exist');
  assert.ok(expensesPage.includes("Bank o'tkazmasi"), 'Backward compatibility matcher for legacy rows must be preserved');

  const dashPage = fs.readFileSync('./src/pages/Dashboard.jsx', 'utf8');
  const expModal = dashPage.slice(
    dashPage.indexOf('{isTodaySalesExpanded && ('),
    dashPage.indexOf('{/* Row 3: Bottom Cards Grid')
  );
  assert.ok(expModal.includes('today-modal-cash-card'));
  assert.ok(expModal.includes('today-modal-card-card'));
  assert.ok(expModal.includes('today-modal-transfer-card'));
  assert.ok(expModal.includes('O‘tkazma Savdosi'));
  assert.ok(!expModal.includes('ulush'), 'Bugungi savdo modal must NOT contain ulush');
});

if (process.exitCode && process.exitCode !== 0) {
  throw new Error('One or more transfer payment unit tests failed.');
}
console.log(`\n🎉 NATIJA: ${passed}/5 transfer payment unit tests PASSED`);
