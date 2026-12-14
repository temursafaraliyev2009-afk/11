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
