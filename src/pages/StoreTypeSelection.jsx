// src/pages/StoreTypeSelection.jsx
import React, { useState, useEffect } from 'react';
import {
  ShoppingBag,
  ArrowRight,
  Shield,
  Zap,
  Cloud,
  Store,
  Plus,
  CheckCircle2,
  X,
  Mail
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useStore } from '../context/StoreContext';
import { useLanguage } from '../context/LanguageContext';
import { useToast } from '../context/ToastContext';
import { BackgroundWaves } from '../components/BackgroundWaves';
import { StoreBadgeIcon, StoreIcon } from '../components/StoreIcon';
import { MailboxModal } from '../components/MailboxModal';
import { getPendingInvitationsCount, getPendingInvitationsCountAsync } from '../services/mailService';
import { SavatchiLogo } from '../components/SavatchiLogo';

export const StoreTypeSelection = ({ onSelectComplete }) => {
  const { user } = useAuth();
  const { userStores, currentStore, switchStore, createNewStore, selectedStoreId, isEmployee } = useStore();
  const { t } = useLanguage();
  const { notifySuccess, notifyInfo, notifyError } = useToast();

  const [createModalType, setCreateModalType] = useState(null); // store card object
  const [newStoreName, setNewStoreName] = useState('');
  const [isMailboxOpen, setIsMailboxOpen] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);

  // Xodim avtomatik o'z do'koniga yo'naltiriladi (Talab 9: SelectStore sahifasiga yuborilmasin)
  useEffect(() => {
    if (isEmployee && selectedStoreId && onSelectComplete) {
      onSelectComplete(selectedStoreId);
    }
  }, [isEmployee, selectedStoreId, onSelectComplete]);

  useEffect(() => {
    let active = true;
    const updateCount = () => {
      setPendingCount(getPendingInvitationsCount(user));
    };
    updateCount();
    if (user?.id || user?.email) {
      getPendingInvitationsCountAsync(user)
        .then((cnt) => { if (active) setPendingCount(cnt); })
        .catch(() => {});
    }
    window.addEventListener('savatchi_mail_updated', updateCount);
    window.addEventListener('savatchi_invitation_accepted', updateCount);
    window.addEventListener('savatchi_invitation_rejected', updateCount);
    return () => {
      active = false;
      window.removeEventListener('savatchi_mail_updated', updateCount);
      window.removeEventListener('savatchi_invitation_accepted', updateCount);
      window.removeEventListener('savatchi_invitation_rejected', updateCount);
    };
  }, [user]);

  useEffect(() => {
    const handleAccepted = (e) => {
      const storeId = e.detail?.storeId;
      if (storeId && onSelectComplete) {
        onSelectComplete(storeId);
      }
    };
    window.addEventListener('savatchi_invitation_accepted', handleAccepted);
    return () => window.removeEventListener('savatchi_invitation_accepted', handleAccepted);
  }, [onSelectComplete]);

  const handleSelectExisting = (storeId) => {
    const isActuallySwitching = Boolean(selectedStoreId && selectedStoreId !== storeId);
    switchStore(storeId);
    const targetStore = userStores.find(s => s.id === storeId);
    if (isActuallySwitching) {
      notifyInfo(t('storeSwitched', 'Do‘kon almashtirildi'), `"${targetStore?.name || 'Do‘kon'}" paneliga o‘tildi.`, { position: 'center' });
    } else {
      notifySuccess(t('storeSelected', 'Do‘kon tanlandi'), `"${targetStore?.name || 'Do‘kon'}" do‘koni faollashtirildi.`);
    }
    if (onSelectComplete) {
      onSelectComplete(storeId);
    }
  };

  const handleOpenCreateModal = (card) => {
    if (isEmployee) {
      notifyError('Ruxsat cheklangan', 'Xodimlar yangi do‘kon ochish huquqiga ega emas!');
      return;
    }
    setCreateModalType(card);
    setNewStoreName(`Savatchi ${card.title} Do‘koni`);
  };

  const handleConfirmCreate = async (e) => {
    e.preventDefault();
    if (isEmployee) {
      notifyError('Ruxsat cheklangan', 'Xodimlar yangi do‘kon ochish huquqiga ega emas!');
      setCreateModalType(null);
      return;
    }
    if (!createModalType) return;
    try {
      const created = await createNewStore({
        name: newStoreName,
        type: createModalType.id
      });
      notifySuccess(t('storeCreated', 'Do‘kon ochildi!'), `"${newStoreName}" do‘koni muvaffaqiyatli yaratildi.`);
      setCreateModalType(null);
      if (onSelectComplete && created?.id) {
        onSelectComplete(created.id);
      }
    } catch (err) {
      notifyError(t('storeCreateFailed', 'Xatolik yuz berdi'), err.message || 'Do‘kon yaratishda xatolik yuz berdi.');
    }
  };

  const storeCards = [
    {
      id: 'food',
      titleKey: 'storeFood',
      title: 'Oziq-ovqat',
      descKey: 'storeFoodDesc',
      desc: 'Oziq-ovqat, ichimliklar, sabzavot-mevalar va bakkaliya',
    },
    {
      id: 'phone',
      titleKey: 'storePhone',
      title: 'Telefon',
      descKey: 'storePhoneDesc',
      desc: 'Smartfonlar, planshetlar, gadjetlar va IMEI hisobi',
    },
    {
      id: 'clothing',
      titleKey: 'storeClothing',
      title: 'Kiyim-kechak',
      descKey: 'storeClothingDesc',
      desc: 'Kiyimlar, oyoq kiyimlar, razmerlar va ranglar',
    },
    {
      id: 'cosmetics',
      titleKey: 'storeCosmetics',
      title: 'Kosmetika',
      descKey: 'storeCosmeticsDesc',
      desc: 'Pardoz, parfyum va go‘zallik parvarishi',
    },
    {
      id: 'construction',
      titleKey: 'storeConstruction',
      title: 'Qurilish mollari',
      descKey: 'storeConstructionDesc',
      desc: 'Sement, bo‘yoqlar, santexnika va asbob-uskunalar',
    },
    {
      id: 'household',
      titleKey: 'storeHousehold',
      title: 'Uy-ro‘zg‘or',
      descKey: 'storeHouseholdDesc',
      desc: 'Idish-tovoqlar, tozalash vositalari va oshxona anjomlari',
    },
    {
      id: 'sport',
      titleKey: 'storeSport',
      title: 'Sport jihozlari',
      descKey: 'storeSportDesc',
      desc: 'Futbol, fitnes, boks va trenajyor jihozlari',
    },
    {
      id: 'accessories',
      titleKey: 'storeAccessories',
      title: 'Aksessuarlar',
      descKey: 'storeAccessoriesDesc',
      desc: 'Powerbanklar, quloqchinlar, simsiz zaryadkalar va kabellar',
    },
    {
      id: 'flower',
      titleKey: 'storeFlower',
      title: 'Gul do‘koni',
      descKey: 'storeFlowerDesc',
      desc: 'Tirik gullar, bayramona buketlar va xona o‘simliklari',
    },
  ];

  return (
    <div className="min-h-screen bg-[#F4F7FC] text-slate-800 font-sans relative flex flex-col justify-between select-none overflow-x-hidden">
      <BackgroundWaves />

      {/* Top Navbar */}
      <header className="relative z-10 px-6 max-sm:px-3 lg:px-12 py-5 max-sm:py-2 max-sm:pt-[calc(0.5rem+env(safe-area-inset-top,0px))] flex items-center justify-between gap-2 border-b border-slate-200/60 bg-white/70 backdrop-blur-md">
        <div className="flex items-center space-x-3.5 max-sm:space-x-2 min-w-0">
          <div className="w-11 h-11 max-sm:w-8 max-sm:h-8 rounded-2xl max-sm:rounded-xl bg-white p-0.5 shadow-lg shadow-blue-500/10 flex items-center justify-center shrink-0 border border-slate-100 overflow-hidden">
            <SavatchiLogo className="w-full h-full object-contain" />
          </div>
          <div className="min-w-0">
            <h1 className="text-xl max-sm:text-base font-black tracking-tight text-slate-900 leading-none truncate">
              {t('appName', 'Savatchi')}
            </h1>
            <p className="text-[11px] max-sm:text-[10px] font-semibold text-slate-400 mt-1 max-sm:mt-0.5 truncate">
              {t('storeManagementPlatform', 'Do‘kon boshqaruv platformasi')}
            </p>
          </div>
        </div>


        {/* Right side: Mailbox & Pending invitations */}
        <div className="flex items-center space-x-3">
          <button
            onClick={() => setIsMailboxOpen(true)}
            className="relative p-2.5 max-sm:p-2 max-sm:min-h-[38px] max-sm:min-w-[38px] rounded-2xl max-sm:rounded-xl bg-white border border-slate-200/80 text-slate-600 hover:text-slate-900 shadow-xs cursor-pointer hover:bg-slate-50 transition-colors flex items-center justify-center gap-2"
            title="Pochta va takliflar"
          >
            <Mail className="w-5 h-5 max-sm:w-4 max-sm:h-4 text-slate-600" />
            <span className="hidden sm:inline text-xs font-bold text-slate-700">Pochta</span>
            {pendingCount > 0 && (
              <span className="w-5 h-5 bg-rose-500 text-white text-[10px] font-black rounded-full flex items-center justify-center animate-pulse shadow-xs">
                {pendingCount}
              </span>
            )}
          </button>
        </div>
      </header>

      {/* Main Selection Area */}
      <main className="relative z-10 flex-1 max-w-7xl mx-auto px-6 max-sm:px-3 lg:px-8 py-10 max-sm:py-3.5 w-full">
        {/* Pending Invitation Alert Banner */}
        {pendingCount > 0 && (
          <div className="mb-8 max-sm:mb-4 p-5 sm:p-6 max-sm:p-3.5 rounded-3xl max-sm:rounded-2xl bg-gradient-to-r from-blue-600 via-indigo-600 to-purple-600 text-white shadow-xl shadow-blue-500/20 flex flex-col sm:flex-row items-center justify-between gap-4 max-sm:gap-3 animate-in fade-in slide-in-from-top-4 duration-300">
            <div className="flex items-center gap-4 max-sm:gap-3 text-center sm:text-left max-sm:text-left">
              <div className="w-12 h-12 max-sm:w-10 max-sm:h-10 rounded-2xl max-sm:rounded-xl bg-white/20 backdrop-blur-md flex items-center justify-center shrink-0 border border-white/20 shadow-inner">
                <Mail className="w-6 h-6 max-sm:w-5 max-sm:h-5 text-white" />
              </div>
              <div>
                <span className="text-[10px] font-black uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-white/20 text-white border border-white/30 inline-block mb-1">
                  Yangi xodimlik taklifi ({pendingCount})
                </span>
                <h3 className="text-base sm:text-lg max-sm:text-sm font-black text-white leading-snug">
                  Sizga do‘konga qo‘shilish uchun xodimlik taklifi yuborilgan!
                </h3>
                <p className="text-xs max-sm:text-[11px] text-blue-100 font-medium mt-0.5">
                  Taklifni qabul qilib, to‘g‘ridan-to‘g‘ri do‘kon boshqaruv paneliga kiring.
                </p>
              </div>
            </div>
            <button
              onClick={() => setIsMailboxOpen(true)}
              className="w-full sm:w-auto px-6 py-3 max-sm:py-2.5 max-sm:rounded-xl rounded-2xl bg-white text-blue-600 hover:bg-blue-50 font-black text-xs shadow-lg shadow-black/10 transition-all flex items-center justify-center gap-2 cursor-pointer shrink-0 active:scale-95"
            >
              <Mail className="w-4 h-4 text-blue-600" />
              <span>Taklifni ochish va qabul qilish</span>
            </button>
          </div>
        )}
        {/* Title Header */}
        <div className="text-center max-w-2xl mx-auto space-y-3 max-sm:space-y-1.5 mb-10 max-sm:mb-4">
          <span className="text-[11px] max-sm:text-[10px] font-extrabold uppercase tracking-widest px-3 max-sm:px-2.5 py-1 max-sm:py-0.5 rounded-full bg-blue-100 text-blue-700 border border-blue-200 inline-block">
            {t('nineBusinessTypes', '9 xil biznes sohasi')}
          </span>
          <h2 className="text-3xl sm:text-4xl max-sm:text-xl font-black text-slate-900 tracking-tight">
            {t('selectStoreType', 'Do‘kon turini tanlang')}
          </h2>
          <p className="text-sm max-sm:text-[11px] text-slate-500 font-medium max-sm:leading-snug">
            {t('selectStoreSubtitle', 'Har bir magazin turi uchun moslashtirilgan tovar parametrlari, ombor jadvali va kassa tizimi avtomatik faollashadi.')}
          </p>
        </div>

        {/* 9 Store Type Cards Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 max-sm:gap-2.5">
          {storeCards.map((card) => {
            const existingStore = userStores.find(s => s.type === card.id);
            const isCurrentlySelected = Boolean(selectedStoreId && currentStore?.id && (currentStore.id === existingStore?.id || currentStore.type === card.id));

            return (
              <div
                key={card.id}
                className={`bg-white rounded-3xl max-sm:rounded-2xl p-6 max-sm:p-3 border transition-all duration-200 flex flex-col justify-between shadow-xs hover:shadow-xl group relative overflow-hidden ${
                  isCurrentlySelected
                    ? 'border-blue-500 ring-2 ring-blue-500/20 shadow-md'
                    : 'border-slate-200/90 hover:border-blue-300'
                }`}
              >
                <div className="max-sm:flex max-sm:items-center max-sm:gap-3">
                  <div className="flex items-start justify-between mb-4 max-sm:mb-0 max-sm:shrink-0">
                    <div className="max-sm:scale-90 max-sm:origin-left">
                      <StoreBadgeIcon type={card.id} size="lg" />
                    </div>

                    {isCurrentlySelected && (
                      <span className="max-sm:hidden text-[11px] font-black px-3 py-1 rounded-xl bg-blue-50 text-blue-700 border border-blue-200 flex items-center gap-1">
                        <CheckCircle2 className="w-3.5 h-3.5 text-blue-600" />
                        {t('activeStatus', 'Faol')}
                      </span>
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-lg max-sm:text-sm font-black text-slate-900 group-hover:text-blue-600 transition-colors truncate">
                        {t(card.titleKey, card.title)}
                      </h3>
                      {isCurrentlySelected && (
                        <span className="hidden max-sm:inline-flex text-[10px] font-black px-2 py-0.5 rounded-lg bg-blue-50 text-blue-700 border border-blue-200 items-center gap-1 shrink-0">
                          <CheckCircle2 className="w-3 h-3 text-blue-600" />
                          {t('activeStatus', 'Faol')}
                        </span>
                      )}
                    </div>

                    <p className="text-xs max-sm:text-[11px] text-slate-500 font-medium mt-1.5 max-sm:mt-0.5 leading-relaxed max-sm:leading-snug max-sm:line-clamp-2">
                      {t(card.descKey, card.desc)}
                    </p>
                  </div>
                </div>

                <div className="pt-6 mt-6 max-sm:pt-2.5 max-sm:mt-2.5 border-t border-slate-100 flex items-center justify-between">
                  {existingStore ? (
                    <button
                      onClick={() => handleSelectExisting(existingStore.id)}
                      className="w-full py-3 max-sm:py-2 max-sm:min-h-[38px] rounded-2xl max-sm:rounded-xl bg-slate-900 hover:bg-blue-600 text-white font-extrabold text-xs flex items-center justify-center space-x-2 transition-all cursor-pointer shadow-sm"
                    >
                      <span>{t('goToStore', 'Do‘konga o‘tish')}</span>
                      <ArrowRight className="w-4 h-4 max-sm:w-3.5 max-sm:h-3.5" />
                    </button>
                  ) : (
                    <button
                      onClick={() => handleOpenCreateModal(card)}
                      className="w-full py-3 max-sm:py-2 max-sm:min-h-[38px] rounded-2xl max-sm:rounded-xl bg-blue-50 hover:bg-blue-600 text-blue-700 hover:text-white font-extrabold text-xs flex items-center justify-center space-x-2 transition-all cursor-pointer border border-blue-200/80"
                    >
                      <Plus className="w-4 h-4 max-sm:w-3.5 max-sm:h-3.5" />
                      <span>{t('openNewStore', 'Yangi do‘kon ochish')}</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </main>

      {/* Create New Store Modal */}
      {createModalType && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4 max-sm:p-2.5 font-sans select-none animate-in fade-in duration-150">
          <div className="bg-white rounded-3xl max-sm:rounded-2xl p-7 max-sm:p-4 max-sm:max-h-[92dvh] max-sm:overflow-y-auto w-full max-w-md shadow-2xl border border-slate-100 space-y-5 max-sm:space-y-3.5">
            <div className="flex items-center justify-between border-b border-slate-100 pb-4 max-sm:pb-3">
              <div className="flex items-center space-x-3">
                <StoreBadgeIcon type={createModalType.id} size="md" />
                <div>
                  <h3 className="font-black text-slate-900 text-base max-sm:text-sm">
                    {t('openNewStore', 'Yangi do‘kon ochish')}
                  </h3>
                  <p className="text-xs max-sm:text-[11px] text-slate-400">
                    {t(createModalType.titleKey, createModalType.title)} {t('categorySphere', 'sohasi')}
                  </p>
                </div>
              </div>

              <button
                onClick={() => setCreateModalType(null)}
                className="p-1.5 rounded-xl text-slate-400 hover:text-slate-600 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleConfirmCreate} className="space-y-4 max-sm:space-y-3 text-xs">
              <div>
                <label className="font-bold text-slate-700 block mb-1">
                  {t('storeNameLabel', 'Do‘kon nomi *')}
                </label>
                <input
                  type="text"
                  required
                  value={newStoreName}
                  onChange={(e) => setNewStoreName(e.target.value)}
                  className="w-full p-3.5 max-sm:p-2.5 bg-slate-50 border border-slate-200 rounded-2xl max-sm:rounded-xl font-bold text-sm max-sm:text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                />
              </div>

              <div className="flex items-center space-x-3 max-sm:space-x-2 pt-3 max-sm:pt-1">
                <button
                  type="button"
                  onClick={() => setCreateModalType(null)}
                  className="flex-1 py-3 max-sm:py-2.5 rounded-2xl max-sm:rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs transition-colors cursor-pointer"
                >
                  {t('cancel', 'Bekor qilish')}
                </button>
                <button
                  type="submit"
                  className="flex-1 py-3 max-sm:py-2.5 rounded-2xl max-sm:rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white font-extrabold text-xs shadow-lg shadow-blue-600/25 transition-all cursor-pointer"
                >
                  {t('btnCreateStore', 'Do‘konni yaratish')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Mailbox Modal */}
      <MailboxModal isOpen={isMailboxOpen} onClose={() => setIsMailboxOpen(false)} />
    </div>
  );
};
