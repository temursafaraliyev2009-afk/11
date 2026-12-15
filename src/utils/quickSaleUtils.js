// src/utils/quickSaleUtils.js
// Savatchi — "Tezkor savdo" (Yangi savdo) uchun 30 ta mahsulot sloti va aksiya bonus yordamchi funksiyalari

import { resolvePromotionsForPaidItems } from './promotionUtils.js';
import { calculateProductDiscountPricing } from './discountUtils.js';
import {
  isKgProductForGramSale,
  isGramUnitProduct,
  resolveProductUnitWeightGrams,
  parseGramWeightInput,
  getMaxGramsForKgStock,
  getMaxGramsForGramUnitStock,
  getProductTotalGrams,
  gramsToKg,
  gramsToGramUnitDona,
  roundStockQty,
  calculateWeightedProductPricing,
  calculateGramUnitProductPricing,
  formatProductStockDisplay
} from './weightUtils.js';

export const MAX_SALE_SLOTS = 30;
export const ALLOWED_QUICK_SALE_PAYMENT_TYPES = ['Naqd', 'Karta', "Pul o'tkazmasi"];

export function normalizeQuickSalePaymentType(rawType) {
  if (typeof rawType !== 'string') return 'Naqd';
  const trimmed = rawType.trim();
  if (trimmed === 'Karta') return 'Karta';
  if (trimmed === "Pul o'tkazmasi" || trimmed === 'Pul o‘tkazmasi') return "Pul o'tkazmasi";
  return ALLOWED_QUICK_SALE_PAYMENT_TYPES.includes(trimmed) ? trimmed : 'Naqd';
}

/**
 * 30 ta bo'sh savdo slotini yaratadi.
 */
export function createEmptySlots(count = MAX_SALE_SLOTS) {
  return Array.from({ length: count }, (_, idx) => ({
    slotNumber: idx + 1,
    productId: '',
    qty: ''
  }));
}

/**
 * Boshqa pullik slotlarda ayni shu mahsulotdan necha birlik (kg mahsulotda kg ko'rinishida) tanlanganini hisoblaydi.
 * Avtomatik bonus slotlari pullik kiritish limitiga xalaqit bermasligi uchun ajratiladi.
 */
export function getUsedQtyInOtherSlots(slots = [], currentIndex, productId, products = [], storeType = '') {
  if (!productId || !Array.isArray(slots)) return 0;
  const prod = Array.isArray(products) ? products.find(p => p.id === productId) : null;
  const isWeightedProd = Boolean(prod && isKgProductForGramSale(prod, storeType));
  const isGramUnitProd = Boolean(prod && !isWeightedProd && isGramUnitProduct(prod));
  return roundStockQty(slots.reduce((sum, slot, idx) => {
    if (idx === currentIndex || !slot || slot.isBonus || slot.productId !== productId) return sum;
    if (isWeightedProd || slot.isWeighted) {
      const check = parseGramWeightInput(slot.qty);
      return check.ok ? roundStockQty(sum + gramsToKg(check.grams)) : sum;
    }
    if (isGramUnitProd || slot.isGramUnitSale) {
      const check = parseGramWeightInput(slot.qty);
      const unitW = resolveProductUnitWeightGrams(slot.unitWeightGrams ?? prod?.unitWeightGrams);
      return check.ok ? roundStockQty(sum + gramsToGramUnitDona(check.grams, unitW)) : sum;
    }
    return sum + Math.max(0, Math.floor(Number(slot.qty) || 0));
  }, 0));
}

/**
 * Muayyan pullik slot va mahsulot uchun ruxsat etilgan maksimal miqdorni qaytaradi.
 * Oziq-ovqat do'konidagi "kg" yoki "gramm" mahsulot uchun maksimal ruxsat etilgan butun GRAMM qiymatini qaytaradi.
 */
export function getMaxAllowedQtyForSlot(slots = [], slotIndex, productId, products = [], storeType = '') {
  if (!productId) return 0;
  const prod = products.find(p => p.id === productId);
  if (!prod) return 0;
  const totalStock = roundStockQty(prod.stock);
  const usedElsewhere = getUsedQtyInOtherSlots(slots, slotIndex, productId, products, storeType);
  const remainingStock = Math.max(0, roundStockQty(totalStock - usedElsewhere));
  if (isKgProductForGramSale(prod, storeType)) {
    return getMaxGramsForKgStock(remainingStock);
  }
  if (isGramUnitProduct(prod)) {
    const unitW = resolveProductUnitWeightGrams(prod);
    const usedGramsElsewhere = Array.isArray(slots)
      ? slots.reduce((sum, slot, idx) => {
          if (idx === slotIndex || !slot || slot.isBonus || slot.productId !== productId) return sum;
          const check = parseGramWeightInput(slot.qty);
          return check.ok ? sum + check.grams : sum;
        }, 0)
      : 0;
    const totalG = getProductTotalGrams(prod, unitW);
    return Math.max(0, Math.floor(totalG - usedGramsElsewhere + 1e-9));
  }
  return Math.max(0, Math.floor(remainingStock));
}

/**
 * Pullik slotlarni saqlagan holda aksiyalar asosida bonus slotlarini deterministik joylashtiradi.
 * - Avvalgi avtomatik bonus slotlari tozalanadi.
 * - Har bir bonus guruhi iloji boricha oxirgi asosiy slotdan keyingi birinchi bo'sh slotga joylashtiriladi.
 * - 30 ta slot chegarasidan hech qachon oshilmaydi; joy yetmasa overflow va ogohlantirish qaytariladi.
 */
export function applyPromotionsToSlots(slots = [], products = [], promotions = [], storeType = '') {
  const productMap = new Map((products || []).map(p => [p.id, p]));
  const baseSlots = Array.from({ length: MAX_SALE_SLOTS }, (_, idx) => {
    const src = Array.isArray(slots) ? slots[idx] : null;
    if (!src || src.isBonus || !src.productId) {
      return {
        slotNumber: idx + 1,
        productId: '',
        qty: ''
      };
    }
    const p = productMap.get(src.productId);
    const weighted = Boolean(p && isKgProductForGramSale(p, storeType));
    const gramUnit = Boolean(p && !weighted && isGramUnitProduct(p));
    return {
      slotNumber: idx + 1,
      productId: src.productId,
      qty: src.qty,
      ...(weighted ? { isWeighted: true } : {}),
      ...(gramUnit ? { isGramUnitSale: true, unitWeightGrams: resolveProductUnitWeightGrams(p) } : {})
    };
  });

  if (!Array.isArray(promotions) || promotions.length === 0) {
    return {
      slots: baseSlots,
      bonusAwards: [],
      overflowAwards: [],
      connections: [],
      warnings: []
    };
  }

  const paidEntries = baseSlots
    .map(s => {
      if (!s.productId) return null;
      const prod = productMap.get(s.productId);
      if (prod && isKgProductForGramSale(prod, storeType)) {
        const wCheck = parseGramWeightInput(s.qty);
        if (!wCheck.ok) return null;
        return {
          slotNumber: s.slotNumber,
          productId: s.productId,
          qty: gramsToKg(wCheck.grams),
          weightGrams: wCheck.grams,
          isWeighted: true
        };
      }
      if (prod && isGramUnitProduct(prod)) {
        const wCheck = parseGramWeightInput(s.qty);
        if (!wCheck.ok) return null;
        const unitW = resolveProductUnitWeightGrams(prod);
        return {
          slotNumber: s.slotNumber,
          productId: s.productId,
          qty: gramsToGramUnitDona(wCheck.grams, unitW),
          soldGrams: wCheck.grams,
          unitWeightGrams: unitW,
          isGramUnitSale: true
        };
      }
      const intQty = Math.floor(Number(s.qty) || 0);
      if (intQty < 1) return null;
      return {
        slotNumber: s.slotNumber,
        productId: s.productId,
        qty: intQty
      };
    })
    .filter(Boolean);

  const { bonusAwards, mainSlotPromoMap, warnings: promoWarnings } = resolvePromotionsForPaidItems({
    paidEntries,
    promotions,
    products
  });

  const nextSlots = baseSlots.map(s => {
    const promosForSlot = mainSlotPromoMap.get(s.slotNumber);
    if (!promosForSlot || promosForSlot.length === 0) return s;
    return {
      ...s,
      isPromoMain: true,
      promoTypes: [...new Set(promosForSlot.map(p => p.promoType))]
    };
  });

  const overflowAwards = [];
  const connections = [];
  const warnings = [...promoWarnings];

  for (const award of bonusAwards) {
    const lastMainSlotNum = award.sourceSlotNumbers.length > 0
      ? Math.max(...award.sourceSlotNumbers)
      : 1;

    // Keyingi bo'sh slotni topish (avval asosiy slotdan keyin, topilmasa 1-slotdan boshlab)
    let targetIdx = -1;
    for (let i = Math.max(0, lastMainSlotNum); i < MAX_SALE_SLOTS; i++) {
      if (!nextSlots[i].productId) {
        targetIdx = i;
        break;
      }
    }
    if (targetIdx === -1) {
      for (let i = 0; i < MAX_SALE_SLOTS; i++) {
        if (!nextSlots[i].productId) {
          targetIdx = i;
          break;
        }
      }
    }

    if (targetIdx !== -1) {
      const targetSlotNum = targetIdx + 1;
      award.assignedSlotNumber = targetSlotNum;
      const bonusProd = productMap.get(award.bonusProductId);
      const isWeightedBonus = Boolean(bonusProd && isKgProductForGramSale(bonusProd, storeType));
      const isGramUnitBonus = Boolean(bonusProd && !isWeightedBonus && isGramUnitProduct(bonusProd));
      const bonusUnitWeight = isGramUnitBonus ? resolveProductUnitWeightGrams(bonusProd) : 1000;
      nextSlots[targetIdx] = {
        slotNumber: targetSlotNum,
        productId: award.bonusProductId,
        qty: award.bonusQty,
        ...(isWeightedBonus ? { isWeighted: true, weightGrams: Math.round(award.bonusQty * 1000) } : {}),
        ...(isGramUnitBonus ? { isGramUnitSale: true, soldGrams: Math.round(award.bonusQty * bonusUnitWeight), unitWeightGrams: bonusUnitWeight } : {}),
        isBonus: true,
        promoId: award.promoId,
        promoType: award.promoType,
        promoLabel: award.promoLabel,
        sourceSlotNumbers: [...award.sourceSlotNumbers]
      };
      for (const fromSlot of award.sourceSlotNumbers) {
        connections.push({
          fromSlot,
          toSlot: targetSlotNum,
          promoId: award.promoId,
          promoType: award.promoType
        });
      }
    } else {
      award.assignedSlotNumber = null;
      overflowAwards.push(award);
      warnings.push(
        `30 ta slot to‘lgani sababli "${award.bonusProductName}" (${award.bonusQty} ${award.bonusProductUnit}) bonusi slotga sig‘madi, ammo "Bonus mahsulotlar" bo‘limi va ombor hisobida saqlanadi.`
      );
    }
  }

  return {
    slots: nextSlots,
    bonusAwards,
    overflowAwards,
    connections,
    warnings
  };
}

/**
 * Birinchi tanlangan mahsulot va uning miqdorini 1-slotga joylashtirib,
 * qolgan 29 ta bo'sh slotni (jami 30 ta) ochadi hamda aksiyalarni qo'llaydi.
 */
export function expandInitialProductToSlots(productId, initialQty, products = [], promotions = [], storeType = '') {
  if (!productId) return null;
  const prod = products.find(p => p.id === productId);
  if (!prod) return null;

  const isWeighted = isKgProductForGramSale(prod, storeType);
  if (isWeighted) {
    const maxGrams = getMaxGramsForKgStock(prod.stock);
    if (maxGrams <= 0) return null;
    const wCheck = parseGramWeightInput(initialQty);
    const normalizedGrams = wCheck.ok ? Math.min(wCheck.grams, maxGrams) : '';
    const slots = createEmptySlots(MAX_SALE_SLOTS);
    slots[0] = {
      slotNumber: 1,
      productId,
      qty: normalizedGrams,
      isWeighted: true
    };
    if (Array.isArray(promotions) && promotions.length > 0) {
      return applyPromotionsToSlots(slots, products, promotions, storeType).slots;
    }
    return slots;
  }

  if (isGramUnitProduct(prod)) {
    const unitW = resolveProductUnitWeightGrams(prod);
    const maxGrams = getMaxGramsForGramUnitStock(prod, unitW);
    if (maxGrams <= 0) return null;
    const wCheck = parseGramWeightInput(initialQty);
    const normalizedGrams = wCheck.ok ? Math.min(wCheck.grams, maxGrams) : '';
    const slots = createEmptySlots(MAX_SALE_SLOTS);
    slots[0] = {
      slotNumber: 1,
      productId,
      qty: normalizedGrams,
      isGramUnitSale: true,
      unitWeightGrams: unitW
    };
    if (Array.isArray(promotions) && promotions.length > 0) {
      return applyPromotionsToSlots(slots, products, promotions, storeType).slots;
    }
    return slots;
  }

  const stock = Math.max(0, Math.floor(Number(prod?.stock) || 0));
  if (stock <= 0) return null;

  const parsedQty = Math.floor(Number(initialQty));
  const normalizedQty = Number.isFinite(parsedQty) && parsedQty >= 0
    ? Math.min(parsedQty === 0 && initialQty === '' ? 1 : parsedQty, stock)
    : 1;

  const slots = createEmptySlots(MAX_SALE_SLOTS);
  slots[0] = {
    slotNumber: 1,
    productId,
    qty: normalizedQty
  };
  if (Array.isArray(promotions) && promotions.length > 0) {
    return applyPromotionsToSlots(slots, products, promotions, storeType).slots;
  }
  return slots;
}

/**
 * Slotda mahsulot tanlanganda yoki tozalanganda slot holatini yangilaydi.
 * Avtomatik bonus slotlari qo'lda tahrirlanmaydi.
 */
export function setSlotProductSelection(slots = [], slotIndex, productId, products = [], promotions = [], storeType = '') {
  if (!Array.isArray(slots) || slotIndex < 0 || slotIndex >= slots.length) return slots;
  if (slots[slotIndex]?.isBonus) return slots;

  const updated = slots.map((slot, idx) => {
    if (idx !== slotIndex) return slot;
    if (!productId) {
      return {
        slotNumber: slot.slotNumber || idx + 1,
        productId: '',
        qty: ''
      };
    }
    const maxAllowed = getMaxAllowedQtyForSlot(slots, slotIndex, productId, products, storeType);
    if (maxAllowed <= 0) {
      return {
        slotNumber: slot.slotNumber || idx + 1,
        productId: '',
        qty: ''
      };
    }
    const prod = products.find(p => p.id === productId);
    if (prod && isKgProductForGramSale(prod, storeType)) {
      return {
        slotNumber: slot.slotNumber || idx + 1,
        productId,
        qty: '',
        isWeighted: true
      };
    }
    if (prod && isGramUnitProduct(prod)) {
      return {
        slotNumber: slot.slotNumber || idx + 1,
        productId,
        qty: '',
        isGramUnitSale: true,
        unitWeightGrams: resolveProductUnitWeightGrams(prod)
      };
    }
    return {
      slotNumber: slot.slotNumber || idx + 1,
      productId,
      qty: 1
    };
  });

  return applyPromotionsToSlots(updated, products, promotions, storeType).slots;
}

/**
 * Slot miqdorini (+ / - yoki klaviatura orqali, kg mahsulotlarda esa grammda) yangilaydi.
 * Bo'sh slot yoki bonus slotida miqdor qo'lda o'zgartirilmaydi.
 */
export function updateSlotQuantity(slots = [], slotIndex, nextQtyInput, products = [], promotions = [], storeType = '') {
  if (!Array.isArray(slots) || slotIndex < 0 || slotIndex >= slots.length) return slots;
  const target = slots[slotIndex];
  if (!target || !target.productId || target.isBonus) {
    return slots;
  }

  const targetProd = products.find(p => p.id === target.productId);
  const isWeighted = Boolean(targetProd && isKgProductForGramSale(targetProd, storeType));
  const isGramUnitProd = Boolean(targetProd && !isWeighted && isGramUnitProduct(targetProd));
  const gramUnitWeight = isGramUnitProd ? resolveProductUnitWeightGrams(targetProd) : undefined;
  const maxAllowed = getMaxAllowedQtyForSlot(slots, slotIndex, target.productId, products, storeType);

  let updated;
  if (nextQtyInput === '') {
    updated = slots.map((slot, idx) =>
      idx === slotIndex
        ? {
            ...slot,
            qty: '',
            ...(isWeighted ? { isWeighted: true } : {}),
            ...(isGramUnitProd ? { isGramUnitSale: true, unitWeightGrams: gramUnitWeight } : {})
          }
        : slot
    );
  } else if (isWeighted || isGramUnitProd) {
    const cleanStr = String(nextQtyInput).trim();
    if (/^\d+$/.test(cleanStr)) {
      const parsedGrams = Number(cleanStr);
      const clamped = parsedGrams === 0 ? 0 : Math.min(parsedGrams, maxAllowed);
      updated = slots.map((slot, idx) =>
        idx === slotIndex
          ? {
              ...slot,
              qty: clamped,
              ...(isWeighted ? { isWeighted: true } : {}),
              ...(isGramUnitProd ? { isGramUnitSale: true, unitWeightGrams: gramUnitWeight } : {})
            }
          : slot
      );
    } else {
      updated = slots;
    }
  } else {
    const parsed = Math.floor(Number(nextQtyInput));
    const clamped = Number.isFinite(parsed)
      ? Math.max(0, Math.min(parsed, maxAllowed))
      : 0;
    updated = slots.map((slot, idx) => idx === slotIndex ? { ...slot, qty: clamped } : slot);
  }

  return applyPromotionsToSlots(updated, products, promotions, storeType).slots;
}

/**
 * Barcha faol slotlar bo'yicha pullik savdo satrlari, bonus mahsulotlar, bog'lanish chiziqlari va jami summani hisoblaydi.
 * Bonus mahsulotlar narxi va summasi DOIMO 0 bo'ladi.
 */
export function calculateSlotsSummary(slots = [], products = [], promotions = [], storeType = '') {
  const productMap = new Map((products || []).map(p => [p.id, p]));
  const promoResult = Array.isArray(promotions) && promotions.length > 0
    ? applyPromotionsToSlots(slots, products, promotions, storeType)
    : {
        slots: slots || [],
        bonusAwards: [],
        overflowAwards: [],
        connections: [],
        warnings: []
      };

  const resolvedSlots = promoResult.slots;
  let totalAmount = 0;
  let totalUnits = 0;
  let totalBonusUnits = 0;
  let activeSlotCount = 0;
  let hasInvalidWeightedSlot = false;
  let hasInvalidGramUnitSlot = false;
  const paidItems = [];

  for (const slot of (resolvedSlots || [])) {
    if (!slot || !slot.productId) continue;
    activeSlotCount += 1;
    if (slot.isBonus) continue;

    const prod = productMap.get(slot.productId);
    if (!prod) continue;

    const isWeighted = isKgProductForGramSale(prod, storeType);
    if (isWeighted) {
      const gramsCheck = parseGramWeightInput(slot.qty);
      if (!gramsCheck.ok) {
        hasInvalidWeightedSlot = true;
        continue;
      }
      const wp = calculateWeightedProductPricing(prod, gramsCheck.grams);
      const lineTotal = wp.finalTotal;
      totalAmount += lineTotal;
      totalUnits = roundStockQty(totalUnits + wp.kgQty);

      const hasExactCost =
        prod.costPrice !== undefined &&
        prod.costPrice !== null &&
        !isNaN(Number(prod.costPrice)) &&
        Number(prod.costPrice) >= 0;

      paidItems.push({
        slotNumber: slot.slotNumber,
        productId: prod.id,
        productName: prod.name,
        emoji: prod.emoji || '📦',
        unit: prod.unit || 'kg',
        qty: wp.kgQty,
        isWeighted: true,
        weightGrams: wp.grams,
        pricePerKg: wp.pricePerKg,
        discountedPricePerKg: wp.discountedPricePerKg,
        price: wp.discountedPricePerKg,
        total: lineTotal,
        originalPrice: wp.originalWeightTotal,
        discountPercent: wp.discountPercent,
        discountAmount: wp.discountAmount,
        discountedPrice: wp.finalTotal,
        costPrice: hasExactCost ? Number(prod.costPrice) : null,
        costStatus: hasExactCost ? 'exact' : 'unknown',
        isBonus: false,
        ...(slot.isPromoMain ? { isPromoMain: true, promoTypes: slot.promoTypes || [] } : {})
      });
      continue;
    }

    if (isGramUnitProduct(prod)) {
      const gramsCheck = parseGramWeightInput(slot.qty);
      if (!gramsCheck.ok) {
        hasInvalidGramUnitSlot = true;
        continue;
      }
      const gp = calculateGramUnitProductPricing(prod, gramsCheck.grams);
      const lineTotal = gp.finalTotal;
      totalAmount += lineTotal;
      totalUnits = roundStockQty(totalUnits + gp.donaQty);

      const hasExactCost =
        prod.costPrice !== undefined &&
        prod.costPrice !== null &&
        !isNaN(Number(prod.costPrice)) &&
        Number(prod.costPrice) >= 0;

      paidItems.push({
        slotNumber: slot.slotNumber,
        productId: prod.id,
        productName: prod.name,
        emoji: prod.emoji || '📦',
        unit: prod.unit || 'gramm',
        qty: gp.donaQty,
        exactQty: gp.donaQty,
        isGramUnitSale: true,
        soldGrams: gp.grams,
        unitWeightGrams: gp.unitWeightGrams,
        unitStandardPrice: gp.unitStandardPrice,
        price: gp.discountedUnitPrice,
        total: lineTotal,
        originalPrice: gp.originalWeightTotal,
        discountPercent: gp.discountPercent,
        discountAmount: gp.discountAmount,
        discountedPrice: gp.finalTotal,
        costPrice: hasExactCost ? Number(prod.costPrice) : null,
        costStatus: hasExactCost ? 'exact' : 'unknown',
        isBonus: false,
        ...(slot.isPromoMain ? { isPromoMain: true, promoTypes: slot.promoTypes || [] } : {})
      });
      continue;
    }

    const qty = Math.max(0, Math.floor(Number(slot.qty) || 0));
    const pricing = calculateProductDiscountPricing(prod);
    const price = pricing.discountedPrice;
    const lineTotal = qty * price;
    totalAmount += lineTotal;
    totalUnits += qty;

    if (qty >= 1) {
      const hasExactCost =
        prod.costPrice !== undefined &&
        prod.costPrice !== null &&
        !isNaN(Number(prod.costPrice)) &&
        Number(prod.costPrice) >= 0;

      paidItems.push({
        slotNumber: slot.slotNumber,
        productId: prod.id,
        productName: prod.name,
        emoji: prod.emoji || '📦',
        unit: prod.unit || 'dona',
        qty,
        price,
        total: lineTotal,
        originalPrice: pricing.originalPrice,
        discountPercent: pricing.discountPercent,
        discountAmount: pricing.discountAmount,
        discountedPrice: pricing.discountedPrice,
        costPrice: hasExactCost ? Number(prod.costPrice) : null,
        costStatus: hasExactCost ? 'exact' : 'unknown',
        isBonus: false,
        ...(slot.isPromoMain ? { isPromoMain: true, promoTypes: slot.promoTypes || [] } : {})
      });
    }
  }

  const bonusItems = promoResult.bonusAwards.map(award => {
    totalBonusUnits += award.bonusQty;
    const bonusProd = productMap.get(award.bonusProductId);
    const isWeightedBonus = Boolean(bonusProd && isKgProductForGramSale(bonusProd, storeType));
    const isGramUnitBonus = Boolean(bonusProd && !isWeightedBonus && isGramUnitProduct(bonusProd));
    const bonusUnitWeight = isGramUnitBonus ? resolveProductUnitWeightGrams(bonusProd) : 1000;
    return {
      slotNumber: award.assignedSlotNumber || undefined,
      productId: award.bonusProductId,
      productName: award.bonusProductName,
      emoji: award.bonusProductEmoji || '🎁',
      unit: award.bonusProductUnit || 'dona',
      qty: award.bonusQty,
      ...(isWeightedBonus ? { isWeighted: true, weightGrams: Math.round(award.bonusQty * 1000), pricePerKg: 0 } : {}),
      ...(isGramUnitBonus ? { isGramUnitSale: true, soldGrams: Math.round(award.bonusQty * bonusUnitWeight), unitWeightGrams: bonusUnitWeight, unitStandardPrice: 0 } : {}),
      price: 0,
      total: 0,
      originalPrice: 0,
      discountPercent: 0,
      discountAmount: 0,
      discountedPrice: 0,
      costPrice: 0,
      costStatus: 'not_applicable',
      isBonus: true,
      promoId: award.promoId,
      promoType: award.promoType,
      promoLabel: award.promoLabel,
      sourceSlotNumbers: award.sourceSlotNumbers,
      isOverflow: award.assignedSlotNumber === null
    };
  });

  const items = [...paidItems, ...bonusItems];

  return {
    items,
    paidItems,
    bonusItems,
    connections: promoResult.connections,
    warnings: promoResult.warnings,
    activeSlotCount,
    validItemCount: paidItems.length,
    hasInvalidWeightedSlot,
    hasInvalidGramUnitSlot,
    totalUnits,
    totalBonusUnits,
    totalAmount,
    canSubmit: paidItems.length > 0 && totalUnits > 0 && !hasInvalidWeightedSlot && !hasInvalidGramUnitSlot
  };
}

/**
 * Savdo tasdiqlanishidan oldin slotlar yoki yakka mahsulotni (va uning bonus mahsulotlarini) ombor qoldig'iga nisbatan tekshiradi.
 */
export function validateAndBuildQuickSale({
  isSlotsExpanded,
  selectedProduct,
  saleQty,
  slots,
  products = [],
  promotions = [],
  paymentType = 'Naqd',
  sellerName = 'Foydalanuvchi',
  agreedTotal = undefined,
  storeType = ''
}) {
  const normalizedPayment = normalizeQuickSalePaymentType(paymentType);

  const productMap = new Map((products || []).map(p => [p.id, p]));

  let candidateItems = [];
  let warnings = [];

  if (!isSlotsExpanded) {
    if (!selectedProduct) {
      return { ok: false, error: 'Iltimos, avval mahsulotni tanlang.' };
    }
    const prod = productMap.get(selectedProduct);
    if (!prod) {
      return { ok: false, error: 'Tanlangan mahsulot omborda topilmadi.' };
    }

    const hasExactCost =
      prod.costPrice !== undefined &&
      prod.costPrice !== null &&
      !isNaN(Number(prod.costPrice)) &&
      Number(prod.costPrice) >= 0;

    let mainItem;
    let promoPaidEntry;

    if (isKgProductForGramSale(prod, storeType)) {
      const gramsCheck = parseGramWeightInput(saleQty);
      if (!gramsCheck.ok) {
        return { ok: false, error: gramsCheck.error };
      }
      const maxGrams = getMaxGramsForKgStock(prod.stock);
      if (gramsCheck.grams > maxGrams) {
        return {
          ok: false,
          error: `"${prod.name}" uchun omborda yetarli qoldiq yo‘q (mavjud: ${roundStockQty(prod.stock)} kg / ${maxGrams} gramm).`
        };
      }
      const wp = calculateWeightedProductPricing(prod, gramsCheck.grams);
      mainItem = {
        slotNumber: 1,
        productId: prod.id,
        productName: prod.name,
        emoji: prod.emoji || '📦',
        unit: prod.unit || 'kg',
        qty: wp.kgQty,
        isWeighted: true,
        weightGrams: wp.grams,
        pricePerKg: wp.pricePerKg,
        discountedPricePerKg: wp.discountedPricePerKg,
        price: wp.discountedPricePerKg,
        total: wp.finalTotal,
        originalPrice: wp.originalWeightTotal,
        discountPercent: wp.discountPercent,
        discountAmount: wp.discountAmount,
        discountedPrice: wp.finalTotal,
        costPrice: hasExactCost ? Number(prod.costPrice) : null,
        costStatus: hasExactCost ? 'exact' : 'unknown',
        isBonus: false
      };
      promoPaidEntry = { slotNumber: 1, productId: prod.id, qty: wp.kgQty, weightGrams: wp.grams, isWeighted: true };
    } else if (isGramUnitProduct(prod)) {
      const unitW = resolveProductUnitWeightGrams(prod);
      const gramsCheck = parseGramWeightInput(saleQty);
      if (!gramsCheck.ok) {
        return { ok: false, error: gramsCheck.error };
      }
      const maxGrams = getMaxGramsForGramUnitStock(prod.stock, unitW);
      if (gramsCheck.grams > maxGrams) {
        return {
          ok: false,
          error: `"${prod.name}" uchun omborda yetarli qoldiq yo‘q (mavjud: ${formatProductStockDisplay(prod)}).`
        };
      }
      const gp = calculateGramUnitProductPricing(prod, gramsCheck.grams, unitW);
      mainItem = {
        slotNumber: 1,
        productId: prod.id,
        productName: prod.name,
        emoji: prod.emoji || '📦',
        unit: prod.unit || 'gramm',
        qty: gp.donaQty,
        exactQty: gp.donaQty,
        isGramUnitSale: true,
        soldGrams: gp.grams,
        unitWeightGrams: gp.unitWeightGrams,
        unitStandardPrice: gp.unitStandardPrice,
        price: gp.discountedUnitPrice,
        total: gp.finalTotal,
        originalPrice: gp.originalWeightTotal,
        discountPercent: gp.discountPercent,
        discountAmount: gp.discountAmount,
        discountedPrice: gp.finalTotal,
        costPrice: hasExactCost ? Number(prod.costPrice) : null,
        costStatus: hasExactCost ? 'exact' : 'unknown',
        isBonus: false
      };
      promoPaidEntry = {
        slotNumber: 1,
        productId: prod.id,
        qty: gp.donaQty,
        soldGrams: gp.grams,
        unitWeightGrams: gp.unitWeightGrams,
        isGramUnitSale: true
      };
    } else {
      const qty = Math.floor(Number(saleQty) || 0);
      if (qty < 1) {
        return { ok: false, error: 'Mahsulot miqdori kamida 1 bo‘lishi kerak.' };
      }
      const stock = Math.max(0, Math.floor(Number(prod.stock) || 0));
      if (qty > stock) {
        return { ok: false, error: `"${prod.name}" uchun omborda yetarli qoldiq yo‘q (mavjud: ${stock}).` };
      }
      const singlePricing = calculateProductDiscountPricing(prod);
      mainItem = {
        slotNumber: 1,
        productId: prod.id,
        productName: prod.name,
        emoji: prod.emoji || '📦',
        unit: prod.unit || 'dona',
        qty,
        price: singlePricing.discountedPrice,
        total: qty * singlePricing.discountedPrice,
        originalPrice: singlePricing.originalPrice,
        discountPercent: singlePricing.discountPercent,
        discountAmount: singlePricing.discountAmount,
        discountedPrice: singlePricing.discountedPrice,
        costPrice: hasExactCost ? Number(prod.costPrice) : null,
        costStatus: hasExactCost ? 'exact' : 'unknown',
        isBonus: false
      };
      promoPaidEntry = { slotNumber: 1, productId: prod.id, qty };
    }

    const singlePromo = Array.isArray(promotions) && promotions.length > 0
      ? resolvePromotionsForPaidItems({
          paidEntries: [promoPaidEntry],
          promotions,
          products
        })
      : { bonusAwards: [], warnings: [] };

    if (singlePromo.bonusAwards.length > 0) {
      mainItem.isPromoMain = true;
      mainItem.promoTypes = [...new Set(singlePromo.bonusAwards.map(a => a.promoType))];
    }

    const bonusItems = singlePromo.bonusAwards.map((award, bIdx) => {
      const bonusProd = productMap.get(award.bonusProductId);
      const isWeightedBonus = Boolean(bonusProd && isKgProductForGramSale(bonusProd, storeType));
      const isGramUnitBonus = Boolean(bonusProd && !isWeightedBonus && isGramUnitProduct(bonusProd));
      const bonusUnitWeight = isGramUnitBonus ? resolveProductUnitWeightGrams(bonusProd) : 1000;
      return {
        slotNumber: 2 + bIdx,
        productId: award.bonusProductId,
        productName: award.bonusProductName,
        emoji: award.bonusProductEmoji || '🎁',
        unit: award.bonusProductUnit || 'dona',
        qty: award.bonusQty,
        ...(isWeightedBonus ? { isWeighted: true, weightGrams: Math.round(award.bonusQty * 1000), pricePerKg: 0 } : {}),
        ...(isGramUnitBonus ? { isGramUnitSale: true, soldGrams: Math.round(award.bonusQty * bonusUnitWeight), unitWeightGrams: bonusUnitWeight, unitStandardPrice: 0 } : {}),
        price: 0,
        total: 0,
        originalPrice: 0,
        discountPercent: 0,
        discountAmount: 0,
        discountedPrice: 0,
        costPrice: 0,
        costStatus: 'not_applicable',
        isBonus: true,
        promoId: award.promoId,
        promoType: award.promoType,
        promoLabel: award.promoLabel,
        sourceSlotNumbers: award.sourceSlotNumbers
      };
    });

    candidateItems = [mainItem, ...bonusItems];
    warnings = singlePromo.warnings || [];
  } else {
    const summary = calculateSlotsSummary(slots, products, promotions, storeType);
    if (summary.hasInvalidWeightedSlot) {
      return { ok: false, error: 'Og‘irlik bilan sotiladigan "kg" mahsulot uchun musbat butun gramm kiriting.' };
    }
    if (summary.hasInvalidGramUnitSlot) {
      return { ok: false, error: 'Gramm o‘lchov birligidagi mahsulot uchun musbat butun gramm kiriting.' };
    }
    if (!summary.canSubmit || summary.paidItems.length === 0) {
      return { ok: false, error: 'Savdoni tasdiqlash uchun kamida bitta mahsulot va 1 yoki undan ko‘p miqdor kiriting.' };
    }
    candidateItems = summary.items;
    warnings = summary.warnings || [];
  }

  // Har bir noyob productId bo'yicha jami (pullik + bonus) talab qilingan miqdorni ombor qoldig'i bilan solishtirish
  const requestedByProduct = new Map();
  for (const item of candidateItems) {
    const minCheck = (item.isWeighted || item.isGramUnitSale) ? item.qty > 0 : item.qty >= 1;
    if (!minCheck) {
      return { ok: false, error: `"${item.productName}" miqdori kamida 1 bo‘lishi kerak.` };
    }
    requestedByProduct.set(item.productId, roundStockQty((requestedByProduct.get(item.productId) || 0) + item.qty));
  }

  for (const [productId, totalReqQty] of requestedByProduct.entries()) {
    const prod = productMap.get(productId);
    if (!prod) {
      return { ok: false, error: 'Mahsulot omborda topilmadi.' };
    }
    const availableStock = roundStockQty(prod.stock);
    if (totalReqQty > availableStock + 1e-6) {
      const availLabel = isGramUnitProduct(prod) ? formatProductStockDisplay(prod) : availableStock;
      return {
        ok: false,
        error: `"${prod.name}" bo‘yicha jami miqdor (${totalReqQty} ${prod.unit || ''}) ombor qoldig‘idan (${availLabel}) oshib ketdi.`
      };
    }
  }

  const paidItems = candidateItems.filter(it => !it.isBonus);
  const bonusItems = candidateItems.filter(it => it.isBonus === true);
  const calculatedTotal = paidItems.reduce((sum, it) => sum + (Number(it.total) || 0), 0);
  const hasAgreedTotal =
    agreedTotal !== undefined &&
    agreedTotal !== null &&
    String(agreedTotal).trim() !== '';

  let finalSaleTotal = calculatedTotal;
  let agreedTotalValue;
  if (hasAgreedTotal) {
    const parsedAgreed = Math.floor(Number(agreedTotal));
    if (!Number.isFinite(parsedAgreed) || parsedAgreed < 0) {
      return { ok: false, error: 'Kelishilgan summa manfiy bo‘lmasligi kerak.' };
    }
    agreedTotalValue = parsedAgreed;
    finalSaleTotal = parsedAgreed;
  }

  const totalUnits = roundStockQty(paidItems.reduce((sum, it) => sum + (Number(it.qty) || 0), 0));
  const totalBonusUnits = roundStockQty(bonusItems.reduce((sum, it) => sum + (Number(it.qty) || 0), 0));

  return {
    ok: true,
    warnings,
    payload: {
      items: candidateItems,
      bonusItems,
      total: finalSaleTotal,
      autoTotal: calculatedTotal,
      ...(hasAgreedTotal ? { agreedTotal: agreedTotalValue } : {}),
      qty: totalUnits,
      bonusQty: totalBonusUnits,
      paymentType: normalizedPayment,
      seller: sellerName
    }
  };
}
