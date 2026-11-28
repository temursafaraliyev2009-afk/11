// src/components/QuickActionModal.jsx
import React, { useState, useEffect, useMemo } from 'react';
import { ModalPortal } from './ModalPortal';
import {
  X,
  ShoppingCart,
  UserPlus,
  Package,
  ShoppingBag,
  Banknote,
  CreditCard,
  Minus,
  Plus,
  AlertCircle
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { useLanguage } from '../context/LanguageContext';
import { useToast } from '../context/ToastContext';
import { useAuth } from '../context/AuthContext';
import { StoreIcon } from './StoreIcon';
import {
  createEmptySlots,
  expandInitialProductToSlots,
  setSlotProductSelection,
  updateSlotQuantity,
  getMaxAllowedQtyForSlot,
  calculateSlotsSummary,
  validateAndBuildQuickSale
} from '../utils/quickSaleUtils';

export const QuickActionModal = ({ type, isOpen, onClose }) => {
  const { user } = useAuth();
  const { products, addSale, addDebt, addProduct, addOrder, storeConfig, employees, currentStore, currentUserName, isDebtsAllowed } = useStore();
  const { t } = useLanguage();
  const { notifySuccess } = useToast();

  const sellerName = user?.displayName || user?.firstName || (user?.email ? user.email.split('@')[0] : '') || currentUserName || 'Foydalanuvchi';

  // State for Sale
  const [selectedProduct, setSelectedProduct] = useState('');
  const [saleQty, setSaleQty] = useState(1);
  const [isSlotsExpanded, setIsSlotsExpanded] = useState(false);
  const [slots, setSlots] = useState(() => createEmptySlots());
  const [paymentType, setPaymentType] = useState('Naqd');
  const [saleError, setSaleError] = useState('');
  const [isSubmittingSale, setIsSubmittingSale] = useState(false);

  // Modal har safar "Tezkor savdo" rejimida ochilganda boshlang'ich holatga qaytariladi
  useEffect(() => {
    if (isOpen && type === 'sale') {
      setSelectedProduct('');
      setSaleQty(1);
      setIsSlotsExpanded(false);
      setSlots(createEmptySlots());
      setPaymentType('Naqd');
      setSaleError('');
      setIsSubmittingSale(false);
    }
  }, [isOpen, type]);

  const productMap = useMemo(() => new Map((products || []).map(p => [p.id, p])), [products]);
  const slotsSummary = useMemo(() => calculateSlotsSummary(slots, products), [slots, products]);

  // State for Debt
  const [debtName, setDebtName] = useState('');
  const [debtPhone, setDebtPhone] = useState('');
  const [debtAmount, setDebtAmount] = useState('');
  const [debtNote, setDebtNote] = useState('');
  const [dueDate, setDueDate] = useState('');

  // State for Product
  const [prodName, setProdName] = useState('');
  const [prodCategory, setProdCategory] = useState(storeConfig.categories[0] || '');
  const [prodUnit, setProdUnit] = useState(storeConfig.units[0] || 'dona');
  const [prodPrice, setProdPrice] = useState('');
  const [prodCost, setProdCost] = useState('');
  const [prodStock, setProdStock] = useState('');

  // Dynamic store-specific fields
  const [prodBrand, setProdBrand] = useState('');
  const [prodModel, setProdModel] = useState('');
  const [prodStorage, setProdStorage] = useState('');
  const [prodRam, setProdRam] = useState('');
  const [prodColor, setProdColor] = useState('');
  const [prodImei, setProdImei] = useState('');
  const [prodWarranty, setProdWarranty] = useState('12');
  const [prodSize, setProdSize] = useState('');
  const [prodGender, setProdGender] = useState('Uniseks');
  const [prodMaterial, setProdMaterial] = useState('');
  const [prodExpiryDate, setProdExpiryDate] = useState('');
  const [prodVolume, setProdVolume] = useState('');
  const [prodWholesalePrice, setProdWholesalePrice] = useState('');
  const [prodSportType, setProdSportType] = useState('');
  const [prodCompatibility, setProdCompatibility] = useState('');
  const [prodFlowerType, setProdFlowerType] = useState('');
  const [prodDelivery, setProdDelivery] = useState('Mavjud');

  // State for Order
  const [orderProduct, setOrderProduct] = useState('');
  const [orderSupplier, setOrderSupplier] = useState('');
  const [orderQty, setOrderQty] = useState('');
  const [orderTotal, setOrderTotal] = useState('');
  const [orderArrivalDate, setOrderArrivalDate] = useState('');

  if (!isOpen || !type || (type === 'debt' && !isDebtsAllowed)) return null;

  const currentProdObj = selectedProduct ? (productMap.get(selectedProduct) || null) : null;
  const currentProdStock = currentProdObj ? Math.max(0, Math.floor(Number(currentProdObj.stock) || 0)) : 0;
  const storeType = currentStore?.type || storeConfig?.id || 'food';

  const blockInvalidQtyKey = (e) => {
    if (['-', '+', 'e', 'E', '.', ','].includes(e.key)) {
      e.preventDefault();
    }
  };

  const handleInitialProductChange = (nextId) => {
    setSaleError('');
    setSelectedProduct(nextId);
    if (!nextId) {
      setSaleQty(1);
      return;
    }
    const p = productMap.get(nextId);
    const stock = Math.max(0, Math.floor(Number(p?.stock) || 0));
    setSaleQty(stock >= 1 ? 1 : 0);
  };

  const handleInitialQtyChange = (rawVal) => {
    if (!selectedProduct || !currentProdObj) return;
    setSaleError('');
    if (rawVal === '') {
      setSaleQty('');
      return;
    }
    const parsed = Math.floor(Number(rawVal));
    if (!Number.isFinite(parsed)) return;
    const clamped = Math.max(0, Math.min(parsed, currentProdStock));
    setSaleQty(clamped);
  };

  const handleExpandSlots = () => {
    if (!selectedProduct || !currentProdObj) return;
    const expanded = expandInitialProductToSlots(selectedProduct, saleQty, products);
    if (!expanded) {
      setSaleError('Tanlangan mahsulot uchun omborda qoldiq mavjud emas.');
      return;
    }
    setSaleError('');
    setSlots(expanded);
    setIsSlotsExpanded(true);
  };

  const handleSlotProductChange = (slotIdx, newProductId) => {
    setSaleError('');
    setSlots(prev => setSlotProductSelection(prev, slotIdx, newProductId, products));
  };

  const handleSlotQtyChange = (slotIdx, nextQty) => {
    setSaleError('');
    setSlots(prev => updateSlotQuantity(prev, slotIdx, nextQty, products));
  };

  const initialSaleAmount = currentProdObj
    ? (Math.max(0, Math.floor(Number(saleQty) || 0)) * (Number(currentProdObj.price) || 0))
    : 0;
  const initialSaleValid = Boolean(
    currentProdObj &&
    Math.floor(Number(saleQty) || 0) >= 1 &&
    Math.floor(Number(saleQty) || 0) <= currentProdStock
  );

  const displayedTotalAmount = isSlotsExpanded ? slotsSummary.totalAmount : initialSaleAmount;
  const canConfirmSale = isSlotsExpanded ? slotsSummary.canSubmit : initialSaleValid;

  const handleSaleSubmit = (e) => {
    e.preventDefault();
    if (isSubmittingSale) return;

    const validation = validateAndBuildQuickSale({
      isSlotsExpanded,
      selectedProduct,
      saleQty,
      slots,
      products,
      paymentType,
      sellerName
    });

    if (!validation.ok) {
      setSaleError(validation.error || 'Savdo ma’lumotlarini tekshiring.');
      return;
    }

    setIsSubmittingSale(true);
    setSaleError('');
    try {
      const { payload } = validation;
      addSale({ ...payload, seller: sellerName }, sellerName);
      if (payload.items.length === 1) {
        const it = payload.items[0];
        notifySuccess(
          t('saleSuccessTitle', 'Savdo saqlandi!'),
          `${it.productName} (${it.qty} ${it.unit || 'dona'}) savdosi amalga oshirildi.`
        );
      } else {
        notifySuccess(
          t('saleSuccessTitle', 'Savdo saqlandi!'),
          `${payload.items.length} xil mahsulot (${payload.qty} dona) — ${payload.total.toLocaleString()} so‘m savdo saqlandi.`
        );
      }
      onClose();
    } catch (err) {
      setSaleError(err?.message || 'Savdoni saqlashda xatolik yuz berdi.');
    } finally {
      setIsSubmittingSale(false);
    }
  };

  const handleDebtSubmit = (e) => {
    e.preventDefault();
    if (!debtName || !debtAmount) return;
    addDebt({
      name: debtName,
      phone: debtPhone,
      amount: Number(debtAmount),
      note: debtNote,
      dueDate: dueDate || new Date(Date.now() + 7 * 86400000).toISOString().split('T')[0]
    });
    notifySuccess(t('debtSuccessTitle', 'Qarz qo‘shildi!'), `${debtName} nomiga ${Number(debtAmount).toLocaleString()} so‘m qarz ro‘yxatga olindi.`);
    onClose();
  };

  const handleProductSubmit = (e) => {
    e.preventDefault();
    if (!prodName || !prodPrice) return;
    addProduct({
      name: prodName,
      category: prodCategory,
      unit: prodUnit,
      price: Number(prodPrice),
      costPrice: Number(prodCost) || Math.round(Number(prodPrice) * 0.75),
      stock: Number(prodStock) || 1,
      // Dynamic store-type specific data
      brand: prodBrand || undefined,
      model: prodModel || undefined,
      storage: prodStorage || undefined,
      ram: prodRam || undefined,
      color: prodColor || undefined,
      imei: prodImei || undefined,
      warranty: prodWarranty || undefined,
      size: prodSize || undefined,
      gender: prodGender || undefined,
      material: prodMaterial || undefined,
      expiryDate: prodExpiryDate || undefined,
      volume: prodVolume || undefined,
      wholesalePrice: prodWholesalePrice ? Number(prodWholesalePrice) : undefined,
      sportType: prodSportType || undefined,
      compatibility: prodCompatibility || undefined,
      flowerType: prodFlowerType || undefined,
      delivery: prodDelivery || undefined
    });
    notifySuccess(t('prodSuccessTitle', 'Mahsulot qo‘shildi!'), `"${prodName}" omborga muvaffaqiyatli kiritildi.`);
    onClose();
  };

  const handleOrderSubmit = (e) => {
    e.preventDefault();
    if (!orderProduct || !orderSupplier) return;
    addOrder({
      product: orderProduct,
      supplier: orderSupplier,
      customerName: orderSupplier,
      qty: orderQty || '10 dona',
      total: Number(orderTotal) || 0,
      expectedArrivalDate: orderArrivalDate,
      status: 'Hali yo’lda'
    });
    notifySuccess(t('orderSuccessTitle', 'Buyurtma saqlandi!'), `"${orderProduct}" uchun buyurtma ro‘yxatga olindi.`);
    onClose();
  };

  const isSaleExpanded = type === 'sale' && isSlotsExpanded;

  return (
    <ModalPortal>
    <div className="fixed inset-0 z-[99999] bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-4 font-sans select-none animate-in fade-in duration-150">
      <div className={`bg-white rounded-3xl p-6 sm:p-7 w-full ${isSaleExpanded ? 'max-w-2xl flex flex-col' : 'max-w-lg overflow-y-auto'} shadow-2xl border border-slate-100 space-y-5 max-h-[90vh]`}>
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-100 pb-3.5 shrink-0">
          <div className="flex items-center space-x-3">
            {type === 'sale' && (
              <div className="w-10 h-10 rounded-2xl bg-emerald-500 text-white flex items-center justify-center shadow-md shadow-emerald-500/20">
                <ShoppingCart className="w-5 h-5" />
              </div>
            )}
            {type === 'debt' && (
              <div className="w-10 h-10 rounded-2xl bg-amber-500 text-white flex items-center justify-center shadow-md shadow-amber-500/20">
                <UserPlus className="w-5 h-5" />
              </div>
            )}
            {type === 'product' && (
              <div className="w-10 h-10 rounded-2xl bg-blue-600 text-white flex items-center justify-center shadow-md shadow-blue-600/20">
                <Package className="w-5 h-5" />
              </div>
            )}
            {type === 'order' && (
              <div className="w-10 h-10 rounded-2xl bg-purple-600 text-white flex items-center justify-center shadow-md shadow-purple-600/20">
                <ShoppingBag className="w-5 h-5" />
              </div>
            )}

            <div>
              <h3 className="font-black text-slate-900 text-base">
                {type === 'sale' && t('newSaleAction', 'Yangi Savdo Qilish')}
                {type === 'debt' && t('addDebtAction', 'Yangi Qarz Kiritish')}
                {type === 'product' && t('addProductAction', 'Mahsulot Qo‘shish')}
                {type === 'order' && t('btnAddOrder', 'Yetkazib Beruvchiga Buyurtma')}
              </h3>
              <p className="text-xs text-slate-400 mt-0.5 flex items-center gap-1">
                <span>{currentStore?.name || storeConfig.name}</span>
              </p>
            </div>
          </div>

          <button type="button" onClick={onClose} className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* 1. SALE FORM */}
        {type === 'sale' && (
          <form onSubmit={handleSaleSubmit} className={`space-y-4 text-xs font-sans ${isSaleExpanded ? 'flex flex-col min-h-0 flex-1' : ''}`}>
            {!isSlotsExpanded ? (
              <>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{t('colProduct', 'Mahsulot')} *</label>
                  <div className="flex items-stretch gap-2">
                    <select
                      value={selectedProduct}
                      onChange={(e) => handleInitialProductChange(e.target.value)}
                      className="flex-1 min-w-0 p-3 bg-slate-50 border border-slate-200 rounded-2xl font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30 cursor-pointer"
                    >
                      <option value="">Mahsulotni tanlang...</option>
                      {products.map(p => (
                        <option key={p.id} value={p.id} disabled={(Number(p.stock) || 0) <= 0}>
                          {p.name} — {(Number(p.price) || 0).toLocaleString()} {t('sum', 'so‘m')} ({p.stock} {p.unit || t('unitPiece', 'dona')})
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={handleExpandSlots}
                      disabled={!selectedProduct}
                      aria-label="Ko‘p mahsulotli 30 ta slotni ochish"
                      className={`shrink-0 w-12 rounded-2xl border font-black text-lg flex items-center justify-center transition-all ${
                        selectedProduct
                          ? 'bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white border-blue-500/40 shadow-md shadow-blue-600/25 cursor-pointer active:scale-95'
                          : 'bg-slate-100 dark:bg-slate-800/70 text-slate-400 dark:text-slate-500 border-slate-200 dark:border-slate-700/60 opacity-45 cursor-not-allowed'
                      }`}
                    >
                      ↴
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {t('colStock', 'Qoldiq miqdori')} ({currentProdObj?.unit || t('unitPiece', 'dona')})
                  </label>
                  <input
                    type="number"
                    min="0"
                    max={currentProdStock || undefined}
                    disabled={!selectedProduct}
                    value={selectedProduct ? saleQty : 1}
                    onKeyDown={blockInvalidQtyKey}
                    onChange={(e) => handleInitialQtyChange(e.target.value)}
                    onBlur={() => {
                      if (selectedProduct && saleQty === '') setSaleQty(0);
                    }}
                    className={`w-full p-3 bg-slate-50 border border-slate-200 rounded-2xl font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30 ${
                      !selectedProduct ? 'opacity-50 cursor-not-allowed' : ''
                    }`}
                  />
                  {currentProdObj && (
                    <div className="flex items-center justify-between text-[11px] text-slate-400 mt-1 px-1">
                      <span>Narxi: <strong className="text-slate-600">{(Number(currentProdObj.price) || 0).toLocaleString()} {t('sum', 'so‘m')}</strong></span>
                      <span>Omborda: <strong className="text-slate-600">{currentProdStock} {currentProdObj.unit || t('unitPiece', 'dona')}</strong></span>
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div className="flex flex-col min-h-0 flex-1 space-y-2.5">
                <div className="flex items-center justify-between px-0.5 shrink-0">
                  <span className="font-bold text-slate-700 text-xs">
                    Mahsulot slotlari (30 ta)
                  </span>
                  <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200/70 dark:bg-blue-500/15 dark:text-blue-300 dark:border-blue-500/30">
                    {slotsSummary.activeSlotCount} / 30 faol
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-[290px] sm:max-h-[320px] overflow-y-auto pr-1 py-0.5">
                  {slots.map((slot, idx) => {
                    const isSlotActive = Boolean(slot.productId);
                    const slotProd = isSlotActive ? productMap.get(slot.productId) : null;
                    const slotMax = isSlotActive ? getMaxAllowedQtyForSlot(slots, idx, slot.productId, products) : 0;
                    const currentSlotQty = isSlotActive ? Math.max(0, Math.floor(Number(slot.qty) || 0)) : 0;
                    const lineTotal = slotProd ? currentSlotQty * (Number(slotProd.price) || 0) : 0;

                    return (
                      <div
                        key={slot.slotNumber}
                        className={`rounded-2xl p-3 border transition-all flex flex-col justify-between gap-2 ${
                          isSlotActive
                            ? 'bg-white dark:bg-[#152037] border-blue-500/70 dark:border-blue-400/70 ring-1 ring-blue-500/20 shadow-sm opacity-100'
                            : 'bg-slate-50/70 dark:bg-[#0B1325]/80 border-slate-200/70 dark:border-slate-800/80 opacity-60'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`text-[10px] font-black px-2 py-0.5 rounded-lg border ${
                              isSlotActive
                                ? 'bg-blue-50 text-blue-700 border-blue-200/80 dark:bg-blue-500/20 dark:text-blue-300 dark:border-blue-500/40'
                                : 'bg-slate-100 text-slate-400 border-slate-200/70 dark:bg-slate-800/70 dark:text-slate-500 dark:border-slate-700/60'
                            }`}
                          >
                            {slot.slotNumber}-slot
                          </span>

                          {isSlotActive ? (
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className="text-[11px] font-black text-emerald-600 truncate">
                                {lineTotal.toLocaleString()} {t('sum', 'so‘m')}
                              </span>
                              <button
                                type="button"
                                onClick={() => handleSlotProductChange(idx, '')}
                                aria-label={`${slot.slotNumber}-slotni tozalash`}
                                className="p-0.5 rounded-md text-slate-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer shrink-0"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            <span className="text-[10px] font-semibold text-slate-400">
                              Bo‘sh
                            </span>
                          )}
                        </div>

                        <select
                          value={slot.productId}
                          onChange={(e) => handleSlotProductChange(idx, e.target.value)}
                          aria-label={`${slot.slotNumber}-slot mahsuloti`}
                          className={`w-full px-2.5 py-2 rounded-xl border text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-blue-500/30 cursor-pointer ${
                            isSlotActive
                              ? 'bg-slate-50 border-slate-200 text-slate-900'
                              : 'bg-white/70 dark:bg-[#10192D] border-slate-200/80 text-slate-600'
                          }`}
                        >
                          <option value="">Mahsulot tanlang...</option>
                          {products.map(p => {
                            const rem = getMaxAllowedQtyForSlot(slots, idx, p.id, products);
                            const isPickable = rem > 0 || slot.productId === p.id;
                            return (
                              <option key={p.id} value={p.id} disabled={!isPickable}>
                                {p.name} — {(Number(p.price) || 0).toLocaleString()} {t('sum', 'so‘m')} ({rem} {p.unit || t('unitPiece', 'dona')})
                              </option>
                            );
                          })}
                        </select>

                        <div className="flex items-center justify-between gap-2 pt-0.5">
                          <div className="text-[11px] truncate">
                            {isSlotActive && slotProd ? (
                              <span className="text-slate-600 font-semibold">
                                {(Number(slotProd.price) || 0).toLocaleString()} {t('sum', 'so‘m')}
                                <span className="text-slate-400 font-normal"> · {slotMax} {slotProd.unit || 'dona'}</span>
                              </span>
                            ) : (
                              <span className="text-slate-400">Narx: —</span>
                            )}
                          </div>

                          <div className={`flex items-center gap-1 shrink-0 ${!isSlotActive ? 'opacity-45' : ''}`}>
                            <button
                              type="button"
                              disabled={!isSlotActive || currentSlotQty <= 0}
                              onClick={() => handleSlotQtyChange(idx, Math.max(0, currentSlotQty - 1))}
                              aria-label={`${slot.slotNumber}-slot miqdorini kamaytirish`}
                              className={`w-7 h-7 rounded-lg border flex items-center justify-center transition-colors ${
                                isSlotActive && currentSlotQty > 0
                                  ? 'bg-slate-100 border-slate-200 text-slate-700 hover:bg-slate-200 cursor-pointer'
                                  : 'bg-slate-100/70 border-slate-200/60 text-slate-400 cursor-not-allowed'
                              }`}
                            >
                              <Minus className="w-3 h-3" />
                            </button>

                            <input
                              type="number"
                              min={0}
                              max={isSlotActive ? slotMax : 0}
                              disabled={!isSlotActive}
                              readOnly={!isSlotActive}
                              tabIndex={isSlotActive ? 0 : -1}
                              value={isSlotActive ? slot.qty : ''}
                              placeholder={isSlotActive ? '0' : ''}
                              aria-label={`${slot.slotNumber}-slot miqdori`}
                              onKeyDown={isSlotActive ? blockInvalidQtyKey : (e) => e.preventDefault()}
                              onChange={isSlotActive ? (e) => handleSlotQtyChange(idx, e.target.value) : () => {}}
                              onBlur={() => {
                                if (isSlotActive && slot.qty === '') {
                                  handleSlotQtyChange(idx, 0);
                                }
                              }}
                              className={`w-12 h-7 text-center rounded-lg border text-xs font-bold focus:outline-none ${
                                isSlotActive
                                  ? 'bg-slate-50 border-slate-200 text-slate-900 focus:ring-2 focus:ring-blue-500/30'
                                  : 'bg-slate-100/70 border-slate-200/60 text-slate-400 cursor-not-allowed select-none'
                              }`}
                            />

                            <button
                              type="button"
                              disabled={!isSlotActive || currentSlotQty >= slotMax}
                              onClick={() => handleSlotQtyChange(idx, currentSlotQty + 1)}
                              aria-label={`${slot.slotNumber}-slot miqdorini oshirish`}
                              className={`w-7 h-7 rounded-lg border flex items-center justify-center transition-colors ${
                                isSlotActive && currentSlotQty < slotMax
                                  ? 'bg-slate-100 border-slate-200 text-slate-700 hover:bg-slate-200 cursor-pointer'
                                  : 'bg-slate-100/70 border-slate-200/60 text-slate-400 cursor-not-allowed'
                              }`}
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Pastki qism: Faqat Naqd va Karta to'lov turi */}
            <div className="shrink-0 space-y-3 pt-1">
              <div>
                <label className="block font-bold text-slate-700 mb-1.5">To‘lov turi</label>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setPaymentType('Naqd')}
                    className={`py-2.5 px-3 rounded-2xl border font-bold text-xs flex items-center justify-center gap-2 transition-all cursor-pointer ${
                      paymentType === 'Naqd'
                        ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white border-blue-500/50 shadow-md shadow-blue-600/20'
                        : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    <Banknote className="w-4 h-4" />
                    <span>Naqd</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPaymentType('Karta')}
                    className={`py-2.5 px-3 rounded-2xl border font-bold text-xs flex items-center justify-center gap-2 transition-all cursor-pointer ${
                      paymentType === 'Karta'
                        ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white border-blue-500/50 shadow-md shadow-blue-600/20'
                        : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    <CreditCard className="w-4 h-4" />
                    <span>Karta</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{t('navSeller', 'Sotuvchi')}</label>
                  <input
                    type="text"
                    readOnly
                    disabled
                    value={sellerName}
                    className="w-full p-3 bg-slate-100 border border-slate-200 rounded-2xl font-semibold text-slate-700 cursor-not-allowed select-none focus:outline-none"
                  />
                </div>

                <div className="p-3 bg-emerald-50 rounded-2xl border border-emerald-100 flex flex-col justify-center">
                  <span className="text-[10px] text-emerald-700 font-extrabold uppercase">Jami hisob:</span>
                  <span className="text-base font-black text-emerald-800 mt-0.5">
                    {displayedTotalAmount.toLocaleString()} {t('sum', 'so‘m')}
                  </span>
                  {isSlotsExpanded && slotsSummary.validItemCount > 0 && (
                    <span className="text-[10px] font-semibold text-emerald-700/80 mt-0.5">
                      {slotsSummary.validItemCount} xil · {slotsSummary.totalUnits} {t('unitPiece', 'dona')}
                    </span>
                  )}
                </div>
              </div>

              {saleError && (
                <div className="p-2.5 rounded-2xl bg-rose-50 border border-rose-200/80 text-rose-600 text-xs font-bold flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{saleError}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={!canConfirmSale || isSubmittingSale}
                className={`w-full font-extrabold py-3.5 rounded-2xl transition-all mt-1 ${
                  canConfirmSale && !isSubmittingSale
                    ? 'bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white shadow-lg shadow-blue-600/25 cursor-pointer'
                    : 'bg-slate-100 dark:bg-slate-800/70 text-slate-400 dark:text-slate-500 border border-slate-200 dark:border-slate-700/60 opacity-50 cursor-not-allowed'
                }`}
              >
                {t('confirm', 'Tasdiqlash')}
              </button>
            </div>
          </form>
        )}

        {/* 2. DEBT FORM */}
        {type === 'debt' && (
          <form onSubmit={handleDebtSubmit} className="space-y-4 text-xs font-sans">
            <div>
              <label className="block font-bold text-slate-700 mb-1">
                {t('debtorNameLabel', 'Qarzdor mijoz ismi')} *
              </label>
              <input
                type="text"
                required
                placeholder="Masalan: Jamshid Aliyev"
                value={debtName}
                onChange={(e) => setDebtName(e.target.value)}
                className="w-full p-3 bg-slate-50 border border-slate-200 rounded-2xl font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500/20"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {t('debtorPhoneLabel', 'Telefon raqami')}
                </label>
                <input
                  type="text"
                  placeholder="+998 90 123 45 67"
                  value={debtPhone}
                  onChange={(e) => setDebtPhone(e.target.value)}
                  className="w-full p-3 bg-slate-50 border border-slate-200 rounded-2xl font-semibold text-slate-900 focus:outline-none"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {t('debtAmountInputLabel', 'Qarz summasi (so‘m)')} *
                </label>
                <input
                  type="number"
                  required
                  placeholder="80000"
                  value={debtAmount}
                  onChange={(e) => setDebtAmount(e.target.value)}
                  className="w-full p-3 bg-slate-50 border border-slate-200 rounded-2xl font-black text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500/20"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {t('dueDateLabel', 'To‘lash muddati')}
                </label>
                <input
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  className="w-full p-3 bg-slate-50 border border-slate-200 rounded-2xl font-semibold text-slate-900 focus:outline-none"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {t('debtNoteLabel', 'Izoh / Mahsulotlar')}
                </label>
                <input
                  type="text"
                  placeholder="Tovar xaridi..."
                  value={debtNote}
                  onChange={(e) => setDebtNote(e.target.value)}
                  className="w-full p-3 bg-slate-50 border border-slate-200 rounded-2xl font-semibold text-slate-900 focus:outline-none"
                />
              </div>
            </div>

            <button
              type="submit"
              className="w-full bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-white font-extrabold py-3.5 rounded-2xl shadow-lg shadow-amber-500/25 transition-all mt-2 cursor-pointer"
            >
              {t('btnAddDebt', 'Qarzni Kiritish')}
            </button>
          </form>
        )}

        {/* 3. PRODUCT FORM WITH STORE-SPECIFIC FIELDS */}
        {type === 'product' && (
          <form onSubmit={handleProductSubmit} className="space-y-4 text-xs font-sans">
            <div>
              <label className="block font-bold text-slate-700 mb-1">
                {t('colProduct', 'Mahsulot nomi')} *
              </label>
              <input
                type="text"
                required
                placeholder={`Masalan: ${storeConfig.sampleProducts?.[0]?.name || 'Tovar nomi'}`}
                value={prodName}
                onChange={(e) => setProdName(e.target.value)}
                className="w-full p-3 bg-slate-50 border border-slate-200 rounded-2xl font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-bold text-slate-700 mb-1">{t('colCategory', 'Kategoriya')}</label>
                <select
                  value={prodCategory}
                  onChange={(e) => setProdCategory(e.target.value)}
                  className="w-full p-3 bg-slate-50 border border-slate-200 rounded-2xl font-semibold text-slate-900 focus:outline-none cursor-pointer"
                >
                  {storeConfig.categories.map(c => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">{t('fieldUnit', 'O‘lchov birligi')}</label>
                <select
                  value={prodUnit}
                  onChange={(e) => setProdUnit(e.target.value)}
                  className="w-full p-3 bg-slate-50 border border-slate-200 rounded-2xl font-semibold text-slate-900 focus:outline-none cursor-pointer"
                >
                  {storeConfig.units.map(u => (
                    <option key={u} value={u}>{u}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              <div>
                <label className="block font-bold text-slate-700 mb-1">{t('colPrice', 'Sotish narxi')} *</label>
                <input
                  type="number"
                  required
                  placeholder="15000"
                  value={prodPrice}
                  onChange={(e) => setProdPrice(e.target.value)}
                  className="w-full p-3 bg-slate-50 border border-slate-200 rounded-2xl font-bold text-slate-900 focus:outline-none"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">{t('colCostPrice', 'Tannarxi')}</label>
                <input
                  type="number"
                  placeholder="12000"
                  value={prodCost}
                  onChange={(e) => setProdCost(e.target.value)}
                  className="w-full p-3 bg-slate-50 border border-slate-200 rounded-2xl font-semibold text-slate-900 focus:outline-none"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">{t('colStock', 'Miqdor')} *</label>
                <input
                  type="number"
                  required
                  placeholder="20"
                  value={prodStock}
                  onChange={(e) => setProdStock(e.target.value)}
                  className="w-full p-3 bg-slate-50 border border-slate-200 rounded-2xl font-bold text-slate-900 focus:outline-none"
                />
              </div>
            </div>

            {/* DYNAMIC FIELDS PER STORE TYPE */}
            {storeConfig.id === 'phone' && (
              <div className="p-4 bg-blue-50/70 rounded-2xl border border-blue-100 space-y-3">
                <div className="text-xs font-black text-blue-900 flex items-center gap-1.5">
                  <StoreIcon type="phone" className="w-4 h-4 text-blue-600" />
                  <span>{t('phoneStoreParams', 'Telefon do‘koni parametrlari')}</span>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">{t('fieldBrand', 'Brend')}</label>
                    <input
                      type="text"
                      placeholder="Apple, Samsung..."
                      value={prodBrand}
                      onChange={(e) => setProdBrand(e.target.value)}
                      className="w-full p-2.5 bg-white border border-slate-200 rounded-xl"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">{t('fieldStorage', 'Xotira')}</label>
                    <input
                      type="text"
                      placeholder="128GB, 256GB..."
                      value={prodStorage}
                      onChange={(e) => setProdStorage(e.target.value)}
                      className="w-full p-2.5 bg-white border border-slate-200 rounded-xl"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">{t('fieldColor', 'Rangi')}</label>
                    <input
                      type="text"
                      placeholder="Black, Titanium..."
                      value={prodColor}
                      onChange={(e) => setProdColor(e.target.value)}
                      className="w-full p-2.5 bg-white border border-slate-200 rounded-xl"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">{t('fieldImei', 'IMEI')}</label>
                    <input
                      type="text"
                      placeholder="35897210..."
                      value={prodImei}
                      onChange={(e) => setProdImei(e.target.value)}
                      className="w-full p-2.5 bg-white border border-slate-200 rounded-xl"
                    />
                  </div>
                </div>
              </div>
            )}

            {storeConfig.id === 'clothing' && (
              <div className="p-4 bg-purple-50/70 rounded-2xl border border-purple-100 space-y-3">
                <div className="text-xs font-black text-purple-900 flex items-center gap-1.5">
                  <StoreIcon type="clothing" className="w-4 h-4 text-purple-600" />
                  <span>{t('clothingParams', 'Kiyim-kechak parametrlari')}</span>
                </div>
                <div className="grid grid-cols-3 gap-2.5">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">{t('fieldSize', 'Razmer')}</label>
                    <input
                      type="text"
                      placeholder="S, M, L, XL..."
                      value={prodSize}
                      onChange={(e) => setProdSize(e.target.value)}
                      className="w-full p-2.5 bg-white border border-slate-200 rounded-xl"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">{t('fieldColor', 'Rangi')}</label>
                    <input
                      type="text"
                      placeholder="Oq, Qora..."
                      value={prodColor}
                      onChange={(e) => setProdColor(e.target.value)}
                      className="w-full p-2.5 bg-white border border-slate-200 rounded-xl"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">{t('fieldGender', 'Jins')}</label>
                    <select
                      value={prodGender}
                      onChange={(e) => setProdGender(e.target.value)}
                      className="w-full p-2.5 bg-white border border-slate-200 rounded-xl cursor-pointer"
                    >
                      <option value="Erkaklar">{t('genderMen', 'Erkaklar')}</option>
                      <option value="Ayollar">{t('genderWomen', 'Ayollar')}</option>
                      <option value="Bolalar">{t('genderKids', 'Bolalar')}</option>
                      <option value="Uniseks">{t('genderUnisex', 'Uniseks')}</option>
                    </select>
                  </div>
                </div>
              </div>
            )}

            {storeConfig.id === 'cosmetics' && (
              <div className="p-4 bg-rose-50/70 rounded-2xl border border-rose-100 space-y-3">
                <div className="text-xs font-black text-rose-900 flex items-center gap-1.5">
                  <StoreIcon type="cosmetics" className="w-4 h-4 text-rose-600" />
                  <span>{t('cosmeticsParams', 'Kosmetika maxsus parametrlari')}</span>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">{t('fieldVolume', 'Hajmi / Og‘irligi')}</label>
                    <input
                      type="text"
                      placeholder="50ml, 100g..."
                      value={prodVolume}
                      onChange={(e) => setProdVolume(e.target.value)}
                      className="w-full p-2.5 bg-white border border-slate-200 rounded-xl"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">{t('fieldExpiryDate', 'Yaroqlilik muddati')}</label>
                    <input
                      type="date"
                      value={prodExpiryDate}
                      onChange={(e) => setProdExpiryDate(e.target.value)}
                      className="w-full p-2.5 bg-white border border-slate-200 rounded-xl"
                    />
                  </div>
                </div>
              </div>
            )}

            {storeConfig.id === 'flower' && (
              <div className="p-4 bg-pink-50/70 rounded-2xl border border-pink-100 space-y-3">
                <div className="text-xs font-black text-pink-900 flex items-center gap-1.5">
                  <StoreIcon type="flower" className="w-4 h-4 text-pink-600" />
                  <span>{t('flowerStoreParams', 'Gul do‘koni parametrlari')}</span>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">{t('fieldFlowerType', 'Gul turi')}</label>
                    <input
                      type="text"
                      placeholder="Atirgul, Lola..."
                      value={prodFlowerType}
                      onChange={(e) => setProdFlowerType(e.target.value)}
                      className="w-full p-2.5 bg-white border border-slate-200 rounded-xl"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">{t('fieldDelivery', 'Yetkazish xizmati')}</label>
                    <select
                      value={prodDelivery}
                      onChange={(e) => setProdDelivery(e.target.value)}
                      className="w-full p-2.5 bg-white border border-slate-200 rounded-xl cursor-pointer"
                    >
                      <option value="Mavjud">{t('deliveryAvailable', 'Mavjud')}</option>
                      <option value="Olib ketish">{t('pickupOnly', 'Faqat do‘kondan olib ketish')}</option>
                    </select>
                  </div>
                </div>
              </div>
            )}

            <button
              type="submit"
              className="w-full bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white font-extrabold py-3.5 rounded-2xl shadow-lg shadow-blue-600/25 transition-all mt-2 cursor-pointer"
            >
              {t('btnAddProduct', 'Mahsulotni Saqlash')}
            </button>
          </form>
        )}

        {/* 4. ORDER FORM */}
        {type === 'order' && (
          <form onSubmit={handleOrderSubmit} className="space-y-4 text-xs font-sans">
            <div>
              <label className="block font-bold text-slate-700 mb-1">{t('colOrderProduct', 'Buyurtma tovari')} *</label>
              <input
                type="text"
                required
                placeholder="Masalan: Yangi partiya tovarlari"
                value={orderProduct}
                onChange={(e) => setOrderProduct(e.target.value)}
                className="w-full p-3 bg-slate-50 border border-slate-200 rounded-2xl font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-purple-500/20"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-bold text-slate-700 mb-1">{t('colOrderSupplier', 'Yetkazib beruvchi')} *</label>
                <input
                  type="text"
                  required
                  placeholder="Distribyutor nomi..."
                  value={orderSupplier}
                  onChange={(e) => setOrderSupplier(e.target.value)}
                  className="w-full p-3 bg-slate-50 border border-slate-200 rounded-2xl font-semibold text-slate-900 focus:outline-none"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">{t('colOrderQty', 'Miqdori')}</label>
                <input
                  type="text"
                  placeholder={t('orderQtyPlaceholder', '50 dona / 10 qop')}
                  value={orderQty}
                  onChange={(e) => setOrderQty(e.target.value)}
                  className="w-full p-3 bg-slate-50 border border-slate-200 rounded-2xl font-semibold text-slate-900 focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-bold text-slate-700 mb-1">{t('colOrderTotal', 'Jami summa (so‘m)')}</label>
                <input
                  type="number"
                  placeholder="750000"
                  value={orderTotal}
                  onChange={(e) => setOrderTotal(e.target.value)}
                  className="w-full p-3 bg-slate-50 border border-slate-200 rounded-2xl font-bold text-slate-900 focus:outline-none"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Yetib kelish sanasi</label>
                <input
                  type="date"
                  value={orderArrivalDate}
                  onChange={(e) => setOrderArrivalDate(e.target.value)}
                  className="w-full p-3 bg-slate-50 border border-slate-200 rounded-2xl font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-purple-500/20"
                />
              </div>
            </div>

            <button
              type="submit"
              className="w-full bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 text-white font-extrabold py-3.5 rounded-2xl shadow-lg shadow-purple-600/25 transition-all mt-2 cursor-pointer"
            >
              {t('btnAddOrder', 'Buyurtmani Tasdiqlash')}
            </button>
          </form>
        )}
      </div>
    </div>
    </ModalPortal>
  );
};
