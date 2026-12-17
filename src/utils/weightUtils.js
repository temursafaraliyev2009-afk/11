// src/utils/weightUtils.js
// Savatchi — Faqat "Oziq-ovqat" do'kon turidagi "kg" o'lchov birligiga ega mahsulotlarni
// grammda sotish, narx hisoblash va ombor qoldig'ini (kg) aniq kamaytirish yordamchilari.

import { calculateProductDiscountPricing, normalizeDiscountPercent } from './discountUtils.js';

export const GRAMS_PER_KG = 1000;

/**
 * Faqat "Oziq-ovqat" (id: 'food') do'kon turini aniqlaydi.
 * Boshqa 8 ta do'kon turida (phone, clothing, cosmetics, construction, household, sport, accessories, flower) false qaytaradi.
 */
export function isFoodStoreType(storeType) {
  if (!storeType) return false;
  const normalized = String(storeType).trim().toLowerCase();
  return (
    normalized === 'food' ||
    normalized === 'oziq-ovqat' ||
    normalized === 'oziq' ||
    normalized === 'grocery'
  );
}

/**
 * Mahsulot grammda sotish rejimiga tushishini aniqlaydi:
 * Faqat Oziq-ovqat do'konida va aynan o'lchov birligi "kg" bo'lgan mahsulotlar uchun true.
 * "gramm", "dona" va boshqa birliklar hamda boshqa do'kon turlari uchun DOIMO false.
 */
export function isKgProductForGramSale(product, storeType) {
  if (!product || !isFoodStoreType(storeType)) return false;
  const unit = String(product.unit || '').trim().toLowerCase();
  return unit === 'kg';
}

/**
 * Faqat musbat butun gramm qiymatlarini qabul qiladi (>= 1).
 * Bo'sh, 0, manfiy, kasr yoki noto'g'ri qiymatlarni rad etadi.
 */
export function parseGramWeightInput(rawValue) {
  if (rawValue === undefined || rawValue === null) {
    return { ok: false, isEmpty: true, grams: 0, error: 'Og‘irlikni grammda kiriting.' };
  }
  const str = String(rawValue).trim();
  if (str === '') {
    return { ok: false, isEmpty: true, grams: 0, error: 'Og‘irlikni grammda kiriting.' };
  }
  if (!/^\d+$/.test(str)) {
    return { ok: false, isEmpty: false, grams: 0, error: 'Faqat musbat butun gramm qiymatini kiriting.' };
  }
  const grams = Number(str);
  if (!Number.isSafeInteger(grams) || grams < 1) {
    return { ok: false, isEmpty: false, grams: 0, error: 'Og‘irlik kamida 1 gramm bo‘lishi kerak.' };
  }
  return { ok: true, isEmpty: false, grams };
}

/**
 * Mavjud kg zaxirasidan sotilishi mumkin bo'lgan maksimal butun grammni qaytaradi.
 */
export function getMaxGramsForKgStock(availableKg) {
  const num = Number(availableKg);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.max(0, Math.floor(Number((num * GRAMS_PER_KG).toFixed(4))));
}

/**
 * Grammlarni aniq kg qoldig'iga o'tkazadi (masalan: 500 -> 0.5, 250 -> 0.25).
 */
export function gramsToKg(grams) {
  const g = Number(grams) || 0;
  if (!Number.isFinite(g) || g <= 0) return 0;
  return Number((g / GRAMS_PER_KG).toFixed(6));
}

/**
 * Zaxira qo'shish/ayirishda IEEE-754 kasr shovqinini yo'qotadi.
 */
export function roundStockQty(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Number(num.toFixed(6));
}

/**
 * 1 kg narxli mahsulot uchun grammga nisbatan asl va chegirmali yakuniy summani hisoblaydi.
 * Tartib:
 *   1) originalWeightTotal = Math.round((pricePerKg * weightInGrams) / 1000)
 *   2) Chegirma mavjud bo'lsa shu og'irlik narxiga qo'llanadi:
 *      discountAmount = Math.round((originalWeightTotal * discountPercent) / 100)
 *      finalTotal = originalWeightTotal - discountAmount
 */
export function calculateWeightedProductPricing(product, weightInGrams) {
  const pricePerKg = Math.max(0, Math.round(Number(product?.price) || 0));
  const discountPercent = normalizeDiscountPercent(product?.discountPercent);
  const perKgPricing = calculateProductDiscountPricing(pricePerKg, discountPercent);

  const gramsCheck = parseGramWeightInput(weightInGrams);
  const grams = gramsCheck.ok ? gramsCheck.grams : 0;

  if (grams <= 0) {
    return {
      grams: 0,
      kgQty: 0,
      pricePerKg,
      discountedPricePerKg: perKgPricing.discountedPrice,
      discountPercent: perKgPricing.discountPercent,
      hasDiscount: perKgPricing.hasDiscount,
      originalWeightTotal: 0,
      discountAmount: 0,
      finalTotal: 0
    };
  }

  const originalWeightTotal = Math.round((pricePerKg * grams) / GRAMS_PER_KG);
  const discountedWeight = calculateProductDiscountPricing(originalWeightTotal, discountPercent);

  return {
    grams,
    kgQty: gramsToKg(grams),
    pricePerKg,
    discountedPricePerKg: perKgPricing.discountedPrice,
    discountPercent: discountedWeight.discountPercent,
    hasDiscount: discountedWeight.hasDiscount,
    originalWeightTotal,
    discountAmount: discountedWeight.discountAmount,
    finalTotal: discountedWeight.discountedPrice
  };
}

// ---------------------------------------------------------------------------
// "Gramm" o'lchov birligiga ega mahsulotlar uchun 1 dona og'irlik (default 1000 g),
// sotish narxini proportsional hisoblash va "X dona · Y gramm" ko'rinish yordamchilari
// ---------------------------------------------------------------------------

export const DEFAULT_GRAM_UNIT_WEIGHT = 1000;

export function isGramUnit(unit) {
  return String(unit || '').trim().toLowerCase() === 'gramm';
}

export function isGramUnitProduct(product) {
  return Boolean(product && isGramUnit(product.unit));
}

export function resolveProductUnitWeightGrams(productOrValue) {
  const raw =
    productOrValue && typeof productOrValue === 'object'
      ? productOrValue.unitWeightGrams
      : productOrValue;
  const num = Number(raw);
  if (Number.isFinite(num) && num > 0) {
    return Number(num.toFixed(3));
  }
  return DEFAULT_GRAM_UNIT_WEIGHT;
}

/**
 * Mahsulot qo'shish/tahrirlashda "1 dona og'irligi (gramm)" qiymatini tekshiradi.
 * Bo'sh qoldirilganda standart 1000 gramm qabul qilinadi.
 * Aks holda faqat musbat va to'g'ri qiymat (> 0) qabul qilinadi.
 */
export function parseGramUnitWeightInput(rawValue) {
  if (rawValue === undefined || rawValue === null) {
    return { ok: true, isEmpty: true, grams: DEFAULT_GRAM_UNIT_WEIGHT };
  }
  const str = String(rawValue).trim().replace(',', '.');
  if (str === '') {
    return { ok: true, isEmpty: true, grams: DEFAULT_GRAM_UNIT_WEIGHT };
  }
  if (!/^\d+(\.\d+)?$/.test(str)) {
    return { ok: false, isEmpty: false, grams: 0, error: '1 dona og‘irligi musbat raqam bo‘lishi kerak.' };
  }
  const num = Number(str);
  if (!Number.isFinite(num) || num <= 0) {
    return { ok: false, isEmpty: false, grams: 0, error: '1 dona og‘irligi 0 dan katta bo‘lishi kerak.' };
  }
  return { ok: true, isEmpty: false, grams: Number(num.toFixed(3)) };
}

/**
 * Ombordagi mahsulotni tahrirlashda "Qo'shimcha gramm (qoldiq)" maydonini tekshiradi.
 * Faqat 0 yoki musbat butun son (integer >= 0) qabul qilinadi; kasrli (300.3, 631.3),
 * manfiy, NaN, Infinity va noto'g'ri formatlar qat'iyan rad etiladi.
 */
export function parseWholeGramRemainderInput(rawValue) {
  if (rawValue === undefined || rawValue === null) {
    return { ok: true, isEmpty: true, grams: 0 };
  }
  const str = String(rawValue).trim();
  if (str === '') {
    return { ok: true, isEmpty: true, grams: 0 };
  }
  if (!/^\d+$/.test(str)) {
    const looksDecimal = /[.,]/.test(str);
    return {
      ok: false,
      isEmpty: false,
      grams: 0,
      error: looksDecimal
        ? 'Qo‘shimcha gramm miqdori faqat butun son bo‘lishi kerak (kasr qiymat mumkin emas).'
        : 'Qo‘shimcha gramm miqdori faqat 0 yoki musbat butun son bo‘lishi kerak.'
    };
  }
  const num = Number(str);
  if (!Number.isSafeInteger(num) || num < 0) {
    return {
      ok: false,
      isEmpty: false,
      grams: 0,
      error: 'Qo‘shimcha gramm miqdori faqat butun son (>= 0) bo‘lishi kerak.'
    };
  }
  return { ok: true, isEmpty: false, grams: num };
}

export function getProductTotalGrams(stockOrProduct, unitWeightOverride) {
  const isObj = stockOrProduct && typeof stockOrProduct === 'object';
  const unitW = resolveProductUnitWeightGrams(
    unitWeightOverride !== undefined ? unitWeightOverride : stockOrProduct
  );
  if (unitW <= 0) return 0;
  const stockNum = roundStockQty(isObj ? stockOrProduct.stock : stockOrProduct);
  if (
    isObj &&
    stockOrProduct.stockGrams !== undefined &&
    stockOrProduct.stockGrams !== null &&
    Number.isFinite(Number(stockOrProduct.stockGrams))
  ) {
    const sg = Math.max(0, Math.round(Number(stockOrProduct.stockGrams) * 1000) / 1000);
    // Agar stockGrams mavjud stock bilan mos bo'lsa (tashqi/bulut sinxronizatsiya o'zgartirmagan bo'lsa), aniq grammni ishlatamiz
    if (Math.abs((sg / unitW) - stockNum) <= 0.002) {
      return sg;
    }
  }
  if (!Number.isFinite(stockNum) || stockNum <= 0) return 0;
  const rawDerived = Math.max(0, Math.round(stockNum * unitW * 1000) / 1000);
  const nearestInt = Math.round(rawDerived);
  if (Math.abs(rawDerived - nearestInt) <= 0.015) {
    return nearestInt;
  }
  return rawDerived;
}

export function applyGramUnitStockDelta(product, deltaGrams) {
  const unitW = resolveProductUnitWeightGrams(product);
  const oldStock = roundStockQty(Number(product?.stock) || 0);
  const oldGrams = getProductTotalGrams(product, unitW);
  const deltaG = Number(deltaGrams) || 0;
  const newGrams = Math.max(0, Math.round((oldGrams + deltaG) * 1000) / 1000);
  const newStock = unitW > 0 ? roundStockQty(newGrams / unitW) : 0;
  const stockDelta = Number((newStock - oldStock).toFixed(6));
  return { oldGrams, newGrams, oldStock, newStock, stockDelta, unitWeightGrams: unitW };
}

export function getMaxGramsForGramUnitStock(availableOrProduct, unitWeightGrams = DEFAULT_GRAM_UNIT_WEIGHT) {
  const unitW = resolveProductUnitWeightGrams(
    unitWeightGrams !== undefined ? unitWeightGrams : availableOrProduct
  );
  if (availableOrProduct && typeof availableOrProduct === 'object') {
    const totalG = getProductTotalGrams(availableOrProduct, unitW);
    return Math.max(0, Math.floor(totalG + 1e-9));
  }
  const stockNum = Number(availableOrProduct);
  if (!Number.isFinite(stockNum) || stockNum <= 0) return 0;
  return Math.max(0, Math.floor(Number((stockNum * unitW).toFixed(4))));
}

export function gramsToGramUnitDona(soldGrams, unitWeightGrams = DEFAULT_GRAM_UNIT_WEIGHT) {
  const g = Number(soldGrams) || 0;
  const unitW = resolveProductUnitWeightGrams(unitWeightGrams);
  if (!Number.isFinite(g) || g <= 0 || unitW <= 0) return 0;
  return Number((g / unitW).toFixed(6));
}

export function calculateGramUnitProductPricing(product, soldGrams, unitWeightOverride) {
  const unitWeightGrams = resolveProductUnitWeightGrams(unitWeightOverride ?? product);
  const unitStandardPrice = Math.max(0, Math.round(Number(product?.price) || 0));
  const discountPercent = normalizeDiscountPercent(product?.discountPercent);
  const perUnitPricing = calculateProductDiscountPricing(unitStandardPrice, discountPercent);

  const gramsCheck = parseGramWeightInput(soldGrams);
  const grams = gramsCheck.ok ? gramsCheck.grams : 0;

  if (grams <= 0) {
    return {
      grams: 0,
      donaQty: 0,
      unitWeightGrams,
      unitStandardPrice,
      discountedUnitPrice: perUnitPricing.discountedPrice,
      discountPercent: perUnitPricing.discountPercent,
      hasDiscount: perUnitPricing.hasDiscount,
      originalWeightTotal: 0,
      discountAmount: 0,
      finalTotal: 0
    };
  }

  const originalWeightTotal = Math.round((unitStandardPrice * grams) / unitWeightGrams);
  const discountedWeight = calculateProductDiscountPricing(originalWeightTotal, discountPercent);

  return {
    grams,
    donaQty: gramsToGramUnitDona(grams, unitWeightGrams),
    unitWeightGrams,
    unitStandardPrice,
    discountedUnitPrice: perUnitPricing.discountedPrice,
    discountPercent: discountedWeight.discountPercent,
    hasDiscount: discountedWeight.hasDiscount,
    originalWeightTotal,
    discountAmount: discountedWeight.discountAmount,
    finalTotal: discountedWeight.discountedPrice
  };
}

export function formatDecimalCommaUZ(value, maxDecimals = 3) {
  const num = Number(value);
  if (!Number.isFinite(num)) return '0';
  const rounded = Number(num.toFixed(maxDecimals));
  const sign = rounded < 0 ? '-' : '';
  const abs = Math.abs(rounded);
  const [intPart, fracPart = ''] = abs.toFixed(maxDecimals).split('.');
  const groupedInt = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  const trimmedFrac = fracPart.replace(/0+$/, '');
  return `${sign}${groupedInt}${trimmedFrac ? `,${trimmedFrac}` : ''}`;
}

export function formatGramUnitDualQty(donaQty, gramsQty) {
  const donaStr = formatDecimalCommaUZ(Number(donaQty) || 0, 3);
  const gramsStr = formatDecimalCommaUZ(Math.round((Number(gramsQty) || 0) * 100) / 100, 2);
  return `${donaStr} dona · ${gramsStr} gramm`;
}

export function formatProductStockDisplay(product) {
  if (!product) return '0 dona';
  const stockNum = roundStockQty(product.stock);
  if (isGramUnitProduct(product)) {
    const unitW = resolveProductUnitWeightGrams(product);
    const totalGrams = getProductTotalGrams(product, unitW);
    return formatGramUnitDualQty(stockNum, totalGrams);
  }
  return `${stockNum} ${product.unit || 'dona'}`;
}

/**
 * Ombordagi o'lchov birligi "gramm" bo'lgan mahsulot qoldig'ini
 * butun dona va ortib qolgan gramm qismlariga ajratib qaytaradi.
 * Masalan: unitWeightGrams = 1400, jami 4600 g => { wholeUnits: 3, remainderGrams: 400 }.
 */
export function splitGramUnitStockParts(stockOrProduct, unitWeightOverride) {
  const isObj = stockOrProduct && typeof stockOrProduct === 'object';
  const unitW = resolveProductUnitWeightGrams(
    unitWeightOverride !== undefined ? unitWeightOverride : stockOrProduct
  );
  const stockNum = roundStockQty(isObj ? stockOrProduct.stock : stockOrProduct);
  if (!Number.isFinite(stockNum) || stockNum <= 0 || unitW <= 0) {
    return { wholeUnits: 0, remainderGrams: 0, totalGrams: 0, unitWeightGrams: unitW };
  }
  const totalGrams = getProductTotalGrams(stockOrProduct, unitW);
  let wholeUnits = Math.floor(totalGrams / unitW);
  let remainderGrams = Math.round((totalGrams - wholeUnits * unitW) * 1000) / 1000;
  if (remainderGrams >= unitW) {
    wholeUnits += 1;
    remainderGrams = 0;
  }
  return {
    wholeUnits,
    remainderGrams: remainderGrams > 0 ? remainderGrams : 0,
    totalGrams,
    unitWeightGrams: unitW
  };
}

/**
 * Ombordagi gramm mahsulot qoldig'ini foydalanuvchiga ko'rsatish uchun
 * qat'iy butun dona va ortib qolgan gramm qatorlariga ajratadi.
 * - Qoldiq 0 dona va > 0 gramm bo'lsa: faqat ["1 200 gramm"]
 * - Ortiqcha gramm 0 bo'lsa: faqat ["31 dona"]
 * - Ikkalasi ham > 0 bo'lsa: ["99 dona", "1 000,5 gramm"]
 */
export function formatGramUnitStockLines(stockOrProduct, unitWeightOverride) {
  const parts = splitGramUnitStockParts(stockOrProduct, unitWeightOverride);
  const lines = [];
  if (parts.wholeUnits > 0) {
    lines.push(`${parts.wholeUnits} dona`);
  }
  if (parts.remainderGrams > 0) {
    lines.push(`${formatDecimalCommaUZ(parts.remainderGrams, 3)} gramm`);
  }
  if (lines.length === 0) {
    lines.push('0 dona');
  }
  return {
    ...parts,
    lines
  };
}

/**
 * Butun dona va qo'shimcha ortib qolgan gramm qismlaridan gramm mahsuloti qoldig'ini
 * (stockGrams va stock dona ekvivalentini) aniqlikni yo'qotmasdan yig'adi.
 */
export function composeGramUnitStockFromParts(wholeUnitsInput, remainderGramsInput, unitWeightInput) {
  const unitW = resolveProductUnitWeightGrams(unitWeightInput);
  const wholeUnits = Math.max(0, Math.trunc(Number(wholeUnitsInput) || 0));
  const rawRemainder = Number(remainderGramsInput);
  const remainderGrams = Number.isFinite(rawRemainder) && rawRemainder > 0
    ? Math.round(rawRemainder * 1000) / 1000
    : 0;
  const totalGrams = Math.max(0, Math.round((wholeUnits * unitW + remainderGrams) * 1000) / 1000);
  const stock = unitW > 0 ? gramsToGramUnitDona(totalGrams, unitW) : 0;
  return {
    wholeUnits,
    remainderGrams,
    totalGrams,
    stockGrams: totalGrams,
    stock,
    unitWeightGrams: unitW
  };
}

export function formatSaleItemQtyDisplay(item, fallbackProduct = null) {
  if (!item) return '0 dona';
  if (item.isGramUnitSale || isGramUnit(item.unit || fallbackProduct?.unit)) {
    const hasSoldGrams = item.soldGrams !== undefined && item.soldGrams !== null;
    const unitW = resolveProductUnitWeightGrams(item.unitWeightGrams);
    const donaQty = hasSoldGrams
      ? Number(item.exactQty ?? item.qty ?? gramsToGramUnitDona(item.soldGrams, unitW)) || 0
      : Number(item.exactQty ?? item.qty) || 0;
    const gramsQty = hasSoldGrams
      ? Number(item.soldGrams) || 0
      : Math.round(donaQty * unitW * 100) / 100;
    return formatGramUnitDualQty(donaQty, gramsQty);
  }
  if (item.isWeighted) {
    const g = Number(item.weightGrams) || Math.round((Number(item.qty) || 0) * GRAMS_PER_KG);
    return `${g} g (${Number(item.qty) || 0} kg)`;
  }
  const qtyNum = Number(item.qty) || 0;
  return `${qtyNum} ${item.unit || fallbackProduct?.unit || 'dona'}`;
}

