import assert from 'node:assert/strict';
import {
  getProductTotalGrams,
  splitGramUnitStockParts,
  composeGramUnitStockFromParts,
  applyGramUnitStockDelta,
  formatGramUnitStockLines
} from './src/utils/weightUtils.js';
import { toDBProduct, fromDBProduct } from './src/services/supabaseDataService.js';

let pass = 0, fail = 0;
const check = (n, f) => { try { f(); console.log('PASS', n); pass++; } catch (e) { console.log('FAIL', n, '-', e.message); fail++; } };
const noFraction = (lines) => lines.forEach(l => assert.ok(!/\d,\d+ dona|\d\.\d+ dona/.test(l), `fractional dona: ${l}`));

const U = 1500;
const mk = (grams) => ({ id: 'p', unit: 'gramm', unitWeightGrams: U, stock: grams / U, stockGrams: grams, price: 30000 });

check('100 dona + 500 g initial', () => {
  const comp = composeGramUnitStockFromParts(100, 500, U);
  assert.equal(comp.totalGrams, 150500);
  const p = mk(comp.totalGrams);
  const s = splitGramUnitStockParts(p, U);
  assert.equal(s.wholeUnits, 100); assert.equal(s.remainderGrams, 500);
  const f = formatGramUnitStockLines(p, U); assert.deepEqual(f.lines, ['100 dona', '500 gramm']); noFraction(f.lines);
});
check('after selling 500 g -> 100 dona, no remainder', () => {
  const r = applyGramUnitStockDelta(mk(150500), -500);
  assert.equal(r.newGrams, 150000);
  const f = formatGramUnitStockLines({ ...mk(150000), stock: r.newStock, stockGrams: r.newGrams }, U);
  assert.deepEqual(f.lines, ['100 dona']);
});
check('edit open+save unchanged keeps exact stockGrams (split->compose roundtrip)', () => {
  for (const g of [150500, 75200, 1200, 149500.5, 45000, 46700]) {
    const s = splitGramUnitStockParts(mk(g), U);
    const c = composeGramUnitStockFromParts(s.wholeUnits, s.remainderGrams, U);
    assert.equal(c.totalGrams, g);
    assert.equal(Number.isInteger(s.wholeUnits), true);
    assert.ok(s.remainderGrams >= 0 && s.remainderGrams < U);
  }
});
check('50 dona + 200 g display', () => {
  const f = formatGramUnitStockLines(mk(75200), U);
  assert.deepEqual(f.lines, ['50 dona', '200 gramm']); noFraction(f.lines);
});
check('grams-only stock (<1 unit) shows only grams', () => {
  const f = formatGramUnitStockLines(mk(1200), U);
  assert.deepEqual(f.lines, ['1 200 gramm']);
});
check('F5 roundtrip toDBProduct->fromDBProduct preserves stockGrams and stock', () => {
  for (const g of [150500, 150000, 1000, 75200, 149500.5]) {
    const back = fromDBProduct(toDBProduct(mk(g), '11111111-1111-1111-1111-111111111111'));
    assert.equal(getProductTotalGrams(back), g, `grams ${g}`);
  }
});
check('consecutive sales 500+700+300 from 150500', () => {
  let p = mk(150500);
  for (const d of [500, 700, 300]) {
    const r = applyGramUnitStockDelta(p, -d);
    p = { ...p, stock: r.newStock, stockGrams: r.newGrams };
  }
  assert.equal(getProductTotalGrams(p), 149000);
});
check('cancel restores exactly', () => {
  let p = mk(150000);
  const r = applyGramUnitStockDelta(p, 500);
  assert.equal(r.newGrams, 150500);
});
console.log(`SUMMARY ${pass} PASS ${fail} FAIL`);
process.exit(fail ? 1 : 0);
