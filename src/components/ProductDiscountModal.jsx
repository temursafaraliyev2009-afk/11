import React, { useState, useEffect, useMemo } from 'react';
import { ModalPortal } from './ModalPortal';
import { X, AlertTriangle, CheckCircle2, Trash2, Package } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { useToast } from '../context/ToastContext';
import {
  calculateProductDiscountPricing,
  normalizeDiscountPercent,
  parseDiscountPercentInput
} from '../utils/discountUtils';

/**
 * Foizli narx yorlig'i ikonkasi (Ombor chegirma tugmasi uchun).
 */
export const PriceTagPercentIcon = ({ className = 'w-5 h-5' }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.1"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    aria-hidden="true"
  >
    <path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z" />
    <circle cx="7" cy="7" r="1.15" fill="currentColor" stroke="none" />
    <line x1="10.2" y1="14.2" x2="15.2" y2="9.2" />
    <circle cx="10.8" cy="10" r="0.9" fill="currentColor" stroke="none" />
    <circle cx="14.6" cy="13.8" r="0.9" fill="currentColor" stroke="none" />
  </svg>
);

export const ProductDiscountModal = ({ isOpen, onClose, initialProductId = '' }) => {
  const {
    products = [],
    updateProduct,
    isItemPendingDelete
  } = useStore();
  const { notifySuccess, notifyError } = useToast();

  const activeProducts = useMemo(
    () => (products || []).filter((p) => p && !isItemPendingDelete?.(p.id)),
    [products, isItemPendingDelete]
  );

  const [selectedProductId, setSelectedProductId] = useState('');
  const [discountInput, setDiscountInput] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    if (activeProducts.length === 0) {
      setSelectedProductId('');
      setDiscountInput('');
      return;
    }
    const targetId =
      initialProductId && activeProducts.some((p) => p.id === initialProductId)
        ? initialProductId
        : (selectedProductId && activeProducts.some((p) => p.id === selectedProductId)
            ? selectedProductId
            : activeProducts[0].id);
    setSelectedProductId(targetId);
    const targetProd = activeProducts.find((p) => p.id === targetId);
    const existingPct = normalizeDiscountPercent(targetProd?.discountPercent);
    setDiscountInput(existingPct > 0 ? String(existingPct) : '');
  }, [isOpen, initialProductId]);

  const handleProductChange = (nextId) => {
    setSelectedProductId(nextId);
    const prod = activeProducts.find((p) => p.id === nextId);
    const existingPct = normalizeDiscountPercent(prod?.discountPercent);
    setDiscountInput(existingPct > 0 ? String(existingPct) : '');
  };

  const selectedProduct = useMemo(
    () => activeProducts.find((p) => p.id === selectedProductId) || null,
    [activeProducts, selectedProductId]
  );

  const currentSavedPct = normalizeDiscountPercent(selectedProduct?.discountPercent);
  const draftCheck = useMemo(() => parseDiscountPercentInput(discountInput), [discountInput]);

  const previewPricing = useMemo(() => {
    if (!selectedProduct) return null;
    const effectivePct = draftCheck.ok ? draftCheck.percent : currentSavedPct;
    return calculateProductDiscountPricing(selectedProduct.price, effectivePct);
  }, [selectedProduct, draftCheck, currentSavedPct]);

  const discountedProductsList = useMemo(
    () => activeProducts.filter((p) => normalizeDiscountPercent(p.discountPercent) > 0),
    [activeProducts]
  );

  const blockInvalidPercentKey = (e) => {
    if (['-', '+', 'e', 'E'].includes(e.key)) {
      e.preventDefault();
    }
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (isSaving || !selectedProduct) return;

    const check = parseDiscountPercentInput(discountInput);
    if (!check.ok) {
      notifyError('Chegirma saqlanmadi', check.error);
      return;
    }

    setIsSaving(true);
    try {
      await updateProduct(selectedProduct.id, {
        discountPercent: check.percent
      });
      if (check.percent > 0) {
        const nextPricing = calculateProductDiscountPricing(selectedProduct.price, check.percent);
        notifySuccess(
          `Chegirma saqlandi (−${check.percent}%)`,
          `${selectedProduct.name}: ${nextPricing.discountedPrice.toLocaleString()} so‘m (asl narxi ${nextPricing.originalPrice.toLocaleString()} so‘m)`
        );
      } else {
        notifySuccess(
          'Chegirma olib tashlandi',
          `${selectedProduct.name} chegirmasiz oddiy narxga qaytarildi.`
        );
      }
      onClose();
    } catch (err) {
      notifyError('Xatolik', err?.message || 'Chegirmani saqlashda xatolik yuz berdi.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleRemoveDiscount = async (targetProd = selectedProduct) => {
    if (isSaving || !targetProd) return;
    setIsSaving(true);
    try {
      await updateProduct(targetProd.id, { discountPercent: 0 });
      if (targetProd.id === selectedProductId) {
        setDiscountInput('');
      }
      notifySuccess(
        'Chegirma olib tashlandi',
        `${targetProd.name} chegirmasiz holatga qaytarildi.`
      );
    } catch (err) {
      notifyError('Xatolik', err?.message || 'Chegirmani olib tashlashda xatolik yuz berdi.');
    } finally {
      setIsSaving(false);
    }
  };

  if (!isOpen) return null;

  return (
    <ModalPortal>
      <div
        className="fixed inset-0 z-[105] flex items-center justify-center p-4 max-sm:p-2 bg-slate-950/65 dark:bg-black/75 backdrop-blur-sm animate-in fade-in duration-200 font-sans select-none"
        data-testid="product-discount-modal"
      >
        <div className="bg-white dark:bg-[var(--sv-card)] rounded-3xl max-sm:rounded-2xl w-full max-w-xl shadow-2xl overflow-hidden border border-slate-200 dark:border-[var(--sv-border)] flex flex-col max-h-[90vh] max-sm:max-h-[92dvh]">
          {/* Header */}
          <div className="flex items-center justify-between px-6 py-4 max-sm:px-3.5 max-sm:py-2.5 border-b border-slate-200/80 dark:border-[var(--sv-border)] bg-[#F8FAFC] dark:bg-[var(--sv-muted)] shrink-0">
            <div className="flex items-center gap-3.5 max-sm:gap-2 min-w-0">
              <div className="w-10 h-10 max-sm:w-8 max-sm:h-8 rounded-2xl max-sm:rounded-xl bg-[#FFF1F2] dark:bg-rose-500/20 border border-rose-200 dark:border-rose-400/35 flex items-center justify-center text-rose-600 dark:text-rose-300 shadow-xs shrink-0">
                <PriceTagPercentIcon className="w-5 h-5 max-sm:w-4 max-sm:h-4" />
              </div>
              <div className="min-w-0">
                <h2 className="text-base sm:text-lg max-sm:text-sm font-extrabold text-slate-900 leading-snug">
                  Mahsulotga foizli chegirma biriktirish
                </h2>
                <p className="text-xs max-sm:text-[11px] text-slate-500 font-medium mt-0.5 max-sm:hidden">
                  Bir mahsulotda bir vaqtda bitta faol chegirma ishlaydi (1% – 99%)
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
                  data-testid="discount-empty-products"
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
                      Avval omborga kamida bitta mahsulot qo‘shing. Shundan so‘ng mahsulotlarga foizli chegirma biriktirishingiz mumkin.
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
              <form onSubmit={handleSave} className="space-y-4">
                {/* Product Select */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    Mahsulotni tanlang
                  </label>
                  <select
                    value={selectedProductId}
                    onChange={(e) => handleProductChange(e.target.value)}
                    data-testid="discount-product-select"
                    className="w-full px-3.5 py-2.5 bg-[#F8FAFC] dark:bg-[var(--sv-muted)] border border-slate-200 dark:border-[var(--sv-border)] rounded-2xl text-sm font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/25 focus:border-blue-500 cursor-pointer"
                  >
                    {activeProducts.map((p) => {
                      const pct = normalizeDiscountPercent(p.discountPercent);
                      return (
                        <option key={p.id} value={p.id}>
                          {p.name} — {(Number(p.price) || 0).toLocaleString()} so‘m{pct > 0 ? ` (−${pct}%)` : ''}
                        </option>
                      );
                    })}
                  </select>
                </div>

                {selectedProduct && (
                  <>
                    {/* Catalog Price + Current Discount */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 max-sm:grid-cols-2 gap-3 max-sm:gap-2">
                      <div className="p-3.5 max-sm:p-2.5 rounded-2xl max-sm:rounded-xl bg-[#F8FAFC] dark:bg-[var(--sv-muted)] border border-slate-200 dark:border-[var(--sv-border)]">
                        <span className="text-[11px] max-sm:text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
                          Amaldagi chegirmasiz narx
                        </span>
                        <div
                          data-testid="discount-original-price"
                          className="text-base max-sm:text-sm font-black text-slate-900 mt-1 tabular-nums"
                        >
                          {(Number(selectedProduct.price) || 0).toLocaleString()} so‘m
                        </div>
                      </div>

                      <div className="p-3.5 max-sm:p-2.5 rounded-2xl max-sm:rounded-xl bg-[#F8FAFC] dark:bg-[var(--sv-muted)] border border-slate-200 dark:border-[var(--sv-border)]">
                        <label
                          htmlFor="discount-percent-input"
                          className="text-[11px] max-sm:text-[10px] font-bold uppercase tracking-wider text-slate-500 block mb-1"
                        >
                          Chegirma foizi (%)
                        </label>
                        <div className="relative">
                          <input
                            id="discount-percent-input"
                            type="number"
                            min="0"
                            max="99"
                            step="any"
                            placeholder="0"
                            value={discountInput}
                            onKeyDown={blockInvalidPercentKey}
                            onChange={(e) => setDiscountInput(e.target.value)}
                            data-testid="discount-percent-input"
                            className="w-full px-3 py-2 pr-8 bg-white dark:bg-[var(--sv-card)] border border-slate-200 dark:border-[var(--sv-border)] rounded-xl text-sm font-black text-slate-900 focus:outline-none focus:ring-2 focus:ring-rose-500/25 focus:border-rose-400"
                          />
                          <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs font-extrabold text-slate-500">
                            %
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Validation Error or Preview */}
                    {!draftCheck.ok ? (
                      <div
                        data-testid="discount-validation-error"
                        className="p-3.5 rounded-2xl border border-rose-200 dark:border-rose-400/35 bg-[#FFF1F2] dark:bg-rose-500/15 text-rose-700 dark:text-rose-300 text-xs font-bold flex items-start gap-2"
                      >
                        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600 dark:text-rose-300" />
                        <span>{draftCheck.error}</span>
                      </div>
                    ) : previewPricing && (
                      <div
                        data-testid="discount-preview-box"
                        className={`p-4 max-sm:p-3.5 rounded-2xl border flex items-center justify-between max-sm:flex-col max-sm:items-start gap-3 max-sm:gap-2 ${
                          previewPricing.hasDiscount
                            ? 'border-emerald-200 dark:border-emerald-400/35 bg-[#ECFDF5] dark:bg-emerald-500/15'
                            : 'border-slate-200 dark:border-[var(--sv-border)] bg-[#F8FAFC] dark:bg-[var(--sv-muted)]'
                        }`}
                      >
                        <div className="space-y-0.5 min-w-0">
                          <div className="flex items-start gap-1.5 text-xs font-extrabold text-slate-800">
                            <CheckCircle2
                              className={`w-4 h-4 shrink-0 mt-0.5 ${previewPricing.hasDiscount ? 'text-emerald-600 dark:text-emerald-300' : 'text-slate-400'}`}
                            />
                            <span className="leading-snug">
                              {previewPricing.hasDiscount
                                ? `Chegirmadan keyingi sotish narxi (−${previewPricing.discountPercent}%)`
                                : 'Chegirmasiz oddiy sotish narxi'}
                            </span>
                          </div>
                          {previewPricing.hasDiscount && (
                            <div className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                              Tejaladigan summa: −{previewPricing.discountAmount.toLocaleString()} so‘m
                            </div>
                          )}
                        </div>

                        <div className="text-right max-sm:text-left shrink-0 max-sm:w-full max-sm:pt-1.5 max-sm:border-t max-sm:border-slate-200/60">
                          <div
                            data-testid="discount-preview-new-price"
                            className={`text-lg max-sm:text-base font-black ${
                              previewPricing.hasDiscount ? 'text-emerald-700 dark:text-emerald-300' : 'text-slate-900'
                            }`}
                          >
                            {previewPricing.discountedPrice.toLocaleString()} so‘m
                          </div>
                          {previewPricing.hasDiscount && (
                            <div className="text-xs text-slate-400 dark:text-slate-300/80 line-through font-semibold">
                              {previewPricing.originalPrice.toLocaleString()} so‘m
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Actions */}
                    <div className="flex flex-wrap max-sm:grid max-sm:grid-cols-2 items-center max-sm:items-stretch justify-end gap-2.5 max-sm:gap-2 pt-1">
                      <button
                        type="button"
                        onClick={onClose}
                        disabled={isSaving}
                        className="px-4 py-3 max-sm:py-2.5 max-sm:min-h-[40px] rounded-2xl max-sm:rounded-xl border border-slate-200 dark:border-[var(--sv-border)] bg-slate-50 dark:bg-[var(--sv-muted)] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[var(--sv-hover)] font-bold text-xs sm:text-sm transition-colors cursor-pointer"
                      >
                        Bekor qilish
                      </button>
                      {currentSavedPct > 0 && (
                        <button
                          type="button"
                          onClick={() => handleRemoveDiscount(selectedProduct)}
                          disabled={isSaving}
                          data-testid="discount-remove-btn"
                          className="px-4 py-3 max-sm:py-2.5 max-sm:min-h-[40px] rounded-2xl max-sm:rounded-xl bg-[#FFF1F2] dark:bg-rose-500/15 hover:bg-[#FFE4E6] dark:hover:bg-rose-500/25 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-400/35 font-bold text-xs sm:text-sm flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Olib tashlash</span>
                        </button>
                      )}
                      <button
                        type="submit"
                        disabled={isSaving || !draftCheck.ok}
                        data-testid="discount-save-btn"
                        className={`flex-1 max-sm:w-full max-sm:min-h-[40px] ${currentSavedPct > 0 ? 'max-sm:col-span-2' : ''} py-3 max-sm:py-2.5 px-4 rounded-2xl max-sm:rounded-xl font-extrabold text-xs sm:text-sm transition-all ${
                          isSaving || !draftCheck.ok
                            ? 'bg-slate-200 dark:bg-slate-700 text-slate-500 dark:text-slate-400 cursor-not-allowed'
                            : 'bg-blue-600 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white shadow-lg shadow-blue-600/25 cursor-pointer'
                        }`}
                      >
                        {draftCheck.percent === 0 && currentSavedPct > 0
                          ? 'Chegirmani olib tashlash va saqlash'
                          : 'Chegirmani saqlash'}
                      </button>
                    </div>
                  </>
                )}
              </form>
            )}

            {/* Currently Discounted Products List */}
            {discountedProductsList.length > 0 && (
              <div className="border-t border-slate-200/80 dark:border-[var(--sv-border)] pt-4 space-y-2.5">
                <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
                  Faol chegirmali mahsulotlar ({discountedProductsList.length})
                </div>
                <div className="space-y-2 max-h-44 overflow-y-auto pr-1">
                  {discountedProductsList.map((p) => {
                    const pr = calculateProductDiscountPricing(p);
                    return (
                      <div
                        key={p.id}
                        data-testid={`active-discount-item-${p.id}`}
                        className="flex items-center justify-between gap-2 px-3 py-2 max-sm:px-2.5 max-sm:py-1.5 rounded-2xl max-sm:rounded-xl bg-[#F8FAFC] dark:bg-[var(--sv-muted)] border border-slate-200 dark:border-[var(--sv-border)] text-xs"
                      >
                        <button
                          type="button"
                          onClick={() => handleProductChange(p.id)}
                          className="flex items-center gap-2 min-w-0 text-left flex-1 cursor-pointer"
                        >
                          <span className="px-2 py-0.5 rounded-md bg-rose-600 text-white text-[10px] font-black shrink-0">
                            −{pr.discountPercent}%
                          </span>
                          <span className="font-bold text-slate-900 truncate">{p.name}</span>
                        </button>
                        <div className="flex items-center gap-2.5 shrink-0">
                          <div className="text-right">
                            <span className="font-black text-slate-900">{pr.discountedPrice.toLocaleString()} so‘m</span>
                            <span className="ml-1.5 text-[10px] text-slate-400 dark:text-slate-300/75 line-through">{pr.originalPrice.toLocaleString()}</span>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleRemoveDiscount(p)}
                            title="Chegirmani olib tashlash"
                            className="p-1.5 rounded-lg text-slate-500 dark:text-slate-300 hover:text-rose-600 dark:hover:text-rose-300 hover:bg-[#FFF1F2] dark:hover:bg-rose-500/20 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </ModalPortal>
  );
};
