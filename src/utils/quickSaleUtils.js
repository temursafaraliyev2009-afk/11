// src/utils/quickSaleUtils.js
// Savatchi — "Tezkor savdo" (Yangi savdo) uchun 30 ta mahsulot sloti yordamchi funksiyalari

export const MAX_SALE_SLOTS = 30;
export const ALLOWED_QUICK_SALE_PAYMENT_TYPES = ['Naqd', 'Karta'];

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
 * Boshqa slotlarda ayni shu mahsulotdan necha dona tanlanganini hisoblaydi.
 * Bir xil mahsulotni bir nechta slotda ishlatganda umumiy ombor qoldig'idan oshmasligini ta'minlaydi.
 */
export function getUsedQtyInOtherSlots(slots = [], currentIndex, productId) {
  if (!productId || !Array.isArray(slots)) return 0;
  return slots.reduce((sum, slot, idx) => {
    if (idx === currentIndex || !slot || slot.productId !== productId) return sum;
    return sum + (Math.max(0, Math.floor(Number(slot.qty) || 0)));
  }, 0);
}

/**
 * Muayyan slot va mahsulot uchun ruxsat etilgan maksimal miqdorni qaytaradi.
 */
export function getMaxAllowedQtyForSlot(slots = [], slotIndex, productId, products = []) {
  if (!productId) return 0;
  const prod = products.find(p => p.id === productId);
  if (!prod) return 0;
  const totalStock = Math.max(0, Math.floor(Number(prod.stock) || 0));
  const usedElsewhere = getUsedQtyInOtherSlots(slots, slotIndex, productId);
  return Math.max(0, totalStock - usedElsewhere);
}

/**
 * Birinchi tanlangan mahsulot va uning miqdorini 1-slotga joylashtirib,
 * qolgan 29 ta bo'sh slotni (jami 30 ta) ochadi.
 */
export function expandInitialProductToSlots(productId, initialQty, products = []) {
  if (!productId) return null;
  const prod = products.find(p => p.id === productId);
  const stock = Math.max(0, Math.floor(Number(prod?.stock) || 0));
  if (!prod || stock <= 0) return null;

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
  return slots;
}

/**
 * Slotda mahsulot tanlanganda yoki tozalanganda slot holatini yangilaydi.
 * - Mahsulot olib tashlansa: qty tozalanadi ('') va slot nofaol holatga qaytadi.
 * - Mahsulot tanlansa: qoldiq tekshiriladi va miqdor standart 1 dona (yoki 0 agar qoldiq qolmagan bo'lsa) bo'ladi.
 */
export function setSlotProductSelection(slots = [], slotIndex, productId, products = []) {
  if (!Array.isArray(slots) || slotIndex < 0 || slotIndex >= slots.length) return slots;
  return slots.map((slot, idx) => {
    if (idx !== slotIndex) return slot;
    if (!productId) {
      return {
        ...slot,
        productId: '',
        qty: ''
      };
    }
    const maxAllowed = getMaxAllowedQtyForSlot(slots, slotIndex, productId, products);
    if (maxAllowed <= 0) {
      return {
        ...slot,
        productId: '',
        qty: ''
      };
    }
    return {
      ...slot,
      productId,
      qty: 1
    };
  });
}

/**
 * Slot miqdorini (+ / - yoki klaviatura orqali) yangilaydi.
 * - Bo'sh slotda (productId yo'q) miqdorni o'zgartirish qat'iyan rad etiladi.
 * - 0 dan kichik qiymat va ombordagi qoldiqdan katta qiymatga ruxsat berilmaydi.
 */
export function updateSlotQuantity(slots = [], slotIndex, nextQtyInput, products = []) {
  if (!Array.isArray(slots) || slotIndex < 0 || slotIndex >= slots.length) return slots;
  const target = slots[slotIndex];
  if (!target || !target.productId) {
    // Bo'sh slotning miqdori hech qanday holatda o'zgarmaydi
    return slots;
  }

  const maxAllowed = getMaxAllowedQtyForSlot(slots, slotIndex, target.productId, products);

  if (nextQtyInput === '') {
    return slots.map((slot, idx) => idx === slotIndex ? { ...slot, qty: '' } : slot);
  }

  const parsed = Math.floor(Number(nextQtyInput));
  const clamped = Number.isFinite(parsed)
    ? Math.max(0, Math.min(parsed, maxAllowed))
    : 0;

  return slots.map((slot, idx) => idx === slotIndex ? { ...slot, qty: clamped } : slot);
}

/**
 * Barcha faol slotlar bo'yicha savdo satrlarini, umumiy summani va miqdorlarni hisoblaydi.
 */
export function calculateSlotsSummary(slots = [], products = []) {
  const productMap = new Map((products || []).map(p => [p.id, p]));
  let totalAmount = 0;
  let totalUnits = 0;
  let activeSlotCount = 0;
  const items = [];

  for (const slot of (slots || [])) {
    if (!slot || !slot.productId) continue;
    activeSlotCount += 1;
    const prod = productMap.get(slot.productId);
    if (!prod) continue;

    const qty = Math.max(0, Math.floor(Number(slot.qty) || 0));
    const price = Number(prod.price) || 0;
    const lineTotal = qty * price;
    totalAmount += lineTotal;
    totalUnits += qty;

    if (qty >= 1) {
      const hasExactCost =
        prod.costPrice !== undefined &&
        prod.costPrice !== null &&
        !isNaN(Number(prod.costPrice)) &&
        Number(prod.costPrice) >= 0;

      items.push({
        slotNumber: slot.slotNumber,
        productId: prod.id,
        productName: prod.name,
        emoji: prod.emoji || '📦',
        unit: prod.unit || 'dona',
        qty,
        price,
        total: lineTotal,
        costPrice: hasExactCost ? Number(prod.costPrice) : null,
        costStatus: hasExactCost ? 'exact' : 'unknown'
      });
    }
  }

  return {
    items,
    activeSlotCount,
    validItemCount: items.length,
    totalUnits,
    totalAmount,
    canSubmit: items.length > 0 && totalUnits >= 1
  };
}

/**
 * Savdo tasdiqlanishidan oldin slotlar yoki yakka mahsulotni ombor qoldig'iga nisbatan tekshiradi.
 * Muvaffaqiyatli bo'lsa { ok: true, items, totalAmount, totalUnits, paymentType },
 * aks holda { ok: false, error } qaytaradi.
 */
export function validateAndBuildQuickSale({
  isSlotsExpanded,
  selectedProduct,
  saleQty,
  slots,
  products = [],
  paymentType = 'Naqd',
  sellerName = 'Foydalanuvchi'
}) {
  const normalizedPayment = ALLOWED_QUICK_SALE_PAYMENT_TYPES.includes(paymentType)
    ? paymentType
    : 'Naqd';

  const productMap = new Map((products || []).map(p => [p.id, p]));

  let candidateItems = [];

  if (!isSlotsExpanded) {
    if (!selectedProduct) {
      return { ok: false, error: 'Iltimos, avval mahsulotni tanlang.' };
    }
    const prod = productMap.get(selectedProduct);
    if (!prod) {
      return { ok: false, error: 'Tanlangan mahsulot omborda topilmadi.' };
    }
    const qty = Math.floor(Number(saleQty) || 0);
    if (qty < 1) {
      return { ok: false, error: 'Mahsulot miqdori kamida 1 bo‘lishi kerak.' };
    }
    const stock = Math.max(0, Math.floor(Number(prod.stock) || 0));
    if (qty > stock) {
      return { ok: false, error: `"${prod.name}" uchun omborda yetarli qoldiq yo‘q (mavjud: ${stock}).` };
    }
    const hasExactCost =
      prod.costPrice !== undefined &&
      prod.costPrice !== null &&
      !isNaN(Number(prod.costPrice)) &&
      Number(prod.costPrice) >= 0;

    candidateItems = [{
      slotNumber: 1,
      productId: prod.id,
      productName: prod.name,
      emoji: prod.emoji || '📦',
      unit: prod.unit || 'dona',
      qty,
      price: Number(prod.price) || 0,
      total: qty * (Number(prod.price) || 0),
      costPrice: hasExactCost ? Number(prod.costPrice) : null,
      costStatus: hasExactCost ? 'exact' : 'unknown'
    }];
  } else {
    const summary = calculateSlotsSummary(slots, products);
    if (!summary.canSubmit || summary.items.length === 0) {
      return { ok: false, error: 'Savdoni tasdiqlash uchun kamida bitta mahsulot va 1 yoki undan ko‘p miqdor kiriting.' };
    }
    candidateItems = summary.items;
  }

  // Har bir noyob productId bo'yicha jami so'ralgan miqdorni ombor qoldig'i bilan solishtirish
  const requestedByProduct = new Map();
  for (const item of candidateItems) {
    if (item.qty < 1) {
      return { ok: false, error: `"${item.productName}" miqdori kamida 1 bo‘lishi kerak.` };
    }
    requestedByProduct.set(item.productId, (requestedByProduct.get(item.productId) || 0) + item.qty);
  }

  for (const [productId, totalReqQty] of requestedByProduct.entries()) {
    const prod = productMap.get(productId);
    if (!prod) {
      return { ok: false, error: 'Mahsulot omborda topilmadi.' };
    }
    const availableStock = Math.max(0, Math.floor(Number(prod.stock) || 0));
    if (totalReqQty > availableStock) {
      return {
        ok: false,
        error: `"${prod.name}" bo‘yicha jami miqdor (${totalReqQty}) ombor qoldig‘idan (${availableStock}) oshib ketdi.`
      };
    }
  }

  const totalAmount = candidateItems.reduce((sum, it) => sum + it.total, 0);
  const totalUnits = candidateItems.reduce((sum, it) => sum + it.qty, 0);

  return {
    ok: true,
    payload: {
      items: candidateItems,
      total: totalAmount,
      qty: totalUnits,
      paymentType: normalizedPayment,
      seller: sellerName
    }
  };
}
