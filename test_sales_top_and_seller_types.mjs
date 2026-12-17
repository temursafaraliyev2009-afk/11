import assert from 'node:assert/strict';
import fs from 'node:fs';
import { resolveTopProductDisplayUnit, formatTopProductQuantity } from './src/utils/financeUtils.js';

console.log('=== SALES TOP PRODUCTS UNIT & SELLER UNIQUE TYPES TEST ===');

// 1. Unit resolution checks (§7)
assert.equal(resolveTopProductDisplayUnit({ unit: 'kg', qty: 0.909 }), 'kg');
assert.equal(resolveTopProductDisplayUnit({ isWeighted: true, qty: 0.909 }), 'kg');
assert.equal(resolveTopProductDisplayUnit({ unit: 'kilogramm', qty: 2 }), 'kg');

assert.equal(resolveTopProductDisplayUnit({ unit: 'gramm', soldGrams: 1000 }), 'gramm');
assert.equal(resolveTopProductDisplayUnit({ unit: 'gram', soldGrams: 500 }), 'gramm');
assert.equal(resolveTopProductDisplayUnit({ unit: 'gr', soldGrams: 250 }), 'gramm');
assert.equal(resolveTopProductDisplayUnit({ unit: 'g', soldGrams: 1200 }), 'gramm');
assert.equal(resolveTopProductDisplayUnit({ isGramUnitSale: true, soldGrams: 1000 }), 'gramm');
assert.equal(resolveTopProductDisplayUnit({ productId: 'p1' }, { id: 'p1', unit: 'gramm' }), 'gramm');
assert.equal(resolveTopProductDisplayUnit({ productId: 'p2' }, { id: 'p2', unit: 'kg' }), 'kg');

assert.equal(resolveTopProductDisplayUnit({ unit: 'dona', qty: 5 }), 'dona');
assert.equal(resolveTopProductDisplayUnit({ unit: 'quti', qty: 5 }), 'dona');
assert.equal(resolveTopProductDisplayUnit({ unit: 'blok', qty: 3 }), 'dona');
assert.equal(resolveTopProductDisplayUnit({ unit: 'litr', qty: 2 }), 'dona');

// 2. Formatting checks (§7 exact examples)
assert.equal(formatTopProductQuantity({ unit: 'kg', qty: 0.909 }), '0,909 kg');
assert.equal(formatTopProductQuantity({ isWeighted: true, unit: 'kg', qty: 1.5 }), '1,5 kg');
assert.equal(formatTopProductQuantity({ unit: 'gramm', isGramUnitSale: true, qty: 0.666667, soldGrams: 1000 }), '1000 gramm');
assert.equal(formatTopProductQuantity({ unit: 'gramm', soldGrams: 1500.5 }), '1500,5 gramm');
assert.equal(formatTopProductQuantity({ unit: 'dona', qty: 5 }), '5 dona');
assert.equal(formatTopProductQuantity({ unit: 'quti', qty: 5 }), '5 dona');
assert.equal(formatTopProductQuantity({ unit: 'litr', qty: 4 }), '4 dona');

// 3. Sales.jsx source invariants (§7 + §8 + compatibility with test_selected_fixes_and_sales_math.mjs)
const salesSrc = fs.readFileSync('src/pages/Sales.jsx', 'utf8');
assert.ok(salesSrc.includes('resolveTopProductDisplayUnit'), 'Sales.jsx uses resolveTopProductDisplayUnit');
assert.ok(salesSrc.includes('formatTopProductQuantity'), 'Sales.jsx uses formatTopProductQuantity');
assert.ok(!salesSrc.includes('formatGramUnitDualQty'), 'Sales.jsx must NOT show dual dona+gramm in top products');
assert.ok(salesSrc.includes('productNamesSet'), 'Sales.jsx keeps productNamesSet for seller dedup');
assert.ok(salesSrc.includes('uniqueProductCount') && salesSrc.includes('ta tur'), 'Sales.jsx renders N ta tur');
assert.ok(!salesSrc.includes("Array.from(seller.productNamesSet).join(', ')"), 'Sales.jsx no longer joins product names in seller table');

console.log('ALL SALES UNIT & SELLER UNIQUE TYPES CHECKS: PASS');
