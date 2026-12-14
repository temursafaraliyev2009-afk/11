import assert from 'node:assert/strict';
import {
  DEFAULT_STOCK_THRESHOLDS,
  FALLBACK_STOCK_THRESHOLDS,
  normalizeThresholdStoreType,
  getDefaultStockThresholds,
  validateStockThresholds,
  getProductStockThresholds,
  resolveProductStatus
} from './src/utils/stockThresholdUtils.js';
import { toDBProduct, fromDBProduct } from './src/services/supabaseDataService.js';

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

test('1. All 9 store types return exact defaults + unknown store falls back to 4/5', () => {
  const expected = [
    ['food', 4, 5],
    ['clothing', 2, 3],
    ['phone', 1, 2],
    ['accessories', 5, 6],
    ['sport', 2, 3],
    ['flower', 3, 4],
    ['cosmetics', 3, 4],
    ['construction', 5, 6],
    ['household', 2, 3]
  ];
  assert.strictEqual(Object.keys(DEFAULT_STOCK_THRESHOLDS).length, 9);
  for (const [st, low, sufficient] of expected) {
    const res = getDefaultStockThresholds(st);
    assert.deepStrictEqual(res, { low, sufficient }, `Store type ${st}`);
  }
  assert.strictEqual(normalizeThresholdStoreType('Oziq-ovqat do‘koni'), 'food');
  assert.strictEqual(normalizeThresholdStoreType('Kiyim-kechak'), 'clothing');
  assert.strictEqual(normalizeThresholdStoreType('Telefon do‘koni'), 'phone');
  assert.deepStrictEqual(getDefaultStockThresholds('unknown-store'), FALLBACK_STOCK_THRESHOLDS);
  assert.deepStrictEqual(FALLBACK_STOCK_THRESHOLDS, { low: 4, sufficient: 5 });
});

test('2. validateStockThresholds rejects invalid inputs and supports integer vs kg decimals', () => {
  assert.strictEqual(validateStockThresholds('', '5').ok, false);
  assert.strictEqual(validateStockThresholds('-1', '5').ok, false);
  assert.strictEqual(validateStockThresholds('5', '5').ok, false);
  assert.strictEqual(validateStockThresholds('7', '4').ok, false);
  assert.strictEqual(validateStockThresholds('abc', '5').ok, false);

  // Non-kg disallows decimal thresholds
  assert.strictEqual(validateStockThresholds('1.5', '3', { allowDecimal: false }).ok, false);

  // kg allows valid fractional thresholds
  const kgOk = validateStockThresholds('1.5', '2.5', { allowDecimal: true });
  assert.strictEqual(kgOk.ok, true);
  assert.strictEqual(kgOk.low, 1.5);
  assert.strictEqual(kgOk.sufficient, 2.5);

  // 0 for Kam with 1 for Yetarli is valid
  const zeroLow = validateStockThresholds('0', '1', { allowDecimal: false });
  assert.strictEqual(zeroLow.ok, true);
  assert.deepStrictEqual(
    { low: zeroLow.low, sufficient: zeroLow.sufficient },
    { low: 0, sufficient: 1 }
  );
});

test('3. resolveProductStatus handles boundaries, gap values, zero stock, and store isolation', () => {
  // Default food thresholds (4 / 5)
  assert.strictEqual(resolveProductStatus({ stock: 0, storeType: 'food' }), 'Tugagan');
  assert.strictEqual(resolveProductStatus({ stock: 1, storeType: 'food' }), 'Kam');
  assert.strictEqual(resolveProductStatus({ stock: 4, storeType: 'food' }), 'Kam');
  assert.strictEqual(resolveProductStatus({ stock: 5, storeType: 'food' }), 'Yetarli');
  assert.strictEqual(resolveProductStatus({ stock: 12, storeType: 'food' }), 'Yetarli');

  // Phone store defaults (1 / 2): stock=2 is Yetarli (NOT Kam like old > 10 rule!)
  assert.strictEqual(resolveProductStatus({ stock: 0, storeType: 'phone' }), 'Tugagan');
  assert.strictEqual(resolveProductStatus({ stock: 1, storeType: 'phone' }), 'Kam');
  assert.strictEqual(resolveProductStatus({ stock: 2, storeType: 'phone' }), 'Yetarli');

  // Custom thresholds with gap (Kam: 2, Yetarli: 10): values between 2 and 10 -> Kam (no hole!)
  const customGap = { stock: 5, lowStockThreshold: 2, sufficientStockThreshold: 10, storeType: 'food' };
  assert.strictEqual(resolveProductStatus(customGap), 'Kam');
  assert.strictEqual(resolveProductStatus({ ...customGap, stock: 2 }), 'Kam');
  assert.strictEqual(resolveProductStatus({ ...customGap, stock: 9 }), 'Kam');
  assert.strictEqual(resolveProductStatus({ ...customGap, stock: 10 }), 'Yetarli');
  assert.strictEqual(resolveProductStatus({ ...customGap, stock: 0 }), 'Tugagan');

  // Same stock=3 behaves differently depending on each product's own thresholds / store
  assert.strictEqual(resolveProductStatus({ stock: 3, storeType: 'clothing' }), 'Yetarli'); // default 2/3
  assert.strictEqual(resolveProductStatus({ stock: 3, storeType: 'accessories' }), 'Kam'); // default 5/6
});

test('4. Legacy products without custom thresholds use store defaults, while saved custom thresholds take priority', () => {
  const legacyPhone = { id: 'p-legacy', name: 'iPhone', stock: 2, minStock: 5, storeType: 'phone' };
  const legacyThresh = getProductStockThresholds(legacyPhone, 'phone');
  assert.deepStrictEqual(legacyThresh, { low: 1, sufficient: 2, isCustom: false });
  assert.strictEqual(resolveProductStatus(legacyPhone, 'phone'), 'Yetarli');

  const customizedPhone = {
    id: 'p-custom',
    name: 'Samsung',
    stock: 2,
    lowStockThreshold: 3,
    sufficientStockThreshold: 6,
    discountPercent: 15,
    price: 5000000,
    storeType: 'phone'
  };
  assert.deepStrictEqual(getProductStockThresholds(customizedPhone, 'phone'), {
    low: 3,
    sufficient: 6,
    isCustom: true
  });
  assert.strictEqual(resolveProductStatus(customizedPhone, 'phone'), 'Kam');
});

test('5. Fractional kg thresholds work consistently for food store products', () => {
  const banan = {
    id: 'p-banan',
    name: 'Banan',
    unit: 'kg',
    stock: 2.0,
    lowStockThreshold: 1.5,
    sufficientStockThreshold: 2.5,
    storeType: 'food'
  };
  assert.strictEqual(resolveProductStatus(banan, 'food'), 'Kam');
  assert.strictEqual(resolveProductStatus({ ...banan, stock: 2.5 }, 'food'), 'Yetarli');
  assert.strictEqual(resolveProductStatus({ ...banan, stock: 0.5 }, 'food'), 'Kam');
  assert.strictEqual(resolveProductStatus({ ...banan, stock: 0 }, 'food'), 'Tugagan');
});

test('6. Supabase toDBProduct / fromDBProduct preserves thresholds, discountPercent, and price without mutation', () => {
  const prod = {
    id: 'prod-sync-1',
    name: 'Non',
    category: 'Non mahsulotlari',
    unit: 'dona',
    stock: 4,
    price: 4000,
    costPrice: 3000,
    discountPercent: 10,
    lowStockThreshold: 2,
    sufficientStockThreshold: 8,
    storeType: 'food'
  };
  const dbRow = toDBProduct(prod, 'store-food-1');
  assert.strictEqual(dbRow.min_stock, 2);
  assert.strictEqual(dbRow.metadata.lowStockThreshold, 2);
  assert.strictEqual(dbRow.metadata.sufficientStockThreshold, 8);
  assert.strictEqual(dbRow.metadata.discountPercent, 10);
  assert.strictEqual(dbRow.price, 4000);
  assert.strictEqual(dbRow.cost_price, 3000);
  assert.strictEqual(dbRow.status, 'Kam');

  const restored = fromDBProduct(dbRow);
  assert.strictEqual(restored.lowStockThreshold, 2);
  assert.strictEqual(restored.sufficientStockThreshold, 8);
  assert.strictEqual(restored.discountPercent, 10);
  assert.strictEqual(restored.price, 4000);
  assert.strictEqual(restored.costPrice, 3000);
  assert.strictEqual(restored.status, 'Kam');
});

if (process.exitCode && process.exitCode !== 0) {
  throw new Error('One or more individual stock threshold unit tests failed.');
}
console.log(`\n🎉 NATIJA: ${passed}/6 individual stock threshold unit tests PASSED`);
