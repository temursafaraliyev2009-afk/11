// src/utils/cloudErrorUtils.js
// Savatchi — Yagona sof bulut/tarmoq xatosi klassifikatori va reconnect boshqaruvchisi.
// Hech qanday React, Supabase yoki yuqori qatlam modulini import qilmaydi (0 circular dependency).

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const TRANSIENT_HTTP_STATUSES = new Set([
  '408', '429', '502', '503', '504', '520', '521', '522', '523', '524'
]);

const TERMINAL_HTTP_STATUSES = new Set([
  '400', '401', '402', '403', '404', '405', '406', '409', '410', '412', '413', '415', '422'
]);

const TRANSIENT_NETWORK_CODES = new Set([
  'offline',
  'etimedout',
  'econnrefused',
  'econnreset',
  'enotfound',
  'enetunreach',
  'ehostunreach',
  'eai_again',
  'epipe',
  'fetch_error',
  'und_err_connect_timeout',
  'und_err_headers_timeout',
  'und_err_body_timeout',
  'und_err_socket',
  'pgrst000',
  'pgrst001',
  'pgrst002',
  'pgrst003'
]);

const TERMINAL_PG_AND_PGRST_CODES = new Set([
  'migration_required',
  '42501',
  '42p01',
  '42703',
  '42883',
  'p0001',
  'p0002',
  '23502',
  '23503',
  '23505',
  '23514',
  '22p02',
  'pgrst116',
  'pgrst200',
  'pgrst202',
  'pgrst204',
  'pgrst205'
]);

function extractStatusString(err) {
  if (!err || typeof err !== 'object') return '';
  const raw = err.status ?? err.statusCode;
  if (raw === undefined || raw === null || raw === '') return '';
  return String(raw).trim();
}

function extractCodeString(err) {
  if (!err || typeof err !== 'object') return '';
  const raw = err.code ?? err.cause?.code;
  if (raw === undefined || raw === null || raw === '') return '';
  return String(raw).trim().toLowerCase();
}

function isExplicitTimeoutError(err, nameLower, codeLower, statusStr, msgLower) {
  if (err && typeof err === 'object' && err.isTimeout === true) return true;
  if (nameLower === 'timeouterror') return true;
  if (statusStr === '408') return true;
  if (
    codeLower === 'etimedout' ||
    codeLower === 'und_err_connect_timeout' ||
    codeLower === 'und_err_headers_timeout' ||
    codeLower === 'und_err_body_timeout'
  ) {
    return true;
  }
  return (
    msgLower.includes('timed out') ||
    msgLower.includes('timeout') ||
    msgLower.includes('err_connection_timed_out')
  );
}

function isManualAbortError(err, nameLower, codeLower, msgLower, isTimeout) {
  if (isTimeout) return false;
  if (nameLower === 'aborterror' || codeLower === 'abort_err') return true;
  if (
    msgLower.startsWith('aborterror') ||
    msgLower.includes('aborterror:') ||
    msgLower.includes('user aborted a request') ||
    msgLower.includes('signal is aborted')
  ) {
    return true;
  }
  return false;
}

function isExplicitTerminalError(err, codeLower, statusStr, msgLower) {
  if (err && typeof err === 'object' && err.migrationRequired === true) return true;
  if (statusStr && TERMINAL_HTTP_STATUSES.has(statusStr)) return true;
  if (codeLower && TERMINAL_HTTP_STATUSES.has(codeLower)) return true;
  if (codeLower && TERMINAL_PG_AND_PGRST_CODES.has(codeLower)) return true;

  // PostgreSQL Data Exception (22*), Integrity Constraint Violation (23*), Syntax/Access (42*)
  if (/^(22|23|42)[0-9a-z]{3}$/.test(codeLower)) return true;
  // PostgREST client/query/schema errors (PGRST1xx, PGRST2xx)
  if (/^pgrst[12]\d{2}$/.test(codeLower)) return true;

  if (
    msgLower.includes('row-level security') ||
    msgLower.includes('permission denied') ||
    msgLower.includes('boshqa egaga tegishli') ||
    msgLower.includes('schema cache') ||
    msgLower.includes('does not exist') ||
    msgLower.includes('migratsiya') ||
    msgLower.includes('violates check constraint') ||
    msgLower.includes('violates foreign key constraint') ||
    msgLower.includes('violates unique constraint') ||
    msgLower.includes('violates not-null constraint')
  ) {
    return true;
  }

  return false;
}

/**
 * Faqat vaqtinchalik tarmoq / timeout / upstream server (502-504, 520-524, 429, 08*, 53*) xatolarini aniqlaydi.
 * Terminal HTTP 4xx (jumladan 401/403), SQL/RLS xatolari va oddiy/unmount AbortError HAR DOIM false qaytaradi
 * (navigator.onLine === false bo'lsa ham).
 */
export function isTransientNetworkError(err) {
  if (!err) return false;

  const nameLower = String((typeof err === 'object' ? err.name : '') || '').trim().toLowerCase();
  const statusStr = extractStatusString(err);
  const codeLower = extractCodeString(err);
  const msgLower = String(
    (typeof err === 'object' ? (err.message || err.error_description) : err) || ''
  ).toLowerCase();

  // 1. Avval aniq terminal xatolarni qat'iy ajratamiz (navigator.onLine bularni bekor qila olmaydi)
  if (isExplicitTerminalError(err, codeLower, statusStr, msgLower)) {
    return false;
  }

  // 2. Haqiqiy timeout vs foydalanuvchi/unmount AbortError ajratilishi
  const isTimeout = isExplicitTimeoutError(err, nameLower, codeLower, statusStr, msgLower);
  if (isManualAbortError(err, nameLower, codeLower, msgLower, isTimeout)) {
    return false;
  }
  if (isTimeout) {
    return true;
  }

  // 3. Explicit offline / transient network codes va HTTP statuslari
  if (err && typeof err === 'object' && err.isOffline === true) return true;
  if (statusStr && TRANSIENT_HTTP_STATUSES.has(statusStr)) return true;
  if (codeLower && (TRANSIENT_HTTP_STATUSES.has(codeLower) || TRANSIENT_NETWORK_CODES.has(codeLower))) {
    return true;
  }
  // PostgreSQL connection exception (08*), insufficient resources (53*), server shutdown/startup (57P01-03)
  if (/^(08|53)[0-9a-z]{3}$/.test(codeLower) || codeLower === '57p01' || codeLower === '57p02' || codeLower === '57p03') {
    return true;
  }

  // 4. Brauzer va runtime fetch transport hamda gateway/rate-limit xatolari
  if (
    msgLower.includes('failed to fetch') ||
    msgLower.includes('load failed') ||
    msgLower.includes('networkerror') ||
    msgLower.includes('network request failed') ||
    msgLower.includes('fetch failed') ||
    msgLower.includes('fetcherror') ||
    msgLower.includes('err_internet_disconnected') ||
    msgLower.includes('err_network_changed') ||
    msgLower.includes('err_name_not_resolved') ||
    msgLower.includes('err_connection_reset') ||
    msgLower.includes('err_connection_refused') ||
    msgLower.includes('err_network_io_suspended') ||
    msgLower.includes('econnrefused') ||
    msgLower.includes('enotfound') ||
    msgLower.includes('econnreset') ||
    msgLower.includes('502 bad gateway') ||
    msgLower.includes('503 service unavailable') ||
    msgLower.includes('504 gateway time-out') ||
    msgLower.includes('504 gateway timeout') ||
    msgLower.includes('429 too many requests') ||
    msgLower.includes('too many requests') ||
    msgLower.includes('rate limit exceeded') ||
    /\berror code:\s*52[0-4]\b/.test(msgLower)
  ) {
    return true;
  }

  // 5. HTTP status 0 (tarmoq javobsiz uzilgani; terminal va AbortError yuqorida chiqarib tashlangan)
  if (statusStr === '0' || codeLower === '0') {
    return true;
  }

  // 6. navigator.onLine === false faqat yordamchi signal: HTTP status/SQL kodi yo'q bo'lgan
  //    umumiy transport/TypeError holatlaridagina qo'llanadi (terminal xatolarni hech qachon override qilmaydi).
  if (
    typeof navigator !== 'undefined' &&
    navigator.onLine === false &&
    !statusStr &&
    !codeLower &&
    (nameLower === 'typeerror' || nameLower === 'fetcherror' || msgLower.includes('offline') || msgLower.includes('network'))
  ) {
    return true;
  }

  return false;
}

/**
 * PostgREST / Supabase SDK javobidagi top-level HTTP `status` va `statusText` ni
 * asl `error` obyektini mutatsiya qilmasdan yangi xavfsiz error obyektiga ko‘chiradi.
 */
export function normalizePostgrestError(error, status, statusText = '') {
  if (!error) return null;

  let resolvedStatus;
  if (typeof error === 'object') {
    if (error.status !== undefined && error.status !== null && error.status !== '') {
      resolvedStatus = error.status;
    } else if (error.statusCode !== undefined && error.statusCode !== null && error.statusCode !== '') {
      resolvedStatus = error.statusCode;
    }
  }
  if (resolvedStatus === undefined) {
    if (typeof status === 'number' && Number.isFinite(status)) {
      resolvedStatus = status;
    } else if (typeof status === 'string' && status.trim() !== '') {
      const parsed = Number(status.trim());
      resolvedStatus = Number.isFinite(parsed) ? parsed : status.trim();
    }
  }

  const resolvedStatusText =
    (typeof error === 'object' && error.statusText) ||
    (typeof statusText === 'string' && statusText.trim()) ||
    '';

  if (error instanceof Error) {
    const wrapped = new Error(error.message || resolvedStatusText || (resolvedStatus !== undefined ? `HTTP ${resolvedStatus}` : 'Cloud error'));
    wrapped.name = error.name || 'Error';
    if (error.stack) wrapped.stack = error.stack;
    Object.assign(wrapped, error);
    if (error.cause !== undefined) wrapped.cause = error.cause;
    if (resolvedStatus !== undefined) wrapped.status = resolvedStatus;
    if (resolvedStatusText) wrapped.statusText = resolvedStatusText;
    return wrapped;
  }

  if (typeof error === 'object') {
    const wrapped = {
      ...error,
      message: error.message ?? (resolvedStatusText || (resolvedStatus !== undefined ? `HTTP ${resolvedStatus}` : 'Cloud error')),
      code: error.code ?? '',
      details: error.details ?? null,
      hint: error.hint ?? null
    };
    if (error.cause !== undefined) wrapped.cause = error.cause;
    if (resolvedStatus !== undefined) wrapped.status = resolvedStatus;
    if (resolvedStatusText) wrapped.statusText = resolvedStatusText;
    return wrapped;
  }

  return {
    message: String(error),
    code: '',
    details: null,
    hint: null,
    ...(resolvedStatus !== undefined ? { status: resolvedStatus } : {}),
    ...(resolvedStatusText ? { statusText: resolvedStatusText } : {})
  };
}

/**
 * Outbox navbatida qayta urinish (retry) mumkin bo'lgan xatolarni aniqlovchi yagona funksiya.
 * - Barcha terminal HTTP 4xx (jumladan 401/403), PG/PostgREST sxema/RLS/constraint va oddiy AbortError -> false.
 * - PGRST301 (JWT muddati tugagan — Supabase autoRefreshToken bilan tiklanadi) -> true.
 * - AUTH_SESSION_PENDING (tarmoq uzilishi sabab JWT refresh kutilmoqda) -> true.
 * - Barcha vaqtinchalik tarmoq/timeout/upstream xatolari -> true.
 */
export function isRetryableCloudError(err) {
  if (!err) return false;

  const codeLower = extractCodeString(err);
  if (codeLower === 'pgrst301' || codeLower === 'auth_session_pending') {
    return true;
  }

  return isTransientNetworkError(err);
}

/**
 * Supabase Auth sessiyasining joriy holatini aniq ajratib beradi:
 * 1. VALID: faol JWT va kutilgan UUID mos.
 * 2. OFFLINE: oflayn rejim yoki isOfflineFallback.
 * 3. AUTH_SESSION_PENDING (retryable): Wi-Fi yoqiq (navigator.onLine=true), lekin internet/refresh
 *    vaqtincha ishlamayotgani sababli saqlangan refresh_token tiklanishi kutilmoqda.
 * 4. USER_MISMATCH / SIGNED_OUT / AUTH_ERROR_TERMINAL (terminal, code='401'): foydalanuvchi
 *    haqiqatan chiqqan, boshqa foydalanuvchi kirgan yoki refresh token bekor qilingan.
 */
export async function inspectCloudJwtSessionState({
  supabaseClient,
  expectedUserId,
  isConfigured = true,
  isOfflineFallback = false,
  isOnline = typeof navigator === 'undefined' ? true : navigator.onLine !== false,
  hasActiveAuthUser = false,
  storage = typeof localStorage !== 'undefined' ? localStorage : null
} = {}) {
  const uid = expectedUserId ? String(expectedUserId).trim() : '';
  if (!isConfigured || !supabaseClient || !uid || !UUID_RE.test(uid)) {
    return {
      valid: false,
      retryable: false,
      code: '401',
      reason: 'UNCONFIGURED_OR_INVALID_USER',
      message: 'Supabase faol sessiyasi mavjud emas'
    };
  }

  if (isOfflineFallback || !isOnline) {
    return {
      valid: false,
      retryable: true,
      code: 'OFFLINE',
      reason: 'OFFLINE',
      message: 'Tarmoq oflayn: o‘zgarish navbatda saqlandi'
    };
  }

  let sessionRes;
  try {
    sessionRes = await supabaseClient.auth.getSession();
  } catch (err) {
    const errName = String(err?.name || '').toLowerCase();
    const retryable = errName === 'authretryablefetcherror' || isTransientNetworkError(err);
    return {
      valid: false,
      retryable,
      code: retryable ? 'AUTH_SESSION_PENDING' : '401',
      reason: retryable ? 'AUTH_GET_SESSION_TRANSIENT' : 'AUTH_GET_SESSION_TERMINAL',
      message: retryable
        ? 'Avtorizatsiya sessiyasini yangilash tarmoq sababli kutilmoqda'
        : (err?.message || 'Avtorizatsiya sessiyasi (JWT) topilmadi'),
      cause: err
    };
  }

  const session = sessionRes?.data?.session || null;
  const authError = sessionRes?.error || null;

  if (!authError && session?.access_token && session?.user?.id) {
    if (String(session.user.id) === uid) {
      return { valid: true, retryable: false, code: null, reason: 'VALID', session };
    }
    return {
      valid: false,
      retryable: false,
      code: '401',
      reason: 'USER_MISMATCH',
      message: 'Avtorizatsiya sessiyasi boshqa foydalanuvchiga tegishli'
    };
  }

  if (authError) {
    const errName = String(authError?.name || '').toLowerCase();
    const retryable = errName === 'authretryablefetcherror' || isTransientNetworkError(authError);
    return {
      valid: false,
      retryable,
      code: retryable ? 'AUTH_SESSION_PENDING' : '401',
      reason: retryable ? 'AUTH_REFRESH_TRANSIENT_ERROR' : 'AUTH_ERROR_TERMINAL',
      message: retryable
        ? 'Avtorizatsiya sessiyasini yangilash tarmoq sababli kutilmoqda'
        : (authError.message || 'Avtorizatsiya sessiyasi (JWT) yaroqsiz'),
      cause: authError
    };
  }

  // @supabase/auth-js muddati o'tgan JWT ni tarmoq uzilishi (Failed to fetch) sabab yangilay olmaganda
  // refresh_token ni localStorage'da saqlab qolib { data: { session: null }, error: null } qaytaradi.
  const storageKey = supabaseClient?.auth?.storageKey;
  if (storage && storageKey) {
    try {
      const rawStored = storage.getItem(storageKey);
      if (rawStored) {
        const parsed = JSON.parse(rawStored);
        const storedUid = parsed?.user?.id ? String(parsed.user.id) : '';
        const hasRefreshToken = typeof parsed?.refresh_token === 'string' && parsed.refresh_token.length > 0;
        if (storedUid && storedUid !== uid) {
          return {
            valid: false,
            retryable: false,
            code: '401',
            reason: 'USER_MISMATCH',
            message: 'Saqlangan sessiya boshqa foydalanuvchiga tegishli'
          };
        }
        if (hasRefreshToken && (storedUid === uid || (!storedUid && hasActiveAuthUser))) {
          return {
            valid: false,
            retryable: true,
            code: 'AUTH_SESSION_PENDING',
            reason: 'AUTH_REFRESH_PENDING',
            message: 'Avtorizatsiya sessiyasi tarmoq tiklanganda avtomatik yangilanadi'
          };
        }
      }
    } catch (e) {}
  }

  return {
    valid: false,
    retryable: false,
    code: '401',
    reason: 'SIGNED_OUT',
    message: 'Avtorizatsiya sessiyasi (JWT) topilmadi'
  };
}

/**
 * Reconnect (online / focus / visibilitychange) uchun single-flight + debounce boshqaruvchisi.
 * - visibilityState === 'hidden' bo'lsa ishga tushmaydi.
 * - Bir vaqtda faqat 1 ta reconnect jarayoni ishlaydi.
 * - 'online' hodisasi focus/visibility cooldown'idan ustuvor.
 */
export function createSingleFlightReconnectRunner({
  onRun,
  cooldownMs = 1500,
  isOnline = () => (typeof navigator === 'undefined' ? true : navigator.onLine !== false),
  isVisible = () => (typeof document === 'undefined' ? true : document.visibilityState !== 'hidden'),
  nowFn = () => Date.now()
}) {
  let inFlight = null;
  let lastRunAt = 0;

  return async function triggerReconnect({ source = 'focus' } = {}) {
    if (!isOnline()) return { skipped: true, reason: 'offline' };
    if (!isVisible()) return { skipped: true, reason: 'hidden' };

    const isOnlineEvent = source === 'online';
    const now = nowFn();

    if (!isOnlineEvent && lastRunAt > 0 && now - lastRunAt < cooldownMs) {
      return { skipped: true, reason: 'cooldown' };
    }

    if (inFlight) {
      if (!isOnlineEvent) {
        return { skipped: true, reason: 'in-flight' };
      }
      try {
        await inFlight;
      } catch (e) {}
    }

    const task = (async () => {
      lastRunAt = nowFn();
      return await onRun({ source });
    })();

    inFlight = task;
    try {
      const result = await task;
      return { skipped: false, result };
    } finally {
      if (inFlight === task) {
        inFlight = null;
      }
    }
  };
}

export default {
  normalizePostgrestError,
  isTransientNetworkError,
  isRetryableCloudError,
  inspectCloudJwtSessionState,
  createSingleFlightReconnectRunner
};
