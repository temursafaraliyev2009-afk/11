// src/components/ReceiptModal.jsx
import React from 'react';
import { ModalPortal } from './ModalPortal';
import { X, Printer, CheckCircle } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useStore } from '../context/StoreContext';
import { useLanguage } from '../context/LanguageContext';
import {
  isGramUnit,
  resolveProductUnitWeightGrams,
  formatGramUnitDualQty,
  formatSaleItemQtyDisplay,
  formatDecimalCommaUZ
} from '../utils/weightUtils';

export const ReceiptModal = ({ sale, isOpen, onClose }) => {
  const { user } = useAuth();
  const { currentStore, storeConfig } = useStore();
  const { t, tUnit } = useLanguage();

  if (!isOpen || !sale) return null;

  const handlePrint = () => {
    window.print();
  };

  return (
    <ModalPortal>
    <div className="fixed inset-0 z-[99999] bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4 max-sm:p-2 font-sans select-none animate-in fade-in duration-150">
      <div className="bg-white rounded-3xl max-sm:rounded-2xl p-6 max-sm:p-3.5 w-full max-w-sm shadow-2xl border border-slate-100 space-y-4 max-sm:space-y-2.5 max-sm:max-h-[92dvh] max-sm:overflow-y-auto">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3 max-sm:pb-2">
          <h3 className="font-extrabold text-slate-900 text-sm flex items-center gap-1.5">
            <CheckCircle className="w-4 h-4 text-emerald-600" />
            <span>{t('receiptTitle', 'Xarid Cheki')}</span>
          </h3>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-700">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Printable Receipt Paper */}
        <div id="printable-receipt" className="bg-slate-50 p-5 max-sm:p-3.5 rounded-2xl border border-dashed border-slate-300 text-center space-y-3 font-mono text-xs">
          <div className="border-b border-dashed border-slate-300 pb-2">
            <h4 className="font-black text-sm text-slate-900 uppercase">SAVATCHI POS</h4>
            <p className="text-[10px] text-slate-500">{currentStore?.name || user?.storeName || 'Savatchi Do‘koni'}</p>
            <p className="text-[9px] text-slate-400">{t('fieldCategory', 'Soha')}: {storeConfig.name}</p>
          </div>

          <div className="text-[10px] text-left text-slate-500 space-y-1">
            <div className="flex justify-between">
              <span>{t('receiptNumber', 'Chek raqami')}:</span>
              <span className="font-bold text-slate-800">#{sale.id}</span>
            </div>
            <div className="flex justify-between">
              <span>{t('dateTime', 'Sana / Vaqt')}:</span>
              <span>{sale.date || '31-avgust 2024'} {sale.time}</span>
            </div>
            <div className="flex justify-between">
              <span>{t('cashierSeller', 'Kassir / Sotuvchi')}:</span>
              <span>{sale.seller || t('seller', 'Sotuvchi')}</span>
            </div>
            <div className="flex justify-between">
              <span>{t('paymentTypesTitle', 'To‘lov turi')}:</span>
              <span className="font-bold text-slate-800">
                {sale.paymentType === 'Naqd'
                  ? t('kpiCash', 'Naqd')
                  : sale.paymentType === 'Karta'
                  ? t('kpiCard', 'Karta')
                  : (sale.paymentType === "Pul o'tkazmasi" || sale.paymentType === 'Pul o‘tkazmasi')
                  ? "Pul o'tkazmasi"
                  : (sale.paymentType || t('kpiCash', 'Naqd'))}
              </span>
            </div>
          </div>

          <div className="border-t border-b border-dashed border-slate-300 py-2 space-y-1.5 text-left text-xs">
            {Array.isArray(sale.items) && sale.items.length >= 1 ? (
              sale.items.map((it, idx) => {
                const isBonusItem = it.isBonus === true;
                const isWeightedItem = it.isWeighted === true;
                const isGramUnitItem = !isWeightedItem && (it.isGramUnitSale === true || isGramUnit(it.unit));
                const itemDiscPct = !isBonusItem ? Number(it.discountPercent) || 0 : 0;
                const itemOrigPrice = !isBonusItem ? Number(it.originalPrice) || 0 : 0;
                const itemPaidPrice = !isBonusItem ? (Number(it.discountedPrice ?? it.price) || 0) : 0;
                const hasItemDiscount = !isBonusItem && itemDiscPct > 0 && itemOrigPrice > (isWeightedItem || isGramUnitItem ? Number(it.total || 0) : itemPaidPrice);
                const weightGrams = isWeightedItem ? (Number(it.weightGrams) || Math.round((Number(it.qty) || 0) * 1000)) : 0;
                const kgPrice = isWeightedItem ? (Number(it.pricePerKg) || 0) : 0;
                const unitWeightG = isGramUnitItem ? resolveProductUnitWeightGrams(it.unitWeightGrams) : 0;
                const soldGramsVal = isGramUnitItem
                  ? (it.soldGrams !== undefined && it.soldGrams !== null
                    ? Number(it.soldGrams) || 0
                    : Math.round((Number(it.qty) || 0) * unitWeightG * 100) / 100)
                  : 0;
                const unitStdPriceVal = isGramUnitItem && !isBonusItem ? (Number(it.unitStandardPrice ?? it.price) || 0) : 0;

                return (
                <div
                  key={idx}
                  data-testid={`receipt-item-${idx}`}
                  className={`space-y-0.5 border-b border-dashed border-slate-200/70 last:border-b-0 pb-1 last:pb-0 ${
                    isBonusItem ? 'bg-emerald-50/70 px-1.5 py-1 rounded-lg' : ''
                  }`}
                >
                  <div className="flex justify-between items-center gap-1">
                    <span className="font-bold text-slate-800 flex items-center gap-1 truncate">
                      <span>{isBonusItem ? '🎁' : (it.emoji || '🛒')}</span>
                      {hasItemDiscount && (
                        <span className="text-[9px] font-black px-1 py-0.5 rounded bg-rose-600 text-white shrink-0">
                          −{itemDiscPct}%
                        </span>
                      )}
                      <span className="truncate">{it.productName || it.product}</span>
                      {isBonusItem && (
                        <span className="text-[9px] font-black px-1.5 py-0.5 rounded bg-emerald-600 text-white shrink-0">
                          Bonus {it.promoType || ''}
                        </span>
                      )}
                    </span>
                    <span className="text-slate-600 font-bold shrink-0">
                      {isWeightedItem
                        ? `${weightGrams} gramm`
                        : isGramUnitItem
                          ? formatGramUnitDualQty(it.qty, soldGramsVal)
                          : `${it.qty} ${tUnit(it.unit || 'dona')}`}
                    </span>
                  </div>
                  <div className="flex justify-between text-[11px] text-slate-500 gap-2">
                    <span>
                      {isBonusItem ? (
                        'Bepul bonus'
                      ) : isWeightedItem ? (
                        hasItemDiscount ? (
                          <span className="inline-flex items-center gap-1 flex-wrap">
                            <span>1 kg = {kgPrice.toLocaleString()}</span>
                            <span className="line-through text-slate-400">{itemOrigPrice.toLocaleString()}</span>
                          </span>
                        ) : (
                          `1 kg = ${kgPrice.toLocaleString()} × ${weightGrams} gramm`
                        )
                      ) : isGramUnitItem ? (
                        hasItemDiscount ? (
                          <span className="inline-flex items-center gap-1 flex-wrap">
                            <span>1 dona ({formatDecimalCommaUZ(unitWeightG, 3)} g) = {unitStdPriceVal.toLocaleString()}</span>
                            <span className="line-through text-slate-400">{itemOrigPrice.toLocaleString()}</span>
                          </span>
                        ) : (
                          `1 dona (${formatDecimalCommaUZ(unitWeightG, 3)} g) = ${unitStdPriceVal.toLocaleString()} × ${formatDecimalCommaUZ(soldGramsVal, 0)} gramm`
                        )
                      ) : hasItemDiscount ? (
                        <span className="inline-flex items-center gap-1 flex-wrap">
                          <span className="line-through text-slate-400">{itemOrigPrice.toLocaleString()}</span>
                          <span className="font-bold text-slate-700">{itemPaidPrice.toLocaleString()}</span>
                          <span>× {it.qty}</span>
                        </span>
                      ) : (
                        `${itemPaidPrice.toLocaleString()} × ${it.qty}`
                      )}
                    </span>
                    <span className={`font-semibold shrink-0 ${isBonusItem ? 'text-emerald-700' : 'text-slate-700'}`}>
                      {isBonusItem ? `0 ${t('sum', 'so‘m')}` : `${Number(it.total || 0).toLocaleString()} ${t('sum', 'so‘m')}`}
                    </span>
                  </div>
                </div>
                );
              })
            ) : (
              <>
                <div className="flex justify-between items-center gap-1">
                  <span className="font-bold text-slate-800 flex items-center gap-1">
                    <span>{sale.emoji || '🛒'}</span>
                    {Number(sale.discountPercent) > 0 && (
                      <span className="text-[9px] font-black px-1 py-0.5 rounded bg-rose-600 text-white shrink-0">
                        −{Number(sale.discountPercent)}%
                      </span>
                    )}
                    <span>{sale.product}</span>
                  </span>
                  <span className="text-slate-600 font-bold">
                    {sale.isGramUnitSale || isGramUnit(sale.unit)
                      ? formatSaleItemQtyDisplay(sale)
                      : `${sale.qty} ${tUnit(sale.unit || 'dona')}`}
                  </span>
                </div>
                <div className="flex justify-between text-[11px] text-slate-500">
                  <span>
                    {sale.isGramUnitSale || isGramUnit(sale.unit)
                      ? `1 dona (${formatDecimalCommaUZ(resolveProductUnitWeightGrams(sale.unitWeightGrams), 3)} gramm) narxi:`
                      : `${t('unitPrice', 'Dona narxi')}:`}
                  </span>
                  {Number(sale.discountPercent) > 0 && Number(sale.originalPrice) > Number(sale.price || 0) ? (
                    <span className="inline-flex items-center gap-1.5">
                      <span className="line-through text-slate-400">{Number(sale.originalPrice).toLocaleString()}</span>
                      <span className="font-bold text-slate-800">{Number(sale.price || 0).toLocaleString()} {t('sum', 'so‘m')}</span>
                    </span>
                  ) : (
                    <span>{Number(sale.unitStandardPrice ?? sale.price ?? 0).toLocaleString()} {t('sum', 'so‘m')}</span>
                  )}
                </div>
              </>
            )}
          </div>

          {sale.agreedTotal !== undefined &&
            sale.agreedTotal !== null &&
            sale.autoTotal !== undefined &&
            Number(sale.agreedTotal) !== Number(sale.autoTotal) && (
              <div className="flex justify-between items-center text-[11px] text-slate-500 pt-0.5">
                <span>{t('calculatedProductsTotal', 'Mahsulotlar jami')}:</span>
                <span>{Number(sale.autoTotal).toLocaleString()} {t('sum', 'so‘m')}</span>
              </div>
            )}

          <div className="flex justify-between items-center text-sm font-black text-slate-900 pt-1">
            <span>{t('totalPaid', 'JAMI TO‘LANDI')}:</span>
            <span className="text-emerald-600">{sale.total?.toLocaleString()} {t('sum', 'so‘m')}</span>
          </div>

          <div className="text-[10px] text-slate-400 pt-2 border-t border-dashed border-slate-300">
            {t('thankYouForPurchase', 'Xaridingiz uchun rahmat!')}
          </div>
        </div>

        {/* Buttons */}
        <div className="flex items-center max-sm:grid max-sm:grid-cols-2 space-x-2 max-sm:space-x-0 max-sm:gap-2 pt-1">
          <button
            onClick={handlePrint}
            className="flex-1 max-sm:min-h-[40px] bg-slate-900 hover:bg-slate-800 text-white font-bold py-2.5 px-4 max-sm:px-3 rounded-xl text-xs flex items-center justify-center space-x-2 transition-colors"
          >
            <Printer className="w-4 h-4" />
            <span>{t('printReceipt', 'Chekni chop etish')}</span>
          </button>
          <button
            onClick={onClose}
            className="px-4 py-2.5 max-sm:px-3 max-sm:min-h-[40px] bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-xs transition-colors"
          >
            {t('close', 'Yopish')}
          </button>
        </div>
      </div>
    </div>
    </ModalPortal>
  );
};
