// src/utils/stockThresholdUtils.js
// Savatchi — Har bir mahsulot uchun do'kon turiga bog'liq standart va individual "Miqdor hisobi" (Kam / Yetarli)
// chegaralari hamda yagona status aniqlash yordamchisi.

export const DEFAULT_STOCK_THRESHOLDS = {
  food:         { low: 4, sufficient: 5 }, // Oziq-ovqat
  clothing:     { low: 2, sufficient: 3 }, // Kiyim-kechak
  phone:        { low: 1, sufficient: 2 }, // Telefon
  accessories:  { low: 5, sufficient: 6 }, // Aksessuarlar
  sport:        { low: 2, sufficient: 3 }, // Sport jihozlari
  flower:       { low: 3, sufficient: 4 }, // Gul do'koni
  cosmetics:    { low: 3, sufficient: 4 }, // Kosmetika
  construction: { low: 5, sufficient: 6 }, // Qurilish mollari
  household:    { low: 2, sufficient: 3 }  // Uy-ro'zg'or buyumlari
};

export const FALLBACK_STOCK_THRESHOLDS = { low: 4, sufficient: 5 };

/**
 * Do'kon turini canonical kalitga keltiradi va standart (Kam / Yetarli) chegaralarini qaytaradi.
 */
export function normalizeThresholdStoreType(storeType) {
  if (!storeType) return 'food';
  const norm = String(storeType).trim().toLowerCase();
  if (DEFAULT_STOCK_THRESHOLDS[norm]) return norm;

  if (norm.includes('oziq') || norm.includes('grocery') || norm === 'mahsulot') return 'food';
  if (norm.includes('kiyim') || norm.includes('fashion')) return 'clothing';
  if (norm.includes('telefon') || norm.includes('smartfon') || norm.includes('tech')) return 'phone';
  if (norm.includes('aksessuar') || norm.includes('aksesuar')) return 'accessories';
  if (norm.includes('sport')) return 'sport';
  if (norm.includes('gul') || norm.includes('flower')) return 'flower';
  if (norm.includes('kosmetik') || norm.includes('beauty')) return 'cosmetics';
  if (norm.includes('qurilish') || norm.includes('building')) return 'construction';
  if (norm.includes('ro‘zg‘or') || norm.includes('rozgor') || norm.includes('uy-ro') || norm.includes('uy ro')) return 'household';

  return norm;
}

/**
 * Berilgan do'kon turi uchun default (Kam / Yetarli) chegaralarini qaytaradi.
 */
export function getDefaultStockThresholds(storeType) {
  const canonical = normalizeThresholdStoreType(storeType);
  const entry = DEFAULT_STOCK_THRESHOLDS[canonical] || FALLBACK_STOCK_THRESHOLDS;
  return {
    low: entry.low,
    sufficient: entry.sufficient
  };
}

/**
 * Mahsulotning "Kam" va "Yetarli" chegaralarini validatsiya qiladi.
 * Qoidalar:
 * - Ikkala qiymat ham bo'sh bo'lmagan haqiqiy son bo'lishi kerak.
 * - Kam >= 0 bo'lishi kerak.
 * - Yetarli > Kam bo'lishi shart.
 * - allowDecimal = false bo'lsa (gramm, dona va h.k.), butun son talab qilinadi.
 */
export function validateStockThresholds(lowInput, sufficientInput, { allowDecimal = false } = {}) {
  if (lowInput === undefined || lowInput === null || String(lowInput).trim() === '') {
    return { ok: false, error: '“Kam” chegarasi kiritilishi shart.' };
  }
  if (sufficientInput === undefined || sufficientInput === null || String(sufficientInput).trim() === '') {
    return { ok: false, error: '“Yetarli” chegarasi kiritilishi shart.' };
  }

  const lowNum = Number(String(lowInput).trim().replace(',', '.'));
  const suffNum = Number(String(sufficientInput).trim().replace(',', '.'));

  if (!Number.isFinite(lowNum) || !Number.isFinite(suffNum)) {
    return { ok: false, error: '“Kam” va “Yetarli” qiymatlari to‘g‘ri raqam bo‘lishi kerak.' };
  }
  if (lowNum < 0) {
    return { ok: false, error: '“Kam” chegarasi 0 dan kichik (manfiy) bo‘lishi mumkin emas.' };
  }
  if (!allowDecimal && (!Number.isInteger(lowNum) || !Number.isInteger(suffNum))) {
    return { ok: false, error: 'Ushbu o‘lchov birligi uchun “Kam” va “Yetarli” butun son bo‘lishi kerak.' };
  }
  if (suffNum <= lowNum) {
    return { ok: false, error: '“Yetarli” chegarasi “Kam” qiymatidan qat’iy katta bo‘lishi kerak.' };
  }

  return {
    ok: true,
    low: Number(lowNum.toFixed(6)),
    sufficient: Number(suffNum.toFixed(6))
  };
}

/**
 * Mahsulot obyektidan saqlangan individual chegaralarni oladi;
 * agar eski mahsulotda ular saqlanmagan bo'lsa, do'kon turiga mos standart qiymatlarni qaytaradi.
 */
export function getProductStockThresholds(product, fallbackStoreType = 'food') {
  const effectiveType = product?.storeType || fallbackStoreType || 'food';
  const defaults = getDefaultStockThresholds(effectiveType);

  const rawLow = product?.lowStockThreshold;
  const rawSuff = product?.sufficientStockThreshold;
  const hasSavedLow =
    rawLow !== undefined && rawLow !== null && String(rawLow).trim() !== '' && Number.isFinite(Number(rawLow));
  const hasSavedSuff =
    rawSuff !== undefined && rawSuff !== null && String(rawSuff).trim() !== '' && Number.isFinite(Number(rawSuff));

  if (hasSavedLow && hasSavedSuff) {
    const low = Number(rawLow);
    const sufficient = Number(rawSuff);
    if (low >= 0 && sufficient > low) {
      return { low, sufficient, isCustom: true };
    }
  }

  return {
    low: defaults.low,
    sufficient: defaults.sufficient,
    isCustom: false
  };
}

/**
 * Yagona markaziy status aniqlash qoidasi:
 * - stock <= 0 -> "Tugagan"
 * - 0 < stock < sufficientThreshold -> "Kam"
 * - stock >= sufficientThreshold -> "Yetarli"
 */
export function resolveProductStatus(product, fallbackStoreType = 'food') {
  if (!product) return 'Tugagan';
  if (product.status === 'Nofaol') return 'Nofaol';

  const stock = Number(product.stock);
  const safeStock = Number.isFinite(stock) ? stock : 0;
  if (safeStock <= 0) {
    return 'Tugagan';
  }

  const { sufficient } = getProductStockThresholds(product, fallbackStoreType);
  if (safeStock < sufficient) {
    return 'Kam';
  }
  return 'Yetarli';
}
