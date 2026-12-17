// src/services/syncOutbox.js
// Savatchi — Persistent Offline-Safe Sync Outbox & Pending-Undo Storage Engine
// Maqsad:
// 1. Barcha cloud yozishlarni (create/update/delete/stock/status/payment) localStorage outbox ga yozish.
// 2. F5, sahifa yopilishi, PWA qayta ochilishi yoki tarmoq uzilishida kutilayotgan yozuvlarni yo'qotmaslik.
// 3. Idempotent birlashtirish (coalescing) va ketma-ket (FIFO) yuborish.
// 4. 5 soniyalik Undo Delete holatini pagehide da majburiy o'chirmasdan saqlash va F5 dan keyin tiklash.

const OUTBOX_PREFIX = 'savatchi_sync_outbox_';
const TOMBSTONE_PREFIX = 'savatchi_sync_tombstones_';
const PENDING_UNDO_PREFIX = 'savatchi_pending_undo_deletes_';

import { resolveProductStatus } from '../utils/stockThresholdUtils.js';
import { isGramUnit, applyGramUnitStockDelta } from '../utils/weightUtils.js';

const _listeners = new Set();

function getStorage() {
  try {
    if (typeof localStorage !== 'undefined' && localStorage) return localStorage;
  } catch (e) {}
  return null;
}

export function getOutboxStorageKey(userId) {
  return `${OUTBOX_PREFIX}${userId || 'guest'}`;
}

export function getTombstonesStorageKey(userId) {
  return `${TOMBSTONE_PREFIX}${userId || 'guest'}`;
}

export function getPendingUndoStorageKey(userId) {
  return `${PENDING_UNDO_PREFIX}${userId || 'guest'}`;
}

function safeClone(val) {
  if (val === undefined || val === null) return val;
  try {
    return JSON.parse(JSON.stringify(val));
  } catch (e) {
    return val;
  }
}

export function makeOpId() {
  return `op_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function emitOutboxChanged(userId) {
  for (const fn of _listeners) {
    try { fn(userId); } catch (e) {}
  }
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    try {
      window.dispatchEvent(new CustomEvent('savatchi_outbox_updated', {
        detail: { userId, timestamp: Date.now() }
      }));
    } catch (e) {}
  }
}

export function subscribeOutbox(fn) {
  if (typeof fn !== 'function') return () => {};
  _listeners.add(fn);
  return () => { _listeners.delete(fn); };
}

// ═══════════════════════════════════════════════════════════════════
// OUTBOX QUEUE (LOCALSTORAGE DURABILITY)
// ═══════════════════════════════════════════════════════════════════

export function readOutboxQueue(userId) {
  const ls = getStorage();
  if (!ls || !userId) return [];
  try {
    const raw = ls.getItem(getOutboxStorageKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

export function writeOutboxQueue(userId, ops) {
  const ls = getStorage();
  if (!ls || !userId) return;
  try {
    const clean = Array.isArray(ops) ? ops : [];
    if (clean.length === 0) {
      ls.removeItem(getOutboxStorageKey(userId));
    } else {
      ls.setItem(getOutboxStorageKey(userId), JSON.stringify(clean));
    }
    emitOutboxChanged(userId);
  } catch (e) {
    console.warn('[syncOutbox] Queue saqlashda xato:', e?.message);
  }
}

export function readTombstones(userId) {
  const ls = getStorage();
  if (!ls || !userId) return [];
  try {
    const raw = ls.getItem(getTombstonesStorageKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    // 24 soatdan eski tombstone larni tozalash
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    return parsed.filter(t => t && (Number(t.deletedAt) || 0) >= cutoff);
  } catch (e) {
    return [];
  }
}

function writeTombstones(userId, list) {
  const ls = getStorage();
  if (!ls || !userId) return;
  try {
    const clean = Array.isArray(list) ? list : [];
    if (clean.length === 0) {
      ls.removeItem(getTombstonesStorageKey(userId));
    } else {
      ls.setItem(getTombstonesStorageKey(userId), JSON.stringify(clean));
    }
  } catch (e) {}
}

export function addTombstone(userId, storeId, entity, recordId) {
  if (!userId || !storeId || !entity || !recordId) return;
  const list = readTombstones(userId).filter(
    t => !(t.storeId === storeId && t.entity === entity && String(t.recordId) === String(recordId))
  );
  list.push({ storeId, entity, recordId: String(recordId), deletedAt: Date.now() });
  writeTombstones(userId, list);
}

export function removeTombstone(userId, storeId, entity, recordId) {
  if (!userId || !storeId || !entity || !recordId) return;
  const prev = readTombstones(userId);
  const next = prev.filter(
    t => !(t.storeId === storeId && t.entity === entity && String(t.recordId) === String(recordId))
  );
  if (next.length !== prev.length) {
    writeTombstones(userId, next);
  }
}

export function getPendingTombstoneIds(userId, storeId, entity) {
  const set = new Set();
  const queue = readOutboxQueue(userId);
  for (const op of queue) {
    if (op.storeId === storeId && op.entity === entity && op.action === 'delete' && op.recordId && !op.terminalError) {
      set.add(String(op.recordId));
    }
  }
  const stones = readTombstones(userId);
  for (const t of stones) {
    if (t.storeId === storeId && t.entity === entity && t.recordId) {
      set.add(String(t.recordId));
    }
  }
  return set;
}

/**
 * Outbox ga yangi operatsiya qo'shadi (bir xil yozuv uchun idempotent birlashtirish bilan).
 */
export function enqueueOutboxOp({
  userId,
  storeId,
  entity,
  action,
  recordId,
  payload,
  updatedAt = new Date().toISOString(),
  opId = makeOpId(),
  coalesce = true
}) {
  if (!userId || !storeId || !entity || !action) return null;

  const strRecordId = recordId !== undefined && recordId !== null ? String(recordId) : '';
  const nowIso = updatedAt || new Date().toISOString();
  const nextOp = {
    opId,
    userId,
    storeId,
    entity,
    action,
    recordId: strRecordId,
    payload: safeClone(payload),
    updatedAt: nowIso,
    createdAt: new Date().toISOString(),
    attempts: 0,
    lastError: null,
    terminalError: false
  };

  let queue = readOutboxQueue(userId);

  if (action === 'delete' && strRecordId) {
    // O'chirilgan yozuv uchun oldingi upsert/update larni bekor qilish (re-create bo'lmasligi uchun)
    queue = queue.filter(op => !(
      op.storeId === storeId &&
      op.entity === entity &&
      String(op.recordId) === strRecordId
    ));
    addTombstone(userId, storeId, entity, strRecordId);
  } else if (action === 'upsert' && strRecordId) {
    removeTombstone(userId, storeId, entity, strRecordId);
    if (coalesce) {
      // Oldingi upsert ni eng yangisi bilan almashtiramiz; lekin to'lovlar, bekor/tiklash
      // va mahsulot updateStock (delta) amallarini alohida FIFO da saqlab qolamiz.
      let preservedStockUpdates = null;
      let hasQueuedCreateUpsert = false;
      let preservedStockDelta = 0;
      let hasPreservedStockDelta = false;
      let preservedStockDeltaGrams = 0;
      let hasPreservedStockDeltaGrams = false;
      queue = queue.filter(op => {
        const sameTarget = op.storeId === storeId && op.entity === entity && String(op.recordId) === strRecordId;
        if (!sameTarget) return true;
        if (op.action === 'upsert') {
          if (op.payload?.isCreate) hasQueuedCreateUpsert = true;
          if (op.payload?.stockUpdates && !nextOp.payload?.stockUpdates) {
            preservedStockUpdates = op.payload.stockUpdates;
          }
          if (
            op.payload?.stockDelta !== undefined &&
            op.payload?.stockDelta !== null &&
            Number.isFinite(Number(op.payload.stockDelta))
          ) {
            preservedStockDelta = Number((preservedStockDelta + Number(op.payload.stockDelta)).toFixed(6));
            hasPreservedStockDelta = true;
          }
          if (
            op.payload?.stockDeltaGrams !== undefined &&
            op.payload?.stockDeltaGrams !== null &&
            Number.isFinite(Number(op.payload.stockDeltaGrams))
          ) {
            preservedStockDeltaGrams = Math.round((preservedStockDeltaGrams + Number(op.payload.stockDeltaGrams)) * 1000) / 1000;
            hasPreservedStockDeltaGrams = true;
          }
        }
        return (
          op.action === 'addPayment' ||
          op.action === 'cancel' ||
          op.action === 'restore' ||
          (entity === 'products' && op.action === 'updateStock' && !op.terminalError)
        );
      });
      if (nextOp.payload && typeof nextOp.payload === 'object') {
        if (preservedStockUpdates) {
          nextOp.payload.stockUpdates = preservedStockUpdates;
        }
        if (hasQueuedCreateUpsert) {
          // Mahsulot hali serverda yaratilmagan -> upsert to'liq CREATE bo'lib qolishi shart
          nextOp.payload.isCreate = true;
          nextOp.payload.preserveServerStock = false;
          delete nextOp.payload.stockDelta;
          delete nextOp.payload.stockDeltaGrams;
        } else {
          if (hasPreservedStockDelta) {
            const ownDelta = (
              nextOp.payload.stockDelta !== undefined &&
              nextOp.payload.stockDelta !== null &&
              Number.isFinite(Number(nextOp.payload.stockDelta))
            ) ? Number(nextOp.payload.stockDelta) : 0;
            const totalDelta = Number((preservedStockDelta + ownDelta).toFixed(6));
            if (totalDelta !== 0) {
              nextOp.payload.stockDelta = totalDelta;
            } else {
              delete nextOp.payload.stockDelta;
            }
          }
          if (hasPreservedStockDeltaGrams) {
            const ownDeltaGrams = (
              nextOp.payload.stockDeltaGrams !== undefined &&
              nextOp.payload.stockDeltaGrams !== null &&
              Number.isFinite(Number(nextOp.payload.stockDeltaGrams))
            ) ? Number(nextOp.payload.stockDeltaGrams) : 0;
            const totalDeltaGrams = Math.round((preservedStockDeltaGrams + ownDeltaGrams) * 1000) / 1000;
            if (totalDeltaGrams !== 0) {
              nextOp.payload.stockDeltaGrams = totalDeltaGrams;
            } else {
              delete nextOp.payload.stockDeltaGrams;
            }
          }
        }
      }
    }
  } else if ((action === 'updateStock' || action === 'updateStatus' || action === 'updateRole') && strRecordId && coalesce) {
    const hasExplicitDelta =
      action === 'updateStock' &&
      nextOp.payload?.delta !== undefined &&
      nextOp.payload?.delta !== null &&
      Number.isFinite(Number(nextOp.payload.delta));

    // Agar navbatda allaqachon to'liq upsert bo'lsa, faqat preserveServerStock/delta bo'lmagan oddiy holatda birlashtiramiz.
    // Eksplitsit delta va preserveServerStock holatlarida esa stock delta alohida RPC da bajarilishi uchun navbatda saqlanadi.
    const existingUpsertIdx = queue.findIndex(op =>
      op.storeId === storeId &&
      op.entity === entity &&
      String(op.recordId) === strRecordId &&
      op.action === 'upsert' &&
      !op.terminalError
    );
    const shouldFoldIntoExistingUpsert =
      existingUpsertIdx !== -1 &&
      !(action === 'updateStock' && (hasExplicitDelta || queue[existingUpsertIdx]?.payload?.preserveServerStock === true || queue[existingUpsertIdx]?.payload?.isCreate === true));

    if (shouldFoldIntoExistingUpsert) {
      const target = queue[existingUpsertIdx];
      const patch = {};
      if (action === 'updateStock' && nextOp.payload?.newStock !== undefined) {
        const existingRec = (target.payload?.record && typeof target.payload.record === 'object')
          ? target.payload.record
          : (target.payload && typeof target.payload === 'object' ? target.payload : {});
        patch.stock = Math.max(0, Number(nextOp.payload.newStock));
        patch.status = nextOp.payload?.status || resolveProductStatus({ ...existingRec, stock: patch.stock }, existingRec.storeType || nextOp.payload?.storeType);
      }
      if (action === 'updateStatus' && nextOp.payload?.status !== undefined) {
        patch.status = nextOp.payload.status;
        if (nextOp.payload.returnedDate !== undefined) patch.returnedDate = nextOp.payload.returnedDate;
      }
      if (target.payload?.record && typeof target.payload.record === 'object') {
        target.payload.record = { ...target.payload.record, ...patch, updatedAt: nowIso };
      } else if (target.payload && typeof target.payload === 'object') {
        target.payload = { ...target.payload, ...patch, updatedAt: nowIso };
      }
      target.updatedAt = nowIso;
      queue[existingUpsertIdx] = target;
      writeOutboxQueue(userId, queue);
      return target;
    }

    // Aks holda eski bir xil partial op ni almashtirish (updateStock delta larini bir-biriga qo'shib saqlash)
    if (action === 'updateStock') {
      let accumulatedDelta = (nextOp.payload?.delta !== undefined && nextOp.payload?.delta !== null && Number.isFinite(Number(nextOp.payload.delta)))
        ? Number(nextOp.payload.delta)
        : null;
      let accumulatedDeltaGrams = (nextOp.payload?.deltaGrams !== undefined && nextOp.payload?.deltaGrams !== null && Number.isFinite(Number(nextOp.payload.deltaGrams)))
        ? Number(nextOp.payload.deltaGrams)
        : null;
      queue = queue.filter(op => {
        const isSameStockOp =
          op.storeId === storeId &&
          op.entity === entity &&
          String(op.recordId) === strRecordId &&
          op.action === 'updateStock' &&
          !op.terminalError;
        if (isSameStockOp && accumulatedDelta !== null && op.payload?.delta !== undefined && op.payload?.delta !== null && Number.isFinite(Number(op.payload.delta))) {
          accumulatedDelta = Number((accumulatedDelta + Number(op.payload.delta)).toFixed(6));
        }
        if (isSameStockOp && accumulatedDeltaGrams !== null && op.payload?.deltaGrams !== undefined && op.payload?.deltaGrams !== null && Number.isFinite(Number(op.payload.deltaGrams))) {
          accumulatedDeltaGrams = Math.round((accumulatedDeltaGrams + Number(op.payload.deltaGrams)) * 1000) / 1000;
        }
        return !isSameStockOp;
      });
      if (accumulatedDelta !== null && nextOp.payload && typeof nextOp.payload === 'object') {
        nextOp.payload.delta = accumulatedDelta;
      }
      if (accumulatedDeltaGrams !== null && nextOp.payload && typeof nextOp.payload === 'object') {
        nextOp.payload.deltaGrams = accumulatedDeltaGrams;
      }
    } else {
      queue = queue.filter(op => !(
        op.storeId === storeId &&
        op.entity === entity &&
        String(op.recordId) === strRecordId &&
        op.action === action &&
        !op.terminalError
      ));
    }
  } else if (action === 'cancel' || action === 'restore' || action === 'addPayment') {
    removeTombstone(userId, storeId, entity, strRecordId);
    // Har bir to'lov yoki holat o'zgarishi alohida FIFO operatsiya sifatida ketadi (coalesce = false)
  }

  queue.push(nextOp);
  writeOutboxQueue(userId, queue);
  return nextOp;
}

export function removeOutboxOp(userId, opId) {
  if (!userId || !opId) return [];
  const prev = readOutboxQueue(userId);
  const next = prev.filter(op => op.opId !== opId);
  if (next.length !== prev.length) {
    writeOutboxQueue(userId, next);
  }
  return next;
}

export function markOutboxOpAttempt(userId, opId, errorMessage, terminalError = false) {
  if (!userId || !opId) return;
  const queue = readOutboxQueue(userId);
  let changed = false;
  const next = queue.map(op => {
    if (op.opId !== opId) return op;
    changed = true;
    return {
      ...op,
      attempts: (Number(op.attempts) || 0) + 1,
      lastError: errorMessage ? String(errorMessage) : 'Cloud sync error',
      terminalError: Boolean(terminalError),
      lastAttemptAt: new Date().toISOString()
    };
  });
  if (changed) writeOutboxQueue(userId, next);
}

export function isRetryableCloudError(err) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  if (!err) return true;
  const msg = String(err.message || err.error_description || err || '').toLowerCase();
  const code = String(err.code || err.status || '').toLowerCase();

  // Tarmoq / vaqtinchalik server xatolari -> Qayta urinish shart
  if (
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network request failed') ||
    msg.includes('load failed') ||
    msg.includes('fetcherror') ||
    msg.includes('timeout') ||
    msg.includes('timed out') ||
    msg.includes('econnrefused') ||
    msg.includes('enotfound') ||
    msg.includes('offline') ||
    msg.includes('abort') ||
    code === '0' ||
    code === '502' ||
    code === '503' ||
    code === '504' ||
    code === '429'
  ) {
    return true;
  }

  // Sessiya / JWT yo'qligi -> qayta kirish yoki token yangilanishi bilan yuborilishi uchun saqlab qolamiz
  if (
    msg.includes('jwt') ||
    msg.includes('auth session') ||
    msg.includes('not authenticated') ||
    code === 'pgrst301' ||
    code === '401'
  ) {
    return true;
  }

  // SQL cheklov / RLS rad etish / schema mismatch / migration_required -> terminal (cheksiz qayta urinmasin, foydalanuvchiga bildirilsin)
  if (
    err?.migrationRequired === true ||
    code === 'migration_required' ||
    code === 'pgrst205' ||
    code === 'pgrst204' ||
    code === '42501' ||
    code === '42p01' ||
    code === '23505' ||
    code === '23503' ||
    code === '23514' ||
    code === '22p02' ||
    code === '42703' ||
    msg.includes('row-level security') ||
    msg.includes('permission denied') ||
    msg.includes('boshqa egaga tegishli') ||
    msg.includes('schema cache') ||
    msg.includes('does not exist') ||
    msg.includes('migratsiya')
  ) {
    return false;
  }

  return true;
}

export function getPendingOutboxCount(userId, storeId = null) {
  const queue = readOutboxQueue(userId);
  return queue.filter(op => !op.terminalError && (!storeId || op.storeId === storeId)).length;
}

const STOCK_MUTATING_ENTITIES = new Set(['sales', 'rentals', 'installments']);

function applyProductStockDeltaEntry(base, entry, fallbackUpdatedAt) {
  if (!base || !entry) return base;
  const hasDelta = entry.delta !== undefined && entry.delta !== null && Number.isFinite(Number(entry.delta));
  const hasDeltaGrams = entry.deltaGrams !== undefined && entry.deltaGrams !== null && Number.isFinite(Number(entry.deltaGrams));
  const isGramBase = isGramUnit(base.unit);
  const gramOverlay = (isGramBase && hasDeltaGrams)
    ? applyGramUnitStockDelta(base, Number(entry.deltaGrams))
    : null;
  const newStock = gramOverlay
    ? gramOverlay.newStock
    : (hasDelta
        ? Math.max(0, Number(((Number(base.stock) || 0) + Number(entry.delta)).toFixed(6)))
        : (entry.newStock !== undefined && entry.newStock !== null && Number.isFinite(Number(entry.newStock))
            ? Math.max(0, Number(entry.newStock))
            : Math.max(0, Number(base.stock ?? 0))));
  const nextGramsPatch = gramOverlay
    ? { stockGrams: gramOverlay.newGrams }
    : (isGramBase && entry.newStockGrams !== undefined && entry.newStockGrams !== null && Number.isFinite(Number(entry.newStockGrams))
        ? { stockGrams: Number(entry.newStockGrams) }
        : {});
  const effectiveType = base.storeType || entry.storeType;
  return {
    ...base,
    stock: newStock,
    ...nextGramsPatch,
    status: resolveProductStatus({ ...base, stock: newStock }, effectiveType) || entry.status || base.status,
    updatedAt: fallbackUpdatedAt || base.updatedAt
  };
}

export function hasPendingStockChangeForProduct(userId, storeId, productId) {
  if (!userId || !storeId || !productId) {
    return { hasStockChange: false, hasMetadataUpsert: false };
  }
  const pid = String(productId);
  const queue = readOutboxQueue(userId).filter(op => op.storeId === storeId && !op.terminalError);
  let hasStockChange = false;
  let hasMetadataUpsert = false;

  for (const op of queue) {
    if (op.entity === 'products' && String(op.recordId) === pid) {
      if (op.action === 'updateStock') hasStockChange = true;
      if (op.action === 'upsert') {
        hasMetadataUpsert = true;
        if (Number(op.payload?.stockDelta || 0) !== 0 || Number(op.payload?.stockDeltaGrams || 0) !== 0) {
          hasStockChange = true;
        }
      }
    } else if (STOCK_MUTATING_ENTITIES.has(op.entity) && Array.isArray(op.payload?.stockUpdates)) {
      if (op.payload.stockUpdates.some(u => u && String(u.id) === pid)) {
        hasStockChange = true;
      }
    }
  }
  return { hasStockChange, hasMetadataUpsert };
}

/**
 * Cloud'dan kelgan massiv bilan mahalliy Outboxdagi hali tasdiqlanmagan yozuvlarni birlashtiradi:
 * - Boshqa qurilmada o'chirilgan va bizning outboxda yo'q yozuvlarni to'g'ri olib tashlaydi.
 * - Biz hali cloud ga yubora olmagan create/update/delete va sales/rentals/installments stockUpdates larini SAQLAB qoladi.
 * - `options.source === 'local'` bo'lganda lokal kesh allaqachon optimistik o'zgartirilgani uchun delta lar qayta ayirilmaydi.
 */
export function reconcileEntityWithCloud(userId, storeId, entity, cloudList, existingLocalList = [], options = {}) {
  const safeCloud = Array.isArray(cloudList) ? cloudList : [];
  if (!userId || !storeId) return safeCloud;

  const isLocalCacheSource = options?.source === 'local';
  const storeQueue = readOutboxQueue(userId).filter(
    op => op.storeId === storeId && !op.terminalError
  );
  const tombstones = getPendingTombstoneIds(userId, storeId, entity);
  const localById = new Map(
    (Array.isArray(existingLocalList) ? existingLocalList : []).map(item => [String(item.id), item])
  );

  // Cloud ro'yxatidan tombstone / kutilayotgan delete larni chiqarib tashlash (F5 da qaytib chiqmasligi uchun)
  const mergedMap = new Map();
  for (const row of safeCloud) {
    if (!row || !row.id) continue;
    const rid = String(row.id);
    if (tombstones.has(rid)) continue;
    mergedMap.set(rid, row);
  }

  const seenStockOpKeys = new Set();

  // Hali cloud ga yuborilmagan local o'zgarishlarni FIFO tartibida ustiga qo'llash
  for (const op of storeQueue) {
    if (entity === 'products' && !isLocalCacheSource && STOCK_MUTATING_ENTITIES.has(op.entity)) {
      const updates = Array.isArray(op.payload?.stockUpdates) ? op.payload.stockUpdates : [];
      for (const u of updates) {
        if (!u || !u.id) continue;
        const pid = String(u.id);
        const dedupeKey = u.opId ? String(u.opId) : `${op.opId}:${pid}:${op.action}`;
        if (seenStockOpKeys.has(dedupeKey)) continue;
        seenStockOpKeys.add(dedupeKey);

        const base = mergedMap.get(pid) || localById.get(pid);
        if (base) {
          mergedMap.set(pid, applyProductStockDeltaEntry(base, u, op.updatedAt));
        }
      }
      continue;
    }

    if (op.entity !== entity) continue;

    if (op.action === 'delete') {
      mergedMap.delete(op.recordId);
      continue;
    }
    if (op.action === 'upsert' || op.action === 'insert') {
      const rec = op.payload?.record || op.payload;
      if (rec && rec.id) {
        const rid = String(rec.id);
        if (op.entity === 'products' && op.payload?.preserveServerStock === true) {
          const base = mergedMap.get(rid) || localById.get(rid);
          if (base) {
            const hasStockDelta =
              op.payload?.stockDelta !== undefined &&
              op.payload?.stockDelta !== null &&
              Number.isFinite(Number(op.payload.stockDelta));
            const hasStockDeltaGrams =
              op.payload?.stockDeltaGrams !== undefined &&
              op.payload?.stockDeltaGrams !== null &&
              Number.isFinite(Number(op.payload.stockDeltaGrams));
            const isGramBase = isGramUnit(rec.unit || base.unit);
            const dedupeKey = `${op.opId}:${rid}:upsert_delta`;
            const shouldApplyDelta = !isLocalCacheSource && !seenStockOpKeys.has(dedupeKey);
            if (shouldApplyDelta) seenStockOpKeys.add(dedupeKey);

            const gramOverlay = (shouldApplyDelta && isGramBase && hasStockDeltaGrams)
              ? applyGramUnitStockDelta({ ...base, unitWeightGrams: rec.unitWeightGrams ?? base.unitWeightGrams }, Number(op.payload.stockDeltaGrams))
              : null;
            const preservedStock = gramOverlay
              ? gramOverlay.newStock
              : (shouldApplyDelta && hasStockDelta
                  ? Math.max(0, Number(((Number(base.stock) || 0) + Number(op.payload.stockDelta)).toFixed(6)))
                  : base.stock);
            const effectiveType = rec.storeType || base.storeType;
            const nextProd = {
              ...rec,
              stock: preservedStock,
              status: resolveProductStatus({ ...rec, stock: preservedStock }, effectiveType)
            };
            if (gramOverlay) {
              nextProd.stockGrams = gramOverlay.newGrams;
            } else if (isGramBase && base.stockGrams !== undefined) {
              nextProd.stockGrams = base.stockGrams;
            } else {
              delete nextProd.stockGrams;
            }
            mergedMap.set(rid, nextProd);
            continue;
          }
        }
        mergedMap.set(rid, rec);
      }
      continue;
    }
    if (op.action === 'updateStock' && op.recordId) {
      if (isLocalCacheSource) continue;
      const pid = String(op.recordId);
      const dedupeKey = `${op.opId}:${pid}:updateStock`;
      if (seenStockOpKeys.has(dedupeKey)) continue;
      seenStockOpKeys.add(dedupeKey);

      const base = mergedMap.get(pid) || localById.get(pid);
      if (base) {
        mergedMap.set(pid, applyProductStockDeltaEntry(base, op.payload, op.updatedAt));
      }
      continue;
    }
    if (op.action === 'updateStatus' && op.recordId) {
      const base = mergedMap.get(op.recordId) || localById.get(op.recordId);
      if (base) {
        mergedMap.set(op.recordId, {
          ...base,
          status: op.payload?.status || base.status,
          ...(op.payload?.returnedDate ? { returnedDate: op.payload.returnedDate } : {}),
          updatedAt: op.updatedAt || base.updatedAt
        });
      }
      continue;
    }
    if ((op.action === 'addPayment' || op.action === 'cancel' || op.action === 'restore') && op.recordId) {
      const rec = op.payload?.updatedContract || op.payload?.updatedDebt || op.payload?.updatedRental || localById.get(op.recordId);
      if (rec && rec.id) {
        mergedMap.set(String(rec.id), rec);
      }
    }
  }

  return Array.from(mergedMap.values());
}

// ═══════════════════════════════════════════════════════════════════
// PENDING UNDO DELETES (5 SONIYALIK BEKOR QILISH — F5 / PWA SAFE)
// ═══════════════════════════════════════════════════════════════════

export function readPendingUndoDeletes(userId) {
  const ls = getStorage();
  if (!ls || !userId) return [];
  try {
    const raw = ls.getItem(getPendingUndoStorageKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

export function writePendingUndoDeletes(userId, list) {
  const ls = getStorage();
  if (!ls || !userId) return;
  try {
    const clean = Array.isArray(list) ? list : [];
    if (clean.length === 0) {
      ls.removeItem(getPendingUndoStorageKey(userId));
    } else {
      ls.setItem(getPendingUndoStorageKey(userId), JSON.stringify(clean));
    }
  } catch (e) {}
}

export function savePendingUndoDelete(userId, entry) {
  if (!userId || !entry || !entry.undoId) return;
  const prev = readPendingUndoDeletes(userId).filter(x => x.undoId !== entry.undoId && x.itemId !== entry.itemId);
  prev.push(safeClone(entry));
  writePendingUndoDeletes(userId, prev);
}

export function updatePendingUndoDelete(userId, undoId, patch) {
  if (!userId || !undoId) return;
  const prev = readPendingUndoDeletes(userId);
  let changed = false;
  const next = prev.map(x => {
    if (x.undoId !== undoId) return x;
    changed = true;
    return { ...x, ...patch };
  });
  if (changed) writePendingUndoDeletes(userId, next);
}

export function removePendingUndoDelete(userId, undoId) {
  if (!userId || !undoId) return;
  const prev = readPendingUndoDeletes(userId);
  const next = prev.filter(x => x.undoId !== undoId && x.itemId !== undoId);
  if (next.length !== prev.length) {
    writePendingUndoDeletes(userId, next);
  }
}

export function isInsufficientStockCloudError(err) {
  const code = String(err?.code || '');
  const msg = String(err?.message || err || '').toLowerCase();
  return (
    code === '23514' ||
    msg.includes('omborda yetarli') ||
    msg.includes('yetarli qoldiq') ||
    msg.includes('yetarli emas') ||
    msg.includes('insufficient stock') ||
    msg.includes('stock_nonnegative') ||
    msg.includes('check constraint')
  );
}

export function rollbackRejectedSaleState(saleRecord, currentSales, currentProducts) {
  const nextSales = Array.isArray(currentSales)
    ? currentSales.filter(s => String(s.id) !== String(saleRecord?.id))
    : [];
  const nextProducts = Array.isArray(currentProducts) ? [...currentProducts] : [];
  if (!saleRecord || saleRecord.skipStockDeduction) {
    return { nextSales, nextProducts };
  }

  const itemsList = Array.isArray(saleRecord.items) && saleRecord.items.length > 0
    ? saleRecord.items
    : (saleRecord.productId ? [{
        productId: saleRecord.productId,
        qty: Number(saleRecord.exactQty ?? saleRecord.qty) || 0,
        isGramUnitSale: saleRecord.isGramUnitSale === true,
        soldGrams: saleRecord.soldGrams
      }] : []);

  const restoreMap = new Map();
  for (const it of itemsList) {
    const pid = it?.productId;
    if (!pid) continue;
    const prev = restoreMap.get(pid) || { qty: 0, grams: 0, isGram: false };
    const q = Number(it.exactQty ?? it.qty) || 0;
    const g = Number(it.soldGrams) || 0;
    restoreMap.set(pid, {
      qty: prev.qty + q,
      grams: prev.grams + g,
      isGram: prev.isGram || it.isGramUnitSale === true || g > 0
    });
  }

  const updatedProducts = nextProducts.map(p => {
    const restore = restoreMap.get(p.id);
    if (!restore) return p;
    const oldStock = Number(p.stock) || 0;
    if (restore.isGram && restore.grams > 0) {
      const unitW = Number(p.unitWeightGrams) > 0 ? Number(p.unitWeightGrams) : 1000;
      const baseGrams = (p.stockGrams !== undefined && p.stockGrams !== null && Number.isFinite(Number(p.stockGrams)))
        ? Number(p.stockGrams)
        : Math.round(oldStock * unitW * 1000) / 1000;
      const nextGrams = Math.max(0, Math.round((baseGrams + restore.grams) * 1000) / 1000);
      const nextStock = Math.round((nextGrams / unitW) * 1000000) / 1000000;
      return { ...p, stock: nextStock, stockGrams: nextGrams };
    }
    const nextStock = Math.max(0, Math.round((oldStock + restore.qty) * 1000) / 1000);
    return { ...p, stock: nextStock };
  });

  return { nextSales, nextProducts: updatedProducts };
}

export default {
  getOutboxStorageKey,
  getTombstonesStorageKey,
  getPendingUndoStorageKey,
  makeOpId,
  subscribeOutbox,
  readOutboxQueue,
  writeOutboxQueue,
  readTombstones,
  addTombstone,
  removeTombstone,
  getPendingTombstoneIds,
  enqueueOutboxOp,
  removeOutboxOp,
  markOutboxOpAttempt,
  isRetryableCloudError,
  isInsufficientStockCloudError,
  rollbackRejectedSaleState,
  getPendingOutboxCount,
  reconcileEntityWithCloud,
  readPendingUndoDeletes,
  writePendingUndoDeletes,
  savePendingUndoDelete,
  updatePendingUndoDelete,
  removePendingUndoDelete
};
