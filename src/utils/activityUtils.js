// src/utils/activityUtils.js
// Savatchi — Yagona Faoliyat Tarixi (Audit Log) formatlash, diff, snapshot va filtrlash utilitlari

import { calculateProductDiscountPricing, normalizeDiscountPercent } from './discountUtils.js';
import {
  isGramUnit,
  resolveProductUnitWeightGrams,
  formatGramUnitDualQty,
  formatDecimalCommaUZ
} from './weightUtils.js';

const MONTHS_UZ = [
  'yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun',
  'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'
];

const SENSITIVE_KEY_RE = /(password|pass|pin|token|secret|apikey|api_key|jwt|session|auth_code|refresh|private_key)/i;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function normalizePaymentMethodLabel(paymentType) {
  const raw = String(paymentType || '').trim();
  if (!raw) return '';
  if (
    raw === "Bank o'tkazmasi" ||
    raw === 'Bank o‘tkazmasi' ||
    raw === 'Pul o‘tkazmasi' ||
    raw === "Pul o'tkazmasi"
  ) {
    return "Pul o'tkazmasi";
  }
  return raw;
}

function formatSpaceGroupedInt(n) {
  const rounded = Math.round(Number(n) || 0);
  const sign = rounded < 0 ? '-' : '';
  const digits = String(Math.abs(rounded));
  return sign + digits.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

export function formatMoneyUZS(val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return '0 so‘m';
  return `${formatSpaceGroupedInt(n)} so‘m`;
}

export function formatNumberUZS(val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return '0';
  if (Number.isInteger(n)) return formatSpaceGroupedInt(n);
  const fixed = Number(n.toFixed(3));
  const sign = fixed < 0 ? '-' : '';
  const absStr = String(Math.abs(fixed));
  const [intPart, decPart] = absStr.split('.');
  const groupedInt = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return decPart ? `${sign}${groupedInt}.${decPart}` : `${sign}${groupedInt}`;
}

export function getTashkentDateTimeParts(dateInput = new Date()) {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  const safeDate = Number.isNaN(d.getTime()) ? new Date() : d;

  let isoDate = '';
  let hhmm = '';
  let hhmmss = '';

  try {
    isoDate = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Tashkent',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(safeDate);
    hhmmss = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Tashkent',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false
    }).format(safeDate);
    hhmm = hhmmss.slice(0, 5);
  } catch (e) {
    const h = String(safeDate.getHours()).padStart(2, '0');
    const m = String(safeDate.getMinutes()).padStart(2, '0');
    const s = String(safeDate.getSeconds()).padStart(2, '0');
    const yyyy = safeDate.getFullYear();
    const mm = String(safeDate.getMonth() + 1).padStart(2, '0');
    const dd = String(safeDate.getDate()).padStart(2, '0');
    isoDate = `${yyyy}-${mm}-${dd}`;
    hhmm = `${h}:${m}`;
    hhmmss = `${h}:${m}:${s}`;
  }

  const parts = isoDate.split('-');
  const dayNum = Number(parts[2]) || safeDate.getDate();
  const monthIdx = Math.max(0, Math.min(11, (Number(parts[1]) || 1) - 1));
  const yearNum = Number(parts[0]) || safeDate.getFullYear();

  return {
    isoDate,
    dateDisplay: `${dayNum}-${MONTHS_UZ[monthIdx]} ${yearNum}`,
    time: hhmm,
    exactTime: hhmmss,
    timestamp: safeDate.getTime()
  };
}

/**
 * Foydalanuvchi rolini odam o'qiy oladigan ko'rinishga keltiradi: "Egasi" yoki "Xodim" (+ aniq lavozim bo'lsa).
 */
export function resolveActorRole({ isOwner = false, isEmployee = false, rawRole = '', employeeRole = '' } = {}) {
  const roleStr = String(rawRole || '').trim();
  const empRoleStr = String(employeeRole || '').trim();
  const lower = roleStr.toLowerCase();

  if (
    isEmployee ||
    lower === 'xodim' ||
    (empRoleStr && !isOwner)
  ) {
    const detailRole = empRoleStr && empRoleStr !== 'Xodim' ? empRoleStr : (roleStr && roleStr !== 'Xodim' ? roleStr : '');
    return {
      actorRoleType: 'Xodim',
      actorRole: detailRole ? `Xodim (${detailRole})` : 'Xodim'
    };
  }

  if (
    isOwner ||
    lower.includes('egasi') ||
    lower === 'admin'
  ) {
    return {
      actorRoleType: 'Egasi',
      actorRole: 'Egasi'
    };
  }

  if (lower.includes('xaridor') || lower.includes('mijoz')) {
    return {
      actorRoleType: 'Mijoz',
      actorRole: 'Onlayn xaridor'
    };
  }

  return {
    actorRoleType: 'Egasi',
    actorRole: roleStr || 'Egasi'
  };
}

/**
 * Maxfiy maydonlar va UUID larni snapshot ichidan xavfsiz tozalaydi.
 */
export function sanitizeSnapshotValue(value, depth = 0) {
  if (value === null || value === undefined || depth > 4) return value ?? null;
  if (typeof value === 'string') {
    if (UUID_RE.test(value.trim())) return undefined;
    return value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) {
    return value
      .slice(0, 50)
      .map((item) => sanitizeSnapshotValue(item, depth + 1))
      .filter((v) => v !== undefined);
  }
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (SENSITIVE_KEY_RE.test(k)) continue;
      if (k === 'userId' || k === 'ownerId' || k === 'accountId' || k === 'sellerId' || k === 'createdById' || k === 'collectedById') {
        continue;
      }
      const cleaned = sanitizeSnapshotValue(v, depth + 1);
      if (cleaned !== undefined) {
        out[k] = cleaned;
      }
    }
    return out;
  }
  return null;
}

/**
 * Standart tuzilgan faoliyat yozuvi ob'ektini yaratadi (eski maydonlarni 100% saqlagan holda).
 */
export function buildStructuredActivity({
  id = null,
  storeId = null,
  storeName = '',
  userId = null,
  user = 'Foydalanuvchi',
  actorRole = 'Egasi',
  actorRoleType = 'Egasi',
  bg = 'bg-blue-500',
  category = 'Umumiy',
  actionType = 'update',
  action = 'Amal bajarildi',
  detail = '',
  entityType = null,
  entityId = null,
  entityName = '',
  status = 'Bajarildi',
  before = null,
  after = null,
  changes = null,
  items = null,
  totals = null,
  paymentType = null,
  reason = null,
  now = new Date()
} = {}) {
  const dt = getTashkentDateTimeParts(now);
  const cleanUser = String(user || 'Foydalanuvchi').trim() || 'Foydalanuvchi';
  const normalizedPay = paymentType ? normalizePaymentMethodLabel(paymentType) : null;
  const cleanChanges = Array.isArray(changes)
    ? changes.filter(Boolean).map((c) => ({
      field: c.field || '',
      label: c.label || c.field || '',
      before: c.before ?? null,
      after: c.after ?? null,
      ...(c.diff !== undefined && c.diff !== null ? { diff: c.diff } : {})
    }))
    : null;
  const cleanItems = Array.isArray(items)
    ? items.slice(0, 50).map((it) => sanitizeSnapshotValue(it))
    : null;
  const cleanBefore = before ? sanitizeSnapshotValue(before) : null;
  const cleanAfter = after ? sanitizeSnapshotValue(after) : null;
  const cleanTotals = totals ? sanitizeSnapshotValue(totals) : null;

  const meta = {
    storeName: storeName || '',
    actorRole: actorRole || actorRoleType || 'Egasi',
    actorRoleType: actorRoleType || 'Egasi',
    actionType: actionType || 'update',
    entityName: entityName || '',
    status: status || 'Bajarildi',
    isoDate: dt.isoDate,
    exactTime: dt.exactTime,
    ...(normalizedPay ? { paymentType: normalizedPay } : {}),
    ...(reason ? { reason: String(reason) } : {}),
    ...(cleanBefore ? { before: cleanBefore } : {}),
    ...(cleanAfter ? { after: cleanAfter } : {}),
    ...(cleanChanges && cleanChanges.length > 0 ? { changes: cleanChanges } : {}),
    ...(cleanItems && cleanItems.length > 0 ? { items: cleanItems } : {}),
    ...(cleanTotals ? { totals: cleanTotals } : {})
  };

  return {
    id: id || `act-${dt.timestamp}-${Math.floor(Math.random() * 100000).toString().padStart(5, '0')}`,
    storeId: storeId || null,
    storeName: storeName || '',
    userId: userId || null,
    user: cleanUser,
    actorRole: meta.actorRole,
    actorRoleType: meta.actorRoleType,
    initial: cleanUser.charAt(0).toUpperCase(),
    bg: bg || 'bg-blue-500',
    actionType: meta.actionType,
    action,
    detail,
    category,
    entityType: entityType || null,
    entityId: entityId ? String(entityId) : null,
    entityName: entityName || '',
    status: meta.status,
    time: dt.time,
    exactTime: dt.exactTime,
    date: dt.dateDisplay,
    isoDate: dt.isoDate,
    timestamp: dt.timestamp,
    ...(normalizedPay ? { paymentType: normalizedPay } : {}),
    ...(reason ? { reason: String(reason) } : {}),
    ...(cleanBefore ? { before: cleanBefore } : {}),
    ...(cleanAfter ? { after: cleanAfter } : {}),
    ...(cleanChanges && cleanChanges.length > 0 ? { changes: cleanChanges } : {}),
    ...(cleanItems && cleanItems.length > 0 ? { items: cleanItems } : {}),
    ...(cleanTotals ? { totals: cleanTotals } : {}),
    meta
  };
}

/**
 * Mahsulot tahrirlash / chegirma biriktirishda aniq maydon farqlarini tuzadi.
 */
export function buildProductDiffDetails(oldProd, newProd, reason = '') {
  const unit = newProd?.unit || oldProd?.unit || 'dona';
  const changes = [];
  const before = {};
  const after = {};

  if (oldProd.name !== newProd.name) {
    before.name = oldProd.name;
    after.name = newProd.name;
    changes.push({ field: 'name', label: 'Nomi', before: oldProd.name, after: newProd.name });
  }
  if (oldProd.category !== newProd.category) {
    before.category = oldProd.category || 'Umumiy';
    after.category = newProd.category || 'Umumiy';
    changes.push({ field: 'category', label: 'Kategoriya', before: before.category, after: after.category });
  }
  if (oldProd.unit !== newProd.unit) {
    before.unit = oldProd.unit || 'dona';
    after.unit = newProd.unit || 'dona';
    changes.push({ field: 'unit', label: "O‘lchov birligi", before: before.unit, after: after.unit });
  }

  const isGramOld = isGramUnit(oldProd.unit);
  const isGramNew = isGramUnit(newProd.unit);
  const oldUnitWeight = isGramOld ? resolveProductUnitWeightGrams(oldProd) : null;
  const newUnitWeight = isGramNew ? resolveProductUnitWeightGrams(newProd) : null;
  if (oldUnitWeight !== newUnitWeight && (isGramOld || isGramNew)) {
    before.unitWeightGrams = oldUnitWeight;
    after.unitWeightGrams = newUnitWeight;
    changes.push({
      field: 'unitWeightGrams',
      label: '1 dona og‘irligi (gramm)',
      before: oldUnitWeight ? `${formatDecimalCommaUZ(oldUnitWeight, 3)} gramm` : '—',
      after: newUnitWeight ? `${formatDecimalCommaUZ(newUnitWeight, 3)} gramm` : '—'
    });
  }

  const oldPrice = Number(oldProd.price) || 0;
  const newPrice = Number(newProd.price) || 0;
  if (oldPrice !== newPrice) {
    const diff = newPrice - oldPrice;
    before.price = oldPrice;
    after.price = newPrice;
    changes.push({
      field: 'price',
      label: 'Sotish narxi',
      before: formatMoneyUZS(oldPrice),
      after: formatMoneyUZS(newPrice),
      diff: `${diff > 0 ? '+' : '−'}${formatMoneyUZS(Math.abs(diff))}`
    });
  }

  const oldCost = Number(oldProd.costPrice) || 0;
  const newCost = Number(newProd.costPrice) || 0;
  if (oldCost !== newCost) {
    const diff = newCost - oldCost;
    before.costPrice = oldCost;
    after.costPrice = newCost;
    changes.push({
      field: 'costPrice',
      label: 'Tannarx',
      before: formatMoneyUZS(oldCost),
      after: formatMoneyUZS(newCost),
      diff: `${diff > 0 ? '+' : '−'}${formatMoneyUZS(Math.abs(diff))}`
    });
  }

  const oldStock = Number(oldProd.stock) || 0;
  const newStock = Number(newProd.stock) || 0;
  if (oldStock !== newStock) {
    const diff = Number((newStock - oldStock).toFixed(3));
    before.stock = oldStock;
    after.stock = newStock;
    const oldStockDisplay = isGramOld
      ? formatGramUnitDualQty(oldStock, oldStock * oldUnitWeight)
      : `${formatNumberUZS(oldStock)} ${oldProd.unit || unit}`;
    const newStockDisplay = isGramNew
      ? formatGramUnitDualQty(newStock, newStock * newUnitWeight)
      : `${formatNumberUZS(newStock)} ${newProd.unit || unit}`;
    const diffStockDisplay = isGramNew
      ? `${diff > 0 ? '+' : '−'}${formatGramUnitDualQty(Math.abs(diff), Math.abs(diff) * newUnitWeight)}`
      : `${diff > 0 ? '+' : '−'}${formatNumberUZS(Math.abs(diff))} ${unit}`;
    changes.push({
      field: 'stock',
      label: 'Ombor qoldig‘i',
      before: oldStockDisplay,
      after: newStockDisplay,
      diff: diffStockDisplay
    });
  }

  const oldLow = oldProd.lowStockThreshold ?? oldProd.minStock;
  const newLow = newProd.lowStockThreshold ?? newProd.minStock;
  if (oldLow !== undefined && newLow !== undefined && Number(oldLow) !== Number(newLow)) {
    before.lowStockThreshold = Number(oldLow);
    after.lowStockThreshold = Number(newLow);
    changes.push({
      field: 'lowStockThreshold',
      label: 'Miqdor hisobi ("Kam" chegarasi)',
      before: isGramOld ? formatGramUnitDualQty(oldLow, Number(oldLow) * oldUnitWeight) : `${formatNumberUZS(oldLow)} ${unit}`,
      after: isGramNew ? formatGramUnitDualQty(newLow, Number(newLow) * newUnitWeight) : `${formatNumberUZS(newLow)} ${unit}`
    });
  }

  const oldSuff = oldProd.sufficientStockThreshold;
  const newSuff = newProd.sufficientStockThreshold;
  if (oldSuff !== undefined && newSuff !== undefined && Number(oldSuff) !== Number(newSuff)) {
    before.sufficientStockThreshold = Number(oldSuff);
    after.sufficientStockThreshold = Number(newSuff);
    changes.push({
      field: 'sufficientStockThreshold',
      label: 'Miqdor hisobi ("Yetarli" chegarasi)',
      before: isGramOld ? formatGramUnitDualQty(oldSuff, Number(oldSuff) * oldUnitWeight) : `${formatNumberUZS(oldSuff)} ${unit}`,
      after: isGramNew ? formatGramUnitDualQty(newSuff, Number(newSuff) * newUnitWeight) : `${formatNumberUZS(newSuff)} ${unit}`
    });
  }

  const oldDisc = normalizeDiscountPercent(oldProd.discountPercent);
  const newDisc = normalizeDiscountPercent(newProd.discountPercent);
  if (oldDisc !== newDisc) {
    const oldPricing = calculateProductDiscountPricing(oldPrice, oldDisc);
    const newPricing = calculateProductDiscountPricing(newPrice, newDisc);
    before.discountPercent = oldDisc;
    before.effectivePrice = oldPricing.discountedPrice;
    after.discountPercent = newDisc;
    after.effectivePrice = newPricing.discountedPrice;
    changes.push({
      field: 'discountPercent',
      label: 'Chegirma foizi',
      before: `${oldDisc}% (${formatMoneyUZS(oldPricing.discountedPrice)})`,
      after: `${newDisc}% (${formatMoneyUZS(newPricing.discountedPrice)})`
    });
  }

  const isPureDiscountChange =
    changes.length === 1 && changes[0].field === 'discountPercent';

  let category = 'Ombor';
  let actionType = 'update';
  let action = `Mahsulot tahrirlandi: ${newProd.name}`;

  if (isPureDiscountChange) {
    category = 'Chegirma';
    actionType = 'discount';
    if (newDisc === 0) {
      action = `Chegirma olib tashlandi: ${newProd.name}`;
    } else if (oldDisc === 0) {
      action = `Chegirma biriktirildi: ${newProd.name} (−${newDisc}%)`;
    } else {
      action = `Chegirma o‘zgartirildi: ${newProd.name} (−${oldDisc}% → −${newDisc}%)`;
    }
  } else if (changes.length === 1 && changes[0].field === 'price') {
    action = `Mahsulot narxi o‘zgartirildi: ${newProd.name}`;
  } else if (changes.length === 1 && changes[0].field === 'costPrice') {
    action = `Tannarx o‘zgartirildi: ${newProd.name}`;
  } else if (changes.length === 1 && changes[0].field === 'stock') {
    actionType = 'stock';
    action = newStock >= oldStock
      ? `Ombor qoldig‘i oshirildi: ${newProd.name}`
      : `Ombor qoldig‘i kamaytirildi: ${newProd.name}`;
  } else if (
    changes.length > 0 &&
    changes.every((c) => c.field === 'lowStockThreshold' || c.field === 'sufficientStockThreshold')
  ) {
    action = `Miqdor hisobi chegaralari o‘zgartirildi: ${newProd.name}`;
  }

  const detail = changes.length > 0
    ? changes
      .map((c) => `${c.label}: ${c.before} → ${c.after}${c.diff ? ` (${c.diff})` : ''}`)
      .join(' | ')
    : 'Ma’lumotlar o‘zgarishsiz saqlandi';

  return {
    category,
    actionType,
    action,
    detail,
    before,
    after,
    changes,
    reason: reason || ''
  };
}

/**
 * Savdo uchun batafsil mahsulotlar ro'yxati, summalar va tavsifni shakllantiradi.
 */
export function buildSaleActivitySummary(sale, stockChanges = []) {
  const items = Array.isArray(sale.items) && sale.items.length > 0
    ? sale.items
    : [{
      productName: sale.product,
      qty: sale.qty,
      unit: sale.unit || 'dona',
      price: sale.price,
      total: sale.total,
      ...(sale.isWeighted ? {
        isWeighted: true,
        weightGrams: sale.weightGrams,
        pricePerKg: sale.pricePerKg
      } : {}),
      ...(sale.isGramUnitSale ? {
        isGramUnitSale: true,
        soldGrams: sale.soldGrams,
        unitWeightGrams: sale.unitWeightGrams,
        unitStandardPrice: sale.unitStandardPrice
      } : {}),
      ...(Number(sale.discountPercent) > 0 ? {
        discountPercent: sale.discountPercent,
        originalPrice: sale.originalPrice,
        discountedPrice: sale.discountedPrice
      } : {})
    }];

  const formattedItems = items.map((it) => {
    const isBonus = it.isBonus === true;
    const isWeighted = it.isWeighted === true;
    const discPct = normalizeDiscountPercent(it.discountPercent);
    const unitLabel = String(it.unit || 'dona').trim() || 'dona';
    const isGramUnitSale = !isWeighted && (it.isGramUnitSale === true || isGramUnit(unitLabel));
    const grams = isWeighted ? (Number(it.weightGrams) || Math.round((Number(it.qty) || 0) * 1000)) : null;
    const unitWeightGrams = isGramUnitSale ? resolveProductUnitWeightGrams(it.unitWeightGrams) : null;
    const soldGrams = isGramUnitSale
      ? (it.soldGrams !== undefined && it.soldGrams !== null
        ? (Number(it.soldGrams) || 0)
        : Math.round((Number(it.qty) || 0) * unitWeightGrams * 100) / 100)
      : null;

    return {
      name: it.productName || it.product || 'Mahsulot',
      qty: Number(it.qty) || 0,
      unit: unitLabel,
      isBonus,
      ...(isWeighted ? {
        isWeighted: true,
        weightGrams: grams,
        pricePerKg: isBonus ? 0 : (Number(it.pricePerKg) || 0)
      } : {}),
      ...(isGramUnitSale ? {
        isGramUnitSale: true,
        soldGrams,
        unitWeightGrams,
        unitStandardPrice: isBonus ? 0 : (Number(it.unitStandardPrice ?? it.price) || 0)
      } : {}),
      price: isBonus ? 0 : (Number(it.price) || 0),
      ...(discPct > 0 && !isBonus ? {
        discountPercent: discPct,
        originalPrice: Number(it.originalPrice) || Number(it.price) || 0,
        discountedPrice: Number(it.discountedPrice ?? it.price) || 0
      } : {}),
      total: isBonus ? 0 : (Number(it.total) || 0)
    };
  });

  const payLabel = normalizePaymentMethodLabel(sale.paymentType || 'Naqd');
  const autoTotal = Number(sale.autoTotal ?? sale.total ?? 0);
  const hasAgreed = sale.agreedTotal !== undefined && sale.agreedTotal !== null && Number.isFinite(Number(sale.agreedTotal));
  const finalTotal = Number(sale.total) || 0;

  const itemDescriptions = formattedItems.map((it) => {
    if (it.isBonus) {
      if (it.isGramUnitSale) {
        return `${it.name} (${formatGramUnitDualQty(it.qty, it.soldGrams)} BONUS — 0 so‘m)`;
      }
      return `${it.name} (${formatNumberUZS(it.qty)} ${it.unit} BONUS — 0 so‘m)`;
    }
    if (it.isWeighted) {
      const discText = it.discountPercent ? `, −${it.discountPercent}% chegirma` : '';
      return `${it.name} (${it.weightGrams} gramm / 1 kg: ${formatMoneyUZS(it.pricePerKg)}${discText} = ${formatMoneyUZS(it.total)})`;
    }
    if (it.isGramUnitSale) {
      const discText = it.discountPercent ? `, −${it.discountPercent}% chegirma` : '';
      return `${it.name} (${formatGramUnitDualQty(it.qty, it.soldGrams)} • 1 dona = ${formatDecimalCommaUZ(it.unitWeightGrams, 3)} gramm: ${formatMoneyUZS(it.unitStandardPrice)}${discText} = ${formatMoneyUZS(it.total)})`;
    }
    const discText = it.discountPercent
      ? ` (−${it.discountPercent}%, ${formatMoneyUZS(it.originalPrice)} → ${formatMoneyUZS(it.discountedPrice)})`
      : '';
    return `${it.name} × ${formatNumberUZS(it.qty)} ${it.unit}${discText} = ${formatMoneyUZS(it.total)}`;
  });

  const parts = [
    itemDescriptions.join(', '),
    hasAgreed
      ? `Avtomatik: ${formatMoneyUZS(autoTotal)} | Kelishilgan: ${formatMoneyUZS(sale.agreedTotal)} | Yakuniy: ${formatMoneyUZS(finalTotal)}`
      : `Jami: ${formatMoneyUZS(finalTotal)}`,
    `To‘lov: ${payLabel}`
  ];

  const stockChangesList = Array.isArray(stockChanges) ? stockChanges : [];

  return {
    detail: parts.join(' • '),
    items: formattedItems,
    paymentType: payLabel,
    totals: {
      autoTotal,
      ...(hasAgreed ? { agreedTotal: Number(sale.agreedTotal) } : {}),
      finalTotal
    },
    changes: stockChangesList.map((sc) => {
      const isGram = isGramUnit(sc.unit);
      const unitW = isGram ? resolveProductUnitWeightGrams(sc.unitWeightGrams) : null;
      const diffAbs = Math.abs((sc.oldStock || 0) - (sc.newStock || 0));
      return {
        field: 'stock',
        label: `Zaxira (${sc.name})`,
        before: isGram ? formatGramUnitDualQty(sc.oldStock, (sc.oldStock || 0) * unitW) : `${formatNumberUZS(sc.oldStock)} ${sc.unit || 'dona'}`,
        after: isGram ? formatGramUnitDualQty(sc.newStock, (sc.newStock || 0) * unitW) : `${formatNumberUZS(sc.newStock)} ${sc.unit || 'dona'}`,
        diff: isGram ? `−${formatGramUnitDualQty(diffAbs, diffAbs * unitW)}` : `−${formatNumberUZS(diffAbs)} ${sc.unit || 'dona'}`
      };
    })
  };
}

/**
 * Legacy va yangi loglarni ko'rsatish uchun xavfsiz normallashtirish.
 * Eski loglarda yo'q ma'lumotlarni taxmin bilan to'ldirmaydi!
 */
export function normalizeActivityRecord(act) {
  if (!act || typeof act !== 'object') return null;
  const meta = (act.meta && typeof act.meta === 'object') ? act.meta : {};

  let isoDate = act.isoDate || meta.isoDate || '';
  if (!isoDate && act.timestamp) {
    isoDate = getTashkentDateTimeParts(Number(act.timestamp)).isoDate;
  }

  const rawPay = act.paymentType || meta.paymentType || null;
  const paymentType = rawPay ? normalizePaymentMethodLabel(rawPay) : null;
  const rawDetail = String(act.detail || '');
  const normalizedDetail = rawDetail.replace(/Bank o['‘]tkazmasi/g, "Pul o'tkazmasi");

  return {
    ...act,
    user: act.user || 'Foydalanuvchi',
    actorRole: act.actorRole || meta.actorRole || null,
    actorRoleType: act.actorRoleType || meta.actorRoleType || null,
    storeId: act.storeId || meta.storeId || null,
    storeName: act.storeName || meta.storeName || '',
    actionType: act.actionType || meta.actionType || null,
    entityType: act.entityType || meta.entityType || null,
    entityId: act.entityId || null,
    entityName: act.entityName || meta.entityName || '',
    status: act.status || meta.status || null,
    detail: normalizedDetail,
    exactTime: act.exactTime || meta.exactTime || act.time || '',
    isoDate,
    paymentType,
    reason: act.reason || meta.reason || null,
    before: act.before || meta.before || null,
    after: act.after || meta.after || null,
    changes: Array.isArray(act.changes) ? act.changes : (Array.isArray(meta.changes) ? meta.changes : null),
    items: Array.isArray(act.items) ? act.items : (Array.isArray(meta.items) ? meta.items : null),
    totals: act.totals || meta.totals || null,
    meta
  };
}

/**
 * Faoliyat tarixi ro'yxatini foydalanuvchi, bo'lim, amal turi, do'kon, sana oralig'i va qidiruv matni bo'yicha filtrlaydi.
 */
export function filterActivitiesList(activities = [], {
  searchQuery = '',
  selectedUser = 'all',
  selectedCategory = 'all',
  selectedActionType = 'all',
  selectedStoreId = 'all',
  dateFrom = '',
  dateTo = ''
} = {}) {
  const q = String(searchQuery || '').trim().toLowerCase();

  return (Array.isArray(activities) ? activities : []).filter((rawAct) => {
    const act = normalizeActivityRecord(rawAct);
    if (!act) return false;

    if (selectedStoreId && selectedStoreId !== 'all' && act.storeId && act.storeId !== selectedStoreId) {
      return false;
    }

    if (selectedUser && selectedUser !== 'all') {
      const u = String(act.user || '');
      if (u !== selectedUser && !u.startsWith(selectedUser)) {
        return false;
      }
    }

    if (selectedCategory && selectedCategory !== 'all' && act.category !== selectedCategory) {
      return false;
    }

    if (selectedActionType && selectedActionType !== 'all' && act.actionType !== selectedActionType) {
      return false;
    }

    if (dateFrom && act.isoDate && act.isoDate < dateFrom) {
      return false;
    }
    if (dateTo && act.isoDate && act.isoDate > dateTo) {
      return false;
    }

    if (q) {
      const haystacks = [
        act.action,
        act.detail,
        act.user,
        act.actorRole,
        act.entityName,
        act.storeName,
        act.category,
        act.paymentType,
        act.status,
        act.reason
      ];
      if (Array.isArray(act.items)) {
        act.items.forEach((it) => {
          if (it?.name) haystacks.push(it.name);
        });
      }
      if (Array.isArray(act.changes)) {
        act.changes.forEach((c) => {
          if (c?.label) haystacks.push(c.label);
          if (c?.before !== undefined) haystacks.push(String(c.before));
          if (c?.after !== undefined) haystacks.push(String(c.after));
        });
      }
      const matched = haystacks.some((val) => val && String(val).toLowerCase().includes(q));
      if (!matched) return false;
    }

    return true;
  });
}
