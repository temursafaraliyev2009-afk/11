import React, { useState, useMemo } from 'react';
import { useLanguage } from '../context/LanguageContext';
import { useStore } from '../context/StoreContext';
import { useToast } from '../context/ToastContext';
import { ShoppingCart, Plus, Minus, Trash2, Search, CheckCircle, Gift, AlertCircle } from 'lucide-react';
import { resolvePromotionsForPaidItems } from '../utils/promotionUtils';
import { calculateProductDiscountPricing, formatProductNameWithDiscount } from '../utils/discountUtils';
import {
  isKgProductForGramSale,
  isGramUnitProduct,
  resolveProductUnitWeightGrams,
  parseGramWeightInput,
  getMaxGramsForKgStock,
  getMaxGramsForGramUnitStock,
  gramsToKg,
  gramsToGramUnitDona,
  roundStockQty,
  calculateWeightedProductPricing,
  calculateGramUnitProductPricing,
  formatProductStockDisplay,
  formatGramUnitDualQty,
  formatDecimalCommaUZ
} from '../utils/weightUtils';

export const SalesPage = () => {
  const { t, tProduct } = useLanguage();
  const { products = [], promotions = [], addSale, currentStore, currentUserName, isItemPendingDelete } = useStore();
  const storeType = currentStore?.type || 'food';
  const { notifyError, notifySuccess } = useToast();
  const [cart, setCart] = useState([]);
  const [search, setSearch] = useState('');
  const [paymentType, setPaymentType] = useState('Naqd');
  const [isSuccess, setIsSuccess] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const addToCart = (product) => {
    const availStock = roundStockQty(product.stock);
    if (availStock <= 0) {
      notifyError('Zaxira tugagan', `"${product.name}" omborda qolmagan.`);
      return;
    }
    const existing = cart.find(item => item.id === product.id);
    if (isKgProductForGramSale(product, storeType)) {
      if (!existing) {
        setCart([...cart, { ...product, isWeighted: true, weightGrams: '', qty: 0 }]);
      }
      return;
    }
    if (isGramUnitProduct(product)) {
      if (!existing) {
        setCart([
          ...cart,
          {
            ...product,
            isGramUnitSale: true,
            soldGrams: '',
            unitWeightGrams: resolveProductUnitWeightGrams(product),
            qty: 0
          }
        ]);
      }
      return;
    }
    if (existing) {
      if (existing.qty >= availStock) {
        notifyError('Cheklov', `"${product.name}" dan faqat ${availStock} ${product.unit || 'dona'} mavjud.`);
        return;
      }
      setCart(cart.map(item => item.id === product.id ? { ...item, qty: item.qty + 1 } : item));
    } else {
      setCart([...cart, { ...product, qty: 1 }]);
    }
  };

  const updateCartWeight = (id, rawGrams) => {
    setCart(cart.map(item => {
      if (item.id !== id) return item;
      if (item.isGramUnitSale) {
        const unitW = resolveProductUnitWeightGrams(item);
        if (rawGrams === '') {
          return { ...item, soldGrams: '', qty: 0 };
        }
        const clean = String(rawGrams).trim();
        if (!/^\d+$/.test(clean)) return item;
        const maxG = getMaxGramsForGramUnitStock(item.stock, unitW);
        const numG = Number(clean);
        const clamped = numG > maxG ? maxG : numG;
        if (numG > maxG) {
          notifyError('Cheklov', `"${item.name}" uchun maksimal ${formatDecimalCommaUZ(maxG, 0)} gramm (${formatProductStockDisplay(item)}) qolgan.`);
        }
        return { ...item, soldGrams: clamped, qty: gramsToGramUnitDona(clamped, unitW) };
      }
      if (rawGrams === '') {
        return { ...item, weightGrams: '', qty: 0 };
      }
      const clean = String(rawGrams).trim();
      if (!/^\d+$/.test(clean)) return item;
      const maxG = getMaxGramsForKgStock(item.stock);
      const numG = Number(clean);
      const clamped = numG > maxG ? maxG : numG;
      if (numG > maxG) {
        notifyError('Cheklov', `"${item.name}" uchun maksimal ${maxG} gramm (${roundStockQty(item.stock)} kg) qolgan.`);
      }
      return { ...item, weightGrams: clamped, qty: gramsToKg(clamped) };
    }));
  };

  const updateQty = (id, delta) => {
    setCart(cart.map(item => {
      if (item.id === id) {
        const availStock = Number(item.stock) || 0;
        const newQty = item.qty + delta;
        if (delta > 0 && availStock > 0 && newQty > availStock) return item;
        return newQty > 0 ? { ...item, qty: newQty } : item;
      }
      return item;
    }));
  };

  const removeItem = (id) => {
    setCart(cart.filter(item => item.id !== id));
  };

  const activePromotions = useMemo(() => {
    const sId = currentStore?.id;
    return (promotions || []).filter(
      (pr) =>
        pr &&
        pr.isActive !== false &&
        (!isItemPendingDelete || !isItemPendingDelete(pr.id)) &&
        (!sId || !pr.storeId || pr.storeId === sId)
    );
  }, [promotions, currentStore?.id, isItemPendingDelete]);

  const cartPromoResult = useMemo(() => {
    if (cart.length === 0 || activePromotions.length === 0) {
      return { bonusAwards: [], mainSlotPromoMap: new Map(), warnings: [] };
    }
    return resolvePromotionsForPaidItems({
      paidEntries: cart
        .map((item, idx) => {
          if (item.isWeighted) {
            const wCheck = parseGramWeightInput(item.weightGrams);
            if (!wCheck.ok) return null;
            return { slotNumber: idx + 1, productId: item.id, qty: gramsToKg(wCheck.grams), isWeighted: true };
          }
          if (item.isGramUnitSale) {
            const wCheck = parseGramWeightInput(item.soldGrams);
            if (!wCheck.ok) return null;
            const unitW = resolveProductUnitWeightGrams(item);
            return { slotNumber: idx + 1, productId: item.id, qty: gramsToGramUnitDona(wCheck.grams, unitW), isGramUnitSale: true };
          }
          return { slotNumber: idx + 1, productId: item.id, qty: Number(item.qty) || 0 };
        })
        .filter(Boolean),
      promotions: activePromotions,
      products
    });
  }, [cart, activePromotions, products]);

  const hasInvalidCartWeight = cart.some(item =>
    (item.isWeighted && !parseGramWeightInput(item.weightGrams).ok) ||
    (item.isGramUnitSale && !parseGramWeightInput(item.soldGrams).ok)
  );

  const total = cart.reduce((sum, item) => {
    if (item.isWeighted) {
      return sum + calculateWeightedProductPricing(item, item.weightGrams).finalTotal;
    }
    if (item.isGramUnitSale) {
      return sum + calculateGramUnitProductPricing(item, item.soldGrams, item.unitWeightGrams).finalTotal;
    }
    const pr = calculateProductDiscountPricing(item);
    return sum + pr.discountedPrice * item.qty;
  }, 0);

  const handleCheckout = async () => {
    if (cart.length === 0 || hasInvalidCartWeight || isSubmitting) return;
    setIsSubmitting(true);
    try {
      const paidItemsPayload = cart.map((item, idx) => {
        const slotNum = idx + 1;
        const slotPromos = cartPromoResult.mainSlotPromoMap.get(slotNum);
        if (item.isWeighted) {
          const wp = calculateWeightedProductPricing(item, item.weightGrams);
          return {
            slotNumber: slotNum,
            productId: item.id,
            productName: item.name,
            emoji: item.emoji || '📦',
            unit: item.unit || 'kg',
            qty: wp.kgQty,
            isWeighted: true,
            weightGrams: wp.grams,
            pricePerKg: wp.pricePerKg,
            discountedPricePerKg: wp.discountedPricePerKg,
            price: wp.discountedPricePerKg,
            total: wp.finalTotal,
            originalPrice: wp.originalWeightTotal,
            discountPercent: wp.discountPercent,
            discountAmount: wp.discountAmount,
            discountedPrice: wp.finalTotal,
            costPrice: item.costPrice !== undefined ? item.costPrice : null,
            isBonus: false,
            ...(slotPromos && slotPromos.length > 0
              ? { isPromoMain: true, promoTypes: [...new Set(slotPromos.map(p => p.promoType))] }
              : {})
          };
        }
        if (item.isGramUnitSale) {
          const gp = calculateGramUnitProductPricing(item, item.soldGrams, item.unitWeightGrams);
          return {
            slotNumber: slotNum,
            productId: item.id,
            productName: item.name,
            emoji: item.emoji || '📦',
            unit: item.unit || 'gramm',
            qty: gp.donaQty,
            exactQty: gp.donaQty,
            isGramUnitSale: true,
            soldGrams: gp.grams,
            unitWeightGrams: gp.unitWeightGrams,
            unitStandardPrice: gp.unitStandardPrice,
            price: gp.discountedUnitPrice,
            total: gp.finalTotal,
            originalPrice: gp.originalWeightTotal,
            discountPercent: gp.discountPercent,
            discountAmount: gp.discountAmount,
            discountedPrice: gp.finalTotal,
            costPrice: item.costPrice !== undefined ? item.costPrice : null,
            isBonus: false,
            ...(slotPromos && slotPromos.length > 0
              ? { isPromoMain: true, promoTypes: [...new Set(slotPromos.map(p => p.promoType))] }
              : {})
          };
        }
        const pr = calculateProductDiscountPricing(item);
        return {
          slotNumber: slotNum,
          productId: item.id,
          productName: item.name,
          emoji: item.emoji || '📦',
          unit: item.unit || 'dona',
          qty: item.qty,
          price: pr.discountedPrice,
          total: pr.discountedPrice * item.qty,
          originalPrice: pr.originalPrice,
          discountPercent: pr.discountPercent,
          discountAmount: pr.discountAmount,
          discountedPrice: pr.discountedPrice,
          costPrice: item.costPrice !== undefined ? item.costPrice : null,
          isBonus: false,
          ...(slotPromos && slotPromos.length > 0
            ? { isPromoMain: true, promoTypes: [...new Set(slotPromos.map(p => p.promoType))] }
            : {})
        };
      });
      const bonusItemsPayload = (cartPromoResult.bonusAwards || []).map((award, bIdx) => ({
        slotNumber: paidItemsPayload.length + bIdx + 1,
        productId: award.bonusProductId,
        productName: award.bonusProductName,
        emoji: award.bonusProductEmoji || '🎁',
        unit: award.bonusProductUnit || 'dona',
        qty: award.bonusQty,
        price: 0,
        total: 0,
        costPrice: 0,
        costStatus: 'not_applicable',
        isBonus: true,
        promoId: award.promoId,
        promoType: award.promoType,
        promoLabel: award.promoLabel,
        sourceSlotNumbers: award.sourceSlotNumbers
      }));
      const itemsPayload = [...paidItemsPayload, ...bonusItemsPayload];
      const res = await addSale({
        items: itemsPayload,
        bonusItems: bonusItemsPayload,
        paymentType,
        total,
        seller: currentUserName
      }, currentUserName);
      setIsSuccess(true);
      if (res?._syncStatus !== 'queued') {
        notifySuccess(t('checkoutSuccess', "To'lov Bajarildi!"), `${total.toLocaleString()} so‘m savdo saqlandi.`);
      }
      setTimeout(() => {
        setCart([]);
        setIsSuccess(false);
      }, 1500);
    } catch (err) {
      notifyError('Xatolik', err?.message || 'Savdoni yakunlashda xatolik yuz berdi.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const filtered = (products || []).filter(p => (p.name || '').toLowerCase().includes(search.toLowerCase()));

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 pb-12 font-sans select-none">
      {/* Product Selection Grid (2 columns) */}
      <div className="lg:col-span-2 space-y-4">
        <div className="flex items-center justify-between bg-white p-4 rounded-3xl border border-slate-100 shadow-sm">
          <div>
            <h2 className="text-base font-extrabold text-slate-900 flex items-center space-x-2">
              <ShoppingCart className="w-5 h-5 text-blue-600" />
              <span>{t('posTitle', 'Savdo Paneli / Kassa')}</span>
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">{t('posSubtitle', 'Savdolar, tushum va sotilgan mahsulotlarni kuzating.')}</p>
          </div>
          <div className="relative w-64">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
            <input
              type="text"
              placeholder={t('searchProductPlaceholder', 'Mahsulot qidirish...')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-9 pr-3 py-1.5 text-xs bg-slate-50 rounded-xl border border-slate-200 focus:outline-none"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          {filtered.map(p => {
            const pr = calculateProductDiscountPricing(p);
            return (
            <div
              key={p.id}
              onClick={() => addToCart(p)}
              className="relative overflow-hidden bg-white p-3 rounded-2xl border border-slate-100 shadow-sm hover:shadow-md transition-all cursor-pointer flex flex-col justify-between group"
            >
              {pr.hasDiscount && (
                <span className="absolute top-0 left-0 z-10 px-2 py-0.5 bg-rose-600 text-white text-[10px] font-black rounded-br-lg shadow-xs pointer-events-none">
                  −{pr.discountPercent}%
                </span>
              )}
              {(p.imageUrl || p.image) ? (
                <img src={p.imageUrl || p.image} alt={p.name} className="w-full h-24 object-cover rounded-xl mb-2 group-hover:scale-105 transition-transform" />
              ) : (
                <div className="w-full h-24 rounded-xl mb-2 bg-slate-50 flex items-center justify-center text-3xl group-hover:scale-105 transition-transform">
                  {p.emoji || '📦'}
                </div>
              )}
              <div>
                <div className="text-xs font-bold text-slate-900 line-clamp-1">
                  {formatProductNameWithDiscount(tProduct(p.name), pr.discountPercent)}
                </div>
                <div className="flex items-center justify-between mt-1 gap-1">
                  <div className="flex items-baseline gap-1 min-w-0">
                    <span className="text-xs font-black text-blue-600">{pr.discountedPrice.toLocaleString()} {t('sum', "so'm")}</span>
                    {pr.hasDiscount && (
                      <span className="text-[10px] text-slate-400 line-through">{pr.originalPrice.toLocaleString()}</span>
                    )}
                  </div>
                  <span className="text-[10px] font-bold text-slate-400 shrink-0">{formatProductStockDisplay(p)}</span>
                </div>
              </div>
            </div>
            );
          })}
        </div>
      </div>

      {/* Cart Summary Column */}
      <div className="bg-white p-5 rounded-3xl border border-slate-100 shadow-sm flex flex-col justify-between h-[600px]">
        <div>
          <h3 className="text-sm font-black text-slate-900 border-b border-slate-100 pb-3">
            {t('receiptTitle', 'Xarid Cheki')}
          </h3>

          <div className="mt-3 space-y-3 max-h-[400px] overflow-y-auto pr-1">
            {cart.length === 0 ? (
              <div className="text-center py-16 text-slate-400 text-xs font-medium">
                {t('emptyCartPos', "Savat hozircha bo'sh")}
              </div>
            ) : (
              cart.map((item, idx) => {
                const isMainPromo = cartPromoResult.mainSlotPromoMap.has(idx + 1);
                const pr = calculateProductDiscountPricing(item);
                const wp = item.isWeighted ? calculateWeightedProductPricing(item, item.weightGrams) : null;
                const gp = item.isGramUnitSale
                  ? calculateGramUnitProductPricing(item, item.soldGrams, item.unitWeightGrams)
                  : null;
                return (
                  <div
                    key={item.id}
                    className={`flex items-center justify-between text-xs pb-2 px-2 py-1.5 rounded-xl border ${
                      isMainPromo ? 'border-rose-300 bg-rose-50/60' : 'border-transparent border-b-slate-50'
                    }`}
                  >
                    <div>
                      <div className="font-bold text-slate-800 flex items-center gap-1.5">
                        <span>{formatProductNameWithDiscount(tProduct(item.name), pr.discountPercent)}</span>
                        {isMainPromo && (
                          <span className="text-[9px] font-black px-1.5 py-0.5 rounded bg-rose-600 text-white">
                            Aksiya
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500 flex items-baseline gap-1.5 flex-wrap">
                        {item.isWeighted ? (
                          <>
                            <span className="font-bold text-slate-800">{(wp?.finalTotal || 0).toLocaleString()} {t('sum', "so'm")}</span>
                            {wp?.hasDiscount && (
                              <span className="text-[10px] text-slate-400 line-through">{(wp?.originalWeightTotal || 0).toLocaleString()}</span>
                            )}
                          </>
                        ) : item.isGramUnitSale ? (
                          <>
                            <span className="font-bold text-slate-800">{(gp?.finalTotal || 0).toLocaleString()} {t('sum', "so'm")}</span>
                            {gp?.hasDiscount && (
                              <span className="text-[10px] text-slate-400 line-through">{(gp?.originalWeightTotal || 0).toLocaleString()}</span>
                            )}
                            {gp && gp.grams > 0 && (
                              <span className="text-[10px] font-bold text-blue-600">
                                ({formatGramUnitDualQty(gp.donaQty, gp.grams)})
                              </span>
                            )}
                          </>
                        ) : (
                          <>
                            <span className="font-bold text-slate-800">{pr.discountedPrice.toLocaleString()} {t('sum', "so'm")}</span>
                            {pr.hasDiscount && (
                              <span className="text-[10px] text-slate-400 line-through">{pr.originalPrice.toLocaleString()}</span>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center space-x-2">
                      {item.isWeighted || item.isGramUnitSale ? (
                        <>
                          <input
                            type="number"
                            min={1}
                            step="1"
                            placeholder={item.isGramUnitSale ? '700' : '500'}
                            data-testid={`seller-cart-weight-${item.id}`}
                            value={item.isGramUnitSale ? item.soldGrams : item.weightGrams}
                            onChange={(e) => updateCartWeight(item.id, e.target.value)}
                            className="w-16 px-1.5 py-1 text-center bg-slate-50 border border-slate-200 rounded-lg font-bold text-slate-900"
                          />
                          <span className="text-[11px] font-bold text-slate-500">gramm</span>
                        </>
                      ) : (
                        <>
                          <button onClick={() => updateQty(item.id, -1)} className="p-1 bg-slate-100 rounded-md">
                            <Minus className="w-3 h-3 text-slate-600" />
                          </button>
                          <span className="font-bold text-slate-900 w-4 text-center">{item.qty}</span>
                          <button onClick={() => updateQty(item.id, 1)} className="p-1 bg-slate-100 rounded-md">
                            <Plus className="w-3 h-3 text-slate-600" />
                          </button>
                        </>
                      )}
                      <button onClick={() => removeItem(item.id)} className="p-1 text-rose-500 hover:bg-rose-50 rounded-md">
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {cartPromoResult.warnings.length > 0 && (
            <div className="mt-2 p-2 rounded-xl border border-amber-200 bg-amber-50 text-amber-800 text-[11px] font-bold flex items-start gap-1.5">
              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-600" />
              <div className="space-y-0.5">
                {cartPromoResult.warnings.map((w, i) => (
                  <div key={i}>{typeof w === 'string' ? w : w.message}</div>
                ))}
              </div>
            </div>
          )}

          {cartPromoResult.bonusAwards.length > 0 && (
            <div className="mt-2.5 p-2.5 rounded-xl border border-emerald-300 bg-emerald-50/90 space-y-1">
              <div className="flex items-center gap-1 text-[11px] font-extrabold text-emerald-800">
                <Gift className="w-3.5 h-3.5 text-emerald-600" />
                <span>Bonus mahsulotlar</span>
              </div>
              {cartPromoResult.bonusAwards.map((b, i) => (
                <div key={`${b.promoId}-${i}`} className="flex items-center justify-between text-[11px] font-bold text-emerald-900">
                  <span>🎁 {b.bonusProductName} ({b.bonusQty} {b.bonusProductUnit || 'dona'})</span>
                  <span className="text-emerald-700">{b.promoType} · 0 so‘m</span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="border-t border-slate-100 pt-4 space-y-3">
          <div className="flex items-center gap-2">
            {['Naqd', 'Karta', "Pul o'tkazmasi"].map(pm => (
              <button
                key={pm}
                type="button"
                onClick={() => setPaymentType(pm)}
                className={`flex-1 py-1.5 px-2 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                  paymentType === pm ? 'bg-blue-50 text-blue-700 border-blue-200' : 'bg-slate-50 text-slate-500 border-slate-200'
                }`}
              >
                {pm}
              </button>
            ))}
          </div>
          <div className="flex items-center justify-between text-sm">
            <span className="font-bold text-slate-500">{t('totalAmountLabel', 'Jami Summa:')}</span>
            <span className="text-lg font-black text-emerald-600">{total.toLocaleString()} {t('sum', "so'm")}</span>
          </div>

          <button
            onClick={handleCheckout}
            disabled={cart.length === 0 || hasInvalidCartWeight || isSubmitting}
            className={`w-full font-bold py-3 rounded-2xl shadow-lg transition-all flex items-center justify-center space-x-2 ${
              isSuccess
                ? 'bg-emerald-600 text-white'
                : cart.length === 0 || hasInvalidCartWeight || isSubmitting
                ? 'bg-slate-200 text-slate-400 cursor-not-allowed'
                : 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white hover:opacity-95'
            }`}
          >
            {isSuccess ? (
              <>
                <CheckCircle className="w-5 h-5" />
                <span>{t('checkoutSuccess', "To'lov Bajarildi!")}</span>
              </>
            ) : (
              <span>{t('confirmSale', "To'lovni Yopish")}</span>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};

