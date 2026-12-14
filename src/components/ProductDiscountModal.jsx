import React, { useState, useEffect, useMemo } from 'react';
import { ModalPortal } from './ModalPortal';
import { X, AlertTriangle, CheckCircle2, Trash2 } from 'lucide-react';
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
        className="fixed inset-0 z-[105] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-200 font-sans select-none"
        data-testid="product-discount-modal"
      >
        <div className="bg-white rounded-3xl w-full max-w-xl shadow-2xl overflow-hidden border border-slate-200 flex flex-col max-h-[90vh]">
          {/* Header */}
          <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 bg-slate-50/70">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-rose-50 border border-rose-200 flex items-center justify-center text-rose-600 shadow-sm">
                <PriceTagPercentIcon className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-base sm:text-lg font-extrabold text-slate-900">
                  Mahsulotga foizli chegirma biriktirish
                </h2>
                <p className="text-xs text-slate-500 font-medium">
                  Bir mahsulotda bir vaqtda bitta faol chegirma ishlaydi (1% – 99%)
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
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-2xl text-sm font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 cursor-pointer"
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
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200/90">
                        <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 block">
                          Amaldagi chegirmasiz narx
                        </span>
                        <div
                          data-testid="discount-original-price"
                          className="text-base font-black text-slate-900 mt-1"
                        >
                          {(Number(selectedProduct.price) || 0).toLocaleString()} so‘m
                        </div>
                      </div>

                      <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200/90">
                        <label
                          htmlFor="discount-percent-input"
                          className="text-[11px] font-bold uppercase tracking-wider text-slate-500 block mb-1"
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
                            className="w-full px-3 py-2 pr-8 bg-white border border-slate-200 rounded-xl text-sm font-black text-slate-900 focus:outline-none focus:ring-2 focus:ring-rose-400/30 focus:border-rose-400"
                          />
                          <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs font-extrabold text-slate-400">
                            %
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Validation Error or Preview */}
                    {!draftCheck.ok ? (
                      <div
                        data-testid="discount-validation-error"
                        className="p-3.5 rounded-2xl border border-rose-200 bg-rose-50 text-rose-700 text-xs font-bold flex items-start gap-2"
                      >
                        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                        <span>{draftCheck.error}</span>
                      </div>
                    ) : previewPricing && (
                      <div
                        data-testid="discount-preview-box"
                        className={`p-4 rounded-2xl border flex items-center justify-between gap-3 ${
                          previewPricing.hasDiscount
                            ? 'border-emerald-200 bg-emerald-50/70'
                            : 'border-slate-200 bg-slate-50/60'
                        }`}
                      >
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-1.5 text-xs font-extrabold text-slate-700">
                            <CheckCircle2
                              className={`w-4 h-4 ${previewPricing.hasDiscount ? 'text-emerald-600' : 'text-slate-400'}`}
                            />
                            <span>
                              {previewPricing.hasDiscount
                                ? `Chegirmadan keyingi sotish narxi (−${previewPricing.discountPercent}%)`
                                : 'Chegirmasiz oddiy sotish narxi'}
                            </span>
                          </div>
                          {previewPricing.hasDiscount && (
                            <div className="text-[11px] font-semibold text-slate-500">
                              Chegirma miqdori: −{previewPricing.discountAmount.toLocaleString()} so‘m
                            </div>
                          )}
                        </div>

                        <div className="text-right shrink-0">
                          <div
                            data-testid="discount-preview-new-price"
                            className="text-lg font-black text-slate-900"
                          >
                            {previewPricing.discountedPrice.toLocaleString()} so‘m
                          </div>
                          {previewPricing.hasDiscount && (
                            <div className="text-[11px] text-slate-400 line-through font-semibold">
                              {previewPricing.originalPrice.toLocaleString()} so‘m
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Actions */}
                    <div className="flex items-center gap-2.5 pt-1">
                      {currentSavedPct > 0 && (
                        <button
                          type="button"
                          onClick={() => handleRemoveDiscount(selectedProduct)}
                          disabled={isSaving}
                          data-testid="discount-remove-btn"
                          className="px-4 py-3 rounded-2xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-bold text-xs flex items-center gap-1.5 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Olib tashlash</span>
                        </button>
                      )}
                      <button
                        type="submit"
                        disabled={isSaving || !draftCheck.ok}
                        data-testid="discount-save-btn"
                        className={`flex-1 py-3 px-4 rounded-2xl font-extrabold text-xs sm:text-sm text-white transition-all ${
                          isSaving || !draftCheck.ok
                            ? 'bg-slate-300 cursor-not-allowed'
                            : 'bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 shadow-lg shadow-blue-600/25 cursor-pointer'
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
              <div className="border-t border-slate-100 pt-4 space-y-2.5">
                <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400">
                  Faol chegirmali mahsulotlar ({discountedProductsList.length})
                </div>
                <div className="space-y-2 max-h-44 overflow-y-auto pr-1">
                  {discountedProductsList.map((p) => {
                    const pr = calculateProductDiscountPricing(p);
                    return (
                      <div
                        key={p.id}
                        data-testid={`active-discount-item-${p.id}`}
                        className="flex items-center justify-between gap-2 px-3 py-2 rounded-2xl bg-slate-50 border border-slate-200/80 text-xs"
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
                            <span className="ml-1.5 text-[10px] text-slate-400 line-through">{pr.originalPrice.toLocaleString()}</span>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleRemoveDiscount(p)}
                            title="Chegirmani olib tashlash"
                            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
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
