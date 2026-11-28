// test_two_way_invitation_delete.cjs
// SAVATCHI — Xodimlik taklifini ikki tomondan o'chirish (A–J) kompleks testlari
const assert = require('assert');
const fs = require('fs');
const Module = require('module');

console.log('================================================================');
console.log('SAVATCHI: TWO-WAY INVITATION DELETE & SYNC TEST SUITE');
console.log('================================================================');

let passed = 0;
let failed = 0;

function runTest(name, fn) {
  try {
    const res = fn();
    if (res && typeof res.then === 'function') {
      return res
        .then(() => {
          console.log(`✅ [PASS] ${name}`);
          passed++;
        })
        .catch((err) => {
          console.error(`❌ [FAIL] ${name}`);
          console.error('  ', err.stack || err.message || err);
          failed++;
        });
    }
    console.log(`✅ [PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`❌ [FAIL] ${name}`);
    console.error('  ', err.stack || err.message || err);
    failed++;
  }
  return Promise.resolve();
}

// =====================================================================
// MULTI-DEVICE ISOLATED STORAGE & IN-MEMORY CLOUD DB SIMULATION
// =====================================================================
class LocalStorageMock {
  constructor() {
    this.store = {};
  }
  getItem(key) {
    return Object.prototype.hasOwnProperty.call(this.store, key) ? this.store[key] : null;
  }
  setItem(key, value) {
    this.store[key] = String(value);
  }
  removeItem(key) {
    delete this.store[key];
  }
  clear() {
    this.store = {};
  }
}

const dispatchedEvents = [];
globalThis.localStorage = new LocalStorageMock();
globalThis.window = {
  dispatchEvent: (evt) => {
    dispatchedEvents.push(evt);
    return true;
  },
  addEventListener: () => {},
  removeEventListener: () => {}
};
globalThis.CustomEvent = class CustomEvent {
  constructor(name, options) {
    this.type = name;
    this.name = name;
    this.detail = options?.detail;
  }
};

// Cloud database simulation (represents Production Supabase tables)
let cloudDB = {
  stores: [],
  staff_invitations: [],
  store_employees: []
};
let activeSessionUser = null;
let rpcMissingMode = false; // Simulate environment before 20261129 migration is applied
let forceNetworkFailure = false;

const isRowVisibleToUser = (row, user) => {
  if (!user) return false;
  const uid = user.id;
  const email = (user.email || '').trim().toLowerCase();
  return (
    row.from_user_id === uid ||
    row.to_user_id === uid ||
    (email && row.to_email && row.to_email.trim().toLowerCase() === email)
  );
};

const makeCloudSupabaseMock = () => ({
  auth: {
    getSession: async () => ({
      data: { session: activeSessionUser ? { user: activeSessionUser } : null }
    })
  },
  rpc: async (fnName, params) => {
    if (forceNetworkFailure) {
      return { data: null, error: { message: 'Network connection lost' } };
    }
    if (fnName === 'delete_staff_invitation_rpc') {
      if (rpcMissingMode) {
        return {
          data: null,
          error: { code: 'PGRST202', message: 'Could not find the function public.delete_staff_invitation_rpc' }
        };
      }
      if (!activeSessionUser) {
        return { data: null, error: { message: 'Avtorizatsiya talab etiladi!' } };
      }
      const inv = cloudDB.staff_invitations.find((r) => r.id === params.p_invitation_id);
      if (!inv) {
        return { data: null, error: { message: 'Taklif topilmadi!' } };
      }
      const uid = activeSessionUser.id;
      const email = (activeSessionUser.email || '').trim().toLowerCase();
      const isSender = inv.from_user_id === uid;
      const isRecipient =
        (inv.to_user_id && inv.to_user_id === uid) ||
        (inv.to_email && email && inv.to_email.trim().toLowerCase() === email);
      if (!isSender && !isRecipient) {
        return { data: null, error: { message: "Sizda ushbu taklifni o'chirish huquqi yo'q!" } };
      }
      if (isSender && !isRecipient) {
        const store = cloudDB.stores.find((s) => s.id === inv.store_id);
        if (store && store.owner_id !== uid) {
          return { data: null, error: { message: "Xavfsizlik xatosi: Siz ushbu do'konning egasi emassiz!" } };
        }
      }
      if (inv.status === 'Qabul qilindi') {
        return { data: null, error: { message: "Qabul qilingan taklifni o'chirib bo'lmaydi!" } };
      }
      if (inv.status === 'Bekor qilindi' || inv.status === 'O‘chirilgan') {
        return { data: { success: true, alreadyDeleted: true, id: inv.id, status: inv.status }, error: null };
      }
      if (inv.status !== 'Kutilmoqda') {
        return { data: null, error: { message: `Faqat kutilayotgan takliflarni o'chirish mumkin (${inv.status})` } };
      }
      inv.status = 'Bekor qilindi';
      inv.responded_at = new Date().toISOString();
      return {
        data: { success: true, alreadyDeleted: false, id: inv.id, storeId: inv.store_id, status: 'Bekor qilindi' },
        error: null
      };
    }

    if (fnName === 'accept_staff_invitation_rpc') {
      const inv = cloudDB.staff_invitations.find((r) => r.id === params.p_invitation_id);
      if (!inv) return { data: null, error: { message: 'Taklif topilmadi!' } };
      if (inv.status !== 'Kutilmoqda') {
        return { data: null, error: { message: `Ushbu taklif allaqachon ko'rib chiqilgan (Holati: ${inv.status})` } };
      }
      inv.status = 'Qabul qilindi';
      inv.to_user_id = activeSessionUser.id;
      inv.responded_at = new Date().toISOString();
      const empId = 'eeeeeeee-0000-4000-8000-000000000001';
      cloudDB.store_employees.push({
        id: empId,
        store_id: inv.store_id,
        owner_id: inv.from_user_id,
        user_id: activeSessionUser.id,
        email: activeSessionUser.email,
        role: 'Xodim',
        status: 'Faol'
      });
      return {
        data: { success: true, storeId: inv.store_id, ownerId: inv.from_user_id, employeeId: empId, role: 'Xodim' },
        error: null
      };
    }

    return { data: null, error: { message: 'Unknown RPC: ' + fnName } };
  },
  from: (table) => ({
    select: () => {
      const filters = {};
      const builder = {
        order: () => builder,
        or: () => builder,
        ilike: () => builder,
        eq: (col, val) => {
          filters[col] = val;
          return builder;
        },
        maybeSingle: async () => {
          if (forceNetworkFailure) return { data: null, error: { message: 'Network error' } };
          let rows = cloudDB[table] || [];
          Object.entries(filters).forEach(([k, v]) => {
            rows = rows.filter((r) => r[k] === v);
          });
          if (table === 'staff_invitations') {
            rows = rows.filter((r) => isRowVisibleToUser(r, activeSessionUser));
          }
          return { data: rows[0] || null, error: null };
        },
        then: (resolve, reject) => {
          if (forceNetworkFailure) {
            return Promise.resolve({ data: null, error: { message: 'Network error' } }).then(resolve, reject);
          }
          let rows = cloudDB[table] || [];
          Object.entries(filters).forEach(([k, v]) => {
            rows = rows.filter((r) => r[k] === v);
          });
          if (table === 'staff_invitations') {
            rows = rows.filter((r) => isRowVisibleToUser(r, activeSessionUser));
          }
          return Promise.resolve({ data: rows.map((r) => ({ ...r })), error: null }).then(resolve, reject);
        }
      };
      return builder;
    },
    upsert: (payload) => ({
      select: () => ({
        maybeSingle: async () => {
          if (forceNetworkFailure) return { data: null, error: { message: 'Network error' } };
          if (table === 'stores') {
            const idx = cloudDB.stores.findIndex((s) => s.id === payload.id);
            if (idx >= 0) cloudDB.stores[idx] = { ...cloudDB.stores[idx], ...payload };
            else cloudDB.stores.push({ ...payload });
            return { data: payload, error: null };
          }
          if (table === 'staff_invitations') {
            const idx = cloudDB.staff_invitations.findIndex((r) => r.id === payload.id);
            if (idx >= 0) cloudDB.staff_invitations[idx] = { ...cloudDB.staff_invitations[idx], ...payload };
            else cloudDB.staff_invitations.push({ ...payload, created_at: new Date().toISOString() });
            return { data: payload, error: null };
          }
          return { data: null, error: null };
        }
      })
    }),
    update: (patch) => {
      const filters = {};
      const execUpdate = async () => {
        if (forceNetworkFailure) return { data: null, error: { message: 'Network error' } };
        if (table !== 'staff_invitations') return { data: [], error: null };
        const matched = cloudDB.staff_invitations.filter((r) => {
          if (!isRowVisibleToUser(r, activeSessionUser)) return false;
          return Object.entries(filters).every(([k, v]) => r[k] === v);
        });
        matched.forEach((r) => Object.assign(r, patch));
        return { data: matched.map((r) => ({ ...r })), error: null };
      };
      const chain = {
        eq: (col, val) => {
          filters[col] = val;
          return chain;
        },
        select: () => execUpdate(),
        then: (resolve, reject) => execUpdate().then(resolve, reject)
      };
      return chain;
    }
  })
});

const mockSupabase = makeCloudSupabaseMock();
globalThis.__TWO_WAY_MOCK_SB__ = mockSupabase;

if (typeof Module.registerHooks === 'function') {
  Module.registerHooks({
    load(url, context, nextLoad) {
      if (url.endsWith('/src/lib/supabase.js')) {
        return {
          shortCircuit: true,
          format: 'module',
          source: `
            export const isSupabaseConfigured = true;
            export const supabase = {
              auth: { getSession: (...a) => globalThis.__TWO_WAY_MOCK_SB__.auth.getSession(...a) },
              rpc: (...a) => globalThis.__TWO_WAY_MOCK_SB__.rpc(...a),
              from: (...a) => globalThis.__TWO_WAY_MOCK_SB__.from(...a)
            };
          `
        };
      }
      return nextLoad(url, context);
    }
  });
}

const OWNER1 = {
  id: '11111111-1111-4111-8111-111111111111',
  uid: '11111111-1111-4111-8111-111111111111',
  email: 'owner1@savatchi.uz',
  displayName: 'Owner 1',
  role: "Do'kon egasi"
};
const OWNER2 = {
  id: '22222222-2222-4222-8222-222222222222',
  uid: '22222222-2222-4222-8222-222222222222',
  email: 'owner2@savatchi.uz',
  displayName: 'Owner 2',
  role: "Do'kon egasi"
};
const EMP1 = {
  id: '33333333-3333-4333-8333-333333333333',
  uid: '33333333-3333-4333-8333-333333333333',
  email: 'emp1@savatchi.uz',
  displayName: 'Xodim 1',
  role: 'Foydalanuvchi'
};
const STRANGER = {
  id: '99999999-9999-4999-8999-999999999999',
  uid: '99999999-9999-4999-8999-999999999999',
  email: 'stranger@savatchi.uz',
  displayName: 'Begona',
  role: 'Foydalanuvchi'
};

// Simulate MailboxModal & Employees visible list filters
const getOwnerVisiblePendingInvitations = (ms, storeId) =>
  ms.getAllMailMessages().filter(
    (m) => m.type === 'staff_invitation' && m.storeId === storeId && m.status === 'Kutilmoqda'
  );

const getRecipientVisibleInvitations = (ms, user) =>
  ms.getUserMailMessages(user).filter(
    (m) =>
      m.type === 'staff_invitation' &&
      m.status !== 'Bekor qilindi' &&
      m.status !== 'O‘chirilgan' &&
      ((user.email && (m.toUser?.email || '').toLowerCase() === user.email.toLowerCase()) ||
        (user.id && (m.toUser?.id || m.toUser?.uid) === user.id))
  );

async function main() {
  const ms = await import('./src/services/mailService.js');

  const resetAll = () => {
    globalThis.localStorage.clear();
    dispatchedEvents.length = 0;
    rpcMissingMode = false;
    forceNetworkFailure = false;
    cloudDB = {
      stores: [
        { id: 'store-o1', name: 'Owner 1 Do‘koni', type: 'food', owner_id: OWNER1.id },
        { id: 'store-o2', name: 'Owner 2 Do‘koni', type: 'food', owner_id: OWNER2.id }
      ],
      staff_invitations: [],
      store_employees: []
    };
  };

  // TEST A: Yuboruvchi pending taklifni o'chiradi
  await runTest('A. Yuboruvchi (Owner) pending taklifni o‘chiradi — Supabase va lokal yangilanadi', async () => {
    resetAll();
    activeSessionUser = OWNER1;
    const inv = ms.sendStaffInvitation({
      storeId: 'store-o1',
      storeName: 'Owner 1 Do‘koni',
      storeType: 'food',
      fromUser: OWNER1,
      targetAccount: EMP1
    });
    await ms.syncInvitationToCloud(inv, { id: 'store-o1', name: 'Owner 1 Do‘koni', type: 'food' }, { throwOnError: true });

    assert.strictEqual(getOwnerVisiblePendingInvitations(ms, 'store-o1').length, 1);

    const res = await ms.deletePendingStaffInvitation(inv.id, OWNER1);
    assert.strictEqual(res.status, 'Bekor qilindi');
    assert.strictEqual(cloudDB.staff_invitations[0].status, 'Bekor qilindi');
    assert.strictEqual(getOwnerVisiblePendingInvitations(ms, 'store-o1').length, 0);
    assert.ok(dispatchedEvents.some((e) => e.name === 'savatchi_invitation_deleted'));
    assert.ok(dispatchedEvents.some((e) => e.name === 'savatchi_mail_updated'));
  });

  // TEST B: Qabul qiluvchi (Employee) pending taklifni o'chiradi (hatto to_user_id=NULL bo'lsa ham)
  await runTest('B. Qabul qiluvchi pending taklifni o‘chiradi (to_user_id=NULL email match ham)', async () => {
    resetAll();
    const invId = 'aaaaaaaa-1111-4111-8111-000000000002';
    cloudDB.staff_invitations.push({
      id: invId,
      store_id: 'store-o1',
      store_name: 'Owner 1 Do‘koni',
      store_type: 'food',
      from_user_id: OWNER1.id,
      from_user_name: OWNER1.displayName,
      from_user_email: OWNER1.email,
      to_user_id: null, // UUID hali biriktirilmagan holat
      to_email: EMP1.email,
      initial_role: 'Xodim',
      status: 'Kutilmoqda',
      created_at: new Date().toISOString(),
      responded_at: null
    });

    activeSessionUser = EMP1;
    const loaded = await ms.getUserMailMessagesAsync(EMP1);
    assert.strictEqual(loaded.length, 1);

    await ms.deletePendingStaffInvitation(invId, EMP1);
    assert.strictEqual(cloudDB.staff_invitations[0].status, 'Bekor qilindi');
    assert.strictEqual(getRecipientVisibleInvitations(ms, EMP1).length, 0);
    assert.strictEqual(ms.getPendingInvitationsCount(EMP1), 0);
  });

  // TEST C & E & F: Yuboruvchi o'chirganda qabul qiluvchida Realtime + F5 + Boshqa qurilmada yo'qolishi
  await runTest('C+E+F. Yuboruvchi o‘chirganda qabul qiluvchida (Realtime, F5, boshqa qurilma) yo‘qoladi', async () => {
    resetAll();
    activeSessionUser = OWNER1;
    const inv = ms.sendStaffInvitation({
      storeId: 'store-o1',
      storeName: 'Owner 1 Do‘koni',
      storeType: 'food',
      fromUser: OWNER1,
      targetAccount: EMP1
    });
    await ms.syncInvitationToCloud(inv, null, { throwOnError: true });

    // Qurilma 2 (Employee) mahalliy xotirasida taklif oldin saqlangan
    const empDeviceStorage = new LocalStorageMock();
    globalThis.localStorage = empDeviceStorage;
    activeSessionUser = EMP1;
    await ms.getUserMailMessagesAsync(EMP1);
    assert.strictEqual(getRecipientVisibleInvitations(ms, EMP1).length, 1);
    assert.strictEqual(ms.getPendingInvitationsCount(EMP1), 1);

    // Qurilma 1 (Owner) taklifni o'chiradi
    const ownerDeviceStorage = new LocalStorageMock();
    globalThis.localStorage = ownerDeviceStorage;
    activeSessionUser = OWNER1;
    await ms.deletePendingStaffInvitation(inv.id, OWNER1);
    const updatedServerRow = { ...cloudDB.staff_invitations[0] };

    // Qurilma 2 (Employee): Realtime UPDATE event kelishi simulyatsiyasi
    globalThis.localStorage = empDeviceStorage;
    activeSessionUser = EMP1;
    const changed = ms.syncSingleInvitationRowToLocalStorage(updatedServerRow, { silent: false });
    assert.strictEqual(changed, true);
    assert.strictEqual(getRecipientVisibleInvitations(ms, EMP1).length, 0);
    assert.strictEqual(ms.getPendingInvitationsCount(EMP1), 0);

    // F5 (sahifa yangilash) va boshqa yangi qurilma (bo'sh localStorage)
    await ms.getUserMailMessagesAsync(EMP1);
    assert.strictEqual(getRecipientVisibleInvitations(ms, EMP1).length, 0);

    globalThis.localStorage = new LocalStorageMock(); // Yangi 3-qurilma
    await ms.getUserMailMessagesAsync(EMP1);
    assert.strictEqual(getRecipientVisibleInvitations(ms, EMP1).length, 0);
    assert.strictEqual(await ms.getPendingInvitationsCountAsync(EMP1), 0);
  });

  // TEST D: Qabul qiluvchi o'chirganda yuboruvchida ham yo'qolishi (Realtime va Offline/F5 sync)
  await runTest('D. Qabul qiluvchi o‘chirganda yuboruvchi ro‘yxatidan ham yo‘qoladi + cloud pruning', async () => {
    resetAll();
    const ownerStorage = new LocalStorageMock();
    const empStorage = new LocalStorageMock();

    // Owner taklif yuboradi
    globalThis.localStorage = ownerStorage;
    activeSessionUser = OWNER1;
    const inv = ms.sendStaffInvitation({
      storeId: 'store-o1',
      storeName: 'Owner 1 Do‘koni',
      storeType: 'food',
      fromUser: OWNER1,
      targetAccount: EMP1
    });
    await ms.syncInvitationToCloud(inv, null, { throwOnError: true });
    assert.strictEqual(getOwnerVisiblePendingInvitations(ms, 'store-o1').length, 1);

    // Employee taklifni oladi va o'chiradi
    globalThis.localStorage = empStorage;
    activeSessionUser = EMP1;
    await ms.getUserMailMessagesAsync(EMP1);
    await ms.deletePendingStaffInvitation(inv.id, EMP1);

    // Owner F5 bosadi (Realtime ishlamagan taqdirda ham getUserMailMessagesAsync orqali)
    globalThis.localStorage = ownerStorage;
    activeSessionUser = OWNER1;
    await ms.getUserMailMessagesAsync(OWNER1);
    assert.strictEqual(getOwnerVisiblePendingInvitations(ms, 'store-o1').length, 0);

    // Shuningdek, agar server bazadan qator to'liq DELETE qilingan bo'lsa ham F5 da mahalliy kesh tozalanishi
    cloudDB.staff_invitations = [];
    await ms.getUserMailMessagesAsync(OWNER1);
    assert.strictEqual(ms.getAllMailMessages().some((m) => m.id === inv.id), false, 'Serverdan butunlay o‘chgan UUID taklif keshdan tozalanishi kerak');
  });

  // TEST G: Qabul qilingan taklif va faol xodim o'chirilmasligi
  await runTest('G. Qabul qilingan taklifni o‘chirish qat’iyan bloklanadi, faol xodim saqlanadi', async () => {
    resetAll();
    activeSessionUser = OWNER1;
    const inv = ms.sendStaffInvitation({
      storeId: 'store-o1',
      storeName: 'Owner 1 Do‘koni',
      storeType: 'food',
      fromUser: OWNER1,
      targetAccount: EMP1
    });
    await ms.syncInvitationToCloud(inv, null, { throwOnError: true });

    // Employee qabul qiladi
    activeSessionUser = EMP1;
    await ms.acceptStaffInvitation(inv.id, EMP1);
    assert.strictEqual(cloudDB.store_employees.length, 1);

    // Endi Owner ham, Employee ham qabul qilingan taklifni deletePendingStaffInvitation bilan o'chirolmasligi kerak
    activeSessionUser = OWNER1;
    await assert.rejects(
      () => ms.deletePendingStaffInvitation(inv.id, OWNER1),
      /Qabul qilingan taklifni/
    );
    activeSessionUser = EMP1;
    await assert.rejects(
      () => ms.deletePendingStaffInvitation(inv.id, EMP1),
      /Qabul qilingan taklifni/
    );

    // Fallback race condition: local keshda hali 'Kutilmoqda', lekin serverda allaqachon 'Qabul qilindi'
    rpcMissingMode = true;
    const msgs = ms.getAllMailMessages();
    const idx = msgs.findIndex((m) => m.id === inv.id);
    msgs[idx].status = 'Kutilmoqda'; // Eskirgan tab simulyatsiyasi
    ms.saveMailMessages(msgs);

    activeSessionUser = OWNER1;
    await assert.rejects(
      () => ms.deletePendingStaffInvitation(inv.id, OWNER1),
      /allaqachon qabul qilingan/
    );
    assert.strictEqual(cloudDB.store_employees.length, 1, 'Faol xodim saqlanib qolishi shart');
    assert.strictEqual(cloudDB.staff_invitations[0].status, 'Qabul qilindi');
  });

  // TEST H: Ruxsatsiz foydalanuvchi / boshqa do'kon taklifini o'chira olmasligi
  await runTest('H. Begona foydalanuvchi va boshqa do‘kon egasi taklifni o‘chira olmasligi (Isolation)', async () => {
    resetAll();
    activeSessionUser = OWNER1;
    const invO1 = ms.sendStaffInvitation({
      storeId: 'store-o1',
      storeName: 'Owner 1 Do‘koni',
      storeType: 'food',
      fromUser: OWNER1,
      targetAccount: EMP1
    });
    await ms.syncInvitationToCloud(invO1, null, { throwOnError: true });

    // Boshqa do'kon egasi (OWNER2) va begona (STRANGER)
    activeSessionUser = OWNER2;
    await assert.rejects(() => ms.deletePendingStaffInvitation(invO1.id, OWNER2), /huquqi yo‘q|Taklif topilmadi/);

    activeSessionUser = STRANGER;
    await assert.rejects(() => ms.deletePendingStaffInvitation(invO1.id, STRANGER), /huquqi yo‘q|Taklif topilmadi/);

    assert.strictEqual(cloudDB.staff_invitations[0].status, 'Kutilmoqda');
  });

  // TEST I1: Server/tarmoq xatosi bo'lsa mahalliy taklif o'chirilmasligi + fallback rejimi
  await runTest('I1. Supabase xatosida no-false-delete va RPC bo‘lmaganda fallback UPDATE ishlashi', async () => {
    resetAll();
    activeSessionUser = OWNER1;
    const inv = ms.sendStaffInvitation({
      storeId: 'store-o1',
      storeName: 'Owner 1 Do‘koni',
      storeType: 'food',
      fromUser: OWNER1,
      targetAccount: EMP1
    });
    await ms.syncInvitationToCloud(inv, null, { throwOnError: true });

    // Tarmoq xatosi -> localStorage ham o'zgarmasligi kerak
    forceNetworkFailure = true;
    await assert.rejects(() => ms.deletePendingStaffInvitation(inv.id, OWNER1));
    assert.strictEqual(getOwnerVisiblePendingInvitations(ms, 'store-o1').length, 1);

    // Fallback rejim (20261129 migratsiyasi hali Production'da yo'q deb faraz qilamiz)
    forceNetworkFailure = false;
    rpcMissingMode = true;
    const res = await ms.deletePendingStaffInvitation(inv.id, OWNER1);
    assert.strictEqual(res.status, 'Bekor qilindi');
    assert.strictEqual(cloudDB.staff_invitations[0].status, 'Bekor qilindi');
    assert.strictEqual(getOwnerVisiblePendingInvitations(ms, 'store-o1').length, 0);
  });

  // TEST I2: O'chirilgandan keyin qayta taklif yuborish, va o'chirilgan taklifni qabul/rad qilib bo'lmasligi + rad etish ishlashi
  await runTest('I2. O‘chirilgan taklifni qabul/rad qilib bo‘lmaydi, qayta taklif ishlaydi, rejectStaffInvitation buzilmagan', async () => {
    resetAll();
    activeSessionUser = OWNER1;
    const inv1 = ms.sendStaffInvitation({
      storeId: 'store-o1',
      storeName: 'Owner 1 Do‘koni',
      storeType: 'food',
      fromUser: OWNER1,
      targetAccount: EMP1
    });
    await ms.syncInvitationToCloud(inv1, null, { throwOnError: true });
    await ms.deletePendingStaffInvitation(inv1.id, OWNER1);

    // Endi Employee o'chirilgan taklifni qabul yoki rad eta olmasligi kerak
    activeSessionUser = EMP1;
    await assert.rejects(() => ms.acceptStaffInvitation(inv1.id, EMP1), /ko'rib chiqilgan|Bekor qilindi/);
    await assert.rejects(() => ms.rejectStaffInvitation(inv1.id, EMP1), /ko‘rib chiqilgan|Bekor qilindi/);

    // Owner xodimni yana taklif qila oladi (pending bloklab qo'ymaydi)
    activeSessionUser = OWNER1;
    const inv2 = ms.sendStaffInvitation({
      storeId: 'store-o1',
      storeName: 'Owner 1 Do‘koni',
      storeType: 'food',
      fromUser: OWNER1,
      targetAccount: EMP1
    });
    await ms.syncInvitationToCloud(inv2, null, { throwOnError: true });

    // Employee yangi taklifni oddiy rad eta oladi (rejectStaffInvitation buzilmagan)
    activeSessionUser = EMP1;
    const rejected = await ms.rejectStaffInvitation(inv2.id, EMP1);
    assert.strictEqual(rejected.status, 'Rad etildi');
  });

  // TEST J: UI va Migration statik tekshiruvlari
  await runTest('J. Employees.jsx, MailboxModal.jsx, StoreContext.jsx va Migration fayl tekshiruvlari', () => {
    const empJsx = fs.readFileSync('./src/pages/Employees.jsx', 'utf8');
    const mbJsx = fs.readFileSync('./src/components/MailboxModal.jsx', 'utf8');
    const ctxJsx = fs.readFileSync('./src/context/StoreContext.jsx', 'utf8');
    const migSql = fs.readFileSync('./supabase/migrations/20261129_invitation_two_way_delete.sql', 'utf8');

    assert.ok(empJsx.includes('handleDeletePendingInvitation'), 'Employees.jsx da handleDeletePendingInvitation bo‘lishi kerak');
    assert.ok(empJsx.includes("inv.status === 'Kutilmoqda'"), 'Employees.jsx faqat Kutilmoqda taklifda tugma chiqarishi kerak');
    assert.ok(empJsx.includes('savatchi_invitation_deleted'), 'Employees.jsx deleted event tinglashi kerak');

    assert.ok(mbJsx.includes('handleDelete'), 'MailboxModal.jsx da handleDelete bo‘lishi kerak');
    assert.ok(mbJsx.includes('Array.isArray(cloudMsgs)'), 'MailboxModal bo‘sh cloud ro‘yxatni ham yangilashi kerak');
    assert.ok(mbJsx.includes("m.status === 'Bekor qilindi'"), 'MailboxModal o‘chirilgan takliflarni ro‘yxatdan yashirishi kerak');

    assert.ok(ctxJsx.includes('user_invitations_sync_'), 'StoreContext global staff_invitations Realtime kanali bo‘lishi kerak');
    assert.ok(ctxJsx.includes('syncSingleInvitationRowToLocalStorage'), 'StoreContext Realtime yangilash helperini chaqirishi kerak');

    assert.ok(migSql.includes('CREATE OR REPLACE FUNCTION public.delete_staff_invitation_rpc'), 'RPC mavjud');
    assert.ok(migSql.includes("IF v_invitation.status = 'Qabul qilindi'"), 'Migration Qabul qilindi ni bloklashi kerak');
    assert.ok(migSql.includes('protect_staff_invitation_immutable_fields'), 'Migration immutable fields triggeriga ega');
  });

  console.log('\n================================================================');
  console.log(`NATIJA: ${passed}/${passed + failed} ta test muvaffaqiyatli o‘tdi!`);
  console.log('================================================================');
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
