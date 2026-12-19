// src/context/StoreContext.jsx
import React, { createContext, useContext, useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { useAuth } from './AuthContext';
import {
  STORE_TYPES,
  getStoreTypeById,
  RENTAL_ALLOWED_STORE_TYPES,
  isRentalSupportedStoreType,
  DEBTS_RESTRICTED_STORE_TYPES,
  isDebtsSupportedStoreType,
  INSTALLMENT_ALLOWED_STORE_TYPES,
  isInstallmentSupportedStoreType
} from '../config/storeTypes';
import {
  calculateInstallmentSummary,
  generateInstallmentSchedule,
  computeContractStatus,
  applyPaymentToContract,
  calculateInstallmentStats
} from '../utils/installmentUtils';
import {
  STORE_TYPE_IDS,
  STORE_TYPE_METADATA,
  getStoreTypeAdapter,
  getStoreProductFields,
  getStoreCategories,
  getStoreUnits,
  getStoreNavMenus,
  getStoreStatsConfig,
  getStoreInventoryConfig,
  getStoreSalesConfig,
  getStoreOrdersConfig
} from '../config/storeTypeAdapter';
import { fixAllOrders } from '../utils/fixOrders';
import { getLocalDateString, getOffsetDateString, isToday } from '../utils/dateUtils';
import { isReturnedSale, isDebtCollectionSale } from '../utils/financeUtils.js';
import { isAccountStoreOwner, updateUserRoleInSystem } from '../services/accountService';
import {
  syncStoreEmployeesWithAcceptedInvitations,
  getOwnerEmployeesAsync,
  fetchOwnerEmployeesCloud,
  verifyEmployeeMembershipCloud,
  getUserMailMessagesAsync,
  syncSingleInvitationRowToLocalStorage,
  removeInvitationFromLocalStorage,
  deactivateStoreEmployeeInvitations,
  markEmployeeDeletedOwnerWide,
  removeEmployeeFromOwnerLocalStores,
  getCombinedDeletedEmployees,
  isEmployeeInDeletedList,
  isEmployeeMatch,
  getOwnerDeletedEmployeesKey,
  saveStoreEmployeesToStorage,
  removeStoreEmployeeCloud
} from '../services/mailService';
import { supabase, isSupabaseConfigured } from '../lib/supabase';
import svcDB, {
  isUUID as isValidUUID,
  generateUUIDv4,
  subscribeToStoreData,
  loadStoreData,
  notifySyncEvent,
  upsertSaleWithStock,
  cancelSaleWithStock,
  upsertRentalWithStock,
  deleteRentalWithStock,
  upsertInstallmentWithRelated
} from '../services/supabaseDataService';
import {
  enqueueOutboxOp,
  removeOutboxOp,
  markOutboxOpAttempt,
  isRetryableCloudError,
  isInsufficientStockCloudError,
  rollbackRejectedSaleState,
  readOutboxQueue,
  getPendingOutboxCount,
  reconcileEntityWithCloud,
  hasPendingStockChangeForProduct,
  readPendingUndoDeletes,
  subscribeOutbox,
  getPendingTombstoneIds
} from '../services/syncOutbox';
import {
  inspectCloudJwtSessionState,
  createSingleFlightReconnectRunner
} from '../utils/cloudErrorUtils';
import { isMigrationDone, markMigrationDone, migrateStoreDataToCloud } from '../utils/localToCloudMigration';
import { validatePromotionDraft } from '../utils/promotionUtils';
import { calculateProductDiscountPricing, normalizeDiscountPercent } from '../utils/discountUtils';
import {
  roundStockQty,
  isGramUnit,
  isGramUnitProduct,
  resolveProductUnitWeightGrams,
  getProductTotalGrams,
  applyGramUnitStockDelta,
  formatGramUnitDualQty,
  formatDecimalCommaUZ
} from '../utils/weightUtils';
import { getDefaultStockThresholds, resolveProductStatus } from '../utils/stockThresholdUtils';
import { ORDER_STATUS, normalizeOrderStatus, isOrderOnTheWay, isOrderDelivered } from '../utils/orderStatusUtils';
import {
  mergeStoreCategories,
  resolveCanonicalCategory,
  normalizeCategoryDisplay,
  normalizeCategoryKey,
  isStandardCategory,
  extractCategoryTombstonesFromActivities
} from '../utils/categoryUtils';
import {
  buildStructuredActivity,
  buildProductDiffDetails,
  buildSaleActivitySummary,
  resolveActorRole,
  normalizePaymentMethodLabel,
  formatMoneyUZS,
  formatNumberUZS
} from '../utils/activityUtils';

export {
  RENTAL_ALLOWED_STORE_TYPES,
  isRentalSupportedStoreType,
  DEBTS_RESTRICTED_STORE_TYPES,
  isDebtsSupportedStoreType,
  INSTALLMENT_ALLOWED_STORE_TYPES,
  isInstallmentSupportedStoreType
};

const StoreContext = createContext();

// ═══════════════════════════════════════════════════════════════════════
// XAVFSIZLIK YORDAMCHI FUNKTSIYALARI (Security Helpers)
// ═══════════════════════════════════════════════════════════════════════

/**
 * Matnli kiritma uchun sanitizatsiya — XSS va script injection oldini olish.
 * React JSX oddiy matn sifatida render qiladi (dangerouslySetInnerHTML ishlatilmaydi),
 * lekin localStorage orqali boshqa sahifalarga o'tishi mumkin bo'lgan qiymatlarni tozalash muhim.
 */
const sanitizeTextInput = (value) => {
  if (value === null || value === undefined) return '';
  const str = String(value).trim();
  // Script teglarini va on* event handler atributlarini olib tashlash
  return str
    .replace(/<script[^>]*>.*?<\/script>/gi, '')
    .replace(/on\w+\s*=\s*(['"])[^'"]*\1/gi, '')
    .replace(/<[^>]*>/g, '') // Barcha HTML teglarini olib tashlash
    .trim();
};

/**
 * Moliyaviy raqam kiritmasini xavfsiz tozalash.
 * NaN, Infinity, manfiy qiymatlar va juda katta raqamlardan himoya.
 */
const sanitizeFinancialAmount = (value, { allowZero = true, maxAmount = 999_999_999_999 } = {}) => {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  const clamped = Math.max(0, Math.min(num, maxAmount));
  if (!allowZero && clamped === 0) return 0;
  return Math.round(clamped); // Butun so'mlarda ishlash
};

/**
 * Takroriy to'lov yuborishdan himoya (double-click / debounce)
 * Har bir tranzaksiya turi uchun oxirgi yuborish vaqtini saqlaydi.
 */
const _paymentSubmitTracker = new Map();
const PAYMENT_DEBOUNCE_MS = 1500; // 1.5 soniya oraliq

const checkPaymentDebounce = (transactionKey) => {
  const now = Date.now();
  const lastSubmit = _paymentSubmitTracker.get(transactionKey);
  if (lastSubmit && (now - lastSubmit) < PAYMENT_DEBOUNCE_MS) {
    return false; // Juda tez — rad etiladi
  }
  _paymentSubmitTracker.set(transactionKey, now);
  // Eski kalitlarni tozalash (5 daqiqadan eski)
  for (const [key, time] of _paymentSubmitTracker) {
    if (now - time > 300000) _paymentSubmitTracker.delete(key);
  }
  return true; // Ruxsat beriladi
};

const USER_STORES_KEY = 'savatchi_user_stores';
const ACTIVE_STORE_KEY = 'savatchi_selected_store';
const PRODUCTS_KEY = 'savatchi_products_';
const SALES_KEY = 'savatchi_sales_';
const DEBTS_KEY = 'savatchi_debts_';
const ORDERS_KEY = 'savatchi_orders_';
const EMPLOYEES_KEY = 'savatchi_employees_';
const ACTIVITIES_KEY = 'savatchi_activities_';
const RENTALS_KEY = 'savatchi_rentals_';
const INSTALLMENTS_KEY = 'savatchi_installments_';
const EXPENSES_KEY = 'savatchi_expenses_';
const PROMOTIONS_KEY = 'savatchi_promotions_';
const CATEGORIES_KEY = 'savatchi_categories_';
const DELETED_CATEGORIES_KEY = 'savatchi_deleted_categories_';
const CREATED_CATEGORIES_KEY = 'savatchi_created_categories_';

// User-scoped storage key generators for complete account data isolation
export const getUserStoresKey = (userId) => userId ? `savatchi_${userId}_user_stores` : USER_STORES_KEY;
export const getActiveStoreKey = (userId) => userId ? `savatchi_${userId}_selected_store` : ACTIVE_STORE_KEY;
export const getProductsKey = (userId, storeId) => userId ? `savatchi_${userId}_products_${storeId}` : `${PRODUCTS_KEY}${storeId}`;
export const getSalesKey = (userId, storeId) => userId ? `savatchi_${userId}_sales_${storeId}` : `${SALES_KEY}${storeId}`;
export const getDebtsKey = (userId, storeId) => userId ? `savatchi_${userId}_debts_${storeId}` : `${DEBTS_KEY}${storeId}`;
export const getOrdersKey = (userId, storeId) => userId ? `savatchi_${userId}_orders_${storeId}` : `${ORDERS_KEY}${storeId}`;
export const getEmployeesKey = (userId, storeId) => userId ? `savatchi_${userId}_employees_${storeId}` : `${EMPLOYEES_KEY}${storeId}`;
export const getActivitiesKey = (userId, storeId) => userId ? `savatchi_${userId}_activities_${storeId}` : `${ACTIVITIES_KEY}${storeId}`;
export const getRentalsKey = (userId, storeId) => userId ? `savatchi_${userId}_rentals_${storeId}` : `${RENTALS_KEY}${storeId}`;
export const getInstallmentsKey = (userId, storeId) => userId ? `savatchi_${userId}_installments_${storeId}` : `${INSTALLMENTS_KEY}${storeId}`;
export const getExpensesKey = (userId, storeId) => userId ? `savatchi_${userId}_expenses_${storeId}` : `${EXPENSES_KEY}${storeId}`;
export const getPromotionsKey = (userId, storeId) => userId ? `savatchi_${userId}_promotions_${storeId}` : `${PROMOTIONS_KEY}${storeId}`;
export const getCategoriesKey = (userId, storeId) => userId ? `savatchi_${userId}_categories_${storeId}` : `${CATEGORIES_KEY}${storeId}`;
export const getDeletedCategoriesKey = (userId, storeId) => userId ? `savatchi_${userId}_deleted_categories_${storeId}` : `${DELETED_CATEGORIES_KEY}${storeId}`;
export const getCreatedCategoriesKey = (userId, storeId) => userId ? `savatchi_${userId}_created_categories_${storeId}` : `${CREATED_CATEGORIES_KEY}${storeId}`;

// Storage helpers
export const loadUserStoresFromStorage = (userId, userEmail = null) => {
  if (!userId && !userEmail) return [];
  const normEmail = userEmail ? String(userEmail).trim().toLowerCase() : '';
  const strUserId = userId ? String(userId).trim() : '';

  try {
    let stores = [];
    let userScopedRaw = null;
    if (strUserId) {
      userScopedRaw = localStorage.getItem(getUserStoresKey(strUserId));
      if (userScopedRaw) {
        const parsed = JSON.parse(userScopedRaw);
        if (Array.isArray(parsed)) stores = [...parsed];
      }
    }
    // Backward compatibility: only migrate legacy stores if they belong to this user
    const legacy = localStorage.getItem(USER_STORES_KEY);
    if (legacy && strUserId) {
      const parsedLegacy = JSON.parse(legacy);
      if (Array.isArray(parsedLegacy)) {
        const owned = parsedLegacy.filter(s => s.ownerId && s.ownerId === strUserId);
        owned.forEach(s => {
          if (!stores.some(existing => existing.id === s.id)) {
            stores.push(s);
          }
        });
      }
    }

    const empCandidate = { id: strUserId, accountId: strUserId, userId: strUserId, email: normEmail };

    // O'chirilgan xodimlik do'konlarini (ham store, ham owner darajasida) xavfsiz tozalash
    stores = stores.filter(s => {
      if (!s.isEmployeeStore && s.role !== 'Xodim') return true;
      const combinedDel = getCombinedDeletedEmployees(s.id, s.ownerId);
      return !isEmployeeInDeletedList(empCandidate, combinedDel);
    });

    // 1. Xodim sifatida qabul qilingan takliflar orqali do'konlarni qo'shish (ID va EMAIL bo'yicha)
    try {
      const rawMsgs = localStorage.getItem('savatchi_mail_messages');
      if (rawMsgs) {
        const msgs = JSON.parse(rawMsgs);
        if (Array.isArray(msgs)) {
          const acceptedInvites = msgs.filter(m => {
            if (m.type !== 'staff_invitation' || m.status !== 'Qabul qilindi') return false;
            const toEmail = (m.toUser?.email || '').trim().toLowerCase();
            const toId = String(m.toUser?.id || m.toUser?.uid || '').trim();
            const matchId = strUserId && toId && (toId === strUserId);
            const matchEmail = normEmail && toEmail && (toEmail === normEmail);
            return matchId || matchEmail;
          });

          acceptedInvites.forEach(inv => {
            const combinedDel = getCombinedDeletedEmployees(inv.storeId, inv.fromUser?.id);
            const isDeleted = isEmployeeInDeletedList(empCandidate, combinedDel);

            if (!isDeleted && !stores.some(s => s.id === inv.storeId)) {
              stores.push({
                id: inv.storeId,
                name: inv.storeName || 'Savatchi Do‘koni',
                type: inv.storeType || 'food',
                ownerId: inv.fromUser?.id,
                ownerEmail: inv.fromUser?.email,
                role: 'Xodim',
                isEmployeeStore: true
              });
            }
          });
        }
      }
    } catch (e) {}

    // 2. Shuningdek barcha do'konlarning xodimlar ro'yxatidan qidirish (membership tekshiruvi)
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && key.startsWith('savatchi_employees_')) {
          const sId = key.replace('savatchi_employees_', '');

          const rawEmps = localStorage.getItem(key);
          if (rawEmps) {
            const empList = JSON.parse(rawEmps);
            if (Array.isArray(empList)) {
              const foundEmp = empList.find(e =>
                e.status === 'Faol' && (
                  (strUserId && (e.accountId === strUserId || e.userId === strUserId || e.id === strUserId)) ||
                  (normEmail && e.email && e.email.trim().toLowerCase() === normEmail)
                )
              );
              if (foundEmp && !stores.some(s => s.id === sId)) {
                let storeMeta = null;
                let resolvedOwnId = foundEmp.ownerId || null;
                try {
                  const rawAllMsgs = localStorage.getItem('savatchi_mail_messages');
                  if (rawAllMsgs) {
                    const allM = JSON.parse(rawAllMsgs);
                    const inv = allM.find(m => m.storeId === sId);
                    if (inv) {
                      resolvedOwnId = resolvedOwnId || inv.fromUser?.id;
                      storeMeta = {
                        id: sId,
                        name: inv.storeName || 'Savatchi Do‘koni',
                        type: inv.storeType || 'food',
                        ownerId: resolvedOwnId,
                        ownerEmail: inv.fromUser?.email,
                        role: foundEmp.role || 'Xodim',
                        isEmployeeStore: true
                      };
                    }
                  }
                } catch (e) {}

                const combinedDel = getCombinedDeletedEmployees(sId, resolvedOwnId);
                if (isEmployeeInDeletedList(empCandidate, combinedDel)) continue;

                if (!storeMeta) {
                  storeMeta = {
                    id: sId,
                    name: 'Savatchi Do‘koni',
                    type: 'food',
                    ownerId: resolvedOwnId || undefined,
                    role: foundEmp.role || 'Xodim',
                    isEmployeeStore: true
                  };
                }
                stores.push(storeMeta);
              }
            }
          }
        }
      }
    } catch (e) {}

    // 3. Xodim uchun: agar Do'kon egasi yangi yoki boshqa do'konni tanlagan bo'lsa,
    // o'sha egasining do'koni xodimning ruxsat etilgan do'konlariga xavfsiz qo'shiladi (Talab 1, 6)
    try {
      const employeeOwners = new Set();
      stores.forEach(s => {
        if ((s.isEmployeeStore || s.role === 'Xodim') && s.ownerId) {
          employeeOwners.add(String(s.ownerId).trim());
        }
      });

      employeeOwners.forEach(ownId => {
        // Agar xodim ushbu egadan o'chirilgan bo'lsa, hech qanday do'kon qo'shilmaydi
        if (isEmployeeInDeletedList(empCandidate, getCombinedDeletedEmployees(null, ownId))) {
          return;
        }
        const ownerActiveId = localStorage.getItem(getActiveStoreKey(ownId)) ||
                              localStorage.getItem(`savatchi_owner_${ownId}_active_store`);
        if (ownerActiveId && !stores.some(s => s.id === ownerActiveId)) {
          if (isEmployeeInDeletedList(empCandidate, getCombinedDeletedEmployees(ownerActiveId, ownId))) {
            return;
          }
          let ownerStoreObj = null;
          const rawOwnerStores = localStorage.getItem(getUserStoresKey(ownId));
          if (rawOwnerStores) {
            const parsed = JSON.parse(rawOwnerStores);
            if (Array.isArray(parsed)) {
              ownerStoreObj = parsed.find(s => s.id === ownerActiveId);
            }
          }
          if (ownerStoreObj) {
            // Begona owner do'koni bo'lmasligi qat'iy tekshiriladi (Talab 6)
            if (!ownerStoreObj.ownerId || String(ownerStoreObj.ownerId).trim() === ownId) {
              stores.push({
                id: ownerStoreObj.id,
                name: ownerStoreObj.name || 'Savatchi Do‘koni',
                type: ownerStoreObj.type || 'food',
                emoji: ownerStoreObj.emoji || '🏪',
                ownerId: ownId,
                ownerEmail: ownerStoreObj.ownerEmail,
                role: 'Xodim',
                isEmployeeStore: true
              });
            }
          }
        }
      });
    } catch (e) {}

    if (strUserId && (stores.length > 0 || userScopedRaw !== null)) {
      localStorage.setItem(getUserStoresKey(strUserId), JSON.stringify(stores));
    }
    return stores;
  } catch (e) {
    console.error('Error reading user stores:', e);
  }
  return [];
};

export const loadActiveStoreIdFromStorage = (userId, stores, userEmail = null) => {
  if (!stores || stores.length === 0) return null;
  const strUserId = userId ? String(userId).trim() : '';

  try {
    // 1. Agar foydalanuvchi Xodim bo'lsa: uning faol do'koni FAQAT va FAQAT Do'kon egasining faol tanlovi bilan belgilanadi (Talab 1, 4, 8)
    const employeeStore = stores.find(s => s.isEmployeeStore || s.role === 'Xodim');
    if (employeeStore && employeeStore.ownerId) {
      const ownerId = String(employeeStore.ownerId).trim();
      const ownerActive = localStorage.getItem(getActiveStoreKey(ownerId)) ||
                          localStorage.getItem(`savatchi_owner_${ownerId}_active_store`);
      if (ownerActive && stores.some(s => s.id === ownerActive)) {
        return ownerActive;
      }
    }

    // 2. Do'kon egasi yoki oddiy foydalanuvchi uchun o'zining saqlangan do'koni
    if (strUserId) {
      const saved = localStorage.getItem(getActiveStoreKey(strUserId));
      if (saved && stores.some(s => s.id === saved)) {
        return saved;
      }
    }

    // 3. Xodim do'koni fallback
    if (employeeStore?.id) {
      return employeeStore.id;
    }

    // 4. Default fallback: user's first available store
    if (stores[0]?.id) {
      return stores[0].id;
    }
  } catch (e) {}
  return null;
};

// Default initial stores for each of the 9 store types
const DEFAULT_USER_STORES = [
  { id: 'store_food', name: 'Savatchi Oziq-ovqat', type: 'food' },
  { id: 'store_phone', name: 'Savatchi Telefon & Gadjet', type: 'phone' },
  { id: 'store_clothing', name: 'Savatchi Kiyim-kechak', type: 'clothing' },
  { id: 'store_cosmetics', name: 'Savatchi Kosmetika & Parfyum', type: 'cosmetics' },
  { id: 'store_construction', name: 'Savatchi Qurilish Mollari', type: 'construction' },
  { id: 'store_household', name: 'Savatchi Uy-ro‘zg‘or', type: 'household' },
  { id: 'store_sport', name: 'Savatchi Sport Jihozlari', type: 'sport' },
  { id: 'store_accessories', name: 'Savatchi Aksessuarlar', type: 'accessories' },
  { id: 'store_flower', name: 'Savatchi Gul Do‘koni', type: 'flower' },
];

// Helper to generate realistic initial sales for a store type
const generateSalesForStore = (cfg) => {
  const now = new Date();
  const today = getLocalDateString(now);
  const curH = now.getHours();

  // Create times that are in the past relative to current local time
  const t1 = curH > 9 ? `${String(Math.max(8, curH - 1)).padStart(2, '0')}:42` : '08:42';
  const t2 = curH > 10 ? `${String(Math.max(8, curH - 2)).padStart(2, '0')}:10` : '08:25';
  const t3 = curH > 11 ? `${String(Math.max(8, curH - 3)).padStart(2, '0')}:30` : '08:10';

  const p1 = cfg.sampleProducts?.[0] || { id: 'p1', name: 'Mahsulot 1', price: 25000, costPrice: 18000, unit: 'dona' };
  const p2 = cfg.sampleProducts?.[1] || { id: 'p2', name: 'Mahsulot 2', price: 45000, costPrice: 32000, unit: 'dona' };
  const p3 = cfg.sampleProducts?.[2] || { id: 'p3', name: 'Mahsulot 3', price: 12000, costPrice: 9000, unit: 'dona' };
  return [
    { id: 's1', productId: p1.id, time: t1, date: today, product: p1.name, qty: 2, unit: p1.unit || 'dona', price: p1.price, costPrice: p1.costPrice, total: p1.price * 2, seller: 'Ali Valiyev', paymentType: 'Naqd' },
    { id: 's2', productId: p2.id, time: t2, date: today, product: p2.name, qty: 1, unit: p2.unit || 'dona', price: p2.price, costPrice: p2.costPrice, total: p2.price, seller: 'Sardor Rahimov', paymentType: 'Karta' },
    { id: 's3', productId: p3.id, time: t3, date: today, product: p3.name, qty: 3, unit: p3.unit || 'dona', price: p3.price, costPrice: p3.costPrice, total: p3.price * 3, seller: 'Azizbek', paymentType: 'Naqd' },
  ];
};

// Helper to generate realistic initial debts for a store type
const generateDebtsForStore = (cfg) => {
  const p1 = cfg.sampleProducts?.[0]?.name || cfg.name;
  return [
    { id: 'd1', name: 'Azizbek Rahimov', phone: '+998 90 123 45 67', amount: 80000, originalAmount: 80000, paidAmount: 0, givenDate: '2024-08-21', dueDate: '2024-08-31', status: 'Kechikkan', isPaid: false, note: `${p1} xaridi uchun`, daysOverdue: 10 },
    { id: 'd2', name: 'Jasur Mirzayev', phone: '+998 93 987 65 43', amount: 150000, originalAmount: 150000, paidAmount: 0, givenDate: '2024-08-28', dueDate: '2024-09-05', status: 'Kutilmoqda', isPaid: false, note: `${cfg.name} tovarlari`, daysOverdue: 0 },
    { id: 'd3', name: 'Rustam Usta', phone: '+998 97 555 44 33', amount: 220000, originalAmount: 300000, paidAmount: 80000, givenDate: '2024-08-15', dueDate: '2024-08-31', status: 'Bugun to‘lanishi kerak', isPaid: false, note: `Do‘kon xarajatlari`, daysOverdue: 0 },
    { id: 'd4', name: 'Bobur Salimov', phone: '+998 90 456 78 90', amount: 0, originalAmount: 200000, paidAmount: 200000, givenDate: '2024-08-10', dueDate: '2024-08-20', status: 'Qarz to‘landi', isPaid: true, note: 'To‘liq yopilgan qarz', daysOverdue: 0, closedDate: '2024-08-20' }
  ];
};

// Helper to generate realistic initial orders for a store type
const generateOrdersForStore = (cfg) => {
  const today = getLocalDateString();
  const yesterday = getOffsetDateString(-1);
  const p1 = cfg.sampleProducts?.[0]?.name || 'Mahsulot';
  const p2 = cfg.sampleProducts?.[1]?.name || 'Mahsulot 2';
  return [
    { id: 'ORD-1048', product: p1, supplier: cfg.name + " Ta'minot MCHJ", customerName: cfg.name + " Ta'minot MCHJ", date: today, qty: '50 dona', total: 750000, status: ORDER_STATUS.ON_THE_WAY },
    { id: 'ORD-1047', product: p2, supplier: 'Distribyutor Servis', customerName: 'Distribyutor Servis', date: yesterday, qty: '20 dona', total: 420000, status: ORDER_STATUS.DELIVERED },
  ];
};

// Helper to generate realistic initial activities for a store type
const generateActivitiesForStore = (cfg) => {
  const p1 = cfg.sampleProducts?.[0]?.name || 'Mahsulot';
  return [
    { id: 'act-1', user: 'Ali', initial: 'A', bg: 'bg-blue-500', action: `${p1} yangilandi`, detail: `Ombor miqdori yangilandi`, category: 'Ombor', time: '16:42', date: '31-avgust 2024', timestamp: Date.now() - 1000 * 60 * 18 },
    { id: 'act-2', user: 'Anvar', initial: 'A', bg: 'bg-emerald-500', action: 'Qarzdorlik miqdorini kiritdi', detail: 'Aziz qarzi: 80 000 so‘m', category: 'Qarz', time: '16:38', date: '31-avgust 2024', timestamp: Date.now() - 1000 * 60 * 22 },
    { id: 'act-3', user: 'Sardor', initial: 'S', bg: 'bg-amber-500', action: 'Yangi savdo amalga oshirdi', detail: `${p1} sotildi`, category: 'Savdo', time: '16:10', date: '31-avgust 2024', timestamp: Date.now() - 1000 * 60 * 50 },
  ];
};

// Helper to generate realistic initial installment contracts for clothing and other supported stores
const generateInstallmentsForStore = (storeOrCfg) => {
  const sType = storeOrCfg?.type || storeOrCfg?.id || 'clothing';
  const today = getLocalDateString();
  const nextMonth = getOffsetDateString(30);
  const twoMonthsAgo = getOffsetDateString(-60);
  const oneMonthAgo = getOffsetDateString(-30);

  if (sType === 'clothing') {
    return [
      {
        id: 'inst-cl-1001',
        contractNumber: 'MT-1001',
        storeId: storeOrCfg.id || 'store_clothing',
        storeType: 'clothing',
        customerId: 'cust-cl-1',
        customerName: 'Dilshod Karimov',
        customerPhone: '+998 90 123 45 67',
        items: [
          { productId: 'p1', name: 'Erkaklar polo futbolkasi', price: 180000, qty: 1, unit: 'dona', size: 'L', color: 'Ko‘k', gender: 'Erkaklar', total: 180000 },
          { productId: 'p2', name: 'Erkaklar jinsi shimi', price: 320000, qty: 1, unit: 'dona', size: '32', color: 'To‘q ko‘k', gender: 'Erkaklar', total: 320000 },
          { productId: 'p4', name: 'Nike Air Force 1', price: 650000, qty: 1, unit: 'juft', size: '42', color: 'Oq', gender: 'Uniseks', total: 650000 },
          { productId: 'p5', name: 'Ayollar kechki ko‘ylagi', price: 450000, qty: 1, unit: 'dona', size: 'M', color: 'Qizil', gender: 'Ayollar', total: 450000 }
        ],
        productsSummary: 'Erkaklar polo futbolkasi [L, Ko‘k] (1 dona), Erkaklar jinsi shimi [32, To‘q ko‘k] (1 dona), Nike Air Force 1 [42, Oq] (1 juft)',
        subtotal: 1200000,
        discount: 0,
        totalAmount: 1200000,
        downPayment: 300000,
        totalPaid: 300000,
        remainingAmount: 900000,
        paymentCount: 3,
        frequency: 'monthly',
        firstPaymentDate: nextMonth,
        schedule: [
          { id: 'sch-cl-1', installmentIndex: 1, dueDate: nextMonth, amount: 300000, paidAmount: 0, isPaid: false, status: 'pending' },
          { id: 'sch-cl-2', installmentIndex: 2, dueDate: getOffsetDateString(60), amount: 300000, paidAmount: 0, isPaid: false, status: 'pending' },
          { id: 'sch-cl-3', installmentIndex: 3, dueDate: getOffsetDateString(90), amount: 300000, paidAmount: 0, isPaid: false, status: 'pending' }
        ],
        payments: [
          { id: 'pay-cl-1', contractId: 'inst-cl-1001', amount: 300000, date: today, paymentMethod: 'Naqd', note: 'Boshlang‘ich to‘lov', collectedBy: 'Ali Valiyev', createdAt: new Date().toISOString() }
        ],
        notes: 'Kiyimlar to‘plami bo‘yicha 3 oylik muddatli to‘lov shartnomasi',
        status: 'active',
        createdByName: 'Ali Valiyev',
        createdAt: today,
        updatedAt: new Date().toISOString()
      },
      {
        id: 'inst-cl-1002',
        contractNumber: 'MT-1002',
        storeId: storeOrCfg.id || 'store_clothing',
        storeType: 'clothing',
        customerId: 'cust-cl-2',
        customerName: 'Malika Umarova',
        customerPhone: '+998 93 456 78 90',
        items: [
          { productId: 'p5', name: 'Ayollar kechki ko‘ylagi', price: 450000, qty: 1, unit: 'dona', size: 'M', color: 'Qizil', gender: 'Ayollar', total: 450000 }
        ],
        productsSummary: 'Ayollar kechki ko‘ylagi [M, Qizil] (1 dona)',
        subtotal: 450000,
        discount: 0,
        totalAmount: 450000,
        downPayment: 150000,
        totalPaid: 450000,
        remainingAmount: 0,
        paymentCount: 2,
        frequency: 'monthly',
        firstPaymentDate: oneMonthAgo,
        schedule: [
          { id: 'sch-cl-2-1', installmentIndex: 1, dueDate: oneMonthAgo, amount: 150000, paidAmount: 150000, isPaid: true, paidDate: oneMonthAgo, status: 'paid' },
          { id: 'sch-cl-2-2', installmentIndex: 2, dueDate: today, amount: 150000, paidAmount: 150000, isPaid: true, paidDate: today, status: 'paid' }
        ],
        payments: [
          { id: 'pay-cl-2-1', contractId: 'inst-cl-1002', amount: 150000, date: twoMonthsAgo, paymentMethod: 'Naqd', note: 'Boshlang‘ich to‘lov', collectedBy: 'Ali Valiyev', createdAt: new Date().toISOString() },
          { id: 'pay-cl-2-2', contractId: 'inst-cl-1002', amount: 150000, date: oneMonthAgo, paymentMethod: 'Karta', note: '1-oy to‘lovi', collectedBy: 'Ali Valiyev', createdAt: new Date().toISOString() },
          { id: 'pay-cl-2-3', contractId: 'inst-cl-1002', amount: 150000, date: today, paymentMethod: 'Naqd', note: 'Yakuniy to‘lov', collectedBy: 'Ali Valiyev', createdAt: new Date().toISOString() }
        ],
        notes: 'To‘liq to‘langan shartnoma',
        status: 'completed',
        createdByName: 'Ali Valiyev',
        createdAt: twoMonthsAgo,
        updatedAt: new Date().toISOString()
      },
      {
        id: 'inst-cl-1003',
        contractNumber: 'MT-1003',
        storeId: storeOrCfg.id || 'store_clothing',
        storeType: 'clothing',
        customerId: 'cust-cl-3',
        customerName: 'Jasur Mirzayev',
        customerPhone: '+998 97 765 43 21',
        items: [
          { productId: 'p3', name: 'Qishki kurtka Zara', price: 850000, qty: 1, unit: 'dona', size: 'XL', color: 'Qora', gender: 'Erkaklar', total: 850000 }
        ],
        productsSummary: 'Qishki kurtka Zara [XL, Qora] (1 dona)',
        subtotal: 850000,
        discount: 0,
        totalAmount: 850000,
        downPayment: 250000,
        totalPaid: 250000,
        remainingAmount: 600000,
        paymentCount: 3,
        frequency: 'monthly',
        firstPaymentDate: getOffsetDateString(-5),
        schedule: [
          { id: 'sch-cl-3-1', installmentIndex: 1, dueDate: getOffsetDateString(-5), amount: 200000, paidAmount: 0, isPaid: false, status: 'overdue' },
          { id: 'sch-cl-3-2', installmentIndex: 2, dueDate: getOffsetDateString(25), amount: 200000, paidAmount: 0, isPaid: false, status: 'pending' },
          { id: 'sch-cl-3-3', installmentIndex: 3, dueDate: getOffsetDateString(55), amount: 200000, paidAmount: 0, isPaid: false, status: 'pending' }
        ],
        payments: [
          { id: 'pay-cl-3-1', contractId: 'inst-cl-1003', amount: 250000, date: getOffsetDateString(-35), paymentMethod: 'Naqd', note: 'Boshlang‘ich to‘lov', collectedBy: 'Ali Valiyev', createdAt: new Date().toISOString() }
        ],
        notes: 'Kurtka shartnomasi (to‘lov kechikmoqda)',
        status: 'overdue',
        createdByName: 'Ali Valiyev',
        createdAt: getOffsetDateString(-35),
        updatedAt: new Date().toISOString()
      }
    ];
  }

  return [];
};

export const StoreProvider = ({ children }) => {
  // === LOGGED-IN USER INFO (from AuthContext) ===
  const { user: authUser, updateUserProfile } = useAuth();

  // Haqiqiy tizimga kirgan foydalanuvchi ID va ismi
  const currentUserId = authUser?.id || authUser?.uid || null;
  const currentUserEmail = authUser?.email || null;
  const currentUserName = authUser?.displayName || authUser?.firstName || authUser?.email?.split('@')[0] || 'Foydalanuvchi';

  // 1. User's stores list (Multi-Store Architecture - Scoped strictly to authenticated user)
  const [userStores, setUserStores] = useState(() => {
    return loadUserStoresFromStorage(currentUserId, currentUserEmail);
  });

  // 2. Currently selected store ID (Scoped strictly to authenticated user)
  const [selectedStoreId, setSelectedStoreId] = useState(() => {
    const stores = loadUserStoresFromStorage(currentUserId, currentUserEmail);
    return loadActiveStoreIdFromStorage(currentUserId, stores, currentUserEmail);
  });
  const selectedStoreIdRef = useRef(selectedStoreId);
  selectedStoreIdRef.current = selectedStoreId;

  // Current store object: null/empty fallback if new account has not chosen a store yet
  const currentStore = useMemo(() => {
    if (selectedStoreId && userStores.length > 0) {
      const found = userStores.find(s => s.id === selectedStoreId || s.type === selectedStoreId);
      if (found) return found;
    }
    if (userStores && userStores.length > 0) {
      return userStores[0];
    }
    return {
      id: null,
      name: '',
      type: 'food',
      emoji: '🛒',
      ownerId: currentUserId,
      ownerEmail: authUser?.email || '',
      isInitialEmpty: true
    };
  }, [userStores, selectedStoreId, currentUserId, authUser?.email]);

  const storeType = currentStore?.type || 'food';
  const storeConfig = getStoreTypeById(storeType);
  const activeStoreId = currentStore?.id || null;
  const loadedStoreIdRef = useRef(activeStoreId);
  const activeStoreIdRef = useRef(activeStoreId);
  activeStoreIdRef.current = activeStoreId;
  const activeUserIdRef = useRef(currentUserId);
  activeUserIdRef.current = currentUserId;
  const authUserRef = useRef(authUser);
  authUserRef.current = authUser;
  const currentStoreRef = useRef(currentStore);
  currentStoreRef.current = currentStore;
  const userStoresRef = useRef(userStores);
  userStoresRef.current = userStores;
  const isOwnerRef = useRef(false);
  const isEmployeeRef = useRef(false);
  const userRoleRef = useRef('Egasi');

  // Dedicated hydration handshake refs for userStores, store data, and sales persistence protection
  const userStoresHydratedUserRef = useRef(null);
  const userStoresPendingLoadRef = useRef(null);
  const hydratedScopeRef = useRef(null);
  const pendingHydrationRef = useRef(null);
  const salesHydratedScopeRef = useRef(null);
  const salesPendingLoadRef = useRef(null);
  const entityPendingLoadRef = useRef({ scope: null, loaded: {} });
  const ensuredStoreIdsRef = useRef(new Set());
  const ensureStorePromisesRef = useRef(new Map());
  const ensureStoreFnRef = useRef(null);
  const flushLockRef = useRef(null);
  const reconnectInFlightRef = useRef(null);

  const [storesHydrated, setStoresHydrated] = useState(() => !isSupabaseConfigured || !currentUserId || !isValidUUID(currentUserId));
  const [cloudHydrationStatus, setCloudHydrationStatus] = useState('idle');
  const [cloudErrors, setCloudErrors] = useState({});
  const [pendingSyncCount, setPendingSyncCount] = useState(() => getPendingOutboxCount(currentUserId, activeStoreId));

  // Sync state when currentUserId or currentUserEmail changes (account switch, new login, logout)
  useEffect(() => {
    if (!currentUserId && !currentUserEmail) {
      setUserStores([]);
      selectedStoreIdRef.current = null;
      setSelectedStoreId(null);
      loadedStoreIdRef.current = null;
      hydratedScopeRef.current = null;
      pendingHydrationRef.current = null;
      userStoresHydratedUserRef.current = null;
      userStoresPendingLoadRef.current = null;
      salesHydratedScopeRef.current = null;
      salesPendingLoadRef.current = null;
      ensuredStoreIdsRef.current.clear();
      ensuredStoreIdsRef.current.clear();
      return;
    }
    const stores = loadUserStoresFromStorage(currentUserId, currentUserEmail);
    userStoresPendingLoadRef.current = { userId: currentUserId, data: stores };
    userStoresHydratedUserRef.current = null;
    setUserStores(stores);
    const activeId = loadActiveStoreIdFromStorage(currentUserId, stores, currentUserEmail);
    selectedStoreIdRef.current = activeId;
    activeStoreIdRef.current = activeId;
    setSelectedStoreId(activeId);
    loadedStoreIdRef.current = null;
    hydratedScopeRef.current = null;
    pendingHydrationRef.current = null;
    salesHydratedScopeRef.current = null;
    salesPendingLoadRef.current = null;
  }, [currentUserId, currentUserEmail]);

  // Handle explicit logout event from AuthContext
  useEffect(() => {
    const handleLogout = () => {
      setUserStores([]);
      selectedStoreIdRef.current = null;
      setSelectedStoreId(null);
      setProducts([]);
      setSales([]);
      setDebts([]);
      setOrders([]);
      setEmployees([]);
      setActivities([]);
      setRentals([]);
      setInstallments([]);
      setExpenses([]);
      setPromotions([]);
      setCustomCategories([]);
      setDeletedCategoryTimestamps({});
      setCreatedCategoryTimestamps({});
      loadedStoreIdRef.current = null;
      hydratedScopeRef.current = null;
      pendingHydrationRef.current = null;
      userStoresHydratedUserRef.current = null;
      userStoresPendingLoadRef.current = null;
      salesHydratedScopeRef.current = null;
      salesPendingLoadRef.current = null;
      ensuredStoreIdsRef.current.clear();
    };
    window.addEventListener('savatchi_user_logged_out', handleLogout);
    return () => window.removeEventListener('savatchi_user_logged_out', handleLogout);
  }, []);

  // Xodimlar ro'yxatini tozalash: do'kon egasi o'zi xodim kartasi bo'lib qolmasligi va
  // xodim kartasiga adashib "Do'kon egasi" roli berilgan bo'lsa uni xodim roliga to'g'rilash
  const sanitizeStoreEmployees = (list, sOwnerId, sOwnerEmail) => {
    if (!Array.isArray(list)) return [];
    const myId = String(authUser?.id || authUser?.uid || '').trim();
    const myEmail = (authUser?.email || '').trim().toLowerCase();
    const storeOwnId = String(sOwnerId || currentStore?.ownerId || myId || '').trim();
    const storeOwnEmail = (sOwnerEmail || currentStore?.ownerEmail || myEmail || '').trim().toLowerCase();

    return list
      .filter(emp => {
        if (!emp) return false;
        const eId = String(emp.accountId || emp.userId || emp.id || '').trim();
        const eEmail = (emp.email || '').trim().toLowerCase();

        // 1. Haqiqiy do'kon egasi xodimlar ro'yxatida oddiy xodim kartasi sifatida saqlanmaydi
        if (storeOwnId && eId && storeOwnId === eId) return false;
        if (storeOwnEmail && eEmail && storeOwnEmail === eEmail) return false;
        if (myId && eId && myId === eId) return false;
        if (myEmail && eEmail && myEmail === eEmail) return false;

        return true;
      })
      .map(emp => {
        // 2. Birinchi xodim yoki boshqa xodimga adashib "Do'kon egasi" roli berilgan bo'lsa, xodim roliga to'g'rilash
        if (emp.role === "Do'kon egasi" || emp.role === "Do‘kon egasi" || emp.role === "Magazin egasi") {
          return { ...emp, role: "Xodim" };
        }
        return emp;
      });
  };

  // 5 soniyalik o'chirishni bekor qilish uchun vaqtincha yashirilgan elementlar ID lari (F5 / PWA ga chidamli)
  const restoredCancelledSaleIdsRef = useRef(new Set());
  const cancellingSaleIdsRef = useRef(new Set());
  const [pendingDeleteIds, setPendingDeleteIds] = useState(() => {
    const uid = authUser?.id || authUser?.uid || null;
    if (!uid) return new Set();
    const pending = readPendingUndoDeletes(uid).filter(p => !activeStoreId || p.storeId === activeStoreId);
    return new Set(pending.map(p => p.itemId).filter(Boolean));
  });

  const isItemPendingDelete = useCallback((id) => {
    return pendingDeleteIds.has(id);
  }, [pendingDeleteIds]);

  const setItemPendingDelete = useCallback((id, isPending) => {
    setPendingDeleteIds(prev => {
      const next = new Set(prev);
      if (isPending) {
        next.add(id);
      } else {
        next.delete(id);
      }
      return next;
    });
  }, []);

  // Helper to load data scoped to store owner (shared between owner and employees)
  const getScopedStoreData = (getterFn, legacyPrefix, sId, storeObj) => {
    if (!sId) return null;
    try {
      const effOwnerId = storeObj?.ownerId || currentUserId;
      if (effOwnerId) {
        const saved = localStorage.getItem(getterFn(effOwnerId, sId));
        if (saved) return JSON.parse(saved);
      }
      if (currentUserId && effOwnerId !== currentUserId) {
        const savedCur = localStorage.getItem(getterFn(currentUserId, sId));
        if (savedCur) return JSON.parse(savedCur);
      }
      const legacy = localStorage.getItem(legacyPrefix + sId);
      if (legacy) return JSON.parse(legacy);
    } catch (e) {}
    return null;
  };

  // 3. Isolated State per storeId and authenticated user (Shared between Owner and Store Staff)
  const [products, setProducts] = useState(() => {
    if (!currentUserId || !activeStoreId) return [];
    return getScopedStoreData(getProductsKey, PRODUCTS_KEY, activeStoreId, currentStore) || [];
  });

  const [sales, setSales] = useState(() => {
    if (!currentUserId || !activeStoreId) return [];
    return getScopedStoreData(getSalesKey, SALES_KEY, activeStoreId, currentStore) || [];
  });

  const [debts, setDebts] = useState(() => {
    if (!currentUserId || !activeStoreId) return [];
    return getScopedStoreData(getDebtsKey, DEBTS_KEY, activeStoreId, currentStore) || [];
  });

  const [orders, setOrders] = useState(() => {
    if (!currentUserId || !activeStoreId) return [];
    return getScopedStoreData(getOrdersKey, ORDERS_KEY, activeStoreId, currentStore) || [];
  });

  const [employees, setEmployees] = useState(() => {
    if (!currentUserId || !activeStoreId) return [];
    try {
      // Owner-Wide (2.0): ownerIdHint ni uzatish
      const ownerIdHint = currentStore?.ownerId || null;
      const syncd = syncStoreEmployeesWithAcceptedInvitations(activeStoreId, ownerIdHint);
      if (syncd && syncd.length > 0) return sanitizeStoreEmployees(syncd, currentStore?.ownerId, currentStore?.ownerEmail);
      const data = getScopedStoreData(getEmployeesKey, EMPLOYEES_KEY, activeStoreId, currentStore);
      if (Array.isArray(data)) return sanitizeStoreEmployees(data, currentStore?.ownerId, currentStore?.ownerEmail);
    } catch (e) {}
    return [];
  });

  const [activities, setActivities] = useState(() => {
    if (!currentUserId || !activeStoreId) return [];
    return getScopedStoreData(getActivitiesKey, ACTIVITIES_KEY, activeStoreId, currentStore) || [];
  });

  const [rentals, setRentals] = useState(() => {
    if (!currentUserId || !activeStoreId) return [];
    return getScopedStoreData(getRentalsKey, RENTALS_KEY, activeStoreId, currentStore) || [];
  });

  const [installments, setInstallments] = useState(() => {
    if (!currentUserId || !activeStoreId) return [];
    return getScopedStoreData(getInstallmentsKey, INSTALLMENTS_KEY, activeStoreId, currentStore) || [];
  });

  const [expenses, setExpenses] = useState(() => {
    if (!currentUserId || !activeStoreId) return [];
    return getScopedStoreData(getExpensesKey, EXPENSES_KEY, activeStoreId, currentStore) || [];
  });

  const [promotions, setPromotions] = useState(() => {
    if (!currentUserId || !activeStoreId) return [];
    return getScopedStoreData(getPromotionsKey, PROMOTIONS_KEY, activeStoreId, currentStore) || [];
  });

  const [customCategories, setCustomCategories] = useState(() => {
    if (!currentUserId || !activeStoreId) return [];
    return getScopedStoreData(getCategoriesKey, CATEGORIES_KEY, activeStoreId, currentStore) || [];
  });

  const [deletedCategoryTimestamps, setDeletedCategoryTimestamps] = useState(() => {
    if (!currentUserId || !activeStoreId) return {};
    return getScopedStoreData(getDeletedCategoriesKey, DELETED_CATEGORIES_KEY, activeStoreId, currentStore) || {};
  });

  const [createdCategoryTimestamps, setCreatedCategoryTimestamps] = useState(() => {
    if (!currentUserId || !activeStoreId) return {};
    return getScopedStoreData(getCreatedCategoriesKey, CREATED_CATEGORIES_KEY, activeStoreId, currentStore) || {};
  });

  useEffect(() => {
    if (!currentUserId || !activeStoreId) {
      setCustomCategories([]);
      setDeletedCategoryTimestamps({});
      setCreatedCategoryTimestamps({});
      return;
    }
    const loaded = getScopedStoreData(getCategoriesKey, CATEGORIES_KEY, activeStoreId, currentStore);
    const loadedDel = getScopedStoreData(getDeletedCategoriesKey, DELETED_CATEGORIES_KEY, activeStoreId, currentStore);
    const loadedCre = getScopedStoreData(getCreatedCategoriesKey, CREATED_CATEGORIES_KEY, activeStoreId, currentStore);
    setCustomCategories(Array.isArray(loaded) ? loaded : []);
    setDeletedCategoryTimestamps(loadedDel && typeof loadedDel === 'object' && !Array.isArray(loadedDel) ? loadedDel : {});
    setCreatedCategoryTimestamps(loadedCre && typeof loadedCre === 'object' && !Array.isArray(loadedCre) ? loadedCre : {});
  }, [currentUserId, activeStoreId, currentStore?.ownerId]);

  const effectiveDeletedCategoryTimestamps = useMemo(() => {
    const merged = { ...(deletedCategoryTimestamps || {}) };
    const activityTombstones = extractCategoryTombstonesFromActivities(activities, activeStoreId);
    for (const [k, ts] of Object.entries(activityTombstones)) {
      if (!merged[k] || ts > merged[k]) {
        merged[k] = ts;
      }
    }
    return merged;
  }, [deletedCategoryTimestamps, activities, activeStoreId]);

  // Boshqa qurilmadan kelgan kategoriya o'chirish hodisasi (activities tombstone) mahalliy keshdan ham tozalansin
  useEffect(() => {
    if (!currentUserId || !activeStoreId) return;
    if (!Array.isArray(customCategories) || customCategories.length === 0) return;
    const filtered = customCategories.filter((cat) => {
      const k = normalizeCategoryKey(cat);
      if (!k) return false;
      const delTs = Number(effectiveDeletedCategoryTimestamps[k]) || 0;
      const creTs = Number(createdCategoryTimestamps[k]) || 0;
      return !(delTs > 0 && delTs >= creTs);
    });
    if (filtered.length !== customCategories.length) {
      setCustomCategories(filtered);
      try {
        const effOwnerId = currentStore?.ownerId || currentUserId;
        if (effOwnerId && activeStoreId) {
          localStorage.setItem(getCategoriesKey(effOwnerId, activeStoreId), JSON.stringify(filtered));
        }
      } catch (e) {}
    }
  }, [customCategories, effectiveDeletedCategoryTimestamps, createdCategoryTimestamps, currentUserId, activeStoreId, currentStore?.ownerId]);

  const storeCategories = useMemo(
    () =>
      mergeStoreCategories(
        storeConfig?.categories,
        products,
        customCategories,
        effectiveDeletedCategoryTimestamps,
        createdCategoryTimestamps
      ),
    [storeConfig, products, customCategories, effectiveDeletedCategoryTimestamps, createdCategoryTimestamps]
  );

  const addStoreCategory = useCallback((rawName) => {
    const resolved = resolveCanonicalCategory(rawName, storeCategories);
    if (resolved.isEmpty) return '';
    const key = normalizeCategoryKey(resolved.value);
    const sId = currentStoreRef.current?.id || activeStoreIdRef.current;
    const effOwnerId = currentStoreRef.current?.ownerId || activeUserIdRef.current;
    const delTs = Number(effectiveDeletedCategoryTimestamps[key]) || 0;
    const createdTs = Math.max(Date.now(), delTs + 1);

    if (!resolved.isDuplicate) {
      setCreatedCategoryTimestamps((prev) => {
        const next = { ...(prev || {}), [key]: createdTs };
        try {
          if (sId && effOwnerId) {
            localStorage.setItem(getCreatedCategoriesKey(effOwnerId, sId), JSON.stringify(next));
          }
        } catch (e) {}
        return next;
      });
      setCustomCategories((prev) => {
        const next = mergeStoreCategories([], [], [...(Array.isArray(prev) ? prev : []), resolved.value]);
        try {
          if (sId && effOwnerId) {
            localStorage.setItem(getCategoriesKey(effOwnerId, sId), JSON.stringify(next));
          }
        } catch (e) {}
        return next;
      });
    }
    return resolved.value;
  }, [storeCategories, effectiveDeletedCategoryTimestamps]);

  const deleteStoreCategory = useCallback(async (rawName) => {
    const display = normalizeCategoryDisplay(rawName);
    const key = normalizeCategoryKey(display);
    if (!display || !key) {
      return { ok: false, blocked: true, reason: 'EMPTY', count: 0, message: 'Kategoriya nomi topilmadi.' };
    }

    const targetStoreObj = currentStoreRef.current;
    const sId = targetStoreObj?.id || activeStoreIdRef.current;
    const targetStoreName = targetStoreObj?.name || '';
    const effOwnerId = targetStoreObj?.ownerId || activeUserIdRef.current;
    const activeUid = activeUserIdRef.current;
    const curStoreCfg = getStoreTypeById(targetStoreObj?.type || 'food');

    if (isStandardCategory(display, curStoreCfg?.categories || [])) {
      return {
        ok: false,
        blocked: true,
        reason: 'STANDARD_CATEGORY',
        count: 0,
        categoryName: display,
        message: 'Do‘kon turiga tegishli standart kategoriyani o‘chirib bo‘lmaydi.'
      };
    }

    // 1. Mahalliy mahsulotlarni tekshirish
    const localAttached = (productsRef.current || []).filter(
      (p) => p && !isItemPendingDelete(p.id) && normalizeCategoryKey(p.category) === key
    );
    const attachedMap = new Map(localAttached.map((p) => [String(p.id), p]));

    // 2. Bulutdagi (boshqa qurilmadagi) mahsulotlarni ham tekshirish
    const isOnlineNow = typeof navigator === 'undefined' || navigator.onLine !== false;
    if (isSupabaseConfigured && isValidUUID(activeUid) && sId && isOnlineNow) {
      try {
        const cloudProds = await svcDB.products.read(sId, { suppressRetryableErrorEvent: true });
        if (Array.isArray(cloudProds)) {
          for (const cp of cloudProds) {
            if (cp && !isItemPendingDelete(cp.id) && normalizeCategoryKey(cp.category) === key) {
              attachedMap.set(String(cp.id), cp);
            }
          }
        }
      } catch (e) {
        // Offline/tarmoq muammosida mahalliy tekshiruv natijasiga tayangan holda davom etiladi
      }
    }

    if (attachedMap.size > 0) {
      return {
        ok: false,
        blocked: true,
        reason: 'IN_USE',
        count: attachedMap.size,
        categoryName: display,
        message: `"${display}" kategoriyasi ${attachedMap.size} ta mahsulotga biriktirilgan. O‘chirishdan oldin avval ushbu mahsulotlarni boshqa kategoriyaga o‘tkazing.`
      };
    }

    const deletedTs = Date.now();
    setCustomCategories((prev) => {
      const next = (Array.isArray(prev) ? prev : []).filter((c) => normalizeCategoryKey(c) !== key);
      try {
        if (sId && effOwnerId) {
          localStorage.setItem(getCategoriesKey(effOwnerId, sId), JSON.stringify(next));
        }
      } catch (e) {}
      return next;
    });

    setDeletedCategoryTimestamps((prev) => {
      const next = { ...(prev || {}), [key]: deletedTs };
      try {
        if (sId && effOwnerId) {
          localStorage.setItem(getDeletedCategoriesKey(effOwnerId, sId), JSON.stringify(next));
        }
      } catch (e) {}
      return next;
    });

    const actorName = currentUserName || 'Foydalanuvchi';
    logActivity(
      actorName,
      `Kategoriya o‘chirildi: ${display}`,
      `Kategoriya: ${display} | Do‘kon: ${targetStoreName || 'Do‘kon'} | O‘chirgan: ${actorName}`,
      'Ombor',
      {
        actionType: 'delete',
        entityType: 'category',
        entityId: key,
        entityName: display,
        status: 'O‘chirildi',
        before: { category: display },
        storeId: sId,
        storeName: targetStoreName
      }
    );

    return { ok: true, blocked: false, categoryName: display };
  }, [currentUserName, isItemPendingDelete]);

  const [isSyncing, setIsSyncing] = useState(false);
  const [lastSyncTime, setLastSyncTime] = useState(() => {
    const now = new Date();
    const MONTHS_UZ = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'];
    return `${now.getDate()}-${MONTHS_UZ[now.getMonth()]} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  });
  const [searchTargetItem, setSearchTargetItem] = useState(null);

  // Latest-state Refs (React 18 batching / async handler larda stale closure bo'lmasligi uchun)
  const productsRef = useRef(products);
  productsRef.current = products;
  const salesRef = useRef(sales);
  salesRef.current = sales;
  const debtsRef = useRef(debts);
  debtsRef.current = debts;
  const ordersRef = useRef(orders);
  ordersRef.current = orders;
  const employeesRef = useRef(employees);
  employeesRef.current = employees;
  const activitiesRef = useRef(activities);
  activitiesRef.current = activities;
  const rentalsRef = useRef(rentals);
  rentalsRef.current = rentals;
  const installmentsRef = useRef(installments);
  installmentsRef.current = installments;
  const expensesRef = useRef(expenses);
  expensesRef.current = expenses;
  const promotionsRef = useRef(promotions);
  promotionsRef.current = promotions;

  const ENTITY_STORAGE_META = {
    products:     { getter: getProductsKey,     legacy: PRODUCTS_KEY,     broadcast: true,  ref: productsRef,     setter: setProducts },
    sales:        { getter: getSalesKey,        legacy: SALES_KEY,        broadcast: true,  ref: salesRef,        setter: setSales },
    debts:        { getter: getDebtsKey,        legacy: DEBTS_KEY,        broadcast: true,  ref: debtsRef,        setter: setDebts },
    orders:       { getter: getOrdersKey,       legacy: ORDERS_KEY,       broadcast: true,  ref: ordersRef,       setter: setOrders },
    employees:    { getter: getEmployeesKey,    legacy: EMPLOYEES_KEY,    broadcast: false, ref: employeesRef,    setter: setEmployees },
    activities:   { getter: getActivitiesKey,   legacy: ACTIVITIES_KEY,   broadcast: false, ref: activitiesRef,   setter: setActivities },
    rentals:      { getter: getRentalsKey,      legacy: RENTALS_KEY,      broadcast: true,  ref: rentalsRef,      setter: setRentals },
    installments: { getter: getInstallmentsKey, legacy: INSTALLMENTS_KEY, broadcast: true,  ref: installmentsRef, setter: setInstallments },
    expenses:     { getter: getExpensesKey,     legacy: EXPENSES_KEY,     broadcast: true,  ref: expensesRef,     setter: setExpenses },
    promotions:   { getter: getPromotionsKey,   legacy: PROMOTIONS_KEY,   broadcast: true,  ref: promotionsRef,   setter: setPromotions }
  };

  const broadcastStoreEntityUpdate = useCallback((entityName, sId) => {
    if (!entityName || !sId) return;
    if (typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined') {
      try {
        const ch = new BroadcastChannel('savatchi_store_sync');
        ch.postMessage({ type: 'STORE_SYNC', entity: entityName, storeId: sId, senderId: activeUserIdRef.current });
        ch.close();
      } catch (e) {}
    }
  }, []);

  const writeEntityToStorage = useCallback((entity, storeObjOrId, list, skipBroadcast = false) => {
    const curUserId = activeUserIdRef.current;
    const sId = typeof storeObjOrId === 'string' ? storeObjOrId : (storeObjOrId?.id || activeStoreIdRef.current);
    const storeObj = typeof storeObjOrId === 'object' ? storeObjOrId : currentStoreRef.current;
    const meta = ENTITY_STORAGE_META[entity];
    if (!meta || !curUserId || !sId) return;
    const ownerId = storeObj?.ownerId || curUserId;
    try {
      const payload = JSON.stringify(list);
      localStorage.setItem(meta.getter(ownerId, sId), payload);
      if (ownerId !== curUserId) {
        localStorage.setItem(meta.getter(curUserId, sId), payload);
      }
      localStorage.setItem(meta.legacy + sId, payload);
      if (entity === 'employees') {
        saveStoreEmployeesToStorage(sId, list, { silent: true });
      }
      if (!skipBroadcast && meta.broadcast) {
        broadcastStoreEntityUpdate(entity, sId);
      }
    } catch (e) {
      console.error(`[StoreContext] ${entity} localStorage ga saqlashda xato:`, e);
    }
  }, [broadcastStoreEntityUpdate]);

  const setAndPersistEntity = useCallback((entity, nextListOrUpdater, storeObjOverride = null) => {
    const meta = ENTITY_STORAGE_META[entity];
    if (!meta) return nextListOrUpdater;
    const curList = meta.ref.current || [];
    const nextList = typeof nextListOrUpdater === 'function' ? nextListOrUpdater(curList) : nextListOrUpdater;
    meta.ref.current = nextList;

    const sId = storeObjOverride?.id || activeStoreIdRef.current;
    const curUserId = activeUserIdRef.current;
    const scope = curUserId && sId ? `${curUserId}::${sId}` : null;
    if (scope && loadedStoreIdRef.current !== sId && !pendingHydrationRef.current) {
      hydratedScopeRef.current = scope;
      loadedStoreIdRef.current = sId;
    }
    if (scope && entityPendingLoadRef.current?.scope === scope) {
      if (!entityPendingLoadRef.current.confirmed) entityPendingLoadRef.current.confirmed = {};
      entityPendingLoadRef.current.confirmed[entity] = true;
      entityPendingLoadRef.current.loaded[entity] = nextList;
    }
    if (entity === 'sales' && scope && salesHydratedScopeRef.current !== scope) {
      salesHydratedScopeRef.current = scope;
      salesPendingLoadRef.current = null;
    }
    writeEntityToStorage(entity, storeObjOverride || currentStoreRef.current || sId, nextList);
    meta.setter(nextList);
    return nextList;
  }, [writeEntityToStorage]);

  const formatSyncTimeLabel = () => {
    const now = new Date();
    const MONTHS_UZ = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'];
    return `${now.getDate()}-${MONTHS_UZ[now.getMonth()]} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  };

  // Outbox hisoblagichini kuzatish
  useEffect(() => {
    const updateCount = () => {
      setPendingSyncCount(getPendingOutboxCount(activeUserIdRef.current, activeStoreIdRef.current));
    };
    updateCount();
    const unsub = subscribeOutbox(updateCount);
    return unsub;
  }, [currentUserId, activeStoreId]);

  const hasValidCloudJwtSession = useCallback(async () => {
    if (!isSupabaseConfigured || !supabase) return false;
    if (authUser?.isOfflineFallback || authUserRef.current?.isOfflineFallback) return false;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
    const uid = activeUserIdRef.current;
    if (!isValidUUID(uid)) return false;
    try {
      const { data, error } = await supabase.auth.getSession();
      if (error || !data?.session?.access_token || !data?.session?.user?.id) return false;
      return String(data.session.user.id) === String(uid);
    } catch (e) {
      return false;
    }
  }, [authUser?.isOfflineFallback]);

  const ensureStoreExistsBeforeWrite = useCallback(async (storeId) => {
    const uid = activeUserIdRef.current;
    if (!isSupabaseConfigured || !storeId || !uid || !isValidUUID(uid)) return false;
    const storeObj =
      (userStoresRef.current || []).find(s => s.id === storeId) ||
      (currentStoreRef.current?.id === storeId ? currentStoreRef.current : null);
    // Faqat Owner o'z do'konini yaratadi/tasdiqlaydi; xodim hech qachon stores.upsert qilmaydi
    const isEmployeeStore = Boolean(storeObj?.isEmployeeStore || storeObj?.role === 'Xodim');
    const isOwnStore = storeObj && (!storeObj.ownerId || String(storeObj.ownerId) === String(uid)) && !isEmployeeStore;
    if (!isOwnStore) return true;

    if (ensuredStoreIdsRef.current.has(storeId)) return true;
    if (ensureStorePromisesRef.current.has(storeId)) {
      return ensureStorePromisesRef.current.get(storeId);
    }

    const p = (async () => {
      const ok = await svcDB.stores.ensureStore(storeObj, uid, {
        suppressRetryableErrorEvent: true,
        rethrowError: true
      });
      if (ok) {
        ensuredStoreIdsRef.current.add(storeId);
        return true;
      }
      throw new Error("Do‘kon serverda tasdiqlanmadi (tarmoq yoki egasi mos emas)");
    })().finally(() => {
      ensureStorePromisesRef.current.delete(storeId);
    });

    ensureStorePromisesRef.current.set(storeId, p);
    return p;
  }, []);

  const verifyStoreMembershipInCloud = useCallback(async (storeId) => {
    if (!isSupabaseConfigured || !supabase || !storeId) return false;
    const hasJwt = await hasValidCloudJwtSession();
    if (!hasJwt) return false;

    try {
      await ensureStoreExistsBeforeWrite(storeId);
    } catch (e) {
      return false;
    }

    try {
      const { data: memOk, error: memErr } = await supabase.rpc('is_store_member', {
        check_store_id: storeId
      });
      if (!memErr) {
        return Boolean(memOk);
      }
    } catch (e) {
      // RPC mavjud bo'lmagan holatda jadvaldan tekshirishga o'tiladi
    }

    try {
      const { data: storeRow, error: storeErr } = await supabase
        .from('stores')
        .select('id')
        .eq('id', storeId)
        .maybeSingle();
      return !storeErr && Boolean(storeRow?.id);
    } catch (e) {
      return false;
    }
  }, [hasValidCloudJwtSession, ensureStoreExistsBeforeWrite]);

  const executeSingleOutboxOp = useCallback(async (op) => {
    const uid = op.userId || activeUserIdRef.current;
    if (!isSupabaseConfigured || !op.storeId || !uid || !isValidUUID(uid)) {
      throw Object.assign(new Error('Supabase faol sessiyasi mavjud emas'), { code: '401' });
    }
    if (activeUserIdRef.current && String(activeUserIdRef.current) !== String(uid)) {
      throw Object.assign(new Error('Avtorizatsiya sessiyasi boshqa foydalanuvchiga tegishli'), { code: '401' });
    }
    const jwtState = await inspectCloudJwtSessionState({
      supabaseClient: supabase,
      expectedUserId: uid,
      isConfigured: isSupabaseConfigured,
      isOfflineFallback: Boolean(authUser?.isOfflineFallback || authUserRef.current?.isOfflineFallback),
      isOnline: typeof navigator === 'undefined' ? true : navigator.onLine !== false,
      hasActiveAuthUser: Boolean(
        authUserRef.current &&
        String(authUserRef.current.id || authUserRef.current.uid || '') === String(uid)
      )
    });
    if (!jwtState.valid) {
      throw Object.assign(
        new Error(jwtState.message || 'Avtorizatsiya sessiyasi (JWT) topilmadi'),
        {
          code: jwtState.code || '401',
          reason: jwtState.reason,
          ...(jwtState.code === 'OFFLINE' ? { isOffline: true } : {}),
          ...(jwtState.cause ? { cause: jwtState.cause } : {})
        }
      );
    }

    const outboxOpts = { suppressRetryableErrorEvent: true };

    if (op.entity === 'stores' && op.action === 'upsert') {
      const rec = op.payload?.record || op.payload;
      await svcDB.stores.upsert(rec, uid, outboxOpts);
      ensuredStoreIdsRef.current.add(op.storeId);
      return true;
    }

    await ensureStoreExistsBeforeWrite(op.storeId);

    switch (op.entity) {
      case 'products':
        if (op.action === 'upsert') {
          const rec = op.payload?.record || op.payload;
          const upsertRes = await svcDB.products.upsert(op.storeId, rec, {
            preserveServerStock: op.payload?.preserveServerStock === true,
            suppressRetryableErrorEvent: true
          });
          const rawDelta = op.payload?.stockDelta;
          const hasDelta =
            op.payload?.isCreate !== true &&
            rawDelta !== undefined &&
            rawDelta !== null &&
            Number.isFinite(Number(rawDelta)) &&
            Number(rawDelta) !== 0;
          if (hasDelta) {
            await svcDB.products.adjustStockAtomic(op.storeId, op.recordId, {
              delta: Number(rawDelta),
              newStock: rec?.stock,
              status: rec?.status || null,
              storeType: rec?.storeType || null,
              product: rec,
              opId: `${op.opId}:delta`
            });
          }
          return upsertRes;
        }
        if (op.action === 'updateStock') {
          return await svcDB.products.adjustStockAtomic(op.storeId, op.recordId, {
            delta: op.payload?.delta,
            newStock: op.payload?.newStock,
            status: op.payload?.status || null,
            storeType: op.payload?.storeType || null,
            product: op.payload?.product || null,
            opId: op.opId
          });
        }
        if (op.action === 'delete') return await svcDB.products.delete(op.storeId, op.recordId, outboxOpts);
        break;
      case 'sales':
        if (op.action === 'upsert') {
          if (Array.isArray(op.payload?.stockUpdates) && op.payload.stockUpdates.length > 0) {
            return await upsertSaleWithStock(op.storeId, op.payload.record, op.payload.stockUpdates, outboxOpts);
          }
          return await svcDB.sales.upsert(op.storeId, op.payload?.record || op.payload, outboxOpts);
        }
        if (op.action === 'delete') {
          return await cancelSaleWithStock(op.storeId, op.recordId, op.payload?.stockUpdates || [], op.opId, null, outboxOpts);
        }
        break;
      case 'debts':
        if (op.action === 'upsert') return await svcDB.debts.upsert(op.storeId, op.payload?.record || op.payload, outboxOpts);
        if (op.action === 'addPayment') return await svcDB.debts.addPayment(op.storeId, op.payload?.debtId || op.recordId, op.payload, outboxOpts);
        if (op.action === 'delete') return await svcDB.debts.delete(op.storeId, op.recordId, outboxOpts);
        break;
      case 'orders':
        if (op.action === 'upsert') return await svcDB.orders.upsert(op.storeId, op.payload?.record || op.payload, outboxOpts);
        if (op.action === 'updateStatus') return await svcDB.orders.updateStatus(op.storeId, op.recordId, op.payload?.status);
        if (op.action === 'delete') return await svcDB.orders.delete(op.storeId, op.recordId, outboxOpts);
        break;
      case 'rentals':
        if (op.action === 'upsert') {
          if (Array.isArray(op.payload?.stockUpdates) && op.payload.stockUpdates.length > 0) {
            return await upsertRentalWithStock(op.storeId, op.payload.record, op.payload.stockUpdates, outboxOpts);
          }
          return await svcDB.rentals.upsert(op.storeId, op.payload?.record || op.payload, outboxOpts);
        }
        if (op.action === 'updateStatus') {
          if (Array.isArray(op.payload?.stockUpdates) && op.payload.stockUpdates.length > 0 && op.payload?.record) {
            return await upsertRentalWithStock(op.storeId, op.payload.record, op.payload.stockUpdates, outboxOpts);
          }
          return await svcDB.rentals.updateStatus(op.storeId, op.recordId, op.payload?.status, op.payload?.returnedDate);
        }
        if (op.action === 'delete') {
          if (Array.isArray(op.payload?.stockUpdates) && op.payload.stockUpdates.length > 0) {
            return await deleteRentalWithStock(op.storeId, op.recordId, op.payload.stockUpdates, outboxOpts);
          }
          return await svcDB.rentals.delete(op.storeId, op.recordId, outboxOpts);
        }
        break;
      case 'installments':
        if (op.action === 'upsert') {
          if (op.payload?.initialSale || op.payload?.relatedSales?.length || op.payload?.stockUpdates?.length) {
            return await upsertInstallmentWithRelated(op.storeId, op.payload.record, {
              initialSale: op.payload.initialSale || null,
              relatedSales: op.payload.relatedSales || [],
              stockUpdates: op.payload.stockUpdates || []
            }, outboxOpts);
          }
          return await svcDB.installmentContracts.upsert(op.storeId, op.payload?.record || op.payload, outboxOpts);
        }
        if (op.action === 'addPayment') {
          await svcDB.installmentContracts.addPayment(op.storeId, op.payload?.contractId || op.recordId, op.payload, outboxOpts);
          if (op.payload?.paymentSale) {
            await svcDB.sales.upsert(op.storeId, op.payload.paymentSale, outboxOpts);
          }
          return true;
        }
        if (op.action === 'cancel') {
          return await upsertInstallmentWithRelated(op.storeId, op.payload.updatedContract, {
            relatedSales: op.payload.updatedSales || [],
            stockUpdates: op.payload.stockUpdates || []
          }, outboxOpts);
        }
        if (op.action === 'restore') {
          return await upsertInstallmentWithRelated(op.storeId, op.payload.restoredContract, {
            relatedSales: op.payload.updatedSales || [],
            stockUpdates: op.payload.stockUpdates || []
          }, outboxOpts);
        }
        if (op.action === 'delete') return await svcDB.installmentContracts.delete(op.storeId, op.recordId, outboxOpts);
        break;
      case 'expenses':
        if (op.action === 'upsert') return await svcDB.expenses.upsert(op.storeId, op.payload?.record || op.payload, outboxOpts);
        if (op.action === 'delete') return await svcDB.expenses.delete(op.storeId, op.recordId, outboxOpts);
        break;
      case 'promotions':
        if (op.action === 'upsert') return await svcDB.productPromotions.upsert(op.storeId, op.payload?.record || op.payload, outboxOpts);
        if (op.action === 'delete') return await svcDB.productPromotions.delete(op.storeId, op.recordId, outboxOpts);
        break;
      case 'employees':
        if (op.action === 'updateRole') return await svcDB.storeEmployees.updateRole(op.storeId, op.payload?.employee, op.payload?.newRole);
        break;
      case 'activities':
        if (op.action === 'insert') return await svcDB.activities.insert(op.storeId, op.payload?.record || op.payload);
        break;
      default:
        break;
    }
    return true;
  }, [ensureStoreExistsBeforeWrite, authUser?.isOfflineFallback]);

  const flushOutboxQueue = useCallback(async ({ targetOpId = null, silent = false } = {}) => {
    const uid = activeUserIdRef.current;
    if (!uid || !isSupabaseConfigured) {
      return { flushed: 0, remaining: 0, targetResult: targetOpId ? { synced: true, queued: false } : null };
    }

    while (flushLockRef.current) {
      try { await flushLockRef.current; } catch (e) {}
    }

    let targetResult = null;
    const runPromise = (async () => {
      const queue = readOutboxQueue(uid).filter(op => !op.terminalError);
      let flushed = 0;

      for (const op of queue) {
        if (activeUserIdRef.current !== uid) break;
        try {
          await executeSingleOutboxOp(op);
          removeOutboxOp(uid, op.opId);
          flushed += 1;
          if (op.opId === targetOpId) {
            targetResult = { synced: true, queued: false };
          }
        } catch (err) {
          const retryable = isRetryableCloudError(err);
          markOutboxOpAttempt(uid, op.opId, err?.message || String(err), !retryable);
          if (!retryable) {
            const isOversell = op.entity === 'sales' && op.action === 'upsert' && isInsufficientStockCloudError(err);
            if (isOversell && op.payload?.record) {
              const { nextSales, nextProducts } = rollbackRejectedSaleState(
                op.payload.record,
                salesRef.current || [],
                productsRef.current || []
              );
              setAndPersistEntity('sales', nextSales);
              setAndPersistEntity('products', nextProducts);
              notifySyncEvent('error', {
                entity: op.entity,
                action: op.action,
                id: op.recordId,
                message: err?.message || 'Omborda yetarli qoldiq qolmagani uchun oflayn savdo server tomonidan rad etildi va bekor qilindi.'
              });
              // Serverdagi haqiqiy qoldiq bilan qayta moslashtirish
              loadStoreData(op.storeId, { suppressRetryableErrorEvent: true }).then((cloudData) => {
                if (
                  cloudData &&
                  Array.isArray(cloudData.products) &&
                  activeUserIdRef.current === uid &&
                  activeStoreIdRef.current === op.storeId
                ) {
                  setAndPersistEntity('products', prev => reconcileEntityWithCloud(
                    uid,
                    op.storeId,
                    'products',
                    cloudData.products,
                    prev
                  ));
                }
              }).catch(() => {});
            } else if (!silent) {
              notifySyncEvent('error', { entity: op.entity, action: op.action, id: op.recordId, message: err?.message });
            }
            if (op.opId === targetOpId) {
              targetResult = { synced: false, queued: false, error: err };
            }
            // Terminal xatolik navbatdagi keyingi mustaqil operatsiyalarni to'sib qo'ymasin
            continue;
          } else {
            if (!silent && op.opId === targetOpId) {
              const persistedInOutbox = readOutboxQueue(uid).some(
                item => item.opId === op.opId && !item.terminalError
              );
              notifySyncEvent('queued', {
                entity: op.entity,
                action: op.action,
                id: op.recordId,
                savedLocally: persistedInOutbox,
                message: err?.message
              });
            }
            if (op.opId === targetOpId) {
              targetResult = { synced: false, queued: true, error: err };
            }
            // Offline / tarmoq uzilgan bo'lsa FIFO tartibini saqlab to'xtaymiz
            break;
          }
        }
      }

      const remaining = getPendingOutboxCount(uid, activeStoreIdRef.current);
      setPendingSyncCount(remaining);
      if (flushed > 0) {
        setLastSyncTime(formatSyncTimeLabel());
      }
      return { flushed, remaining, targetResult };
    })();

    flushLockRef.current = runPromise;
    try {
      return await runPromise;
    } finally {
      if (flushLockRef.current === runPromise) {
        flushLockRef.current = null;
      }
    }
  }, [executeSingleOutboxOp]);

  const dispatchCloudOp = useCallback(async ({ storeId, entity, action, recordId, payload, coalesce = true, silent = false }) => {
    const uid = activeUserIdRef.current;
    const effectiveStoreId = storeId || activeStoreIdRef.current;
    if (!isSupabaseConfigured || !effectiveStoreId) {
      return { synced: true, queued: false, offlineMode: true };
    }
    if (!uid || !isValidUUID(uid)) {
      if (!silent) {
        notifySyncEvent('offline-queued', {
          entity,
          action,
          id: recordId,
          savedLocally: false,
          message: 'Lokal rejim: o‘zgarish faqat qurilmada ko‘rsatilmoqda.'
        });
      }
      return { synced: false, queued: false, offlineSession: true };
    }

    const op = enqueueOutboxOp({
      userId: uid,
      storeId: effectiveStoreId,
      entity,
      action,
      recordId,
      payload,
      coalesce
    });
    setPendingSyncCount(getPendingOutboxCount(uid, activeStoreIdRef.current));
    if (!op) {
      if (!silent) {
        notifySyncEvent('error', {
          entity,
          action,
          id: recordId,
          savedLocally: false,
          message: 'Lokal xotiraga (Outbox) saqlab bo‘lmadi.'
        });
      }
      return { synced: false, queued: false };
    }

    if (authUser?.isOfflineFallback || authUserRef.current?.isOfflineFallback) {
      if (!silent) {
        notifySyncEvent('queued', {
          entity,
          action,
          id: recordId,
          savedLocally: true,
          message: 'Oflayn sessiya: o‘zgarish qurilmada saqlandi va aloqa tiklanganda yuboriladi.'
        });
      }
      return { synced: false, queued: true, offlineSession: true };
    }

    const res = await flushOutboxQueue({ targetOpId: op.opId, silent });
    const tr = res.targetResult;
    if (!tr) {
      // Operatsiya yuqori oqimda bajarilgan yoki navbatda qolganini tekshirish
      const stillPending = readOutboxQueue(uid).find(item => item.opId === op.opId);
      if (!stillPending) return { synced: true, queued: false };
      if (stillPending.terminalError) {
        throw new Error(stillPending.lastError || 'Bulut bilan sinxronlash rad etildi');
      }
      return { synced: false, queued: true };
    }
    if (tr.error && tr.queued === false) {
      throw tr.error;
    }
    return tr;
  }, [authUser?.isOfflineFallback, flushOutboxQueue]);

  // Internet tiklanganda / oyna fokusga qaytganda kutilayotgan Outbox navbatini yuborish
  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      !isSupabaseConfigured ||
      !currentUserId ||
      !isValidUUID(currentUserId) ||
      authUser?.isOfflineFallback
    ) {
      return;
    }
    const runSingleFlightReconnect = createSingleFlightReconnectRunner({
      cooldownMs: 1500,
      onRun: async () => {
        const pending = getPendingOutboxCount(currentUserId);
        if (pending <= 0) return;
        const hasJwt = await hasValidCloudJwtSession();
        if (!hasJwt) return;
        await flushOutboxQueue({ silent: true }).catch(() => {});
      }
    });
    const handleReconnect = async ({ source = 'focus' } = {}) => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (reconnectInFlightRef.current && source !== 'online') return;
      const promise = runSingleFlightReconnect({ source });
      reconnectInFlightRef.current = promise;
      try {
        await promise;
      } finally {
        if (reconnectInFlightRef.current === promise) {
          reconnectInFlightRef.current = null;
        }
      }
    };
    const handleOnline = () => handleReconnect({ source: 'online' });
    const handleFocus = () => handleReconnect({ source: 'focus' });
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') handleReconnect({ source: 'visibility' });
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [currentUserId, authUser?.isOfflineFallback, hasValidCloudJwtSession, flushOutboxQueue]);

  // DATA ISOLATION EFFECT: Whenever activeStoreId or currentUserId changes, load ONLY that user & store's data
  useEffect(() => {
    let cancelled = false;
    const sId = currentStore?.id;
    activeStoreIdRef.current = sId || null;

    if (!currentUserId || !sId) {
      setProducts([]);
      setSales([]);
      setDebts([]);
      setOrders([]);
      setEmployees([]);
      setActivities([]);
      setRentals([]);
      setInstallments([]);
      setExpenses([]);
      setPromotions([]);
      setCustomCategories([]);
      setDeletedCategoryTimestamps({});
      setCreatedCategoryTimestamps({});
      loadedStoreIdRef.current = null;
      hydratedScopeRef.current = null;
      pendingHydrationRef.current = null;
      salesHydratedScopeRef.current = null;
      salesPendingLoadRef.current = null;
      entityPendingLoadRef.current = { scope: null, loaded: {} };
      ensuredStoreIdsRef.current.clear();
      setCloudHydrationStatus('idle');
      setCloudErrors({});
      return;
    }

    const scope = `${currentUserId}::${sId}`;
    pendingHydrationRef.current = { scope };
    hydratedScopeRef.current = null;
    loadedStoreIdRef.current = null;

    // 1. Mahalliy xotiradan yuklash + Outbox dagi hali tasdiqlanmagan o'zgarishlarni qo'llash (F5 da yo'qolmasligi uchun)
    const rawProducts = getScopedStoreData(getProductsKey, PRODUCTS_KEY, sId, currentStore) || [];
    const initialProducts = reconcileEntityWithCloud(currentUserId, sId, 'products', rawProducts, rawProducts, { source: 'local' });
    productsRef.current = initialProducts;
    setProducts(initialProducts);

    const rawSales = getScopedStoreData(getSalesKey, SALES_KEY, sId, currentStore) || [];
    const initialSales = reconcileEntityWithCloud(currentUserId, sId, 'sales', rawSales, rawSales);
    salesRef.current = initialSales;
    salesPendingLoadRef.current = { scope, data: initialSales };
    salesHydratedScopeRef.current = null;
    setSales(initialSales);

    const rawDebts = getScopedStoreData(getDebtsKey, DEBTS_KEY, sId, currentStore) || [];
    const initialDebts = reconcileEntityWithCloud(currentUserId, sId, 'debts', rawDebts, rawDebts);
    debtsRef.current = initialDebts;
    setDebts(initialDebts);

    const rawOrders = getScopedStoreData(getOrdersKey, ORDERS_KEY, sId, currentStore) || [];
    const initialOrders = reconcileEntityWithCloud(currentUserId, sId, 'orders', rawOrders, rawOrders);
    ordersRef.current = initialOrders;
    setOrders(initialOrders);

    let initialEmployees = [];
    try {
      const ownerIdHint = currentStore?.ownerId || null;
      const syncd = syncStoreEmployeesWithAcceptedInvitations(sId, ownerIdHint);
      if (syncd && syncd.length > 0) {
        initialEmployees = sanitizeStoreEmployees(syncd, currentStore?.ownerId, currentStore?.ownerEmail);
      } else {
        const storedEmps = getScopedStoreData(getEmployeesKey, EMPLOYEES_KEY, sId, currentStore);
        if (Array.isArray(storedEmps)) {
          initialEmployees = sanitizeStoreEmployees(storedEmps, currentStore?.ownerId, currentStore?.ownerEmail);
        }
      }
    } catch (e) {
      initialEmployees = [];
    }
    employeesRef.current = initialEmployees;
    setEmployees(initialEmployees);

    const rawActivities = getScopedStoreData(getActivitiesKey, ACTIVITIES_KEY, sId, currentStore) || [];
    const initialActivities = reconcileEntityWithCloud(currentUserId, sId, 'activities', rawActivities, rawActivities)
      .sort((a, b) => (Number(b.timestamp) || 0) - (Number(a.timestamp) || 0));
    activitiesRef.current = initialActivities;
    setActivities(initialActivities);

    const rawRentals = getScopedStoreData(getRentalsKey, RENTALS_KEY, sId, currentStore) || [];
    const initialRentals = reconcileEntityWithCloud(currentUserId, sId, 'rentals', rawRentals, rawRentals);
    rentalsRef.current = initialRentals;
    setRentals(initialRentals);

    const rawInstallments = getScopedStoreData(getInstallmentsKey, INSTALLMENTS_KEY, sId, currentStore) || [];
    const initialInstallments = reconcileEntityWithCloud(currentUserId, sId, 'installments', rawInstallments, rawInstallments);
    installmentsRef.current = initialInstallments;
    setInstallments(initialInstallments);

    const rawExpenses = getScopedStoreData(getExpensesKey, EXPENSES_KEY, sId, currentStore) || [];
    const initialExpenses = reconcileEntityWithCloud(currentUserId, sId, 'expenses', rawExpenses, rawExpenses);
    expensesRef.current = initialExpenses;
    setExpenses(initialExpenses);

    const rawPromotions = getScopedStoreData(getPromotionsKey, PROMOTIONS_KEY, sId, currentStore) || [];
    const initialPromotions = reconcileEntityWithCloud(currentUserId, sId, 'promotions', rawPromotions, rawPromotions);
    promotionsRef.current = initialPromotions;
    setPromotions(initialPromotions);

    entityPendingLoadRef.current = {
      scope,
      confirmed: {},
      loaded: {
        products: initialProducts,
        sales: initialSales,
        debts: initialDebts,
        orders: initialOrders,
        employees: initialEmployees,
        activities: initialActivities,
        rentals: initialRentals,
        installments: initialInstallments,
        expenses: initialExpenses,
        promotions: initialPromotions
      }
    };

    // F5 / PWA qayta ochilganda yakunlanmagan 5-soniyalik Undo holatlarini tiklash
    const activePendingUndos = readPendingUndoDeletes(currentUserId).filter(u => !u.storeId || u.storeId === sId);
    setPendingDeleteIds(new Set(activePendingUndos.map(u => u.itemId).filter(Boolean)));
    if (typeof window !== 'undefined' && activePendingUndos.length > 0) {
      window.dispatchEvent(new CustomEvent('savatchi_pending_undo_ready', {
        detail: { userId: currentUserId, storeId: sId, entries: activePendingUndos }
      }));
    }

    // ── SUPABASE CLOUD LOAD + OUTBOX FLUSH ──────────────────────────────────
    if (isSupabaseConfigured && sId && !authUser?.isOfflineFallback && isValidUUID(currentUserId)) {
      setCloudHydrationStatus('loading');
      setCloudErrors({});
      (async () => {
        try {
          const hasJwt = await hasValidCloudJwtSession();
          if (cancelled || activeStoreIdRef.current !== sId || activeUserIdRef.current !== currentUserId) return;
          if (!hasJwt) {
            // JWT sessiyasi yo'q (offline fallback yoki eskirgan sessiya): RLS bo'sh [] javobi lokal keshni o'chirmasin!
            setCloudHydrationStatus('ready');
            return;
          }

          await flushOutboxQueue({ silent: true }).catch(() => {});
          if (cancelled || activeStoreIdRef.current !== sId || activeUserIdRef.current !== currentUserId) return;

          // OWNER-WIDE STAFFING (2.0): Cloud xodimlarini Owner UUID bo'yicha yuklash (faqat tasdiqlangan JWT bilan)
          const storeMeta = currentStoreRef.current;
          const isStoreOwner = Boolean(storeMeta && !storeMeta.isEmployeeStore && storeMeta.role !== 'Xodim');
          const ownerForEmployees = storeMeta?.ownerId || (isStoreOwner ? currentUserId : null);
          if (ownerForEmployees) {
            fetchOwnerEmployeesCloud(ownerForEmployees).then(({ ok, employees: cloudEmployees }) => {
              if (cancelled || activeStoreIdRef.current !== sId || activeUserIdRef.current !== currentUserId) return;
              if (!ok) return;

              const deletedList = getCombinedDeletedEmployees(sId, ownerForEmployees);
              const cleanCloud = (cloudEmployees || []).filter(ce => !isEmployeeInDeletedList(ce, deletedList));
              const sanitizedCloud = sanitizeStoreEmployees(cleanCloud, currentStoreRef.current?.ownerId, currentStoreRef.current?.ownerEmail);

              employeesRef.current = sanitizedCloud;
              setEmployees(sanitizedCloud);
              saveStoreEmployeesToStorage(sId, sanitizedCloud, { silent: true });
              try {
                localStorage.setItem(getEmployeesKey(ownerForEmployees, sId), JSON.stringify(sanitizedCloud));
              } catch (e) {}
            }).catch(() => {});

            if (authUserRef.current) {
              getUserMailMessagesAsync(authUserRef.current, { silent: false }).catch(() => {});
            }
          }

          const storeVerified = await verifyStoreMembershipInCloud(sId);
          if (cancelled || activeStoreIdRef.current !== sId || activeUserIdRef.current !== currentUserId) return;
          if (!storeVerified) {
            // Do'kon bulutda tasdiqlanmagan yoki RLS a'zoligi yo'q: bo'sh [] javob bilan localStorage ni o'chirmaymiz
            setCloudHydrationStatus('ready');
            return;
          }

          const cloud = await loadStoreData(sId);
          if (cancelled || activeStoreIdRef.current !== sId || activeUserIdRef.current !== currentUserId) return;

          const applyCloudEntity = (entity, cloudList, sortFn = null) => {
            if (!Array.isArray(cloudList)) return; // cloud null bo'lsa (xatolik), lokal keshni buzma
            const reconciled = reconcileEntityWithCloud(
              currentUserId,
              sId,
              entity,
              cloudList,
              ENTITY_STORAGE_META[entity].ref.current
            );
            if (sortFn) reconciled.sort(sortFn);
            ENTITY_STORAGE_META[entity].ref.current = reconciled;
            ENTITY_STORAGE_META[entity].setter(reconciled);
            writeEntityToStorage(entity, currentStoreRef.current || sId, reconciled, true);
          };

          applyCloudEntity('products', cloud.products);
          applyCloudEntity('sales', cloud.sales);
          applyCloudEntity('debts', cloud.debts);
          applyCloudEntity('orders', cloud.orders);
          applyCloudEntity('rentals', cloud.rentals);
          applyCloudEntity('installments', cloud.installments);
          applyCloudEntity('expenses', cloud.expenses);
          applyCloudEntity('promotions', cloud.promotions);
          applyCloudEntity('activities', cloud.activities, (a, b) => (Number(b.timestamp) || 0) - (Number(a.timestamp) || 0));

          const hasCloudErrors = cloud.errors && Object.values(cloud.errors).some(Boolean);
          setCloudErrors(cloud?.errors || {});
          setCloudHydrationStatus(hasCloudErrors ? 'error' : 'ready');
          if (!hasCloudErrors) {
            setLastSyncTime(formatSyncTimeLabel());
          }
        } catch (err) {
          if (!cancelled) {
            setCloudErrors({ general: err?.message || 'Bulutdan ma’lumotlarni yuklashda xatolik yuz berdi' });
            setCloudHydrationStatus('error');
            console.warn('[StoreContext] Cloud ma\'lumotlarini yuklashda xato:', err?.message || err);
          }
        }
      })();
    } else {
      setCloudErrors({});
      setCloudHydrationStatus('ready');
    }

    return () => {
      cancelled = true;
    };
  }, [currentStore?.id, currentStore?.ownerId, currentStore?.type, currentUserId, authUser?.isOfflineFallback, flushOutboxQueue, hasValidCloudJwtSession, verifyStoreMembershipInCloud, writeEntityToStorage]);

  // HYDRATION CONFIRMATION EFFECT: Completes hydration handshake once initial store data is loaded
  useEffect(() => {
    const sId = currentStore?.id;
    if (!currentUserId || !sId) {
      hydratedScopeRef.current = null;
      loadedStoreIdRef.current = null;
      return;
    }
    const scope = `${currentUserId}::${sId}`;
    if (pendingHydrationRef.current?.scope === scope) {
      hydratedScopeRef.current = scope;
      loadedStoreIdRef.current = sId;
      pendingHydrationRef.current = null;
    }
  }, [currentStore?.id, currentStore?.ownerId, currentStore?.type, currentUserId, authUser?.isOfflineFallback, flushOutboxQueue, hasValidCloudJwtSession, verifyStoreMembershipInCloud, writeEntityToStorage]);

  // ── SUPABASE REALTIME: Store ma'lumotlariga obuna bo'lish ───────────────────
  useEffect(() => {
    const sId = currentStore?.id;
    if (!isSupabaseConfigured || !sId || authUser?.isOfflineFallback || !isValidUUID(currentUserId)) return;

    let active = true;
    let cleanupFn = null;

    hasValidCloudJwtSession().then((hasJwt) => {
      if (!active || !hasJwt || activeStoreIdRef.current !== sId) return;
      cleanupFn = subscribeToStoreData(sId, (entity, eventType, row) => {
        if (activeStoreIdRef.current !== sId || loadedStoreIdRef.current !== sId) return;
        if (!row || !row.id) return;
        const meta = ENTITY_STORAGE_META[entity];
        if (!meta) return;

        const curUid = activeUserIdRef.current;
        let effectiveRow = row;
        // Agar shu yozuv bo'yicha mahalliy outboxda hali tasdiqlanmagan amal bo'lsa, Realtime uni ustiga yozmasin
        if (curUid) {
          const tombstones = getPendingTombstoneIds(curUid, sId, entity);
          if (tombstones.has(String(row.id))) return;

          if (entity === 'products') {
            const pendingState = hasPendingStockChangeForProduct(curUid, sId, row.id);
            if (pendingState.hasStockChange || pendingState.hasMetadataUpsert) {
              // Hozir outbox serverga yuborilayotgan bo'lsa (echo) yoki delete kelsa lokal holatni ustidan bosmaymiz
              if ((flushLockRef.current && pendingState.hasStockChange) || eventType === 'DELETE') return;
              // Offline navbatdagi narx/nom yoki savdo/stock o'zgarishlarini serverdan kelgan yangi row ustiga qo'llaymiz
              const reconciledRows = reconcileEntityWithCloud(curUid, sId, 'products', [row], meta.ref.current, { source: 'cloud' });
              if (reconciledRows.length === 0) return;
              effectiveRow = reconciledRows[0];
            }
          } else {
            const hasPendingForRow = readOutboxQueue(curUid).some(
              op => op.storeId === sId && op.entity === entity && String(op.recordId) === String(row.id) && !op.terminalError
            );
            if (hasPendingForRow) return;
          }
        }

        const applyRT = (updater) => {
          const nextList = updater(meta.ref.current || []);
          meta.ref.current = nextList;
          meta.setter(nextList);
          writeEntityToStorage(entity, currentStoreRef.current || sId, nextList, true);
        };

        if (eventType === 'DELETE') {
          applyRT(prev => prev.filter(item => item.id !== effectiveRow.id));
        } else {
          applyRT(prev => {
            const idx = prev.findIndex(item => item.id === effectiveRow.id);
            return idx >= 0
              ? prev.map(item => {
                  if (item.id !== effectiveRow.id) return item;
                  const merged = { ...item, ...effectiveRow };
                  // Serverdan kelgan yangi mahsulotda stockGrams olib tashlangan/o'zgargan bo'lsa eski lokal stockGrams qolib ketmasin
                  if (entity === 'products' && !Object.prototype.hasOwnProperty.call(effectiveRow, 'stockGrams')) {
                    delete merged.stockGrams;
                  }
                  return merged;
                })
              : [effectiveRow, ...prev];
          });
        }
      });
    }).catch(() => {});

    return () => {
      active = false;
      if (cleanupFn) {
        try { cleanupFn(); } catch (e) {}
      }
    };
  }, [currentStore?.id, currentUserId, authUser?.isOfflineFallback, hasValidCloudJwtSession, writeEntityToStorage]);

  // Listen for employee updates, invitations accepted, or role edits
  useEffect(() => {
    const handleEmployeesSync = (e) => {
      // 1. Agar qabul qilingan taklif joriy foydalanuvchiga tegishli bo'lsa, uning do'konlarini yangilash
      if (currentUserId && e.detail?.invitation) {
        const toId = e.detail.invitation.toUser?.id || e.detail.invitation.toUser?.uid;
        const toEmail = (e.detail.invitation.toUser?.email || '').toLowerCase();
        const myEmail = (authUser?.email || '').toLowerCase();
        if ((toId && toId === currentUserId) || (toEmail && myEmail && toEmail === myEmail)) {
          const reloadedStores = loadUserStoresFromStorage(currentUserId, authUser?.email);
          userStoresHydratedUserRef.current = currentUserId;
          setUserStores(reloadedStores);
          if (e.detail.storeId) {
            selectedStoreIdRef.current = e.detail.storeId;
            setSelectedStoreId(e.detail.storeId);
          }
        }
      }

      // 2. Agar joriy do'kon ochiq bo'lsa, uning xodimlarini yangilash
      //    Owner-Wide (2.0): ownerIdHint ni uzatish — Owner'ning boshqa do'konidagi
      //    xodimlar ham ko'rinsin
      if (currentStore?.id) {
        try {
          const ownerIdHint = currentStore?.ownerId || null;
          const syncd = syncStoreEmployeesWithAcceptedInvitations(currentStore.id, ownerIdHint);
          const nextSanitized = sanitizeStoreEmployees(syncd, currentStore.ownerId, currentStore.ownerEmail);
          if (JSON.stringify(employeesRef.current || []) !== JSON.stringify(nextSanitized)) {
            employeesRef.current = nextSanitized;
            setEmployees(nextSanitized);
          }
        } catch (err) {}
      }
    };

    window.addEventListener('savatchi_employees_storage_updated', handleEmployeesSync);
    window.addEventListener('savatchi_invitation_accepted', handleEmployeesSync);
    window.addEventListener('savatchi_employee_role_updated', handleEmployeesSync);

    return () => {
      window.removeEventListener('savatchi_employees_storage_updated', handleEmployeesSync);
      window.removeEventListener('savatchi_invitation_accepted', handleEmployeesSync);
      window.removeEventListener('savatchi_employee_role_updated', handleEmployeesSync);
    };
  }, [currentStore?.id, currentUserId, authUser?.email]);

  // Listen for orders dispatched from the storefront / CartContext
  useEffect(() => {
    const handleNewOrder = (e) => {
      if (!currentStore?.id) return;
      const newOrder = e.detail;
      if (newOrder && (newOrder.storeId === currentStore.id || !newOrder.storeId)) {
        setAndPersistEntity('orders', prev => [newOrder, ...prev.filter(o => o.id !== newOrder.id)]);
        logActivity('Onlayn Xaridor', `Yangi buyurtma qabul qilindi: ${newOrder.id}`, `${newOrder.product || 'Mahsulotlar'} (${newOrder.qty || '1 dona'}) — ${formatMoneyUZS(newOrder.total)}`, 'Buyurtma', {
          isExternalActor: true,
          actorRole: 'Onlayn xaridor',
          actorRoleType: 'Mijoz',
          actionType: 'create',
          entityType: 'order',
          entityId: newOrder.id,
          entityName: newOrder.product || newOrder.id,
          status: normalizeOrderStatus(newOrder.status),
          after: {
            product: newOrder.product || 'Mahsulotlar',
            qty: newOrder.qty || '1 dona',
            total: Number(newOrder.total) || 0,
            customerName: newOrder.customerName || 'Onlayn Xaridor',
            status: normalizeOrderStatus(newOrder.status)
          },
          totals: { finalTotal: Number(newOrder.total) || 0 }
        });
      }
    };
    window.addEventListener('savatchi_order_created', handleNewOrder);
    return () => window.removeEventListener('savatchi_order_created', handleNewOrder);
  }, [currentStore?.id, setAndPersistEntity]);

  // Tashqi modullar (masalan mailService taklif amallari) yozgan faoliyat yozuvlarini qabul qilish
  useEffect(() => {
    const handleExternalActivity = (e) => {
      const act = e?.detail;
      if (!act || !act.id) return;
      if (!currentStore?.id || (act.storeId && act.storeId !== currentStore.id)) return;
      setActivities((prev) => {
        if ((prev || []).some((x) => x.id === act.id)) return prev;
        const next = [act, ...(prev || [])];
        activitiesRef.current = next;
        writeEntityToStorage('activities', currentStoreRef.current || currentStore.id, next);
        return next;
      });
    };
    window.addEventListener('savatchi_activity_logged', handleExternalActivity);
    return () => window.removeEventListener('savatchi_activity_logged', handleExternalActivity);
  }, [currentStore?.id, writeEntityToStorage]);

  // On initial app mount, automatically normalize and repair any corrupt orders in localStorage
  useEffect(() => {
    fixAllOrders(localStorage);
  }, []);

  // Persist current isolated store data safely (only when state matches currentStore)
  useEffect(() => {
    if (!currentUserId) return;

    // Guard: Never overwrite userStores in localStorage before hydration finishes
    if (userStoresHydratedUserRef.current !== currentUserId) {
      if (
        userStoresPendingLoadRef.current &&
        userStoresPendingLoadRef.current.userId === currentUserId &&
        userStores === userStoresPendingLoadRef.current.data
      ) {
        userStoresHydratedUserRef.current = currentUserId;
        userStoresPendingLoadRef.current = null;
      }
      return;
    }

    try {
      localStorage.setItem(getUserStoresKey(currentUserId), JSON.stringify(userStores));
    } catch (e) {
      console.error('Error saving user stores to localStorage:', e);
    }
  }, [userStores, currentUserId]);

  useEffect(() => {
    if (!currentUserId || !currentStore?.id) return;
    localStorage.setItem(getActiveStoreKey(currentUserId), currentStore.id);
  }, [currentStore?.id, currentUserId]);

  // Cross-tab / cross-window synchronization via BroadcastChannel
  const broadcastStoreUpdate = broadcastStoreEntityUpdate;

  // Listen to remote changes from other windows/tabs in real-time
  useEffect(() => {
    if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return;
    try {
      const ch = new BroadcastChannel('savatchi_store_sync');
      ch.onmessage = (e) => {
        const data = e.data || {};
        const { type, entity, storeId, senderId, ownerId } = data;
        if (type === 'OWNER_EMPLOYEE_REMOVED') {
          const curOwnerId = currentStore?.ownerId || currentUserId;
          if (ownerId && curOwnerId && String(ownerId) === String(curOwnerId)) {
            setEmployees(prev => {
              const next = sanitizeStoreEmployees(
                (prev || []).filter(emp => !isEmployeeMatch(emp, { accountId: data.employeeUserId, email: data.employeeEmail })),
                currentStore?.ownerId,
                currentStore?.ownerEmail
              );
              employeesRef.current = next;
              return next;
            });
          }
          return;
        }
        if (storeId && currentStore?.id && storeId === currentStore.id && senderId !== currentUserId) {
          const sId = currentStore.id;
          const meta = ENTITY_STORAGE_META[entity];
          if (meta) {
            const reloaded = getScopedStoreData(meta.getter, meta.legacy, sId, currentStore);
            if (reloaded) {
              meta.ref.current = reloaded;
              meta.setter(reloaded);
            }
          }
        }
      };
      return () => {
        ch.close();
      };
    } catch (err) {}
  }, [currentStore?.id, currentStore?.ownerId, currentStore?.ownerEmail, currentUserId]);

  const persistIfHydrated = useCallback((entity, stateList) => {
    const sId = currentStore?.id;
    const scope = currentUserId && sId ? `${currentUserId}::${sId}` : null;
    if (!scope) return;

    const pending = entityPendingLoadRef.current;
    if (!pending || pending.scope !== scope) {
      // Hali bu do'kon va foydalanuvchi uchun gidratsiya yuklanmagan — eski/bo'sh state bilan saqlamaymiz
      return;
    }

    if (!pending.confirmed) pending.confirmed = {};

    if (!pending.confirmed[entity]) {
      if (stateList === pending.loaded?.[entity]) {
        // Boshlang'ich yuklangan massiv birinchi marta haqiqiy state da commit bo'ldi
        pending.confirmed[entity] = true;
        if (entity === 'sales') {
          salesHydratedScopeRef.current = scope;
          salesPendingLoadRef.current = null;
        }
        return;
      }
      // Muhim: authUser / currentStore o'zgargan birinchi renderda React state hali eski ([]) bo'ladi!
      // Pending bilan mos kelmaguncha localStorage ustiga [] yozilmasin!
      return;
    }

    if (pending.loaded && stateList === pending.loaded[entity]) {
      return;
    }

    writeEntityToStorage(entity, currentStore, stateList);
  }, [currentStore, currentUserId, writeEntityToStorage]);

  useEffect(() => { persistIfHydrated('products', products); }, [products, persistIfHydrated]);
  useEffect(() => { persistIfHydrated('sales', sales); }, [sales, persistIfHydrated]);

  useEffect(() => { persistIfHydrated('debts', debts); }, [debts, persistIfHydrated]);
  useEffect(() => { persistIfHydrated('orders', orders); }, [orders, persistIfHydrated]);
  useEffect(() => { persistIfHydrated('employees', employees); }, [employees, persistIfHydrated]);
  useEffect(() => { persistIfHydrated('activities', activities); }, [activities, persistIfHydrated]);
  useEffect(() => { persistIfHydrated('rentals', rentals); }, [rentals, persistIfHydrated]);
  useEffect(() => { persistIfHydrated('installments', installments); }, [installments, persistIfHydrated]);
  useEffect(() => { persistIfHydrated('expenses', expenses); }, [expenses, persistIfHydrated]);
  useEffect(() => { persistIfHydrated('promotions', promotions); }, [promotions, persistIfHydrated]);

  // Switch Active Store
  const switchStore = (storeIdOrType) => {
    if (!currentUserId) {
      console.warn('switchStore called without authenticated user');
      return null;
    }
    // Xodim uchun do'kon almashtirish qat'iyan taqiqlanadi (Talab 9)
    if (isEmployee) {
      console.warn('Xodim do‘konni almashtira olmaydi!');
      return currentStore;
    }
    let target = userStores.find(s => s.id === storeIdOrType);
    if (!target) {
      target = userStores.find(s => s.type === storeIdOrType);
    }
    if (!target) {
      const cfg = getStoreTypeById(storeIdOrType);
      target = {
        id: `store_${storeIdOrType}_${Date.now()}`,
        name: `Savatchi ${cfg.name}`,
        type: storeIdOrType,
        emoji: cfg.emoji,
        ownerId: currentUserId,
        ownerEmail: authUser?.email || '',
        createdAt: new Date().toISOString()
      };
      const updated = [...userStores, target];
      userStoresHydratedUserRef.current = currentUserId;
      setUserStores(updated);
      if (currentUserId) {
        localStorage.setItem(getUserStoresKey(currentUserId), JSON.stringify(updated));
      }
    }
    const isSameActiveStore =
      activeStoreIdRef.current === target.id &&
      selectedStoreIdRef.current === target.id &&
      loadedStoreIdRef.current === target.id;
    if (!isSameActiveStore) {
      loadedStoreIdRef.current = null;
      hydratedScopeRef.current = null;
      pendingHydrationRef.current = null;
      salesHydratedScopeRef.current = null;
      salesPendingLoadRef.current = null;
      entityPendingLoadRef.current = { scope: null, loaded: {} };
    }
    selectedStoreIdRef.current = target.id;
    activeStoreIdRef.current = target.id;
    setSelectedStoreId(target.id);
    if (currentUserId) {
      localStorage.setItem(getActiveStoreKey(currentUserId), target.id);
      localStorage.setItem(`savatchi_owner_${currentUserId}_active_store`, target.id);
    }

    // CLOUD PERSISTENCE: Target store public.stores da mavjudligini ta'minlash (Outbox bilan oflaynga chidamli)
    if (isSupabaseConfigured && currentUserId && isValidUUID(currentUserId) && target) {
      dispatchCloudOp({
        storeId: target.id,
        entity: 'stores',
        action: 'upsert',
        recordId: target.id,
        payload: { record: target },
        silent: true
      }).catch(err => {
        console.warn('[switchStore] stores.upsert xatosi:', err?.message);
      });
    }

    // Server va Realtime sinxronlash (Owner -> Employee) (Talab 1, 2, 3, 4)
    if (isSupabaseConfigured && supabase && currentUserId) {
      supabase
        .from('profiles')
        .update({ active_store_id: target.id, updated_at: new Date().toISOString() })
        .eq('id', currentUserId)
        .then(({ error }) => {
          if (error) console.warn('[Supabase Sync] active_store_id update failed:', error.message);
        });

      try {
        const rtChannel = supabase.channel(`savatchi_owner_${currentUserId}`);
        rtChannel.send({
          type: 'broadcast',
          event: 'ACTIVE_STORE_CHANGED',
          payload: {
            ownerId: currentUserId,
            storeId: target.id,
            store: target
          }
        });
      } catch (err) {}
    }

    // Mahalliy brauzer oynalari va tablari uchun BroadcastChannel
    if (typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined') {
      try {
        const ch = new BroadcastChannel('savatchi_store_sync');
        ch.postMessage({
          type: 'OWNER_ACTIVE_STORE_CHANGED',
          ownerId: currentUserId,
          storeId: target.id,
          store: target
        });
        ch.close();
      } catch (e) {}
    }

    // DOM CustomEvent (bitta oyna va test muhitlari uchun)
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('savatchi_owner_active_store_changed', {
        detail: {
          ownerId: currentUserId,
          storeId: target.id,
          store: target
        }
      }));
    }
    return target;
  };

  // setStoreType alias for switchStore
  const setStoreType = (storeTypeId) => {
    return switchStore(storeTypeId);
  };

  // Create a brand new store
  const createNewStore = async ({ name, type }) => {
    if (!currentUserId) {
      console.warn('createNewStore called without authenticated user');
      return null;
    }
    // Xodim yangi do'kon ocha olmaydi (Talab 9)
    if (isEmployee) {
      throw new Error('Xodimlar yangi do‘kon yarata olmaydi!');
    }
    const cfg = getStoreTypeById(type);
    const newStore = {
      id: `store_${type}_${Date.now()}`,
      name: name?.trim() || `Savatchi ${cfg.name} Do‘koni`,
      type: type,
      emoji: cfg.emoji,
      ownerId: currentUserId,
      ownerEmail: authUser?.email || '',
      createdAt: new Date().toISOString()
    };

    // CLOUD PERSISTENCE: Avval public.stores jadvaliga saqlash
    if (isSupabaseConfigured && currentUserId && isValidUUID(currentUserId)) {
      const hasJwt = await hasValidCloudJwtSession();
      if (hasJwt) {
        try {
          await svcDB.stores.upsert(newStore, currentUserId, { suppressRetryableErrorEvent: true });
          ensuredStoreIdsRef.current.add(newStore.id);
        } catch (err) {
          console.error('[createNewStore] Supabase stores.upsert xatosi:', err);
          if (isRetryableCloudError(err)) {
            const queuedStoreOp = enqueueOutboxOp({
              userId: currentUserId,
              storeId: newStore.id,
              entity: 'stores',
              action: 'upsert',
              recordId: newStore.id,
              payload: { record: newStore }
            });
            setPendingSyncCount(getPendingOutboxCount(currentUserId, activeStoreIdRef.current));
            if (queuedStoreOp) {
              notifySyncEvent('queued', {
                entity: 'stores',
                action: 'upsert',
                id: newStore.id,
                savedLocally: true,
                message: err?.message
              });
            } else {
              notifySyncEvent('error', {
                table: 'stores',
                action: 'upsert',
                id: newStore.id,
                savedLocally: false,
                message: err?.message || 'Do‘konni lokal Outbox navbatiga saqlab bo‘lmadi.'
              });
            }
          } else {
            throw new Error(`Do‘konni serverda yaratib bo‘lmadi: ${err.message || 'Baza xatosi'}`);
          }
        }
      } else {
        const queuedStoreOp = enqueueOutboxOp({
          userId: currentUserId,
          storeId: newStore.id,
          entity: 'stores',
          action: 'upsert',
          recordId: newStore.id,
          payload: { record: newStore }
        });
        setPendingSyncCount(getPendingOutboxCount(currentUserId, activeStoreIdRef.current));
        if (queuedStoreOp) {
          notifySyncEvent('queued', {
            entity: 'stores',
            action: 'upsert',
            id: newStore.id,
            savedLocally: true,
            message: 'Internet bilan aloqa uzildi. Yangi do‘kon qurilmada saqlandi va aloqa tiklanganda yuboriladi.'
          });
        } else {
          notifySyncEvent('error', {
            table: 'stores',
            action: 'upsert',
            id: newStore.id,
            savedLocally: false,
            message: 'Yangi do‘konni lokal Outbox navbatiga saqlab bo‘lmadi.'
          });
        }
      }
    }

    loadedStoreIdRef.current = null;
    hydratedScopeRef.current = null;
    pendingHydrationRef.current = null;
    salesHydratedScopeRef.current = null;
    salesPendingLoadRef.current = null;
    entityPendingLoadRef.current = { scope: null, loaded: {} };
    selectedStoreIdRef.current = newStore.id;
    activeStoreIdRef.current = newStore.id;
    const updated = [...userStores, newStore];
    userStoresHydratedUserRef.current = currentUserId;
    setUserStores(updated);
    if (currentUserId) {
      localStorage.setItem(getUserStoresKey(currentUserId), JSON.stringify(updated));
      localStorage.setItem(getActiveStoreKey(currentUserId), newStore.id);
      localStorage.setItem(`savatchi_owner_${currentUserId}_active_store`, newStore.id);
    }
    setSelectedStoreId(newStore.id);

    // Sync active_store_id on profiles
    if (isSupabaseConfigured && supabase && currentUserId && isValidUUID(currentUserId)) {
      supabase
        .from('profiles')
        .update({ active_store_id: newStore.id, updated_at: new Date().toISOString() })
        .eq('id', currentUserId)
        .then(({ error }) => {
          if (error) console.warn('[Supabase Sync] active_store_id update failed:', error.message);
        });
    }

    return newStore;
  };

  // Do'kon nomini yagona ishonchli manba (currentStore / userStores / Cloud public.stores) da yangilash
  const updateStoreName = useCallback(async (newName, targetStoreId = null) => {
    const trimmed = sanitizeTextInput(newName);
    const sid = targetStoreId || activeStoreIdRef.current;
    const uid = activeUserIdRef.current;
    if (!trimmed || !sid || !uid) return null;

    const existing = (userStoresRef.current || []).find(s => s.id === sid) || currentStoreRef.current;
    if (!existing || existing.id !== sid || existing.isInitialEmpty) return null;
    if (existing.isEmployeeStore || existing.role === 'Xodim') {
      throw new Error("Xodim do‘kon nomini o‘zgartira olmaydi!");
    }

    const updatedStore = { ...existing, name: trimmed };
    const updatedList = (userStoresRef.current || []).map(s => (s.id === sid ? updatedStore : s));
    userStoresHydratedUserRef.current = uid;
    userStoresRef.current = updatedList;
    setUserStores(updatedList);
    try {
      localStorage.setItem(getUserStoresKey(uid), JSON.stringify(updatedList));
    } catch (e) {}

    if (isSupabaseConfigured && isValidUUID(uid)) {
      await dispatchCloudOp({
        storeId: sid,
        entity: 'stores',
        action: 'upsert',
        recordId: sid,
        payload: { record: updatedStore },
        silent: false
      });
    }

    return updatedStore;
  }, [dispatchCloudOp]);

  // Activity Logger — har doim tizimga kirgan foydalanuvchi va uning roli nomidan to'liq snapshot bilan yoziladi
  const logActivity = (userNameOverride, actionName, changeDetail, categoryName = 'Umumiy', extraMeta = null) => {
    const targetStoreObj = currentStoreRef.current;
    const targetStoreId = (extraMeta && extraMeta.storeId) || targetStoreObj?.id || activeStoreIdRef.current;
    const targetStoreName = (extraMeta && extraMeta.storeName) || targetStoreObj?.name || '';
    const isExternalActor = Boolean(extraMeta?.isExternalActor);
    const resolvedUser = isExternalActor
      ? (userNameOverride || 'Foydalanuvchi')
      : (currentUserName || userNameOverride || 'Foydalanuvchi');

    const roleMeta = extraMeta?.actorRole
      ? { actorRole: extraMeta.actorRole, actorRoleType: extraMeta.actorRoleType || 'Egasi' }
      : resolveActorRole({
          isOwner: isOwnerRef.current,
          isEmployee: isEmployeeRef.current,
          rawRole: userRoleRef.current
        });

    const newAct = buildStructuredActivity({
      storeId: targetStoreId,
      storeName: targetStoreName,
      userId: isExternalActor ? (extraMeta?.userId || null) : activeUserIdRef.current,
      user: resolvedUser,
      actorRole: roleMeta.actorRole,
      actorRoleType: roleMeta.actorRoleType,
      bg: extraMeta?.bg || 'bg-blue-500',
      category: categoryName,
      actionType: extraMeta?.actionType || 'update',
      action: actionName,
      detail: changeDetail,
      entityType: extraMeta?.entityType || null,
      entityId: extraMeta?.entityId || null,
      entityName: extraMeta?.entityName || '',
      status: extraMeta?.status || 'Bajarildi',
      before: extraMeta?.before || null,
      after: extraMeta?.after || null,
      changes: extraMeta?.changes || null,
      items: extraMeta?.items || null,
      totals: extraMeta?.totals || null,
      paymentType: extraMeta?.paymentType || null,
      reason: extraMeta?.reason || null
    });

    if (!extraMeta?.storeId || extraMeta.storeId === activeStoreIdRef.current) {
      setAndPersistEntity('activities', prev => {
        if ((prev || []).some(a => a.id === newAct.id)) return prev;
        return [newAct, ...(prev || [])];
      });
    }

    if (isSupabaseConfigured && targetStoreId) {
      dispatchCloudOp({
        storeId: targetStoreId,
        entity: 'activities',
        action: 'insert',
        recordId: newAct.id,
        payload: { record: newAct },
        coalesce: false,
        silent: true
      }).catch(() => {});
    }
    return newAct;
  };

  // Product Actions
  const addProduct = async (productData, userName) => {
    userName = currentUserName || userName || 'Foydalanuvchi';
    const targetStore = currentStoreRef.current;
    const sId = targetStore?.id || activeStoreIdRef.current || '';
    const resolvedStoreType = productData.storeType || targetStore?.type || storeType;
    const defaultThresholds = getDefaultStockThresholds(resolvedStoreType);
    const hasCustomLow = productData.lowStockThreshold !== undefined && productData.lowStockThreshold !== '' && Number.isFinite(Number(productData.lowStockThreshold));
    const hasCustomSuff = productData.sufficientStockThreshold !== undefined && productData.sufficientStockThreshold !== '' && Number.isFinite(Number(productData.sufficientStockThreshold));
    const lowStockThreshold = hasCustomLow ? Math.max(0, Number(productData.lowStockThreshold)) : defaultThresholds.low;
    const sufficientStockThreshold = hasCustomSuff ? Math.max(0, Number(productData.sufficientStockThreshold)) : defaultThresholds.sufficient;
    const resolvedCategory =
      addStoreCategory(productData.category) ||
      storeCategories[0] ||
      storeConfig.categories?.[0] ||
      'Umumiy';
    const newProduct = {
      id: 'prod-' + Date.now() + '-' + Math.floor(Math.random() * 100),
      emoji: productData.emoji || storeConfig.stickers?.[0] || '📦',
      name: productData.name,
      unit: productData.unit || storeConfig.units?.[0] || 'dona',
      stock: Number(productData.stock) || 0,
      price: Number(productData.price) || 0,
      costPrice: productData.costPrice !== undefined && productData.costPrice !== '' ? Number(productData.costPrice) : Math.round((Number(productData.price) || 0) * 0.75),
      storeId: sId,
      storeType: resolvedStoreType,
      updatedAt: new Date().toISOString(),
      ...productData,
      category: resolvedCategory,
      lowStockThreshold,
      sufficientStockThreshold,
      minStock: lowStockThreshold,
      discountPercent: normalizeDiscountPercent(productData.discountPercent)
    };
    if (isGramUnit(newProduct.unit)) {
      newProduct.unitWeightGrams = resolveProductUnitWeightGrams(productData.unitWeightGrams);
      newProduct.stockGrams = Math.max(0, Math.round((Number(newProduct.stock) || 0) * newProduct.unitWeightGrams * 1000) / 1000);
    } else {
      delete newProduct.unitWeightGrams;
      delete newProduct.stockGrams;
    }
    newProduct.status = resolveProductStatus(newProduct, resolvedStoreType);

    setAndPersistEntity('products', prev => [newProduct, ...prev]);

    const syncRes = await dispatchCloudOp({
      storeId: newProduct.storeId,
      entity: 'products',
      action: 'upsert',
      recordId: newProduct.id,
      payload: { record: newProduct, isCreate: true }
    });

    const discText = newProduct.discountPercent > 0 ? ` | Chegirma: −${newProduct.discountPercent}%` : '';
    const isGramNewProd = isGramUnitProduct(newProduct);
    const stockLogText = isGramNewProd
      ? formatGramUnitDualQty(newProduct.stock, newProduct.stock * newProduct.unitWeightGrams)
      : `${formatNumberUZS(newProduct.stock)} ${newProduct.unit}`;
    const unitWeightLogText = isGramNewProd
      ? ` | 1 dona og‘irligi: ${formatDecimalCommaUZ(newProduct.unitWeightGrams, 3)} gramm`
      : '';
    logActivity(
      userName,
      `Yangi mahsulot qo‘shildi: ${newProduct.name}`,
      `Narx: ${formatMoneyUZS(newProduct.price)} | Tannarx: ${formatMoneyUZS(newProduct.costPrice)} | Qoldiq: ${stockLogText}${unitWeightLogText} | Miqdor hisobi: Kam ≤ ${formatNumberUZS(newProduct.lowStockThreshold)}, Yetarli ≥ ${formatNumberUZS(newProduct.sufficientStockThreshold)}${discText}`,
      'Ombor',
      {
        actionType: 'create',
        entityType: 'product',
        entityId: newProduct.id,
        entityName: newProduct.name,
        status: newProduct.status,
        after: {
          name: newProduct.name,
          category: newProduct.category,
          unit: newProduct.unit,
          ...(isGramNewProd ? { unitWeightGrams: newProduct.unitWeightGrams } : {}),
          price: newProduct.price,
          costPrice: newProduct.costPrice,
          stock: newProduct.stock,
          lowStockThreshold: newProduct.lowStockThreshold,
          sufficientStockThreshold: newProduct.sufficientStockThreshold,
          discountPercent: newProduct.discountPercent,
          status: newProduct.status
        }
      }
    );

    return { ...newProduct, _syncStatus: syncRes.synced ? 'synced' : 'queued' };
  };

  const updateProduct = async (id, updates, userName, reason = '') => {
    userName = currentUserName || userName || 'Foydalanuvchi';
    const curList = productsRef.current || [];
    const target = curList.find(p => p.id === id);
    if (!target) return null;

    const updatedTarget = { ...target, ...updates, updatedAt: new Date().toISOString() };
    if ('category' in updates) {
      updatedTarget.category =
        addStoreCategory(updates.category) ||
        target.category ||
        storeCategories[0] ||
        storeConfig.categories?.[0] ||
        'Umumiy';
    }
    const resolvedStoreType = updatedTarget.storeType || target.storeType || currentStoreRef.current?.type || storeType;
    if ('discountPercent' in updates) {
      updatedTarget.discountPercent = normalizeDiscountPercent(updates.discountPercent);
    }
    if ('lowStockThreshold' in updates && updates.lowStockThreshold !== undefined && updates.lowStockThreshold !== '' && Number.isFinite(Number(updates.lowStockThreshold))) {
      updatedTarget.lowStockThreshold = Math.max(0, Number(updates.lowStockThreshold));
      updatedTarget.minStock = updatedTarget.lowStockThreshold;
    }
    if ('sufficientStockThreshold' in updates && updates.sufficientStockThreshold !== undefined && updates.sufficientStockThreshold !== '' && Number.isFinite(Number(updates.sufficientStockThreshold))) {
      updatedTarget.sufficientStockThreshold = Math.max(0, Number(updates.sufficientStockThreshold));
    }
    if (isGramUnit(updatedTarget.unit)) {
      updatedTarget.unitWeightGrams = resolveProductUnitWeightGrams(
        'unitWeightGrams' in updates ? updates.unitWeightGrams : updatedTarget.unitWeightGrams
      );
    } else {
      delete updatedTarget.unitWeightGrams;
    }
    updatedTarget.status = resolveProductStatus(updatedTarget, resolvedStoreType);
    const diffInfo = buildProductDiffDetails(target, updatedTarget, reason);

    const oldStock = roundStockQty(Number(target.stock) || 0);
    const prevTotalGrams = isGramUnit(updatedTarget.unit)
      ? getProductTotalGrams(target, updatedTarget.unitWeightGrams)
      : 0;
    const hasExplicitStockGrams =
      isGramUnit(updatedTarget.unit) &&
      'stockGrams' in updates &&
      updates.stockGrams !== undefined &&
      updates.stockGrams !== null &&
      Number.isFinite(Number(updates.stockGrams));
    const explicitNextGrams = hasExplicitStockGrams
      ? Math.max(0, Math.round(Number(updates.stockGrams) * 1000) / 1000)
      : null;

    const hasEditedStock =
      'stock' in updates &&
      updates.stock !== undefined &&
      updates.stock !== '' &&
      Number.isFinite(Number(updates.stock)) &&
      (isGramUnit(updatedTarget.unit) && explicitNextGrams !== null
        ? Math.abs(explicitNextGrams - prevTotalGrams) > 0.0005
        : roundStockQty(Number(updates.stock)) !== oldStock);
    const stockDelta = hasEditedStock ? Number((roundStockQty(Number(updates.stock)) - oldStock).toFixed(6)) : 0;

    if (isGramUnit(updatedTarget.unit)) {
      const nextStockNum = roundStockQty(Number(updatedTarget.stock) || 0);
      const unitWeightChanged =
        'unitWeightGrams' in updates &&
        resolveProductUnitWeightGrams(target.unitWeightGrams) !== updatedTarget.unitWeightGrams;
      if (explicitNextGrams !== null) {
        updatedTarget.stockGrams = explicitNextGrams;
      } else if (hasEditedStock || unitWeightChanged || target.stockGrams === undefined || target.stockGrams === null) {
        updatedTarget.stockGrams = Math.max(0, Math.round(nextStockNum * updatedTarget.unitWeightGrams * 1000) / 1000);
      } else {
        updatedTarget.stockGrams = prevTotalGrams;
      }
    } else {
      delete updatedTarget.stockGrams;
    }

    setAndPersistEntity('products', curList.map(p => (p.id === id ? updatedTarget : p)));

    const stockDeltaGrams = isGramUnit(updatedTarget.unit) && hasEditedStock
      ? Number((updatedTarget.stockGrams - prevTotalGrams).toFixed(3))
      : 0;
    const upsertPayload = {
      record: updatedTarget,
      preserveServerStock: true,
      ...(hasEditedStock && stockDelta !== 0 ? { stockDelta } : {}),
      ...(hasEditedStock && stockDeltaGrams !== 0 ? { stockDeltaGrams } : {})
    };
    const syncRes = await dispatchCloudOp({
      storeId: updatedTarget.storeId || currentStoreRef.current?.id,
      entity: 'products',
      action: 'upsert',
      recordId: id,
      payload: upsertPayload
    });

    logActivity(userName, diffInfo.action, diffInfo.detail, diffInfo.category, {
      actionType: diffInfo.actionType,
      entityType: 'product',
      entityId: id,
      entityName: updatedTarget.name,
      status: updatedTarget.status,
      before: diffInfo.before,
      after: diffInfo.after,
      changes: diffInfo.changes,
      reason: diffInfo.reason
    });

    return { ...updatedTarget, _syncStatus: syncRes.synced ? 'synced' : 'queued' };
  };

  const adjustStock = async (id, delta, userName, reason = '') => {
    userName = currentUserName || userName || 'Foydalanuvchi';
    const curList = productsRef.current || [];
    const target = curList.find(p => p.id === id);
    if (!target) return null;

    const isGramTarget = isGramUnitProduct(target);
    const targetUnitWeight = isGramTarget ? resolveProductUnitWeightGrams(target) : null;
    const gramAdjust = isGramTarget ? applyGramUnitStockDelta(target, (Number(delta) || 0) * targetUnitWeight) : null;
    const oldStock = Number(target.stock) || 0;
    const newStock = isGramTarget ? gramAdjust.newStock : roundStockQty(Math.max(0, oldStock + delta));
    const status = resolveProductStatus({ ...target, stock: newStock }, target.storeType || currentStoreRef.current?.type || storeType);
    const updatedTarget = {
      ...target,
      stock: newStock,
      ...(isGramTarget ? { stockGrams: gramAdjust.newGrams } : {}),
      status,
      updatedAt: new Date().toISOString()
    };
    const unit = target.unit || 'dona';
    const actualDiff = isGramTarget ? gramAdjust.stockDelta : Number((newStock - oldStock).toFixed(6));

    setAndPersistEntity('products', curList.map(p => (p.id === id ? updatedTarget : p)));

    const syncRes = await dispatchCloudOp({
      storeId: updatedTarget.storeId || currentStoreRef.current?.id,
      entity: 'products',
      action: 'updateStock',
      recordId: id,
      payload: {
        delta: actualDiff,
        ...(isGramTarget ? { deltaGrams: Number((gramAdjust.newGrams - gramAdjust.oldGrams).toFixed(3)), newStockGrams: gramAdjust.newGrams } : {}),
        newStock: updatedTarget.stock,
        product: updatedTarget,
        status,
        storeType: target.storeType || currentStoreRef.current?.type || storeType
      }
    });

    const isIncrease = actualDiff >= 0;
    const oldStockDisplay = isGramTarget
      ? formatGramUnitDualQty(oldStock, gramAdjust.oldGrams)
      : `${formatNumberUZS(oldStock)} ${unit}`;
    const newStockDisplay = isGramTarget
      ? formatGramUnitDualQty(newStock, gramAdjust.newGrams)
      : `${formatNumberUZS(newStock)} ${unit}`;
    const diffLabel = isGramTarget
      ? `${isIncrease ? '+' : '−'}${formatGramUnitDualQty(Math.abs(actualDiff), Math.abs(gramAdjust.newGrams - gramAdjust.oldGrams))}`
      : `${isIncrease ? '+' : '−'}${formatNumberUZS(Math.abs(actualDiff))} ${unit}`;
    const actionLabel = isIncrease
      ? `Ombor qoldig‘i oshirildi: ${target.name}`
      : `Ombor qoldig‘i kamaytirildi: ${target.name}`;
    const reasonText = reason ? ` | Sabab: ${reason}` : '';

    logActivity(
      userName,
      actionLabel,
      `Oldingi qoldiq: ${oldStockDisplay} | O‘zgarish: ${diffLabel} | Yangi qoldiq: ${newStockDisplay}${reasonText}`,
      'Ombor',
      {
        actionType: 'stock',
        entityType: 'product',
        entityId: id,
        entityName: target.name,
        status,
        before: { stock: oldStock, unit, status: target.status },
        after: { stock: newStock, unit, status },
        changes: [
          {
            field: 'stock',
            label: 'Ombor qoldig‘i',
            before: oldStockDisplay,
            after: newStockDisplay,
            diff: diffLabel
          }
        ],
        reason: reason || "Qo‘lda tezkor o‘zgartirish"
      }
    );

    return { ...updatedTarget, _syncStatus: syncRes.synced ? 'synced' : 'queued' };
  };

  const deleteProduct = async (id, userName) => {
    userName = currentUserName || userName || 'Foydalanuvchi';
    const curList = productsRef.current || [];
    const p = curList.find(prod => prod.id === id);
    if (!p) return { synced: true };

    const targetStoreId = p.storeId || currentStoreRef.current?.id;
    setAndPersistEntity('products', curList.filter(prod => prod.id !== id));

    const delRes = await dispatchCloudOp({
      storeId: targetStoreId,
      entity: 'products',
      action: 'delete',
      recordId: id,
      payload: { id }
    });

    logActivity(
      userName,
      `Mahsulot o‘chirildi: ${p.name}`,
      `Ombordan o‘chirildi | Qoldiq: ${formatNumberUZS(p.stock)} ${p.unit || 'dona'} | Narx: ${formatMoneyUZS(p.price)}`,
      'Ombor',
      {
        actionType: 'delete',
        entityType: 'product',
        entityId: id,
        entityName: p.name,
        status: 'O‘chirilgan',
        before: {
          name: p.name,
          category: p.category,
          unit: p.unit || 'dona',
          stock: Number(p.stock) || 0,
          price: Number(p.price) || 0,
          costPrice: Number(p.costPrice) || 0
        }
      }
    );

    return delRes;
  };

  // Sales Actions
  const addSale = async (saleData, userName) => {
    userName = currentUserName || userName || 'Foydalanuvchi';
    const now = new Date();
    const hours = String(now.getHours()).padStart(2, '0');
    const mins = String(now.getMinutes()).padStart(2, '0');
    const timeStr = `${hours}:${mins}`;
    const latestProducts = productsRef.current || [];

    const hasItemsArray = Array.isArray(saleData?.items) && saleData.items.length > 0;
    let normalizedItems = null;
    let stockDeltaMap = new Map();
    let gramDeltaMap = new Map();

    if (hasItemsArray) {
      normalizedItems = saleData.items.map((item) => {
        const matchedProd = item.productId ? latestProducts.find(p => p.id === item.productId) : null;
        const isWeighted = item.isWeighted === true;
        const itemUnit = item.unit || matchedProd?.unit || 'dona';
        const isGramUnitSale = !isWeighted && (item.isGramUnitSale === true || isGramUnit(itemUnit));
        const isFractionalQty = isWeighted || isGramUnitSale;
        const qty = isFractionalQty ? roundStockQty(item.qty) : Math.floor(Number(item.qty));
        if (!Number.isFinite(qty) || (isFractionalQty ? qty <= 0 : qty < 1)) {
          throw new Error(`"${item.productName || item.product || 'Mahsulot'}" miqdori kamida 1 bo‘lishi kerak.`);
        }
        const isBonus = item.isBonus === true;
        const resolvedUnitWeight = isGramUnitSale
          ? resolveProductUnitWeightGrams(item.unitWeightGrams ?? matchedProd?.unitWeightGrams)
          : null;
        const resolvedSoldGrams = isGramUnitSale
          ? (item.soldGrams !== undefined && item.soldGrams !== null
            ? Number(item.soldGrams) || 0
            : Math.round(qty * resolvedUnitWeight))
          : null;
        const matchedDiscPct = !isBonus ? normalizeDiscountPercent(item.discountPercent ?? matchedProd?.discountPercent) : 0;
        const baseOriginalPrice = !isBonus
          ? Math.max(0, Math.round(Number(item.originalPrice ?? matchedProd?.price ?? item.price ?? 0) || 0))
          : 0;
        const pricingSnapshot = !isBonus
          ? calculateProductDiscountPricing(baseOriginalPrice, matchedDiscPct)
          : { originalPrice: 0, discountPercent: 0, discountAmount: 0, discountedPrice: 0, hasDiscount: false };
        const price = isBonus
          ? 0
          : (item.price !== undefined && item.price !== null
              ? Number(item.price)
              : pricingSnapshot.discountedPrice);
        const itemTotal = isBonus ? 0 : (item.total !== undefined ? Number(item.total) : qty * price);
        let itemCostPrice = isBonus ? 0 : null;
        let itemCostStatus = isBonus ? 'not_applicable' : 'unknown';
        if (!isBonus) {
          if (item.costPrice !== undefined && item.costPrice !== null && !isNaN(Number(item.costPrice)) && Number(item.costPrice) >= 0) {
            itemCostPrice = Number(item.costPrice);
            itemCostStatus = 'exact';
          } else if (matchedProd && matchedProd.costPrice !== undefined && matchedProd.costPrice !== null && !isNaN(Number(matchedProd.costPrice)) && Number(matchedProd.costPrice) >= 0) {
            itemCostPrice = Number(matchedProd.costPrice);
            itemCostStatus = 'exact';
          }
        }
        if (item.productId && !saleData.isDebtCollection) {
          stockDeltaMap.set(item.productId, roundStockQty((stockDeltaMap.get(item.productId) || 0) + qty));
          if (isGramUnitSale && resolvedSoldGrams > 0) {
            gramDeltaMap.set(item.productId, Math.round(((gramDeltaMap.get(item.productId) || 0) + resolvedSoldGrams) * 1000) / 1000);
          }
        }
        return {
          slotNumber: item.slotNumber || undefined,
          productId: item.productId || null,
          productName: item.productName || item.product || matchedProd?.name || 'Mahsulot',
          emoji: item.emoji || matchedProd?.emoji || '📦',
          unit: itemUnit,
          qty,
          ...(isWeighted ? {
            isWeighted: true,
            weightGrams: Number(item.weightGrams) || Math.round(qty * 1000),
            pricePerKg: isBonus ? 0 : (Number(item.pricePerKg ?? matchedProd?.price ?? 0) || 0)
          } : {}),
          ...(isGramUnitSale ? {
            isGramUnitSale: true,
            soldGrams: resolvedSoldGrams,
            unitWeightGrams: resolvedUnitWeight,
            unitStandardPrice: isBonus ? 0 : (Number(item.unitStandardPrice ?? matchedProd?.price ?? price ?? 0) || 0)
          } : {}),
          price,
          total: itemTotal,
          ...(!isBonus && matchedDiscPct > 0 ? {
            originalPrice: baseOriginalPrice,
            discountPercent: matchedDiscPct,
            discountAmount: Math.max(0, isFractionalQty ? (baseOriginalPrice - itemTotal) : (baseOriginalPrice - price)),
            discountedPrice: isFractionalQty ? itemTotal : price
          } : {}),
          costPrice: itemCostPrice,
          costStatus: itemCostStatus,
          ...(isBonus ? { isBonus: true } : {}),
          ...(item.promoId ? { promoId: item.promoId } : {}),
          ...(item.promoType ? { promoType: item.promoType } : {}),
          ...(item.promoLabel ? { promoLabel: item.promoLabel } : {}),
          ...(Array.isArray(item.sourceSlotNumbers) && item.sourceSlotNumbers.length > 0 ? { sourceSlotNumbers: item.sourceSlotNumbers } : {}),
          ...(item.isOverflow ? { isOverflow: true } : {}),
          ...(item.isPromoMain ? { isPromoMain: true } : {}),
          ...(Array.isArray(item.promoTypes) && item.promoTypes.length > 0 ? { promoTypes: item.promoTypes } : {})
        };
      });

      if (!saleData.isDebtCollection) {
        for (const [prodId, neededQty] of stockDeltaMap.entries()) {
          const matchedProd = latestProducts.find(p => p.id === prodId);
          if (!matchedProd) {
            throw new Error('Tanlangan mahsulot omborda topilmadi.');
          }
          const available = roundStockQty(matchedProd.stock);
          if (neededQty > available + 1e-6) {
            throw new Error(`"${matchedProd.name}" omborda yetarli emas (Qoldiq: ${available}, so‘ralgan: ${neededQty}).`);
          }
        }
      }
    } else if (saleData.productId && !saleData.isDebtCollection) {
      const qty = (saleData.qty !== undefined && saleData.qty !== null && Number.isFinite(Number(saleData.qty))) ? Number(saleData.qty) : 1;
      stockDeltaMap.set(saleData.productId, qty);
      if (saleData.isGramUnitSale && Number(saleData.soldGrams) > 0) {
        gramDeltaMap.set(saleData.productId, Math.round(Number(saleData.soldGrams) * 1000) / 1000);
      }
    }

    let costPrice = null;
    let costStatus = 'unknown';

    if (normalizedItems) {
      const paidItems = normalizedItems.filter(it => !it.isBonus);
      const costBasis = paidItems.length > 0 ? paidItems : normalizedItems;
      const totalQty = costBasis.reduce((sum, it) => sum + it.qty, 0);
      const allExact = costBasis.every(it => it.costStatus === 'exact');
      if (allExact && totalQty > 0) {
        const totalCostSum = costBasis.reduce((sum, it) => sum + (it.costPrice * it.qty), 0);
        costPrice = Number((totalCostSum / totalQty).toFixed(2));
        costStatus = 'exact';
      }
    } else if (saleData.costPrice !== undefined && saleData.costPrice !== null && !isNaN(Number(saleData.costPrice)) && Number(saleData.costPrice) >= 0) {
      costPrice = Number(saleData.costPrice);
      costStatus = 'exact';
    } else if (saleData.productId) {
      const matchedProd = latestProducts.find(p => p.id === saleData.productId);
      if (matchedProd && matchedProd.costPrice !== undefined && matchedProd.costPrice !== null && !isNaN(Number(matchedProd.costPrice)) && Number(matchedProd.costPrice) >= 0) {
        costPrice = Number(matchedProd.costPrice);
        costStatus = 'exact';
      }
    } else if (saleData.isDebtCollection) {
      costPrice = 0;
      costStatus = 'not_applicable';
    }

    const hasAgreedTotal =
      saleData.agreedTotal !== undefined &&
      saleData.agreedTotal !== null &&
      String(saleData.agreedTotal).trim() !== '' &&
      Number.isFinite(Number(saleData.agreedTotal)) &&
      Number(saleData.agreedTotal) >= 0;
    const agreedTotalValue = hasAgreedTotal ? Math.floor(Number(saleData.agreedTotal)) : null;

    let summaryProduct = saleData.productName || saleData.product;
    let summaryQty = (saleData.qty !== undefined && saleData.qty !== null && Number.isFinite(Number(saleData.qty))) ? Number(saleData.qty) : 1;
    let summaryUnit = saleData.unit || 'dona';
    let summaryPrice = Number(saleData.price) || 0;
    let autoTotal = saleData.autoTotal !== undefined ? Number(saleData.autoTotal) : (saleData.total !== undefined ? Number(saleData.total) : (summaryQty * summaryPrice));
    let summaryTotal = hasAgreedTotal ? agreedTotalValue : (saleData.total !== undefined ? Number(saleData.total) : autoTotal);
    let summaryProductId = saleData.productId || null;
    let summaryEmoji = saleData.emoji || '📦';
    let summaryDiscountMeta = null;
    let summaryWeightMeta = null;

    if (normalizedItems) {
      const paidItems = normalizedItems.filter(it => !it.isBonus);
      const summaryBasis = paidItems.length > 0 ? paidItems : normalizedItems;
      summaryQty = roundStockQty(summaryBasis.reduce((sum, it) => sum + it.qty, 0));
      autoTotal = summaryBasis.reduce((sum, it) => sum + it.total, 0);
      summaryTotal = hasAgreedTotal ? agreedTotalValue : autoTotal;
      if (summaryBasis.length === 1) {
        summaryProductId = summaryBasis[0].productId;
        summaryProduct = summaryBasis[0].productName;
        summaryUnit = summaryBasis[0].unit;
        summaryPrice = summaryBasis[0].price;
        summaryEmoji = summaryBasis[0].emoji;
        if (summaryBasis[0].isWeighted) {
          summaryWeightMeta = {
            isWeighted: true,
            weightGrams: Number(summaryBasis[0].weightGrams) || Math.round(summaryBasis[0].qty * 1000),
            pricePerKg: Number(summaryBasis[0].pricePerKg) || 0
          };
        } else if (summaryBasis[0].isGramUnitSale) {
          summaryWeightMeta = {
            isGramUnitSale: true,
            soldGrams: Number(summaryBasis[0].soldGrams) || 0,
            unitWeightGrams: resolveProductUnitWeightGrams(summaryBasis[0].unitWeightGrams),
            unitStandardPrice: Number(summaryBasis[0].unitStandardPrice ?? summaryPrice) || 0
          };
        }
        if (Number(summaryBasis[0].discountPercent) > 0) {
          summaryDiscountMeta = {
            originalPrice: Number(summaryBasis[0].originalPrice) || summaryPrice,
            discountPercent: Number(summaryBasis[0].discountPercent),
            discountAmount: Number(summaryBasis[0].discountAmount) || 0,
            discountedPrice: Number(summaryBasis[0].discountedPrice ?? summaryPrice) || summaryPrice
          };
        }
      } else {
        summaryProductId = null;
        const previewNames = summaryBasis.slice(0, 3).map(it => it.productName).join(', ');
        summaryProduct = summaryBasis.length > 3
          ? `${previewNames} (+${summaryBasis.length - 3} ta)`
          : previewNames;
        summaryUnit = 'dona';
        summaryPrice = summaryQty > 0 ? Math.round(summaryTotal / summaryQty) : 0;
        summaryEmoji = '🛒';
      }
    } else if (Number(saleData.discountPercent) > 0) {
      summaryDiscountMeta = {
        originalPrice: Number(saleData.originalPrice ?? summaryPrice) || summaryPrice,
        discountPercent: normalizeDiscountPercent(saleData.discountPercent),
        discountAmount: Number(saleData.discountAmount) || 0,
        discountedPrice: Number(saleData.discountedPrice ?? summaryPrice) || summaryPrice
      };
    }

    const sId = currentStoreRef.current?.id || activeStoreIdRef.current || '';
    const newSale = {
      id: saleData.id || ('s-' + Date.now() + '-' + Math.floor(Math.random() * 100)),
      time: timeStr,
      date: getLocalDateString(now),
      productId: summaryProductId,
      product: summaryProduct,
      emoji: summaryEmoji,
      qty: summaryQty,
      unit: summaryUnit,
      price: summaryPrice,
      ...(summaryWeightMeta ? summaryWeightMeta : {}),
      ...(summaryDiscountMeta ? summaryDiscountMeta : {}),
      costPrice: costPrice,
      costStatus: costStatus,
      costSnapshotDate: now.toISOString(),
      total: summaryTotal,
      ...(hasAgreedTotal ? { agreedTotal: agreedTotalValue, autoTotal } : {}),
      ...(normalizedItems ? { items: normalizedItems } : {}),
      seller: currentUserName || saleData.seller || userName || 'Foydalanuvchi',
      sellerId: currentUserId,
      paymentType: saleData.saleType === 'installment_contract' ? 'Nasiya' : (saleData.paymentType || 'Naqd'),
      saleType: saleData.saleType || (saleData.isDebtCollection ? 'installment_payment' : 'retail'),
      isDebtCollection: saleData.isDebtCollection === true,
      contractId: saleData.contractId || null,
      storeId: sId,
      updatedAt: now.toISOString()
    };

    const stockSyncTargets = [];
    const stockChangeDetails = [];
    if (stockDeltaMap.size > 0 && !saleData.isDebtCollection && !saleData.skipStockDeduction) {
      const nextProducts = latestProducts.map(p => {
        const deductQty = stockDeltaMap.get(p.id);
        if (!deductQty) return p;
        const isGramProd = isGramUnitProduct(p);
        const deductGrams = isGramProd ? gramDeltaMap.get(p.id) : null;
        const gramRes = (isGramProd && deductGrams > 0) ? applyGramUnitStockDelta(p, -deductGrams) : null;
        const oldStock = Number(p.stock) || 0;
        const newStock = gramRes ? gramRes.newStock : roundStockQty(Math.max(0, oldStock - deductQty));
        const effectiveDelta = gramRes ? gramRes.stockDelta : -deductQty;
        const resolvedTargetType = p.storeType || currentStoreRef.current?.type || storeType;
        const status = resolveProductStatus({ ...p, stock: newStock }, resolvedTargetType);
        stockSyncTargets.push({
          id: p.id,
          delta: effectiveDelta,
          ...(gramRes ? { deltaGrams: Number((gramRes.newGrams - gramRes.oldGrams).toFixed(3)), newStockGrams: gramRes.newGrams } : {}),
          newStock,
          status,
          storeType: resolvedTargetType,
          product: gramRes ? { ...p, stockGrams: gramRes.newGrams } : p,
          opId: `sale_create:${newSale.id}:${p.id}`
        });
        stockChangeDetails.push({
          id: p.id,
          name: p.name,
          oldStock,
          newStock,
          ...(gramRes ? { oldGrams: gramRes.oldGrams, newGrams: gramRes.newGrams } : {}),
          unit: p.unit || 'dona',
          ...(isGramProd ? { unitWeightGrams: resolveProductUnitWeightGrams(p) } : {})
        });
        return {
          ...p,
          stock: newStock,
          ...(gramRes ? { stockGrams: gramRes.newGrams } : {}),
          status,
          updatedAt: now.toISOString()
        };
      });
      if (stockSyncTargets.length > 0) {
        setAndPersistEntity('products', nextProducts);
      }
    }

    setAndPersistEntity('sales', prev => [newSale, ...prev]);

    if (saleData.skipCloudDispatch) {
      if (!saleData.skipActivityLog) {
        const saleSummary = buildSaleActivitySummary(newSale, stockChangeDetails);
        logActivity(newSale.seller || userName, `Savdo amalga oshirildi: ${newSale.product}`, saleSummary.detail, 'Savdo', {
          actionType: 'create',
          entityType: 'sale',
          entityId: newSale.id,
          entityName: newSale.product,
          status: 'Bajarildi',
          items: saleSummary.items,
          totals: saleSummary.totals,
          paymentType: saleSummary.paymentType,
          changes: saleSummary.changes,
          after: {
            product: newSale.product,
            total: newSale.total,
            paymentType: saleSummary.paymentType,
            date: newSale.date,
            time: newSale.time
          }
        });
      }
      return { ...newSale, _stockSyncTargets: stockSyncTargets, _syncStatus: 'delegated' };
    }

    const syncRes = await dispatchCloudOp({
      storeId: newSale.storeId,
      entity: 'sales',
      action: 'upsert',
      recordId: newSale.id,
      payload: { record: newSale, stockUpdates: stockSyncTargets }
    });

    if (!saleData.skipActivityLog) {
      const saleSummary = buildSaleActivitySummary(newSale, stockChangeDetails);
      logActivity(newSale.seller || userName, `Savdo amalga oshirildi: ${newSale.product}`, saleSummary.detail, 'Savdo', {
        actionType: 'create',
        entityType: 'sale',
        entityId: newSale.id,
        entityName: newSale.product,
        status: 'Bajarildi',
        items: saleSummary.items,
        totals: saleSummary.totals,
        paymentType: saleSummary.paymentType,
        changes: saleSummary.changes,
        after: {
          product: newSale.product,
          total: newSale.total,
          paymentType: saleSummary.paymentType,
          date: newSale.date,
          time: newSale.time
        }
      });
    }

    return { ...newSale, _syncStatus: syncRes.synced ? 'synced' : 'queued' };
  };

  const cancelSale = async (id, userName) => {
    userName = currentUserName || userName || 'Foydalanuvchi';
    if (!id || cancellingSaleIdsRef.current.has(id)) {
      return { synced: true, alreadyCancelled: true };
    }
    const curSales = salesRef.current || [];
    const s = curSales.find(item => item.id === id);
    if (!s) return { synced: true, alreadyCancelled: true };

    cancellingSaleIdsRef.current.add(id);
    const prevProducts = productsRef.current || [];
    const prevSales = curSales;
    const markedRestoredNow = !restoredCancelledSaleIdsRef.current.has(id);

    const stockUpdates = [];
    const restoredStockChanges = [];
    const nowIso = new Date().toISOString();
    const canRestoreStock = !s.isDebtCollection && !isReturnedSale(s) && markedRestoredNow;

    try {
      if (canRestoreStock) {
        const restoreMap = new Map();
        const restoreGramsMap = new Map();
        if (Array.isArray(s.items) && s.items.length > 0) {
          s.items.forEach((it) => {
            if (it?.productId) {
              const rawQ = Number(it.qty) || 0;
              const q = (it.isWeighted || it.isGramUnitSale || (rawQ > 0 && rawQ % 1 !== 0)) ? roundStockQty(rawQ) : Math.floor(rawQ);
              if (q > 0) restoreMap.set(it.productId, roundStockQty((restoreMap.get(it.productId) || 0) + q));
              if (it.isGramUnitSale) {
                const g = Number(it.soldGrams) || Math.round(rawQ * resolveProductUnitWeightGrams(it.unitWeightGrams));
                if (g > 0) restoreGramsMap.set(it.productId, Math.round(((restoreGramsMap.get(it.productId) || 0) + g) * 1000) / 1000);
              }
            }
          });
        } else {
          if (s.productId) {
            const rawQ = Number(s.qty) || 0;
            const q = (s.isWeighted || s.isGramUnitSale || (rawQ > 0 && rawQ % 1 !== 0)) ? roundStockQty(rawQ) : Math.floor(rawQ);
            if (q > 0) restoreMap.set(s.productId, roundStockQty((restoreMap.get(s.productId) || 0) + q));
            if (s.isGramUnitSale) {
              const g = Number(s.soldGrams) || Math.round(rawQ * resolveProductUnitWeightGrams(s.unitWeightGrams));
              if (g > 0) restoreGramsMap.set(s.productId, Math.round(((restoreGramsMap.get(s.productId) || 0) + g) * 1000) / 1000);
            }
          }
          if (Array.isArray(s.bonusItems)) {
            s.bonusItems.forEach((b) => {
              const bProdId = b?.bonusProductId || b?.productId;
              const rawBQ = Number(b?.qty || b?.bonusQty) || 0;
              const bQty = (b?.isWeighted || b?.isGramUnitSale || (rawBQ > 0 && rawBQ % 1 !== 0)) ? roundStockQty(rawBQ) : Math.floor(rawBQ);
              if (bProdId && bQty > 0) {
                restoreMap.set(bProdId, roundStockQty((restoreMap.get(bProdId) || 0) + bQty));
                if (b?.isGramUnitSale) {
                  const bg = Number(b.soldGrams) || Math.round(rawBQ * resolveProductUnitWeightGrams(b.unitWeightGrams));
                  if (bg > 0) restoreGramsMap.set(bProdId, Math.round(((restoreGramsMap.get(bProdId) || 0) + bg) * 1000) / 1000);
                }
              }
            });
          }
        }

        if (restoreMap.size > 0) {
          const nextProducts = prevProducts.map((p) => {
            const addQty = restoreMap.get(p.id);
            if (!addQty) return p;
            const isGramRestore = isGramUnitProduct(p);
            const restoreUnitW = isGramRestore ? resolveProductUnitWeightGrams(p) : null;
            const addGrams = isGramRestore
              ? (restoreGramsMap.get(p.id) || Math.round(addQty * restoreUnitW * 1000) / 1000)
              : 0;
            const gramRes = (isGramRestore && addGrams > 0) ? applyGramUnitStockDelta(p, addGrams) : null;
            const oldStock = Number(p.stock) || 0;
            const newStock = gramRes ? gramRes.newStock : roundStockQty(Math.max(0, oldStock + addQty));
            const effectiveDelta = gramRes ? gramRes.stockDelta : addQty;
            const resolvedTargetType = p.storeType || currentStoreRef.current?.type || storeType;
            const prodStatus = resolveProductStatus({ ...p, stock: newStock }, resolvedTargetType);
            stockUpdates.push({
              id: p.id,
              delta: effectiveDelta,
              ...(gramRes ? { deltaGrams: Number((gramRes.newGrams - gramRes.oldGrams).toFixed(3)), newStockGrams: gramRes.newGrams } : {}),
              newStock,
              status: prodStatus,
              storeType: resolvedTargetType,
              product: gramRes ? { ...p, stockGrams: gramRes.newGrams } : p,
              opId: `sale_cancel:${id}:${p.id}`
            });
            restoredStockChanges.push({
              field: 'stock',
              label: `Omborga qaytarildi (${p.name})`,
              before: isGramRestore ? formatGramUnitDualQty(oldStock, gramRes ? gramRes.oldGrams : oldStock * restoreUnitW) : `${formatNumberUZS(oldStock)} ${p.unit || 'dona'}`,
              after: isGramRestore ? formatGramUnitDualQty(newStock, gramRes ? gramRes.newGrams : newStock * restoreUnitW) : `${formatNumberUZS(newStock)} ${p.unit || 'dona'}`,
              diff: isGramRestore ? `+${formatGramUnitDualQty(addQty, addGrams)}` : `+${formatNumberUZS(addQty)} ${p.unit || 'dona'}`
            });
            return {
              ...p,
              stock: newStock,
              ...(gramRes ? { stockGrams: gramRes.newGrams } : {}),
              status: prodStatus,
              updatedAt: nowIso
            };
          });
          if (stockUpdates.length > 0) {
            setAndPersistEntity('products', nextProducts);
          }
        }
        restoredCancelledSaleIdsRef.current.add(id);
      }

      setAndPersistEntity('sales', prevSales.filter(item => item.id !== id));

      let delRes;
      try {
        delRes = await dispatchCloudOp({
          storeId: s.storeId || currentStoreRef.current?.id,
          entity: 'sales',
          action: 'delete',
          recordId: id,
          payload: { id, stockUpdates }
        });
      } catch (err) {
        // Atomik rollback: bulut amali rad etilsa lokal ombor va savdo holatini tiklaymiz
        if (markedRestoredNow) {
          restoredCancelledSaleIdsRef.current.delete(id);
        }
        setAndPersistEntity('products', prevProducts);
        setAndPersistEntity('sales', prevSales);
        throw err;
      }

      const cancelPayLabel = normalizePaymentMethodLabel(s.paymentType || 'Naqd');
      const restoredSummary = restoredStockChanges.length > 0
        ? ` | Omborga qaytarildi: ${restoredStockChanges.map(c => `${c.label.replace('Omborga qaytarildi (', '').replace(/\)$/, '')} ${c.diff}`).join(', ')}`
        : '';
      logActivity(
        userName,
        `Savdo bekor qilindi: ${s.product}`,
        `Summa: ${formatMoneyUZS(s.total)} | To‘lov: ${cancelPayLabel} | Savdo vaqti: ${s.date || ''} ${s.time || ''}${restoredSummary}`,
        'Savdo',
        {
          actionType: 'cancel',
          entityType: 'sale',
          entityId: id,
          entityName: s.product,
          status: 'Bekor qilingan',
          paymentType: cancelPayLabel,
          totals: { finalTotal: Number(s.total) || 0 },
          items: Array.isArray(s.items) ? s.items : null,
          before: { status: 'Faol savdo', total: Number(s.total) || 0, paymentType: cancelPayLabel },
          after: { status: 'Bekor qilingan', restoredItemsCount: restoredStockChanges.length },
          changes: restoredStockChanges
        }
      );

      return delRes;
    } finally {
      cancellingSaleIdsRef.current.delete(id);
    }
  };

  // Debts Actions
  const addDebt = async (debtData, userName) => {
    userName = currentUserName || userName || 'Foydalanuvchi';
    const nowIso = new Date().toISOString();
    const newDebt = {
      id: 'd-' + Date.now() + '-' + Math.floor(Math.random() * 100),
      name: debtData.name,
      phone: debtData.phone || '+998 90 000 00 00',
      amount: Number(debtData.amount) || 0,
      originalAmount: Number(debtData.amount) || 0,
      paidAmount: 0,
      givenDate: getLocalDateString(),
      dueDate: debtData.dueDate || getOffsetDateString(7),
      status: 'Kutilmoqda',
      isPaid: false,
      note: debtData.note || '',
      daysOverdue: 0,
      storeId: currentStoreRef.current?.id || activeStoreIdRef.current || '',
      updatedAt: nowIso
    };

    setAndPersistEntity('debts', prev => [newDebt, ...prev]);

    const syncRes = await dispatchCloudOp({
      storeId: newDebt.storeId,
      entity: 'debts',
      action: 'upsert',
      recordId: newDebt.id,
      payload: { record: newDebt }
    });

    logActivity(
      userName,
      `Yangi qarz kiritildi: ${newDebt.name}`,
      `Summa: ${formatMoneyUZS(newDebt.amount)} | Muddat: ${newDebt.dueDate}${newDebt.note ? ` | Izoh: ${newDebt.note}` : ''}`,
      'Qarz',
      {
        actionType: 'create',
        entityType: 'debt',
        entityId: newDebt.id,
        entityName: newDebt.name,
        status: newDebt.status,
        totals: { finalTotal: newDebt.amount },
        after: { name: newDebt.name, amount: newDebt.amount, dueDate: newDebt.dueDate, status: newDebt.status }
      }
    );

    return { ...newDebt, _syncStatus: syncRes.synced ? 'synced' : 'queued' };
  };

  const payDebt = async (id, amountToPay, userName) => {
    userName = currentUserName || userName || 'Foydalanuvchi';
    const numericPay = sanitizeFinancialAmount(amountToPay, { allowZero: false });
    if (numericPay <= 0) return null;

    if (!checkPaymentDebounce(`debt_pay_${id}`)) {
      console.warn('[Xavfsizlik] Takroriy qarz to\'lovi rad etildi:', id);
      return null;
    }

    const curDebts = debtsRef.current || [];
    const target = curDebts.find(d => d.id === id);
    if (!target) return null;

    const oldRemaining = Number(target.amount) || 0;
    const oldPaid = Number(target.paidAmount) || 0;
    const remainingAmount = Math.max(0, oldRemaining - numericPay);
    const newPaidAmount = oldPaid + numericPay;
    const fullyPaid = remainingAmount === 0;

    const updatedDebt = {
      ...target,
      amount: remainingAmount,
      paidAmount: newPaidAmount,
      isPaid: fullyPaid,
      status: fullyPaid ? 'Qarz to‘landi' : 'Qisman to‘langan',
      closedDate: fullyPaid ? new Date().toISOString().split('T')[0] : target.closedDate,
      updatedAt: new Date().toISOString()
    };

    setAndPersistEntity('debts', curDebts.map(d => (d.id === id ? updatedDebt : d)));

    const paymentUuid = generateUUIDv4();
    const syncRes = await dispatchCloudOp({
      storeId: updatedDebt.storeId || currentStoreRef.current?.id,
      entity: 'debts',
      action: 'addPayment',
      recordId: paymentUuid,
      coalesce: false,
      payload: {
        debtId: id,
        paymentUuid,
        amount: numericPay,
        collectorName: userName,
        collectorId: activeUserIdRef.current,
        updatedDebt
      }
    });

    logActivity(
      userName,
      fullyPaid ? `Qarz to‘liq yopildi: ${target.name}` : `Qarz to‘lovi qabul qilindi: ${target.name}`,
      `To‘landi: ${formatMoneyUZS(numericPay)} | Oldingi qoldiq: ${formatMoneyUZS(oldRemaining)} → Yangi qoldiq: ${formatMoneyUZS(remainingAmount)}`,
      'Qarz',
      {
        actionType: 'payment',
        entityType: 'debt',
        entityId: id,
        entityName: target.name,
        status: updatedDebt.status,
        totals: { paidAmount: numericPay, remainingAmount },
        before: { amount: oldRemaining, paidAmount: oldPaid, status: target.status },
        after: { amount: remainingAmount, paidAmount: newPaidAmount, status: updatedDebt.status },
        changes: [
          { field: 'amount', label: 'Qarz qoldig‘i', before: formatMoneyUZS(oldRemaining), after: formatMoneyUZS(remainingAmount), diff: `−${formatMoneyUZS(numericPay)}` },
          { field: 'status', label: 'Holat', before: target.status, after: updatedDebt.status }
        ]
      }
    );

    return { ...updatedDebt, _syncStatus: syncRes.synced ? 'synced' : 'queued' };
  };

  const updateDebtAmount = async (id, newTotalAmount, userName) => {
    userName = currentUserName || userName || 'Foydalanuvchi';
    const num = Number(newTotalAmount);
    const curDebts = debtsRef.current || [];
    const target = curDebts.find(d => d.id === id);
    if (!target) return null;

    const oldAmount = Number(target.amount) || 0;
    const nextAmount = Math.max(0, num);
    const fullyPaid = nextAmount === 0;
    const updatedTarget = {
      ...target,
      amount: nextAmount,
      isPaid: fullyPaid,
      status: fullyPaid ? 'Qarz to‘landi' : (nextAmount < target.originalAmount ? 'Qisman to‘langan' : target.status),
      updatedAt: new Date().toISOString()
    };

    setAndPersistEntity('debts', curDebts.map(d => (d.id === id ? updatedTarget : d)));

    const syncRes = await dispatchCloudOp({
      storeId: updatedTarget.storeId || currentStoreRef.current?.id,
      entity: 'debts',
      action: 'upsert',
      recordId: id,
      payload: { record: updatedTarget }
    });

    const diff = nextAmount - oldAmount;
    logActivity(
      userName,
      `Qarzdorlik summasi o‘zgartirildi: ${target.name}`,
      `Oldingi: ${formatMoneyUZS(oldAmount)} → Yangi: ${formatMoneyUZS(nextAmount)}`,
      'Qarz',
      {
        actionType: 'update',
        entityType: 'debt',
        entityId: id,
        entityName: target.name,
        status: updatedTarget.status,
        before: { amount: oldAmount, status: target.status },
        after: { amount: nextAmount, status: updatedTarget.status },
        changes: [
          { field: 'amount', label: 'Qarz summasi', before: formatMoneyUZS(oldAmount), after: formatMoneyUZS(nextAmount), diff: `${diff >= 0 ? '+' : '−'}${formatMoneyUZS(Math.abs(diff))}` }
        ]
      }
    );

    return { ...updatedTarget, _syncStatus: syncRes.synced ? 'synced' : 'queued' };
  };

  const updateDebt = async (id, updates, userName) => {
    userName = currentUserName || userName || 'Foydalanuvchi';
    const curDebts = debtsRef.current || [];
    const target = curDebts.find(d => d.id === id);
    if (!target) return null;

    const updatedTarget = { ...target, ...updates, updatedAt: new Date().toISOString() };
    if ('category' in updates) {
      updatedTarget.category =
        addStoreCategory(updates.category) ||
        target.category ||
        storeCategories[0] ||
        storeConfig.categories?.[0] ||
        'Umumiy';
    }
    if ('discountPercent' in updates) {
      updatedTarget.discountPercent = normalizeDiscountPercent(updates.discountPercent);
    }
    if ('amount' in updates) {
      const numAmount = Math.max(0, Number(updates.amount) || 0);
      updatedTarget.amount = numAmount;
      if (numAmount === 0) {
        updatedTarget.isPaid = true;
        updatedTarget.status = 'Qarz to‘landi';
        updatedTarget.closedDate = new Date().toISOString().split('T')[0];
      } else if (numAmount < (target.originalAmount || numAmount)) {
        updatedTarget.status = 'Qisman to‘langan';
        updatedTarget.isPaid = false;
      }
    }

    setAndPersistEntity('debts', curDebts.map(d => (d.id === id ? updatedTarget : d)));

    const syncRes = await dispatchCloudOp({
      storeId: updatedTarget.storeId || currentStoreRef.current?.id,
      entity: 'debts',
      action: 'upsert',
      recordId: id,
      payload: { record: updatedTarget }
    });

    const debtChanges = [];
    if (target.name !== updatedTarget.name) debtChanges.push({ field: 'name', label: 'Mijoz ismi', before: target.name, after: updatedTarget.name });
    if (Number(target.amount) !== Number(updatedTarget.amount)) debtChanges.push({ field: 'amount', label: 'Qarz summasi', before: formatMoneyUZS(target.amount), after: formatMoneyUZS(updatedTarget.amount) });
    if (target.dueDate !== updatedTarget.dueDate) debtChanges.push({ field: 'dueDate', label: 'Qaytarish muddati', before: target.dueDate, after: updatedTarget.dueDate });
    if ((target.note || '') !== (updatedTarget.note || '')) debtChanges.push({ field: 'note', label: 'Izoh', before: target.note || '—', after: updatedTarget.note || '—' });

    logActivity(
      userName,
      `Qarz ma’lumotlari tahrirlandi: ${updatedTarget.name}`,
      debtChanges.length > 0 ? debtChanges.map(c => `${c.label}: ${c.before} → ${c.after}`).join(' | ') : `Summa: ${formatMoneyUZS(updatedTarget.amount)}`,
      'Qarz',
      {
        actionType: 'update',
        entityType: 'debt',
        entityId: id,
        entityName: updatedTarget.name,
        status: updatedTarget.status,
        before: { name: target.name, amount: Number(target.amount) || 0, dueDate: target.dueDate, note: target.note || '' },
        after: { name: updatedTarget.name, amount: Number(updatedTarget.amount) || 0, dueDate: updatedTarget.dueDate, note: updatedTarget.note || '' },
        changes: debtChanges
      }
    );

    return { ...updatedTarget, _syncStatus: syncRes.synced ? 'synced' : 'queued' };
  };

  const deleteDebt = async (id, userName) => {
    userName = currentUserName || userName || 'Foydalanuvchi';
    const curDebts = debtsRef.current || [];
    const d = curDebts.find(item => item.id === id);
    if (!d) return { synced: true };

    setAndPersistEntity('debts', curDebts.filter(item => item.id !== id));

    const delRes = await dispatchCloudOp({
      storeId: d.storeId || currentStoreRef.current?.id,
      entity: 'debts',
      action: 'delete',
      recordId: id,
      payload: { id }
    });

    logActivity(
      userName,
      `Qarz o‘chirildi: ${d.name}`,
      `Summa: ${formatMoneyUZS(d.amount)} | Muddat: ${d.dueDate || '—'}`,
      'Qarz',
      {
        actionType: 'delete',
        entityType: 'debt',
        entityId: id,
        entityName: d.name,
        status: 'O‘chirilgan',
        before: { name: d.name, amount: Number(d.amount) || 0, paidAmount: Number(d.paidAmount) || 0, status: d.status }
      }
    );

    return delRes;
  };

  // Expenses (Qo'shimcha xarajatlar) Actions
  const addExpense = async (expenseData) => {
    const userName = currentUserName || 'Foydalanuvchi';
    const payLabel = normalizePaymentMethodLabel(expenseData.paymentType || 'Naqd');
    const newExpense = {
      id: 'exp-' + Date.now() + '-' + Math.floor(Math.random() * 100),
      name: expenseData.name || '',
      amount: Number(expenseData.amount) || 0,
      date: expenseData.date || getLocalDateString(),
      paymentType: payLabel,
      note: expenseData.note || '',
      createdById: activeUserIdRef.current || '',
      createdByName: userName,
      storeId: currentStoreRef.current?.id || activeStoreIdRef.current || '',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    setAndPersistEntity('expenses', prev => [newExpense, ...prev]);

    const syncRes = await dispatchCloudOp({
      storeId: newExpense.storeId,
      entity: 'expenses',
      action: 'upsert',
      recordId: newExpense.id,
      payload: { record: newExpense }
    });

    logActivity(
      userName,
      `Yangi xarajat kiritildi: ${newExpense.name}`,
      `Summa: ${formatMoneyUZS(newExpense.amount)} | To‘lov: ${payLabel} | Sana: ${newExpense.date}${newExpense.note ? ` | Izoh: ${newExpense.note}` : ''}`,
      'Xarajat',
      {
        actionType: 'create',
        entityType: 'expense',
        entityId: newExpense.id,
        entityName: newExpense.name,
        status: 'Bajarildi',
        paymentType: payLabel,
        totals: { finalTotal: newExpense.amount },
        after: {
          name: newExpense.name,
          amount: newExpense.amount,
          paymentType: payLabel,
          date: newExpense.date,
          note: newExpense.note
        }
      }
    );

    return { ...newExpense, _syncStatus: syncRes.synced ? 'synced' : 'queued' };
  };

  const updateExpense = async (id, updates) => {
    const userName = currentUserName || 'Foydalanuvchi';
    const curExpenses = expensesRef.current || [];
    const target = curExpenses.find(e => e.id === id);
    if (!target) return null;

    const updatedTarget = { ...target, ...updates, updatedAt: new Date().toISOString() };
    if ('category' in updates) {
      updatedTarget.category =
        addStoreCategory(updates.category) ||
        target.category ||
        storeCategories[0] ||
        storeConfig.categories?.[0] ||
        'Umumiy';
    }
    if ('paymentType' in updatedTarget) {
      updatedTarget.paymentType = normalizePaymentMethodLabel(updatedTarget.paymentType);
    }
    if ('discountPercent' in updates) {
      updatedTarget.discountPercent = normalizeDiscountPercent(updates.discountPercent);
    }
    setAndPersistEntity('expenses', curExpenses.map(e => (e.id === id ? updatedTarget : e)));

    const syncRes = await dispatchCloudOp({
      storeId: updatedTarget.storeId || currentStoreRef.current?.id,
      entity: 'expenses',
      action: 'upsert',
      recordId: id,
      payload: { record: updatedTarget }
    });

    const oldPay = normalizePaymentMethodLabel(target.paymentType || 'Naqd');
    const newPay = normalizePaymentMethodLabel(updatedTarget.paymentType || 'Naqd');
    const expChanges = [];
    if ((target.name || '') !== (updatedTarget.name || '')) {
      expChanges.push({ field: 'name', label: 'Xarajat kategoriyasi', before: target.name || '—', after: updatedTarget.name || '—' });
    }
    if (Number(target.amount) !== Number(updatedTarget.amount)) {
      const diff = Number(updatedTarget.amount) - Number(target.amount);
      expChanges.push({
        field: 'amount',
        label: 'Xarajat summasi',
        before: formatMoneyUZS(target.amount),
        after: formatMoneyUZS(updatedTarget.amount),
        diff: `${diff >= 0 ? '+' : '−'}${formatMoneyUZS(Math.abs(diff))}`
      });
    }
    if (oldPay !== newPay) {
      expChanges.push({ field: 'paymentType', label: 'To‘lov usuli', before: oldPay, after: newPay });
    }
    if ((target.date || '') !== (updatedTarget.date || '')) {
      expChanges.push({ field: 'date', label: 'Sana', before: target.date || '—', after: updatedTarget.date || '—' });
    }
    if ((target.note || '') !== (updatedTarget.note || '')) {
      expChanges.push({ field: 'note', label: 'Izoh', before: target.note || '—', after: updatedTarget.note || '—' });
    }

    logActivity(
      userName,
      `Xarajat tahrirlandi: ${updatedTarget.name || target.name}`,
      expChanges.length > 0 ? expChanges.map(c => `${c.label}: ${c.before} → ${c.after}`).join(' | ') : `Summa: ${formatMoneyUZS(updatedTarget.amount)} (${newPay})`,
      'Xarajat',
      {
        actionType: 'update',
        entityType: 'expense',
        entityId: id,
        entityName: updatedTarget.name || target.name,
        status: 'Bajarildi',
        paymentType: newPay,
        totals: { finalTotal: Number(updatedTarget.amount) || 0 },
        before: { name: target.name, amount: Number(target.amount) || 0, paymentType: oldPay, date: target.date, note: target.note || '' },
        after: { name: updatedTarget.name, amount: Number(updatedTarget.amount) || 0, paymentType: newPay, date: updatedTarget.date, note: updatedTarget.note || '' },
        changes: expChanges
      }
    );

    return { ...updatedTarget, _syncStatus: syncRes.synced ? 'synced' : 'queued' };
  };

  const deleteExpense = async (id) => {
    const userName = currentUserName || 'Foydalanuvchi';
    const curExpenses = expensesRef.current || [];
    const e = curExpenses.find(item => item.id === id);
    if (!e) return { synced: true };

    setAndPersistEntity('expenses', curExpenses.filter(item => item.id !== id));

    const delRes = await dispatchCloudOp({
      storeId: e.storeId || currentStoreRef.current?.id,
      entity: 'expenses',
      action: 'delete',
      recordId: id,
      payload: { id }
    });

    const payLabel = normalizePaymentMethodLabel(e.paymentType || 'Naqd');
    logActivity(
      userName,
      `Xarajat o‘chirildi: ${e.name}`,
      `Summa: ${formatMoneyUZS(e.amount)} | To‘lov: ${payLabel} | Sana: ${e.date || '—'}`,
      'Xarajat',
      {
        actionType: 'delete',
        entityType: 'expense',
        entityId: id,
        entityName: e.name,
        status: 'O‘chirilgan',
        paymentType: payLabel,
        totals: { finalTotal: Number(e.amount) || 0 },
        before: { name: e.name, amount: Number(e.amount) || 0, paymentType: payLabel, date: e.date, note: e.note || '' }
      }
    );

    return delRes;
  };

  // Product Promotions (Mahsulot bog'lash va bonus aksiyalar) Actions
  const addPromotion = async (promoDraft) => {
    const userName = currentUserName || 'Foydalanuvchi';
    const latestProducts = productsRef.current || [];
    const validated = validatePromotionDraft(promoDraft || {});
    if (!validated.ok) {
      throw new Error(validated.error || "Aksiya ma'lumotlari noto‘g‘ri");
    }
    const mainProd = latestProducts.find(p => p.id === validated.mainProductId);
    const bonusProd = latestProducts.find(p => p.id === validated.bonusProductId);
    if (!mainProd || !bonusProd) {
      throw new Error('Tanlangan mahsulot joriy do‘kon omborida topilmadi.');
    }

    const sId = currentStoreRef.current?.id || activeStoreIdRef.current || '';
    const nowIso = new Date().toISOString();
    const newPromo = {
      id: promoDraft?.id || generateUUIDv4(),
      storeId: sId,
      mainProductId: validated.mainProductId,
      mainProductName: mainProd.name,
      bonusProductId: validated.bonusProductId,
      bonusProductName: bonusProd.name,
      mainQty: validated.mainQty,
      bonusQty: validated.bonusQty,
      promoType: validated.promoType,
      isActive: promoDraft?.isActive !== false,
      createdById: activeUserIdRef.current || '',
      createdByName: userName,
      createdAt: nowIso,
      updatedAt: nowIso
    };

    const prevPromos = promotionsRef.current || [];
    setAndPersistEntity('promotions', [newPromo, ...prevPromos]);

    let syncRes;
    try {
      syncRes = await dispatchCloudOp({
        storeId: newPromo.storeId,
        entity: 'promotions',
        action: 'upsert',
        recordId: newPromo.id,
        payload: { record: newPromo }
      });
    } catch (err) {
      setAndPersistEntity('promotions', prevPromos);
      throw err;
    }

    logActivity(
      userName,
      `Bonus aksiya yaratildi (${newPromo.promoType}): ${mainProd.name} + ${bonusProd.name}`,
      `Asosiy: ${mainProd.name} (${newPromo.mainQty} ${mainProd.unit || 'dona'}) | Bonus: ${bonusProd.name} (${newPromo.bonusQty} ${bonusProd.unit || 'dona'}) | Holat: ${newPromo.isActive ? 'Faol' : 'Pauza qilindi'}`,
      'Aksiya',
      {
        actionType: 'promotion',
        entityType: 'promotion',
        entityId: newPromo.id,
        entityName: `${mainProd.name} + ${bonusProd.name} (${newPromo.promoType})`,
        status: newPromo.isActive ? 'Faol' : 'Pauza',
        after: {
          promoType: newPromo.promoType,
          mainProduct: mainProd.name,
          mainQty: newPromo.mainQty,
          bonusProduct: bonusProd.name,
          bonusQty: newPromo.bonusQty,
          isActive: newPromo.isActive
        }
      }
    );

    return { ...newPromo, _syncStatus: syncRes.synced ? 'synced' : 'queued' };
  };

  const updatePromotion = async (id, updates) => {
    const userName = currentUserName || 'Foydalanuvchi';
    const curPromos = promotionsRef.current || [];
    const target = curPromos.find(p => p.id === id);
    if (!target) return null;

    const latestProducts = productsRef.current || [];
    const merged = { ...target, ...updates };
    const validated = validatePromotionDraft(merged);
    if (!validated.ok) {
      throw new Error(validated.error || "Aksiya ma'lumotlari noto‘g‘ri");
    }

    const mainProd = latestProducts.find(p => p.id === validated.mainProductId);
    const bonusProd = latestProducts.find(p => p.id === validated.bonusProductId);
    const mainName = mainProd?.name || target.mainProductName || 'Mahsulot';
    const bonusName = bonusProd?.name || target.bonusProductName || 'Bonus mahsulot';

    const updatedTarget = {
      ...merged,
      mainProductId: validated.mainProductId,
      mainProductName: mainName,
      bonusProductId: validated.bonusProductId,
      bonusProductName: bonusName,
      mainQty: validated.mainQty,
      bonusQty: validated.bonusQty,
      promoType: validated.promoType,
      updatedAt: new Date().toISOString()
    };

    setAndPersistEntity('promotions', curPromos.map(p => (p.id === id ? updatedTarget : p)));

    let syncRes;
    try {
      syncRes = await dispatchCloudOp({
        storeId: updatedTarget.storeId || currentStoreRef.current?.id,
        entity: 'promotions',
        action: 'upsert',
        recordId: id,
        payload: { record: updatedTarget }
      });
    } catch (err) {
      setAndPersistEntity('promotions', curPromos);
      throw err;
    }

    const oldActive = target.isActive !== false;
    const newActive = updatedTarget.isActive !== false;
    const promoChanges = [];
    if (oldActive !== newActive) {
      promoChanges.push({ field: 'isActive', label: 'Aksiya holati', before: oldActive ? 'Faol' : 'Pauza', after: newActive ? 'Faol' : 'Pauza' });
    }
    if (target.promoType !== updatedTarget.promoType) {
      promoChanges.push({ field: 'promoType', label: 'Aksiya turi', before: target.promoType, after: updatedTarget.promoType });
    }
    const actionLabel = oldActive !== newActive
      ? (newActive ? `Bonus aksiya faollashtirildi (${updatedTarget.promoType})` : `Bonus aksiya pauza qilindi (${updatedTarget.promoType})`)
      : `Bonus aksiya tahrirlandi (${updatedTarget.promoType})`;

    logActivity(
      userName,
      `${actionLabel}: ${mainName} + ${bonusName}`,
      `Asosiy: ${mainName} (${updatedTarget.mainQty}) + Bonus: ${bonusName} (${updatedTarget.bonusQty}) | Holat: ${newActive ? 'Faol' : 'Pauza'}`,
      'Aksiya',
      {
        actionType: 'promotion',
        entityType: 'promotion',
        entityId: id,
        entityName: `${mainName} + ${bonusName} (${updatedTarget.promoType})`,
        status: newActive ? 'Faol' : 'Pauza',
        before: { promoType: target.promoType, isActive: oldActive },
        after: { promoType: updatedTarget.promoType, isActive: newActive },
        changes: promoChanges
      }
    );

    return { ...updatedTarget, _syncStatus: syncRes.synced ? 'synced' : 'queued' };
  };

  const deletePromotion = async (id) => {
    const userName = currentUserName || 'Foydalanuvchi';
    const curPromos = promotionsRef.current || [];
    const target = curPromos.find(p => p.id === id);
    if (!target) return { synced: true };

    const latestProducts = productsRef.current || [];
    const mainName = latestProducts.find(p => p.id === target.mainProductId)?.name || target.mainProductName || 'Mahsulot';
    const bonusName = latestProducts.find(p => p.id === target.bonusProductId)?.name || target.bonusProductName || 'Bonus mahsulot';

    setAndPersistEntity('promotions', curPromos.filter(p => p.id !== id));

    let delRes;
    try {
      delRes = await dispatchCloudOp({
        storeId: target.storeId || currentStoreRef.current?.id,
        entity: 'promotions',
        action: 'delete',
        recordId: id,
        payload: { id }
      });
    } catch (err) {
      setAndPersistEntity('promotions', curPromos);
      throw err;
    }

    logActivity(
      userName,
      `Bonus aksiya o‘chirildi (${target.promoType}): ${mainName} + ${bonusName}`,
      `Aksiya olib tashlandi: ${mainName} (${target.mainQty}) + ${bonusName} (${target.bonusQty})`,
      'Aksiya',
      {
        actionType: 'delete',
        entityType: 'promotion',
        entityId: id,
        entityName: `${mainName} + ${bonusName} (${target.promoType})`,
        status: 'O‘chirilgan',
        before: { promoType: target.promoType, mainProduct: mainName, mainQty: target.mainQty, bonusProduct: bonusName, bonusQty: target.bonusQty }
      }
    );

    return delRes;
  };

  // Orders Actions
  const addOrder = async (orderData, userName) => {
    userName = currentUserName || userName || 'Foydalanuvchi';
    const newOrder = {
      id: 'ORD-' + Math.floor(1000 + Math.random() * 9000),
      product: orderData.product,
      supplier: orderData.supplier,
      customerName: orderData.customerName || orderData.supplier,
      date: getLocalDateString(),
      qty: orderData.qty || '10 dona',
      total: Number(orderData.total) || 0,
      status: normalizeOrderStatus(orderData.status),
      expectedArrivalDate: orderData.expectedArrivalDate || null,
      storeId: currentStoreRef.current?.id || activeStoreIdRef.current || '',
      updatedAt: new Date().toISOString()
    };

    setAndPersistEntity('orders', prev => [newOrder, ...prev]);

    const syncRes = await dispatchCloudOp({
      storeId: newOrder.storeId,
      entity: 'orders',
      action: 'upsert',
      recordId: newOrder.id,
      payload: { record: newOrder }
    });

    logActivity(
      userName,
      `Yangi buyurtma yaratildi: ${newOrder.id}`,
      `${newOrder.product} (${newOrder.qty}) — ${formatMoneyUZS(newOrder.total)} | Yetkazib beruvchi: ${newOrder.supplier || '—'}`,
      'Buyurtma',
      {
        actionType: 'create',
        entityType: 'order',
        entityId: newOrder.id,
        entityName: `${newOrder.id} (${newOrder.product})`,
        status: newOrder.status,
        totals: { finalTotal: newOrder.total },
        after: { product: newOrder.product, qty: newOrder.qty, total: newOrder.total, supplier: newOrder.supplier, status: newOrder.status }
      }
    );

    return { ...newOrder, _syncStatus: syncRes.synced ? 'synced' : 'queued' };
  };

  const updateOrderStatus = async (id, newStatus, userName) => {
    userName = currentUserName || userName || 'Foydalanuvchi';
    const canonicalStatus = normalizeOrderStatus(newStatus);
    const curOrders = ordersRef.current || [];
    const target = curOrders.find(o => o.id === id);
    if (!target) return null;

    const updatedOrder = { ...target, status: canonicalStatus, updatedAt: new Date().toISOString() };
    setAndPersistEntity('orders', curOrders.map(o => (o.id === id ? updatedOrder : o)));

    // Sync to storefront orders in localStorage if applicable
    try {
      const rawStoreOrders = localStorage.getItem('savatchi_orders');
      if (rawStoreOrders) {
        const parsed = JSON.parse(rawStoreOrders);
        const mapped = parsed.map(o => o.id === id ? { ...o, status: canonicalStatus } : o);
        localStorage.setItem('savatchi_orders', JSON.stringify(mapped));
        window.dispatchEvent(new CustomEvent('savatchi_order_status_updated', { detail: { id, status: canonicalStatus } }));
      }
    } catch (e) {}

    const syncRes = await dispatchCloudOp({
      storeId: target.storeId || currentStoreRef.current?.id,
      entity: 'orders',
      action: 'updateStatus',
      recordId: id,
      payload: { status: canonicalStatus }
    });

    logActivity(
      userName,
      `Buyurtma holati o‘zgartirildi: ${target.id}`,
      `${target.product || target.id}: ${normalizeOrderStatus(target.status)} → ${canonicalStatus}`,
      'Buyurtma',
      {
        actionType: 'status',
        entityType: 'order',
        entityId: id,
        entityName: `${target.id} (${target.product || ''})`,
        status: canonicalStatus,
        before: { status: normalizeOrderStatus(target.status) },
        after: { status: canonicalStatus },
        changes: [{ field: 'status', label: 'Buyurtma holati', before: target.status, after: newStatus }]
      }
    );

    return { ...updatedOrder, _syncStatus: syncRes.synced ? 'synced' : 'queued' };
  };

  const deleteOrder = async (id, userName) => {
    userName = currentUserName || userName || 'Foydalanuvchi';
    const curOrders = ordersRef.current || [];
    const o = curOrders.find(item => item.id === id);
    if (!o) return { synced: true };

    setAndPersistEntity('orders', curOrders.filter(item => item.id !== id));

    // Sync deletion to storefront orders in localStorage if applicable
    try {
      const rawStoreOrders = localStorage.getItem('savatchi_orders');
      if (rawStoreOrders) {
        const parsed = JSON.parse(rawStoreOrders);
        const filtered = parsed.filter(item => item.id !== id);
        localStorage.setItem('savatchi_orders', JSON.stringify(filtered));
        window.dispatchEvent(new CustomEvent('savatchi_order_deleted', { detail: { id } }));
      }
    } catch (e) {}

    const delRes = await dispatchCloudOp({
      storeId: o.storeId || currentStoreRef.current?.id,
      entity: 'orders',
      action: 'delete',
      recordId: id,
      payload: { id }
    });

    logActivity(
      userName,
      `Buyurtma o‘chirildi: ${o.id}`,
      `${o.product} — ${formatMoneyUZS(o.total)} (${o.status})`,
      'Buyurtma',
      {
        actionType: 'delete',
        entityType: 'order',
        entityId: id,
        entityName: `${o.id} (${o.product || ''})`,
        status: 'O‘chirilgan',
        before: { product: o.product, qty: o.qty, total: Number(o.total) || 0, status: o.status }
      }
    );

    return delRes;
  };
  const cleanAndFixOrders = (userName) => {
    userName = currentUserName || userName || 'Foydalanuvchi';
    const report = fixAllOrders(localStorage);
    try {
      if (currentStore?.id) {
        const userOrdersKey = getOrdersKey(currentUserId, currentStore.id);
        const savedO = localStorage.getItem(userOrdersKey) || (currentStore?.ownerId === currentUserId ? localStorage.getItem(ORDERS_KEY + currentStore.id) : null);
        if (savedO) {
          const parsed = JSON.parse(savedO);
          if (Array.isArray(parsed)) {
            // Mavjud ma'lumotlarni o'chirmasdan, buyurtmaning joriy do'konga tegishliligini tekshirish va biriktirish
            const validStoreOrders = parsed.filter(o => !o.storeId || o.storeId === currentStore.id).map(o => ({
              ...o,
              storeId: currentStore.id
            }));
            setOrders(validStoreOrders);
            if (currentUserId) {
              localStorage.setItem(userOrdersKey, JSON.stringify(validStoreOrders));
            }
          }
        }
      }
    } catch (e) {}
    logActivity(userName, 'Buyurtmalar normallashtirildi', `Jami: ${report.totalInspected}, tuzatildi: ${report.totalFixed}`, 'Buyurtma');
    return report;
  };

  // Employees Actions (Max 7 slots rule)
  const addEmployee = (employeeData, userName) => {
    userName = currentUserName || userName || 'Foydalanuvchi';
    if (employees.length >= 7) {
      throw new Error("Maksimal 7 ta xodim kiritish mumkin!");
    }

    // QOIDA 3: Do'kon egasini xodim sifatida qo'shib bo'lmaydi
    if (isAccountStoreOwner(employeeData)) {
      throw new Error("Ushbu foydalanuvchi allaqachon do‘kon egasi hisoblanadi va xodim sifatida qo‘shilishi mumkin emas!");
    }

    // Dublikat akkauntni oldini olish
    const isDuplicate = employees.some(e => {
      const eEmail = (e.email || '').trim().toLowerCase();
      const newEmail = (employeeData.email || '').trim().toLowerCase();
      if (eEmail && newEmail && eEmail === newEmail) return true;

      const ePhoneDigits = (e.phone || '').replace(/\D/g, '');
      const newPhoneDigits = (employeeData.phone || '').replace(/\D/g, '');
      if (ePhoneDigits && newPhoneDigits && ePhoneDigits.length >= 7 && (ePhoneDigits === newPhoneDigits || ePhoneDigits.endsWith(newPhoneDigits) || newPhoneDigits.endsWith(ePhoneDigits))) return true;

      if (e.accountId && employeeData.accountId && e.accountId === employeeData.accountId) return true;
      return false;
    });

    if (isDuplicate) {
      throw new Error("Bu akkaunt allaqachon xodimlar ro‘yxatida.");
    }

    const newEmp = {
      id: 'emp-' + Date.now(),
      accountId: employeeData.accountId || null,
      name: employeeData.name,
      email: employeeData.email,
      phone: employeeData.phone || '+998 90 000 00 00',
      role: employeeData.role || 'Sotuvchi',
      status: 'Faol',
      avatar: employeeData.avatar || (employeeData.name ? employeeData.name.charAt(0).toUpperCase() : 'X'),
      photoURL: employeeData.photoURL || null,
      bg: employeeData.bg || 'bg-blue-600',
      lastActivity: 'Hozir faol',
      storeId: currentStore?.id || activeStoreId || ''
    };

    setAndPersistEntity('employees', prev => [...prev, newEmp]);
    logActivity(
      userName,
      `Yangi xodim qo‘shildi: ${newEmp.name}`,
      `Lavozim: ${newEmp.role} | Email: ${newEmp.email || '—'}`,
      'Xodimlar',
      {
        actionType: 'staff',
        entityType: 'employee',
        entityId: newEmp.id,
        entityName: newEmp.name,
        status: 'Faol',
        after: { name: newEmp.name, role: newEmp.role, email: newEmp.email || '', status: 'Faol' }
      }
    );

    // Faol xodim qo'shilgach, do'kon egasining roli "Do‘kon egasi" bo'ladi
    if (isOwner && authUser?.id) {
      updateUserRoleInSystem(authUser.id, "Do‘kon egasi");
      if (authUser.email) updateUserRoleInSystem(authUser.email, "Do‘kon egasi");
      if (updateUserProfile) {
        updateUserProfile({ role: "Do‘kon egasi" }, { syncAuthMetadata: false });
      }
    }

    return newEmp;
  };

  const deleteEmployee = async (id, userName) => {
    userName = currentUserName || userName || 'Foydalanuvchi';
    const emp = employees.find(e => e.id === id);
    if (!emp) return;

    // Ruxsat tekshiruvi: faqat do'kon egasi xodimlarni o'chirish huquqiga ega
    if (!isOwner) {
      throw new Error("Xodimlarni o‘chirish faqat do‘kon egasi uchun ruxsat etilgan!");
    }

    // Do'kon egasini xodim sifatida o'chirib yuborishning qat'iy oldini olish
    const myId = String(authUser?.id || authUser?.uid || currentUserId || '').trim();
    const myEmail = (authUser?.email || '').trim().toLowerCase();
    const storeOwnId = String(currentStore?.ownerId || '').trim();
    const storeOwnEmail = (currentStore?.ownerEmail || '').trim().toLowerCase();

    const empId = String(emp.accountId || emp.userId || emp.id || '').trim();
    const empEmail = (emp.email || '').trim().toLowerCase();

    if (
      (myId && empId && myId === empId) ||
      (myEmail && empEmail && myEmail === empEmail) ||
      (storeOwnId && empId && storeOwnId === empId) ||
      (storeOwnEmail && empEmail && storeOwnEmail === empEmail)
    ) {
      throw new Error("Do‘kon egasini xodimlar ro‘yxatidan o‘chirib bo‘lmaydi!");
    }

    const ownerUUID = storeOwnId || myId;

    // Owner'ga tegishli BARCHA do'konlar ro'yxatini yig'ish (boshqa egalarning do'konlari kirmaydi!)
    const storedOwnerStores = ownerUUID ? loadUserStoresFromStorage(ownerUUID, authUser?.email) : [];
    const allOwnedStoreIds = [...new Set([
      currentStore?.id,
      ...userStores
        .filter(s => !s.isEmployeeStore && s.role !== 'Xodim' && (!s.ownerId || String(s.ownerId) === String(ownerUUID)))
        .map(s => s.id),
      ...storedOwnerStores
        .filter(s => !s.isEmployeeStore && s.role !== 'Xodim' && (!s.ownerId || String(s.ownerId) === String(ownerUUID)))
        .map(s => s.id)
    ].filter(Boolean))];

    // 1. Supabase Cloud RPC orqali Owner-Wide o'chirish (barcha do'konlardan olib tashlaydi)
    if (currentStore?.id) {
      const rpcRes = await removeStoreEmployeeCloud(currentStore.id, emp);
      if (rpcRes && rpcRes.ok === false && rpcRes.error && !rpcRes.error.includes('Xodim topilmadi')) {
        console.warn('[deleteEmployee] Cloud RPC xabari:', rpcRes.error);
      }
    }

    logActivity(
      userName,
      `Xodim do‘kondan chiqarildi: ${emp.name}`,
      `Oldingi lavozim: ${emp.role || 'Xodim'} | Holat: Egasining barcha do‘konlaridan olib tashlandi`,
      'Xodimlar',
      {
        actionType: 'staff',
        entityType: 'employee',
        entityId: id,
        entityName: emp.name,
        status: 'O‘chirilgan',
        before: { name: emp.name, role: emp.role || 'Xodim', email: emp.email || '', status: emp.status || 'Faol' },
        after: { status: 'Do‘kondan chiqarildi' }
      }
    );

    const filtered = employees.filter(e => e.id !== id && !isEmployeeMatch(e, emp));
    setEmployees(filtered);

    // 2. Hozirgi va egasining BARCHA boshqa do'konlaridagi localStorage xodim keshini tozalash
    if (currentStore?.id) {
      saveStoreEmployeesToStorage(currentStore.id, filtered);
      try {
        if (currentUserId) {
          localStorage.setItem(getEmployeesKey(currentUserId, currentStore.id), JSON.stringify(filtered));
        }
      } catch (err) {}
    }
    const otherOwnedStoreIds = allOwnedStoreIds.filter(sid => sid !== currentStore?.id);
    removeEmployeeFromOwnerLocalStores(ownerUUID, otherOwnedStoreIds, emp);

    // 3. Qayta tiklanishdan himoya (Owner-Wide + barcha tegishli do'konlar tombstone)
    markEmployeeDeletedOwnerWide(ownerUUID, allOwnedStoreIds, emp);

    // 4. Shu egaga tegishli barcha do'konlardagi pochta takliflarini bekor qilish (boshqa egalarga tegmaydi!)
    deactivateStoreEmployeeInvitations(currentStore?.id, emp, allOwnedStoreIds, ownerUUID);

    // 5. Agar bitta brauzerda xodimning mahalliy user_stores keshi bo'lsa, faqat shu egaga tegishli do'konlarni olib tashlash
    const empStorageTargets = [emp.accountId, emp.userId, emp.id].filter(Boolean).map(v => String(v).trim());
    [...new Set(empStorageTargets)].forEach(eTid => {
      try {
        const key = getUserStoresKey(eTid);
        const raw = localStorage.getItem(key);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            const nextStores = parsed.filter(s => {
              if (!s.isEmployeeStore && s.role !== 'Xodim') return true;
              const matchesRemovedOwner =
                (ownerUUID && s.ownerId && String(s.ownerId) === String(ownerUUID)) ||
                allOwnedStoreIds.includes(s.id);
              return !matchesRemovedOwner;
            });
            localStorage.setItem(key, JSON.stringify(nextStores));
            const activeK = getActiveStoreKey(eTid);
            const curSel = localStorage.getItem(activeK);
            if (curSel && !nextStores.some(s => s.id === curSel)) {
              if (nextStores[0]?.id) {
                localStorage.setItem(activeK, nextStores[0].id);
              } else {
                localStorage.removeItem(activeK);
              }
            }
          }
        }
      } catch (e2) {}
    });

    // 6. Boshqa tablar va faol qurilmalardagi xodim sessiyasini xabardor qilish
    const removalPayload = {
      type: 'OWNER_EMPLOYEE_REMOVED',
      ownerId: ownerUUID,
      employeeUserId: emp.accountId || emp.userId || null,
      employeeEmail: empEmail,
      storeIds: allOwnedStoreIds
    };
    if (typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined') {
      try {
        const ch = new BroadcastChannel('savatchi_store_sync');
        ch.postMessage(removalPayload);
        ch.close();
      } catch (e) {}
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('savatchi_owner_employee_removed', { detail: removalPayload }));
    }
    if (isSupabaseConfigured && supabase && ownerUUID && isValidUUID(ownerUUID)) {
      try {
        const rtChannel = supabase.channel(`savatchi_owner_${ownerUUID}`);
        rtChannel.send({
          type: 'broadcast',
          event: 'EMPLOYEE_REMOVED',
          payload: removalPayload
        });
      } catch (err) {}
    }

    // 7. O'chirilgan xodimning mahalliy rolini faqat boshqa faol ishi qolmagan bo'lsa "Foydalanuvchi"ga o'tkazish
    const empAccountIdentifier = emp.accountId || emp.userId || emp.email;
    if (empAccountIdentifier) {
      let hasOtherEmployer = false;
      try {
        const eStores = loadUserStoresFromStorage(emp.accountId || emp.userId, empEmail);
        hasOtherEmployer = eStores.some(s => (s.isEmployeeStore || s.role === 'Xodim') && s.ownerId && String(s.ownerId) !== String(ownerUUID));
      } catch (e) {}
      if (!hasOtherEmployer) {
        updateUserRoleInSystem(empAccountIdentifier, "Foydalanuvchi");
        if (empEmail && empEmail !== empAccountIdentifier) {
          updateUserRoleInSystem(empEmail, "Foydalanuvchi");
        }
      }
    }

    // 8. Agar barcha faol xodimlar o'chirilgan bo'lsa, do'kon egasining roli "Foydalanuvchi"ga o'zgartiriladi
    const remainingActive = filtered.filter(e => e.status === 'Faol');
    if (remainingActive.length === 0 && authUser?.id) {
      updateUserRoleInSystem(authUser.id, "Foydalanuvchi");
      if (authUser.email) updateUserRoleInSystem(authUser.email, "Foydalanuvchi");
      if (updateUserProfile) {
        updateUserProfile({ role: "Foydalanuvchi" }, { syncAuthMetadata: false });
      }
    }
  };

  const updateEmployeeRole = async (id, newRole, userName) => {
    userName = currentUserName || userName || 'Foydalanuvchi';
    const roleText = (newRole || '').trim();
    if (!roleText) {
      throw new Error("Rol nomi bo‘sh bo‘lishi mumkin emas!");
    }

    const curEmps = employeesRef.current || [];
    const targetEmp = curEmps.find(e => e.id === id);
    if (!targetEmp) return null;

    const oldRole = targetEmp.role || 'Xodim';
    const updatedEmp = { ...targetEmp, role: roleText, updatedAt: new Date().toISOString() };
    const updatedList = curEmps.map(e => (e.id === id ? updatedEmp : e));
    setAndPersistEntity('employees', updatedList);

    let syncRes;
    try {
      syncRes = await dispatchCloudOp({
        storeId: targetEmp.storeId || currentStoreRef.current?.id,
        entity: 'employees',
        action: 'updateRole',
        recordId: id,
        payload: { employee: targetEmp, newRole: roleText }
      });
    } catch (err) {
      setAndPersistEntity('employees', curEmps);
      throw err;
    }

    logActivity(
      userName,
      `Xodim roli o‘zgartirildi: ${targetEmp.name}`,
      `Oldingi rol: ${oldRole} → Yangi rol: ${roleText}`,
      'Xodimlar',
      {
        actionType: 'staff',
        entityType: 'employee',
        entityId: id,
        entityName: targetEmp.name,
        status: 'Faol',
        before: { role: oldRole },
        after: { role: roleText },
        changes: [{ field: 'role', label: 'Xodim roli / huquqi', before: oldRole, after: roleText }]
      }
    );

    return { ...updatedEmp, _syncStatus: syncRes.synced ? 'synced' : 'queued' };
  };

  // Rentals Actions (Faqat ruxsat berilgan 4 ta do'kon turi uchun)
  const addRental = async (rentalData, userName) => {
    userName = currentUserName || userName || 'Foydalanuvchi';
    const targetStore = currentStoreRef.current;
    const currentType = targetStore?.type || storeConfig.id;
    if (!isRentalSupportedStoreType(currentType)) {
      throw new Error("Ushbu do‘kon turida ijara (arenda) xizmati mavjud emas.");
    }

    const latestProducts = productsRef.current || [];
    const targetProduct = latestProducts.find(p => p.id === rentalData.productId);
    if (!targetProduct) {
      throw new Error("Ijaraga beriladigan mahsulot ombordan topilmadi.");
    }

    const requestedQty = Number(rentalData.qty) || 1;
    if (requestedQty <= 0) {
      throw new Error("Ijara miqdori 0 dan katta bo‘lishi kerak.");
    }

    if (requestedQty > (Number(targetProduct.stock) || 0)) {
      throw new Error(`Omborda yetarli mahsulot mavjud emas! Hozirda mavjud: ${targetProduct.stock} ${targetProduct.unit || 'dona'}`);
    }

    const feeNum = Number(rentalData.rentalFee) || 0;
    if (feeNum < 0) {
      throw new Error("Ijara haqi manfiy bo‘lishi mumkin emas.");
    }

    const paidNum = Math.min(feeNum, Math.max(0, Number(rentalData.paidAmount) || 0));
    const remainingNum = Math.max(0, feeNum - paidNum);
    const nowIso = new Date().toISOString();

    const newRental = {
      id: 'rnt-' + Date.now() + '-' + Math.floor(Math.random() * 100),
      storeId: targetStore.id,
      storeType: targetStore.type,
      customerId: rentalData.customerId || ('cust-' + Date.now()),
      customerName: (rentalData.customerName || '').trim() || 'Noma\'lum mijoz',
      customerPhone: (rentalData.customerPhone || '').trim() || '+998 90 000 00 00',
      productId: targetProduct.id,
      productName: targetProduct.name,
      productEmoji: targetProduct.emoji || '📦',
      qty: requestedQty,
      unit: targetProduct.unit || 'dona',
      startDate: rentalData.startDate || getLocalDateString(),
      endDate: rentalData.endDate,
      rentalFee: feeNum,
      paidAmount: paidNum,
      remainingAmount: remainingNum,
      status: 'Faol',
      notes: (rentalData.notes || '').trim(),
      createdAt: nowIso,
      updatedAt: nowIso,
      userId: activeUserIdRef.current,
      creatorName: userName,
      payments: paidNum > 0 ? [
        {
          id: 'pay-' + Date.now(),
          amount: paidNum,
          date: getLocalDateString(),
          time: new Date().toLocaleTimeString('uz-UZ', { hour: '2-digit', minute: '2-digit' }),
          type: rentalData.paymentType || 'Naqd',
          recordedBy: userName
        }
      ] : []
    };

    // Ombordan band qilish (ijaraga ketgan miqdor zaxiradan atomik kamaytiriladi)
    const oldStock = Number(targetProduct.stock) || 0;
    const isTargetGram = isGramUnit(targetProduct.unit);
    const gramApplied = isTargetGram
      ? applyGramUnitStockDelta(targetProduct, -(requestedQty * resolveProductUnitWeightGrams(targetProduct)))
      : null;
    const newStock = isTargetGram ? gramApplied.newStock : Math.max(0, oldStock - requestedQty);
    const nextStockGrams = isTargetGram ? gramApplied.newGrams : undefined;
    const prodStatus = resolveProductStatus({ ...targetProduct, stock: newStock }, targetProduct.storeType || targetStore?.type || storeType);
    const nextProducts = latestProducts.map(p =>
      p.id === targetProduct.id
        ? {
            ...p,
            stock: newStock,
            ...(isTargetGram ? { stockGrams: nextStockGrams } : {}),
            status: prodStatus,
            updatedAt: nowIso
          }
        : p
    );
    setAndPersistEntity('products', nextProducts);
    setAndPersistEntity('rentals', prev => [newRental, ...prev]);

    const syncRes = await dispatchCloudOp({
      storeId: newRental.storeId,
      entity: 'rentals',
      action: 'upsert',
      recordId: newRental.id,
      payload: {
        record: newRental,
        stockUpdates: [{
          id: targetProduct.id,
          delta: -requestedQty,
          ...(isTargetGram ? {
            deltaGrams: -(Math.round(requestedQty * resolveProductUnitWeightGrams(targetProduct) * 1000) / 1000),
            newStockGrams: nextStockGrams
          } : {}),
          newStock,
          status: prodStatus,
          storeType: targetProduct.storeType || targetStore?.type || storeType,
          product: targetProduct,
          opId: `rental_create:${newRental.id}:${targetProduct.id}`
        }]
      }
    });

    const rentalPayType = normalizePaymentMethodLabel(rentalData.paymentType || 'Naqd');
    logActivity(
      userName,
      `Yangi ijara berildi: ${newRental.productName}`,
      `Mijoz: ${newRental.customerName} | Miqdor: ${newRental.qty} ${newRental.unit} | Haqi: ${formatMoneyUZS(newRental.rentalFee)} | To‘landi: ${formatMoneyUZS(newRental.paidAmount)} | Qoldiq: ${formatMoneyUZS(newRental.remainingAmount)}`,
      'Ijara',
      {
        actionType: 'create',
        entityType: 'rental',
        entityId: newRental.id,
        entityName: `${newRental.productName} (${newRental.customerName})`,
        status: newRental.status,
        ...(paidNum > 0 ? { paymentType: rentalPayType } : {}),
        totals: { finalTotal: feeNum, paidAmount: paidNum, remainingAmount: remainingNum },
        changes: [
          {
            field: 'stock',
            label: `Ombor zaxirasi (${targetProduct.name})`,
            before: `${formatNumberUZS(oldStock)} ${targetProduct.unit || 'dona'}`,
            after: `${formatNumberUZS(newStock)} ${targetProduct.unit || 'dona'}`,
            diff: `−${formatNumberUZS(requestedQty)} ${targetProduct.unit || 'dona'}`
          }
        ],
        after: { productName: newRental.productName, qty: newRental.qty, customerName: newRental.customerName, rentalFee: feeNum, paidAmount: paidNum, remainingAmount: remainingNum, status: 'Faol' }
      }
    );

    return { ...newRental, _syncStatus: syncRes.synced ? 'synced' : 'queued' };
  };

  const updateRentalStatus = async (id, newStatus, userName) => {
    userName = currentUserName || userName || 'Foydalanuvchi';
    const curRentals = rentalsRef.current || [];
    const rental = curRentals.find(r => r.id === id);
    if (!rental) {
      throw new Error("Ijara yozuvi topilmadi.");
    }

    if (rental.status === newStatus) return rental;

    const oldStatus = rental.status;
    const latestProducts = productsRef.current || [];
    const targetProduct = latestProducts.find(p => p.id === rental.productId);
    const nowIso = new Date().toISOString();
    const stockUpdates = [];
    const rentalChanges = [{ field: 'status', label: 'Ijara holati', before: oldStatus, after: newStatus }];

    if (newStatus === 'Qaytarilgan' && oldStatus !== 'Qaytarilgan') {
      if (targetProduct) {
        const oldStock = Number(targetProduct.stock) || 0;
        const addRentalQty = Number(rental.qty) || 0;
        const isTargetGram = isGramUnit(targetProduct.unit);
        const gramApplied = isTargetGram
          ? applyGramUnitStockDelta(targetProduct, addRentalQty * resolveProductUnitWeightGrams(targetProduct))
          : null;
        const newStock = isTargetGram ? gramApplied.newStock : Math.max(0, oldStock + addRentalQty);
        const prodStatus = resolveProductStatus({ ...targetProduct, stock: newStock }, targetProduct.storeType || currentStoreRef.current?.type || storeType);
        setAndPersistEntity('products', latestProducts.map(p =>
          p.id === targetProduct.id
            ? {
                ...p,
                stock: newStock,
                ...(isTargetGram ? { stockGrams: gramApplied.newGrams } : {}),
                status: prodStatus,
                updatedAt: nowIso
              }
            : p
        ));
        stockUpdates.push({
          id: targetProduct.id,
          delta: Number(rental.qty) || 0,
          ...(isTargetGram ? {
            deltaGrams: Math.round(addRentalQty * resolveProductUnitWeightGrams(targetProduct) * 1000) / 1000,
            newStockGrams: gramApplied.newGrams
          } : {}),
          newStock,
          status: prodStatus,
          storeType: targetProduct.storeType || currentStoreRef.current?.type || storeType,
          product: targetProduct,
          opId: `rental_return:${id}:${nowIso}:${targetProduct.id}`
        });
        rentalChanges.push({
          field: 'stock',
          label: `Omborga qaytarildi (${targetProduct.name})`,
          before: `${formatNumberUZS(oldStock)} ${targetProduct.unit || 'dona'}`,
          after: `${formatNumberUZS(newStock)} ${targetProduct.unit || 'dona'}`,
          diff: `+${formatNumberUZS(rental.qty)} ${targetProduct.unit || 'dona'}`
        });
      }
    } else if (oldStatus === 'Qaytarilgan' && (newStatus === 'Faol' || newStatus === 'Muddati o‘tgan')) {
      if (!targetProduct || (Number(targetProduct.stock) || 0) < rental.qty) {
        throw new Error(`Omborda yetarli mahsulot mavjud emas! (Mavjud: ${targetProduct?.stock || 0})`);
      }
      const oldStock = Number(targetProduct.stock) || 0;
      const reopenQty = Number(rental.qty) || 0;
      const isTargetGram = isGramUnit(targetProduct.unit);
      const gramApplied = isTargetGram
        ? applyGramUnitStockDelta(targetProduct, -(reopenQty * resolveProductUnitWeightGrams(targetProduct)))
        : null;
      const newStock = isTargetGram ? gramApplied.newStock : Math.max(0, oldStock - reopenQty);
      const resolvedTargetType = targetProduct.storeType || currentStoreRef.current?.type || storeType;
      const prodStatus = resolveProductStatus({ ...targetProduct, stock: newStock }, resolvedTargetType);
      setAndPersistEntity('products', latestProducts.map(p =>
        p.id === targetProduct.id
          ? {
              ...p,
              stock: newStock,
              ...(isTargetGram ? { stockGrams: gramApplied.newGrams } : {}),
              status: prodStatus,
              updatedAt: nowIso
            }
          : p
      ));
      stockUpdates.push({
        id: targetProduct.id,
        delta: -reopenQty,
        ...(isTargetGram ? {
          deltaGrams: -(Math.round(reopenQty * resolveProductUnitWeightGrams(targetProduct) * 1000) / 1000),
          newStockGrams: gramApplied.newGrams
        } : {}),
        newStock,
        status: prodStatus,
        storeType: resolvedTargetType,
        product: targetProduct,
        opId: `rental_reopen:${id}:${nowIso}:${targetProduct.id}`
      });
      rentalChanges.push({
        field: 'stock',
        label: `Ombordan ajratildi (${targetProduct.name})`,
        before: `${formatNumberUZS(oldStock)} ${targetProduct.unit || 'dona'}`,
        after: `${formatNumberUZS(newStock)} ${targetProduct.unit || 'dona'}`,
        diff: `−${formatNumberUZS(rental.qty)} ${targetProduct.unit || 'dona'}`
      });
    }

    const updatedRental = {
      ...rental,
      status: newStatus,
      returnedDate: newStatus === 'Qaytarilgan' ? getLocalDateString() : null,
      updatedAt: nowIso
    };

    setAndPersistEntity('rentals', curRentals.map(r => (r.id === id ? updatedRental : r)));

    const syncRes = await dispatchCloudOp({
      storeId: rental.storeId || currentStoreRef.current?.id,
      entity: 'rentals',
      action: 'updateStatus',
      recordId: id,
      payload: {
        status: newStatus,
        returnedDate: updatedRental.returnedDate,
        record: updatedRental,
        stockUpdates
      }
    });

    logActivity(
      userName,
      `Ijara holati o‘zgartirildi: ${rental.productName}`,
      `${rental.customerName}: ${oldStatus} → ${newStatus}`,
      'Ijara',
      {
        actionType: 'status',
        entityType: 'rental',
        entityId: id,
        entityName: `${rental.productName} (${rental.customerName})`,
        status: newStatus,
        before: { status: oldStatus },
        after: { status: newStatus },
        changes: rentalChanges
      }
    );

    return { ...updatedRental, _syncStatus: syncRes.synced ? 'synced' : 'queued' };
  };

  const addRentalPayment = async (id, amount, paymentType = 'Naqd', userName) => {
    userName = currentUserName || userName || 'Foydalanuvchi';
    const payNum = Number(amount);
    if (isNaN(payNum) || payNum <= 0) {
      throw new Error("To‘lov summasi 0 dan katta bo‘lishi kerak.");
    }

    const curRentals = rentalsRef.current || [];
    const rental = curRentals.find(r => r.id === id);
    if (!rental) {
      throw new Error("Ijara topilmadi.");
    }

    if (rental.remainingAmount <= 0) {
      throw new Error("Ushbu ijara bo‘yicha to‘lov allaqachon to‘liq yopilgan.");
    }

    const payLabel = normalizePaymentMethodLabel(paymentType || 'Naqd');
    const actualPay = Math.min(payNum, rental.remainingAmount);
    const oldPaid = Number(rental.paidAmount) || 0;
    const oldRemaining = Number(rental.remainingAmount) || 0;
    const newPaidAmount = oldPaid + actualPay;
    const newRemainingAmount = Math.max(0, rental.rentalFee - newPaidAmount);

    const newPaymentRecord = {
      id: 'pay-' + Date.now(),
      amount: actualPay,
      date: getLocalDateString(),
      time: new Date().toLocaleTimeString('uz-UZ', { hour: '2-digit', minute: '2-digit' }),
      type: payLabel,
      recordedBy: userName
    };

    const updatedRental = {
      ...rental,
      paidAmount: newPaidAmount,
      remainingAmount: newRemainingAmount,
      payments: [newPaymentRecord, ...(rental.payments || [])],
      updatedAt: new Date().toISOString()
    };

    setAndPersistEntity('rentals', curRentals.map(r => (r.id === id ? updatedRental : r)));

    const syncRes = await dispatchCloudOp({
      storeId: rental.storeId || currentStoreRef.current?.id,
      entity: 'rentals',
      action: 'upsert',
      recordId: id,
      payload: { record: updatedRental }
    });

    logActivity(
      userName,
      `Ijara to‘lovi qabul qilindi: ${rental.customerName}`,
      `Summa: ${formatMoneyUZS(actualPay)} (${payLabel}) | Qoldiq: ${formatMoneyUZS(oldRemaining)} → ${formatMoneyUZS(newRemainingAmount)}`,
      'Ijara',
      {
        actionType: 'payment',
        entityType: 'rental',
        entityId: id,
        entityName: `${rental.productName} (${rental.customerName})`,
        status: newRemainingAmount === 0 ? 'To‘liq yopildi' : rental.status,
        paymentType: payLabel,
        totals: { paidAmount: actualPay, remainingAmount: newRemainingAmount },
        before: { paidAmount: oldPaid, remainingAmount: oldRemaining },
        after: { paidAmount: newPaidAmount, remainingAmount: newRemainingAmount },
        changes: [
          { field: 'remainingAmount', label: 'Ijara qoldig‘i', before: formatMoneyUZS(oldRemaining), after: formatMoneyUZS(newRemainingAmount), diff: `−${formatMoneyUZS(actualPay)}` }
        ]
      }
    );

    return { ...updatedRental, _syncStatus: syncRes.synced ? 'synced' : 'queued' };
  };

  const deleteRental = async (id, userName) => {
    userName = currentUserName || userName || 'Foydalanuvchi';
    const curRentals = rentalsRef.current || [];
    const rental = curRentals.find(r => r.id === id);
    if (!rental) return { synced: true };

    const stockUpdates = [];
    const rentalDelChanges = [];
    const nowIso = new Date().toISOString();
    if (rental.status !== 'Qaytarilgan') {
      const latestProducts = productsRef.current || [];
      const prod = latestProducts.find(p => p.id === rental.productId);
      if (prod) {
        const oldStock = Number(prod.stock) || 0;
        const addRentalQty = Number(rental.qty) || 0;
        const isGramP = isGramUnit(prod.unit);
        const gramApplied = isGramP
          ? applyGramUnitStockDelta(prod, addRentalQty * resolveProductUnitWeightGrams(prod))
          : null;
        const newStock = isGramP ? gramApplied.newStock : Math.max(0, oldStock + addRentalQty);
        const prodStatus = resolveProductStatus({ ...prod, stock: newStock }, prod.storeType || currentStoreRef.current?.type || storeType);
        setAndPersistEntity('products', latestProducts.map(p =>
          p.id === prod.id
            ? {
                ...p,
                stock: newStock,
                ...(isGramP ? { stockGrams: gramApplied.newGrams } : {}),
                status: prodStatus,
                updatedAt: nowIso
              }
            : p
        ));
        stockUpdates.push({
          id: prod.id,
          delta: addRentalQty,
          ...(isGramP ? {
            deltaGrams: Math.round(addRentalQty * resolveProductUnitWeightGrams(prod) * 1000) / 1000,
            newStockGrams: gramApplied.newGrams
          } : {}),
          newStock,
          status: prodStatus,
          storeType: prod.storeType || currentStoreRef.current?.type || storeType,
          product: prod,
          opId: `rental_delete:${id}:${prod.id}`
        });
        rentalDelChanges.push({
          field: 'stock',
          label: `Omborga qaytarildi (${prod.name})`,
          before: `${formatNumberUZS(oldStock)} ${prod.unit || 'dona'}`,
          after: `${formatNumberUZS(newStock)} ${prod.unit || 'dona'}`,
          diff: `+${formatNumberUZS(rental.qty)} ${prod.unit || 'dona'}`
        });
      }
    }

    setAndPersistEntity('rentals', curRentals.filter(r => r.id !== id));

    const delRes = await dispatchCloudOp({
      storeId: rental.storeId || currentStoreRef.current?.id,
      entity: 'rentals',
      action: 'delete',
      recordId: id,
      payload: { id, stockUpdates }
    });

    logActivity(
      userName,
      `Ijara yozuvi o‘chirildi: ${rental.productName}`,
      `Mijoz: ${rental.customerName} | Summa: ${formatMoneyUZS(rental.rentalFee)} | Holat: ${rental.status}`,
      'Ijara',
      {
        actionType: 'delete',
        entityType: 'rental',
        entityId: id,
        entityName: `${rental.productName} (${rental.customerName})`,
        status: 'O‘chirilgan',
        before: { productName: rental.productName, customerName: rental.customerName, rentalFee: rental.rentalFee, paidAmount: rental.paidAmount, status: rental.status },
        changes: rentalDelChanges
      }
    );

    return delRes;
  };
  // ─── Installments Actions ──────────────────────────────────────────────────
  const addInstallmentContract = async (contractData, userName) => {
    userName = currentUserName || userName || 'Foydalanuvchi';
    const latestProducts = productsRef.current || [];
    const targetStore = currentStoreRef.current;

    const items = contractData.items || [];
    if (!items.length) {
      throw new Error("Kamida bitta mahsulot tanlanishi shart.");
    }

    // Omborda zaxirani tekshirish
    for (const item of items) {
      const prod = latestProducts.find(p => p.id === item.productId);
      if (!prod) {
        throw new Error(`"${item.name || 'Mahsulot'}" omborda topilmadi.`);
      }
      const neededQty = Number(item.qty) || 1;
      const availableStock = Number(prod.stock) || 0;
      if (availableStock < neededQty) {
        throw new Error(`"${prod.name}" uchun omborda yetarli miqdor yo‘q (Mavjud: ${prod.stock} ${prod.unit || 'dona'}, so‘ralgan: ${neededQty}).`);
      }
    }

    const summary = calculateInstallmentSummary({
      items,
      discount: contractData.discount || 0,
      downPayment: contractData.downPayment || 0
    });

    const schedule = generateInstallmentSchedule({
      remainingPrincipal: summary.remainingPrincipal,
      paymentCount: contractData.paymentCount || 3,
      frequency: contractData.frequency || 'monthly',
      firstPaymentDate: contractData.firstPaymentDate || getLocalDateString()
    });

    const contractId = `INS-${Date.now().toString().slice(-6)}`;
    const contractNumber = `SH-${Date.now().toString().slice(-4)}`;
    const nowIso = new Date().toISOString();

    const payments = [];
    if (summary.downPayment > 0) {
      payments.push({
        id: `pay-${Date.now()}-dp`,
        contractId,
        amount: summary.downPayment,
        date: getLocalDateString(),
        paymentMethod: contractData.paymentMethod || 'Naqd',
        note: 'Boshlang‘ich to‘lov',
        collectedBy: userName,
        collectedById: activeUserIdRef.current,
        createdAt: nowIso
      });
    }

    const newContract = {
      id: contractId,
      contractNumber: contractData.contractNumber || contractNumber,
      storeId: targetStore.id,
      storeType: targetStore.type,
      customerId: contractData.customerId || `cust-${Date.now()}`,
      customerName: (contractData.customerName || '').trim(),
      customerPhone: (contractData.customerPhone || '').trim(),
      items: items.map(it => ({
        productId: it.productId,
        name: it.name,
        price: Number(it.price) || 0,
        qty: Number(it.qty) || 1,
        unit: it.unit || 'dona',
        size: it.size || '',
        color: it.color || '',
        gender: it.gender || '',
        category: it.category || '',
        total: (Number(it.price) || 0) * (Number(it.qty) || 1)
      })),
      productsSummary: items.map(it => {
        const specs = [it.size, it.color].filter(Boolean).join(', ');
        const specStr = specs ? ` [${specs}]` : '';
        return `${it.name}${specStr} (${it.qty} ${it.unit || 'dona'})`;
      }).join(', '),
      subtotal: summary.subtotal,
      discount: summary.discount,
      totalAmount: summary.totalAmount,
      downPayment: summary.downPayment,
      totalPaid: summary.downPayment,
      remainingAmount: summary.remainingPrincipal,
      paymentCount: contractData.paymentCount || 3,
      frequency: contractData.frequency || 'monthly',
      firstPaymentDate: contractData.firstPaymentDate || getLocalDateString(),
      schedule,
      payments,
      notes: contractData.notes || '',
      status: 'active',
      createdByName: userName,
      createdById: activeUserIdRef.current,
      createdAt: getLocalDateString(),
      updatedAt: nowIso
    };

    newContract.status = computeContractStatus(newContract);

    // Ombordan mahsulot miqdorini agregatsiya bilan bir marta kamaytirish va tannarxni hisoblash
    let contractCost = 0;
    let hasAllCosts = true;
    const itemDeductMap = new Map();
    for (const item of items) {
      const q = Number(item.qty) || 1;
      itemDeductMap.set(item.productId, (itemDeductMap.get(item.productId) || 0) + q);
      const pr = latestProducts.find(p => p.id === item.productId);
      if (pr && pr.costPrice !== undefined && pr.costPrice !== null && !isNaN(Number(pr.costPrice))) {
        contractCost += Number(pr.costPrice) * q;
      } else {
        hasAllCosts = false;
      }
    }

    const stockUpdates = [];
    const installmentStockChanges = [];
    const updatedProductsList = latestProducts.map(p => {
      const deductQty = itemDeductMap.get(p.id);
      if (!deductQty) return p;
      const oldStock = Number(p.stock) || 0;
      const isGramP = isGramUnit(p.unit);
      const gramApplied = isGramP ? applyGramUnitStockDelta(p, -(deductQty * resolveProductUnitWeightGrams(p))) : null;
      const newStock = isGramP ? gramApplied.newStock : Math.max(0, oldStock - deductQty);
      const resolvedTargetType = p.storeType || targetStore?.type || storeType;
      const prodStatus = resolveProductStatus({ ...p, stock: newStock }, resolvedTargetType);
      stockUpdates.push({
        id: p.id,
        delta: -deductQty,
        ...(isGramP ? { deltaGrams: -(Math.round(deductQty * resolveProductUnitWeightGrams(p) * 1000) / 1000), newStockGrams: gramApplied.newGrams } : {}),
        newStock,
        status: prodStatus,
        storeType: resolvedTargetType,
        product: p,
        opId: `inst_create:${newContract.id}:${p.id}`
      });
      installmentStockChanges.push({
        field: 'stock',
        label: `Ombor zaxirasi (${p.name})`,
        before: `${formatNumberUZS(oldStock)} ${p.unit || 'dona'}`,
        after: `${formatNumberUZS(newStock)} ${p.unit || 'dona'}`,
        diff: `−${formatNumberUZS(deductQty)} ${p.unit || 'dona'}`
      });
      return {
        ...p,
        stock: newStock,
        ...(isGramP ? { stockGrams: gramApplied.newGrams } : {}),
        status: prodStatus,
        updatedAt: nowIso
      };
    });
    setAndPersistEntity('products', updatedProductsList);

    const createdContractSale = await addSale({
      id: `s-${Date.now()}-ic`,
      productName: `Muddatli savdo: ${newContract.contractNumber} (${newContract.customerName})`,
      qty: 1,
      price: summary.totalAmount,
      total: summary.totalAmount,
      costPrice: hasAllCosts ? contractCost : null,
      paymentType: 'Nasiya',
      saleType: 'installment_contract',
      isDebtCollection: false,
      contractId: newContract.id,
      seller: userName,
      skipStockDeduction: true,
      skipCloudDispatch: true,
      skipActivityLog: true
    }, userName);

    const relatedSales = [];
    if (summary.downPayment > 0) {
      const dpSale = await addSale({
        id: `s-${Date.now()}-dp`,
        productName: `Muddatli to‘lov qabuli (Boshlang‘ich): ${newContract.contractNumber} (${newContract.customerName})`,
        qty: 0,
        price: summary.downPayment,
        total: summary.downPayment,
        costPrice: 0,
        paymentType: contractData.paymentMethod || 'Naqd',
        saleType: 'installment_payment',
        isDebtCollection: true,
        contractId: newContract.id,
        seller: userName,
        skipStockDeduction: true,
        skipCloudDispatch: true,
        skipActivityLog: true
      }, userName);
      relatedSales.push(dpSale);
    }

    setAndPersistEntity('installments', prev => [newContract, ...prev]);

    const syncRes = await dispatchCloudOp({
      storeId: newContract.storeId,
      entity: 'installments',
      action: 'upsert',
      recordId: newContract.id,
      payload: {
        record: newContract,
        initialSale: createdContractSale,
        relatedSales,
        stockUpdates
      }
    });

    const dpPayLabel = normalizePaymentMethodLabel(contractData.paymentMethod || 'Naqd');
    logActivity(
      userName,
      `Yangi muddatli to‘lov shartnomasi: ${newContract.contractNumber}`,
      `Mijoz: ${newContract.customerName} | Mahsulotlar: ${newContract.productsSummary} | Jami: ${formatMoneyUZS(newContract.totalAmount)} | Boshlang‘ich: ${formatMoneyUZS(newContract.downPayment)} | Qoldiq: ${formatMoneyUZS(newContract.remainingAmount)}`,
      'Muddatli to‘lov',
      {
        actionType: 'create',
        entityType: 'installment',
        entityId: newContract.id,
        entityName: `${newContract.contractNumber} — ${newContract.customerName}`,
        status: newContract.status,
        ...(summary.downPayment > 0 ? { paymentType: dpPayLabel } : {}),
        items: newContract.items,
        totals: { finalTotal: newContract.totalAmount, paidAmount: newContract.downPayment, remainingAmount: newContract.remainingAmount },
        changes: installmentStockChanges,
        after: { contractNumber: newContract.contractNumber, customerName: newContract.customerName, totalAmount: newContract.totalAmount, downPayment: newContract.downPayment, remainingAmount: newContract.remainingAmount, status: newContract.status }
      }
    );

    return { ...newContract, _syncStatus: syncRes.synced ? 'synced' : 'queued' };
  };

  const addInstallmentPayment = async (contractId, paymentData, userName) => {
    userName = currentUserName || userName || 'Foydalanuvchi';
    const curContracts = installmentsRef.current || [];
    const contract = curContracts.find(c => c.id === contractId);
    if (!contract) {
      throw new Error("Shartnoma topilmadi.");
    }
    if (contract.status === 'cancelled') {
      throw new Error("Bekor qilingan shartnomaga to‘lov qabul qilib bo‘lmaydi.");
    }
    if (contract.remainingAmount <= 0) {
      throw new Error("Shartnoma bo‘yicha to‘lov to‘liq yopilgan.");
    }

    const oldRemaining = Number(contract.remainingAmount) || 0;
    const oldPaid = Number(contract.totalPaid) || 0;
    const oldStatus = contract.status;

    const { updatedContract, newPayment } = applyPaymentToContract(contract, {
      ...paymentData,
      collectedBy: userName,
      collectedById: activeUserIdRef.current
    });

    if (!newPayment) {
      throw new Error("Noto‘g‘ri to‘lov summasi.");
    }

    updatedContract.updatedAt = new Date().toISOString();
    setAndPersistEntity('installments', curContracts.map(c => (c.id === contractId ? updatedContract : c)));

    const paymentSale = await addSale({
      id: `s-${Date.now()}-ip`,
      productName: `Muddatli to‘lov qabuli: ${contract.contractNumber} (${contract.customerName})`,
      qty: 0,
      price: newPayment.amount,
      total: newPayment.amount,
      costPrice: 0,
      paymentType: newPayment.paymentMethod,
      saleType: 'installment_payment',
      isDebtCollection: true,
      contractId: contract.id,
      seller: userName,
      skipStockDeduction: true,
      skipCloudDispatch: true,
      skipActivityLog: true
    }, userName);

    const paymentUuid = generateUUIDv4();
    const syncRes = await dispatchCloudOp({
      storeId: updatedContract.storeId || currentStoreRef.current?.id,
      entity: 'installments',
      action: 'addPayment',
      recordId: paymentUuid,
      coalesce: false,
      payload: {
        contractId,
        paymentUuid,
        amount: newPayment.amount,
        paymentMethod: newPayment.paymentMethod,
        date: newPayment.date,
        collectedBy: userName,
        collectedById: activeUserIdRef.current,
        updatedContract,
        paymentSale
      }
    });

    const insPayLabel = normalizePaymentMethodLabel(newPayment.paymentMethod || 'Naqd');
    logActivity(
      userName,
      `Muddatli to‘lov qabul qilindi: ${contract.contractNumber}`,
      `Mijoz: ${contract.customerName} | To‘landi: ${formatMoneyUZS(newPayment.amount)} (${insPayLabel}) | Qoldiq: ${formatMoneyUZS(oldRemaining)} → ${formatMoneyUZS(updatedContract.remainingAmount)}`,
      'Muddatli to‘lov',
      {
        actionType: 'payment',
        entityType: 'installment',
        entityId: contract.id,
        entityName: `${contract.contractNumber} — ${contract.customerName}`,
        status: updatedContract.status,
        paymentType: insPayLabel,
        totals: { paidAmount: newPayment.amount, remainingAmount: updatedContract.remainingAmount },
        before: { totalPaid: oldPaid, remainingAmount: oldRemaining, status: oldStatus },
        after: { totalPaid: updatedContract.totalPaid, remainingAmount: updatedContract.remainingAmount, status: updatedContract.status },
        changes: [
          { field: 'remainingAmount', label: 'Shartnoma qoldig‘i', before: formatMoneyUZS(oldRemaining), after: formatMoneyUZS(updatedContract.remainingAmount), diff: `−${formatMoneyUZS(newPayment.amount)}` },
          ...(oldStatus !== updatedContract.status ? [{ field: 'status', label: 'Holat', before: oldStatus, after: updatedContract.status }] : [])
        ]
      }
    );

    return { ...updatedContract, _syncStatus: syncRes.synced ? 'synced' : 'queued' };
  };

  const cancelInstallmentContract = async (contractId, reason, returnToStock = false, userName) => {
    userName = currentUserName || userName || 'Foydalanuvchi';
    const curContracts = installmentsRef.current || [];
    const contract = curContracts.find(c => c.id === contractId);
    if (!contract) {
      throw new Error("Shartnoma topilmadi.");
    }

    const oldStatus = contract.status;
    const nowIso = new Date().toISOString();
    const stockUpdates = [];
    const cancelChanges = [{ field: 'status', label: 'Shartnoma holati', before: oldStatus, after: 'cancelled' }];
    if (returnToStock && Array.isArray(contract.items)) {
      const returnMap = new Map();
      for (const item of contract.items) {
        if (item.productId) {
          returnMap.set(item.productId, (returnMap.get(item.productId) || 0) + (Number(item.qty) || 1));
        }
      }
      if (returnMap.size > 0) {
        const latestProducts = productsRef.current || [];
        const nextProducts = latestProducts.map(p => {
          const addQty = returnMap.get(p.id);
          if (!addQty) return p;
          const oldStock = Number(p.stock) || 0;
          const isGramP = isGramUnit(p.unit);
          const gramApplied = isGramP ? applyGramUnitStockDelta(p, addQty * resolveProductUnitWeightGrams(p)) : null;
          const newStock = isGramP ? gramApplied.newStock : (oldStock + addQty);
          const resolvedTargetType = p.storeType || currentStoreRef.current?.type || storeType;
          const prodStatus = resolveProductStatus({ ...p, stock: newStock }, resolvedTargetType);
          stockUpdates.push({
            id: p.id,
            delta: addQty,
            ...(isGramP ? { deltaGrams: Math.round(addQty * resolveProductUnitWeightGrams(p) * 1000) / 1000, newStockGrams: gramApplied.newGrams } : {}),
            newStock,
            status: prodStatus,
            storeType: resolvedTargetType,
            product: p,
            opId: `inst_cancel:${contractId}:${nowIso}:${p.id}`
          });
          cancelChanges.push({
            field: 'stock',
            label: `Omborga qaytarildi (${p.name})`,
            before: `${formatNumberUZS(oldStock)} ${p.unit || 'dona'}`,
            after: `${formatNumberUZS(newStock)} ${p.unit || 'dona'}`,
            diff: `+${formatNumberUZS(addQty)} ${p.unit || 'dona'}`
          });
          return {
            ...p,
            stock: newStock,
            ...(isGramP ? { stockGrams: gramApplied.newGrams } : {}),
            status: prodStatus,
            updatedAt: nowIso
          };
        });
        setAndPersistEntity('products', nextProducts);
      }
    }

    const updatedContract = {
      ...contract,
      status: 'cancelled',
      cancelReason: reason || 'Sabab ko‘rsatilmadi',
      returnedToStock: !!returnToStock,
      cancelledAt: nowIso,
      cancelledByName: userName,
      cancelledById: activeUserIdRef.current,
      updatedAt: nowIso
    };

    setAndPersistEntity('installments', curContracts.map(c => (c.id === contractId ? updatedContract : c)));

    // Bog'liq savdo va boshlang'ich to'lov yozuvlarini ham cloudga qaytarilgan holatda sinxronlaymiz (F5 da saqlanishi uchun)
    const curSales = salesRef.current || [];
    const updatedSales = [];
    const nextSales = curSales.map(s => {
      if (s.contractId === contractId) {
        const updSale = { ...s, isReturned: true, status: 'Bekor qilingan', updatedAt: nowIso };
        updatedSales.push(updSale);
        return updSale;
      }
      return s;
    });
    if (updatedSales.length > 0) {
      setAndPersistEntity('sales', nextSales);
    }

    const syncRes = await dispatchCloudOp({
      storeId: updatedContract.storeId || currentStoreRef.current?.id,
      entity: 'installments',
      action: 'cancel',
      recordId: contractId,
      coalesce: false,
      payload: {
        updatedContract,
        updatedSales,
        stockUpdates
      }
    });

    logActivity(
      userName,
      `Muddatli shartnoma bekor qilindi: ${contract.contractNumber}`,
      `Mijoz: ${contract.customerName} | Sabab: ${reason || 'Ko‘rsatilmadi'}${returnToStock ? ' | Mahsulotlar omborga qaytarildi' : ''}`,
      'Muddatli to‘lov',
      {
        actionType: 'cancel',
        entityType: 'installment',
        entityId: contractId,
        entityName: `${contract.contractNumber} — ${contract.customerName}`,
        status: 'Bekor qilingan',
        reason: reason || 'Sabab ko‘rsatilmadi',
        before: { status: oldStatus, returnedToStock: false },
        after: { status: 'cancelled', returnedToStock: !!returnToStock },
        changes: cancelChanges
      }
    );

    return { ...updatedContract, _syncStatus: syncRes.synced ? 'synced' : 'queued' };
  };

  const restoreInstallmentContract = async (contractId, userName) => {
    userName = currentUserName || userName || 'Foydalanuvchi';
    const curContracts = installmentsRef.current || [];
    const contract = curContracts.find(c => c.id === contractId);
    if (!contract) {
      throw new Error("Shartnoma topilmadi.");
    }
    if (contract.status !== 'cancelled') {
      throw new Error("Faqat bekor qilingan shartnomani qayta tiklash mumkin.");
    }

    const wasReturnedToStock = !!contract.returnedToStock;
    const latestProducts = productsRef.current || [];
    const nowIso = new Date().toISOString();
    const stockUpdates = [];
    const restoreChanges = [];

    if (wasReturnedToStock && Array.isArray(contract.items)) {
      const deductMap = new Map();
      for (const item of contract.items) {
        if (item.productId) {
          const reqQty = Number(item.qty) || 1;
          deductMap.set(item.productId, (deductMap.get(item.productId) || 0) + reqQty);
        }
      }
      for (const [prodId, reqQty] of deductMap.entries()) {
        const prod = latestProducts.find(p => p.id === prodId);
        const currentStock = prod ? (Number(prod.stock) || 0) : 0;
        if (!prod || currentStock < reqQty) {
          const itemLabel = contract.items.find(i => i.productId === prodId)?.name || prod?.name || 'Mahsulot';
          throw new Error(
            `Omborda mahsulot yetarli emas: "${itemLabel}" mahsulotidan omborda ${currentStock} ta qolgan, shartnomani tiklash uchun esa ${reqQty} ta zarur. Qayta tiklash bekor qilindi.`
          );
        }
      }

      const nextProducts = latestProducts.map(p => {
        const deductQty = deductMap.get(p.id);
        if (!deductQty) return p;
        const oldStock = Number(p.stock) || 0;
        const isGramP = isGramUnit(p.unit);
        const gramApplied = isGramP
          ? applyGramUnitStockDelta(p, -(deductQty * resolveProductUnitWeightGrams(p)))
          : null;
        const newStock = isGramP ? gramApplied.newStock : roundStockQty(Math.max(0, oldStock - deductQty));
        const resolvedTargetType = p.storeType || currentStoreRef.current?.type || storeType;
        const prodStatus = resolveProductStatus({ ...p, stock: newStock }, resolvedTargetType);
        stockUpdates.push({
          id: p.id,
          delta: -deductQty,
          ...(isGramP ? {
            deltaGrams: -(Math.round(deductQty * resolveProductUnitWeightGrams(p) * 1000) / 1000),
            newStockGrams: gramApplied.newGrams
          } : {}),
          newStock,
          status: prodStatus,
          storeType: resolvedTargetType,
          product: p,
          opId: `inst_restore:${contractId}:${nowIso}:${p.id}`
        });
        restoreChanges.push({
          field: 'stock',
          label: `Ombordan ajratildi (${p.name})`,
          before: `${formatNumberUZS(oldStock)} ${p.unit || 'dona'}`,
          after: `${formatNumberUZS(newStock)} ${p.unit || 'dona'}`,
          diff: `−${formatNumberUZS(deductQty)} ${p.unit || 'dona'}`
        });
        return {
          ...p,
          stock: newStock,
          ...(isGramP ? { stockGrams: gramApplied.newGrams } : {}),
          status: prodStatus,
          updatedAt: nowIso
        };
      });
      setAndPersistEntity('products', nextProducts);
    }

    const baseContract = {
      ...contract,
      status: 'active',
      returnedToStock: false,
      restoredAt: nowIso,
      restoredByName: userName,
      restoredById: activeUserIdRef.current,
      updatedAt: nowIso
    };

    const properStatus = computeContractStatus(baseContract, getLocalDateString());
    const restoredContract = {
      ...baseContract,
      status: properStatus
    };
    restoreChanges.unshift({ field: 'status', label: 'Shartnoma holati', before: 'cancelled', after: properStatus });

    setAndPersistEntity('installments', curContracts.map(c => (c.id === contractId ? restoredContract : c)));

    const curSales = salesRef.current || [];
    const updatedSales = [];
    const nextSales = curSales.map(s => {
      if (s.contractId === contractId) {
        const copy = { ...s, updatedAt: nowIso };
        delete copy.isReturned;
        delete copy.status;
        updatedSales.push(copy);
        return copy;
      }
      return s;
    });
    if (updatedSales.length > 0) {
      setAndPersistEntity('sales', nextSales);
    }

    const syncRes = await dispatchCloudOp({
      storeId: restoredContract.storeId || currentStoreRef.current?.id,
      entity: 'installments',
      action: 'restore',
      recordId: contractId,
      coalesce: false,
      payload: {
        restoredContract,
        updatedSales,
        stockUpdates
      }
    });

    logActivity(
      userName,
      `Muddatli shartnoma qayta tiklandi: ${contract.contractNumber}`,
      `Mijoz: ${contract.customerName} | Holat: Bekor qilingan → ${properStatus.toUpperCase()}${wasReturnedToStock ? ' | Mahsulotlar ombordan qayta ajratildi' : ''}`,
      'Muddatli to‘lov',
      {
        actionType: 'restore',
        entityType: 'installment',
        entityId: contractId,
        entityName: `${contract.contractNumber} — ${contract.customerName}`,
        status: properStatus,
        before: { status: 'cancelled' },
        after: { status: properStatus },
        changes: restoreChanges
      }
    );

    return { ...restoredContract, _syncStatus: syncRes.synced ? 'synced' : 'queued' };
  };

  const deleteInstallmentContract = async (contractId, userName) => {
    userName = currentUserName || userName || 'Foydalanuvchi';
    const curContracts = installmentsRef.current || [];
    const contract = curContracts.find(c => c.id === contractId);
    if (!contract) return { synced: true };

    setAndPersistEntity('installments', curContracts.filter(c => c.id !== contractId));

    const delRes = await dispatchCloudOp({
      storeId: contract.storeId || currentStoreRef.current?.id,
      entity: 'installments',
      action: 'delete',
      recordId: contractId,
      payload: { id: contractId }
    });

    logActivity(
      userName,
      `Muddatli to‘lov yozuvi o‘chirildi: ${contract.contractNumber}`,
      `Mijoz: ${contract.customerName} | Jami: ${formatMoneyUZS(contract.totalAmount)} | To‘langan: ${formatMoneyUZS(contract.totalPaid)}`,
      'Muddatli to‘lov',
      {
        actionType: 'delete',
        entityType: 'installment',
        entityId: contractId,
        entityName: `${contract.contractNumber} — ${contract.customerName}`,
        status: 'O‘chirilgan',
        before: { contractNumber: contract.contractNumber, customerName: contract.customerName, totalAmount: contract.totalAmount, totalPaid: contract.totalPaid, status: contract.status }
      }
    );

    return delRes;
  };

  // F5 / PWA qayta ochilgandan so'ng Undo muddati tugagan elementni o'chirish uchun yagona kirish nuqtasi
  const commitPendingDelete = useCallback(async (entityType, itemId) => {
    if (!itemId) return { synced: true };
    try {
      switch (entityType) {
        case 'products': return await deleteProduct(itemId);
        case 'sales': return await cancelSale(itemId);
        case 'debts': return await deleteDebt(itemId);
        case 'employees': return await deleteEmployee(itemId);
        case 'orders': return await deleteOrder(itemId);
        case 'rentals': return await deleteRental(itemId);
        case 'installments': return await deleteInstallmentContract(itemId);
        case 'expenses': return await deleteExpense(itemId);
        case 'promotions': return await deletePromotion(itemId);
        default: return { synced: true };
      }
    } finally {
      setItemPendingDelete(itemId, false);
    }
  }, [setItemPendingDelete]);

  // ToastContext dan F5 keyingi Undo cancel/commit xabarlarini tinglash
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleUndoCancel = (e) => {
      const { itemId } = e.detail || {};
      if (itemId) setItemPendingDelete(itemId, false);
    };
    const handleUndoCommit = (e) => {
      const { entityType, itemId, resolve, reject } = e.detail || {};
      commitPendingDelete(entityType, itemId)
        .then((res) => { if (typeof resolve === 'function') resolve(res); })
        .catch((err) => {
          setItemPendingDelete(itemId, false);
          if (typeof reject === 'function') reject(err);
        });
    };
    window.addEventListener('savatchi_undo_cancel_item', handleUndoCancel);
    window.addEventListener('savatchi_undo_commit_item', handleUndoCommit);
    return () => {
      window.removeEventListener('savatchi_undo_cancel_item', handleUndoCancel);
      window.removeEventListener('savatchi_undo_commit_item', handleUndoCommit);
    };
  }, [commitPendingDelete, setItemPendingDelete]);

  // Sync Action (Outbox ni yuborish + Cloud dan yangilash)
  const syncNow = useCallback(async () => {
    const sId = activeStoreIdRef.current;
    const uid = activeUserIdRef.current;
    setIsSyncing(true);
    try {
      const hasJwt = await hasValidCloudJwtSession();
      if (!hasJwt) {
        const pendingCount = getPendingOutboxCount(uid, sId);
        notifySyncEvent('offline-queued', {
          entity: 'sync',
          action: 'syncNow',
          savedLocally: pendingCount > 0,
          pendingCount,
          message: pendingCount > 0
            ? 'Internet bilan aloqa uzildi. O‘zgarish qurilmada saqlandi va aloqa tiklanganda yuboriladi.'
            : 'Internet yoki faol bulut sessiyasi mavjud emas — qurilmadagi ma’lumotlar ko‘rsatilmoqda.'
        });
        return;
      }

      await flushOutboxQueue({ silent: false });
      let hasCloudReadErrors = false;
      if (sId) {
        const storeVerified = await verifyStoreMembershipInCloud(sId);
        if (!storeVerified) {
          const pendingCount = getPendingOutboxCount(uid, sId);
          notifySyncEvent('offline-queued', {
            entity: 'sync',
            action: 'syncNow',
            savedLocally: pendingCount > 0,
            pendingCount,
            message: 'Bulut bilan aloqa vaqtincha uzildi — qurilmadagi ma’lumotlar saqlanib turibdi.'
          });
          return;
        }
        const cloud = await loadStoreData(sId, { suppressRetryableErrorEvent: true });
        setCloudErrors(cloud?.errors || {});
        const readErrorObjects = Object.entries(cloud?.errors || {})
          .filter(([, msg]) => Boolean(msg))
          .map(([key, msg]) => cloud?.errorDetails?.[key] || { message: msg });
        hasCloudReadErrors = readErrorObjects.length > 0;
        if (activeStoreIdRef.current === sId && activeUserIdRef.current === uid) {
          const apply = (entity, list, sortFn = null) => {
            if (!Array.isArray(list)) return;
            const reconciled = reconcileEntityWithCloud(uid, sId, entity, list, ENTITY_STORAGE_META[entity].ref.current);
            if (sortFn) reconciled.sort(sortFn);
            ENTITY_STORAGE_META[entity].ref.current = reconciled;
            ENTITY_STORAGE_META[entity].setter(reconciled);
            writeEntityToStorage(entity, currentStoreRef.current || sId, reconciled, true);
          };
          apply('products', cloud.products);
          apply('sales', cloud.sales);
          apply('debts', cloud.debts);
          apply('orders', cloud.orders);
          apply('rentals', cloud.rentals);
          apply('installments', cloud.installments);
          apply('expenses', cloud.expenses);
          apply('promotions', cloud.promotions);
          apply('activities', cloud.activities, (a, b) => (Number(b.timestamp) || 0) - (Number(a.timestamp) || 0));
        }
        if (hasCloudReadErrors) {
          const allRetryable = readErrorObjects.every((errObj) => isRetryableCloudError(errObj));
          if (allRetryable) {
            const pendingCount = getPendingOutboxCount(uid, sId);
            notifySyncEvent('offline-queued', {
              entity: 'sync',
              action: 'syncNow',
              savedLocally: pendingCount > 0,
              pendingCount,
              message: 'Internet bilan aloqa uzildi — qurilmadagi mavjud ma’lumotlar saqlanib turibdi.'
            });
          } else {
            const firstTerminal = readErrorObjects.find((errObj) => !isRetryableCloudError(errObj)) || readErrorObjects[0];
            notifySyncEvent('error', {
              entity: 'sync',
              action: 'syncNow',
              message: firstTerminal?.message || 'Bulutdan ma’lumotlarni o‘qishda xatolik yuz berdi.'
            });
          }
        }
      }
      if (!hasCloudReadErrors) {
        setLastSyncTime(formatSyncTimeLabel());
        logActivity(currentUserName, `Ma'lumotlar sinxronlandi`, `Bulut serveri bilan muvaffaqiyatli bog‘landi`, 'Sinxron');
      }
    } catch (err) {
      if (isRetryableCloudError(err)) {
        const pendingCount = getPendingOutboxCount(uid, sId);
        notifySyncEvent('offline-queued', {
          entity: 'sync',
          action: 'syncNow',
          savedLocally: pendingCount > 0,
          pendingCount,
          message: pendingCount > 0
            ? 'Internet bilan aloqa uzildi. O‘zgarish qurilmada saqlandi va aloqa tiklanganda yuboriladi.'
            : 'Internet bilan aloqa uzildi — qurilmadagi mavjud ma’lumotlar ko‘rsatilmoqda.'
        });
      } else {
        notifySyncEvent('error', { entity: 'sync', action: 'syncNow', message: err?.message });
      }
    } finally {
      setIsSyncing(false);
    }
  }, [currentUserName, flushOutboxQueue, hasValidCloudJwtSession, verifyStoreMembershipInCloud, writeEntityToStorage]);

  // Stats calculation
  const activeDebtsList = debts.filter(d => !d.isPaid && (Number(d.amount) || 0) > 0);
  const paidDebtsList = debts.filter(d => d.isPaid || (Number(d.amount) || 0) === 0);
  const totalSalesAmount = sales
    .filter(s => s && !isReturnedSale(s) && !isDebtCollectionSale(s))
    .reduce((sum, s) => sum + (Number(s.total) || 0), 0);
  const totalDebtsAmount = activeDebtsList.reduce((sum, d) => sum + (Number(d.amount) || 0), 0);
  const totalDebts = totalDebtsAmount;
  // Mahsulotlar soni: mahsulot pozitsiyalari/turlari soni (har bir mahsulot nomi/pozitsiyasi = 1 ta mahsulot)
  const totalInventoryCount = products.length;
  const totalInventoryValue = products.reduce((sum, p) => sum + ((Number(p.stock) || 0) * (Number(p.price) || 0)), 0);
  const pendingOrdersCount = orders.filter(o => isOrderOnTheWay(o.status)).length;
  const deliveredOrdersCount = orders.filter(o => isOrderDelivered(o.status)).length;

  // === ROLE COMPUTATION: isOwner / isEmployee / unassigned ===
  const OWNER_ROLES = ["Do'kon egasi", 'Magazin egasi', 'Admin', 'Do‘kon egasi'];
  const EMPLOYEE_ROLES = ['Xodim', 'Kassir', 'Omborchi', 'Menejer', 'Sotuvchi', 'Katta sotuvchi'];

  // 1. Joriy do'kondagi a'zolik tekshiruvi (xodimlar ro'yxatida mavjudlik)
  const currentEmpRecord = useMemo(() => {
    if (!authUser) return null;
    return employees.find(e =>
      e.status === 'Faol' && (
        (authUser.id && (e.accountId === authUser.id || e.id === authUser.id || e.userId === authUser.id)) ||
        (authUser.email && e.email && e.email.trim().toLowerCase() === authUser.email.trim().toLowerCase())
      )
    ) || null;
  }, [authUser, employees]);

  // 2. Do'kon egasi: Haqiqiy do'kon egasini aniqlash (Step 2 talabi)
  const isOwner = useMemo(() => {
    if (!authUser) return false;

    const myId = String(authUser.id || authUser.uid || '').trim();
    const myEmail = (authUser.email || '').trim().toLowerCase();
    const storeOwnerId = String(currentStore?.ownerId || '').trim();
    const storeOwnerEmail = (currentStore?.ownerEmail || '').trim().toLowerCase();

    // 1) Agar do'konda aniq boshqa ownerId yoki ownerEmail ko'rsatilgan bo'lsa va u menga mos kelmasa
    if (storeOwnerId && myId && storeOwnerId !== myId && (!storeOwnerEmail || storeOwnerEmail !== myEmail)) {
      return false;
    }
    if (storeOwnerEmail && myEmail && storeOwnerEmail !== myEmail && (!storeOwnerId || storeOwnerId !== myId)) {
      return false;
    }

    // 2) Agar do'konda ownerId mening ID'imga yoki emailimga mos kelsa:
    if ((storeOwnerId && myId && storeOwnerId === myId) || (storeOwnerEmail && myEmail && storeOwnerEmail === myEmail)) {
      return true;
    }

    // 3) Agar joriy do'konda xodimlik rekordi bo'lsa (boshqa odamning do'konida taklif qabul qilingan bo'lsa):
    if (currentEmpRecord && currentEmpRecord.role !== "Do'kon egasi" && currentEmpRecord.role !== "Do‘kon egasi") {
      return false;
    }

    // 4) Agar authUser roli do'kon egasi bo'lsa:
    // KRITIK FIX: Faqat joriy do'kon xodimlik do'koni (isEmployeeStore) yoki
    // xodim do'koni (role === 'Xodim') bo'lmagan taqdirdagina rol asosida egalikni tasdiqlash.
    // Aks holda sinxronlash kechikishi paytida xodim vaqtinchalik egadek ko'rinishi mumkin edi.
    if (
      authUser.role &&
      OWNER_ROLES.includes(authUser.role) &&
      !currentStore?.isEmployeeStore &&
      currentStore?.role !== 'Xodim'
    ) {
      return true;
    }

    // 5) Default / fallback: Savatchi ilovasidagi shaxsiy do'konlar (userStores) do'kon egasiga tegishli
    const isMyStore = userStores.some(s => s.id === currentStore.id && !s.isEmployeeStore && s.role !== 'Xodim');
    if (isMyStore && !currentEmpRecord) {
      return true;
    }

    return false;
  }, [authUser, currentStore, userStores, currentEmpRecord]);

  // 3. Xodim: Egasi bo'lmagan, joriy do'konda xodim bo'lib ishlayotgan yoki roli Xodim bo'lgan foydalanuvchi
  const isEmployee = useMemo(() => {
    if (!authUser) return false;
    if (isOwner) return false; // Do'kon egasi xodim bo'la olmaydi
    if (currentEmpRecord) return true;
    if (currentStore?.isEmployeeStore || currentStore?.role === 'Xodim') return true;
    if (authUser.role && (EMPLOYEE_ROLES.includes(authUser.role) || authUser.role.toLowerCase() === 'xodim')) {
      return true;
    }
    return false;
  }, [authUser, isOwner, currentEmpRecord, currentStore?.isEmployeeStore, currentStore?.role]);

  // 3.5. Unassigned: Na egasi, na xodim — oddiy foydalanuvchi
  const isUnassigned = useMemo(() => {
    if (!authUser) return false;
    return !isOwner && !isEmployee;
  }, [authUser, isOwner, isEmployee]);

  // 3.6 Cloud Store Persistence & Assurance
  const ensureCurrentStoreInCloud = useCallback(async (storeOverride = null) => {
    const targetStore = storeOverride || currentStoreRef.current;
    const uid = activeUserIdRef.current;
    if (!isSupabaseConfigured || !targetStore?.id || !uid || !isValidUUID(uid) || authUser?.isOfflineFallback) {
      return false;
    }
    // Only owner should ensure/upsert store in Cloud!
    if (!isOwner || isEmployee || targetStore?.isEmployeeStore || targetStore?.role === 'Xodim') {
      return false;
    }
    const hasJwt = await hasValidCloudJwtSession();
    if (!hasJwt) return false;
    return await ensureStoreExistsBeforeWrite(targetStore.id);
  }, [isOwner, isEmployee, authUser?.isOfflineFallback, hasValidCloudJwtSession, ensureStoreExistsBeforeWrite]);

  ensureStoreFnRef.current = ensureCurrentStoreInCloud;

  // Auto-ensure Owner's active store in Supabase Cloud
  useEffect(() => {
    if (isOwner && !isEmployee && currentStore?.id && currentUserId && isValidUUID(currentUserId) && !authUser?.isOfflineFallback) {
      ensureCurrentStoreInCloud().catch(() => {});
    }
  }, [currentStore?.id, currentUserId, isOwner, isEmployee, authUser?.isOfflineFallback, ensureCurrentStoreInCloud]);

  // Restore & Reconcile Owner OR Employee stores from Cloud (yangi qurilma / boshqa qurilmada yaratilgan do'konlar)
  useEffect(() => {
    if (!isSupabaseConfigured || !currentUserId || !isValidUUID(currentUserId) || authUser?.isOfflineFallback) {
      setStoresHydrated(true);
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const hasJwt = await hasValidCloudJwtSession();
        if (cancelled || !hasJwt) return;

        if (!isEmployee) {
          const cloudStores = await svcDB.stores.readOwnerStores(currentUserId);
          if (!cancelled && Array.isArray(cloudStores) && cloudStores.length > 0) {
            const mapped = cloudStores.map(cs => {
              const sType = cs.type || cs.store_type || 'food';
              const cfg = getStoreTypeById(sType);
              return {
                id: cs.id,
                name: cs.name,
                type: sType,
                emoji: cs.emoji || cfg?.emoji || '🏪',
                ownerId: cs.ownerId || cs.owner_id || currentUserId,
                ownerEmail: cs.ownerEmail || authUser?.email || '',
                createdAt: cs.createdAt || cs.created_at || new Date().toISOString()
              };
            });

            // Lokal saqlangan do'konlar bilan Cloud do'konlarini birlashtirish (hech qaysini yo'qotmasdan)
            const curLocal = userStoresRef.current || [];
            const mergedMap = new Map(mapped.map(s => [s.id, s]));
            for (const lsItem of curLocal) {
              if (!mergedMap.has(lsItem.id)) {
                mergedMap.set(lsItem.id, lsItem);
              }
            }
            const mergedStores = Array.from(mergedMap.values());
            userStoresHydratedUserRef.current = currentUserId;
            setUserStores(mergedStores);
            try {
              localStorage.setItem(getUserStoresKey(currentUserId), JSON.stringify(mergedStores));
            } catch (e) {}

            // Authoritative ref bilan joriy store tanlovini tekshirish (stale closure oldini olish)
            const curSelected = selectedStoreIdRef.current;
            const curValid = Boolean(curSelected && mergedStores.some(s => s.id === curSelected || s.type === curSelected));
            if (!curValid && mergedStores[0]?.id) {
              let savedLocal = null;
              try { savedLocal = localStorage.getItem(getActiveStoreKey(currentUserId)); } catch (e) {}
              let nextActiveId = loadActiveStoreIdFromStorage(currentUserId, mergedStores, currentUserEmail);
              if ((!savedLocal || !mergedStores.some(s => s.id === savedLocal)) && supabase) {
                try {
                  const { data: profRow } = await supabase
                    .from('profiles')
                    .select('active_store_id')
                    .eq('id', currentUserId)
                    .maybeSingle();
                  if (!cancelled && profRow?.active_store_id && mergedStores.some(s => s.id === profRow.active_store_id)) {
                    nextActiveId = profRow.active_store_id;
                  }
                } catch (e) {}
              }
              if (!cancelled && activeUserIdRef.current === currentUserId) {
                const latestSelected = selectedStoreIdRef.current;
                const latestValid = Boolean(latestSelected && mergedStores.some(s => s.id === latestSelected || s.type === latestSelected));
                if (!latestValid && nextActiveId) {
                  selectedStoreIdRef.current = nextActiveId;
                  activeStoreIdRef.current = nextActiveId;
                  setSelectedStoreId(nextActiveId);
                  try {
                    localStorage.setItem(getActiveStoreKey(currentUserId), nextActiveId);
                  } catch (e) {}
                }
              }
            }
            return;
          }
        }

        if (userStoresRef.current && userStoresRef.current.length > 0) return;

        // Agar foydalanuvchi boshqa qurilmadan Xodim sifatida kirgan bo'lsa (localStorage bo'sh),
        // serverdagi faol store_employees bog'lanishidan do'konni tiklash
        const { data: activeMemberships, error: empErr } = await supabase
          .from('store_employees')
          .select('store_id, owner_id, role, user_id, email, status')
          .eq('status', 'Faol');

        if (cancelled || empErr || !Array.isArray(activeMemberships)) return;

        const normEmail = (currentUserEmail || '').trim().toLowerCase();
        const myMembership = activeMemberships.find(
          (m) =>
            (m.user_id && String(m.user_id) === String(currentUserId)) ||
            (normEmail && m.email && m.email.trim().toLowerCase() === normEmail)
        );
        if (!myMembership) return;

        let targetStoreId = myMembership.store_id;
        if (myMembership.owner_id && isValidUUID(myMembership.owner_id)) {
          try {
            const { data: rpcActive } = await supabase.rpc('get_owner_active_store', {
              owner_uuid: myMembership.owner_id
            });
            if (rpcActive) targetStoreId = rpcActive;
          } catch (e) {}
        }

        let storeMeta = null;
        try {
          storeMeta = await svcDB.stores.readEmployeeStore(targetStoreId);
        } catch (e) {}

        if (cancelled) return;
        const empType = storeMeta?.type || 'food';
        const empStoreObj = {
          id: targetStoreId,
          name: storeMeta?.name || 'Savatchi Do‘koni',
          type: empType,
          emoji: getStoreTypeById(empType)?.emoji || '🏪',
          ownerId: storeMeta?.ownerId || myMembership.owner_id,
          ownerEmail: storeMeta?.ownerEmail || '',
          role: myMembership.role || 'Xodim',
          isEmployeeStore: true
        };
        setUserStores([empStoreObj]);
        userStoresHydratedUserRef.current = currentUserId;
        try {
          localStorage.setItem(getUserStoresKey(currentUserId), JSON.stringify([empStoreObj]));
          localStorage.setItem(getActiveStoreKey(currentUserId), targetStoreId);
        } catch (e) {}
        selectedStoreIdRef.current = targetStoreId;
        setSelectedStoreId(targetStoreId);
      } catch (err) {
        console.warn('[StoreContext] Cloud stores restore xatosi:', err?.message || err);
      } finally {
        if (!cancelled) setStoresHydrated(true);
      }
    })();

    return () => { cancelled = true; };
  }, [currentUserId, currentUserEmail, isEmployee, authUser?.email, authUser?.isOfflineFallback, hasValidCloudJwtSession]);

  // 4. Faol xodimlar soni (do'kon egasi o'zi xodim hisoblanmaydi)
  const activeEmployees = useMemo(() => {
    return (employees || []).filter(e => e.status === 'Faol');
  }, [employees]);

  const userRole = useMemo(() => {
    if (isEmployee) {
      return currentEmpRecord?.role || authUser?.role || 'Xodim';
    }
    if (isOwner) {
      // 1. Yangi ochilgan yoki barcha xodimlarini o'chirgan akkaunt uchun: "Foydalanuvchi"
      // 2. Kamida 1 ta faol xodimi bo'lgan do'kon egasi uchun: "Do‘kon egasi"
      return activeEmployees.length > 0 ? "Do‘kon egasi" : "Foydalanuvchi";
    }
    return authUser?.role || "Foydalanuvchi";
  }, [isOwner, isEmployee, activeEmployees.length, currentEmpRecord, authUser]);

  isOwnerRef.current = isOwner;
  isEmployeeRef.current = isEmployee;
  userRoleRef.current = userRole;

  // Profil va tizimdagi rolni avtomatik va xavfsiz sinxronlash (Talab 1, 2, 5)
  useEffect(() => {
    if (!authUser?.id || !storesHydrated || cloudHydrationStatus === 'loading') return;

    const normalizeRole = (r) => (typeof r === 'string' ? r.trim().replace(/['`’‘]/g, '‘') : '');

    if (isEmployee) {
      if (currentEmpRecord || currentStore?.isEmployeeStore || currentStore?.role === 'Xodim') {
        const targetRole = currentEmpRecord?.role || 'Xodim';
        if (normalizeRole(authUser.role) !== normalizeRole(targetRole)) {
          updateUserRoleInSystem(authUser.id, targetRole);
          if (authUser.email) updateUserRoleInSystem(authUser.email, targetRole);
          if (updateUserProfile) {
            updateUserProfile({ role: targetRole }, { syncAuthMetadata: false });
          }
        }
      }
      return;
    }

    if (isOwner) {
      const targetRole = activeEmployees.length > 0 ? "Do‘kon egasi" : "Foydalanuvchi";
      if (normalizeRole(authUser.role) !== normalizeRole(targetRole)) {
        updateUserRoleInSystem(authUser.id, targetRole);
        if (authUser.email) updateUserRoleInSystem(authUser.email, targetRole);
        if (updateUserProfile) {
          updateUserProfile({ role: targetRole }, { syncAuthMetadata: false });
        }
      }
    }
  }, [authUser?.id, authUser?.email, authUser?.role, isOwner, isEmployee, activeEmployees.length, currentEmpRecord, currentStore?.isEmployeeStore, currentStore?.role, storesHydrated, cloudHydrationStatus, updateUserProfile]);

  // 5. OWNER — EMPLOYEE ACTIVE STORE REAL-TIME SYNCHRONIZATION
  const effectiveOwnerId = useMemo(() => {
    if (isOwner) return currentUserId;
    if (currentStore?.ownerId && String(currentStore.ownerId).trim() !== String(currentUserId).trim()) {
      return String(currentStore.ownerId).trim();
    }
    const empStore = userStores.find(s => (s.isEmployeeStore || s.role === 'Xodim') && s.ownerId);
    if (empStore?.ownerId) return String(empStore.ownerId).trim();
    try {
      const rawMsgs = localStorage.getItem('savatchi_mail_messages');
      if (rawMsgs) {
        const msgs = JSON.parse(rawMsgs);
        const myEmail = (currentUserEmail || '').toLowerCase();
        const accepted = msgs.find(m =>
          m.type === 'staff_invitation' &&
          m.status === 'Qabul qilindi' &&
          ((m.toUser?.id && String(m.toUser.id).trim() === String(currentUserId).trim()) ||
           (m.toUser?.email && m.toUser.email.toLowerCase() === myEmail))
        );
        if (accepted?.fromUser?.id) return String(accepted.fromUser.id).trim();
      }
    } catch (e) {}
    return null;
  }, [isOwner, currentUserId, currentStore?.ownerId, userStores, currentUserEmail]);

  // Do'kon egasi faol do'konni o'zgartirganda serverda va xotirada saqlash (Talab 1, 4)
  useEffect(() => {
    if (!currentUserId || !currentStore?.id || !isOwner) return;
    try {
      localStorage.setItem(`savatchi_owner_${currentUserId}_active_store`, currentStore.id);
    } catch (e) {}

    if (isSupabaseConfigured && supabase) {
      supabase
        .from('profiles')
        .update({ active_store_id: currentStore.id, updated_at: new Date().toISOString() })
        .eq('id', currentUserId)
        .then(({ error }) => {
          if (error) console.warn('[Supabase Sync] active_store_id update failed:', error.message);
        });
    }
  }, [currentStore?.id, currentUserId, isOwner]);

  // Xodimning ushbu egaga tegishli barcha do'konlarga kirish huquqini bekor qilish (faqat jamoa a'zoligi yopiladi; Auth/savdolar saqlanadi)
  const revokeEmployeeAccessForOwner = useCallback((removedOwnerId, removedStoreIds = []) => {
    if (!currentUserId || !removedOwnerId) return;
    if (String(currentUserId).trim() === String(removedOwnerId).trim()) return;

    const ownerStr = String(removedOwnerId).trim();
    const storeSet = new Set((Array.isArray(removedStoreIds) ? removedStoreIds : []).filter(Boolean));

    const droppedIds = userStores
      .filter(s => (s.isEmployeeStore || s.role === 'Xodim') && (String(s.ownerId || '').trim() === ownerStr || storeSet.has(s.id)))
      .map(s => s.id);
    const allDroppedIds = [...new Set([...droppedIds, ...storeSet])];

    const empSelf = {
      id: currentUserId,
      accountId: currentUserId,
      userId: currentUserId,
      email: currentUserEmail || ''
    };
    markEmployeeDeletedOwnerWide(ownerStr, allDroppedIds, empSelf);
    removeEmployeeFromOwnerLocalStores(ownerStr, allDroppedIds, empSelf);
    deactivateStoreEmployeeInvitations(currentStore?.id, empSelf, allDroppedIds, ownerStr);

    const remainingStores = userStores.filter(s => {
      if (!s.isEmployeeStore && s.role !== 'Xodim') return true;
      const matchesRemovedOwner =
        (s.ownerId && String(s.ownerId).trim() === ownerStr) ||
        allDroppedIds.includes(s.id);
      return !matchesRemovedOwner;
    });

    userStoresHydratedUserRef.current = currentUserId;
    setUserStores(remainingStores);
    try {
      localStorage.setItem(getUserStoresKey(currentUserId), JSON.stringify(remainingStores));
    } catch (e) {}

    const activeStillValid = selectedStoreId && remainingStores.some(s => s.id === selectedStoreId);
    if (!activeStillValid) {
      const nextStoreId = remainingStores[0]?.id || null;
      loadedStoreIdRef.current = null;
      hydratedScopeRef.current = null;
      pendingHydrationRef.current = null;
      salesHydratedScopeRef.current = null;
      salesPendingLoadRef.current = null;

      setProducts([]);
      setSales([]);
      setDebts([]);
      setOrders([]);
      setEmployees([]);
      setActivities([]);
      setRentals([]);
      setInstallments([]);
      setExpenses([]);
      setPromotions([]);
      setCustomCategories([]);

      selectedStoreIdRef.current = nextStoreId;
      setSelectedStoreId(nextStoreId);
      try {
        if (nextStoreId) {
          localStorage.setItem(getActiveStoreKey(currentUserId), nextStoreId);
        } else {
          localStorage.removeItem(getActiveStoreKey(currentUserId));
          localStorage.removeItem(ACTIVE_STORE_KEY);
        }
      } catch (e) {}
    }

    const stillWorksElsewhere = remainingStores.some(s => s.isEmployeeStore || s.role === 'Xodim');
    const ownsAnyStore = remainingStores.some(s => !s.isEmployeeStore && s.role !== 'Xodim');
    if (!stillWorksElsewhere && !ownsAnyStore) {
      updateUserRoleInSystem(currentUserId, 'Foydalanuvchi');
      if (currentUserEmail) updateUserRoleInSystem(currentUserEmail, 'Foydalanuvchi');
      if (updateUserProfile) {
        updateUserProfile({ role: 'Foydalanuvchi' }, { syncAuthMetadata: false });
      }
    }

    if (authUser) {
      getUserMailMessagesAsync(authUser).catch(() => {});
    }
  }, [currentUserId, currentUserEmail, userStores, selectedStoreId, currentStore?.id, authUser, updateUserProfile]);

  // Do'kon egasining jamoasini real-vaqtda sinxronlash (boshqa qurilmada xodim qabul qilsa yoki o'chirilsa)
  useEffect(() => {
    if (!isSupabaseConfigured || !supabase || !isOwner || !currentUserId || !isValidUUID(currentUserId) || authUser?.isOfflineFallback) return;

    const refreshOwnerTeam = () => {
      fetchOwnerEmployeesCloud(currentUserId).then(({ ok, employees: cloudEmps }) => {
        if (!ok || !currentStore?.id) return;
        const deletedList = getCombinedDeletedEmployees(currentStore.id, currentUserId);
        const cleanCloud = (cloudEmps || []).filter(ce => !isEmployeeInDeletedList(ce, deletedList));
        const sanitized = sanitizeStoreEmployees(cleanCloud, currentStore?.ownerId, currentStore?.ownerEmail);
        setEmployees(sanitized);
        saveStoreEmployeesToStorage(currentStore.id, sanitized, { silent: true });
      }).catch(() => {});
    };

    let active = true;
    let empChannel = null;
    hasValidCloudJwtSession().then((hasJwt) => {
      if (!active || !hasJwt) return;
      empChannel = supabase
        .channel(`owner_team_sync_${currentUserId}`)
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'store_employees',
            filter: `owner_id=eq.${currentUserId}`
          },
          () => {
            refreshOwnerTeam();
          }
        )
        .subscribe();
    }).catch(() => {});

    return () => {
      active = false;
      if (empChannel) {
        try { supabase.removeChannel(empChannel); } catch (e) {}
      }
    };
  }, [isOwner, currentUserId, authUser?.isOfflineFallback, hasValidCloudJwtSession, currentStore?.id, currentStore?.ownerId, currentStore?.ownerEmail]);

  // Barcha autentifikatsiya qilingan foydalanuvchilar uchun xodimlik takliflarini real-vaqtda sinxronlash
  useEffect(() => {
    if (!isSupabaseConfigured || !supabase || !currentUserId || !isValidUUID(currentUserId) || authUser?.isOfflineFallback) return;

    let active = true;
    let syncTimer = null;
    let invChannel = null;

    const scheduleMailSync = (forceSync = false) => {
      if (syncTimer) clearTimeout(syncTimer);
      syncTimer = setTimeout(async () => {
        if (!active || !authUserRef.current || authUserRef.current?.isOfflineFallback) return;
        const hasJwt = await hasValidCloudJwtSession();
        if (!active || !hasJwt) return;
        getUserMailMessagesAsync(authUserRef.current, { silent: false, force: forceSync }).catch(() => {});
      }, 150);
    };

    const handleWindowFocus = () => scheduleMailSync(false);

    hasValidCloudJwtSession().then((hasJwt) => {
      if (!active || !hasJwt) return;
      invChannel = supabase
        .channel(`user_invitations_sync_${currentUserId}`)
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'staff_invitations'
          },
          (payload) => {
            const newRow = payload.new && Object.keys(payload.new).length > 0 ? payload.new : null;
            const oldRow = payload.old && Object.keys(payload.old).length > 0 ? payload.old : null;
            const row = newRow || oldRow;
            if (!row) return;

            const normMe = (currentUserEmail || '').trim().toLowerCase();
            const isRelevant =
              (row.from_user_id && String(row.from_user_id) === String(currentUserId)) ||
              (row.to_user_id && String(row.to_user_id) === String(currentUserId)) ||
              (normMe && row.to_email && String(row.to_email).trim().toLowerCase() === normMe) ||
              payload.eventType === 'DELETE';

            if (!isRelevant) return;

            if (payload.eventType === 'DELETE' && row.id) {
              removeInvitationFromLocalStorage(row.id);
            } else if (newRow && newRow.id) {
              syncSingleInvitationRowToLocalStorage(newRow, { silent: false });
            }
            scheduleMailSync(true);
          }
        )
        .subscribe();
    }).catch(() => {});

    window.addEventListener('focus', handleWindowFocus);

    return () => {
      active = false;
      if (syncTimer) clearTimeout(syncTimer);
      window.removeEventListener('focus', handleWindowFocus);
      if (invChannel) {
        try { supabase.removeChannel(invChannel); } catch (e) {}
      }
    };
  }, [currentUserId, currentUserEmail, authUser?.isOfflineFallback, hasValidCloudJwtSession]);

  // Xodim akkauntida Do'kon egasining faol do'konini va ruxsatini real-vaqtda sinxronlash (Talab 1, 2, 3, 6, 7)
  useEffect(() => {
    if (!currentUserId || !isEmployee || !effectiveOwnerId) return;

    const verifyCloudMembershipNow = () => {
      if (!isSupabaseConfigured || !isValidUUID(currentUserId) || !isValidUUID(effectiveOwnerId) || authUser?.isOfflineFallback) return;
      hasValidCloudJwtSession().then((hasJwt) => {
        if (!hasJwt) return;
        verifyEmployeeMembershipCloud(currentUserId, currentUserEmail, effectiveOwnerId)
          .then(({ ok, isMember }) => {
            if (ok && !isMember) {
              revokeEmployeeAccessForOwner(effectiveOwnerId, currentStore?.id ? [currentStore.id] : []);
            }
          })
          .catch(() => {});
      }).catch(() => {});
    };

    // Sahifaga kirganda / do'kon yuklanganda a'zolikni serverdan tekshirish
    verifyCloudMembershipNow();

    const handleOwnerActiveStoreChange = (newStoreId, storeMeta = null) => {
      if (!newStoreId) return;
      if (newStoreId === selectedStoreId) return;

      const applyTargetStore = (finalStore) => {
        // QAT'IY XAVFSIZLIK: Begona Owner do'koniga aslo ruxsat berilmasin! (Talab 6)
        if (finalStore?.ownerId && String(finalStore.ownerId).trim() !== String(effectiveOwnerId).trim()) {
          console.warn('[Xavfsizlik] Begona do‘kon egasining do‘koniga ruxsat berilmadi!');
          return;
        }

        setUserStores(prev => {
          if (prev.some(s => s.id === newStoreId)) return prev;
          const updated = [...prev, finalStore];
          try {
            localStorage.setItem(getUserStoresKey(currentUserId), JSON.stringify(updated));
          } catch (e) {}
          return updated;
        });

        // 2. Yangi do'konga o'tishdan oldin kesh va ref'larni tozalash (Talab 7)
        loadedStoreIdRef.current = null;
        hydratedScopeRef.current = null;
        pendingHydrationRef.current = null;
        salesHydratedScopeRef.current = null;
        salesPendingLoadRef.current = null;

        // 3. Faol do'konni yangisiga almashtirish
        selectedStoreIdRef.current = newStoreId;
        setSelectedStoreId(newStoreId);
        try {
          localStorage.setItem(getActiveStoreKey(currentUserId), newStoreId);
        } catch (e) {}
      };

      // 1. Yangi do'konni userStores ichida qidirish
      let targetStore = userStores.find(s => s.id === newStoreId);
      if (targetStore) {
        applyTargetStore(targetStore);
        return;
      }

      // 2. Agar storeMeta mavjud bo'lsa (broadcast yoki mahalliy parametr)
      if (storeMeta && (storeMeta.id === newStoreId || !storeMeta.id)) {
        const constructedStore = {
          id: newStoreId,
          name: storeMeta.name || 'Savatchi Do‘koni',
          type: storeMeta.type || 'food',
          emoji: storeMeta.emoji || '🏪',
          ownerId: effectiveOwnerId,
          ownerEmail: storeMeta.ownerEmail || currentStore?.ownerEmail,
          role: 'Xodim',
          isEmployeeStore: true
        };
        applyTargetStore(constructedStore);
        return;
      }

      // 3. Multi-device: Supabase'dan do'kon metadatasini olish (Owner LocalStorage ga bog'lanmasdan)
      if (isSupabaseConfigured && supabase) {
        svcDB.stores.readEmployeeStore(newStoreId).then(dbStore => {
          const constructedStore = {
            id: newStoreId,
            name: dbStore?.name || storeMeta?.name || 'Savatchi Do‘koni',
            type: dbStore?.type || storeMeta?.type || 'food',
            emoji: dbStore?.emoji || storeMeta?.emoji || '🏪',
            ownerId: dbStore?.ownerId || effectiveOwnerId,
            ownerEmail: dbStore?.ownerEmail || storeMeta?.ownerEmail || currentStore?.ownerEmail,
            role: 'Xodim',
            isEmployeeStore: true
          };
          applyTargetStore(constructedStore);
        }).catch(() => {
          const fallbackStore = {
            id: newStoreId,
            name: storeMeta?.name || 'Savatchi Do‘koni',
            type: storeMeta?.type || 'food',
            emoji: storeMeta?.emoji || '🏪',
            ownerId: effectiveOwnerId,
            ownerEmail: storeMeta?.ownerEmail || currentStore?.ownerEmail,
            role: 'Xodim',
            isEmployeeStore: true
          };
          applyTargetStore(fallbackStore);
        });
      } else {
        const fallbackStore = {
          id: newStoreId,
          name: storeMeta?.name || 'Savatchi Do‘koni',
          type: storeMeta?.type || 'food',
          emoji: storeMeta?.emoji || '🏪',
          ownerId: effectiveOwnerId,
          ownerEmail: storeMeta?.ownerEmail || currentStore?.ownerEmail,
          role: 'Xodim',
          isEmployeeStore: true
        };
        applyTargetStore(fallbackStore);
      }
    };

    const matchesCurrentUserRemoval = (payload) => {
      if (!payload) return false;
      const matchesOwner = !payload.ownerId || String(payload.ownerId).trim() === String(effectiveOwnerId).trim();
      if (!matchesOwner) return false;
      const normMe = (currentUserEmail || '').trim().toLowerCase();
      const targetUid = payload.employeeUserId || payload.employeeId;
      const targetEmail = (payload.employeeEmail || '').trim().toLowerCase();
      return (
        (targetUid && String(targetUid).trim() === String(currentUserId).trim()) ||
        (normMe && targetEmail && normMe === targetEmail)
      );
    };

    // A. Serverdan joriy egasining faol do'konini olish (RPC + REST fallback)
    let empCloudActive = true;
    let cleanupSupabase = null;
    if (isSupabaseConfigured && supabase && !authUser?.isOfflineFallback && isValidUUID(currentUserId)) {
      hasValidCloudJwtSession().then((hasJwt) => {
        if (!empCloudActive || !hasJwt) return;

        supabase
          .rpc('get_owner_active_store', { owner_uuid: effectiveOwnerId })
          .then(({ data: rpcStoreId, error: rpcErr }) => {
            if (!empCloudActive) return;
            if (!rpcErr && rpcStoreId && rpcStoreId !== selectedStoreId) {
              handleOwnerActiveStoreChange(rpcStoreId);
            } else if (rpcErr) {
              // Fallback to direct profiles query if RPC fails
              supabase
                .from('profiles')
                .select('active_store_id')
                .eq('id', effectiveOwnerId)
                .single()
                .then(({ data, error }) => {
                  if (!empCloudActive) return;
                  if (!error && data?.active_store_id && data.active_store_id !== selectedStoreId) {
                    handleOwnerActiveStoreChange(data.active_store_id);
                  }
                });
            }
          })
          .catch(() => {});

        // B. Supabase Realtime (Postgres Changes on profiles table)
        const profileChannel = supabase
          .channel(`profiles_sync_${effectiveOwnerId}`)
          .on(
            'postgres_changes',
            {
              event: 'UPDATE',
              schema: 'public',
              table: 'profiles',
              filter: `id=eq.${effectiveOwnerId}`
            },
            (payload) => {
              const updatedActiveStore = payload.new?.active_store_id;
              if (updatedActiveStore) {
                handleOwnerActiveStoreChange(updatedActiveStore);
              }
            }
          )
          .subscribe();

        // C. Supabase Realtime (Broadcast event: active store switch & employee removal)
        const broadcastChannel = supabase
          .channel(`savatchi_owner_${effectiveOwnerId}`)
          .on('broadcast', { event: 'ACTIVE_STORE_CHANGED' }, ({ payload }) => {
            if (payload?.ownerId === effectiveOwnerId && payload?.storeId) {
              handleOwnerActiveStoreChange(payload.storeId, payload.store);
            }
          })
          .on('broadcast', { event: 'EMPLOYEE_REMOVED' }, ({ payload }) => {
            if (matchesCurrentUserRemoval(payload)) {
              revokeEmployeeAccessForOwner(effectiveOwnerId, payload.storeIds || []);
            }
          })
          .subscribe();

        // C2. Supabase Realtime (store_employees / invitations / own profile role changes)
        const empMembershipChannel = supabase
          .channel(`emp_access_guard_${currentUserId}`)
          .on(
            'postgres_changes',
            {
              event: 'DELETE',
              schema: 'public',
              table: 'store_employees'
            },
            (payload) => {
              const oldRow = payload.old || {};
              const normMe = (currentUserEmail || '').trim().toLowerCase();
              const isMe =
                (oldRow.user_id && String(oldRow.user_id) === String(currentUserId)) ||
                (normMe && oldRow.email && oldRow.email.trim().toLowerCase() === normMe);
              if (isMe && (!oldRow.owner_id || String(oldRow.owner_id) === String(effectiveOwnerId))) {
                verifyCloudMembershipNow();
              }
            }
          )
          .on(
            'postgres_changes',
            {
              event: 'UPDATE',
              schema: 'public',
              table: 'staff_invitations',
              filter: `to_user_id=eq.${currentUserId}`
            },
            (payload) => {
              if (payload.new?.status === 'Bekor qilindi' && payload.new?.from_user_id === effectiveOwnerId) {
                verifyCloudMembershipNow();
              }
            }
          )
          .on(
            'postgres_changes',
            {
              event: 'UPDATE',
              schema: 'public',
              table: 'profiles',
              filter: `id=eq.${currentUserId}`
            },
            (payload) => {
              if (payload.new?.role === 'Foydalanuvchi') {
                verifyCloudMembershipNow();
              }
            }
          )
          .subscribe();

        cleanupSupabase = () => {
          try {
            supabase.removeChannel(profileChannel);
            supabase.removeChannel(broadcastChannel);
            supabase.removeChannel(empMembershipChannel);
          } catch (e) {}
        };
      }).catch(() => {});
    }

    // D. Mahalliy BroadcastChannel tinglovchisi (brauzer tablariaro sinxronlash)
    let bc = null;
    if (typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined') {
      try {
        bc = new BroadcastChannel('savatchi_store_sync');
        bc.onmessage = (e) => {
          if (e.data?.type === 'OWNER_ACTIVE_STORE_CHANGED') {
            const { ownerId, storeId, store } = e.data;
            if (ownerId === effectiveOwnerId && storeId) {
              handleOwnerActiveStoreChange(storeId, store);
            }
          } else if (e.data?.type === 'OWNER_EMPLOYEE_REMOVED') {
            if (matchesCurrentUserRemoval(e.data)) {
              revokeEmployeeAccessForOwner(effectiveOwnerId, e.data.storeIds || []);
            }
          }
        };
      } catch (e) {}
    }

    // E. DOM CustomEvent va window focus tinglovchilari
    const handleLocalEvent = (evt) => {
      const { ownerId, storeId, store } = evt.detail || {};
      if (ownerId === effectiveOwnerId && storeId) {
        handleOwnerActiveStoreChange(storeId, store);
      }
    };
    const handleLocalRemovedEvent = (evt) => {
      if (matchesCurrentUserRemoval(evt.detail)) {
        revokeEmployeeAccessForOwner(effectiveOwnerId, evt.detail?.storeIds || []);
      }
    };
    window.addEventListener('savatchi_owner_active_store_changed', handleLocalEvent);
    window.addEventListener('savatchi_owner_employee_removed', handleLocalRemovedEvent);
    window.addEventListener('focus', verifyCloudMembershipNow);

    return () => {
      empCloudActive = false;
      if (cleanupSupabase) cleanupSupabase();
      if (bc) bc.close();
      window.removeEventListener('savatchi_owner_active_store_changed', handleLocalEvent);
      window.removeEventListener('savatchi_owner_employee_removed', handleLocalRemovedEvent);
      window.removeEventListener('focus', verifyCloudMembershipNow);
    };
  }, [currentUserId, currentUserEmail, isEmployee, effectiveOwnerId, selectedStoreId, userStores, currentStore?.id, authUser?.isOfflineFallback, hasValidCloudJwtSession, revokeEmployeeAccessForOwner]);

  return (
    <StoreContext.Provider
      value={{
        // Multi-Store & Store Type Global Context
        currentStore,
        storeType,
        selectedStoreId: currentStore.id,
        storeConfig,
        userStores,
        storeTypes: STORE_TYPES,
        storeTypeAdapter: getStoreTypeAdapter(storeType),
        switchStore,
        setStoreType,
        createNewStore,
        updateStoreName,
        isStoreType: (typeId) => storeType === typeId,
        storeCategories,
        addStoreCategory,
        deleteStoreCategory,
        getStoreProductFields: () => getStoreProductFields(storeType),
        getStoreCategories: () => getStoreCategories(storeType),
        getStoreUnits: () => getStoreUnits(storeType),
        getStoreNavMenus: () => getStoreNavMenus(storeType),
        getStoreStatsConfig: () => getStoreStatsConfig(storeType),
        getStoreInventoryConfig: () => getStoreInventoryConfig(storeType),
        getStoreSalesConfig: () => getStoreSalesConfig(storeType),
        getStoreOrdersConfig: () => getStoreOrdersConfig(storeType),

        // Isolated Data
        products,
        addProduct,
        updateProduct,
        adjustStock,
        deleteProduct,
        sales,
        addSale,
        cancelSale,
        debts,
        addDebt,
        payDebt,
        updateDebt,
        updateDebtAmount,
        deleteDebt,
        isDebtsAllowed: isDebtsSupportedStoreType(currentStore.type || storeConfig.id),
        isDebtsSupportedStoreType,
        orders,
        addOrder,
        updateOrderStatus,
        deleteOrder,
        cleanAndFixOrders,
        employees,
        addEmployee,
        deleteEmployee,
        updateEmployeeRole,
        activities,
        logActivity,
        isSyncing,
        lastSyncTime,
        syncNow,
        storesHydrated,
        cloudHydrationStatus,
        cloudErrors,
        pendingSyncCount,
        commitPendingDelete,
        searchTargetItem,
        setSearchTargetItem,

        // Rentals (Ijara)
        rentals,
        addRental,
        updateRentalStatus,
        addRentalPayment,
        deleteRental,
        isRentalAllowed: isRentalSupportedStoreType(currentStore.type || storeConfig.id),
        isRentalSupportedStoreType,

        // Muddatli to'lov (Installments)
        installments,
        addInstallmentContract,
        addInstallmentPayment,
        cancelInstallmentContract,
        restoreInstallmentContract,
        deleteInstallmentContract,
        isInstallmentAllowed: isInstallmentSupportedStoreType(currentStore.type || storeConfig.id),
        isInstallmentSupportedStoreType,
        installmentStats: calculateInstallmentStats(installments),

        // Qo'shimcha xarajatlar (Expenses)
        expenses,
        addExpense,
        updateExpense,
        deleteExpense,

        // Mahsulot bonus aksiyalari (Promotions)
        promotions,
        addPromotion,
        updatePromotion,
        deletePromotion,

        // Role & Permission Flags
        isOwner,
        isEmployee,
        isUnassigned,
        userRole,
        currentUserName,
        currentUserId,

        // 5 soniyalik bekor qilish mexanizmi uchun
        isItemPendingDelete,
        setItemPendingDelete,
        pendingDeleteIds,

        stats: {
          totalSalesAmount,
          totalDebtsAmount,
          totalDebts,
          activeDebtsCount: activeDebtsList.length,
          paidDebtsCount: paidDebtsList.length,
          totalInventoryCount,
          totalInventoryValue,
          pendingOrdersCount,
          deliveredOrdersCount,
          totalProductsCount: products.length
        }
      }}
    >
      {children}
    </StoreContext.Provider>
  );
};

export const useStore = () => {
  const context = useContext(StoreContext);
  if (!context) {
    throw new Error('useStore must be used within a StoreProvider');
  }
  return context;
};

export const useStoreType = () => {
  const {
    currentStore,
    storeType,
    selectedStoreId,
    storeConfig,
    userStores,
    storeTypes,
    storeTypeAdapter,
    switchStore,
    setStoreType,
    createNewStore,
    isStoreType,
    getStoreProductFields,
    getStoreCategories,
    getStoreUnits,
    getStoreNavMenus,
    getStoreStatsConfig,
    getStoreInventoryConfig,
    getStoreSalesConfig,
    getStoreOrdersConfig
  } = useStore();

  return {
    currentStore,
    storeType,
    selectedStoreId,
    storeConfig,
    userStores,
    storeTypes,
    storeTypeAdapter,
    switchStore,
    setStoreType,
    createNewStore,
    isStoreType,
    getStoreProductFields,
    getStoreCategories,
    getStoreUnits,
    getStoreNavMenus,
    getStoreStatsConfig,
    getStoreInventoryConfig,
    getStoreSalesConfig,
    getStoreOrdersConfig
  };
};
