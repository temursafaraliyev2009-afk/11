// src/services/mailService.js
/**
 * Savatchi Mail & Staff Invitation Service
 * 
 * Ushbu xizmat ro'yxatdan o'tgan foydalanuvchilar o'rtasidagi
 * xodimlik takliflari, xabarlar va pochta tizimini boshqaradi.
 */

export const MAIL_MESSAGES_KEY = 'savatchi_mail_messages';
export const EMPLOYEES_STORAGE_PREFIX = 'savatchi_employees_';
export const DELETED_EMPLOYEES_PREFIX = 'savatchi_deleted_employees_';

export const getOwnerDeletedEmployeesKey = (ownerId) =>
  ownerId ? `savatchi_owner_${String(ownerId).trim()}_deleted_employees` : null;

import { supabase, isSupabaseConfigured } from '../lib/supabase.js';
import { isAccountStoreOwner, isStoreOwnerRole, updateUserRoleInSystem } from './accountService.js';
import { activities as cloudActivitiesSvc } from './supabaseDataService.js';
import { buildStructuredActivity } from '../utils/activityUtils.js';

function recordInvitationActivity({
  storeId,
  storeName = '',
  ownerId = null,
  actorUserId = null,
  actorUser = 'Foydalanuvchi',
  actorRole = 'Egasi',
  actorRoleType = 'Egasi',
  actionType = 'staff',
  action = '',
  detail = '',
  entityId = null,
  entityName = '',
  status = 'Bajarildi',
  before = null,
  after = null,
  changes = null
}) {
  if (!storeId) return null;
  const act = buildStructuredActivity({
    storeId,
    storeName,
    userId: actorUserId || null,
    user: actorUser,
    actorRole,
    actorRoleType,
    category: 'Xodimlar',
    actionType,
    action,
    detail,
    entityType: 'staff_invitation',
    entityId,
    entityName,
    status,
    before,
    after,
    changes
  });

  try {
    if (typeof localStorage !== 'undefined' && localStorage) {
      const storageKey = ownerId
        ? `savatchi_${String(ownerId).trim()}_activities_${storeId}`
        : `savatchi_activities_${storeId}`;
      const raw = localStorage.getItem(storageKey);
      const list = raw ? JSON.parse(raw) : [];
      const arr = Array.isArray(list) ? list : [];
      if (!arr.some((x) => x && x.id === act.id)) {
        arr.unshift(act);
        localStorage.setItem(storageKey, JSON.stringify(arr));
      }
    }
  } catch (e) {}

  try {
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new CustomEvent('savatchi_activity_logged', { detail: act }));
    }
  } catch (e) {}

  try {
    if (isSupabaseConfigured && supabase && typeof supabase.auth?.getSession === 'function') {
      supabase.auth.getSession().then(({ data }) => {
        if (data?.session?.user) {
          cloudActivitiesSvc.insert(storeId, act).catch(() => {});
        }
      }).catch(() => {});
    }
  } catch (e) {}

  return act;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isValidUUID = (val) => typeof val === 'string' && UUID_REGEX.test(val.trim());

// Bir xil taklifni ketma-ket cloud ga yozishda poyga holatini (race condition) oldini olish
const _inFlightInviteSyncs = new Map();

/**
 * UUID v4 generatori (Supabase va mahalliy saqlash mosligi uchun)
 */
export const generateUUID = () => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    try {
      return crypto.randomUUID();
    } catch (e) {}
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
};

/**
 * Xodim yozuvlarini (ID, userId, accountId, email) ishonchli solishtirish
 */
export const isEmployeeMatch = (candidate, target) => {
  if (!candidate || !target) return false;
  const cEmail = (candidate.email || candidate.toUser?.email || '').trim().toLowerCase();
  const tEmail = (target.email || target.toUser?.email || '').trim().toLowerCase();
  if (cEmail && tEmail && cEmail === tEmail) return true;

  const cIds = [candidate.accountId, candidate.userId, candidate.id, candidate.uid, candidate.toUser?.id, candidate.toUser?.uid]
    .filter(Boolean)
    .map((v) => String(v).trim());
  const tIds = [target.accountId, target.userId, target.id, target.uid, target.toUser?.id, target.toUser?.uid]
    .filter(Boolean)
    .map((v) => String(v).trim());

  return cIds.some((idVal) => tIds.includes(idVal));
};

const readDeletedListFromKey = (key) => {
  if (!key) return [];
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch (e) {}
  return [];
};

const appendDeletedEntryToKey = (key, entry) => {
  if (!key || !entry) return;
  try {
    const list = readDeletedListFromKey(key);
    if (!list.some((item) => isEmployeeMatch(item, entry))) {
      list.push(entry);
      localStorage.setItem(key, JSON.stringify(list));
    }
  } catch (e) {}
};

const removeDeletedEntryFromKey = (key, target) => {
  if (!key || !target) return;
  try {
    const list = readDeletedListFromKey(key);
    if (list.length === 0) return;
    const filtered = list.filter((item) => !isEmployeeMatch(item, target));
    if (filtered.length !== list.length) {
      localStorage.setItem(key, JSON.stringify(filtered));
    }
  } catch (e) {}
};

/**
 * Do'kon va Owner bo'yicha o'chirilgan xodimlar ro'yxatini birlashtirib olish
 */
export const getCombinedDeletedEmployees = (storeId = null, ownerId = null) => {
  const storeList = storeId ? readDeletedListFromKey(`${DELETED_EMPLOYEES_PREFIX}${storeId}`) : [];
  const ownerList = ownerId ? readDeletedListFromKey(getOwnerDeletedEmployeesKey(ownerId)) : [];
  return [...storeList, ...ownerList];
};

export const isEmployeeInDeletedList = (candidate, deletedList) => {
  if (!candidate || !Array.isArray(deletedList) || deletedList.length === 0) return false;
  return deletedList.some((d) => isEmployeeMatch(candidate, d));
};

/**
 * Xodimni egasining BARCHA do'konlari va Owner-Wide tombstone ro'yxatiga o'chirilgan deb belgilash
 */
export const markEmployeeDeletedOwnerWide = (ownerId, storeIds = [], emp) => {
  if (!emp) return;
  const delEntry = {
    id: emp.id || null,
    accountId: emp.accountId || emp.userId || null,
    userId: emp.userId || emp.accountId || null,
    email: (emp.email || '').trim().toLowerCase(),
    name: emp.name || '',
    deletedAt: new Date().toISOString()
  };

  if (ownerId) {
    appendDeletedEntryToKey(getOwnerDeletedEmployeesKey(ownerId), delEntry);
  }
  const uniqueStoreIds = [...new Set((Array.isArray(storeIds) ? storeIds : []).filter(Boolean))];
  uniqueStoreIds.forEach((sid) => {
    appendDeletedEntryToKey(`${DELETED_EMPLOYEES_PREFIX}${sid}`, delEntry);
  });
};

/**
 * Xodim qayta taklif qilinganda yoki qabul qilganda o'chirilganlik belgisini tozalash
 */
export const clearEmployeeDeletedOwnerWide = (ownerId, storeIds = [], account) => {
  if (!account) return;
  if (ownerId) {
    removeDeletedEntryFromKey(getOwnerDeletedEmployeesKey(ownerId), account);
  }
  const uniqueStoreIds = [...new Set((Array.isArray(storeIds) ? storeIds : []).filter(Boolean))];
  uniqueStoreIds.forEach((sid) => {
    removeDeletedEntryFromKey(`${DELETED_EMPLOYEES_PREFIX}${sid}`, account);
  });
};

/**
 * Egasining BARCHA do'konlaridagi localStorage xodimlar ro'yxatidan xodimni olib tashlash
 */
export const removeEmployeeFromOwnerLocalStores = (ownerId, storeIds = [], emp) => {
  if (!emp) return;
  const uniqueStoreIds = [...new Set((Array.isArray(storeIds) ? storeIds : []).filter(Boolean))];
  uniqueStoreIds.forEach((sid) => {
    const existing = getStoreEmployeesFromStorage(sid);
    const cleaned = existing.filter((e) => !isEmployeeMatch(e, emp));
    if (cleaned.length !== existing.length) {
      saveStoreEmployeesToStorage(sid, cleaned);
    }
    if (ownerId) {
      try {
        const scopedKey = `savatchi_${ownerId}_employees_${sid}`;
        const rawScoped = localStorage.getItem(scopedKey);
        if (rawScoped) {
          const parsed = JSON.parse(rawScoped);
          if (Array.isArray(parsed)) {
            const cleanedScoped = parsed.filter((e) => !isEmployeeMatch(e, emp));
            localStorage.setItem(scopedKey, JSON.stringify(cleanedScoped));
          }
        }
      } catch (e) {}
    }
  });
};

/**
 * Barcha xabarlarni saqlash joyidan olish
 */
export const getAllMailMessages = () => {
  try {
    const raw = localStorage.getItem(MAIL_MESSAGES_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch (e) {
    console.error('Error reading mail messages:', e);
  }
  return [];
};

/**
 * Xabarlar ro'yxatini saqlash
 */
export const saveMailMessages = (messages, { silent = false } = {}) => {
  try {
    localStorage.setItem(MAIL_MESSAGES_KEY, JSON.stringify(messages));
    if (!silent && typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new CustomEvent('savatchi_mail_updated', { detail: { messages } }));
    }
  } catch (e) {
    console.error('Error saving mail messages:', e);
  }
};

/**
 * Bulutga taklif yuborish muvaffaqiyatsiz bo'lsa, mahalliy nusxani bekor qilish
 */
export const removeInvitationFromLocalStorage = (invitationId) => {
  if (!invitationId) return;
  const allMessages = getAllMailMessages();
  const filtered = allMessages.filter((m) => m.id !== invitationId);
  if (filtered.length !== allMessages.length) {
    saveMailMessages(filtered);
  }
};

const matchInvitationParticipant = (msg, user) => {
  if (!msg || !user) return { isSender: false, isRecipient: false };
  const userEmail = (user.email || '').trim().toLowerCase();
  const userId = user.id || user.uid || user.sub;
  const userPhone = (user.phone || '').replace(/\D/g, '');

  const toEmail = (msg.toUser?.email || '').trim().toLowerCase();
  const toId = msg.toUser?.id || msg.toUser?.uid;
  const toPhone = (msg.toUser?.phone || '').replace(/\D/g, '');

  const isRecipient = Boolean(
    (userEmail && toEmail && userEmail === toEmail) ||
    (userId && toId && String(userId) === String(toId)) ||
    (userPhone && toPhone && userPhone.length >= 7 && (userPhone === toPhone || userPhone.endsWith(toPhone) || toPhone.endsWith(userPhone)))
  );

  const fromEmail = (msg.fromUser?.email || '').trim().toLowerCase();
  const fromId = msg.fromUser?.id || msg.fromUser?.uid;
  const isSender = Boolean(
    (userEmail && fromEmail && userEmail === fromEmail) ||
    (userId && fromId && String(userId) === String(fromId))
  );

  return { isSender, isRecipient };
};

/**
 * Muayyan foydalanuvchiga tegishli xabarlar/takliflarni olish.
 * Faqat ushbu foydalanuvchiga kelgan yoki yuborilgan xabarlarni ko'rsatadi.
 */
export const getUserMailMessages = (user) => {
  if (!user) return [];
  const messages = getAllMailMessages();

  return messages.filter((msg) => {
    const { isRecipient, isSender } = matchInvitationParticipant(msg, user);
    return isRecipient || isSender;
  });
};

const countPendingForUser = (messages, user) => {
  if (!user || !Array.isArray(messages)) return 0;
  const ownerCheck = user.role !== undefined && user.role !== null && user.role !== ''
    ? isStoreOwnerRole(user.role)
    : isAccountStoreOwner(user);
  if (ownerCheck) return 0;

  const userEmail = (user.email || '').trim().toLowerCase();
  const userId = user.id || user.uid || user.sub;

  return messages.filter((msg) => {
    if (msg.type !== 'staff_invitation' || msg.status !== 'Kutilmoqda') return false;
    const toEmail = (msg.toUser?.email || '').trim().toLowerCase();
    const toId = msg.toUser?.id || msg.toUser?.uid;
    return (userEmail && toEmail && userEmail === toEmail) || (userId && toId && userId === toId);
  }).length;
};

/**
 * Foydalanuvchining ko'rilmagan / kutilayotgan takliflari soni
 */
export const getPendingInvitationsCount = (user) => {
  if (!user) return 0;
  return countPendingForUser(getUserMailMessages(user), user);
};

/**
 * Multi-device: Supabase cloud dan ham kutilayotgan takliflar sonini olish
 */
export const getPendingInvitationsCountAsync = async (user) => {
  if (!user) return 0;
  const msgs = await getUserMailMessagesAsync(user);
  return countPendingForUser(msgs, user);
};

/**
 * Muayyan do'kondagi xodimlar ro'yxatini to'g'ridan-to'g'ri saqlash joyidan olish
 */
export const getStoreEmployeesFromStorage = (storeId) => {
  try {
    const raw = localStorage.getItem(EMPLOYEES_STORAGE_PREFIX + storeId);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch (e) {}
  return [];
};

/**
 * Muayyan do'konga xodimlar ro'yxatini yozish
 */
export const saveStoreEmployeesToStorage = (storeId, employees, { silent = false } = {}) => {
  try {
    localStorage.setItem(EMPLOYEES_STORAGE_PREFIX + storeId, JSON.stringify(employees));
    if (!silent) {
      window.dispatchEvent(
        new CustomEvent('savatchi_employees_storage_updated', {
          detail: { storeId, employees }
        })
      );
    }
  } catch (e) {
    console.error('Error saving store employees:', e);
  }
};

/**
 * Admin tomonidan yangi xodimlik taklifini yuborish
 */
export const logSentInvitationActivity = (invitation, currentStore = null, actorUser = null) => {
  if (!invitation?.storeId) return null;
  const actorName = actorUser?.displayName || actorUser?.name || invitation.fromUser?.name || 'Do‘kon egasi';
  const targetName = invitation.toUser?.name || invitation.toUser?.email || 'Xodim';
  return recordInvitationActivity({
    storeId: invitation.storeId,
    storeName: currentStore?.name || invitation.storeName || '',
    ownerId: currentStore?.ownerId || invitation.fromUser?.id || actorUser?.id || actorUser?.uid || null,
    actorUserId: actorUser?.id || actorUser?.uid || invitation.fromUser?.id || null,
    actorUser: actorName,
    actorRole: 'Egasi',
    actorRoleType: 'Egasi',
    actionType: 'staff',
    action: `Xodim taklifi yuborildi: ${targetName}`,
    detail: `Qabul qiluvchi: ${targetName}${invitation.toUser?.email ? ` (${invitation.toUser.email})` : ''} | Boshlang‘ich rol: Xodim | Holat: Kutilmoqda`,
    entityId: invitation.id,
    entityName: targetName,
    status: 'Kutilmoqda',
    after: {
      targetName,
      targetEmail: invitation.toUser?.email || '',
      initialRole: invitation.initialRole || 'Xodim',
      status: 'Kutilmoqda'
    }
  });
};

export const sendStaffInvitation = ({ storeId, storeName, storeType, fromUser, targetAccount, toAccount, skipActivityLog = false }) => {
  const target = targetAccount || toAccount;
  if (!storeId || !target) {
    throw new Error("Do'kon yoki akkaunt ma'lumotlari to'liq emas.");
  }

  const targetEmail = (target.email || '').trim().toLowerCase();
  const targetId = target.id || target.uid;

  // 0. Do'kon egasini xodimlikka taklif qilish qat'iyan taqiqlanadi (Qoida 3)
  if (isAccountStoreOwner(target)) {
    throw new Error("Ushbu foydalanuvchi allaqachon do‘kon egasi hisoblanadi va xodim sifatida taklif qilinishi mumkin emas!");
  }

  // O'zini o'zi taklif qilishni taqiqlash
  const senderEmail = (fromUser?.email || '').trim().toLowerCase();
  const senderId = fromUser?.id || fromUser?.uid;
  const isSamePerson =
    (targetEmail && senderEmail && targetEmail === senderEmail) ||
    (targetId && senderId && targetId === senderId && (!targetEmail || !senderEmail || targetEmail === senderEmail));

  if (isSamePerson) {
    throw new Error("O‘zingizni xodim sifatida taklif qila olmaysiz!");
  }

  // 1. Akkaunt allaqachon shu do'konda xodim ekanligini tekshirish
  const currentEmployees = getStoreEmployeesFromStorage(storeId);
  const isAlreadyEmployee = currentEmployees.some((emp) => {
    const eEmail = (emp.email || '').trim().toLowerCase();
    if (targetEmail && eEmail && targetEmail === eEmail) return true;
    if (targetId && (emp.accountId === targetId || emp.userId === targetId)) return true;
    return false;
  });

  if (isAlreadyEmployee) {
    throw new Error("Bu akkaunt allaqachon ushbu do‘konda xodim bo‘lib ishlamoqda.");
  }

  // 2. Maksimal 7 xodim cheklovi tekshiruvi
  if (currentEmployees.length >= 7) {
    throw new Error("Do‘konda maksimal 7 ta xodim sig‘imi to‘lgan!");
  }

  const allMessages = getAllMailMessages();

  // 3. Allaqachon kutilayotgan taklif bor-yo'qligini tekshirish
  const pendingExists = allMessages.some((msg) => {
    if (msg.type !== 'staff_invitation' || msg.status !== 'Kutilmoqda' || msg.storeId !== storeId) {
      return false;
    }
    const toEmail = (msg.toUser?.email || '').trim().toLowerCase();
    const toId = msg.toUser?.id || msg.toUser?.uid;
    return (targetEmail && toEmail && targetEmail === toEmail) || (targetId && toId && targetId === toId);
  });

  if (pendingExists) {
    throw new Error("Ushbu foydalanuvchi allaqachon taklif yuborilgan va u tasdiqlashni kutmoqda.");
  }

  // 4. Yangi taklif yaratish
  const invitation = {
    id: generateUUID(),
    type: 'staff_invitation',
    storeId,
    storeName: storeName || 'Savatchi Do‘koni',
    storeType: storeType || 'food',
    fromUser: {
      id: fromUser?.id || fromUser?.uid || 'usr-admin',
      name: fromUser?.displayName || fromUser?.name || 'Do‘kon egasi',
      email: fromUser?.email || 'admin@savatchi.uz',
      photoURL: fromUser?.photoURL || null
    },
    toUser: {
      id: target.id || target.uid,
      name:
        target.displayName ||
        `${target.firstName || ''} ${target.lastName || ''}`.trim() ||
        target.email,
      email: target.email,
      phone: target.phone || '',
      photoURL: target.photoURL || null,
      avatar: target.avatar || 'X',
      bg: target.bg || 'bg-blue-600'
    },
    initialRole: 'Xodim',
    status: 'Kutilmoqda', // 'Kutilmoqda', 'Qabul qilindi', 'Rad etildi'
    createdAt: new Date().toISOString(),
    respondedAt: null
  };

  // Agar ushbu akkaunt avval o'chirilganlar ro'yxatida bo'lsa, yangi taklif yuborilganda uni tozalaymiz
  clearEmployeeDeletedOwnerWide(senderId, [storeId], target);

  const updatedMessages = [invitation, ...allMessages];
  saveMailMessages(updatedMessages);

  // Cloud sinxronizatsiya (agar Supabase va sessiya mavjud bo'lsa)
  try {
    syncInvitationToCloud(invitation, { id: storeId, name: storeName, type: storeType }).catch(() => {});
  } catch (e) {}

  if (!skipActivityLog) {
    logSentInvitationActivity(invitation, { id: storeId, name: storeName, ownerId: senderId }, fromUser);
  }

  return invitation;
};

/**
 * Xodimlik taklifini qabul qilish.
 * Multi-device: localStorage da topilmasa, Supabase cloud dan qidiradi.
 * QAT'IY QOIDA: Supabase faol bo'lsa, RPC muvaffaqiyatli bajarilib haqiqiy
 * store_employees bog'lanishi yaratilgandan keyingina Qabul qilindi deb belgilanadi!
 */
export const acceptStaffInvitation = async (invitationId, currentUser) => {
  let allMessages = getAllMailMessages();
  let invitationIndex = allMessages.findIndex((m) => m.id === invitationId);

  // MULTI-DEVICE FIX: localStorage da topilmasa, Supabase cloud dan qidirish
  if (invitationIndex < 0 && currentUser) {
    try {
      const cloudMsgs = await getUserMailMessagesAsync(currentUser, { force: true });
      if (cloudMsgs && cloudMsgs.length > 0) {
        allMessages = getAllMailMessages();
        invitationIndex = allMessages.findIndex((m) => m.id === invitationId);
        if (invitationIndex < 0) {
          const foundCloud = cloudMsgs.find((cm) => cm.id === invitationId);
          if (foundCloud) {
            allMessages = [foundCloud, ...allMessages];
            saveMailMessages(allMessages, { silent: true });
            invitationIndex = 0;
          }
        }
      }
    } catch (e) { /* cloud yuklash muvaffaqiyatsiz — quyida original xato */ }
  }

  if (invitationIndex < 0) {
    throw new Error("Taklif topilmadi.");
  }

  const invitation = allMessages[invitationIndex];

  if (invitation.status !== 'Kutilmoqda') {
    throw new Error(`Ushbu taklif allaqachon ko'rib chiqilgan (Holati: ${invitation.status}).`);
  }

  // QOIDA 3: Do'kon egasi xodimlik taklifini qabul qila olmaydi
  // Sessiyadagi rol aniq bo'lsa isStoreOwnerRole (straight ' va curly ‘ ikkalasini tekshiradi),
  // aks holda accountService orqali tekshiriladi.
  const effectiveRecipient = currentUser || invitation.toUser;
  const hasExplicitRole = currentUser && currentUser.role !== undefined && currentUser.role !== null && String(currentUser.role).trim() !== '';
  const isRecipientOwner = hasExplicitRole
    ? isStoreOwnerRole(currentUser.role)
    : isAccountStoreOwner(effectiveRecipient);
  if (isRecipientOwner) {
    throw new Error("Sizda allaqachon do'kon egasi roli mavjud. Do'kon egasi xodimlik taklifini qabul qila olmaydi!");
  }

  // O'z taklifini o'zi qabul qilishini bloklash
  const curId = currentUser?.id || currentUser?.uid;
  const curEmail = (currentUser?.email || '').trim().toLowerCase();
  const invFromId = invitation.fromUser?.id || invitation.fromUser?.uid;
  const invFromEmail = (invitation.fromUser?.email || '').trim().toLowerCase();
  if ((curId && invFromId && String(curId) === String(invFromId)) || (curEmail && invFromEmail && curEmail === invFromEmail)) {
    throw new Error("O'zingiz yuborgan taklifni qabul qila olmaysiz!");
  }

  // Recipient email va tasdiq tekshiruvi
  if (currentUser) {
    const userEmail = (currentUser.email || '').trim().toLowerCase();
    const toEmail = (invitation.toUser?.email || '').trim().toLowerCase();
    if (userEmail && toEmail && userEmail !== toEmail) {
      throw new Error("Siz ushbu taklifning qabul qiluvchisi emassiz! (Sessiya emaili mos kelmadi)");
    }
    if (currentUser.emailVerified === false || currentUser.needsConfirmation === true) {
      throw new Error("Email manzilingiz hali tasdiqlanmagan. Iltimos, pochtangizni tasdiqlang!");
    }
  }

  // Supabase RPC orqali qabul qilish:
  // Muhim: RPC xato qaytarsa HECH QACHON "Qabul qilindi" deb belgilanmaydi!
  let rpcResult = null;
  let sessionUser = null;
  try {
    const { data: sessionData } = await supabase.auth.getSession();
    sessionUser = sessionData?.session?.user || null;
  } catch (e) {
    if (isSupabaseConfigured) {
      throw new Error("Server sessiyasini tekshirib bo'lmadi. Internet aloqasini tekshiring.");
    }
  }

  const invIsUuid = isValidUUID(invitation.id);

  if (isSupabaseConfigured) {
    if (!sessionUser) {
      throw new Error("Avtorizatsiya talab etiladi! Iltimos, tizimga qayta kiring.");
    }
    if (!invIsUuid) {
      throw new Error("Taklif identifikatori server bilan sinxronlanmagan (UUID emas).");
    }
    const { data: rpcRes, error: rpcErr } = await supabase.rpc('accept_staff_invitation_rpc', {
      p_invitation_id: invitation.id
    });
    if (rpcErr) {
      console.error('[acceptStaffInvitation] Supabase RPC xatosi:', {
        code: rpcErr.code,
        message: rpcErr.message,
        details: rpcErr.details,
        hint: rpcErr.hint
      });
      throw new Error(rpcErr.message || "Taklifni serverda qabul qilishda xatolik yuz berdi.");
    }
    if (!rpcRes || rpcRes.success !== true) {
      throw new Error("Server xodimlik bog'lanishini tasdiqlamadi.");
    }
    rpcResult = rpcRes;
  } else if (sessionUser && invIsUuid) {
    // Test/mock Supabase muhitida ham faol sessiya bo'lsa RPC natijasi qat'iy tekshiriladi
    const { data: rpcRes, error: rpcErr } = await supabase.rpc('accept_staff_invitation_rpc', {
      p_invitation_id: invitation.id
    });
    if (rpcErr) {
      throw new Error(rpcErr.message || "Taklifni serverda qabul qilishda xatolik yuz berdi.");
    }
    if (!rpcRes || rpcRes.success !== true) {
      throw new Error("Server xodimlik bog'lanishini tasdiqlamadi.");
    }
    rpcResult = rpcRes;
  }

  const resolvedStoreId = rpcResult?.storeId || invitation.storeId;
  const resolvedOwnerId = rpcResult?.ownerId || invitation.fromUser?.id || invitation.fromUser?.uid;

  // Avvalgi o'chirilganlar belgisini tozalash (qayta taklif qabul qilinganda)
  clearEmployeeDeletedOwnerWide(resolvedOwnerId, [resolvedStoreId], {
    id: invitation.toUser?.id || curId,
    accountId: invitation.toUser?.id || curId,
    email: invitation.toUser?.email || curEmail
  });

  // Taklif qabul qilinayotgan do'kon xodimlari
  const currentEmployees = getStoreEmployeesFromStorage(resolvedStoreId);

  // Dublikat tekshiruvi
  const targetEmail = (invitation.toUser?.email || curEmail || '').trim().toLowerCase();
  const targetId = invitation.toUser?.id || curId;
  const alreadyInStore = currentEmployees.some((emp) => {
    const eEmail = (emp.email || '').trim().toLowerCase();
    if (targetEmail && eEmail && targetEmail === eEmail) return true;
    if (targetId && (emp.accountId === targetId || emp.userId === targetId)) return true;
    return false;
  });

  if (alreadyInStore) {
    allMessages[invitationIndex] = {
      ...invitation,
      status: 'Qabul qilindi',
      respondedAt: new Date().toISOString()
    };
    saveMailMessages(allMessages);
    throw new Error("Siz allaqachon ushbu do‘konga xodim sifatida qo‘shilgansiz.");
  }

  // Yangi xodim ob'ekti — Boshlang'ich roli AVTOMATIK "Xodim" bo'ladi!
  const newEmployee = {
    id: rpcResult?.employeeId || ('emp-' + Date.now()),
    accountId: invitation.toUser?.id || currentUser?.id || currentUser?.uid,
    userId: currentUser?.id || currentUser?.uid || invitation.toUser?.id,
    name: invitation.toUser?.name || currentUser?.displayName || 'Xodim',
    email: invitation.toUser?.email || currentUser?.email || '',
    phone: invitation.toUser?.phone || currentUser?.phone || '+998 90 000 00 00',
    role: 'Xodim', // Qat'iy talab: boshlang'ich rol avtomatik "Xodim" bo'ladi
    status: 'Faol',
    avatar:
      invitation.toUser?.avatar ||
      (invitation.toUser?.name ? invitation.toUser.name.charAt(0).toUpperCase() : 'X'),
    photoURL: invitation.toUser?.photoURL || currentUser?.photoURL || null,
    bg: invitation.toUser?.bg || 'bg-blue-600',
    lastActivity: 'Hozir faol',
    storeId: resolvedStoreId,
    ownerId: resolvedOwnerId,
    joinedAt: new Date().toISOString()
  };

  // Do'kon xodimlari ro'yxatiga qo'shish
  const updatedEmployees = [...currentEmployees, newEmployee];
  saveStoreEmployeesToStorage(resolvedStoreId, updatedEmployees);

  // QOIDA 2: Rollar va do‘kon a’zoligini yangilash
  // 1. Taklifni qabul qilgan foydalanuvchiga "Xodim" roli beriladi
  const recipientId = invitation.toUser?.id || currentUser?.id || currentUser?.uid;
  const recipientEmail = invitation.toUser?.email || currentUser?.email;
  if (recipientId) updateUserRoleInSystem(recipientId, 'Xodim');
  if (recipientEmail && recipientEmail !== recipientId) updateUserRoleInSystem(recipientEmail, 'Xodim');

  // 2. Taklif yuborgan foydalanuvchiga "Do'kon egasi" roli beriladi
  const senderId = resolvedOwnerId;
  const senderEmail = invitation.fromUser?.email;
  if (senderId) updateUserRoleInSystem(senderId, "Do'kon egasi");
  if (senderEmail && senderEmail !== senderId) updateUserRoleInSystem(senderEmail, "Do'kon egasi");

  // 1.5. Xodimning do'konlar ro'yxatiga ushbu do'konni biriktirish va faol do'kon qilib belgilash
  try {
    const storeMeta = {
      id: resolvedStoreId,
      name: invitation.storeName || 'Savatchi Do‘koni',
      type: invitation.storeType || 'food',
      ownerId: senderId,
      ownerEmail: senderEmail,
      role: 'Xodim',
      isEmployeeStore: true,
      joinedAt: new Date().toISOString()
    };

    const targetIds = [recipientId, currentUser?.id, currentUser?.uid].filter(Boolean);
    const uniqueTargetIds = [...new Set(targetIds)];

    uniqueTargetIds.forEach(tId => {
      const recipientStoresKey = `savatchi_${tId}_user_stores`;
      const rawUserStores = localStorage.getItem(recipientStoresKey);
      let rStores = rawUserStores ? JSON.parse(rawUserStores) : [];
      if (!Array.isArray(rStores)) rStores = [];

      const alreadyHas = rStores.some(s => s.id === resolvedStoreId);
      if (!alreadyHas) {
        rStores.push(storeMeta);
        localStorage.setItem(recipientStoresKey, JSON.stringify(rStores));
      }
      localStorage.setItem(`savatchi_${tId}_selected_store`, resolvedStoreId);
      localStorage.setItem(`savatchi_${tId}_active_store`, resolvedStoreId);
    });

    localStorage.setItem('savatchi_selected_store', resolvedStoreId);
  } catch (storeAttachErr) {
    console.error('Error attaching store to employee stores:', storeAttachErr);
  }

  // Taklif holatini "Qabul qilindi" ga o'zgartirish
  const updatedInvitation = {
    ...invitation,
    storeId: resolvedStoreId,
    status: 'Qabul qilindi',
    respondedAt: new Date().toISOString()
  };
  allMessages[invitationIndex] = updatedInvitation;

  // Do'kon adminiga bildirishnoma xabari yuborish
  const adminNotification = {
    id: 'notif-' + Date.now() + '-' + Math.floor(Math.random() * 1000),
    type: 'system_notification',
    storeId: resolvedStoreId,
    storeName: invitation.storeName,
    storeType: invitation.storeType,
    fromUser: invitation.toUser,
    toUser: invitation.fromUser,
    title: 'Xodimlik taklifi qabul qilindi',
    message: `${invitation.toUser?.name || targetEmail} sizning "${invitation.storeName}" do‘koningizga yuborgan xodimlik taklifingizni qabul qildi. Tizim tomonidan unga avtomatik ravishda "Xodim" roli biriktirildi.`,
    status: 'O‘qildi',
    createdAt: new Date().toISOString()
  };

  const finalMessages = [adminNotification, ...allMessages];
  saveMailMessages(finalMessages);

  // Hodisa signali
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('savatchi_invitation_accepted', {
        detail: { invitation: updatedInvitation, newEmployee, storeId: resolvedStoreId }
      })
    );
  }

  recordInvitationActivity({
    storeId: resolvedStoreId,
    storeName: updatedInvitation.storeName || '',
    ownerId: resolvedOwnerId || updatedInvitation.fromUser?.id || null,
    actorUserId: currentUser?.id || currentUser?.uid || updatedInvitation.toUser?.id || null,
    actorUser: newEmployee.name || updatedInvitation.toUser?.name || 'Xodim',
    actorRole: 'Xodim',
    actorRoleType: 'Xodim',
    actionType: 'staff',
    action: `Xodim taklifi qabul qilindi: ${newEmployee.name}`,
    detail: `Do‘kon: ${updatedInvitation.storeName || ''} | Oldingi holat: Kutilmoqda → Yangi holat: Qabul qilindi | Biriktirilgan rol: ${newEmployee.role || 'Xodim'}`,
    entityId: updatedInvitation.id,
    entityName: newEmployee.name,
    status: 'Qabul qilindi',
    before: { status: 'Kutilmoqda' },
    after: { status: 'Qabul qilindi', role: newEmployee.role || 'Xodim' },
    changes: [{ field: 'status', label: 'Taklif holati', before: 'Kutilmoqda', after: 'Qabul qilindi' }]
  });

  return { invitation: updatedInvitation, newEmployee };
};

/**
 * Xodimlik taklifini rad etish
 */
export const rejectStaffInvitation = async (invitationId, currentUser) => {
  let allMessages = getAllMailMessages();
  let invitationIndex = allMessages.findIndex((m) => m.id === invitationId);

  // Multi-device: cloud dan qidirish
  if (invitationIndex < 0 && currentUser) {
    try {
      const cloudMsgs = await getUserMailMessagesAsync(currentUser, { force: true });
      if (cloudMsgs && cloudMsgs.length > 0) {
        allMessages = getAllMailMessages();
        invitationIndex = allMessages.findIndex((m) => m.id === invitationId);
        if (invitationIndex < 0) {
          const foundCloud = cloudMsgs.find((cm) => cm.id === invitationId);
          if (foundCloud) {
            allMessages = [foundCloud, ...allMessages];
            saveMailMessages(allMessages, { silent: true });
            invitationIndex = 0;
          }
        }
      }
    } catch (e) {}
  }

  if (invitationIndex < 0) {
    throw new Error("Taklif topilmadi.");
  }

  const invitation = allMessages[invitationIndex];

  if (invitation.status !== 'Kutilmoqda') {
    throw new Error(`Ushbu taklif allaqachon ko‘rib chiqilgan (Holati: ${invitation.status}).`);
  }

  // Cloud status yangilash (agar Supabase sozlangan va UUID bo'lsa)
  const respondedAt = new Date().toISOString();
  if (isSupabaseConfigured && isValidUUID(invitation.id)) {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (session?.user) {
        const { error: updErr } = await supabase
          .from('staff_invitations')
          .update({
            status: 'Rad etildi',
            to_user_id: session.user.id,
            responded_at: respondedAt
          })
          .eq('id', invitation.id);
        if (updErr) {
          throw new Error(updErr.message || "Taklifni serverda rad etishda xatolik yuz berdi.");
        }
      }
    } catch (err) {
      throw err;
    }
  }

  // Taklif holatini "Rad etildi" ga o'zgartirish
  const updatedInvitation = {
    ...invitation,
    status: 'Rad etildi',
    respondedAt
  };
  allMessages[invitationIndex] = updatedInvitation;

  // Do'kon adminiga bildirishnoma yuborish
  const adminNotification = {
    id: 'notif-' + Date.now() + '-' + Math.floor(Math.random() * 1000),
    type: 'system_notification',
    storeId: invitation.storeId,
    storeName: invitation.storeName,
    storeType: invitation.storeType,
    fromUser: invitation.toUser,
    toUser: invitation.fromUser,
    title: 'Xodimlik taklifi rad etildi',
    message: `${invitation.toUser?.name || invitation.toUser?.email} sizning "${invitation.storeName}" do‘koningizga yuborgan xodimlik taklifingizni rad etdi.`,
    status: 'O‘qildi',
    createdAt: respondedAt
  };

  const finalMessages = [adminNotification, ...allMessages];
  saveMailMessages(finalMessages);

  // Hodisa signali
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('savatchi_invitation_rejected', {
        detail: { invitation: updatedInvitation, storeId: invitation.storeId }
      })
    );
  }

  recordInvitationActivity({
    storeId: updatedInvitation.storeId,
    storeName: updatedInvitation.storeName || '',
    ownerId: updatedInvitation.fromUser?.id || null,
    actorUserId: currentUser?.id || currentUser?.uid || updatedInvitation.toUser?.id || null,
    actorUser: currentUser?.displayName || updatedInvitation.toUser?.name || 'Foydalanuvchi',
    actorRole: 'Xodim',
    actorRoleType: 'Xodim',
    actionType: 'staff',
    action: `Xodim taklifi rad etildi: ${updatedInvitation.toUser?.name || updatedInvitation.toUser?.email || ''}`,
    detail: `Oldingi holat: Kutilmoqda → Yangi holat: Rad etildi`,
    entityId: updatedInvitation.id,
    entityName: updatedInvitation.toUser?.name || updatedInvitation.toUser?.email || '',
    status: 'Rad etildi',
    before: { status: 'Kutilmoqda' },
    after: { status: 'Rad etildi' },
    changes: [{ field: 'status', label: 'Taklif holati', before: 'Kutilmoqda', after: 'Rad etildi' }]
  });

  return updatedInvitation;
};

const isMissingRpcError = (err) => {
  if (!err) return false;
  const code = String(err.code || '');
  const msg = String(err.message || '');
  return (
    code === 'PGRST202' ||
    code === '42883' ||
    msg.includes('Could not find the function') ||
    (msg.includes('delete_staff_invitation_rpc') && msg.includes('does not exist'))
  );
};

const deletePendingInvitationOnServer = async (invitation, respondedAt) => {
  if (typeof supabase.rpc === 'function') {
    const { data: rpcRes, error: rpcErr } = await supabase.rpc('delete_staff_invitation_rpc', {
      p_invitation_id: invitation.id
    });

    if (!rpcErr) {
      if (rpcRes && rpcRes.success === true) {
        return rpcRes;
      }
      throw new Error("Server taklifni o‘chirishni tasdiqlamadi.");
    }

    if (!isMissingRpcError(rpcErr)) {
      const errMsg = String(rpcErr.message || '');
      if (errMsg.includes('Qabul qilindi') || errMsg.includes('qabul qilingan')) {
        const currentMsgs = getAllMailMessages();
        const idx = currentMsgs.findIndex((m) => m.id === invitation.id);
        if (idx >= 0 && currentMsgs[idx].status !== 'Qabul qilindi') {
          currentMsgs[idx] = { ...currentMsgs[idx], status: 'Qabul qilindi', respondedAt };
          saveMailMessages(currentMsgs);
        }
      }
      throw new Error(errMsg || "Taklifni serverda o‘chirishda xatolik yuz berdi.");
    }
  }

  // Fallback: RPC migratsiyasi hali qo'llanmagan muhit uchun xavfsiz UPDATE
  const updateBuilder = supabase
    .from('staff_invitations')
    .update({
      status: 'Bekor qilindi',
      responded_at: respondedAt
    })
    .eq('id', invitation.id);

  let updRows = null;
  let updErr = null;

  if (typeof updateBuilder?.eq === 'function') {
    const chained = updateBuilder.eq('status', 'Kutilmoqda');
    if (typeof chained?.select === 'function') {
      const res = await chained.select('id, status');
      updRows = res?.data;
      updErr = res?.error;
    } else {
      const res = await chained;
      updErr = res?.error;
    }
  } else {
    const res = await updateBuilder;
    updErr = res?.error;
  }

  if (updErr) {
    throw new Error(updErr.message || "Taklifni serverda o‘chirishda xatolik yuz berdi.");
  }

  if (Array.isArray(updRows) && updRows.length === 0) {
    const { data: latestRow, error: checkErr } = await supabase
      .from('staff_invitations')
      .select('*')
      .eq('id', invitation.id)
      .maybeSingle();

    if (checkErr) {
      throw new Error(checkErr.message || "Taklif holatini tekshirib bo‘lmadi.");
    }
    if (latestRow) {
      syncSingleInvitationRowToLocalStorage(latestRow);
      if (latestRow.status === 'Qabul qilindi') {
        throw new Error("Ushbu taklif allaqachon qabul qilingan, uni o‘chirib bo‘lmaydi!");
      }
      if (latestRow.status === 'Rad etildi') {
        throw new Error("Ushbu taklif allaqachon rad etilgan.");
      }
    }
  }

  return { success: true, status: 'Bekor qilindi' };
};

/**
 * Kutilayotgan xodimlik taklifini ikki tomondan (yuboruvchi yoki qabul qiluvchi) o'chirish.
 * Qabul qilingan takliflarni o'chirish va faol xodimni o'chirish qat'iyan taqiqlanadi.
 */
export const deletePendingStaffInvitation = async (invitationId, currentUser) => {
  if (!invitationId) {
    throw new Error("Taklif identifikatori ko'rsatilmadi.");
  }

  let allMessages = getAllMailMessages();
  let invitationIndex = allMessages.findIndex((m) => m.id === invitationId);

  if (invitationIndex < 0 && currentUser) {
    try {
      const cloudMsgs = await getUserMailMessagesAsync(currentUser, { force: true });
      if (cloudMsgs && cloudMsgs.length > 0) {
        allMessages = getAllMailMessages();
        invitationIndex = allMessages.findIndex((m) => m.id === invitationId);
        if (invitationIndex < 0) {
          const foundCloud = cloudMsgs.find((cm) => cm.id === invitationId);
          if (foundCloud) {
            allMessages = [foundCloud, ...allMessages];
            saveMailMessages(allMessages, { silent: true });
            invitationIndex = 0;
          }
        }
      }
    } catch (e) {}
  }

  if (invitationIndex < 0) {
    throw new Error("Taklif topilmadi.");
  }

  const invitation = allMessages[invitationIndex];

  if (currentUser) {
    const { isSender, isRecipient } = matchInvitationParticipant(invitation, currentUser);
    if (!isSender && !isRecipient) {
      throw new Error("Sizda ushbu taklifni o‘chirish huquqi yo‘q!");
    }
  }

  if (invitation.status === 'Qabul qilindi') {
    throw new Error("Qabul qilingan taklifni o‘chirib bo‘lmaydi! Faol xodimni o‘chirish uchun Xodimlar bo‘limidan foydalaning.");
  }

  if (invitation.status === 'Bekor qilindi' || invitation.status === 'O‘chirilgan') {
    return invitation;
  }

  if (invitation.status !== 'Kutilmoqda') {
    throw new Error(`Faqat kutilayotgan takliflarni o‘chirish mumkin (Holati: ${invitation.status}).`);
  }

  const respondedAt = new Date().toISOString();
  let sessionUser = null;
  try {
    const { data: sessionData } = await supabase.auth.getSession();
    sessionUser = sessionData?.session?.user || null;
  } catch (e) {
    if (isSupabaseConfigured) {
      throw new Error("Server sessiyasini tekshirib bo‘lmadi. Internet aloqasini tekshiring.");
    }
  }

  const invIsUuid = isValidUUID(invitation.id);

  if (isSupabaseConfigured) {
    if (!sessionUser) {
      throw new Error("Avtorizatsiya talab etiladi! Iltimos, tizimga qayta kiring.");
    }
    if (!invIsUuid) {
      throw new Error("Taklif identifikatori server bilan sinxronlanmagan (UUID emas).");
    }
    await deletePendingInvitationOnServer(invitation, respondedAt);
  } else if (sessionUser && invIsUuid) {
    await deletePendingInvitationOnServer(invitation, respondedAt);
  }

  allMessages = getAllMailMessages();
  const latestIdx = allMessages.findIndex((m) => m.id === invitation.id);
  const updatedInvitation = {
    ...(latestIdx >= 0 ? allMessages[latestIdx] : invitation),
    status: 'Bekor qilindi',
    respondedAt
  };

  if (latestIdx >= 0) {
    allMessages[latestIdx] = updatedInvitation;
  } else {
    allMessages.unshift(updatedInvitation);
  }
  saveMailMessages(allMessages);

  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('savatchi_invitation_deleted', {
        detail: { invitation: updatedInvitation, storeId: updatedInvitation.storeId }
      })
    );
  }

  const actorIsOwner = Boolean(
    currentUser &&
    updatedInvitation.fromUser?.id &&
    String(currentUser.id || currentUser.uid) === String(updatedInvitation.fromUser.id)
  );
  const actorName = currentUser?.displayName || currentUser?.name || updatedInvitation.fromUser?.name || 'Foydalanuvchi';
  const targetName = updatedInvitation.toUser?.name || updatedInvitation.toUser?.email || 'Xodim';
  recordInvitationActivity({
    storeId: updatedInvitation.storeId,
    storeName: updatedInvitation.storeName || '',
    ownerId: updatedInvitation.fromUser?.id || null,
    actorUserId: currentUser?.id || currentUser?.uid || null,
    actorUser: actorName,
    actorRole: actorIsOwner ? 'Egasi' : 'Xodim',
    actorRoleType: actorIsOwner ? 'Egasi' : 'Xodim',
    actionType: 'staff',
    action: `Xodim taklifi bekor qilindi: ${targetName}`,
    detail: `Qabul qiluvchi: ${targetName} | Oldingi holat: Kutilmoqda → Yangi holat: Bekor qilindi`,
    entityId: updatedInvitation.id,
    entityName: targetName,
    status: 'Bekor qilindi',
    before: { status: 'Kutilmoqda', targetName },
    after: { status: 'Bekor qilindi' },
    changes: [{ field: 'status', label: 'Taklif holati', before: 'Kutilmoqda', after: 'Bekor qilindi' }]
  });

  return updatedInvitation;
};

/**
 * Admin tomonidan xodimning rolini o'zgartirish va saqlash
 */
export const updateEmployeeRoleInStorage = (storeId, employeeId, newRole) => {
  if (!storeId || !employeeId) {
    throw new Error("Do'kon yoki xodim identifikatori ko'rsatilmadi.");
  }

  const roleText = (newRole || '').trim();
  if (!roleText) {
    throw new Error("Rol nomi bo‘sh bo‘lishi mumkin emas!");
  }

  const employees = getStoreEmployeesFromStorage(storeId);
  const empIndex = employees.findIndex((e) => e.id === employeeId);

  if (empIndex < 0) {
    throw new Error("Xodim topilmadi.");
  }

  employees[empIndex] = {
    ...employees[empIndex],
    role: roleText,
    updatedAt: new Date().toISOString()
  };

  saveStoreEmployeesToStorage(storeId, employees);

  window.dispatchEvent(
    new CustomEvent('savatchi_employee_role_updated', {
      detail: { storeId, employeeId, newRole: roleText }
    })
  );

  return employees[empIndex];
};

/**
 * Xodim o'chirilganda unga tegishli barcha takliflarni nofaol (O‘chirilgan) holatga o'tkazish.
 * Owner-Wide: ownerStoreIds yoki ownerId berilsa, faqat shu egaga tegishli barcha do'konlardagi
 * takliflarni bekor qiladi (boshqa egalarning takliflariga mutlaqo tegmaydi!).
 */
export const deactivateStoreEmployeeInvitations = (storeId, emp, ownerStoreIds = null, ownerId = null) => {
  if (!emp || (!storeId && !ownerId && (!ownerStoreIds || ownerStoreIds.length === 0))) return;
  const allMessages = getAllMailMessages();
  const allowedStoreIds = new Set(
    [storeId, ...(Array.isArray(ownerStoreIds) ? ownerStoreIds : [])].filter(Boolean)
  );

  let changed = false;
  const updated = allMessages.map((m) => {
    if (m.type !== 'staff_invitation') return m;
    const belongsToOwnerScope =
      (ownerId && m.fromUser?.id && String(m.fromUser.id) === String(ownerId)) ||
      allowedStoreIds.has(m.storeId);

    if (!belongsToOwnerScope) return m;

    // Boshqa egaga tegishli taklifga tegmaslik uchun qo'shimcha himoya
    if (ownerId && m.fromUser?.id && String(m.fromUser.id) !== String(ownerId)) {
      return m;
    }

    if (isEmployeeMatch({ email: m.toUser?.email, accountId: m.toUser?.id, id: m.toUser?.uid }, emp)) {
      if (m.status !== 'O‘chirilgan' && m.status !== 'Bekor qilindi') {
        changed = true;
        return {
          ...m,
          status: 'O‘chirilgan',
          deletedAt: new Date().toISOString()
        };
      }
    }
    return m;
  });

  if (changed) {
    saveMailMessages(updated);
  }
};

/**
 * Do'kon xodimlari ro'yxatini qabul qilingan takliflar bilan xavfsiz sinxronlashtirish.
 * Owner-Wide Staffing (2.0): ownerIdHint berilsa, shu Owner'ning BARCHA do'konlaridagi
 * qabul qilingan takliflar ham hisobga olinadi. Bu Owner do'kon almashtirganida
 * Employee'ning ro'yxatda ko'rinishini ta'minlaydi.
 * O'chirilgan xodimlar (ham do'kon, ham egasi darajasida) darhol olib tashlanadi va qayta chiqmaydi!
 */
export const syncStoreEmployeesWithAcceptedInvitations = (storeId, ownerIdHint = null) => {
  if (!storeId) return [];
  const existingEmployees = getStoreEmployeesFromStorage(storeId);
  const allMessages = getAllMailMessages();

  // Owner UUID aniqlash: ownerIdHint yoki storeId bo'yicha from_user_id ni topish
  let resolvedOwnerId = ownerIdHint || null;
  if (!resolvedOwnerId) {
    const ownerMsg = allMessages.find(
      (m) => m.type === 'staff_invitation' && m.storeId === storeId && m.fromUser?.id
    );
    if (ownerMsg) resolvedOwnerId = ownerMsg.fromUser.id;
  }

  // O'chirilgan xodimlar ro'yxatini tekshirish (Store + Owner-Wide tombstones)
  const deletedList = getCombinedDeletedEmployees(storeId, resolvedOwnerId);

  // KRITIK TUZATISH: Mavjud keshdagi (existingEmployees) allaqachon o'chirilgan xodimlarni ham tozalash!
  // Aks holda Owner 1-do'kondan o'chirgach 2-do'konga o'tganda 2-do'kondagi eski kesh xodimni qayta ko'rsatar edi.
  const cleanedExisting = existingEmployees.filter((emp) => !isEmployeeInDeletedList(emp, deletedList));
  let updated = cleanedExisting.length !== existingEmployees.length;
  const merged = [...cleanedExisting];

  // Owner-Wide: shu Owner'ning barcha do'konlaridagi qabul qilingan takliflar
  // Agar owner aniqlanmasa — eski store-scoped mantiqqa fallback
  const acceptedInvites = allMessages.filter((m) => {
    if (m.type !== 'staff_invitation' || m.status !== 'Qabul qilindi') return false;
    // Owner-wide: shu Owner'ning barcha do'konlaridagi takliflar
    if (resolvedOwnerId && m.fromUser?.id === resolvedOwnerId) return true;
    // Fallback: eski store-scoped
    return m.storeId === storeId;
  });

  acceptedInvites.forEach((inv) => {
    const toEmail = (inv.toUser?.email || '').trim().toLowerCase();
    const toId = inv.toUser?.id || inv.toUser?.uid;

    // Agar ushbu xodim ilgari o'chirilgan bo'lsa (do'kon yoki owner darajasida), uni aslo qayta qo'shmaymiz
    if (isEmployeeInDeletedList({ email: toEmail, accountId: toId, id: toId }, deletedList)) {
      return;
    }

    const exists = merged.some((emp) => {
      const eEmail = (emp.email || '').trim().toLowerCase();
      if (toEmail && eEmail && toEmail === eEmail) return true;
      if (toId && (emp.accountId === toId || emp.userId === toId || emp.id === toId)) return true;
      return false;
    });

    if (!exists) {
      merged.push({
        id: 'emp-' + (inv.respondedAt ? new Date(inv.respondedAt).getTime() : Date.now()),
        accountId: toId,
        name: inv.toUser?.name || 'Xodim',
        email: inv.toUser?.email || '',
        phone: inv.toUser?.phone || '+998 90 000 00 00',
        role: inv.initialRole || 'Xodim',
        status: 'Faol',
        avatar: inv.toUser?.avatar || (inv.toUser?.name ? inv.toUser.name.charAt(0).toUpperCase() : 'X'),
        photoURL: inv.toUser?.photoURL || null,
        bg: inv.toUser?.bg || 'bg-blue-600',
        lastActivity: 'Hozir faol',
        storeId: storeId,
        ownerId: resolvedOwnerId || inv.fromUser?.id,
        joinedAt: inv.respondedAt || inv.createdAt || new Date().toISOString()
      });
      updated = true;
    }
  });

  if (updated) {
    saveStoreEmployeesToStorage(storeId, merged);
  }
  return merged;
};

/**
 * Taklifni Supabase 'staff_invitations' jadvaliga sinxronlashtirish.
 * Avval do'kon public.stores da mavjudligini ta'minlaydi (server-side RLS uchun).
 * Bir xil invitation.id uchun parallel chaqiruvlarni birlashtiradi.
 */
export const syncInvitationToCloud = async (invitation, storeMeta = null, { throwOnError = false } = {}) => {
  if (!invitation) return null;

  const invKey = invitation.id ? String(invitation.id) : null;
  if (invKey && _inFlightInviteSyncs.has(invKey)) {
    try {
      return await _inFlightInviteSyncs.get(invKey);
    } catch (e) {
      if (throwOnError) throw e;
      return null;
    }
  }

  const runSync = async () => {
    const { data: { session } } = await supabase.auth.getSession();
    const senderUserId =
      session?.user?.id ||
      (isValidUUID(invitation.fromUser?.id) ? invitation.fromUser.id : null);

    if (!senderUserId) {
      if (throwOnError && isSupabaseConfigured) {
        throw new Error("Bulutli taklif yuborish uchun avtorizatsiya sessiyasi topilmadi.");
      }
      return null;
    }

    // 1. Server RLS tekshiruvi uchun do'kon public.stores jadvalida mavjudligini ta'minlash
    if (session?.user) {
      const storeIdStr = String(invitation.storeId);
      const { data: existingStore } = await supabase
        .from('stores')
        .select('id, owner_id')
        .eq('id', storeIdStr)
        .maybeSingle();

      if (!existingStore) {
        const { error: storeErr } = await supabase.from('stores').upsert({
          id: storeIdStr,
          name: (storeMeta?.name || invitation.storeName || 'Savatchi Do‘koni').trim() || 'Savatchi Do‘koni',
          type: storeMeta?.type || invitation.storeType || 'food',
          owner_id: session.user.id,
          owner_email: (session.user.email || invitation.fromUser?.email || '').trim().toLowerCase() || null,
          owner_name: invitation.fromUser?.name || null,
          updated_at: new Date().toISOString()
        }, { onConflict: 'id' });

        if (storeErr) {
          console.warn('[syncInvitationToCloud] stores.upsert ogohlantirishi:', storeErr.message);
          if (throwOnError) {
            throw new Error(`Do‘konni serverda tasdiqlab bo‘lmadi: ${storeErr.message}`);
          }
          return null;
        }
      } else if (existingStore.owner_id !== session.user.id) {
        const msg = "Xavfsizlik xatosi: Ushbu do'kon boshqa egaga tegishli.";
        if (throwOnError) throw new Error(msg);
        return null;
      }
    }

    const isIdUuid = isValidUUID(invitation.id);

    const payload = {
      id: isIdUuid ? invitation.id : undefined,
      store_id: String(invitation.storeId),
      store_name: invitation.storeName || 'Savatchi Do‘koni',
      store_type: invitation.storeType || 'food',
      from_user_id: senderUserId,
      from_user_name: invitation.fromUser?.name || 'Do‘kon egasi',
      from_user_email: (invitation.fromUser?.email || session?.user?.email || '').trim().toLowerCase(),
      to_user_id: isValidUUID(invitation.toUser?.id) ? invitation.toUser.id : null,
      to_email: (invitation.toUser?.email || '').trim().toLowerCase(),
      initial_role: 'Xodim',
      status: 'Kutilmoqda'
    };

    const { data, error } = await supabase
      .from('staff_invitations')
      .upsert(payload, { onConflict: 'id' })
      .select()
      .maybeSingle();

    if (error) {
      console.warn('Supabase cloud invitation insert note:', error.message);
      if (throwOnError) {
        throw new Error(`Taklifni bulutga saqlab bo‘lmadi: ${error.message}`);
      }
      return null;
    }
    return data;
  };

  const promise = runSync();
  if (invKey) _inFlightInviteSyncs.set(invKey, promise);

  try {
    return await promise;
  } catch (e) {
    if (throwOnError) throw e;
    return null;
  } finally {
    if (invKey) _inFlightInviteSyncs.delete(invKey);
  }
};

const mapCloudInvitationRow = (row) => ({
  id: row.id,
  type: 'staff_invitation',
  storeId: row.store_id,
  storeName: row.store_name,
  storeType: row.store_type,
  fromUser: {
    id: row.from_user_id,
    name: row.from_user_name || 'Do‘kon egasi',
    email: row.from_user_email
  },
  toUser: {
    id: row.to_user_id,
    email: row.to_email,
    name: row.to_email ? row.to_email.split('@')[0] : 'Xodim'
  },
  initialRole: row.initial_role || 'Xodim',
  status: row.status,
  createdAt: row.created_at,
  respondedAt: row.responded_at
});

const mergeMappedInvitationIntoList = (prev, mapped) => ({
  ...prev,
  ...mapped,
  fromUser: { ...(prev.fromUser || {}), ...mapped.fromUser },
  toUser: { ...(prev.toUser || {}), ...mapped.toUser, name: prev.toUser?.name || mapped.toUser.name }
});

/**
 * Realtime hodisasidan kelgan bitta staff_invitations qatorini mahalliy pochta keshiga yozish
 */
export const syncSingleInvitationRowToLocalStorage = (row, { silent = false } = {}) => {
  if (!row || !row.id) return false;
  const mapped = mapCloudInvitationRow(row);
  const allStored = getAllMailMessages();
  const storedIdx = allStored.findIndex((m) => m.id === row.id);
  let changed = false;

  if (storedIdx < 0) {
    allStored.unshift(mapped);
    changed = true;
  } else {
    const prev = allStored[storedIdx];
    if (
      prev.status !== mapped.status ||
      prev.respondedAt !== mapped.respondedAt ||
      prev.toUser?.id !== mapped.toUser?.id ||
      prev.storeId !== mapped.storeId
    ) {
      allStored[storedIdx] = mergeMappedInvitationIntoList(prev, mapped);
      changed = true;
    }
  }

  if (changed) {
    saveMailMessages(allStored, { silent });
  }
  return changed;
};

const _inFlightMailFetches = new Map();
const _lastMailFetchTimes = new Map();
const MAIL_FETCH_TTL_MS = 3000;

export const invalidateMailFetchCache = (user = null) => {
  if (!user) {
    _lastMailFetchTimes.clear();
    _inFlightMailFetches.clear();
    return;
  }
  const userEmail = (user.email || '').trim().toLowerCase();
  const userId = user.id || user.uid || user.sub;
  const fetchKey = `${userId || ''}|${userEmail || ''}`;
  _lastMailFetchTimes.delete(fetchKey);
  _inFlightMailFetches.delete(fetchKey);
};

/**
 * Multi-device pochta xabarlarini asinxron olish:
 * Supabase cloud 'staff_invitations' jadvalidan va mahalliy keshdan birlashtirib qaytaradi,
 * hamda yangi/o'zgargan/o'chirilgan holatlarni mahalliy xotirada yangilaydi.
 */
export const getUserMailMessagesAsync = async (user, { silent = true, force = false, useCache = false } = {}) => {
  const localMessages = getUserMailMessages(user);
  if (!user) return localMessages;

  const userEmail = (user.email || '').trim().toLowerCase();
  const userId = user.id || user.uid || user.sub;
  if (!userEmail && !userId) return localMessages;

  const fetchKey = `${userId || ''}|${userEmail || ''}`;
  if (!force) {
    const existing = _inFlightMailFetches.get(fetchKey);
    if (existing) {
      return await existing;
    }
    if (useCache && localMessages.length > 0) {
      const lastAt = _lastMailFetchTimes.get(fetchKey) || 0;
      if (Date.now() - lastAt < MAIL_FETCH_TTL_MS) {
        return localMessages;
      }
    }
  }

  const fetchPromise = (async () => {
    try {
      let hasActiveSession = false;
      try {
        const { data: sessData } = await supabase.auth.getSession();
        hasActiveSession = Boolean(sessData?.session?.user);
      } catch (e) {}

      let queryBuilder = supabase
        .from('staff_invitations')
        .select('*')
        .order('created_at', { ascending: false });

      if (userEmail && isValidUUID(userId)) {
        queryBuilder = queryBuilder.or(`to_email.ilike.${userEmail},from_user_id.eq.${userId},to_user_id.eq.${userId}`);
      } else if (userEmail) {
        queryBuilder = queryBuilder.ilike('to_email', userEmail);
      } else if (isValidUUID(userId)) {
        queryBuilder = queryBuilder.or(`from_user_id.eq.${userId},to_user_id.eq.${userId}`);
      }

      const { data, error } = await queryBuilder;

      if (!error && Array.isArray(data)) {
        _lastMailFetchTimes.set(fetchKey, Date.now());
        const cloudIds = new Set(data.map((r) => r.id).filter(Boolean));
        const merged = [...localMessages];
        const allStored = getAllMailMessages();
        let storageChanged = false;

        data.forEach((row) => {
          const mapped = mapCloudInvitationRow(row);

          const idx = merged.findIndex((m) => m.id === row.id);
          if (idx >= 0) {
            merged[idx] = mergeMappedInvitationIntoList(merged[idx], mapped);
          } else {
            merged.push(mapped);
          }

          const storedIdx = allStored.findIndex((m) => m.id === row.id);
          if (storedIdx < 0) {
            allStored.unshift(mapped);
            storageChanged = true;
          } else {
            const prev = allStored[storedIdx];
            if (
              prev.status !== mapped.status ||
              prev.respondedAt !== mapped.respondedAt ||
              prev.toUser?.id !== mapped.toUser?.id
            ) {
              allStored[storedIdx] = mergeMappedInvitationIntoList(prev, mapped);
              storageChanged = true;
            }
          }
        });

        let finalMerged = merged;
        let finalAllStored = allStored;

        // Cloud'da muvaffaqiyatli sessiya bilan o'qilganda endi bazada mavjud bo'lmagan eski UUID takliflarni tozalash
        if (hasActiveSession) {
          const shouldPruneMissing = (m) => {
            if (m.type !== 'staff_invitation' || !isValidUUID(m.id)) return false;
            if (cloudIds.has(m.id) || _inFlightInviteSyncs.has(String(m.id))) return false;
            const { isSender, isRecipient } = matchInvitationParticipant(m, user);
            return isSender || isRecipient;
          };

          const cleanedMerged = merged.filter((m) => !shouldPruneMissing(m));
          const cleanedStored = allStored.filter((m) => !shouldPruneMissing(m));
          if (cleanedStored.length !== allStored.length) {
            storageChanged = true;
          }
          finalMerged = cleanedMerged;
          finalAllStored = cleanedStored;
        }

        if (storageChanged) {
          // Default silent=true: MailboxModal ochilishida cheksiz loop bo'lmasin
          saveMailMessages(finalAllStored, { silent });
        }
        return finalMerged;
      }
    } catch (e) {}

    return localMessages;
  })();

  _inFlightMailFetches.set(fetchKey, fetchPromise);
  try {
    return await fetchPromise;
  } finally {
    if (_inFlightMailFetches.get(fetchKey) === fetchPromise) {
      _inFlightMailFetches.delete(fetchKey);
    }
  }
};

/**
 * Multi-device do'kon xodimlari ro'yxatini asinxron olish:
 * Supabase cloud 'store_employees' jadvalini mahalliy xodimlar ro'yxati bilan sinxronlashtiradi.
 */
export const getStoreEmployeesAsync = async (storeId, ownerIdHint = null) => {
  const localEmployees = getStoreEmployeesFromStorage(storeId);
  if (!storeId) return localEmployees;

  const deletedList = getCombinedDeletedEmployees(storeId, ownerIdHint);

  try {
    const { data, error } = await supabase
      .from('store_employees')
      .select('*')
      .eq('store_id', storeId);

    if (!error && Array.isArray(data)) {
      const merged = localEmployees.filter((e) => !isEmployeeInDeletedList(e, deletedList));
      let updated = merged.length !== localEmployees.length;

      data.forEach((dbEmp) => {
        if (isEmployeeInDeletedList({ id: dbEmp.id, accountId: dbEmp.user_id, email: dbEmp.email }, deletedList)) {
          return;
        }
        const exists = merged.some(
          (e) =>
            (e.email && dbEmp.email && e.email.toLowerCase() === dbEmp.email.toLowerCase()) ||
            (e.id === dbEmp.id || e.accountId === dbEmp.user_id)
        );

        if (!exists) {
          merged.push({
            id: dbEmp.id,
            accountId: dbEmp.user_id,
            name: dbEmp.name,
            email: dbEmp.email,
            phone: dbEmp.phone || '',
            role: dbEmp.role || 'Xodim',
            status: dbEmp.status || 'Faol',
            storeId: dbEmp.store_id,
            ownerId: dbEmp.owner_id,
            joinedAt: dbEmp.joined_at
          });
          updated = true;
        }
      });

      if (updated) {
        saveStoreEmployeesToStorage(storeId, merged);
      }
      return merged;
    }
  } catch (e) {}

  return localEmployees;
};

/**
 * Owner-Wide Staffing (2.0): Owner'ga tegishli barcha faol xodimlarni
 * Supabase cloud 'store_employees' jadvalidagi owner_id bo'yicha olish.
 * Cloud so'rovi muvaffaqiyatli bo'lganligini ham qaytaradi ({ ok, employees }).
 */
export const fetchOwnerEmployeesCloud = async (ownerUUID) => {
  if (!ownerUUID || !isValidUUID(ownerUUID) || !isSupabaseConfigured) {
    return { ok: false, employees: [] };
  }
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.user) {
      return { ok: false, employees: [] };
    }

    const { data, error } = await supabase
      .from('store_employees')
      .select('*')
      .eq('owner_id', ownerUUID)
      .eq('status', 'Faol');

    if (error || !Array.isArray(data)) {
      return { ok: false, employees: [] };
    }

    const deletedOwnerWide = readDeletedListFromKey(getOwnerDeletedEmployeesKey(ownerUUID));
    const list = [];
    data.forEach((dbEmp) => {
      const candidate = {
        id: dbEmp.id,
        accountId: dbEmp.user_id,
        userId: dbEmp.user_id,
        name: dbEmp.name,
        email: dbEmp.email,
        phone: dbEmp.phone || '',
        role: dbEmp.role || 'Xodim',
        status: dbEmp.status || 'Faol',
        storeId: dbEmp.store_id,
        ownerId: dbEmp.owner_id,
        joinedAt: dbEmp.joined_at
      };
      if (isEmployeeInDeletedList(candidate, deletedOwnerWide)) return;
      // Bir xodimda bir nechta eski yozuv bo'lsa dublikat qo'shmaslik
      if (!list.some((existing) => isEmployeeMatch(existing, candidate))) {
        list.push(candidate);
      }
    });

    return { ok: true, employees: list };
  } catch (e) {
    return { ok: false, employees: [] };
  }
};

/**
 * Backward-compatible array wrapper
 */
export const getOwnerEmployeesAsync = async (ownerUUID) => {
  const res = await fetchOwnerEmployeesCloud(ownerUUID);
  return res.ok ? res.employees : [];
};

/**
 * Xodimning boshqa qurilmadagi faol sessiyasida serverdan real a'zolikni tekshirish
 */
export const verifyEmployeeMembershipCloud = async (userId, userEmail, ownerId) => {
  if (!isSupabaseConfigured || !isValidUUID(userId) || !isValidUUID(ownerId)) {
    return { ok: false, isMember: true, memberships: [] };
  }
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.user || session.user.id !== userId) {
      return { ok: false, isMember: true, memberships: [] };
    }

    const { data, error } = await supabase
      .from('store_employees')
      .select('id, store_id, owner_id, user_id, email, role, status')
      .eq('owner_id', ownerId)
      .eq('status', 'Faol');

    if (error || !Array.isArray(data)) {
      return { ok: false, isMember: true, memberships: [] };
    }

    const normEmail = (userEmail || '').trim().toLowerCase();
    const myRows = data.filter(
      (row) =>
        (row.user_id && String(row.user_id) === String(userId)) ||
        (normEmail && row.email && row.email.trim().toLowerCase() === normEmail)
    );

    return {
      ok: true,
      isMember: myRows.length > 0,
      memberships: myRows
    };
  } catch (e) {
    return { ok: false, isMember: true, memberships: [] };
  }
};

/**
 * Do'kon egasi tomonidan xodimni Supabase cloud'dan Owner-Wide o'chirish (RPC orqali)
 */
export const removeStoreEmployeeCloud = async (storeId, employee) => {
  if (!storeId || !employee) return null;
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.user) return null;

    const candidateUuid =
      (isValidUUID(employee.accountId) ? employee.accountId.trim() : null) ||
      (isValidUUID(employee.userId) ? employee.userId.trim() : null) ||
      (isValidUUID(employee.id) ? employee.id.trim() : null);

    const empEmail = (employee.email || '').trim().toLowerCase();

    const { data, error } = await supabase.rpc('remove_store_employee_rpc', {
      p_store_id: String(storeId),
      p_employee_id: candidateUuid,
      p_employee_email: empEmail || null
    });

    if (error) {
      console.warn('remove_store_employee_rpc warning:', error.message);
      return { ok: false, error: error.message };
    }
    return data || { ok: true };
  } catch (e) {
    // Offline fallback
    return null;
  }
};
