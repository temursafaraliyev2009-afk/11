// src/utils/promotionUtils.js
// Savatchi — Mahsulotlarni bog'lash va avtomatik bonus aksiyalari mexanizmi

export const ALLOWED_PROMO_TYPES = [
  '1+1', '2+1', '3+1', '4+1', '5+1',
  '1+2', '1+3',
  '2+2', '3+2', '4+2', '5+2',
  '3+3'
];

export const ALLOWED_PROMO_SET = new Set(ALLOWED_PROMO_TYPES);

/**
 * Asosiy va bonus miqdoridan aksiya turini yasaydi ("2+1") hamda 12 ta ruxsat etilgan ro'yxat bo'yicha tekshiradi.
 */
export function buildPromoTypeInfo(mainQtyInput, bonusQtyInput) {
  const m = Number(mainQtyInput);
  const b = Number(bonusQtyInput);
  if (!Number.isInteger(m) || !Number.isInteger(b) || m < 1 || b < 1) {
    return { promoType: '', mainQty: 0, bonusQty: 0, isValid: false };
  }
  const promoType = `${m}+${b}`;
  return {
    promoType,
    mainQty: m,
    bonusQty: b,
    isValid: ALLOWED_PROMO_SET.has(promoType)
  };
}

/**
 * Yangi aksiya bog'lanmasini saqlashdan oldin tekshiradi.
 * Bir xil mahsulotni o'ziga bog'lash (mainProductId === bonusProductId) ruxsat etiladi.
 */
export function validatePromotionDraft({ mainProductId, bonusProductId, mainQty, bonusQty }) {
  const mainId = String(mainProductId || '').trim();
  const bonusId = String(bonusProductId || '').trim();
  if (!mainId) {
    return { ok: false, error: 'Asosiy mahsulotni tanlang.' };
  }
  if (!bonusId) {
    return { ok: false, error: 'Bonus mahsulotni tanlang.' };
  }

  const info = buildPromoTypeInfo(mainQty, bonusQty);
  if (!info.mainQty || !info.bonusQty) {
    return { ok: false, promoType: '', error: 'Miqdorlar kamida 1 ta butun son bo‘lishi kerak.' };
  }

  if (!info.isValid) {
    return {
      ok: false,
      promoType: info.promoType,
      error: `"${info.promoType}" aksiya turi qo‘llab-quvvatlanmaydi. Ruxsat etilgan turlar: ${ALLOWED_PROMO_TYPES.join(', ')}.`
    };
  }

  return {
    ok: true,
    mainProductId: mainId,
    bonusProductId: bonusId,
    mainQty: info.mainQty,
    bonusQty: info.bonusQty,
    promoType: info.promoType
  };
}

/**
 * Aksiyalarni deterministik tartibda saralaydi:
 * 1) Kattaroq mainQty ustuvor (masalan 3+2 oldin 1+1 dan)
 * 2) Kattaroq bonusQty
 * 3) Eski yaratilgan aksiya (createdAt asc, id asc)
 */
export function sortPromotionsDeterministically(promotions = []) {
  return [...(promotions || [])]
    .filter(p => p && p.isActive !== false && ALLOWED_PROMO_SET.has(p.promoType || `${p.mainQty}+${p.bonusQty}`))
    .sort((a, b) => {
      const mDiff = (Number(b.mainQty) || 0) - (Number(a.mainQty) || 0);
      if (mDiff !== 0) return mDiff;
      const bDiff = (Number(b.bonusQty) || 0) - (Number(a.bonusQty) || 0);
      if (bDiff !== 0) return bDiff;
      const tCmp = String(a.createdAt || '').localeCompare(String(b.createdAt || ''));
      if (tCmp !== 0) return tCmp;
      return String(a.id || '').localeCompare(String(b.id || ''));
    });
}

const roundStock = (val) => {
  const num = Number(val);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Number(num.toFixed(6));
};

/**
 * Pullik slotlar / satrlar bo'yicha qaysi aksiyalar ishga tushishini hisoblaydi.
 * Muhim xavfsizlik kafolatlari:
 * - Faqat pullik birliklar (`paidEntries`) hisobga olinadi (bonus mahsulotlar hech qachon boshqa aksiyani ishga tushirmaydi).
 * - Bitta aksiya sarflagan pullik birliklar (`consumed`) boshqa aksiya tomonidan qayta sarflanmaydi (ikki marta bonus berilmaydi).
 * - Bonus miqdori ombor qoldig'idan (`stock - paidQty - prevBonusQty`) oshib ketmaydi; yetmasa ogohlantirish beriladi.
 *
 * @param {Object} params
 * @param {Array} params.paidEntries - [{ slotNumber, productId, qty }]
 * @param {Array} params.promotions - do'konning aksiyalari
 * @param {Array} params.products - ombor mahsulotlari
 * @returns {{
 *   bonusAwards: Array,
 *   mainSlotPromoMap: Map<number, Array>,
 *   warnings: Array<string>
 * }}
 */
export function resolvePromotionsForPaidItems({ paidEntries = [], promotions = [], products = [] }) {
  const productMap = new Map((products || []).map(p => [p.id, p]));
  const sortedPromos = sortPromotionsDeterministically(promotions);

  // Har bir mahsulot bo'yicha pullik slot birliklari va jami pullik soni
  const slotPoolsByProduct = new Map();
  const paidStockUsed = new Map();

  for (const entry of (paidEntries || [])) {
    if (!entry || !entry.productId) continue;
    const qty = roundStock(entry.qty);
    if (qty <= 0) continue;
    if (!slotPoolsByProduct.has(entry.productId)) {
      slotPoolsByProduct.set(entry.productId, []);
    }
    slotPoolsByProduct.get(entry.productId).push({
      slotNumber: Number(entry.slotNumber) || 1,
      remainingQty: qty
    });
    paidStockUsed.set(entry.productId, roundStock((paidStockUsed.get(entry.productId) || 0) + qty));
  }

  // Ombor bo'sh qoldig'i (pullik savdo ayirilgandan keyin bonusga qolgan qism)
  const remainingBonusStock = new Map();
  for (const prod of (products || [])) {
    const stock = roundStock(prod.stock);
    const usedPaid = paidStockUsed.get(prod.id) || 0;
    remainingBonusStock.set(prod.id, Math.max(0, roundStock(stock - usedPaid)));
  }

  const bonusAwards = [];
  const mainSlotPromoMap = new Map(); // slotNumber -> [{ promoId, promoType, mainProductId, bonusProductId }]
  const warnings = [];

  for (const promo of sortedPromos) {
    const mainProdId = promo.mainProductId;
    const bonusProdId = promo.bonusProductId;
    const mainQtyReq = Math.max(1, Math.floor(Number(promo.mainQty) || 0));
    const bonusQtyPerTrigger = Math.max(1, Math.floor(Number(promo.bonusQty) || 0));
    const promoType = promo.promoType || `${mainQtyReq}+${bonusQtyPerTrigger}`;

    const slotPool = slotPoolsByProduct.get(mainProdId);
    if (!slotPool || slotPool.length === 0) continue;

    const totalAvailPaid = roundStock(slotPool.reduce((sum, s) => sum + s.remainingQty, 0));
    const triggers = Math.floor((totalAvailPaid + 1e-9) / mainQtyReq);
    if (triggers < 1) continue;

    const requestedBonusQty = triggers * bonusQtyPerTrigger;
    const bonusProd = productMap.get(bonusProdId);
    if (!bonusProd) {
      warnings.push(`Aksiya (${promoType}) bonus mahsuloti omborda topilmadi.`);
      continue;
    }

    const availBonusStock = remainingBonusStock.get(bonusProdId) || 0;
    const wholeAvailBonus = Math.max(0, Math.floor(availBonusStock + 1e-9));
    const deliverableBonusQty = Math.min(requestedBonusQty, wholeAvailBonus);

    if (wholeAvailBonus < requestedBonusQty) {
      warnings.push(
        `Omborda bonus "${bonusProd.name}" uchun qoldiq yetarli emas (aksiya ${promoType}: kerak ${requestedBonusQty}, qolgan ${availBonusStock} ${bonusProd.unit || 'dona'}).`
      );
    }

    // Pullik birliklarni iste'mol qilamiz — shunda bitta mahsulot boshqa aksiyada qayta ishlatilmaydi
    let unitsToConsume = triggers * mainQtyReq;
    const sourceSlotNumbers = [];
    for (const poolItem of slotPool) {
      if (unitsToConsume <= 1e-9) break;
      if (poolItem.remainingQty <= 1e-9) continue;
      const take = Math.min(poolItem.remainingQty, unitsToConsume);
      poolItem.remainingQty = roundStock(poolItem.remainingQty - take);
      unitsToConsume = roundStock(unitsToConsume - take);
      if (!sourceSlotNumbers.includes(poolItem.slotNumber)) {
        sourceSlotNumbers.push(poolItem.slotNumber);
      }
    }

    if (deliverableBonusQty <= 0) {
      continue;
    }

    remainingBonusStock.set(bonusProdId, roundStock(availBonusStock - deliverableBonusQty));

    const mainProd = productMap.get(mainProdId);
    const award = {
      promoId: promo.id,
      promoType,
      mainProductId: mainProdId,
      mainProductName: mainProd?.name || promo.mainProductName || 'Mahsulot',
      bonusProductId: bonusProdId,
      bonusProductName: bonusProd.name,
      bonusProductEmoji: bonusProd.emoji || '🎁',
      bonusProductUnit: bonusProd.unit || 'dona',
      bonusQty: deliverableBonusQty,
      requestedBonusQty,
      triggers,
      sourceSlotNumbers,
      promoLabel: `${promoType} (${mainProd?.name || promo.mainProductName || 'Aksiya'})`,
      assignedSlotNumber: null
    };
    bonusAwards.push(award);

    for (const sNum of sourceSlotNumbers) {
      if (!mainSlotPromoMap.has(sNum)) mainSlotPromoMap.set(sNum, []);
      mainSlotPromoMap.get(sNum).push({
        promoId: promo.id,
        promoType,
        bonusProductId: bonusProdId,
        bonusProductName: bonusProd.name
      });
    }
  }

  return {
    bonusAwards,
    mainSlotPromoMap,
    warnings
  };
}

/**
 * Ombor sahifasi uchun faol aksiyalar va mavjud zaxira asosida juft slotlar (Aksiya -> Bonus)
 * hamda aksiya uchun ajratilmagan oddiy qoldiq ro'yxatini deterministik shakllantiradi.
 * Bitta mahsulot zaxirasi takrorlanmaydi: sum(slot.displayStock) === product.stock.
 */
export function computeInventoryPairedLayout(products = [], promotions = []) {
  const remainingStockMap = new Map();
  const allocatedTotalMap = new Map();
  const allocMap = new Map();
  const productById = new Map();

  for (const prod of (products || [])) {
    if (!prod || !prod.id) continue;
    const stock = roundStock(prod.stock);
    productById.set(prod.id, prod);
    remainingStockMap.set(prod.id, stock);
    allocatedTotalMap.set(prod.id, 0);
    allocMap.set(prod.id, {
      totalStock: stock,
      aksiyaQty: 0,
      bonusQty: 0,
      totalPromoQty: 0,
      normalQty: stock,
      hasAksiya: false,
      hasBonus: false,
      promoTypesMain: [],
      promoTypesBonus: []
    });
  }

  const sortedPromos = sortPromotionsDeterministically(promotions);
  const pairedGroups = [];

  sortedPromos.forEach((promo, idx) => {
    const mainId = promo.mainProductId;
    const bonusId = promo.bonusProductId;
    if (!remainingStockMap.has(mainId) || !remainingStockMap.has(bonusId)) return;

    const mainReq = Math.max(1, Math.floor(Number(promo.mainQty) || 0));
    const bonusReq = Math.max(1, Math.floor(Number(promo.bonusQty) || 0));
    const promoType = promo.promoType || `${mainReq}+${bonusReq}`;
    const isSameProduct = mainId === bonusId;

    const availMain = remainingStockMap.get(mainId) || 0;
    const availBonus = remainingStockMap.get(bonusId) || 0;

    const groups = isSameProduct
      ? Math.floor((availMain + 1e-9) / (mainReq + bonusReq))
      : Math.min(Math.floor((availMain + 1e-9) / mainReq), Math.floor((availBonus + 1e-9) / bonusReq));

    if (groups < 1) return;

    const usedMain = groups * mainReq;
    const usedBonus = groups * bonusReq;

    if (isSameProduct) {
      remainingStockMap.set(mainId, roundStock(availMain - usedMain - usedBonus));
      allocatedTotalMap.set(mainId, roundStock((allocatedTotalMap.get(mainId) || 0) + usedMain + usedBonus));
    } else {
      remainingStockMap.set(mainId, roundStock(availMain - usedMain));
      remainingStockMap.set(bonusId, roundStock(availBonus - usedBonus));
      allocatedTotalMap.set(mainId, roundStock((allocatedTotalMap.get(mainId) || 0) + usedMain));
      allocatedTotalMap.set(bonusId, roundStock((allocatedTotalMap.get(bonusId) || 0) + usedBonus));
    }

    const mainAlloc = allocMap.get(mainId);
    const bonusAlloc = allocMap.get(bonusId);

    mainAlloc.aksiyaQty += usedMain;
    mainAlloc.hasAksiya = true;
    if (!mainAlloc.promoTypesMain.includes(promoType)) {
      mainAlloc.promoTypesMain.push(promoType);
    }

    bonusAlloc.bonusQty += usedBonus;
    bonusAlloc.hasBonus = true;
    if (!bonusAlloc.promoTypesBonus.includes(promoType)) {
      bonusAlloc.promoTypesBonus.push(promoType);
    }

    pairedGroups.push({
      pairKey: `${promo.id || 'promo'}-${idx}`,
      promo,
      promoType,
      groups,
      mainProduct: productById.get(mainId),
      bonusProduct: productById.get(bonusId),
      mainQty: usedMain,
      bonusQty: usedBonus,
      isSameProduct
    });
  });

  for (const entry of allocMap.values()) {
    entry.totalPromoQty = roundStock(entry.aksiyaQty + entry.bonusQty);
    entry.normalQty = roundStock(entry.totalStock - entry.totalPromoQty);
  }

  const normalItems = [];
  for (const prod of (products || [])) {
    if (!prod || !prod.id) continue;
    const totalStock = roundStock(prod.stock);
    const allocated = allocatedTotalMap.get(prod.id) || 0;
    const remaining = roundStock(totalStock - allocated);
    if (allocated === 0) {
      normalItems.push({
        product: prod,
        displayStock: totalStock,
        allocatedTotal: 0,
        isSplitRemainder: false
      });
    } else if (remaining > 1e-6) {
      normalItems.push({
        product: prod,
        displayStock: remaining,
        allocatedTotal: allocated,
        isSplitRemainder: true
      });
    }
  }

  return {
    pairedGroups,
    normalItems,
    allocationByProductId: allocMap
  };
}

/**
 * Ombor sahifasi uchun har bir mahsulot kesimidagi aksiya/bonus/oddiy qoldiq xaritasini qaytaradi.
 */
export function computeInventoryPromotionBreakdown(products = [], promotions = []) {
  return computeInventoryPairedLayout(products, promotions).allocationByProductId;
}
