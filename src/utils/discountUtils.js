// src/utils/discountUtils.js
// Savatchi — Mahsulotlarga foizli chegirma biriktirish, validatsiya va narx hisoblash yordamchilari

export const MIN_DISCOUNT_PERCENT = 0;
export const MAX_DISCOUNT_PERCENT = 99;

/**
 * Foydalanuvchi kiritgan chegirma foizini xavfsiz tahlil qiladi va tekshiradi.
 * - Bo'sh qiymat yoki 0 => chegirmasiz holat (percent: 0)
 * - Manfiy (< 0), raqam bo'lmagan yoki >= 100 qiymatlar rad etiladi
 *   (100% chegirma 0 so'mlik bepul bonus mahsulotlar qoidasi bilan aralashmasligi uchun maksimal 99% ruxsat etiladi)
 */
export function parseDiscountPercentInput(rawValue) {
  if (rawValue === undefined || rawValue === null) {
    return { ok: true, percent: 0, isCleared: true };
  }
  const str = String(rawValue).trim();
  if (str === '') {
    return { ok: true, percent: 0, isCleared: true };
  }

  const parsed = Number(str.replace(',', '.'));
  if (!Number.isFinite(parsed)) {
    return { ok: false, error: 'Chegirma foizini to‘g‘ri raqam ko‘rinishida kiriting.' };
  }
  if (parsed < MIN_DISCOUNT_PERCENT) {
    return { ok: false, error: 'Chegirma foizi manfiy bo‘lishi mumkin emas.' };
  }
  if (parsed >= 100) {
    return {
      ok: false,
      error: '100% chegirma berish mumkin emas (bonus mahsulotlar 0 so‘m qoidasi bilan aralashmasligi uchun maksimal 99%).'
    };
  }

  const normalized = Math.round(parsed * 100) / 100;
  return {
    ok: true,
    percent: normalized,
    isCleared: normalized === 0
  };
}

/**
 * Saqlangan mahsulot chegirma foizini xavfsiz normalizatsiya qiladi (0..99).
 */
export function normalizeDiscountPercent(rawValue) {
  const res = parseDiscountPercentInput(rawValue);
  return res.ok ? res.percent : 0;
}

/**
 * Mahsulotning asl narxini o'zgartirmasdan chegirma summasi va chegirmadan keyingi sotish narxini hisoblaydi.
 * Bir dona narx so'm aniqligida yaxlitlanadi; umumiy summa hisobida shu yaxlitlangan birlik narxi * miqdor qo'llanadi.
 * Bonus mahsulotlar uchun chegirma hech qachon qo'llanmaydi (0 so'm saqlanadi).
 */
export function calculateProductDiscountPricing(productOrPrice, discountOverride = undefined) {
  const isObj = productOrPrice && typeof productOrPrice === 'object';
  const rawPrice = isObj ? productOrPrice.price : productOrPrice;
  const isBonus = isObj && productOrPrice.isBonus === true;

  const originalPrice = Math.max(0, Math.round(Number(rawPrice) || 0));
  if (isBonus || originalPrice <= 0) {
    return {
      originalPrice: isBonus ? 0 : originalPrice,
      discountPercent: 0,
      discountAmount: 0,
      discountedPrice: isBonus ? 0 : originalPrice,
      hasDiscount: false
    };
  }

  const rawPct = discountOverride !== undefined
    ? discountOverride
    : (isObj ? productOrPrice.discountPercent : 0);
  const discountPercent = normalizeDiscountPercent(rawPct);

  if (discountPercent <= 0) {
    return {
      originalPrice,
      discountPercent: 0,
      discountAmount: 0,
      discountedPrice: originalPrice,
      hasDiscount: false
    };
  }

  const discountAmount = Math.round((originalPrice * discountPercent) / 100);
  const discountedPrice = Math.max(0, originalPrice - discountAmount);

  return {
    originalPrice,
    discountPercent,
    discountAmount: Math.max(0, originalPrice - discountedPrice),
    discountedPrice,
    hasDiscount: discountPercent > 0
  };
}

/**
 * Qisqa chegirma yorlig'ini qaytaradi (masalan: "−20%").
 */
export function formatDiscountBadge(discountPercent) {
  const pct = normalizeDiscountPercent(discountPercent);
  return pct > 0 ? `−${pct}%` : '';
}

/**
 * POS va ro'yxatlarda mahsulot nomini chegirma prefiksi bilan formatlaydi (masalan: "−20% Banan").
 */
export function formatProductNameWithDiscount(name, discountPercent) {
  const cleanName = String(name || '');
  const badge = formatDiscountBadge(discountPercent);
  return badge ? `${badge} ${cleanName}` : cleanName;
}
