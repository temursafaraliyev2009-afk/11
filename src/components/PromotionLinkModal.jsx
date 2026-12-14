import React, { useState, useEffect, useMemo } from 'react';
import { ModalPortal } from './ModalPortal';
import { X, Link2, Trash2, Sparkles, AlertTriangle, CheckCircle2, Power } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { useToast } from '../context/ToastContext';
import {
  ALLOWED_PROMO_TYPES,
  buildPromoTypeInfo,
  validatePromotionDraft
} from '../utils/promotionUtils';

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
        className="fixed inset-0 z-[105] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-200"
        data-testid="promotion-link-modal"
      >
        <div className="bg-white rounded-3xl w-full max-w-2xl shadow-2xl overflow-hidden border border-slate-200 flex flex-col max-h-[90vh]">
          {/* Header */}
          <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 bg-slate-50/70">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-indigo-50 border border-indigo-200 flex items-center justify-center text-indigo-600 shadow-sm">
                <Link2 className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-base sm:text-lg font-extrabold text-slate-900">
                  Mahsulotlarni bog‘lash va Bonus aksiyasi
                </h2>
                <p className="text-xs text-slate-500 font-medium">
                  POS savdosida asosiy mahsulot yetarli miqdorda sotilganda bonus avtomatik qo‘shiladi
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
              aria-label="Yopish"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="overflow-y-auto p-6 space-y-5">
            {activeProducts.length === 0 ? (
              <div className="p-6 text-center rounded-2xl border border-amber-200 bg-amber-50/70 text-amber-800 text-sm font-semibold">
                Avval omborga kamida bitta mahsulot qo‘shing.
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {/* Asosiy mahsulot */}
                  <div className="p-4 rounded-2xl border border-rose-200 bg-rose-50/40 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-extrabold uppercase tracking-wider text-rose-700">
                        Asosiy mahsulot
                      </span>
                      <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-rose-100 text-rose-700">
                        Qizil slot
                      </span>
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        Mahsulotni tanlang
                      </label>
                      <select
                        value={mainProductId}
                        onChange={(e) => setMainProductId(e.target.value)}
                        data-testid="promo-main-product"
                        className="w-full px-3 py-2.5 bg-white border border-slate-200 rounded-xl text-sm font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-rose-400/30 focus:border-rose-400"
                      >
                        {activeProducts.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.emoji || '📦'} {p.name} ({Number(p.stock) || 0} {p.unit || 'dona'})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">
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
                        className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-sm font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-rose-400/30 focus:border-rose-400"
                      />
                    </div>
                  </div>

                  {/* Bonus mahsulot */}
                  <div className="p-4 rounded-2xl border border-emerald-200 bg-emerald-50/40 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-extrabold uppercase tracking-wider text-emerald-700">
                        Bonus mahsulot
                      </span>
                      <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700">
                        Yashil slot (0 so‘m)
                      </span>
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        Bonus mahsulotni tanlang
                      </label>
                      <select
                        value={bonusProductId}
                        onChange={(e) => setBonusProductId(e.target.value)}
                        data-testid="promo-bonus-product"
                        className="w-full px-3 py-2.5 bg-white border border-slate-200 rounded-xl text-sm font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-400/30 focus:border-emerald-400"
                      >
                        {activeProducts.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.emoji || '🎁'} {p.name} ({Number(p.stock) || 0} {p.unit || 'dona'})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">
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
                        className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-sm font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-400/30 focus:border-emerald-400"
                      />
                    </div>
                  </div>
                </div>

                {/* Tanlangan mahsulotlar va Avtomatik Aksiya turi */}
                <div
                  className={`p-4 rounded-2xl border transition-all ${
                    promoInfo.isValid
                      ? 'bg-indigo-50/60 border-indigo-200'
                      : 'bg-rose-50/70 border-rose-300'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-1">
                      <p className="text-xs font-bold text-slate-500">Tanlangan bog‘lanish</p>
                      <p className="text-sm font-extrabold text-slate-900">
                        {promoInfo.mainQty || 0} ta {selectedMainProd?.name || 'mahsulot'} +{' '}
                        {promoInfo.bonusQty || 0} ta {selectedBonusProd?.name || 'bonus'}
                        {mainProductId && bonusProductId && mainProductId === bonusProductId && (
                          <span className="ml-2 text-[11px] font-bold px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-700">
                            Bir xil mahsulot
                          </span>
                        )}
                      </p>
                    </div>

                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold text-slate-600">Aksiya turi:</span>
                      <span
                        data-testid="promo-detected-type"
                        className={`px-3 py-1 rounded-xl text-sm font-black tracking-wide border ${
                          promoInfo.isValid
                            ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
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
                      className="mt-3 flex items-start gap-2 text-xs font-bold text-rose-700"
                    >
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>
                        {draftValidation.error ||
                          `Faqat quyidagi 12 ta aksiya turiga ruxsat beriladi: ${ALLOWED_PROMO_TYPES.join(', ')}`}
                      </span>
                    </div>
                  ) : (
                    <div className="mt-2.5 flex items-center gap-2 text-xs font-semibold text-emerald-700">
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      <span>
                        Ruxsat etilgan aksiya turi ({promoInfo.promoType}). Qoidaga mos keladi.
                      </span>
                    </div>
                  )}

                  <div className="mt-3 pt-2.5 border-t border-slate-200/70 flex flex-wrap gap-1.5">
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
                          className={`px-2 py-0.5 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                            isCur
                              ? 'bg-indigo-600 text-white shadow-sm'
                              : 'bg-white/90 text-slate-600 border border-slate-200 hover:bg-indigo-50 hover:text-indigo-700'
                          }`}
                        >
                          {typeStr}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex items-center justify-end gap-3">
                  <button
                    type="button"
                    onClick={onClose}
                    className="px-4 py-2.5 rounded-xl border border-slate-200 text-slate-600 font-bold text-sm hover:bg-slate-50 cursor-pointer"
                  >
                    Yopish
                  </button>
                  <button
                    type="submit"
                    disabled={!draftValidation.ok || isSaving}
                    data-testid="promo-save-btn"
                    className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-700 hover:to-blue-700 disabled:opacity-45 disabled:cursor-not-allowed text-white font-bold text-sm shadow-lg shadow-indigo-600/20 transition-all cursor-pointer"
                  >
                    <Sparkles className="w-4 h-4" />
                    <span>{isSaving ? 'Saqlanmoqda...' : 'Aksiyani saqlash'}</span>
                  </button>
                </div>
              </form>
            )}

            {/* Saqlangan aksiyalar ro'yxati */}
            <div className="pt-2 border-t border-slate-100 space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
                  Mavjud bonus aksiyalari ({(promotions || []).length})
                </h3>
              </div>

              {(promotions || []).length === 0 ? (
                <p className="text-xs text-slate-400 font-medium py-3 text-center bg-slate-50 rounded-2xl border border-dashed border-slate-200">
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
                        className={`flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-2xl border transition-all ${
                          active
                            ? 'bg-white border-slate-200 shadow-xs'
                            : 'bg-slate-50 border-slate-200/70 opacity-65'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="px-2 py-0.5 rounded-lg bg-indigo-600 text-white text-xs font-black">
                              {pr.promoType}
                            </span>
                            <span className="text-xs font-bold text-slate-800 truncate">
                              {pr.mainQty}× {getProductName(pr.mainProductId)} → {pr.bonusQty}×{' '}
                              {getProductName(pr.bonusProductId)}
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
                                ? 'bg-emerald-50 border-emerald-200 text-emerald-700 hover:bg-emerald-100'
                                : 'bg-slate-100 border-slate-200 text-slate-500 hover:bg-slate-200'
                            }`}
                          >
                            <Power className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(pr)}
                            title="Aksiyani o‘chirish"
                            className="p-1.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-600 hover:bg-rose-100 transition-colors cursor-pointer"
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
