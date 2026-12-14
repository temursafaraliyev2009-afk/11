// src/utils/categoryUtils.js

/**
 * Mahsulot kategoriya nomini ko'rsatish va saqlash uchun normallashtiradi:
 * - Unicode NFC normallashtirish
 * - Boshidagi va oxiridagi bo'shliqlarni olib tashlash
 * - Ketma-ket ortiqcha bo'shliqlarni bitta bo'shliqqa keltirish
 */
export function normalizeCategoryDisplay(raw) {
  if (raw === null || raw === undefined) return '';
  return String(raw)
    .normalize('NFC')
    .trim()
    .replace(/\s+/g, ' ');
}

/**
 * Kategoriyalarni duplikatlikka tekshirish uchun kanonik kalit (case-insensitive + bo'shliq/Unicode normallashgan).
 */
export function normalizeCategoryKey(raw) {
  return normalizeCategoryDisplay(raw).toLowerCase();
}

/**
 * Kategoriya do'kon turi bilan birga keladigan standart kategoriya ekanligini tekshiradi.
 */
export function isStandardCategory(rawInput, standardCategories = []) {
  const key = normalizeCategoryKey(rawInput);
  if (!key) return false;
  return (standardCategories || []).some((item) => normalizeCategoryKey(item) === key);
}

/**
 * Kiritilgan kategoriya nomini mavjud ro'yxat bilan solishtirib:
 * - Agar mavjud kategoriyaga mos kelsa (harf katta-kichikligi / bo'shliq / Unicode farqisiz),
 *   mavjud kategoriyaning asl yozilish shaklini qaytaradi (duplikat yaratmaydi).
 * - Aks holda normallashtirilgan yangi kategoriya nomini qaytaradi.
 */
export function resolveCanonicalCategory(rawInput, existingCategories = []) {
  const display = normalizeCategoryDisplay(rawInput);
  if (!display) {
    return { value: '', isDuplicate: false, isEmpty: true };
  }
  const key = normalizeCategoryKey(display);
  const matched = (existingCategories || []).find((item) => normalizeCategoryKey(item) === key);
  if (matched) {
    return {
      value: normalizeCategoryDisplay(matched) || matched,
      isDuplicate: true,
      isEmpty: false
    };
  }
  return {
    value: display,
    isDuplicate: false,
    isEmpty: false
  };
}

/**
 * Faoliyat tarixi yozuvlaridan ushbu do'kon uchun o'chirilgan kategoriya vaqt belgilarini ajratib oladi.
 * Bulutli sinxronizatsiya orqali boshqa qurilmalarda ham o'chirilgan kategoriya qayta chiqmasligi uchun ishlatiladi.
 */
export function extractCategoryTombstonesFromActivities(activities = [], storeId = null) {
  const tombstones = {};
  for (const act of (Array.isArray(activities) ? activities : [])) {
    if (!act || act.entityType !== 'category' || act.actionType !== 'delete') continue;
    if (storeId && act.storeId && String(act.storeId) !== String(storeId)) continue;
    const key = normalizeCategoryKey(act.entityName || act.entityId || '');
    if (!key) continue;
    const ts = Number(act.timestamp) || (act.isoDate ? Date.parse(act.isoDate) : 0) || 0;
    if (!tombstones[key] || ts > tombstones[key]) {
      tombstones[key] = ts;
    }
  }
  return tombstones;
}

/**
 * Do'konning standart kategoriyalari, do'kondagi mavjud mahsulotlarning `category` qiymatlari
 * hamda qo'shimcha saqlangan do'kon kategoriyalarini duplikatsiz birlashtiradi.
 * O'chirilgan (tombstone) bo'sh custom kategoriyalarni chiqarib tashlaydi.
 */
export function mergeStoreCategories(
  presetCategories = [],
  productsList = [],
  extraCategories = [],
  deletedTimestamps = null,
  createdTimestamps = null
) {
  const result = [];
  const seenKeys = new Set();

  const pushUnique = (raw) => {
    const display = normalizeCategoryDisplay(raw);
    if (!display) return;
    const key = normalizeCategoryKey(display);
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    result.push(display);
  };

  (presetCategories || []).forEach(pushUnique);
  (productsList || []).forEach((p) => {
    if (p && p.category) pushUnique(p.category);
  });

  const delMap = deletedTimestamps && typeof deletedTimestamps === 'object' ? deletedTimestamps : {};
  const creMap = createdTimestamps && typeof createdTimestamps === 'object' ? createdTimestamps : {};

  (extraCategories || []).forEach((raw) => {
    const key = normalizeCategoryKey(raw);
    if (!key) return;
    const deletedTs = Number(delMap[key]) || 0;
    const createdTs = Number(creMap[key]) || 0;
    if (deletedTs > 0 && deletedTs >= createdTs) {
      return;
    }
    pushUnique(raw);
  });

  return result;
}
