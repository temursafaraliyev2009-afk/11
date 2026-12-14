// src/utils/authLoginHelper.js
// Savatchi — Supabase Auth uchun qat'iy kirish, ro'yxatdan o'tish va
// haqiqiy oldingi autentifikatsiyaga asoslangan oflayn tiklash yordamchisi.

export const OFFLINE_AUTH_PROOF_KEY = 'savatchi_offline_auth_verified';
export const OFFLINE_DEMO_MODE_KEY = 'savatchi_demo_mode';

function isNetworkLikeAuthError(err) {
  if (!err) return false;
  const msg = String(err.message || err.error_description || err || '').toLowerCase();
  return (
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network request failed') ||
    msg.includes('load failed') ||
    msg.includes('fetcherror') ||
    msg.includes('timeout') ||
    msg.includes('timed out') ||
    msg.includes('econnrefused') ||
    msg.includes('enotfound') ||
    msg.includes('offline')
  );
}

/**
 * Faqat haqiqiy Supabase session tasdiqlangandan keyin oflayn tiklash dalilini saqlaydi.
 */
export function saveVerifiedOfflineAuthProof({
  userId,
  email,
  role = 'Foydalanuvchi',
  displayName = '',
  storage = typeof localStorage !== 'undefined' ? localStorage : null
}) {
  if (!storage || !userId || !email) return;
  const normalizedEmail = String(email).trim().toLowerCase();
  if (!normalizedEmail) return;
  try {
    storage.setItem(
      OFFLINE_AUTH_PROOF_KEY,
      JSON.stringify({
        userId: String(userId),
        email: normalizedEmail,
        role: role || 'Foydalanuvchi',
        displayName: displayName || normalizedEmail.split('@')[0],
        verifiedAt: new Date().toISOString()
      })
    );
  } catch (e) {}
}

export function clearVerifiedOfflineAuthProof(
  storage = typeof localStorage !== 'undefined' ? localStorage : null
) {
  try {
    storage?.removeItem(OFFLINE_AUTH_PROOF_KEY);
  } catch (e) {}
}

function readVerifiedOfflineAuthProof(storage) {
  if (!storage) return null;
  try {
    const raw = storage.getItem(OFFLINE_AUTH_PROOF_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.userId || !parsed.email || !parsed.verifiedAt) return null;
    return {
      ...parsed,
      userId: String(parsed.userId),
      email: String(parsed.email).trim().toLowerCase()
    };
  } catch (e) {
    return null;
  }
}

/**
 * getSession() session=null qaytarganda oflayn tiklashga ruxsat beriladimi yo'qmi hal qiladi.
 * Qoida:
 * - Supabase sozlangan muhitda faqat savatchi_saved_email yoki local account mavjudligi bilan KIRITILMAYDI.
 * - Oflayn tiklash faqat haqiqiy oflayn/tarmoq uzilgan holatda VA avvalgi tasdiqlangan auth proof mavjud bo'lgandagina ishlaydi.
 * - Demo rejim faqat sozlanmagan lokal muhitda aniq OFFLINE_DEMO_MODE_KEY bilan ishlaydi.
 */
export function resolveOfflineFallbackSession({
  isConfigured,
  hasSession,
  rememberMe,
  isOnline = typeof navigator !== 'undefined' ? navigator.onLine : true,
  getSessionError = null,
  storage = typeof localStorage !== 'undefined' ? localStorage : null,
  findAccountByIdentifier = null
}) {
  if (hasSession || !rememberMe || !storage) return null;

  const savedEmail = String(storage.getItem('savatchi_saved_email') || '').trim().toLowerCase();
  if (!savedEmail) return null;

  const proof = readVerifiedOfflineAuthProof(storage);
  const hasValidProof = Boolean(proof && proof.email === savedEmail && proof.userId);
  const localAcc = typeof findAccountByIdentifier === 'function' ? findAccountByIdentifier(savedEmail) : null;

  if (isConfigured) {
    // Onlayn holatda session=null (muddati tugagan/bekor qilingan sessiya) HECH QACHON oflayn fallbackga o'tmaydi
    const genuinelyOffline = isOnline === false || isNetworkLikeAuthError(getSessionError);
    if (!genuinelyOffline || !hasValidProof) {
      return null;
    }

    return {
      id: proof.userId,
      uid: proof.userId,
      email: proof.email,
      displayName: localAcc?.displayName || proof.displayName || proof.email.split('@')[0],
      firstName: localAcc?.firstName || '',
      lastName: localAcc?.lastName || '',
      role: localAcc?.role || proof.role || 'Foydalanuvchi',
      loginType: 'email',
      isProfileComplete: true,
      isOfflineFallback: true,
      loginTime: new Date().toISOString()
    };
  }

  // Supabase sozlanmagan muhit: faqat aniq demo bayrog'i yoki avval tasdiqlangan proof bilan ruxsat
  const explicitDemoAllowed = storage.getItem(OFFLINE_DEMO_MODE_KEY) === 'true';
  if (!hasValidProof && !(explicitDemoAllowed && localAcc)) {
    return null;
  }

  const accId = (hasValidProof ? proof.userId : null) || localAcc?.id || localAcc?.uid;
  if (!accId) return null;

  return {
    id: accId,
    uid: accId,
    email: savedEmail,
    displayName: localAcc?.displayName || proof?.displayName || savedEmail.split('@')[0],
    firstName: localAcc?.firstName || '',
    lastName: localAcc?.lastName || '',
    role: localAcc?.role || proof?.role || 'Foydalanuvchi',
    loginType: 'email',
    isProfileComplete: true,
    isOfflineFallback: true,
    loginTime: new Date().toISOString()
  };
}

/**
 * Email va parol orqali Supabase Auth login natijasini qat'iy tekshiradi.
 */
export async function executeStrictSupabaseEmailLogin({
  supabaseClient,
  isConfigured,
  email,
  password,
  rememberMe = true,
  storage = typeof localStorage !== 'undefined' ? localStorage : null,
  sessionStore = typeof sessionStorage !== 'undefined' ? sessionStorage : null
}) {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (!normalizedEmail || !password) {
    throw new Error("Email yoki parol noto'g'ri!");
  }

  if (!isConfigured || !supabaseClient?.auth?.signInWithPassword) {
    try { sessionStore?.removeItem('savatchi_session_active'); } catch (e) {}
    clearVerifiedOfflineAuthProof(storage);
    throw new Error('Autentifikatsiya xizmati konfiguratsiya qilinmagan.');
  }

  const { data, error } = await supabaseClient.auth.signInWithPassword({
    email: normalizedEmail,
    password
  });

  if (error || !data?.user || !data?.session) {
    try {
      sessionStore?.removeItem('savatchi_session_active');
      storage?.removeItem('savatchi_saved_email');
    } catch (e) {}
    clearVerifiedOfflineAuthProof(storage);

    const errMsg = String(error?.message || '');
    if (errMsg.includes('Invalid login credentials')) {
      throw new Error("Email yoki parol noto'g'ri!");
    }
    if (errMsg.includes('Email not confirmed')) {
      throw new Error("Email tasdiqlanmagan. Iltimos, Supabase dashboard'da email confirmationni o'chiring.");
    }
    throw new Error(errMsg || "Email yoki parol noto'g'ri!");
  }

  try {
    if (rememberMe) {
      storage?.setItem('savatchi_remember_me', 'true');
      storage?.setItem('savatchi_saved_email', normalizedEmail);
      saveVerifiedOfflineAuthProof({
        userId: data.user.id,
        email: normalizedEmail,
        role: data.user.user_metadata?.role || 'Foydalanuvchi',
        displayName: data.user.user_metadata?.display_name || normalizedEmail.split('@')[0],
        storage
      });
    } else {
      storage?.setItem('savatchi_remember_me', 'false');
      storage?.removeItem('savatchi_saved_email');
      clearVerifiedOfflineAuthProof(storage);
    }
    sessionStore?.setItem('savatchi_session_active', 'true');
  } catch (e) {}

  return { user: data.user, session: data.session };
}

/**
 * Supabase signUp ni qat'iy bajaradi: xatolarda soxta lokal akkaunt YARATILMAYDI.
 */
export async function executeStrictSupabaseEmailSignUp({
  supabaseClient,
  isConfigured,
  email,
  password,
  displayName = '',
  rememberMe = true,
  storage = typeof localStorage !== 'undefined' ? localStorage : null,
  sessionStore = typeof sessionStorage !== 'undefined' ? sessionStorage : null
}) {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (!normalizedEmail || !password) {
    throw new Error("Email va parol kiritilishi shart.");
  }

  if (!isConfigured || !supabaseClient?.auth?.signUp) {
    try { sessionStore?.removeItem('savatchi_session_active'); } catch (e) {}
    clearVerifiedOfflineAuthProof(storage);
    throw new Error("Ro'yxatdan o'tish xizmati konfiguratsiya qilinmagan.");
  }

  const resolvedName = String(displayName || '').trim() || normalizedEmail.split('@')[0] || 'Foydalanuvchi';
  const { data, error } = await supabaseClient.auth.signUp({
    email: normalizedEmail,
    password,
    options: {
      data: {
        display_name: resolvedName,
        role: 'Foydalanuvchi'
      },
      emailRedirectTo: undefined
    }
  });

  if (error || !data?.user) {
    try {
      sessionStore?.removeItem('savatchi_session_active');
    } catch (e) {}
    clearVerifiedOfflineAuthProof(storage);

    const errMsg = String(error?.message || '');
    if (errMsg.includes('User already registered')) {
      throw new Error("Bu email allaqachon ro'yxatdan o'tgan. Kirish sahifasiga o'ting.");
    }
    if (errMsg.toLowerCase().includes('signups not allowed') || errMsg.toLowerCase().includes('signup is disabled')) {
      throw new Error("Yangi foydalanuvchi ro'yxatdan o'tishi vaqtincha o'chirilgan.");
    }
    if (errMsg.toLowerCase().includes('rate limit') || errMsg.toLowerCase().includes('too many requests')) {
      throw new Error("So'rovlar soni cheklovdan oshdi. Birozdan so'ng qayta urinib ko'ring.");
    }
    throw new Error(errMsg || "Ro'yxatdan o'tishda xatolik yuz berdi.");
  }

  if (!data.session) {
    try {
      sessionStore?.removeItem('savatchi_session_active');
    } catch (e) {}
    clearVerifiedOfflineAuthProof(storage);
    return { user: data.user, session: null, needsConfirmation: true };
  }

  try {
    if (rememberMe) {
      storage?.setItem('savatchi_remember_me', 'true');
      storage?.setItem('savatchi_saved_email', normalizedEmail);
      saveVerifiedOfflineAuthProof({
        userId: data.user.id,
        email: normalizedEmail,
        role: data.user.user_metadata?.role || 'Foydalanuvchi',
        displayName: resolvedName,
        storage
      });
    } else {
      storage?.setItem('savatchi_remember_me', 'false');
      storage?.removeItem('savatchi_saved_email');
      clearVerifiedOfflineAuthProof(storage);
    }
    sessionStore?.setItem('savatchi_session_active', 'true');
  } catch (e) {}

  return { user: data.user, session: data.session, needsConfirmation: false };
}
