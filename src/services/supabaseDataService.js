// src/services/supabaseDataService.js
// Savatchi — Supabase Cloud Data Service (Enterprise Grade)
// Owner va Employee bitta store_id doirasida umumiy ma'lumotlar bilan ishlaydi.
// Dual-write: Tezkor UI + Supabase Cloud doimiylik.
// QOIDALAR:
// 1. localStorage HECH QACHON o'chirilmaydi yoki tozalanmaydi.
// 2. Barcha operatsiyalar idempotent va xavfsiz.
// 3. Demo IDlar (usr-101) UUID emas — safeUUID orqali NULL qilinadi.
// 4. Xatolar yashirilmaydi: xato bo'lsa xabar bildiriladi, lokal ma'lumot saqlanadi.

import { supabase, isSupabaseConfigured } from '../lib/supabase.js';
import { normalizeDiscountPercent } from '../utils/discountUtils.js';
import { resolveProductStatus } from '../utils/stockThresholdUtils.js';
import { toDBOrderStatus, fromDBOrderStatus } from '../utils/orderStatusUtils.js';
import {
  isGramUnit,
  resolveProductUnitWeightGrams
} from '../utils/weightUtils.js';
import {
  isTransientNetworkError,
  normalizePostgrestError
} from '../utils/cloudErrorUtils.js';

// ═══════════════════════════════════════════════════════════════════
// UUID VA XAVFSIZLIK YORDAMCHILARI
// ═══════════════════════════════════════════════════════════════════
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUUID = (id) => typeof id === 'string' && UUID_RE.test(id);
export const safeUUID = (id) => isUUID(id) ? id : null;
export function generateUUIDv4() {
  try {
    if (typeof globalThis !== 'undefined' && globalThis.crypto) {
      if (typeof globalThis.crypto.randomUUID === 'function') {
        return globalThis.crypto.randomUUID();
      }
      if (typeof globalThis.crypto.getRandomValues === 'function') {
        const bytes = new Uint8Array(16);
        globalThis.crypto.getRandomValues(bytes);
        bytes[6] = (bytes[6] & 0x0f) | 0x40;
        bytes[8] = (bytes[8] & 0x3f) | 0x80;
        const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
        return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
      }
    }
  } catch (e) { }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.random() * 16 | 0;
    const v = c === 'x' ? r : (r & 0x3 | 0x8);
    return v.toString(16);
  });
}

const _missingRpcSet = new Set();

export function isMissingRpcError(err) {
  if (!err) return false;
  const code = String(err.code || '').toUpperCase();
  const msg = String(err.message || err.details || err || '').toLowerCase();
  return (
    code === 'PGRST202' ||
    code === '42883' ||
    msg.includes('could not find the function') ||
    (msg.includes('function') && msg.includes('does not exist'))
  );
}

export async function callRpcWithFallback(rpcName, rpcArgs, fallbackFn) {
  checkReady();
  if (!_missingRpcSet.has(rpcName)) {
    const { data, error, status, statusText } = await supabase.rpc(rpcName, rpcArgs);
    if (!error) return { mode: 'rpc', data };
    const normalizedError = normalizePostgrestError(error, status, statusText);
    if (!isMissingRpcError(normalizedError)) {
      throw normalizedError;
    }
    _missingRpcSet.add(rpcName);
  }
  const fallbackData = await fallbackFn();
  return { mode: 'fallback', data: fallbackData };
}

/** Supabase ulanishi va konfiguratsiyasini tekshirish */
function checkReady() {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('[supabaseDataService] Supabase konfiguratsiya qilinmagan.');
  }
}

/** Tizim xatoliklarini qayd etish va UI ga xabar berish */
export function notifySyncEvent(type, detail) {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    try {
      window.dispatchEvent(new CustomEvent('savatchi_cloud_event', {
        detail: { type, timestamp: Date.now(), ...detail }
      }));
    } catch (e) { }
  }
}

// ═══════════════════════════════════════════════════════════════════
// STATUS MAPPERLAR (UZBEK ↔ SYSTEM CODES)
// ═══════════════════════════════════════════════════════════════════

export const StatusMappers = {
  order: {
    toDB: (s) => toDBOrderStatus(s),
    fromDB: (s) => fromDBOrderStatus(s)
  },
  rental: {
    toDB: (s) => {
      if (!s) return 'active';
      const map = {
        'Faol': 'Faol',
        'Qaytarilgan': 'Qaytarilgan',
        'Muddati o‘tgan': 'Muddati o‘tgan',
        'Bekor qilingan': 'Bekor qilingan',
        'active': 'active',
        'completed': 'completed',
        'overdue': 'overdue',
        'cancelled': 'cancelled'
      };
      return map[s] || 'Faol';
    },
    fromDB: (s) => {
      const map = { 'active': 'Faol', 'completed': 'Qaytarilgan', 'overdue': 'Muddati o‘tgan', 'cancelled': 'Bekor qilingan' };
      return map[s] || s || 'Faol';
    }
  },
  installment: {
    toDB: (s) => {
      if (!s) return 'active';
      const map = {
        'Faol': 'Faol',
        'Tugallangan': 'Tugallangan',
        'Muddati o‘tgan': 'Muddati o‘tgan',
        'Bekor qilingan': 'Bekor qilingan',
        'active': 'active',
        'completed': 'completed',
        'overdue': 'overdue',
        'cancelled': 'cancelled'
      };
      return map[s] || 'active';
    },
    fromDB: (s) => {
      const map = { 'active': 'Faol', 'completed': 'Tugallangan', 'overdue': 'Muddati o‘tgan', 'cancelled': 'Bekor qilingan' };
      return map[s] || s || 'active';
    }
  }
};

// ═══════════════════════════════════════════════════════════════════
// FIELD MAPPING: camelCase (localStorage) ↔ snake_case (Supabase)
// ═══════════════════════════════════════════════════════════════════

// 1. PRODUCTS
const CORE_PRODUCT_KEYS = new Set([
  'id', 'storeId', 'store_id', 'name', 'category', 'unit', 'stock', 'price',
  'costPrice', 'cost_price', 'minStock', 'min_stock', 'status', 'emoji',
  'storeType', 'store_type', 'imageUrl', 'image_url', 'barcode', 'sku',
  'metadata', 'createdAt', 'created_at', 'updatedAt', 'updated_at'
]);

function extractProductMetadata(p) {
  const base = (p?.metadata && typeof p.metadata === 'object' && !Array.isArray(p.metadata))
    ? { ...p.metadata }
    : {};
  if (!p || typeof p !== 'object') return base;
  for (const [key, val] of Object.entries(p)) {
    if (CORE_PRODUCT_KEYS.has(key)) continue;
    if (key === 'discountPercent' && (!Number.isFinite(Number(val)) || Number(val) <= 0)) {
      delete base[key];
      continue;
    }
    if (val === undefined || val === null || val === '') {
      delete base[key];
      continue;
    }
    if (typeof val === 'function') continue;
    base[key] = val;
  }
  return base;
}

export function toDBProduct(p, storeId) {
  const stockNum = Number(p.stock) || 0;
  const priceNum = Math.max(0, Number(p.price) || 0);
  const costNum = p.costPrice !== undefined && p.costPrice !== null ? Math.max(0, Number(p.costPrice) || 0) : 0;
  const meta = extractProductMetadata(p);
  if (meta.lowStockThreshold !== undefined && Number.isFinite(Number(meta.lowStockThreshold))) {
    meta.lowStockThreshold = Math.max(0, Number(meta.lowStockThreshold));
  }
  if (meta.sufficientStockThreshold !== undefined && Number.isFinite(Number(meta.sufficientStockThreshold))) {
    meta.sufficientStockThreshold = Math.max(0, Number(meta.sufficientStockThreshold));
  }
  if (isGramUnit(p.unit)) {
    meta.unitWeightGrams = resolveProductUnitWeightGrams(meta.unitWeightGrams ?? p.unitWeightGrams);
    if (p.stockGrams !== undefined && p.stockGrams !== null && Number.isFinite(Number(p.stockGrams))) {
      meta.stockGrams = Math.max(0, Math.round(Number(p.stockGrams) * 1000) / 1000);
    }
  } else {
    delete meta.unitWeightGrams;
    delete meta.stockGrams;
  }
  const effectiveMinStock = meta.lowStockThreshold !== undefined
    ? meta.lowStockThreshold
    : (p.minStock !== undefined && p.minStock !== null ? Math.max(0, Number(p.minStock) || 0) : 5);
  const computedStatus = p.status || resolveProductStatus({ ...p, ...meta, stock: stockNum }, p.storeType || p.store_type || null);
  return {
    store_id: storeId,
    id: p.id,
    name: String(p.name || '').trim() || 'Mahsulot',
    category: p.category || 'Umumiy',
    unit: p.unit || 'dona',
    stock: stockNum,
    price: priceNum,
    cost_price: costNum,
    min_stock: effectiveMinStock,
    status: computedStatus,
    emoji: p.emoji || '📦',
    image_url: p.imageUrl || p.image || null,
    barcode: p.barcode || null,
    sku: p.sku || null,
    metadata: meta,
    store_type: p.storeType || null,
    updated_at: p.updatedAt || new Date().toISOString()
  };
}

export function fromDBProduct(row) {
  const meta = (row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata))
    ? { ...row.metadata }
    : {};
  if (meta.lowStockThreshold !== undefined && Number.isFinite(Number(meta.lowStockThreshold))) {
    meta.lowStockThreshold = Math.max(0, Number(meta.lowStockThreshold));
  } else {
    delete meta.lowStockThreshold;
  }
  if (meta.sufficientStockThreshold !== undefined && Number.isFinite(Number(meta.sufficientStockThreshold))) {
    meta.sufficientStockThreshold = Math.max(0, Number(meta.sufficientStockThreshold));
  } else {
    delete meta.sufficientStockThreshold;
  }
  const stockNum = Number(row.stock) || 0;
  const unitVal = row.unit || 'dona';
  const storeTypeVal = row.store_type || null;
  if (isGramUnit(unitVal)) {
    meta.unitWeightGrams = resolveProductUnitWeightGrams(meta.unitWeightGrams);
    if (meta.stockGrams !== undefined && meta.stockGrams !== null && Number.isFinite(Number(meta.stockGrams))) {
      const sg = Math.max(0, Math.round(Number(meta.stockGrams) * 1000) / 1000);
      if (Math.abs((sg / meta.unitWeightGrams) - stockNum) <= 0.002) {
        meta.stockGrams = sg;
      } else {
        delete meta.stockGrams;
      }
    }
  } else {
    delete meta.unitWeightGrams;
    delete meta.stockGrams;
  }
  const resolvedStatus = resolveProductStatus(
    { ...meta, stock: stockNum, unit: unitVal, storeType: storeTypeVal },
    storeTypeVal
  );
  return {
    ...meta,
    id: row.id,
    storeId: row.store_id,
    name: row.name,
    category: row.category || 'Umumiy',
    unit: unitVal,
    stock: stockNum,
    price: Number(row.price) || 0,
    costPrice: row.cost_price !== null && row.cost_price !== undefined ? Number(row.cost_price) : undefined,
    ...(row.min_stock !== null && row.min_stock !== undefined ? { minStock: Number(row.min_stock) } : {}),
    status: resolvedStatus,
    emoji: row.emoji || '📦',
    ...(row.image_url ? { imageUrl: row.image_url } : {}),
    ...(row.barcode ? { barcode: row.barcode } : {}),
    ...(row.sku ? { sku: row.sku } : {}),
    storeType: storeTypeVal,
    discountPercent: normalizeDiscountPercent(meta.discountPercent),
    updatedAt: row.updated_at
  };
}

// 2. SALES
const SALE_ITEMS_ENVELOPE_PREFIX = '__SAVATCHI_SALE_V1__:';

export function encodeSaleNoteWithItems(plainNote, items, extraMeta = null) {
  const hasItems = Array.isArray(items) && items.length > 0;
  const cleanMeta = extraMeta && typeof extraMeta === 'object'
    ? Object.fromEntries(Object.entries(extraMeta).filter(([, v]) => v !== undefined && v !== null && v !== false && v !== ''))
    : null;
  const hasMeta = cleanMeta && Object.keys(cleanMeta).length > 0;

  if (!hasItems && !hasMeta) {
    return plainNote || null;
  }

  const envelope = {
    n: plainNote || null
  };
  if (hasItems) {
    envelope.items = items.map(it => ({
      slotNumber: it.slotNumber || undefined,
      productId: it.productId || null,
      productName: it.productName || it.product || '',
      emoji: it.emoji || '📦',
      unit: it.unit || 'dona',
      qty: Number(it.qty) || 1,
      ...(it.isWeighted ? {
        isWeighted: true,
        weightGrams: Number(it.weightGrams) || Math.round((Number(it.qty) || 0) * 1000),
        pricePerKg: it.isBonus ? 0 : (Number(it.pricePerKg) || 0)
      } : {}),
      ...(it.isGramUnitSale ? {
        isGramUnitSale: true,
        soldGrams: Number(it.soldGrams) || 0,
        unitWeightGrams: resolveProductUnitWeightGrams(it.unitWeightGrams),
        unitStandardPrice: it.isBonus ? 0 : (Number(it.unitStandardPrice ?? it.price) || 0)
      } : {}),
      price: it.isBonus ? 0 : (Number(it.price) || 0),
      total: it.isBonus ? 0 : (Number(it.total) || 0),
      ...(!it.isBonus && Number(it.discountPercent) > 0 ? {
        originalPrice: Number(it.originalPrice ?? it.price) || 0,
        discountPercent: normalizeDiscountPercent(it.discountPercent),
        discountAmount: Number(it.discountAmount) || 0,
        discountedPrice: Number(it.discountedPrice ?? it.price) || 0
      } : {}),
      costPrice: it.isBonus ? 0 : (it.costPrice !== undefined && it.costPrice !== null ? Number(it.costPrice) : null),
      costStatus: it.isBonus ? 'not_applicable' : (it.costStatus || 'unknown'),
      ...(it.isBonus ? {
        isBonus: true,
        promoId: it.promoId || null,
        promoType: it.promoType || '',
        promoLabel: it.promoLabel || '',
        ...(Array.isArray(it.sourceSlotNumbers) ? { sourceSlotNumbers: it.sourceSlotNumbers } : {}),
        ...(it.isOverflow ? { isOverflow: true } : {})
      } : {}),
      ...(it.isPromoMain ? { isPromoMain: true, promoTypes: it.promoTypes || [] } : {})
    }));
  }
  if (hasMeta) {
    envelope.meta = cleanMeta;
  }
  return SALE_ITEMS_ENVELOPE_PREFIX + JSON.stringify(envelope);
}

export function decodeSaleNoteAndItems(rawNote) {
  if (typeof rawNote !== 'string' || !rawNote.startsWith(SALE_ITEMS_ENVELOPE_PREFIX)) {
    return { note: rawNote || null, items: undefined, meta: null };
  }
  try {
    const parsed = JSON.parse(rawNote.slice(SALE_ITEMS_ENVELOPE_PREFIX.length));
    return {
      note: parsed && parsed.n !== undefined ? parsed.n : null,
      items: Array.isArray(parsed?.items) ? parsed.items : undefined,
      meta: parsed?.meta && typeof parsed.meta === 'object' ? parsed.meta : null
    };
  } catch (e) {
    return { note: rawNote, items: undefined, meta: null };
  }
}

export function toDBSale(s, storeId) {
  const hasAgreedTotal = s.agreedTotal !== undefined && s.agreedTotal !== null;
  const hasDiscountMeta = normalizeDiscountPercent(s.discountPercent) > 0;
  const paidOnlyItems = Array.isArray(s.items) ? s.items.filter(it => !it?.isBonus) : [];
  const singleWeightedItem = paidOnlyItems.length === 1 && paidOnlyItems[0]?.isWeighted === true ? paidOnlyItems[0] : null;
  const singleGramUnitItem = paidOnlyItems.length === 1 && paidOnlyItems[0]?.isGramUnitSale === true ? paidOnlyItems[0] : null;
  const resolvedIsWeighted = s.isWeighted === true || Boolean(singleWeightedItem);
  const resolvedIsGramUnitSale = !resolvedIsWeighted && (s.isGramUnitSale === true || Boolean(singleGramUnitItem));
  const parsedQty = Number(s.qty);
  const needsExactQty = resolvedIsWeighted || resolvedIsGramUnitSale || (Number.isFinite(parsedQty) && (parsedQty <= 0 || parsedQty % 1 !== 0));
  const resolvedUnitWeight = resolveProductUnitWeightGrams(s.unitWeightGrams ?? singleGramUnitItem?.unitWeightGrams);
  const extraMeta = {
    agreedTotal: hasAgreedTotal ? Number(s.agreedTotal) : undefined,
    autoTotal: hasAgreedTotal && s.autoTotal !== undefined ? Number(s.autoTotal) : undefined,
    ...(needsExactQty ? {
      exactQty: Number(s.qty) || 0,
      ...(resolvedIsWeighted ? {
        isWeighted: true,
        weightGrams: Number(s.weightGrams ?? singleWeightedItem?.weightGrams) || Math.round((Number(s.qty) || 0) * 1000),
        pricePerKg: Number(s.pricePerKg ?? singleWeightedItem?.pricePerKg ?? s.price) || 0
      } : {}),
      ...(resolvedIsGramUnitSale ? {
        isGramUnitSale: true,
        soldGrams: Number(s.soldGrams ?? singleGramUnitItem?.soldGrams) || Math.round((Number(s.qty) || 0) * resolvedUnitWeight),
        unitWeightGrams: resolvedUnitWeight,
        unitStandardPrice: Number(s.unitStandardPrice ?? singleGramUnitItem?.unitStandardPrice ?? s.price) || 0
      } : {})
    } : {}),
    ...(hasDiscountMeta ? {
      originalPrice: Number(s.originalPrice) || 0,
      discountPercent: normalizeDiscountPercent(s.discountPercent),
      discountAmount: Number(s.discountAmount) || 0,
      discountedPrice: Number(s.discountedPrice ?? s.price) || 0
    } : {}),
    isReturned: s.isReturned === true ? true : undefined,
    status: s.status || undefined,
    cancelledAt: s.cancelledAt || undefined,
    cancelledByName: s.cancelledByName || undefined,
    cancelledById: s.cancelledById || undefined,
    returnReason: s.returnReason || undefined,
    restoredAt: s.restoredAt || undefined,
    returnedToStock: s.returnedToStock === true ? true : undefined
  };
  return {
    store_id: storeId,
    id: s.id,
    seller_id: safeUUID(s.sellerId),
    seller_name: s.seller || s.sellerName || null,
    product_id: s.productId || null,
    product_name: s.product || s.productName || '',
    emoji: s.emoji || '📦',
    quantity: s.qty !== undefined && s.qty !== null ? Math.max(1, Math.round(Number(s.qty))) : 1,
    unit: s.unit || 'dona',
    unit_price: Number(s.price) || 0,
    total: Number(s.total) || 0,
    cost_price: s.costPrice !== undefined && s.costPrice !== null ? Number(s.costPrice) : null,
    cost_status: s.costStatus || null,
    cost_snapshot_date: s.costSnapshotDate || null,
    payment_type: s.paymentType || 'Naqd',
    sale_type: s.saleType || 'retail',
    is_debt_collection: s.isDebtCollection === true,
    contract_id: s.contractId || null,
    date: s.date || new Date().toISOString().split('T')[0],
    time: s.time || new Date().toLocaleTimeString('uz-UZ', { hour: '2-digit', minute: '2-digit' }),
    note: encodeSaleNoteWithItems(s.note, s.items, extraMeta),
    updated_at: s.updatedAt || new Date().toISOString()
  };
}

export function fromDBSale(row) {
  const { note, items, meta } = decodeSaleNoteAndItems(row.note);
  const resolvedIsReturned = row.is_returned === true || meta?.isReturned === true;
  const resolvedStatus = row.status || meta?.status || (resolvedIsReturned ? 'Qaytarilgan' : undefined);
  return {
    id: row.id,
    storeId: row.store_id,
    sellerId: row.seller_id,
    seller: row.seller_name,
    productId: row.product_id,
    product: row.product_name,
    emoji: row.emoji || '📦',
    qty: meta?.exactQty !== undefined
      ? Number(meta.exactQty)
      : (row.quantity !== undefined && row.quantity !== null ? Number(row.quantity) : 1),
    ...(meta?.isWeighted ? {
      isWeighted: true,
      weightGrams: Number(meta.weightGrams) || 0,
      pricePerKg: Number(meta.pricePerKg) || 0
    } : {}),
    ...(meta?.isGramUnitSale ? {
      isGramUnitSale: true,
      soldGrams: Number(meta.soldGrams) || 0,
      unitWeightGrams: resolveProductUnitWeightGrams(meta.unitWeightGrams),
      unitStandardPrice: Number(meta.unitStandardPrice ?? row.unit_price) || 0
    } : {}),
    unit: row.unit || 'dona',
    price: Number(row.unit_price) || 0,
    total: Number(row.total) || 0,
    costPrice: row.cost_price !== null && row.cost_price !== undefined ? Number(row.cost_price) : null,
    costStatus: row.cost_status,
    costSnapshotDate: row.cost_snapshot_date,
    paymentType: row.payment_type || 'Naqd',
    saleType: row.sale_type || 'retail',
    isDebtCollection: row.is_debt_collection === true,
    contractId: row.contract_id,
    date: row.date,
    time: row.time,
    note,
    ...(items ? { items } : {}),
    ...(meta?.agreedTotal !== undefined ? { agreedTotal: Number(meta.agreedTotal) } : {}),
    ...(meta?.autoTotal !== undefined ? { autoTotal: Number(meta.autoTotal) } : {}),
    ...(meta?.discountPercent !== undefined ? {
      originalPrice: Number(meta.originalPrice) || 0,
      discountPercent: normalizeDiscountPercent(meta.discountPercent),
      discountAmount: Number(meta.discountAmount) || 0,
      discountedPrice: Number(meta.discountedPrice ?? row.unit_price) || 0
    } : {}),
    ...(resolvedIsReturned ? { isReturned: true } : {}),
    ...(resolvedStatus ? { status: resolvedStatus } : {}),
    ...(meta?.cancelledAt ? { cancelledAt: meta.cancelledAt } : {}),
    ...(meta?.cancelledByName ? { cancelledByName: meta.cancelledByName } : {}),
    ...(meta?.cancelledById ? { cancelledById: meta.cancelledById } : {}),
    ...(meta?.returnReason ? { returnReason: meta.returnReason } : {}),
    ...(meta?.restoredAt ? { restoredAt: meta.restoredAt } : {}),
    ...(meta?.returnedToStock ? { returnedToStock: true } : {}),
    updatedAt: row.updated_at
  };
}

// 3. DEBTS
function toDBDebt(d, storeId) {
  return {
    store_id: storeId,
    id: d.id,
    name: d.name || '',
    phone: d.phone || null,
    amount: Number(d.amount) || 0,
    original_amount: Number(d.originalAmount || d.amount) || 0,
    paid_amount: Number(d.paidAmount) || 0,
    given_date: d.givenDate || new Date().toISOString().split('T')[0],
    due_date: d.dueDate || null,
    closed_date: d.closedDate || null,
    status: d.status || (d.isPaid ? 'Qarz to‘landi' : 'Kutilmoqda'),
    is_paid: d.isPaid === true,
    note: d.note || null,
    updated_at: new Date().toISOString()
  };
}

function fromDBDebt(row) {
  return {
    id: row.id,
    storeId: row.store_id,
    name: row.name,
    phone: row.phone || '+998 90 000 00 00',
    amount: Number(row.amount) || 0,
    originalAmount: Number(row.original_amount) || 0,
    paidAmount: Number(row.paid_amount) || 0,
    givenDate: row.given_date,
    dueDate: row.due_date,
    closedDate: row.closed_date,
    status: row.status || (row.is_paid ? 'Qarz to‘landi' : 'Kutilmoqda'),
    isPaid: row.is_paid === true,
    note: row.note || '',
    daysOverdue: 0,
    updatedAt: row.updated_at
  };
}

// 4. ORDERS
function toDBOrder(o, storeId) {
  const normalizedItems = Array.isArray(o.items)
    ? o.items.map((it) => ({
        id: it.productId || it.id || null,
        product_id: it.productId || it.id || null,
        name: it.name || it.productName || '',
        quantity: Number(it.quantity ?? it.qty ?? 0)
      }))
    : [];
  return {
    store_id: storeId,
    id: o.id,
    product: o.product || '',
    supplier: o.supplier || null,
    customer_name: o.customerName || o.supplier || 'Noma\'lum',
    customer_phone: o.customerPhone || null,
    date: o.date || new Date().toISOString().split('T')[0],
    qty: typeof o.qty === 'string' ? o.qty : (o.qty ? `${o.qty} dona` : null),
    total: Number(o.total) || 0,
    paid_amount: Number(o.paidAmount) || 0,
    status: StatusMappers.order.toDB(o.status),
    items: normalizedItems,
    note: o.note || null,
    expected_arrival_date: o.expectedArrivalDate || null,
    updated_at: new Date().toISOString()
  };
}

function fromDBOrder(row) {
  let parsedItems = [];
  try {
    parsedItems = typeof row.items === 'string' ? JSON.parse(row.items) : (Array.isArray(row.items) ? row.items : []);
  } catch (e) { parsedItems = []; }
  return {
    id: row.id,
    storeId: row.store_id,
    product: row.product,
    supplier: row.supplier,
    customerName: row.customer_name,
    customerPhone: row.customer_phone,
    date: row.date,
    qty: row.qty,
    total: Number(row.total) || 0,
    paidAmount: Number(row.paid_amount) || 0,
    status: StatusMappers.order.fromDB(row.status),
    ...(parsedItems.length > 0 ? { items: parsedItems } : {}),
    note: row.note,
    expectedArrivalDate: row.expected_arrival_date || null,
    updatedAt: row.updated_at
  };
}

// 5. RENTALS
function toDBRental(r, storeId) {
  return {
    store_id: storeId,
    id: r.id,
    store_type: r.storeType || null,
    customer_id: r.customerId || null,
    customer_name: r.customerName || '',
    customer_phone: r.customerPhone || null,
    product_id: r.productId || null,
    product_name: r.productName || r.itemName || '',
    item_name: r.productName || r.itemName || 'Buyum',
    product_emoji: r.productEmoji || '📦',
    qty: Number(r.qty) || 1,
    unit: r.unit || 'dona',
    start_date: r.startDate || new Date().toISOString().split('T')[0],
    end_date: r.endDate || null,
    rental_fee: Number(r.rentalFee) || Number(r.totalAmount) || 0,
    total_amount: Number(r.rentalFee) || Number(r.totalAmount) || 0,
    paid_amount: Number(r.paidAmount) || 0,
    remaining_amount: Number(r.remainingAmount) || 0,
    status: StatusMappers.rental.toDB(r.status),
    notes: r.notes || r.note || null,
    note: r.notes || r.note || null,
    payments: JSON.stringify(r.payments || []),
    created_at: r.createdAt || new Date().toISOString(),
    creator_id: safeUUID(r.userId),
    creator_name: r.creatorName || null,
    returned_date: r.returnedDate || null,
    updated_at: new Date().toISOString()
  };
}

function fromDBRental(row) {
  let payments = [];
  try {
    payments = typeof row.payments === 'string' ? JSON.parse(row.payments) : (row.payments || []);
  } catch (e) { payments = []; }
  return {
    id: row.id,
    storeId: row.store_id,
    storeType: row.store_type,
    customerId: row.customer_id,
    customerName: row.customer_name,
    customerPhone: row.customer_phone,
    productId: row.product_id,
    productName: row.product_name || row.item_name,
    productEmoji: row.product_emoji || '📦',
    qty: Number(row.qty) || 1,
    unit: row.unit || 'dona',
    startDate: row.start_date,
    endDate: row.end_date,
    rentalFee: Number(row.rental_fee) || Number(row.total_amount) || 0,
    paidAmount: Number(row.paid_amount) || 0,
    remainingAmount: Number(row.remaining_amount) || 0,
    status: StatusMappers.rental.fromDB(row.status),
    notes: row.notes || row.note || '',
    payments,
    createdAt: row.created_at,
    userId: row.creator_id,
    creatorName: row.creator_name,
    returnedDate: row.returned_date,
    updatedAt: row.updated_at
  };
}

// 6. EXPENSES
function toDBExpense(e, storeId) {
  return {
    store_id: storeId,
    id: e.id,
    name: e.name || '',
    amount: Math.round(Number(e.amount) || 0),
    date: e.date || new Date().toISOString().split('T')[0],
    payment_type: e.paymentType || 'Naqd',
    note: e.note || null,
    created_by_id: safeUUID(e.createdById),
    created_by_name: e.createdByName || null,
    updated_at: new Date().toISOString()
  };
}

function fromDBExpense(row) {
  return {
    id: row.id,
    storeId: row.store_id,
    name: row.name,
    amount: Number(row.amount) || 0,
    date: row.date,
    paymentType: row.payment_type || 'Naqd',
    note: row.note || '',
    createdById: row.created_by_id,
    createdByName: row.created_by_name,
    updatedAt: row.updated_at
  };
}

// 7. INSTALLMENTS
const INST_NOTES_ENVELOPE_PREFIX = '__SAVATCHI_INST_V1__:';

function encodeInstallmentNotes(plainNote, extraMeta) {
  const cleanMeta = extraMeta && typeof extraMeta === 'object'
    ? Object.fromEntries(Object.entries(extraMeta).filter(([, v]) => v !== undefined && v !== null && v !== ''))
    : null;
  if (!cleanMeta || Object.keys(cleanMeta).length === 0) {
    return plainNote || null;
  }
  return INST_NOTES_ENVELOPE_PREFIX + JSON.stringify({
    n: plainNote || null,
    meta: cleanMeta
  });
}

function decodeInstallmentNotes(rawNotes, rawPlainNote = null) {
  if (typeof rawNotes !== 'string' || !rawNotes.startsWith(INST_NOTES_ENVELOPE_PREFIX)) {
    return { note: rawNotes || rawPlainNote || '', meta: null };
  }
  try {
    const parsed = JSON.parse(rawNotes.slice(INST_NOTES_ENVELOPE_PREFIX.length));
    return {
      note: (parsed && parsed.n !== undefined && parsed.n !== null) ? parsed.n : (rawPlainNote || ''),
      meta: parsed?.meta && typeof parsed.meta === 'object' ? parsed.meta : null
    };
  } catch (e) {
    return { note: rawPlainNote || rawNotes, meta: null };
  }
}

export function toDBInstallment(c, storeId) {
  const plainNote = c.notes || c.note || null;
  const extraMeta = {
    cancelReason: c.cancelReason || undefined,
    returnedToStock: c.returnedToStock !== undefined ? Boolean(c.returnedToStock) : undefined,
    cancelledAt: c.cancelledAt || undefined,
    cancelledByName: c.cancelledByName || undefined,
    cancelledById: c.cancelledById || undefined,
    restoredAt: c.restoredAt || undefined,
    restoredByName: c.restoredByName || undefined,
    restoredById: c.restoredById || undefined
  };
  return {
    store_id: storeId,
    id: c.id,
    contract_number: c.contractNumber || c.id,
    store_type: c.storeType || null,
    customer_id: c.customerId || null,
    customer_name: c.customerName || '',
    customer_phone: c.customerPhone || null,
    items: JSON.stringify(c.items || []),
    products_summary: c.productsSummary || '',
    subtotal: Number(c.subtotal) || 0,
    discount: Number(c.discount) || 0,
    total_amount: Number(c.totalAmount) || 0,
    down_payment: Number(c.downPayment) || 0,
    total_paid: Number(c.totalPaid) || 0,
    remaining_amount: Number(c.remainingAmount) || 0,
    payment_count: Number(c.paymentCount) || 3,
    frequency: c.frequency || 'monthly',
    first_payment_date: c.firstPaymentDate || null,
    start_date: c.firstPaymentDate || new Date().toISOString().split('T')[0],
    schedule: JSON.stringify(c.schedule || []),
    payments: JSON.stringify(c.payments || []),
    notes: encodeInstallmentNotes(plainNote, extraMeta),
    note: plainNote,
    status: StatusMappers.installment.toDB(c.status),
    created_by_name: c.createdByName || null,
    created_by_id: safeUUID(c.createdById),
    created_at: c.createdAt || new Date().toISOString(),
    updated_at: c.updatedAt || new Date().toISOString()
  };
}

export function fromDBInstallment(row) {
  let items = [], schedule = [], payments = [];
  try { items = typeof row.items === 'string' ? JSON.parse(row.items) : (row.items || []); } catch (e) { items = []; }
  try { schedule = typeof row.schedule === 'string' ? JSON.parse(row.schedule) : (row.schedule || []); } catch (e) { schedule = []; }
  try { payments = typeof row.payments === 'string' ? JSON.parse(row.payments) : (row.payments || []); } catch (e) { payments = []; }
  const { note: decodedNotes, meta } = decodeInstallmentNotes(row.notes, row.note);
  const cancelReason = row.cancel_reason || meta?.cancelReason || undefined;
  const returnedToStock = row.returned_to_stock !== undefined ? Boolean(row.returned_to_stock) : (meta?.returnedToStock !== undefined ? Boolean(meta.returnedToStock) : undefined);
  return {
    id: row.id,
    contractNumber: row.contract_number,
    storeId: row.store_id,
    storeType: row.store_type,
    customerId: row.customer_id,
    customerName: row.customer_name,
    customerPhone: row.customer_phone,
    items,
    productsSummary: row.products_summary,
    subtotal: Number(row.subtotal) || 0,
    discount: Number(row.discount) || 0,
    totalAmount: Number(row.total_amount) || 0,
    downPayment: Number(row.down_payment) || 0,
    totalPaid: Number(row.total_paid) || 0,
    remainingAmount: Number(row.remaining_amount) || 0,
    paymentCount: Number(row.payment_count) || 3,
    frequency: row.frequency || 'monthly',
    firstPaymentDate: row.first_payment_date,
    schedule,
    payments,
    notes: decodedNotes,
    note: decodedNotes,
    ...(cancelReason !== undefined ? { cancelReason } : {}),
    ...(returnedToStock !== undefined ? { returnedToStock } : {}),
    ...(row.cancelled_at || meta?.cancelledAt ? { cancelledAt: row.cancelled_at || meta?.cancelledAt } : {}),
    ...(meta?.cancelledByName ? { cancelledByName: meta.cancelledByName } : {}),
    ...(meta?.cancelledById ? { cancelledById: meta.cancelledById } : {}),
    ...(row.restored_at || meta?.restoredAt ? { restoredAt: row.restored_at || meta?.restoredAt } : {}),
    ...(meta?.restoredByName ? { restoredByName: meta.restoredByName } : {}),
    ...(meta?.restoredById ? { restoredById: meta.restoredById } : {}),
    status: StatusMappers.installment.fromDB(row.status),
    createdByName: row.created_by_name,
    createdById: row.created_by_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

// ═══════════════════════════════════════════════════════════════════
// ASOSIY BAZA BILAN ALOQA (GENERIC DB OPERATIONS)
// ═══════════════════════════════════════════════════════════════════

function shouldSuppressRetryableErrorEvent(error, options) {
  return Boolean(options?.suppressRetryableErrorEvent) && isTransientNetworkError(error);
}

async function upsertRow(table, row, options = null) {
  checkReady();
  const { data, error, status, statusText } = await supabase
    .from(table)
    .upsert(row, { onConflict: 'store_id,id' })
    .select();
  if (error) {
    const normalizedError = normalizePostgrestError(error, status, statusText);
    if (!shouldSuppressRetryableErrorEvent(normalizedError, options)) {
      notifySyncEvent('error', { table, action: 'upsert', id: row.id, message: normalizedError.message });
    }
    throw normalizedError;
  }
  return data;
}

async function deleteRow(table, storeId, id, options = null) {
  checkReady();
  const { error, status, statusText } = await supabase
    .from(table)
    .delete()
    .eq('store_id', storeId)
    .eq('id', id);
  if (error) {
    const normalizedError = normalizePostgrestError(error, status, statusText);
    if (!shouldSuppressRetryableErrorEvent(normalizedError, options)) {
      notifySyncEvent('error', { table, action: 'delete', id, message: normalizedError.message });
    }
    throw normalizedError;
  }
}

async function readRows(table, storeId, options = null) {
  checkReady();
  const { data, error, status, statusText } = await supabase
    .from(table)
    .select('*')
    .eq('store_id', storeId)
    .order('updated_at', { ascending: false });
  if (error) {
    const normalizedError = normalizePostgrestError(error, status, statusText);
    if (!shouldSuppressRetryableErrorEvent(normalizedError, options)) {
      notifySyncEvent('error', { table, action: 'read', message: normalizedError.message });
    }
    throw normalizedError;
  }
  return data || [];
}

// ═══════════════════════════════════════════════════════════════════
// REALTIME SUBSCRIPTION
// ═══════════════════════════════════════════════════════════════════

function subscribeToTable(table, storeId, callback) {
  if (!isSupabaseConfigured || !supabase || !storeId) return () => { };

  const channelName = `${table}_${storeId}_${Date.now()}_${Math.random().toString(36).substring(7)}`;
  const channel = supabase
    .channel(channelName)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table,
        filter: `store_id=eq.${storeId}`
      },
      (payload) => {
        try {
          callback(payload.eventType, payload.new || payload.old, payload);
        } catch (e) {
          console.warn(`[Realtime callback error] ${table}:`, e?.message || e);
        }
      }
    )
    .subscribe();

  return () => {
    try { supabase.removeChannel(channel); } catch (e) { }
  };
}

// ═══════════════════════════════════════════════════════════════════
// ENTITY MODULES
// ═══════════════════════════════════════════════════════════════════

export const stores = {
  async upsert(store, ownerAuthId, options = null) {
    checkReady();
    if (!isUUID(ownerAuthId)) {
      console.warn('[stores.upsert] ownerAuthId UUID emas, o\'tkazildi:', ownerAuthId);
      return;
    }
    const row = {
      id: store.id,
      name: (store.name || '').trim() || 'Savatchi Do‘koni',
      type: store.type || 'food',
      owner_id: ownerAuthId,
      owner_email: store.ownerEmail || null,
      owner_name: store.ownerName || null,
      location: store.location || null,
      phone: store.phone || null,
      description: store.description || null,
      updated_at: new Date().toISOString()
    };
    const { error, status, statusText } = await supabase.from('stores').upsert(row, { onConflict: 'id' });
    if (error) {
      const normalizedError = normalizePostgrestError(error, status, statusText);
      if (!shouldSuppressRetryableErrorEvent(normalizedError, options)) {
        notifySyncEvent('error', { table: 'stores', action: 'upsert', id: store.id, message: normalizedError.message });
      }
      throw normalizedError;
    }
  },

  async ensureStore(store, ownerAuthId, options = null) {
    checkReady();
    if (!isUUID(ownerAuthId) || !store || !store.id) {
      return false;
    }
    try {
      const { data: existing, error: checkError, status, statusText } = await supabase
        .from('stores')
        .select('id, owner_id')
        .eq('id', store.id)
        .maybeSingle();

      // Tarmoq, RLS, ruxsat yoki noaniq query xatosida (jumladan PGRST116)
      // HECH QACHON mavjud do'kon ustidan stores.upsert chaqirilmaydi.
      if (checkError) {
        const normalizedCheckError = normalizePostgrestError(checkError, status, statusText);
        console.warn('[stores.ensureStore] Tekshirish xatosi:', normalizedCheckError.message);
        if (options?.rethrowError) {
          throw normalizedCheckError;
        }
        return false;
      }

      if (!existing) {
        await stores.upsert(store, ownerAuthId, options);
        return true;
      }
      if (existing.owner_id === ownerAuthId) {
        return true;
      }
      console.warn(`[stores.ensureStore] Do'kon ${store.id} boshqa egaga tegishli (${existing.owner_id})`);
      if (options?.rethrowError) {
        throw Object.assign(new Error(`Do‘kon (${store.id}) boshqa egaga tegishli`), { code: '42501' });
      }
      return false;
    } catch (err) {
      console.error('[stores.ensureStore] Xatolik:', err?.message || err);
      if (options?.rethrowError) {
        throw err;
      }
      return false;
    }
  },

  async readOwnerStores(ownerAuthId) {
    checkReady();
    if (!isUUID(ownerAuthId)) return [];
    const { data, error, status, statusText } = await supabase
      .from('stores')
      .select('*')
      .eq('owner_id', ownerAuthId)
      .order('created_at', { ascending: true });
    if (error) throw normalizePostgrestError(error, status, statusText);
    return (data || []).map(row => ({
      id: row.id,
      name: row.name,
      type: row.type,
      emoji: row.emoji || undefined,
      ownerId: row.owner_id,
      ownerEmail: row.owner_email,
      ownerName: row.owner_name,
      location: row.location,
      phone: row.phone,
      description: row.description,
      createdAt: row.created_at || undefined
    }));
  },

  async readEmployeeStore(storeId) {
    checkReady();
    const { data, error } = await supabase
      .from('stores')
      .select('*')
      .eq('id', storeId)
      .single();
    if (error || !data) return null;
    return {
      id: data.id,
      name: data.name,
      type: data.type,
      ownerId: data.owner_id,
      ownerEmail: data.owner_email,
      ownerName: data.owner_name
    };
  }
};

export const products = {
  async upsert(storeId, product, options = null) {
    const dbRow = toDBProduct(product, storeId);
    if (options?.preserveServerStock === true) {
      checkReady();
      const { stock: _omitStock, status: _omitStatus, store_id: _omitStore, id: _omitId, ...metadataPatch } = dbRow;
      const clientMeta = { ...(metadataPatch.metadata || {}) };
      delete clientMeta.stockGrams;
      if (product?.status === 'Nofaol') {
        metadataPatch.status = 'Nofaol';
      }
      const rpcRowPayload = {
        ...dbRow,
        metadata: clientMeta,
        ...(metadataPatch.status ? { status: metadataPatch.status } : { status: undefined })
      };
      const rpcRes = await callRpcWithFallback(
        'pos_upsert_product_metadata_preserve_stock_rpc',
        { p_store_id: storeId, p_product: rpcRowPayload },
        async () => {
          // Fallback (agar yangi RPC hali o'rnatilmagan bo'lsa): avval serverdagi metadata.stockGrams ni saqlab olamiz
          const { data: curRow, error: readErr, status: readStatus, statusText: readStatusText } = await supabase
            .from('products')
            .select('id, metadata')
            .eq('store_id', storeId)
            .eq('id', dbRow.id)
            .maybeSingle();
          if (readErr) throw normalizePostgrestError(readErr, readStatus, readStatusText);
          if (!curRow) return { not_found: true };
          const serverMeta = (curRow.metadata && typeof curRow.metadata === 'object' && !Array.isArray(curRow.metadata))
            ? curRow.metadata
            : {};
          const mergedMeta = { ...clientMeta };
          if (serverMeta.stockGrams !== undefined && serverMeta.stockGrams !== null) {
            mergedMeta.stockGrams = serverMeta.stockGrams;
          }
          const { data: updatedRows, error: updErr, status: updStatus, statusText: updStatusText } = await supabase
            .from('products')
            .update({ ...metadataPatch, metadata: mergedMeta })
            .eq('store_id', storeId)
            .eq('id', dbRow.id)
            .select('id');
          if (updErr) throw normalizePostgrestError(updErr, updStatus, updStatusText);
          return (Array.isArray(updatedRows) && updatedRows.length > 0)
            ? { ok: true, id: dbRow.id }
            : { not_found: true };
        }
      );
      const rpcData = rpcRes?.data || rpcRes;
      if (rpcData && !rpcData.not_found) {
        return rpcData;
      }
    }
    await upsertRow('products', dbRow, options);
  },
  async updateStock(storeId, id, newStock, statusOverride = null, options = null) {
    checkReady();
    const numericStock = Math.max(0, Number(newStock) || 0);
    const status = statusOverride || resolveProductStatus(
      { ...(options?.product || {}), stock: numericStock },
      options?.storeType || options?.product?.storeType || null
    );
    const hasGramTarget = Boolean(
      options?.product &&
      isGramUnit(options.product.unit) &&
      options.product.stockGrams !== undefined &&
      options.product.stockGrams !== null &&
      Number.isFinite(Number(options.product.stockGrams))
    );
    const updatePatch = { stock: numericStock, status, updated_at: new Date().toISOString() };
    if (hasGramTarget) {
      const unitW = resolveProductUnitWeightGrams(options.product);
      const nextMeta = extractProductMetadata({
        ...options.product,
        unitWeightGrams: unitW,
        stockGrams: Math.max(0, Math.round(Number(options.product.stockGrams) * 1000) / 1000)
      });
      updatePatch.metadata = nextMeta;
    }
    const { error, status: updStatus, statusText: updStatusText } = await supabase
      .from('products')
      .update(updatePatch)
      .eq('store_id', storeId)
      .eq('id', id);
    if (error) throw normalizePostgrestError(error, updStatus, updStatusText);
  },
  async adjustStockAtomic(storeId, id, { delta = undefined, newStock = 0, status = null, storeType = null, product = null, opId = null } = {}) {
    const hasFiniteDelta = delta !== undefined && delta !== null && Number.isFinite(Number(delta));
    if (hasFiniteDelta) {
      return callRpcWithFallback(
        'pos_adjust_product_stock_rpc',
        {
          p_store_id: storeId,
          p_product_id: id,
          p_delta: Number(delta),
          p_op_id: opId || null
        },
        async () => {
          await products.updateStock(storeId, id, newStock, status, { storeType, product });
          return { ok: true, id };
        }
      );
    }
    await products.updateStock(storeId, id, newStock, status, { storeType, product });
    return { mode: 'direct', data: { ok: true, id } };
  },
  async delete(storeId, id, options = null) {
    await deleteRow('products', storeId, id, options);
  },
  async read(storeId, options = null) {
    const rows = await readRows('products', storeId, options);
    return rows.map(fromDBProduct);
  },
  subscribe(storeId, callback) {
    return subscribeToTable('products', storeId, (event, row) => {
      callback(event, row ? fromDBProduct(row) : null);
    });
  }
};

export const sales = {
  async upsert(storeId, sale, options = null) {
    await upsertRow('sales', toDBSale(sale, storeId), options);
  },
  async delete(storeId, id, options = null) {
    await deleteRow('sales', storeId, id, options);
  },
  async read(storeId, options = null) {
    const rows = await readRows('sales', storeId, options);
    return rows.map(fromDBSale);
  },
  subscribe(storeId, callback) {
    return subscribeToTable('sales', storeId, (event, row) => {
      callback(event, row ? fromDBSale(row) : null);
    });
  }
};

export const debts = {
  async upsert(storeId, debt, options = null) {
    await upsertRow('debts', toDBDebt(debt, storeId), options);
  },
  async delete(storeId, id, options = null) {
    await deleteRow('debts', storeId, id, options);
  },
  async addPayment(storeId, debtId, paymentData, options = null) {
    checkReady();
    // 1. FK (store_id, debt_id) -> debt_payments dan oldin asosiy qarz qatorini kafolatlash
    if (paymentData.updatedDebt) {
      await debts.upsert(storeId, paymentData.updatedDebt, options);
    }

    // 2. debt_payments jadvaliga idempotent UUID bilan kiritish (retry da takrorlanmasligi uchun)
    const paymentUuid = isUUID(paymentData.paymentUuid) ? paymentData.paymentUuid : generateUUIDv4();
    const paymentRow = {
      id: paymentUuid,
      store_id: storeId,
      debt_id: debtId,
      amount: Number(paymentData.amount) || 0,
      payment_method: paymentData.paymentMethod || 'cash',
      date: paymentData.date || new Date().toISOString().split('T')[0],
      note: paymentData.note || null,
      collector_id: safeUUID(paymentData.collectorId),
      collector_name: paymentData.collectorName || null
    };
    const { error: payErr, status: payStatus, statusText: payStatusText } = await supabase
      .from('debt_payments')
      .upsert(paymentRow, { onConflict: 'id', ignoreDuplicates: true });
    if (payErr && String(payErr.code || '') !== '23505') {
      throw normalizePostgrestError(payErr, payStatus, payStatusText);
    }
  },
  async read(storeId, options = null) {
    const rows = await readRows('debts', storeId, options);
    return rows.map(fromDBDebt);
  },
  subscribe(storeId, callback) {
    return subscribeToTable('debts', storeId, (event, row) => {
      callback(event, row ? fromDBDebt(row) : null);
    });
  }
};

export const orders = {
  async upsert(storeId, order, options = null) {
    await upsertRow('orders', toDBOrder(order, storeId), options);
  },
  async updateStatus(storeId, id, status) {
    checkReady();
    const { error, status: httpStatus, statusText } = await supabase
      .from('orders')
      .update({ status: StatusMappers.order.toDB(status), updated_at: new Date().toISOString() })
      .eq('store_id', storeId)
      .eq('id', id);
    if (error) throw normalizePostgrestError(error, httpStatus, statusText);
  },
  async delete(storeId, id, options = null) {
    await deleteRow('orders', storeId, id, options);
  },
  async read(storeId, options = null) {
    const rows = await readRows('orders', storeId, options);
    return rows.map(fromDBOrder);
  },
  subscribe(storeId, callback) {
    return subscribeToTable('orders', storeId, (event, row) => {
      callback(event, row ? fromDBOrder(row) : null);
    });
  }
};

export const rentals = {
  async upsert(storeId, rental, options = null) {
    await upsertRow('rentals', toDBRental(rental, storeId), options);
  },
  async updateStatus(storeId, id, status, returnedDate = null) {
    checkReady();
    const updateData = {
      status: StatusMappers.rental.toDB(status),
      updated_at: new Date().toISOString()
    };
    if (returnedDate) updateData.returned_date = returnedDate;
    const { error, status: httpStatus, statusText } = await supabase
      .from('rentals')
      .update(updateData)
      .eq('store_id', storeId)
      .eq('id', id);
    if (error) throw normalizePostgrestError(error, httpStatus, statusText);
  },
  async delete(storeId, id, options = null) {
    await deleteRow('rentals', storeId, id, options);
  },
  async read(storeId, options = null) {
    const rows = await readRows('rentals', storeId, options);
    return rows.map(fromDBRental);
  },
  subscribe(storeId, callback) {
    return subscribeToTable('rentals', storeId, (event, row) => {
      callback(event, row ? fromDBRental(row) : null);
    });
  }
};

export const installmentContracts = {
  async upsert(storeId, contract, options = null) {
    await upsertRow('installment_contracts', toDBInstallment(contract, storeId), options);
  },
  async addPayment(storeId, contractId, paymentData, options = null) {
    checkReady();
    // 1. FK (store_id, contract_id) -> asosiy shartnomani birinchi yangilash/kafolatlash
    if (paymentData.updatedContract) {
      await installmentContracts.upsert(storeId, paymentData.updatedContract, options);
    }

    // 2. installment_payments jadvaliga idempotent UUID bilan yozish
    const paymentUuid = isUUID(paymentData.paymentUuid) ? paymentData.paymentUuid : generateUUIDv4();
    const payRow = {
      id: paymentUuid,
      store_id: storeId,
      contract_id: contractId,
      amount: Number(paymentData.amount) || 0,
      payment_method: paymentData.paymentMethod || 'cash',
      payment_date: paymentData.date || new Date().toISOString().split('T')[0],
      note: paymentData.note || null,
      collector_id: safeUUID(paymentData.collectedById),
      collector_name: paymentData.collectedBy || null
    };
    const { error: payErr, status: payStatus, statusText: payStatusText } = await supabase
      .from('installment_payments')
      .upsert(payRow, { onConflict: 'id', ignoreDuplicates: true });
    if (payErr && String(payErr.code || '') !== '23505') {
      throw normalizePostgrestError(payErr, payStatus, payStatusText);
    }
  },
  async updateStatus(storeId, id, status) {
    checkReady();
    const { error, status: httpStatus, statusText } = await supabase
      .from('installment_contracts')
      .update({ status: StatusMappers.installment.toDB(status), updated_at: new Date().toISOString() })
      .eq('store_id', storeId)
      .eq('id', id);
    if (error) throw normalizePostgrestError(error, httpStatus, statusText);
  },
  async delete(storeId, id, options = null) {
    await deleteRow('installment_contracts', storeId, id, options);
  },
  async read(storeId, options = null) {
    const rows = await readRows('installment_contracts', storeId, options);
    return rows.map(fromDBInstallment);
  },
  subscribe(storeId, callback) {
    return subscribeToTable('installment_contracts', storeId, (event, row) => {
      callback(event, row ? fromDBInstallment(row) : null);
    });
  }
};

function mapCategoryToActivityType(category) {
  switch (category) {
    case 'Savdo': return 'sale';
    case 'Qarz': return 'debt';
    case 'Buyurtma': return 'order';
    case 'Ijara': return 'rental';
    case 'Muddatli to‘lov':
    case "Muddatli to'lov": return 'installment';
    case 'Ombor':
    case 'Chegirma':
    case 'Aksiya': return 'product';
    case 'Xodimlar': return 'employee';
    case 'Xarajat':
    case 'Sinxron':
    default: return 'general';
  }
}

export function fromDBActivity(row) {
  const rawMeta = (row.meta && typeof row.meta === 'object' && !Array.isArray(row.meta)) ? row.meta : {};
  const fallbackTs = Number(row.timestamp_ms) || (row.created_at ? new Date(row.created_at).getTime() : Date.now());
  return {
    id: row.id,
    storeId: row.store_id,
    storeName: rawMeta.storeName || '',
    userId: row.user_id || null,
    user: row.user_name || 'Foydalanuvchi',
    actorRole: rawMeta.actorRole || null,
    actorRoleType: rawMeta.actorRoleType || null,
    actionType: rawMeta.actionType || null,
    action: row.action || row.title || '',
    detail: row.detail || row.description || '',
    category: row.category || 'Umumiy',
    entityType: row.entity_type || null,
    entityId: row.entity_id || null,
    entityName: rawMeta.entityName || '',
    status: rawMeta.status || null,
    bg: row.bg || 'bg-blue-500',
    time: row.time,
    exactTime: rawMeta.exactTime || row.time || '',
    date: row.date,
    isoDate: rawMeta.isoDate || '',
    timestamp: fallbackTs,
    ...(rawMeta.paymentType ? { paymentType: rawMeta.paymentType } : {}),
    ...(rawMeta.reason ? { reason: rawMeta.reason } : {}),
    ...(rawMeta.before ? { before: rawMeta.before } : {}),
    ...(rawMeta.after ? { after: rawMeta.after } : {}),
    ...(Array.isArray(rawMeta.changes) ? { changes: rawMeta.changes } : {}),
    ...(Array.isArray(rawMeta.items) ? { items: rawMeta.items } : {}),
    ...(rawMeta.totals ? { totals: rawMeta.totals } : {}),
    meta: rawMeta
  };
}

export const activities = {
  async insert(storeId, activity) {
    checkReady();
    const metaPayload = {
      ...((activity.meta && typeof activity.meta === 'object') ? activity.meta : {}),
      ...(activity.storeName ? { storeName: activity.storeName } : {}),
      ...(activity.actorRole ? { actorRole: activity.actorRole } : {}),
      ...(activity.actorRoleType ? { actorRoleType: activity.actorRoleType } : {}),
      ...(activity.actionType ? { actionType: activity.actionType } : {}),
      ...(activity.entityName ? { entityName: activity.entityName } : {}),
      ...(activity.status ? { status: activity.status } : {}),
      ...(activity.isoDate ? { isoDate: activity.isoDate } : {}),
      ...(activity.exactTime ? { exactTime: activity.exactTime } : {}),
      ...(activity.paymentType ? { paymentType: activity.paymentType } : {}),
      ...(activity.reason ? { reason: activity.reason } : {}),
      ...(activity.before ? { before: activity.before } : {}),
      ...(activity.after ? { after: activity.after } : {}),
      ...(Array.isArray(activity.changes) && activity.changes.length > 0 ? { changes: activity.changes } : {}),
      ...(Array.isArray(activity.items) && activity.items.length > 0 ? { items: activity.items } : {}),
      ...(activity.totals ? { totals: activity.totals } : {})
    };
    const row = {
      store_id: storeId,
      id: activity.id || ('act-' + Date.now()),
      user_id: safeUUID(activity.userId),
      user_name: activity.user || activity.userName || null,
      title: activity.action || 'Amal',
      description: activity.detail || null,
      action: activity.action || '',
      detail: activity.detail || null,
      category: activity.category || null,
      type: mapCategoryToActivityType(activity.category),
      entity_id: activity.entityId ? String(activity.entityId) : null,
      entity_type: activity.entityType || null,
      meta: metaPayload,
      bg: activity.bg || null,
      time: activity.time || null,
      date: activity.date || null,
      timestamp_ms: Number(activity.timestamp) || Date.now(),
      created_at: new Date().toISOString()
    };
    // ignoreDuplicates: true -> retries DO NOT trigger ON CONFLICT DO UPDATE (activities has no UPDATE RLS policy)
    const { error, status, statusText } = await supabase
      .from('activities')
      .upsert(row, { onConflict: 'store_id,id', ignoreDuplicates: true });
    if (error && String(error.code || '') !== '23505') throw normalizePostgrestError(error, status, statusText);
  },
  async read(storeId) {
    checkReady();
    const { data, error, status, statusText } = await supabase
      .from('activities')
      .select('*')
      .eq('store_id', storeId)
      .order('timestamp_ms', { ascending: false })
      .limit(200);
    if (error) throw normalizePostgrestError(error, status, statusText);
    return (data || []).map(fromDBActivity);
  },
  subscribe(storeId, callback) {
    return subscribeToTable('activities', storeId, (event, row) => {
      callback(event, row ? fromDBActivity(row) : null);
    });
  }
};

export const storeEmployees = {
  async read(storeId) {
    checkReady();
    const { data, error, status, statusText } = await supabase
      .from('store_employees')
      .select('*')
      .eq('store_id', storeId)
      .order('joined_at', { ascending: true });
    if (error) throw normalizePostgrestError(error, status, statusText);
    return data || [];
  },
  async updateRole(storeId, emp, newRole) {
    checkReady();
    let query = supabase
      .from('store_employees')
      .update({ role: newRole })
      .eq('store_id', storeId);
    const empUserUuid = safeUUID(emp?.userId || emp?.accountId || emp?.id);
    if (empUserUuid) {
      query = query.eq('user_id', empUserUuid);
    } else if (emp?.email) {
      query = query.ilike('email', String(emp.email).trim().toLowerCase());
    } else if (isUUID(emp?.id)) {
      query = query.eq('id', emp.id);
    } else {
      return { updated: 0 };
    }
    const { data, error, status, statusText } = await query.select();
    if (error) throw normalizePostgrestError(error, status, statusText);
    return { updated: (data || []).length };
  }
};

// ═══════════════════════════════════════════════════════════════════
// KO'P JADVALLI ATOMIK OPERATSIYALAR (RPC + FALLBACK)
// ═══════════════════════════════════════════════════════════════════

export function formatRpcStockUpdates(stockUpdates = []) {
  return (stockUpdates || []).map((u) => {
    const numStock = Math.max(0, Number(u.newStock) || 0);
    const hasFiniteDelta = u.delta !== undefined && u.delta !== null && Number.isFinite(Number(u.delta));
    const hasFiniteDeltaGrams = u.deltaGrams !== undefined && u.deltaGrams !== null && Number.isFinite(Number(u.deltaGrams));
    const hasFiniteNewStockGrams = u.newStockGrams !== undefined && u.newStockGrams !== null && Number.isFinite(Number(u.newStockGrams));
    return {
      id: u.id,
      ...(hasFiniteDelta ? { delta: Number(u.delta) } : {}),
      ...(hasFiniteDeltaGrams ? { delta_grams: Number(u.deltaGrams) } : {}),
      ...(hasFiniteNewStockGrams ? { new_stock_grams: Number(u.newStockGrams) } : {}),
      ...(u.opId ? { op_id: String(u.opId) } : {}),
      new_stock: numStock,
      status: u.status || resolveProductStatus({ ...(u.product || {}), stock: numStock }, u.storeType || u.product?.storeType || null)
    };
  });
}

export async function upsertSaleWithStock(storeId, sale, stockUpdates = [], options = null) {
  return callRpcWithFallback(
    'pos_upsert_sale_with_stock_rpc',
    {
      p_store_id: storeId,
      p_sale: toDBSale(sale, storeId),
      p_stock_updates: formatRpcStockUpdates(stockUpdates)
    },
    async () => {
      await sales.upsert(storeId, sale, options);
      if (Array.isArray(stockUpdates) && stockUpdates.length > 0) {
        await Promise.all(
          stockUpdates.map(u => products.updateStock(storeId, u.id, u.newStock, u.status || null, { storeType: u.storeType, product: u.product }))
        );
      }
      return true;
    }
  );
}

export async function cancelSaleWithStock(storeId, saleId, stockUpdates = [], opId = null, clientOverride = null, options = null) {
  const client = clientOverride || supabase;
  if (!clientOverride) {
    checkReady();
  }
  const { data, error, status, statusText } = await client.rpc('pos_cancel_sale_with_stock_rpc', {
    p_store_id: storeId,
    p_sale_id: saleId,
    p_stock_updates: formatRpcStockUpdates(stockUpdates),
    p_op_id: opId || null
  });
  if (error) {
    const normalizedError = normalizePostgrestError(error, status, statusText);
    if (isMissingRpcError(normalizedError)) {
      const migErr = new Error(
        "Savdoni atomik bekor qilish uchun server migratsiyasi (pos_cancel_sale_with_stock_rpc) o'rnatilmagan. Hech qanday server ma'lumoti o'zgartirilmadi."
      );
      migErr.code = 'MIGRATION_REQUIRED';
      migErr.migrationRequired = true;
      notifySyncEvent('error', { table: 'sales', action: 'cancel', id: saleId, message: migErr.message });
      throw migErr;
    }
    if (!shouldSuppressRetryableErrorEvent(normalizedError, options)) {
      notifySyncEvent('error', { table: 'sales', action: 'cancel', id: saleId, message: normalizedError.message });
    }
    throw normalizedError;
  }
  return { mode: 'rpc', data };
}

export async function upsertRentalWithStock(storeId, rental, stockUpdates = [], options = null) {
  return callRpcWithFallback(
    'pos_upsert_rental_with_stock_rpc',
    {
      p_store_id: storeId,
      p_rental: toDBRental(rental, storeId),
      p_stock_updates: formatRpcStockUpdates(stockUpdates)
    },
    async () => {
      await rentals.upsert(storeId, rental, options);
      if (Array.isArray(stockUpdates) && stockUpdates.length > 0) {
        await Promise.all(stockUpdates.map(u => products.updateStock(storeId, u.id, u.newStock, u.status || null, { storeType: u.storeType, product: u.product })));
      }
      return true;
    }
  );
}

export async function deleteRentalWithStock(storeId, rentalId, stockUpdates = [], options = null) {
  return callRpcWithFallback(
    'pos_delete_rental_with_stock_rpc',
    {
      p_store_id: storeId,
      p_rental_id: rentalId,
      p_stock_updates: formatRpcStockUpdates(stockUpdates)
    },
    async () => {
      await rentals.delete(storeId, rentalId, options);
      if (Array.isArray(stockUpdates) && stockUpdates.length > 0) {
        await Promise.all(stockUpdates.map(u => products.updateStock(storeId, u.id, u.newStock, u.status || null, { storeType: u.storeType, product: u.product })));
      }
      return true;
    }
  );
}

export async function upsertInstallmentWithRelated(storeId, contract, { initialSale = null, relatedSales = [], stockUpdates = [] } = {}, options = null) {
  return callRpcWithFallback(
    'pos_installment_contract_op_rpc',
    {
      p_store_id: storeId,
      p_contract: toDBInstallment(contract, storeId),
      p_sales: [
        ...(initialSale ? [toDBSale(initialSale, storeId)] : []),
        ...(relatedSales || []).map(s => toDBSale(s, storeId))
      ],
      p_stock_updates: formatRpcStockUpdates(stockUpdates)
    },
    async () => {
      await installmentContracts.upsert(storeId, contract, options);
      if (initialSale) {
        await sales.upsert(storeId, initialSale, options);
      }
      if (Array.isArray(relatedSales) && relatedSales.length > 0) {
        await Promise.all(relatedSales.map(s => sales.upsert(storeId, s, options)));
      }
      if (Array.isArray(stockUpdates) && stockUpdates.length > 0) {
        await Promise.all(stockUpdates.map(u => products.updateStock(storeId, u.id, u.newStock, u.status || null, { storeType: u.storeType, product: u.product })));
      }
      return true;
    }
  );
}

export async function createPublicStorefrontOrder(storeId, order) {
  const res = await callRpcWithFallback(
    'create_public_storefront_order_rpc',
    {
      p_store_id: storeId,
      p_order: toDBOrder(order, storeId)
    },
    async () => {
      await orders.upsert(storeId, order);
      return { ok: true, id: order?.id };
    }
  );
  if (res?.mode === 'rpc' && !res?.data?.ok) {
    throw new Error('Buyurtma serverda tasdiqlanmadi.');
  }
  return res;
}

export const expenses = {
  async upsert(storeId, expense, options = null) {
    await upsertRow('expenses', toDBExpense(expense, storeId), options);
  },
  async delete(storeId, id, options = null) {
    await deleteRow('expenses', storeId, id, options);
  },
  async read(storeId, options = null) {
    const rows = await readRows('expenses', storeId, options);
    return rows.map(fromDBExpense);
  },
  subscribe(storeId, callback) {
    return subscribeToTable('expenses', storeId, (event, row) => {
      callback(event, row ? fromDBExpense(row) : null);
    });
  }
};

export function toDBPromotion(p, storeId) {
  const m = Math.max(1, Math.floor(Number(p.mainQty) || 1));
  const b = Math.max(1, Math.floor(Number(p.bonusQty) || 1));
  return {
    store_id: storeId,
    id: p.id,
    main_product_id: p.mainProductId,
    main_product_name: p.mainProductName || '',
    bonus_product_id: p.bonusProductId,
    bonus_product_name: p.bonusProductName || '',
    main_qty: m,
    bonus_qty: b,
    promo_type: p.promoType || `${m}+${b}`,
    is_active: p.isActive !== false,
    created_by_id: safeUUID(p.createdById),
    created_by_name: p.createdByName || null,
    updated_at: p.updatedAt || new Date().toISOString()
  };
}

export function fromDBPromotion(row) {
  const m = Number(row.main_qty) || 1;
  const b = Number(row.bonus_qty) || 1;
  return {
    id: row.id,
    storeId: row.store_id,
    mainProductId: row.main_product_id,
    mainProductName: row.main_product_name || '',
    bonusProductId: row.bonus_product_id,
    bonusProductName: row.bonus_product_name || '',
    mainQty: m,
    bonusQty: b,
    promoType: row.promo_type || `${m}+${b}`,
    isActive: row.is_active !== false,
    createdById: row.created_by_id,
    createdByName: row.created_by_name,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

export const productPromotions = {
  async upsert(storeId, promo, options = null) {
    await upsertRow('product_promotions', toDBPromotion(promo, storeId), options);
  },
  async delete(storeId, id, options = null) {
    await deleteRow('product_promotions', storeId, id, options);
  },
  async read(storeId, options = null) {
    const rows = await readRows('product_promotions', storeId, options);
    return rows.map(fromDBPromotion);
  },
  subscribe(storeId, callback) {
    return subscribeToTable('product_promotions', storeId, (event, row) => {
      callback(event, row ? fromDBPromotion(row) : null);
    });
  }
};

// ═══════════════════════════════════════════════════════════════════
// BULK LOAD (Owner va Employee uchun yagona kirish nuqtasi)
// ═══════════════════════════════════════════════════════════════════
export async function loadStoreData(storeId, options = null) {
  checkReady();
  // loadStoreData barcha jadvallarni Promise.allSettled orqali o'qiydi va xatolarni cloud.errors
  // obyektida yuqori qatlamga qaytaradi; shuning uchun sukut bo'yicha vaqtinchalik tarmoq
  // xatolarida 8 ta parallel qizil toast chiqarmasdan (cloud.errors saqlangan holda) ishlaydi.
  const readOpts = { suppressRetryableErrorEvent: true, ...(options || {}) };
  const [
    cloudProducts,
    cloudSales,
    cloudDebts,
    cloudOrders,
    cloudRentals,
    cloudInstallments,
    cloudActivities,
    cloudExpenses,
    cloudPromotions
  ] = await Promise.allSettled([
    products.read(storeId, readOpts),
    sales.read(storeId, readOpts),
    debts.read(storeId, readOpts),
    orders.read(storeId, readOpts),
    rentals.read(storeId, readOpts),
    installmentContracts.read(storeId, readOpts),
    activities.read(storeId),
    expenses.read(storeId, readOpts),
    productPromotions.read(storeId, readOpts)
  ]);

  const toErrorDetail = (settled) => {
    if (settled.status !== 'rejected') return null;
    const r = settled.reason;
    if (!r) return { message: 'Bulutdan o‘qishda noma’lum xatolik' };
    if (typeof r === 'string') return { message: r };
    return {
      message: r.message || String(r),
      ...(r.code !== undefined && r.code !== null && r.code !== '' ? { code: r.code } : {}),
      ...(r.status !== undefined && r.status !== null && r.status !== '' ? { status: r.status } : {}),
      ...(r.statusText ? { statusText: r.statusText } : {}),
      ...(r.details !== undefined && r.details !== null ? { details: r.details } : {}),
      ...(r.hint !== undefined && r.hint !== null ? { hint: r.hint } : {}),
      ...(r.name ? { name: r.name } : {})
    };
  };

  const errorDetails = {
    products: toErrorDetail(cloudProducts),
    sales: toErrorDetail(cloudSales),
    debts: toErrorDetail(cloudDebts),
    orders: toErrorDetail(cloudOrders),
    rentals: toErrorDetail(cloudRentals),
    installments: toErrorDetail(cloudInstallments),
    activities: toErrorDetail(cloudActivities),
    expenses: toErrorDetail(cloudExpenses),
    promotions: toErrorDetail(cloudPromotions)
  };

  return {
    products: cloudProducts.status === 'fulfilled' ? cloudProducts.value : null,
    sales: cloudSales.status === 'fulfilled' ? cloudSales.value : null,
    debts: cloudDebts.status === 'fulfilled' ? cloudDebts.value : null,
    orders: cloudOrders.status === 'fulfilled' ? cloudOrders.value : null,
    rentals: cloudRentals.status === 'fulfilled' ? cloudRentals.value : null,
    installments: cloudInstallments.status === 'fulfilled' ? cloudInstallments.value : null,
    activities: cloudActivities.status === 'fulfilled' ? cloudActivities.value : null,
    expenses: cloudExpenses.status === 'fulfilled' ? cloudExpenses.value : null,
    promotions: cloudPromotions.status === 'fulfilled' ? cloudPromotions.value : null,
    errors: {
      products: errorDetails.products?.message || null,
      sales: errorDetails.sales?.message || null,
      debts: errorDetails.debts?.message || null,
      orders: errorDetails.orders?.message || null,
      rentals: errorDetails.rentals?.message || null,
      installments: errorDetails.installments?.message || null,
      activities: errorDetails.activities?.message || null,
      expenses: errorDetails.expenses?.message || null,
      promotions: errorDetails.promotions?.message || null
    },
    errorDetails
  };
}

// ═══════════════════════════════════════════════════════════════════
// REALTIME: Barcha asosiy va child jadvallarga bir vaqtda obuna
// ═══════════════════════════════════════════════════════════════════
export function subscribeToStoreData(storeId, onUpdate) {
  if (!isSupabaseConfigured || !supabase || !storeId) return () => { };

  const cleanups = [
    products.subscribe(storeId, (ev, row) => onUpdate('products', ev, row)),
    sales.subscribe(storeId, (ev, row) => onUpdate('sales', ev, row)),
    debts.subscribe(storeId, (ev, row) => onUpdate('debts', ev, row)),
    orders.subscribe(storeId, (ev, row) => onUpdate('orders', ev, row)),
    rentals.subscribe(storeId, (ev, row) => onUpdate('rentals', ev, row)),
    installmentContracts.subscribe(storeId, (ev, row) => onUpdate('installments', ev, row)),
    expenses.subscribe(storeId, (ev, row) => onUpdate('expenses', ev, row)),
    productPromotions.subscribe(storeId, (ev, row) => onUpdate('promotions', ev, row)),
    activities.subscribe(storeId, (ev, row) => onUpdate('activities', ev, row))
  ];

  return () => cleanups.forEach(fn => { try { fn(); } catch (e) { } });
}

export default {
  isUUID,
  safeUUID,
  generateUUIDv4,
  StatusMappers,
  notifySyncEvent,
  stores,
  products,
  sales,
  debts,
  orders,
  rentals,
  installmentContracts,
  expenses,
  productPromotions,
  activities,
  storeEmployees,
  upsertSaleWithStock,
  cancelSaleWithStock,
  upsertRentalWithStock,
  deleteRentalWithStock,
  upsertInstallmentWithRelated,
  createPublicStorefrontOrder,
  loadStoreData,
  subscribeToStoreData
};
