// src/context/AuthContext.jsx
import React, { createContext, useContext, useState, useEffect, useRef, useCallback } from 'react';
import { supabase, isSupabaseConfigured } from '../lib/supabase';
import { registerSystemAccount, syncProfileToCloud, findAccountByIdentifier, updateUserRoleInSystem } from '../services/accountService';
import {
  executeStrictSupabaseEmailLogin,
  executeStrictSupabaseEmailSignUp,
  resolveOfflineFallbackSession,
  saveVerifiedOfflineAuthProof,
  clearVerifiedOfflineAuthProof
} from '../utils/authLoginHelper';

const AuthContext = createContext();

const normalizeRoleLabel = (role) => {
  if (typeof role !== 'string') return '';
  return role.trim().replace(/['`’‘]/g, '‘');
};

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [accounts, setAccounts] = useState([]);
  const [loading, setLoading] = useState(true);

  const userRef = useRef(null);
  userRef.current = user;
  const reconcileInFlightRef = useRef(new Map());
  const lastReconciledAtRef = useRef(new Map());
  const initialSessionHandledForRef = useRef(null);
  const authUpdateInFlightRef = useRef(null);
  const authUpdateCooldownUntilRef = useRef(0);

  // Cloud profiles jadvalidan haqiqiy rolni sinxronlash (boshqa qurilmadagi o'zgarishlar uchun)
  const reconcileRoleFromCloud = async (sessionUser, { force = false } = {}) => {
    if (!isSupabaseConfigured || !sessionUser?.id) return;
    const uid = String(sessionUser.id);
    if (!force) {
      const inFlight = reconcileInFlightRef.current.get(uid);
      if (inFlight) return await inFlight;
      const lastAt = lastReconciledAtRef.current.get(uid) || 0;
      if (Date.now() - lastAt < 5000) return;
    }

    const task = (async () => {
      try {
        const normEmail = (sessionUser.email || '').trim().toLowerCase();
        const [{ data: cloudProfile, error: profErr }, { data: allActiveEmps, error: empErr }] = await Promise.all([
          supabase.from('profiles').select('role').eq('id', sessionUser.id).maybeSingle(),
          supabase.from('store_employees').select('id, role, user_id, email, owner_id').eq('status', 'Faol')
        ]);
        if (profErr && empErr) return;
        lastReconciledAtRef.current.set(uid, Date.now());

        const activeEmps = Array.isArray(allActiveEmps)
          ? allActiveEmps.filter(
              (e) =>
                (e.user_id && String(e.user_id) === String(sessionUser.id)) ||
                (normEmail && e.email && e.email.trim().toLowerCase() === normEmail)
            )
          : null;

        let authoritativeRole = cloudProfile?.role || null;
        if (!empErr && Array.isArray(activeEmps)) {
          if (activeEmps.length > 0) {
            authoritativeRole = activeEmps[0].role || 'Xodim';
          } else if (authoritativeRole === 'Xodim') {
            authoritativeRole = 'Foydalanuvchi';
          } else if (normalizeRoleLabel(authoritativeRole) === normalizeRoleLabel("Do‘kon egasi") || normalizeRoleLabel(authoritativeRole) === normalizeRoleLabel('Magazin egasi')) {
            const ownerActiveEmps = allActiveEmps.filter(
              (e) => e.owner_id && String(e.owner_id) === String(sessionUser.id)
            );
            if (ownerActiveEmps.length === 0) {
              authoritativeRole = 'Foydalanuvchi';
            }
          }
        }

        if (authoritativeRole) {
          const currentRole = userRef.current?.role;
          if (normalizeRoleLabel(currentRole) !== normalizeRoleLabel(authoritativeRole)) {
            updateUserRoleInSystem(sessionUser.id, authoritativeRole);
            if (sessionUser.email) updateUserRoleInSystem(sessionUser.email.trim().toLowerCase(), authoritativeRole);
            setUser((prev) =>
              prev && prev.id === sessionUser.id && normalizeRoleLabel(prev.role) !== normalizeRoleLabel(authoritativeRole)
                ? { ...prev, role: authoritativeRole }
                : prev
            );
          }
        }
      } catch (e) {}
    })();

    reconcileInFlightRef.current.set(uid, task);
    try {
      await task;
    } finally {
      if (reconcileInFlightRef.current.get(uid) === task) {
        reconcileInFlightRef.current.delete(uid);
      }
    }
  };

  // Supabase session'ni boshlang'ich yuklash
  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session }, error: sessionErr }) => {
      const rememberMe = localStorage.getItem('savatchi_remember_me') !== 'false';
      const sessionActive = sessionStorage.getItem('savatchi_session_active');

      // Agar "Meni eslab qol" belgilanmagan bo'lsa va yangi brauzer sessiyasi ochilgan bo'lsa
      if (!rememberMe && !sessionActive && session) {
        clearVerifiedOfflineAuthProof();
        supabase.auth.signOut().then(() => {
          setUser(null);
          setLoading(false);
        });
        return;
      }

      if (session?.user) {
        sessionStorage.setItem('savatchi_session_active', 'true');
        const alreadyHandled = initialSessionHandledForRef.current === session.user.id;
        initialSessionHandledForRef.current = session.user.id;
        const formatted = formatUser(session.user, { skipCloudSync: alreadyHandled });
        if (rememberMe) {
          saveVerifiedOfflineAuthProof({
            userId: session.user.id,
            email: formatted.email || session.user.email,
            role: formatted.role,
            displayName: formatted.displayName
          });
        }
        setUser(formatted);
        reconcileRoleFromCloud(session.user);
        setLoading(false);
        return;
      }

      // Faqat haqiqiy oflayn holatda va oldin tasdiqlangan auth proof mavjud bo'lgandagina tiklash
      const offlineRestored = resolveOfflineFallbackSession({
        isConfigured: isSupabaseConfigured,
        hasSession: false,
        rememberMe,
        isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
        getSessionError: sessionErr,
        findAccountByIdentifier
      });
      if (offlineRestored) {
        sessionStorage.setItem('savatchi_session_active', 'true');
        setUser({ ...offlineRestored, isOfflineFallback: true });
      } else if (isSupabaseConfigured && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
        clearVerifiedOfflineAuthProof();
      }

      setLoading(false);
    }).catch((sessionErr) => {
      const rememberMe = localStorage.getItem('savatchi_remember_me') !== 'false';
      const offlineRestored = resolveOfflineFallbackSession({
        isConfigured: isSupabaseConfigured,
        hasSession: false,
        rememberMe,
        isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
        getSessionError: sessionErr,
        findAccountByIdentifier
      });
      if (offlineRestored) {
        sessionStorage.setItem('savatchi_session_active', 'true');
        setUser({ ...offlineRestored, isOfflineFallback: true });
      }
      setLoading(false);
    });

    // Auth holati o'zgarganda eshitish
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (event, session) => {
        const rememberMe = localStorage.getItem('savatchi_remember_me') !== 'false';
        const sessionActive = sessionStorage.getItem('savatchi_session_active');
        if (!rememberMe && !sessionActive && event === 'INITIAL_SESSION' && session) {
          clearVerifiedOfflineAuthProof();
          supabase.auth.signOut().catch(() => {});
          setUser(null);
          return;
        }
        if (session?.user) {
          sessionStorage.setItem('savatchi_session_active', 'true');
          if (event === 'INITIAL_SESSION' && initialSessionHandledForRef.current === session.user.id) {
            return;
          }
          if (event === 'INITIAL_SESSION') {
            initialSessionHandledForRef.current = session.user.id;
          }
          const skipSync = event === 'USER_UPDATED' || event === 'TOKEN_REFRESHED';
          const formatted = formatUser(session.user, { skipCloudSync: skipSync });
          if (rememberMe) {
            saveVerifiedOfflineAuthProof({
              userId: session.user.id,
              email: formatted.email || session.user.email,
              role: formatted.role,
              displayName: formatted.displayName
            });
          }
          setUser(formatted);
          if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') {
            reconcileRoleFromCloud(session.user);
          }
        } else if (event === 'SIGNED_OUT') {
          initialSessionHandledForRef.current = null;
          clearVerifiedOfflineAuthProof();
          setUser(null);
        }
      }
    );

    return () => subscription.unsubscribe();
  }, []);

  // Listen to role changes across the system
  useEffect(() => {
    const handleRoleChanged = (e) => {
      const { identifier, role } = e.detail || {};
      if (!identifier) return;
      const target = String(identifier).trim().toLowerCase();
      setUser(prev => {
        if (!prev) return null;
        const uEmail = (prev.email || '').trim().toLowerCase();
        const uId = String(prev.id || prev.uid || '').toLowerCase();
        if (uEmail === target || uId === target) {
          return { ...prev, role };
        }
        return prev;
      });
    };

    window.addEventListener('savatchi_user_role_changed', handleRoleChanged);
    return () => window.removeEventListener('savatchi_user_role_changed', handleRoleChanged);
  }, []);

  // Local profile persistence helpers
  const getStoredProfile = (userId, email) => {
    try {
      if (userId) {
        const byId = localStorage.getItem(`savatchi_profile_${userId}`);
        if (byId) return JSON.parse(byId);
      }
      if (email) {
        const byEmail = localStorage.getItem(`savatchi_profile_${email}`);
        if (byEmail) return JSON.parse(byEmail);
      }
    } catch (e) { }
    return null;
  };

  const saveStoredProfile = (userId, email, profileData) => {
    try {
      if (userId) {
        localStorage.setItem(`savatchi_profile_${userId}`, JSON.stringify(profileData));
      }
      if (email) {
        localStorage.setItem(`savatchi_profile_${email}`, JSON.stringify(profileData));
      }
    } catch (e) { }
  };

  // Supabase User ob'ektini ilova formatiga o'tkazish
  const formatUser = (supabaseUser, { skipCloudSync = false } = {}) => {
    const meta = supabaseUser.user_metadata || {};
    const userEmail = (meta.email || supabaseUser.email || '').trim().toLowerCase();
    const userId = supabaseUser.id;
    const local = getStoredProfile(userId, userEmail) || {};

    const metaName = meta.display_name || meta.full_name ||
      (meta.first_name || meta.last_name ? `${meta.first_name || ''} ${meta.last_name || ''}`.trim() : '');
    const localName = (local.displayName && local.displayName !== 'Foydalanuvchi') ? local.displayName : null;
    const realFirstName = (local.firstName !== undefined && local.firstName !== 'Foydalanuvchi') ? local.firstName : (meta.first_name || '');
    const realLastName = local.lastName !== undefined ? local.lastName : (meta.last_name || '');
    const fallbackName = (realFirstName || realLastName ? `${realFirstName} ${realLastName}`.trim() : '') ||
      (userEmail ? userEmail.split('@')[0] : 'Foydalanuvchi');
    const displayName = localName || metaName || fallbackName;

    // Rolni barcha mavjud manbalardan qat'iy tekshirish (Talab 1, 2)
    let resolvedRole = local.role !== undefined && local.role !== null ? local.role : null;
    if (!resolvedRole || resolvedRole === 'Foydalanuvchi') {
      const registered = findAccountByIdentifier(userEmail) || findAccountByIdentifier(userId);
      if (registered?.role && registered.role !== 'Foydalanuvchi') {
        resolvedRole = registered.role;
      }
    }
    if (!resolvedRole || resolvedRole === 'Foydalanuvchi') {
      try {
        const rawMsgs = localStorage.getItem('savatchi_mail_messages');
        if (rawMsgs) {
          const msgs = JSON.parse(rawMsgs);
          if (Array.isArray(msgs)) {
            const hasAccepted = msgs.some(m =>
              m.type === 'staff_invitation' &&
              m.status === 'Qabul qilindi' &&
              (
                (m.toUser?.email && m.toUser.email.trim().toLowerCase() === userEmail) ||
                (userId && (m.toUser?.id === userId || m.toUser?.uid === userId))
              )
            );
            if (hasAccepted) {
              resolvedRole = 'Xodim';
            }
          }
        }
      } catch (e) { }
    }
    if (!resolvedRole || resolvedRole === 'Foydalanuvchi') {
      try {
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i);
          if (key && key.startsWith('savatchi_employees_')) {
            const rawEmps = localStorage.getItem(key);
            if (rawEmps) {
              const empList = JSON.parse(rawEmps);
              if (Array.isArray(empList)) {
                const foundEmp = empList.find(e =>
                  e.status === 'Faol' && (
                    (userId && (e.accountId === userId || e.userId === userId || e.id === userId)) ||
                    (userEmail && e.email && e.email.trim().toLowerCase() === userEmail)
                  )
                );
                if (foundEmp) {
                  resolvedRole = foundEmp.role || 'Xodim';
                  break;
                }
              }
            }
          }
        }
      } catch (e) { }
    }
    if (!resolvedRole) {
      resolvedRole = meta.role || 'Foydalanuvchi';
    }

    const u = {
      uid: userId,
      sub: userId,
      id: userId,
      email: local.email || userEmail,
      firstName: realFirstName,
      lastName: realLastName,
      displayName,
      photoURL: local.photoURL !== undefined ? local.photoURL : (meta.avatar_url || null),
      phone: local.phone !== undefined ? local.phone : (meta.phone || ''),
      storeName: local.storeName !== undefined ? local.storeName : (meta.store_name || ''),
      role: resolvedRole,
      loginType: 'email',
      isProfileComplete: true,
      loginTime: new Date().toISOString()
    };

    // Profil xotirasini yangilab qo'yish
    saveStoredProfile(userId, userEmail, u);

    try {
      registerSystemAccount(u);
    } catch (e) { }

    // Cloud sinxronizatsiya (fon rejimida, UI'ni bloklamasdan)
    if (!skipCloudSync) {
      try {
        syncProfileToCloud(u).catch(() => { });
      } catch (e) { }
    }

    return u;
  };

  /**
   * Email va parol bilan KIRISH (sign in)
   * Supabase Auth muvaffaqiyatsiz bo'lsa lokal fallback orqali parolsiz kirish QAT'IYAN TAQIQLANGAN.
   */
  const loginWithEmail = async (email, password, rememberMe = true) => {
    try {
      const { user: signedInUser } = await executeStrictSupabaseEmailLogin({
        supabaseClient: supabase,
        isConfigured: isSupabaseConfigured,
        email,
        password,
        rememberMe
      });

      const formattedUser = formatUser(signedInUser);
      setUser(formattedUser);
      reconcileRoleFromCloud(signedInUser);
      return formattedUser;
    } catch (err) {
      setUser(null);
      throw err;
    }
  };

  /**
   * Email va parol bilan RO'YXATDAN O'TISH (sign up)
   * Supabase xatolarida soxta lokal akkaunt YARATILMAYDI.
   */
  const registerWithEmail = async (email, password, displayName = '', rememberMe = true) => {
    const signUpRes = await executeStrictSupabaseEmailSignUp({
      supabaseClient: supabase,
      isConfigured: isSupabaseConfigured,
      email,
      password,
      displayName,
      rememberMe
    });

    const signedUser = signUpRes.user;
    if (signedUser) {
      try {
        const userEmail = (email || signedUser.email || '').trim().toLowerCase();
        const userDisplayName = displayName || userEmail.split('@')[0] || 'Foydalanuvchi';
        const newAcc = {
          id: signedUser.id,
          uid: signedUser.id,
          email: userEmail,
          displayName: userDisplayName,
          firstName: userDisplayName.split(' ')[0] || '',
          lastName: userDisplayName.split(' ').slice(1).join(' ') || '',
          role: 'Foydalanuvchi',
          createdAt: new Date().toISOString()
        };
        registerSystemAccount(newAcc);
        saveStoredProfile(signedUser.id, userEmail, newAcc);
      } catch (e) { }
    }

    if (signUpRes.needsConfirmation || !signUpRes.session) {
      return { user: null, needsConfirmation: true };
    }

    const formattedUser = formatUser(signedUser);
    if (rememberMe) {
      saveVerifiedOfflineAuthProof({
        userId: signedUser.id,
        email: formattedUser.email || signedUser.email,
        role: formattedUser.role,
        displayName: formattedUser.displayName
      });
    }
    setUser(formattedUser);
    return { user: formattedUser, needsConfirmation: false };
  };

  /**
   * Chiqish
   */
  const logout = async () => {
    setLoading(true);
    try {
      await supabase.auth.signOut();
      localStorage.removeItem('savatchi_remember_me');
      localStorage.removeItem('savatchi_saved_email');
      clearVerifiedOfflineAuthProof();
      sessionStorage.removeItem('savatchi_session_active');
      try {
        sessionStorage.clear();
      } catch (e) { }
      window.dispatchEvent(new CustomEvent('savatchi_user_logged_out'));
      setUser(null);
    } finally {
      setLoading(false);
    }
  };

  /**
   * Foydalanuvchi profilini yangilash
   */
  const updateUserProfile = useCallback(async (updates = {}, options = {}) => {
    const { syncAuthMetadata = true } = options || {};
    const currentUser = userRef.current;
    const currentUserId = currentUser?.id || 'current_user';
    const currentUserEmail = currentUser?.email || '';

    // Akkauntning mavjud shaxsiy ma'lumotlarini qat'iy saqlab qolamiz (Talab 3 va 4)
    const existingFirstName = currentUser?.firstName || '';
    const existingLastName = currentUser?.lastName || '';
    const existingDisplayName = currentUser?.displayName || `${existingFirstName} ${existingLastName}`.trim() || (currentUserEmail ? currentUserEmail.split('@')[0] : '');

    const firstName = updates.firstName !== undefined
      ? updates.firstName
      : (updates.displayName && updates.displayName !== 'Foydalanuvchi'
        ? updates.displayName.split(' ')[0]
        : existingFirstName);

    const lastName = updates.lastName !== undefined
      ? updates.lastName
      : (updates.displayName && updates.displayName !== 'Foydalanuvchi'
        ? updates.displayName.split(' ').slice(1).join(' ')
        : existingLastName);

    const displayName = (updates.displayName !== undefined && updates.displayName !== 'Foydalanuvchi')
      ? updates.displayName
      : (existingDisplayName || `${firstName} ${lastName}`.trim() || (currentUserEmail ? currentUserEmail.split('@')[0] : 'Foydalanuvchi'));

    const email = updates.email || currentUserEmail || '';
    const phone = updates.phone !== undefined ? updates.phone : (currentUser?.phone || '');
    const photoURL = updates.photoURL !== undefined ? updates.photoURL : (currentUser?.photoURL || null);
    const storeName = updates.storeName !== undefined ? updates.storeName : (currentUser?.storeName || '');
    const role = updates.role !== undefined && updates.role !== null ? updates.role : (currentUser?.role || 'Foydalanuvchi');

    const isNoOpUpdate = Boolean(
      currentUser &&
      firstName === existingFirstName &&
      lastName === existingLastName &&
      displayName === (currentUser.displayName || '') &&
      email === currentUserEmail &&
      phone === (currentUser.phone || '') &&
      photoURL === (currentUser.photoURL || null) &&
      storeName === (currentUser.storeName || '') &&
      normalizeRoleLabel(role) === normalizeRoleLabel(currentUser.role || 'Foydalanuvchi')
    );

    if (isNoOpUpdate && !syncAuthMetadata) {
      return currentUser;
    }

    const profileData = {
      firstName,
      lastName,
      displayName,
      email,
      phone,
      photoURL,
      storeName,
      role
    };

    // 1. Local persistence qatlamiga yozish (offline, F5 va doimiy saqlanish uchun)
    saveStoredProfile(currentUserId, currentUserEmail || email, profileData);
    if (email && email !== currentUserEmail) {
      saveStoredProfile(currentUserId, email, profileData);
    }

    // Holatni zudlik bilan yangilash (Header va UI darhol aks etishi uchun)
    const formatted = {
      ...(currentUser || {}),
      ...profileData,
      id: currentUserId,
      uid: currentUserId
    };
    try {
      registerSystemAccount(formatted);
    } catch (e) { }
    if (!isNoOpUpdate) {
      setUser(formatted);
    }

    const hasExplicitProfileFields = ['firstName', 'lastName', 'displayName', 'email', 'phone', 'photoURL', 'storeName'].some(
      (k) => updates[k] !== undefined
    );

    // 2. Agar backend (Supabase) mavjud bo'lsa, profil jadvaliga (dedup bilan) sinxronlashtirish
    if (isSupabaseConfigured && currentUserId && currentUserId !== 'current_user') {
      await syncProfileToCloud(
        { ...formatted, id: currentUserId },
        { includeRole: updates.role !== undefined }
      ).catch(() => {});
    }

    // 3. Auth metadata (PUT /auth/v1/user) faqat haqiqiy profil maydonlari o'zgarganda chaqiriladi
    //    (avtomatik rol sinxronizatsiyasi Auth rate-limit 429 ga urilmasligi uchun).
    if (
      isSupabaseConfigured &&
      syncAuthMetadata &&
      hasExplicitProfileFields &&
      !isNoOpUpdate &&
      Date.now() >= authUpdateCooldownUntilRef.current
    ) {
      try {
        const { data: sessionRes } = await supabase.auth.getSession();
        const activeAuthUser = sessionRes?.session?.user;
        if (activeAuthUser) {
          const metadataUpdates = {
            first_name: firstName,
            last_name: lastName,
            display_name: displayName,
            full_name: displayName,
            email: email,
            avatar_url: photoURL,
            phone: phone,
            store_name: storeName,
            role: role
          };
          const prevMeta = activeAuthUser.user_metadata || {};
          const hasMetaDiff = Object.entries(metadataUpdates).some(
            ([k, v]) => (prevMeta[k] ?? null) !== (v ?? null)
          );

          if (hasMetaDiff) {
            if (!authUpdateInFlightRef.current) {
              authUpdateInFlightRef.current = supabase.auth
                .updateUser({ data: metadataUpdates })
                .finally(() => {
                  authUpdateInFlightRef.current = null;
                });
            }
            const { data, error } = await authUpdateInFlightRef.current;
            if (error) {
              if (error.status === 429 || String(error.message || '').includes('429') || error.code === 'over_request_rate_limit') {
                authUpdateCooldownUntilRef.current = Date.now() + 60_000;
              }
              console.warn('Supabase profile update warning:', error);
            } else if (data?.user) {
              const backendFormatted = formatUser(data.user, { skipCloudSync: true });
              setUser(backendFormatted);
              return backendFormatted;
            }
          }
        }
      } catch (backendError) {
        console.warn('Backend profile update note:', backendError);
      }
    }

    return formatted;
  }, []);

  // Eski tizim bilan muvofiqlik uchun stub funksiyalar
  const loginWithGoogle = async () => {
    throw new Error('Google login hozirda mavjud emas. Email/Parol bilan kiring.');
  };
  const loginWithGoogleGIS = loginWithGoogle;
  const sendPhoneOTP = async () => ({ success: false, message: 'Telefon login mavjud emas' });
  const loginWithPhone = async () => { throw new Error('Telefon login mavjud emas'); };
  const completeUserProfile = async () => { };
  const checkUserExistsBySub = () => null;
  const switchAccount = () => { };
  const isGoogleConfigured = () => false;
  const addAccount = () => { };

  return (
    <AuthContext.Provider
      value={{
        user,
        accounts,
        isAuthenticated: !!user,
        loading,
        isGoogleConfigured,
        // Asosiy auth funksiyalari
        loginWithEmail,
        registerWithEmail,
        logout,
        updateUserProfile,
        // Eski tizim bilan muvofiqlik
        login: loginWithEmail,
        loginWithGoogle,
        loginWithGoogleGIS,
        loginWithPhone,
        sendPhoneOTP,
        completeUserProfile,
        checkUserExistsBySub,
        switchAccount,
        addAccount
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
