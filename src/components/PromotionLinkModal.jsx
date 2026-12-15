import React, { useState, useEffect, useMemo } from 'react';
import { ModalPortal } from './ModalPortal';
import { X, Link2, Trash2, Sparkles, AlertTriangle, CheckCircle2, Power, Package, ArrowRight } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { useToast } from '../context/ToastContext';
import {
  ALLOWED_PROMO_TYPES,
  buildPromoTypeInfo,
  validatePromotionDraft
} from '../utils/promotionUtils';
import { formatProductStockDisplay } from '../utils/weightUtils';

export const PromotionLinkModal = ({ isOpen, onClose }) => {
  const {
    products = [],
    promotions = [],
    addPromotion,
    updatePromotion,
    deletePromotion,
    isItemPendingDelete
  } = useStore();
  const { notifySuccess, notifyError } = useToast();

  const activeProducts = useMemo(
    () => (products || []).filter((p) => p && !isItemPendingDelete?.(p.id)),
    [products, isItemPendingDelete]
  );

  const [mainProductId, setMainProductId] = useState('');
  const [bonusProductId, setBonusProductId] = useState('');
  const [mainQty, setMainQty] = useState('2');
  const [bonusQty, setBonusQty] = useState('1');
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    if (activeProducts.length > 0) {
      setMainProductId((prev) =>
        activeProducts.some((p) => p.id === prev) ? prev : activeProducts[0].id
      );
      setBonusProductId((prev) =>
        activeProducts.some((p) => p.id === prev)
          ? prev
          : (activeProducts[1]?.id || activeProducts[0].id)
      );
    }
    setMainQty('2');
    setBonusQty('1');
  }, [isOpen, activeProducts]);

  const promoInfo = useMemo(
    () => buildPromoTypeInfo(mainQty, bonusQty),
    [mainQty, bonusQty]
  );

  const selectedMainProd = useMemo(
    () => activeProducts.find((p) => p.id === mainProductId) || null,
    [activeProducts, mainProductId]
  );

  const selectedBonusProd = useMemo(
    () => activeProducts.find((p) => p.id === bonusProductId) || null,
    [activeProducts, bonusProductId]
  );

  const draftValidation = useMemo(
    () =>
      validatePromotionDraft({
        mainProductId,
        bonusProductId,
        mainQty,
        bonusQty
      }),
    [mainProductId, bonusProductId, mainQty, bonusQty]
  );

  const getProductName = (id) => {
    const found = (products || []).find((p) => p.id === id);
    return found ? `${found.emoji ? `${found.emoji} ` : ''}${found.name}` : 'Noma’lum mahsulot';
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (isSaving) return;

    const check = validatePromotionDraft({ mainProductId, bonusProductId, mainQty, bonusQty });
    if (!check.ok) {
      notifyError('Aksiya saqlanmadi', check.error);
      return;
    }

    setIsSaving(true);
    try {
      await addPromotion({
        mainProductId: check.mainProductId,
        bonusProductId: check.bonusProductId,
        mainQty: check.mainQty,
        bonusQty: check.bonusQty,
        isActive: true
      });
      notifySuccess(
        `Aksiya saqlandi (${check.promoType})`,
        `${selectedMainProd?.name || 'Asosiy'} (${check.mainQty}) + ${selectedBonusProd?.name || 'Bonus'} (${check.bonusQty} bonus)`
      );
    } catch (err) {
      notifyError('Xatolik', err?.message || 'Aksiyani saqlashda xatolik yuz berdi');
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggleActive = async (promo) => {
    try {
      await updatePromotion(promo.id, { isActive: promo.isActive === false });
      notifySuccess(
        promo.isActive === false ? 'Aksiya faollashtirildi' : 'Aksiya to‘xtatildi',
        `${promo.promoType} aksiyasi yangilandi.`
      );
    } catch (err) {
      notifyError('Xatolik', err?.message || 'Holatni o‘zgartirib bo‘lmadi');
    }
  };

  const handleDelete = async (promo) => {
    try {
      await deletePromotion(promo.id);
      notifySuccess('Aksiya o‘chirildi', `${promo.promoType} aksiyasi olib tashlandi.`);
    } catch (err) {
      notifyError('Xatolik', err?.message || 'O‘chirishda xatolik yuz berdi');
    }
  };

  if (!isOpen) return null;

  return (
    <ModalPortal>
      <div
        className="fixed inset-0 z-[105] flex items-center justify-center p-4 max-sm:p-2 bg-slate-950/65 dark:bg-black/75 backdrop-blur-sm animate-in fade-in duration-200 font-sans"
        data-testid="promotion-link-modal"
      >
        <div className="bg-white dark:bg-[var(--sv-card)] rounded-3xl max-sm:rounded-2xl w-full max-w-2xl shadow-2xl overflow-hidden border border-slate-200 dark:border-[var(--sv-border)] flex flex-col max-h-[90vh] max-sm:max-h-[92dvh]">
          {/* Header */}
          <div className="flex items-center justify-between px-6 py-4 max-sm:px-3.5 max-sm:py-2.5 border-b border-slate-200/80 dark:border-[var(--sv-border)] bg-[#F8FAFC] dark:bg-[var(--sv-muted)] shrink-0">
            <div className="flex items-center gap-3.5 max-sm:gap-2 min-w-0">
              <div className="w-10 h-10 max-sm:w-8 max-sm:h-8 rounded-2xl max-sm:rounded-xl bg-[#EEF2FF] dark:bg-indigo-500/20 border border-indigo-200 dark:border-indigo-400/35 flex items-center justify-center text-indigo-600 dark:text-indigo-300 shadow-xs shrink-0">
                <Link2 className="w-5 h-5 max-sm:w-4 max-sm:h-4" />
              </div>
              <div className="min-w-0">
                <h2 className="text-base sm:text-lg max-sm:text-sm font-extrabold text-slate-900 leading-snug">
                  Mahsulotlarni bog‘lash va Bonus aksiyasi
                </h2>
                <p className="text-xs text-slate-500 font-medium mt-0.5 max-sm:hidden">
                  POS savdosida asosiy mahsulot yetarli miqdorda sotilganda bonus avtomatik qo‘shiladi
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-300 dark:hover:text-white dark:hover:bg-[var(--sv-hover)] transition-colors cursor-pointer shrink-0"
              aria-label="Yopish"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="overflow-y-auto p-6 max-sm:p-3.5 space-y-5 max-sm:space-y-3">
            {activeProducts.length === 0 ? (
              <div className="space-y-4">
                <div
                  data-testid="promo-empty-products"
                  className="p-6 sm:p-7 text-center rounded-2xl border border-amber-200/90 dark:border-amber-400/30 bg-[#FFFBEB] dark:bg-amber-500/10 flex flex-col items-center gap-3"
                >
                  <div className="w-12 h-12 rounded-2xl bg-[#FEF3C7] dark:bg-amber-500/20 border border-amber-200 dark:border-amber-400/35 flex items-center justify-center text-amber-700 dark:text-amber-300 shadow-xs">
                    <Package className="w-6 h-6" />
                  </div>
                  <div className="space-y-1 max-w-sm">
                    <p className="text-sm sm:text-base font-extrabold text-slate-900">
                      Omborda mahsulotlar mavjud emas
                    </p>
                    <p className="text-xs font-semibold text-amber-800 dark:text-amber-200/90 leading-relaxed">
                      Avval omborga kamida bitta mahsulot qo‘shing. Shundan so‘ng asosiy va bonus mahsulotlarni aksiya bilan bog‘lashingiz mumkin.
                    </p>
                  </div>
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={onClose}
                    className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-[var(--sv-border)] bg-slate-50 dark:bg-[var(--sv-muted)] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[var(--sv-hover)] font-bold text-sm transition-colors cursor-pointer"
                  >
                    Bekor qilish
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-4 max-sm:space-y-2.5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 max-sm:gap-2.5">
                  {/* Asosiy mahsulot */}
                  <div className="p-4 max-sm:p-3 rounded-2xl max-sm:rounded-xl border border-rose-200 dark:border-rose-500/35 bg-[#FFF1F2]/75 dark:bg-rose-500/10 space-y-3 max-sm:space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-extrabold uppercase tracking-wider text-rose-700 dark:text-rose-300">
                        Asosiy mahsulot
                      </span>
                      <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-[#FFE4E6] dark:bg-rose-500/25 text-rose-700 dark:text-rose-200 border border-rose-200/80 dark:border-rose-400/30">
                        Qizil slot
                      </span>
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1.5">
                        Mahsulotni tanlang
                      </label>
                      <select
                        value={mainProductId}
                        onChange={(e) => setMainProductId(e.target.value)}
                        data-testid="promo-main-product"
                        className="w-full px-3 py-2.5 bg-white dark:bg-[var(--sv-card)] border border-slate-200 dark:border-[var(--sv-border)] rounded-xl text-sm font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-rose-500/25 focus:border-rose-400 cursor-pointer"
                      >
                        {activeProducts.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.emoji || '📦'} {p.name} ({formatProductStockDisplay(p)})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1.5">
                        Asosiy mahsulot miqdori
                      </label>
                      <input
                        type="number"
                        min="1"
                        max="5"
                        step="1"
                        value={mainQty}
                        onChange={(e) => setMainQty(e.target.value)}
                        data-testid="promo-main-qty"
                        className="w-full px-3 py-2 bg-white dark:bg-[var(--sv-card)] border border-slate-200 dark:border-[var(--sv-border)] rounded-xl text-sm font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-rose-500/25 focus:border-rose-400"
                      />
                    </div>
                  </div>

                  {/* Bonus mahsulot */}
                  <div className="p-4 max-sm:p-3 rounded-2xl max-sm:rounded-xl border border-emerald-200 dark:border-emerald-500/35 bg-[#ECFDF5]/75 dark:bg-emerald-500/10 space-y-3 max-sm:space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-extrabold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                        Bonus mahsulot
                      </span>
                      <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-[#D1FAE5] dark:bg-emerald-500/25 text-emerald-700 dark:text-emerald-200 border border-emerald-200/80 dark:border-emerald-400/30">
                        Yashil slot (0 so‘m)
                      </span>
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1.5">
                        Bonus mahsulotni tanlang
                      </label>
                      <select
                        value={bonusProductId}
                        onChange={(e) => setBonusProductId(e.target.value)}
                        data-testid="promo-bonus-product"
                        className="w-full px-3 py-2.5 bg-white dark:bg-[var(--sv-card)] border border-slate-200 dark:border-[var(--sv-border)] rounded-xl text-sm font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-emerald-400 cursor-pointer"
                      >
                        {activeProducts.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.emoji || '🎁'} {p.name} ({formatProductStockDisplay(p)})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1.5">
                        Bonus mahsulot miqdori
                      </label>
                      <input
                        type="number"
                        min="1"
                        max="3"
                        step="1"
                        value={bonusQty}
                        onChange={(e) => setBonusQty(e.target.value)}
                        data-testid="promo-bonus-qty"
                        className="w-full px-3 py-2 bg-white dark:bg-[var(--sv-card)] border border-slate-200 dark:border-[var(--sv-border)] rounded-xl text-sm font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-emerald-400"
                      />
                    </div>
                  </div>
                </div>

                {/* Tanlangan mahsulotlar va Avtomatik Aksiya turi */}
                <div
                  className={`p-4 rounded-2xl border transition-all ${
                    promoInfo.isValid
                      ? 'bg-[#EEF2FF] dark:bg-indigo-500/15 border-indigo-200 dark:border-indigo-400/35'
                      : 'bg-[#FFF1F2] dark:bg-rose-500/15 border-rose-300 dark:border-rose-400/40'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-1.5 min-w-0">
                      <p className="text-xs font-bold text-slate-500">Tanlangan bog‘lanish</p>
                      <div className="flex flex-wrap items-center gap-2 text-xs font-extrabold">
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#FFE4E6] dark:bg-rose-500/20 text-rose-800 dark:text-rose-200 border border-rose-200/80 dark:border-rose-400/30">
                          {promoInfo.mainQty || 0} ta {selectedMainProd?.name || 'mahsulot'}
                        </span>
                        <ArrowRight className="w-3.5 h-3.5 text-slate-400 dark:text-slate-300 shrink-0" />
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#D1FAE5] dark:bg-emerald-500/20 text-emerald-800 dark:text-emerald-200 border border-emerald-200/80 dark:border-emerald-400/30">
                          {promoInfo.bonusQty || 0} ta {selectedBonusProd?.name || 'bonus'}
                        </span>
                        {mainProductId && bonusProductId && mainProductId === bonusProductId && (
                          <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-[#E0E7FF] dark:bg-indigo-500/25 text-indigo-700 dark:text-indigo-200 border border-indigo-200 dark:border-indigo-400/30">
                            Bir xil mahsulot
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-xs font-bold text-slate-600">Aksiya turi:</span>
                      <span
                        data-testid="promo-detected-type"
                        className={`px-3 py-1 rounded-xl text-sm font-black tracking-wide border ${
                          promoInfo.isValid
                            ? 'bg-emerald-700 text-white border-emerald-700 shadow-sm'
                            : 'bg-rose-600 text-white border-rose-600'
                        }`}
                      >
                        {promoInfo.promoType || 'Noto‘g‘ri'}
                      </span>
                    </div>
                  </div>

                  {!promoInfo.isValid ? (
                    <div
                      data-testid="promo-validation-error"
                      className="mt-3 flex items-start gap-2 text-xs font-bold text-rose-700 dark:text-rose-300"
                    >
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>
                        {draftValidation.error ||
                          `Faqat quyidagi 12 ta aksiya turiga ruxsat beriladi: ${ALLOWED_PROMO_TYPES.join(', ')}`}
                      </span>
                    </div>
                  ) : (
                    <div className="mt-2.5 flex items-center gap-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      <span>
                        Ruxsat etilgan aksiya turi ({promoInfo.promoType}). Qoidaga mos keladi.
                      </span>
                    </div>
                  )}

                  <div className="mt-3 pt-3 border-t border-slate-200/80 dark:border-[var(--sv-border)] flex flex-wrap gap-1.5">
                    {ALLOWED_PROMO_TYPES.map((typeStr) => {
                      const [m, b] = typeStr.split('+');
                      const isCur = promoInfo.promoType === typeStr;
                      return (
                        <button
                          key={typeStr}
                          type="button"
                          onClick={() => {
                            setMainQty(m);
                            setBonusQty(b);
                          }}
                          className={`px-2.5 py-1 max-sm:px-3 max-sm:py-2 max-sm:min-h-[36px] rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                            isCur
                              ? 'bg-indigo-600 dark:bg-indigo-500 text-white border border-indigo-600 dark:border-indigo-400 shadow-sm'
                              : 'bg-white dark:bg-[var(--sv-muted)] text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-[var(--sv-border)] hover:bg-[#EEF2FF] dark:hover:bg-indigo-500/20 hover:text-indigo-700 dark:hover:text-indigo-200'
                          }`}
                        >
                          {typeStr}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex items-center justify-end max-sm:grid max-sm:grid-cols-2 max-sm:items-stretch gap-3 max-sm:gap-2 pt-1">
                  <button
                    type="button"
                    onClick={onClose}
                    className="px-4 py-2.5 max-sm:min-h-[40px] rounded-xl border border-slate-200 dark:border-[var(--sv-border)] bg-slate-50 dark:bg-[var(--sv-muted)] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[var(--sv-hover)] font-bold text-sm max-sm:text-xs transition-colors cursor-pointer"
                  >
                    Bekor qilish
                  </button>
                  <button
                    type="submit"
                    disabled={!draftValidation.ok || isSaving}
                    data-testid="promo-save-btn"
                    className="flex items-center justify-center gap-2 px-5 py-2.5 max-sm:min-h-[40px] rounded-xl bg-indigo-600 bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-500 hover:to-blue-500 disabled:opacity-45 disabled:cursor-not-allowed text-white font-bold text-sm max-sm:text-xs shadow-lg shadow-indigo-600/25 transition-all cursor-pointer"
                  >
                    <Sparkles className="w-4 h-4" />
                    <span>{isSaving ? 'Saqlanmoqda...' : 'Aksiyani saqlash'}</span>
                  </button>
                </div>
              </form>
            )}

            {/* Saqlangan aksiyalar ro'yxati */}
            <div className="pt-3 border-t border-slate-200/80 dark:border-[var(--sv-border)] space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
                  Mavjud bonus aksiyalari ({(promotions || []).length})
                </h3>
              </div>

              {(promotions || []).length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-300 font-semibold py-3.5 text-center bg-[#F8FAFC] dark:bg-[var(--sv-muted)] rounded-2xl border border-dashed border-slate-200 dark:border-[var(--sv-border)]">
                  Hozircha saqlangan aksiya yo‘q
                </p>
              ) : (
                <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                  {promotions.map((pr) => {
                    const active = pr.isActive !== false;
                    return (
                      <div
                        key={pr.id}
                        data-testid={`promo-list-item-${pr.id}`}
                        className={`flex items-center justify-between max-sm:flex-col max-sm:items-stretch gap-3 max-sm:gap-2 px-3.5 py-2.5 rounded-2xl border transition-all ${
                          active
                            ? 'bg-white dark:bg-[var(--sv-muted)] border-slate-200 dark:border-[var(--sv-border)] shadow-xs'
                            : 'bg-[#F8FAFC] dark:bg-[var(--sv-page)] border-slate-200 dark:border-[var(--sv-border)] opacity-70'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="px-2 py-0.5 rounded-lg bg-indigo-600 dark:bg-indigo-500 text-white text-xs font-black">
                              {pr.promoType}
                            </span>
                            <span className="text-xs font-bold text-rose-700 dark:text-rose-300 truncate">
                              {pr.mainQty}× {getProductName(pr.mainProductId)}
                            </span>
                            <ArrowRight className="w-3 h-3 text-slate-400 shrink-0" />
                            <span className="text-xs font-bold text-emerald-700 dark:text-emerald-300 truncate">
                              {pr.bonusQty}× {getProductName(pr.bonusProductId)}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleToggleActive(pr)}
                            title={active ? 'Aksiyani pauza qilish' : 'Aksiyani yoqish'}
                            className={`p-1.5 rounded-xl border text-xs font-bold transition-colors cursor-pointer ${
                              active
                                ? 'bg-[#ECFDF5] dark:bg-emerald-500/20 border-emerald-200 dark:border-emerald-400/35 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-500/30'
                                : 'bg-slate-100 dark:bg-[var(--sv-hover)] border-slate-200 dark:border-[var(--sv-border)] text-slate-500 dark:text-slate-300 hover:bg-slate-200'
                            }`}
                          >
                            <Power className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(pr)}
                            title="Aksiyani o‘chirish"
                            className="p-1.5 rounded-xl bg-[#FFF1F2] dark:bg-rose-500/20 border border-rose-200 dark:border-rose-400/35 text-rose-600 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-500/30 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </ModalPortal>
  );
};
