// src/utils/orderStatusUtils.js
// Savatchi — Buyurtma holatlarini yagona canonical qiymatga keltirish yordamchisi.
// Turli apostrof (', ’, ‘, ʻ, `) va eski/tizim statuslarini birxillashtiradi.

export const ORDER_STATUS = Object.freeze({
  ON_THE_WAY: 'Hali yo‘lda',
  DELIVERED: 'Yetkazildi',
  CANCELLED: 'Bekor qilindi',
  ACCEPTED: 'Qabul qilindi'
});

const DB_SYSTEM_ORDER_CODES = Object.freeze({
  pending: 'pending',
  processing: 'processing',
  completed: 'completed',
  cancelled: 'cancelled'
});

function unifyApostrophesAndTrim(value) {
  return String(value || '')
    .trim()
    .replace(/[\u2018\u2019\u02BB\u02BC\u2032`]/g, "'");
}

/**
 * Buyurtma statusini UI va hisoblagichlar uchun yagona canonical qiymatga keltiradi.
 */
export function normalizeOrderStatus(status) {
  if (!status || typeof status !== 'string') {
    return ORDER_STATUS.ON_THE_WAY;
  }
  const unified = unifyApostrophesAndTrim(status).toLowerCase();
  if (!unified) return ORDER_STATUS.ON_THE_WAY;

  if (
    unified === "hali yo'lda" ||
    unified === 'hali yolda' ||
    unified === 'pending' ||
    unified === 'processing' ||
    unified === 'jarayonda' ||
    unified === "kuryer yo'lda" ||
    unified === 'kuryer yolda'
  ) {
    return ORDER_STATUS.ON_THE_WAY;
  }

  if (unified === 'yetkazildi' || unified === 'completed' || unified === 'delivered') {
    return ORDER_STATUS.DELIVERED;
  }

  if (
    unified === 'bekor qilindi' ||
    unified === 'bekor qilingan' ||
    unified === 'cancelled' ||
    unified === 'canceled'
  ) {
    return ORDER_STATUS.CANCELLED;
  }

  if (unified === 'qabul qilindi' || unified === 'accepted') {
    return ORDER_STATUS.ACCEPTED;
  }

  return status.trim();
}

/**
 * Buyurtma holati DB ga yozish uchun (apostrof variantlarini canonical 'Hali yo‘lda' ga o'giradi,
 * lekin eski tizim kodlari ('pending' va h.k.) bilan moslikni saqlaydi).
 */
export function toDBOrderStatus(status) {
  if (!status || typeof status !== 'string') return 'pending';
  const trimmed = status.trim();
  const lower = trimmed.toLowerCase();
  if (DB_SYSTEM_ORDER_CODES[lower]) {
    return DB_SYSTEM_ORDER_CODES[lower];
  }
  const canonical = normalizeOrderStatus(trimmed);
  if (
    canonical === ORDER_STATUS.ON_THE_WAY ||
    canonical === ORDER_STATUS.DELIVERED ||
    canonical === ORDER_STATUS.CANCELLED ||
    canonical === ORDER_STATUS.ACCEPTED
  ) {
    return canonical;
  }
  return 'pending';
}

export function fromDBOrderStatus(status) {
  return normalizeOrderStatus(status);
}

export function isOrderOnTheWay(status) {
  return normalizeOrderStatus(status) === ORDER_STATUS.ON_THE_WAY;
}

export function isOrderDelivered(status) {
  return normalizeOrderStatus(status) === ORDER_STATUS.DELIVERED;
}

export function isOrderCancelled(status) {
  return normalizeOrderStatus(status) === ORDER_STATUS.CANCELLED;
}
