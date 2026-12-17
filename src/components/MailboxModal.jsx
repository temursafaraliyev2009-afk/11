// src/components/MailboxModal.jsx
import React, { useState, useEffect } from 'react';
import { ModalPortal } from './ModalPortal';
import {
  Mail,
  X,
  CheckCircle2,
  XCircle,
  Clock,
  Store,
  ShieldCheck,
  AlertCircle,
  Inbox,
  Send,
  Bell,
  UserCheck,
  UserX,
  RefreshCw,
  Trash2
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useStore } from '../context/StoreContext';
import { useToast } from '../context/ToastContext';
import { useLanguage } from '../context/LanguageContext';
import {
  getUserMailMessages,
  getUserMailMessagesAsync,
  acceptStaffInvitation,
  rejectStaffInvitation,
  deletePendingStaffInvitation,
  getAllMailMessages
} from '../services/mailService';
import { isAccountStoreOwner, isStoreOwnerRole } from '../services/accountService';


export const MailboxModal = ({ isOpen, onClose }) => {
  const { user } = useAuth();
  const { currentStore } = useStore();
  const { notifySuccess, notifyError, notifyInfo } = useToast();
  const { t } = useLanguage();

  const [activeTab, setActiveTab] = useState('inbox'); // 'inbox', 'all'
  const [messages, setMessages] = useState([]);
  const [actionLoading, setActionLoading] = useState(null);
  const [isLoadingMessages, setIsLoadingMessages] = useState(false);

  // Faqat haqiqiy login qilgan foydalanuvchi
  const effectiveUser = user || {
    id: 'usr-guest',
    email: 'foydalanuvchi@savatchi.uz',
    displayName: 'Foydalanuvchi'
  };

  // Avval localStorage dan tez ko'rsat, keyin Supabase dan yangilashtir (multi-device)
  const loadMessages = async () => {
    if (!effectiveUser) return;
    // 1. Darhol localStorage (sinxron) — UI bloklanmasin
    const localMsgs = getUserMailMessages(effectiveUser);
    setMessages(localMsgs);
    // 2. Supabase cloud dan asinxron yangilash (boshqa qurilmadan kelgan yoki o'chirilgan takliflar)
    try {
      setIsLoadingMessages(true);
      const cloudMsgs = await getUserMailMessagesAsync(effectiveUser);
      if (Array.isArray(cloudMsgs)) {
        setMessages(cloudMsgs);
      }
    } catch (e) {
      // cloud yuklash muvaffaqiyatsiz bo'lsa, localStorage holati saqlansin
    } finally {
      setIsLoadingMessages(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      loadMessages();
    }
  }, [isOpen, effectiveUser?.email, effectiveUser?.id]);

  useEffect(() => {
    const handleUpdate = () => {
      setMessages(getUserMailMessages(effectiveUser));
    };
    window.addEventListener('savatchi_mail_updated', handleUpdate);
    window.addEventListener('savatchi_invitation_accepted', handleUpdate);
    window.addEventListener('savatchi_invitation_rejected', handleUpdate);
    window.addEventListener('savatchi_invitation_deleted', handleUpdate);
    return () => {
      window.removeEventListener('savatchi_mail_updated', handleUpdate);
      window.removeEventListener('savatchi_invitation_accepted', handleUpdate);
      window.removeEventListener('savatchi_invitation_rejected', handleUpdate);
      window.removeEventListener('savatchi_invitation_deleted', handleUpdate);
    };
  }, [effectiveUser?.email, effectiveUser?.id]);

  if (!isOpen) return null;

  const isEffectiveOwner = effectiveUser?.role
    ? isStoreOwnerRole(effectiveUser.role)
    : isAccountStoreOwner(effectiveUser);

  const handleAccept = async (invitation) => {
    if (isEffectiveOwner) {
      notifyError(
        t('error', 'Xatolik'),
        "Do‘kon egasi rolidagi foydalanuvchi boshqa do‘konga xodim sifatida qo‘shila olmaydi!"
      );
      return;
    }
    setActionLoading(invitation.id);
    try {
      const result = await acceptStaffInvitation(invitation.id, effectiveUser);
      notifySuccess(
        t('invitationAcceptedTitle', 'Taklif qabul qilindi!'),
        `Siz "${invitation.storeName}" do‘koniga muvaffaqiyatli qo‘shildingiz. Boshlang‘ich rolingiz: "${result.newEmployee.role}".`
      );
      loadMessages();
    } catch (err) {
      notifyError(t('error', 'Xatolik'), err.message || 'Taklifni qabul qilishda xatolik yuz berdi');
      loadMessages();
    } finally {
      setActionLoading(null);
    }
  };

  const handleReject = async (invitation) => {
    setActionLoading(invitation.id);
    try {
      await rejectStaffInvitation(invitation.id, effectiveUser);
      notifyInfo(
        t('invitationRejectedTitle', 'Taklif rad etildi'),
        `"${invitation.storeName}" do‘koni uchun yuborilgan taklif rad etildi.`
      );
      loadMessages();
    } catch (err) {
      notifyError(t('error', 'Xatolik'), err.message || 'Taklifni rad etishda xatolik yuz berdi');
    } finally {
      setActionLoading(null);
    }
  };

  const handleDelete = async (invitation) => {
    if (!invitation || invitation.status !== 'Kutilmoqda') return;
    setActionLoading(invitation.id);
    try {
      await deletePendingStaffInvitation(invitation.id, effectiveUser);
      notifyInfo(
        t('invitationDeletedTitle', 'Taklif o‘chirildi'),
        `"${invitation.storeName}" do‘koniga oid taklif o‘chirildi.`
      );
      setMessages(getUserMailMessages(effectiveUser));
    } catch (err) {
      notifyError(t('error', 'Xatolik'), err.message || 'Taklifni o‘chirishda xatolik yuz berdi');
      setMessages(getUserMailMessages(effectiveUser));
    } finally {
      setActionLoading(null);
    }
  };

  // O'chirilgan/bekor qilingan takliflarni ro'yxatdan chiqarib tashlash
  const visibleMessages = messages.filter(
    (m) => !(m.type === 'staff_invitation' && (m.status === 'Bekor qilindi' || m.status === 'O‘chirilgan'))
  );

  // Faqat joriy foydalanuvchiga kelgan kiruvchi takliflar. Do'kon egasiga xodimlik takliflari kelmaydi (Qoida 3).
  const incomingInvitations = isEffectiveOwner
    ? []
    : visibleMessages.filter((m) => {
        const toEmail = (m.toUser?.email || '').toLowerCase();
        const toId = m.toUser?.id || m.toUser?.uid;
        const userEmail = (effectiveUser.email || '').toLowerCase();
        const userId = effectiveUser.id || effectiveUser.uid;
        return (
          m.type === 'staff_invitation' &&
          ((userEmail && toEmail && userEmail === toEmail) || (userId && toId && userId === toId))
        );
      });

  const pendingCount = incomingInvitations.filter((m) => m.status === 'Kutilmoqda').length;

  const formatDate = (isoStr) => {
    if (!isoStr) return '';
    try {
      const d = new Date(isoStr);
      return d.toLocaleString('uz-UZ', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      });
    } catch (e) {
      return isoStr;
    }
  };

  return (
    <ModalPortal>
      <div
        className="fixed inset-0 z-[99999] bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 max-sm:p-2 font-sans select-none animate-in fade-in duration-150"
        onClick={onClose}
      >
        <div
          className="bg-white dark:bg-slate-900 rounded-3xl max-sm:rounded-2xl w-full max-w-2xl max-h-[90vh] max-sm:max-h-[92dvh] shadow-2xl border border-slate-200/90 dark:border-slate-700/80 flex flex-col overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Top Header */}
          <div className="flex items-center justify-between px-6 max-sm:px-3.5 py-4 max-sm:py-3 border-b border-slate-200/80 dark:border-slate-800 bg-gradient-to-r from-slate-50 via-white to-blue-50/40 dark:from-slate-900 dark:via-slate-900 dark:to-slate-800/80 shrink-0">
            <div className="flex items-center space-x-3.5 max-sm:space-x-2.5 min-w-0">
              <div className="w-11 h-11 max-sm:w-9 max-sm:h-9 rounded-2xl max-sm:rounded-xl bg-gradient-to-tr from-blue-600 to-indigo-600 text-white flex items-center justify-center shadow-lg shadow-blue-500/25 shrink-0">
                <Mail className="w-5 h-5 max-sm:w-4 max-sm:h-4" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="font-black text-slate-900 dark:text-white text-base sm:text-lg max-sm:text-sm leading-tight">
                    {t('mailboxTitle', 'Pochta va Xabarlar')}
                  </h3>
                  {pendingCount > 0 && (
                    <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-rose-500 text-white">
                      {pendingCount} {t('newNotificationsCount', 'yangi')}
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 font-medium mt-0.5 max-sm:text-[11px] max-sm:leading-snug">
                  {t('mailboxSubtitle', 'Xodimlik takliflari va do‘kon xabarlari markazi')}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label={t('close', 'Yopish')}
              className="p-2 rounded-xl text-slate-500 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Navigation Tabs */}
          <div className="flex items-center px-6 max-sm:px-3.5 pt-3 max-sm:pt-2 border-b border-slate-200/80 dark:border-slate-800 gap-2 overflow-x-auto scrollbar-none shrink-0 bg-slate-50/40 dark:bg-slate-900/60">
            <button
              type="button"
              onClick={() => setActiveTab('inbox')}
              className={`flex items-center space-x-2 pb-3 max-sm:pb-2 px-3 max-sm:px-2.5 text-xs font-extrabold border-b-2 transition-all cursor-pointer shrink-0 ${
                activeTab === 'inbox'
                  ? 'border-blue-600 text-blue-700 dark:text-blue-400'
                  : 'border-transparent text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Inbox className="w-4 h-4" />
              <span>{t('incomingInvitationsTab', 'Kiruvchi takliflar')}</span>
              {pendingCount > 0 && (
                <span className="text-[10px] font-black px-1.5 py-0.2 bg-blue-100 text-blue-700 rounded-md">
                  {pendingCount}
                </span>
              )}
            </button>

            <button
              onClick={() => setActiveTab('all')}
              className={`flex items-center space-x-2 pb-3 px-3 text-xs font-extrabold border-b-2 transition-all cursor-pointer ${
                activeTab === 'all'
                  ? 'border-blue-600 text-blue-600'
                  : 'border-transparent text-slate-400 hover:text-slate-700'
              }`}
            >
              <Bell className="w-4 h-4" />
              <span>{t('allMessagesTab', 'Barcha xabarlar')} ({visibleMessages.length})</span>
            </button>
          </div>

          {/* Mail Content Area */}
          <div className="flex-1 overflow-y-auto p-4 sm:p-6 max-sm:p-3 space-y-3.5 max-sm:space-y-2.5 max-h-[60vh] max-sm:max-h-none">
            {activeTab === 'inbox' && (
              <>
                {incomingInvitations.length === 0 ? (
                  <div className="py-12 max-sm:py-8 text-center space-y-3">
                    <div className="w-16 h-16 rounded-3xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto">
                      <Inbox className="w-8 h-8 stroke-[1.5]" />
                    </div>
                    <div>
                      <h4 className="font-extrabold text-slate-700 text-sm">
                        {t('noStaffInvitations', 'Yangi xodimlik takliflari yo‘q')}
                      </h4>
                      <p className="text-xs text-slate-400 mt-1 max-w-sm mx-auto">
                        {t('noStaffInvitationsDesc', 'Admin sizning akkauntingizga taklif yuborganida, bu yerda ko‘rinadi va siz uni qabul qilishingiz mumkin bo‘ladi.')}
                      </p>
                    </div>
                  </div>
                ) : (
                  incomingInvitations.map((inv) => (
                    <div
                      key={inv.id}
                      className={`p-4 sm:p-5 rounded-3xl border transition-all space-y-3.5 ${
                        inv.status === 'Kutilmoqda'
                          ? 'bg-blue-50/40 border-blue-200 shadow-sm'
                          : inv.status === 'Qabul qilindi'
                          ? 'bg-emerald-50/30 border-emerald-200/80'
                          : 'bg-slate-50/60 border-slate-200 text-slate-500'
                      }`}
                    >
                      {/* Invitation Card Header */}
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3">
                        <div className="flex items-center space-x-3">
                          <div className="w-10 h-10 rounded-2xl bg-gradient-to-tr from-blue-600 to-indigo-600 text-white font-black text-xs flex items-center justify-center shadow-sm shrink-0">
                            <Store className="w-5 h-5" />
                          </div>
                          <div>
                            <div className="flex items-center gap-2">
                              <h4 className="font-black text-slate-900 text-sm">
                                {inv.storeName}
                              </h4>
                              <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-lg bg-blue-100 text-blue-700 capitalize">
                                {inv.storeType || t('store', 'Do‘kon')}
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-500 font-medium flex items-center gap-1.5 mt-0.5">
                              <Clock className="w-3 h-3 text-slate-400" />
                              <span>{formatDate(inv.createdAt)}</span>
                            </p>
                          </div>
                        </div>

                        {/* Status Badge */}
                        <div className="flex items-center gap-2">
                          {inv.status === 'Kutilmoqda' && (
                            <>
                              <span className="inline-flex items-center gap-1 text-[11px] font-extrabold px-2.5 py-1 rounded-xl bg-amber-100 text-amber-800 border border-amber-200">
                                <Clock className="w-3.5 h-3.5 text-amber-600 animate-spin" style={{ animationDuration: '4s' }} />
                                {t('waitingOrders', 'Kutilmoqda')}
                              </span>
                              <button
                                type="button"
                                onClick={() => handleDelete(inv)}
                                disabled={actionLoading === inv.id}
                                className="p-1.5 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer disabled:opacity-50"
                                title={t('delete', 'O‘chirish')}
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </>
                          )}
                          {inv.status === 'Qabul qilindi' && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-extrabold px-2.5 py-1 rounded-xl bg-emerald-100 text-emerald-800 border border-emerald-200">
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                              {t('stageReceived', 'Qabul qilindi')}
                            </span>
                          )}
                          {inv.status === 'Rad etildi' && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-extrabold px-2.5 py-1 rounded-xl bg-rose-100 text-rose-800 border border-rose-200">
                              <XCircle className="w-3.5 h-3.5 text-rose-600" />
                              {t('invitationRejectedTitle', 'Rad etildi')}
                            </span>
                          )}
                          {(inv.status === 'Bekor qilindi' || inv.status === 'O‘chirilgan') && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-extrabold px-2.5 py-1 rounded-xl bg-slate-100 text-slate-700 border border-slate-200">
                              <XCircle className="w-3.5 h-3.5 text-slate-500" />
                              Bekor qilindi
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Invitation Details */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                        <div className="p-2.5 rounded-2xl bg-white border border-slate-100">
                          <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                            {t('invitationFromAccount', 'Taklif yuborgan akkaunt:')}
                          </span>
                          <span className="font-extrabold text-slate-800 mt-0.5 block truncate">
                            {inv.fromUser?.name || t('roleOwner', 'Do‘kon egasi')}
                          </span>
                          <span className="text-[11px] text-slate-500 font-medium truncate block">
                            {inv.fromUser?.email}
                          </span>
                        </div>

                        <div className="p-2.5 rounded-2xl bg-white border border-slate-100">
                          <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                            {t('initialAssignedRole', 'Boshlang‘ich biriktiriladigan rol:')}
                          </span>
                          <span className="font-extrabold text-blue-700 mt-0.5 flex items-center gap-1.5">
                            <ShieldCheck className="w-3.5 h-3.5" />
                            {t('staffAutoAssigned', 'Xodim (avtomatik tayinlanadi)')}
                          </span>
                          <span className="text-[10px] text-slate-400 block mt-0.5">
                            {t('roleChangeNotice', 'Taklif qabul qilingach admin rolni o‘zgartirishi mumkin')}
                          </span>
                        </div>
                      </div>

                      {/* Action Buttons for Pending Invitations */}
                      {inv.status === 'Kutilmoqda' && (
                        <div className="flex items-center space-x-3 pt-1">
                          <button
                            type="button"
                            onClick={() => handleReject(inv)}
                            disabled={actionLoading === inv.id}
                            className="flex-1 py-2.5 px-4 rounded-2xl bg-white hover:bg-rose-50 text-rose-600 hover:text-rose-700 border border-slate-200 hover:border-rose-200 font-bold text-xs transition-all flex items-center justify-center space-x-1.5 cursor-pointer disabled:opacity-50"
                          >
                            <UserX className="w-4 h-4" />
                            <span>{t('rejectInvitation', 'Rad etish')}</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => handleAccept(inv)}
                            disabled={actionLoading === inv.id}
                            className="flex-1 py-2.5 px-4 rounded-2xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-extrabold text-xs shadow-md shadow-emerald-600/20 transition-all flex items-center justify-center space-x-1.5 cursor-pointer disabled:opacity-50 active:scale-[0.98]"
                          >
                            <UserCheck className="w-4 h-4" />
                            <span>{t('acceptInvitation', 'Qabul qilish')}</span>
                          </button>
                        </div>
                      )}

                      {/* Feedback for Responded Status */}
                      {inv.status === 'Qabul qilindi' && (
                        <div className="p-2.5 rounded-2xl bg-emerald-100/60 text-emerald-800 text-xs font-semibold flex items-center justify-between">
                          <span className="flex items-center gap-1.5">
                            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                            {t('joinedAsStaffNotice', 'Siz ushbu do‘konga xodim sifatida qo‘shilgansiz.')}
                          </span>
                          {inv.respondedAt && (
                            <span className="text-[10px] text-emerald-700 font-bold">
                              {formatDate(inv.respondedAt)}
                            </span>
                          )}
                        </div>
                      )}

                      {inv.status === 'Rad etildi' && (
                        <div className="p-2.5 rounded-2xl bg-rose-50 text-rose-700 text-xs font-semibold flex items-center justify-between">
                          <span className="flex items-center gap-1.5">
                            <XCircle className="w-4 h-4 text-rose-600 shrink-0" />
                            {t('invitationRejectedNotice', 'Siz ushbu taklifni rad qilgansiz.')}
                          </span>
                          {inv.respondedAt && (
                            <span className="text-[10px] text-rose-600 font-bold">
                              {formatDate(inv.respondedAt)}
                            </span>
                          )}
                        </div>
                      )}

                      {(inv.status === 'Bekor qilindi' || inv.status === 'O‘chirilgan') && (
                        <div className="p-2.5 rounded-2xl bg-slate-100 text-slate-600 text-xs font-semibold flex items-center justify-between">
                          <span className="flex items-center gap-1.5">
                            <XCircle className="w-4 h-4 text-slate-500 shrink-0" />
                            Ushbu taklif yoki xodimlik bog‘lanishi bekor qilingan.
                          </span>
                          {inv.respondedAt && (
                            <span className="text-[10px] text-slate-500 font-bold">
                              {formatDate(inv.respondedAt)}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </>
            )}

            {activeTab === 'all' && (
              <>
                {visibleMessages.length === 0 ? (
                  <div className="py-12 max-sm:py-8 text-center space-y-3">
                    <div className="w-16 h-16 max-sm:w-12 max-sm:h-12 rounded-3xl max-sm:rounded-2xl bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-300 flex items-center justify-center mx-auto border border-slate-200/70 dark:border-slate-700">
                      <Bell className="w-8 h-8 max-sm:w-6 max-sm:h-6 stroke-[1.5]" />
                    </div>
                    <div className="px-4">
                      <h4 className="font-extrabold text-slate-800 dark:text-slate-100 text-sm">{t('noAllMessages', 'Xabarlar yo‘q')}</h4>
                      <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">
                        {t('mailboxSubtitle', 'Sizga yuborilgan barcha bildirishnomalar va takliflar bu yerda aks etadi.')}
                      </p>
                    </div>
                  </div>
                ) : (
                  visibleMessages.map((m) => {
                    const isUnread = m.read === false || m.isRead === false || (m.type === 'staff_invitation' && m.status === 'Kutilmoqda');
                    return (
                    <div
                      key={m.id}
                      className={`p-4 max-sm:p-3 rounded-2xl border space-y-2.5 text-xs transition-colors ${
                        isUnread
                          ? 'bg-blue-50/75 dark:bg-blue-950/35 border-blue-200 dark:border-blue-500/40 shadow-xs'
                          : 'bg-slate-50/90 dark:bg-slate-800/60 border-slate-200/90 dark:border-slate-700/80'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2 border-b border-slate-200/70 dark:border-slate-700/70 pb-2">
                        <div className="flex items-center gap-2 flex-wrap min-w-0">
                          {isUnread && (
                            <span className="w-2 h-2 rounded-full bg-blue-600 dark:bg-blue-400 shrink-0" title="O‘qilmagan" />
                          )}
                          <span className="font-extrabold text-slate-900 dark:text-white leading-snug">
                            {m.title || (m.type === 'staff_invitation' ? t('staffInvitationType', 'Xodimlik taklifi') : t('notifications', 'Xabar'))}
                          </span>
                          {m.storeName && (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-blue-100/80 dark:bg-blue-900/50 text-blue-800 dark:text-blue-200">
                              {m.storeName}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-[10px] text-slate-600 dark:text-slate-300 font-semibold whitespace-nowrap">
                            {formatDate(m.createdAt)}
                          </span>
                          {m.type === 'staff_invitation' && m.status === 'Kutilmoqda' && (
                            <button
                              type="button"
                              onClick={() => handleDelete(m)}
                              disabled={actionLoading === m.id}
                              className="p-1.5 rounded-xl text-slate-500 dark:text-slate-300 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 transition-colors cursor-pointer disabled:opacity-50"
                              title={t('delete', 'O‘chirish')}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                      <p className="text-slate-800 dark:text-slate-100 font-medium leading-relaxed">
                        {m.message ||
                          `"${m.storeName}" do‘koniga xodimlik taklifi yuborildi. Holati: ${m.status}`}
                      </p>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-300 pt-1">
                        <span className="truncate max-w-full">{t('staffNameLabel', 'Yuboruvchi')}: <strong className="text-slate-800 dark:text-slate-100">{m.fromUser?.name || m.fromUser?.email}</strong></span>
                        <span className={`font-bold px-2 py-0.5 rounded-lg border text-[10px] ${
                          m.status === 'Qabul qilindi'
                            ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-700/60'
                            : m.status === 'Rad etildi'
                            ? 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-700/60'
                            : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                        }`}>
                          {t('status', 'Holat')}: {m.status}
                        </span>
                      </div>
                    </div>
                  );})
                )}
              </>
            )}
          </div>


        </div>
      </div>
    </ModalPortal>
  );
};
