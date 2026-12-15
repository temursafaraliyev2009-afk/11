// src/components/QuickActionModal.jsx
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { ModalPortal } from './ModalPortal';
import {
  X,
  ShoppingCart,
  UserPlus,
  Package,
  ShoppingBag,
  Banknote,
  CreditCard,
  ArrowLeftRight,
  Minus,
  Plus,
  AlertCircle,
  Gift,
  Scale,
  Search
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { useLanguage } from '../context/LanguageContext';
import { useToast } from '../context/ToastContext';
import { ORDER_STATUS } from '../utils/orderStatusUtils';
import { useAuth } from '../context/AuthContext';
import { StoreIcon } from './StoreIcon';
import { CategoryCombobox } from './CategoryCombobox';
import { resolvePromotionsForPaidItems } from '../utils/promotionUtils';
import {
  calculateProductDiscountPricing,
  formatProductNameWithDiscount
} from '../utils/discountUtils';
import {
  isKgProductForGramSale,
  isGramUnit,
  isGramUnitProduct,
  resolveProductUnitWeightGrams,
  parseGramWeightInput,
  parseGramUnitWeightInput,
  getMaxGramsForKgStock,
  getMaxGramsForGramUnitStock,
  gramsToKg,
  gramsToGramUnitDona,
  roundStockQty,
  calculateWeightedProductPricing,
  calculateGramUnitProductPricing,
  formatProductStockDisplay,
  formatSaleItemQtyDisplay,
  formatGramUnitDualQty,
  formatDecimalCommaUZ
} from '../utils/weightUtils';
import {
  getDefaultStockThresholds,
  validateStockThresholds
} from '../utils/stockThresholdUtils';
import {
  createEmptySlots,
  applyPromotionsToSlots,
  expandInitialProductToSlots,
  setSlotProductSelection,
  updateSlotQuantity,
  getMaxAllowedQtyForSlot,
  calculateSlotsSummary,
  validateAndBuildQuickSale
} from '../utils/quickSaleUtils';

export const QuickActionModal = ({ type, isOpen, onClose }) => {
  const { user } = useAuth();
  const { products, promotions = [], storeCategories = [], addStoreCategory, deleteStoreCategory, addSale, addDebt, addProduct, addOrder, storeConfig, employees, currentStore, currentUserName, isDebtsAllowed, isItemPendingDelete } = useStore();
  const { t } = useLanguage();
  const { notifySuccess, notifyError } = useToast();

  const sellerName = user?.displayName || user?.firstName || (user?.email ? user.email.split('@')[0] : '') || currentUserName || 'Foydalanuvchi';

  // State for Sale
  const [selectedProduct, setSelectedProduct] = useState('');
  const [productSearchQuery, setProductSearchQuery] = useState('');
  const [isProductSearchOpen, setIsProductSearchOpen] = useState(false);
  const productSearchRef = useRef(null);
  const [saleQty, setSaleQty] = useState(1);
  const [isSlotsExpanded, setIsSlotsExpanded] = useState(false);
  const [slots, setSlots] = useState(() => createEmptySlots());
  const [paymentType, setPaymentType] = useState('Naqd');
  const [agreedTotalInput, setAgreedTotalInput] = useState('');
  const [saleError, setSaleError] = useState('');
  const [isSubmittingSale, setIsSubmittingSale] = useState(false);

  // Modal har safar "Tezkor savdo" rejimida ochilganda boshlang'ich holatga qaytariladi
  useEffect(() => {
    if (isOpen && type === 'sale') {
      setSelectedProduct('');
      setProductSearchQuery('');
      setIsProductSearchOpen(false);
      setSaleQty(1);
      setIsSlotsExpanded(false);
      setSlots(createEmptySlots());
      setPaymentType('Naqd');
      setAgreedTotalInput('');
      setSaleError('');
      setIsSubmittingSale(false);
    }
  }, [isOpen, type]);

  useEffect(() => {
    if (!isProductSearchOpen) return;
    const handleOutside = (e) => {
      if (productSearchRef.current && !productSearchRef.current.contains(e.target)) {
        setIsProductSearchOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [isProductSearchOpen]);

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

  const storeType = currentStore?.type || storeConfig?.id || 'food';
  const productMap = useMemo(() => new Map((products || []).map(p => [p.id, p])), [products]);
  const slotsSummary = useMemo(
    () => calculateSlotsSummary(slots, products, activePromotions, storeType),
    [slots, products, activePromotions, storeType]
  );

  // Bonus aksiyalar o'zgarganda faol 30 ta slotdagi bonus slotlarni jonli qayta hisoblash
  useEffect(() => {
    if (!isOpen || type !== 'sale' || !isSlotsExpanded) return;
    setSlots((prev) => {
      const next = applyPromotionsToSlots(prev, products, activePromotions, storeType).slots;
      return JSON.stringify(prev) === JSON.stringify(next) ? prev : next;
    });
  }, [activePromotions, isOpen, type, isSlotsExpanded, products, storeType]);

  // State for Debt
  const [debtName, setDebtName] = useState('');
  const [debtPhone, setDebtPhone] = useState('');
  const [debtAmount, setDebtAmount] = useState('');
  const [debtNote, setDebtNote] = useState('');
  const [dueDate, setDueDate] = useState('');

  // State for Product
  const [prodName, setProdName] = useState('');
  const [prodCategory, setProdCategory] = useState((storeCategories[0] || storeConfig.categories[0]) || '');
  const [prodUnit, setProdUnit] = useState(storeConfig.units[0] || 'dona');
  const [prodPrice, setProdPrice] = useState('');
  const [prodCost, setProdCost] = useState('');
  const [prodStock, setProdStock] = useState('');
  const [prodLowThreshold, setProdLowThreshold] = useState(() => String(getDefaultStockThresholds(storeType).low));
  const [prodSuffThreshold, setProdSuffThreshold] = useState(() => String(getDefaultStockThresholds(storeType).sufficient));
  const [prodThreshError, setProdThreshError] = useState('');
  const [prodUnitWeightGrams, setProdUnitWeightGrams] = useState('1000');
  const [prodUnitWeightError, setProdUnitWeightError] = useState('');

  useEffect(() => {
    if (isOpen && type === 'product') {
      const defaults = getDefaultStockThresholds(storeType);
      setProdName('');
      setProdCategory((storeCategories[0] || storeConfig.categories[0]) || '');
      setProdUnit(storeConfig.units[0] || 'dona');
      setProdPrice('');
      setProdCost('');
      setProdStock('');
      setProdLowThreshold(String(defaults.low));
      setProdSuffThreshold(String(defaults.sufficient));
      setProdThreshError('');
      setProdUnitWeightGrams('1000');
      setProdUnitWeightError('');
    }
  }, [isOpen, type, storeType, storeConfig]);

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

  const currentProdObj = selectedProduct ? (productMap.get(selectedProduct) || null) : null;
  const currentProdPricing = currentProdObj ? calculateProductDiscountPricing(currentProdObj) : null;
  const currentIsWeighted = Boolean(currentProdObj && isKgProductForGramSale(currentProdObj, storeType));
  const currentIsGramUnit = Boolean(currentProdObj && !currentIsWeighted && isGramUnitProduct(currentProdObj));
  const currentUsesGramInput = currentIsWeighted || currentIsGramUnit;
  const currentUnitWeightGrams = currentIsGramUnit ? resolveProductUnitWeightGrams(currentProdObj) : null;
  const currentProdStock = currentProdObj ? Math.max(0, Math.floor(Number(currentProdObj.stock) || 0)) : 0;
  const currentMaxGrams = currentIsWeighted
    ? getMaxGramsForKgStock(currentProdObj?.stock)
    : currentIsGramUnit
      ? getMaxGramsForGramUnitStock(currentProdObj, currentUnitWeightGrams)
      : 0;

  const singleProductPromoPreview = useMemo(() => {
    if (!isOpen || type !== 'sale' || isSlotsExpanded || !currentProdObj) {
      return { bonusItems: [], warnings: [] };
    }
    if (activePromotions.length === 0) {
      return { bonusItems: [], warnings: [] };
    }
    let cleanQty = 0;
    if (currentIsWeighted) {
      const gCheck = parseGramWeightInput(saleQty);
      if (!gCheck.ok) return { bonusItems: [], warnings: [] };
      cleanQty = gramsToKg(gCheck.grams);
    } else if (currentIsGramUnit) {
      const gCheck = parseGramWeightInput(saleQty);
      if (!gCheck.ok) return { bonusItems: [], warnings: [] };
      cleanQty = gramsToGramUnitDona(gCheck.grams, currentUnitWeightGrams);
    } else {
      cleanQty = Math.max(0, Math.floor(Number(saleQty) || 0));
    }
    if (cleanQty <= 0) {
      return { bonusItems: [], warnings: [] };
    }
    const res = resolvePromotionsForPaidItems({
      paidEntries: [{
        slotNumber: 1,
        productId: currentProdObj.id,
        qty: cleanQty,
        ...(currentIsWeighted ? { isWeighted: true } : {}),
        ...(currentIsGramUnit ? { isGramUnitSale: true, unitWeightGrams: currentUnitWeightGrams } : {})
      }],
      promotions: activePromotions,
      products
    });
    return {
      bonusItems: (res.bonusAwards || []).map((a) => ({
        promoId: a.promoId,
        bonusProductId: a.bonusProductId,
        productName: a.bonusProductName,
        qty: a.bonusQty,
        unit: a.bonusProductUnit || 'dona',
        promoType: a.promoType,
        promoLabel: a.promoLabel
      })),
      warnings: res.warnings || []
    };
  }, [isOpen, type, isSlotsExpanded, currentProdObj, currentIsWeighted, currentIsGramUnit, currentUnitWeightGrams, saleQty, activePromotions, products]);

  const singleProductMatchedPromos = useMemo(() => {
    if (!isOpen || type !== 'sale' || isSlotsExpanded || !currentProdObj || activePromotions.length === 0) {
      return [];
    }
    return activePromotions.filter((pr) => pr.mainProductId === currentProdObj.id);
  }, [isOpen, type, isSlotsExpanded, currentProdObj, activePromotions]);

  const searchedSaleProducts = useMemo(() => {
    const q = String(productSearchQuery || '').trim().toLowerCase();
    const list = products || [];
    if (!q) return list;
    return list.filter((p) => {
      const nameMatch = String(p?.name || '').toLowerCase().includes(q);
      const barcodeMatch = String(p?.barcode || '').toLowerCase().includes(q);
      const catMatch = String(p?.category || '').toLowerCase().includes(q);
      return nameMatch || barcodeMatch || catMatch;
    });
  }, [products, productSearchQuery]);

  const formatQuickSaleProductLine = (p) => {
    if (!p) return '';
    const pPricing = calculateProductDiscountPricing(p);
    const nameStr = formatProductNameWithDiscount(p.name, pPricing.discountPercent);
    const priceStr = `${pPricing.discountedPrice.toLocaleString()} ${t('sum', 'so‘m')}`;
    if (isKgProductForGramSale(p, storeType)) {
      return `${nameStr} — ${priceStr} / kg`;
    }
    if (isGramUnitProduct(p)) {
      const weightNum = resolveProductUnitWeightGrams(p);
      const weightLabel = Number.isInteger(weightNum) ? String(weightNum) : formatDecimalCommaUZ(weightNum, 3);
      return `${nameStr} — ${priceStr} / ${weightLabel} g`;
    }
    return `${nameStr} — ${priceStr}`;
  };

  const activeBonusItems = isSlotsExpanded
    ? (slotsSummary.bonusItems || [])
    : (singleProductPromoPreview.bonusItems || []);
  const activePromoWarnings = isSlotsExpanded
    ? (slotsSummary.warnings || [])
    : (singleProductPromoPreview.warnings || []);

  if (!isOpen || !type || (type === 'debt' && !isDebtsAllowed)) return null;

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
    if (p && (isKgProductForGramSale(p, storeType) || isGramUnitProduct(p))) {
      setSaleQty('');
      return;
    }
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
    if (currentUsesGramInput) {
      const cleanStr = String(rawVal).trim();
      if (!/^\d+$/.test(cleanStr)) return;
      const parsedGrams = Number(cleanStr);
      if (parsedGrams > currentMaxGrams) {
        setSaleError(
          currentIsWeighted
            ? `"${currentProdObj.name}" uchun omborda maksimal ${currentMaxGrams} gramm (${roundStockQty(currentProdObj.stock)} kg) qoldiq mavjud.`
            : `"${currentProdObj.name}" uchun omborda maksimal ${formatDecimalCommaUZ(currentMaxGrams, 0)} gramm (${formatProductStockDisplay(currentProdObj)}) qoldiq mavjud.`
        );
        setSaleQty(currentMaxGrams);
        return;
      }
      setSaleQty(parsedGrams);
      return;
    }
    const parsed = Math.floor(Number(rawVal));
    if (!Number.isFinite(parsed)) return;
    const clamped = Math.max(0, Math.min(parsed, currentProdStock));
    setSaleQty(clamped);
  };

  const handleExpandSlots = () => {
    if (!selectedProduct || !currentProdObj) return;
    const expanded = expandInitialProductToSlots(selectedProduct, saleQty, products, activePromotions, storeType);
    if (!expanded) {
      setSaleError('Tanlangan mahsulot uchun omborda qoldiq mavjud emas.');
      return;
    }
    setSaleError('');
    setProductSearchQuery('');
    setIsProductSearchOpen(false);
    setSlots(expanded);
    setIsSlotsExpanded(true);
  };

  const handleSlotProductChange = (slotIdx, newProductId) => {
    setSaleError('');
    setSlots(prev => setSlotProductSelection(prev, slotIdx, newProductId, products, activePromotions, storeType));
  };

  const handleSlotQtyChange = (slotIdx, nextQty) => {
    setSaleError('');
    const target = slots[slotIdx];
    const prod = target?.productId ? productMap.get(target.productId) : null;
    if (prod && (isKgProductForGramSale(prod, storeType) || isGramUnitProduct(prod)) && nextQty !== '') {
      const cleanStr = String(nextQty).trim();
      if (!/^\d+$/.test(cleanStr)) return;
      const slotMaxGrams = getMaxAllowedQtyForSlot(slots, slotIdx, prod.id, products, storeType);
      if (Number(cleanStr) > slotMaxGrams) {
        setSaleError(`"${prod.name}" bo‘yicha ruxsat etilgan maksimal og‘irlik: ${slotMaxGrams} gramm.`);
      }
    }
    setSlots(prev => updateSlotQuantity(prev, slotIdx, nextQty, products, activePromotions, storeType));
  };

  const handleSlotQtyDelta = (slotIdx, delta) => {
    setSaleError('');
    setSlots(prev => {
      const curQty = Math.max(0, Math.floor(Number(prev[slotIdx]?.qty) || 0));
      return updateSlotQuantity(prev, slotIdx, Math.max(0, curQty + delta), products, activePromotions, storeType);
    });
  };

  const currentWeightCheck = currentUsesGramInput ? parseGramWeightInput(saleQty) : null;
  const currentWeightedPricing = currentIsWeighted && currentWeightCheck?.ok
    ? calculateWeightedProductPricing(currentProdObj, currentWeightCheck.grams)
    : null;
  const currentGramUnitPricing = currentIsGramUnit && currentWeightCheck?.ok
    ? calculateGramUnitProductPricing(currentProdObj, currentWeightCheck.grams, currentUnitWeightGrams)
    : null;

  const initialSaleAmount = currentIsWeighted
    ? (currentWeightedPricing ? currentWeightedPricing.finalTotal : 0)
    : currentIsGramUnit
      ? (currentGramUnitPricing ? currentGramUnitPricing.finalTotal : 0)
      : (currentProdPricing
          ? (Math.max(0, Math.floor(Number(saleQty) || 0)) * currentProdPricing.discountedPrice)
          : 0);
  const initialSaleValid = currentUsesGramInput
    ? Boolean(currentProdObj && currentWeightCheck?.ok && currentWeightCheck.grams <= currentMaxGrams)
    : Boolean(
        currentProdObj &&
        Math.floor(Number(saleQty) || 0) >= 1 &&
        Math.floor(Number(saleQty) || 0) <= currentProdStock
      );

  const autoTotalAmount = isSlotsExpanded ? slotsSummary.totalAmount : initialSaleAmount;
  const hasAgreedTotal = agreedTotalInput !== '';
  const parsedAgreedTotal = hasAgreedTotal ? Math.max(0, Math.floor(Number(agreedTotalInput))) : null;
  const displayedTotalAmount = autoTotalAmount;
  const canConfirmSale = isSlotsExpanded ? slotsSummary.canSubmit : initialSaleValid;

  const formatAgreedTotalDisplay = (digitsStr) => {
    if (digitsStr === '') return '';
    const num = Math.floor(Number(digitsStr));
    if (!Number.isFinite(num)) return '';
    return num.toLocaleString('en-US').replace(/,/g, ' ');
  };

  const handleAgreedTotalKeyDown = (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const allowedNav = ['Backspace', 'Delete', 'Tab', 'Escape', 'Enter', 'ArrowLeft', 'ArrowRight', 'Home', 'End'];
    if (allowedNav.includes(e.key)) return;
    if (!/^\d$/.test(e.key)) {
      e.preventDefault();
    }
  };

  const handleAgreedTotalChange = (e) => {
    setSaleError('');
    const digitsOnly = String(e.target.value || '').replace(/[^\d]/g, '');
    setAgreedTotalInput(digitsOnly);
  };

  const handleSaleSubmit = async (e) => {
    e.preventDefault();
    if (isSubmittingSale) return;

    const validation = validateAndBuildQuickSale({
      isSlotsExpanded,
      selectedProduct,
      saleQty,
      slots,
      products,
      promotions: activePromotions,
      paymentType,
      sellerName,
      agreedTotal: hasAgreedTotal ? parsedAgreedTotal : undefined,
      storeType
    });

    if (!validation.ok) {
      setSaleError(validation.error || 'Savdo ma’lumotlarini tekshiring.');
      return;
    }

    setIsSubmittingSale(true);
    setSaleError('');
    try {
      const { payload } = validation;
      const res = await addSale({ ...payload, seller: sellerName }, sellerName);
      if (res?._syncStatus !== 'queued') {
        if (payload.items.length === 1) {
          const it = payload.items[0];
          notifySuccess(
            t('saleSuccessTitle', 'Savdo saqlandi!'),
            `${it.productName} (${formatSaleItemQtyDisplay(it)}) — ${payload.total.toLocaleString()} so‘m savdosi amalga oshirildi.`
          );
        } else {
          notifySuccess(
            t('saleSuccessTitle', 'Savdo saqlandi!'),
            `${payload.items.length} xil mahsulot (${payload.qty} dona) — ${payload.total.toLocaleString()} so‘m savdo saqlandi.`
          );
        }
      }
      onClose();
    } catch (err) {
      setSaleError(err?.message || 'Savdoni saqlashda xatolik yuz berdi.');
    } finally {
      setIsSubmittingSale(false);
    }
  };

  const handleDebtSubmit = async (e) => {
    e.preventDefault();
    if (!debtName || !debtAmount) return;
    try {
      const res = await addDebt({
        name: debtName,
        phone: debtPhone,
        amount: Number(debtAmount),
        note: debtNote,
        dueDate: dueDate || new Date(Date.now() + 7 * 86400000).toISOString().split('T')[0]
      });
      if (res?._syncStatus !== 'queued') {
        notifySuccess(t('debtSuccessTitle', 'Qarz qo‘shildi!'), `${debtName} nomiga ${Number(debtAmount).toLocaleString()} so‘m qarz ro‘yxatga olindi.`);
      }
      onClose();
    } catch (err) {
      notifyError('Xatolik', err?.message || 'Qarzni saqlashda xatolik yuz berdi.');
    }
  };

  const handleProductSubmit = async (e) => {
    e.preventDefault();
    if (!prodName || !prodPrice) return;
    const threshCheck = validateStockThresholds(prodLowThreshold, prodSuffThreshold, {
      allowDecimal: prodUnit === 'kg'
    });
    if (!threshCheck.ok) {
      setProdThreshError(threshCheck.error);
      notifyError('Miqdor hisobi xatosi', threshCheck.error);
      return;
    }
    let resolvedUnitWeightGrams;
    if (isGramUnit(prodUnit)) {
      const unitWeightCheck = parseGramUnitWeightInput(prodUnitWeightGrams);
      if (!unitWeightCheck.ok) {
        setProdUnitWeightError(unitWeightCheck.error);
        notifyError('Og‘irlik xatosi', unitWeightCheck.error);
        return;
      }
      resolvedUnitWeightGrams = unitWeightCheck.grams;
    }
    setProdUnitWeightError('');
    setProdThreshError('');
    try {
      const parsedStock = prodStock === '' || prodStock === undefined ? 1 : Number(prodStock);
      const resolvedCat = addStoreCategory ? addStoreCategory(prodCategory) : prodCategory;
      const res = await addProduct({
        name: prodName,
        category: resolvedCat || prodCategory,
        unit: prodUnit,
        ...(isGramUnit(prodUnit) ? { unitWeightGrams: resolvedUnitWeightGrams } : {}),
        price: Number(prodPrice),
        costPrice: Number(prodCost) || Math.round(Number(prodPrice) * 0.75),
        stock: parsedStock,
        lowStockThreshold: threshCheck.low,
        sufficientStockThreshold: threshCheck.sufficient,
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
      if (res?._syncStatus !== 'queued') {
        notifySuccess(t('prodSuccessTitle', 'Mahsulot qo‘shildi!'), `"${prodName}" omborga muvaffaqiyatli kiritildi.`);
      }
      onClose();
    } catch (err) {
      notifyError('Xatolik', err?.message || 'Mahsulotni saqlashda xatolik yuz berdi.');
    }
  };

  const handleOrderSubmit = async (e) => {
    e.preventDefault();
    if (!orderProduct || !orderSupplier) return;
    try {
      const res = await addOrder({
        product: orderProduct,
        supplier: orderSupplier,
        customerName: orderSupplier,
        qty: orderQty || '10 dona',
        total: Number(orderTotal) || 0,
        expectedArrivalDate: orderArrivalDate,
        status: ORDER_STATUS.ON_THE_WAY
      });
      if (res?._syncStatus !== 'queued') {
        notifySuccess(t('orderSuccessTitle', 'Buyurtma saqlandi!'), `"${orderProduct}" uchun buyurtma ro‘yxatga olindi.`);
      }
      onClose();
    } catch (err) {
      notifyError('Xatolik', err?.message || 'Buyurtmani saqlashda xatolik yuz berdi.');
    }
  };

  const isSaleExpanded = type === 'sale' && isSlotsExpanded;

  return (
    <ModalPortal>
    <div className="fixed inset-0 z-[99999] bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-4 max-sm:p-2 font-sans select-none animate-in fade-in duration-150">
      <div className={`bg-white rounded-3xl max-sm:rounded-2xl p-6 sm:p-7 max-sm:p-3.5 w-full ${isSaleExpanded ? 'max-w-2xl flex flex-col' : 'max-w-lg overflow-y-auto'} shadow-2xl border border-slate-100 space-y-5 max-sm:space-y-3 max-h-[90vh] max-sm:max-h-[92dvh]`}>
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-100 pb-3.5 max-sm:pb-2.5 shrink-0">
          <div className="flex items-center space-x-3 max-sm:space-x-2">
            {type === 'sale' && (
              <div className="w-10 h-10 max-sm:w-8 max-sm:h-8 rounded-2xl max-sm:rounded-xl bg-emerald-500 text-white flex items-center justify-center shadow-md shadow-emerald-500/20">
                <ShoppingCart className="w-5 h-5 max-sm:w-4 max-sm:h-4" />
              </div>
            )}
            {type === 'debt' && (
              <div className="w-10 h-10 max-sm:w-8 max-sm:h-8 rounded-2xl max-sm:rounded-xl bg-amber-500 text-white flex items-center justify-center shadow-md shadow-amber-500/20">
                <UserPlus className="w-5 h-5 max-sm:w-4 max-sm:h-4" />
              </div>
            )}
            {type === 'product' && (
              <div className="w-10 h-10 max-sm:w-8 max-sm:h-8 rounded-2xl max-sm:rounded-xl bg-blue-600 text-white flex items-center justify-center shadow-md shadow-blue-600/20">
                <Package className="w-5 h-5 max-sm:w-4 max-sm:h-4" />
              </div>
            )}
            {type === 'order' && (
              <div className="w-10 h-10 max-sm:w-8 max-sm:h-8 rounded-2xl max-sm:rounded-xl bg-purple-600 text-white flex items-center justify-center shadow-md shadow-purple-600/20">
                <ShoppingBag className="w-5 h-5 max-sm:w-4 max-sm:h-4" />
              </div>
            )}

            <div>
              <h3 className="font-black text-slate-900 text-base max-sm:text-sm">
                {type === 'sale' && t('newSaleAction', 'Yangi Savdo Qilish')}
                {type === 'debt' && t('addDebtAction', 'Yangi Qarz Kiritish')}
                {type === 'product' && t('addProductAction', 'Mahsulot Qo‘shish')}
                {type === 'order' && t('btnAddOrder', 'Yetkazib Beruvchiga Buyurtma')}
              </h3>
              <p className="text-xs max-sm:text-[11px] text-slate-400 mt-0.5 flex items-center gap-1">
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
          <form onSubmit={handleSaleSubmit} className={`space-y-4 max-sm:space-y-2.5 text-xs font-sans ${isSaleExpanded ? 'flex flex-col min-h-0 flex-1' : ''}`}>
            {!isSlotsExpanded ? (
              <>
                <div className="space-y-1.5" ref={productSearchRef}>
                  <label className="block font-bold text-slate-700">{t('colProduct', 'Mahsulot')} *</label>
                  {/* Qidiruv maydoni */}
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      data-testid="pos-product-search-input"
                      placeholder="Mahsulot nomi bo‘yicha qidirish..."
                      value={productSearchQuery}
                      onFocus={() => setIsProductSearchOpen(true)}
                      onChange={(e) => {
                        setProductSearchQuery(e.target.value);
                        setIsProductSearchOpen(true);
                      }}
                      className="w-full pl-8 pr-8 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/25 focus:border-blue-500"
                    />
                    {productSearchQuery && (
                      <button
                        type="button"
                        aria-label="Qidiruvni tozalash"
                        onClick={() => {
                          setProductSearchQuery('');
                          setIsProductSearchOpen(false);
                        }}
                        className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded-lg text-slate-400 hover:text-slate-600 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}

                    {/* Jonli qidiruv natijalari */}
                    {isProductSearchOpen && productSearchQuery.trim().length > 0 && (
                      <div
                        data-testid="pos-product-search-results"
                        className="absolute left-0 right-0 top-full mt-1.5 z-40 bg-white border border-slate-200 rounded-2xl shadow-xl max-h-48 overflow-y-auto p-1.5 space-y-1"
                      >
                        {searchedSaleProducts.length === 0 ? (
                          <div className="py-3 px-2 text-center text-[11px] font-semibold text-slate-400">
                            Mos mahsulot topilmadi
                          </div>
                        ) : (
                          searchedSaleProducts.map((p) => {
                            const outOfStock = (Number(p.stock) || 0) <= 0;
                            const isCur = selectedProduct === p.id;
                            const hasPromo = activePromotions.some((pr) => pr.mainProductId === p.id);
                            return (
                              <button
                                key={p.id}
                                type="button"
                                disabled={outOfStock}
                                onClick={() => {
                                  handleInitialProductChange(p.id);
                                  setProductSearchQuery('');
                                  setIsProductSearchOpen(false);
                                }}
                                className={`w-full text-left px-2.5 py-2 rounded-xl text-xs flex items-center justify-between gap-2 transition-colors ${
                                  outOfStock
                                    ? 'opacity-45 cursor-not-allowed text-slate-400'
                                    : isCur
                                      ? 'bg-blue-50 text-blue-700 font-bold cursor-pointer'
                                      : 'hover:bg-slate-50 text-slate-800 cursor-pointer'
                                }`}
                              >
                                <span className="font-bold truncate">{formatQuickSaleProductLine(p)}</span>
                                <span className="flex items-center gap-1 shrink-0">
                                  {hasPromo && (
                                    <span className="px-1.5 py-0.5 rounded-md bg-emerald-100 text-emerald-700 text-[10px] font-black">
                                      Aksiya
                                    </span>
                                  )}
                                  {outOfStock && (
                                    <span className="px-1.5 py-0.5 rounded-md bg-rose-100 text-rose-700 text-[10px] font-bold">
                                      Tugagan
                                    </span>
                                  )}
                                </span>
                              </button>
                            );
                          })
                        )}
                      </div>
                    )}
                  </div>

                  <div className="flex items-stretch gap-2">
                    <select
                      value={selectedProduct}
                      onChange={(e) => handleInitialProductChange(e.target.value)}
                      className="flex-1 min-w-0 p-3 max-sm:p-2.5 bg-slate-50 border border-slate-200 rounded-2xl max-sm:rounded-xl font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30 cursor-pointer"
                    >
                      <option value="">Mahsulotni tanlang...</option>
                      {products.map(p => (
                        <option key={p.id} value={p.id} disabled={(Number(p.stock) || 0) <= 0}>
                          {formatQuickSaleProductLine(p)}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={handleExpandSlots}
                      disabled={!selectedProduct}
                      aria-label="Ko‘p mahsulotli 30 ta slotni ochish"
                      className={`shrink-0 w-12 max-sm:w-10 rounded-2xl max-sm:rounded-xl border font-black text-lg flex items-center justify-center transition-all ${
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
                    {currentIsWeighted
                      ? 'Og‘irlik (gramm) *'
                      : currentIsGramUnit
                        ? 'Mahsulot og‘irligi (gramm) *'
                        : `${t('colStock', 'Qoldiq miqdori')} (${currentProdObj?.unit || t('unitPiece', 'dona')})`}
                  </label>
                  <div className="relative flex items-center">
                    <input
                      type="number"
                      min={currentUsesGramInput ? 1 : 0}
                      step="1"
                      max={currentUsesGramInput ? (currentMaxGrams || undefined) : (currentProdStock || undefined)}
                      disabled={!selectedProduct}
                      placeholder={currentUsesGramInput ? 'Masalan: 700' : undefined}
                      data-testid={currentUsesGramInput ? 'pos-initial-weight-input' : 'pos-initial-qty-input'}
                      value={selectedProduct ? saleQty : (currentUsesGramInput ? '' : 1)}
                      onKeyDown={blockInvalidQtyKey}
                      onChange={(e) => handleInitialQtyChange(e.target.value)}
                      onBlur={() => {
                        if (!currentUsesGramInput && selectedProduct && saleQty === '') setSaleQty(0);
                      }}
                      className={`w-full p-3 ${currentUsesGramInput ? 'pr-16' : ''} bg-slate-50 border border-slate-200 rounded-2xl font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30 ${
                        !selectedProduct ? 'opacity-50 cursor-not-allowed' : ''
                      }`}
                    />
                    {currentUsesGramInput && (
                      <span
                        data-testid="pos-initial-weight-unit"
                        className="pointer-events-none absolute right-3.5 text-xs font-extrabold text-slate-500"
                      >
                        gramm
                      </span>
                    )}
                  </div>
                  {currentProdObj && currentProdPricing && (
                    <div className="flex items-center justify-between text-[11px] text-slate-500 mt-1.5 px-1 gap-2 flex-wrap">
                      {currentIsGramUnit ? (
                        <div className="flex items-center justify-between w-full gap-2 flex-wrap">
                          <span data-testid="pos-initial-gram-price-line" className="font-bold text-slate-800">
                            {formatQuickSaleProductLine(currentProdObj)}
                          </span>
                          {currentProdPricing.hasDiscount && (
                            <span data-testid="pos-initial-original-price" className="text-[10px] text-slate-400 line-through font-medium">
                              {currentProdPricing.originalPrice.toLocaleString()} {t('sum', 'so‘m')}
                            </span>
                          )}
                        </div>
                      ) : currentIsWeighted ? (
                        <div className="flex items-center justify-between w-full gap-2 flex-wrap">
                          <span data-testid="pos-initial-kg-price-line" className="font-bold text-slate-800">
                            {formatQuickSaleProductLine(currentProdObj)}
                          </span>
                          {currentProdPricing.hasDiscount && (
                            <span data-testid="pos-initial-original-price" className="text-[10px] text-slate-400 line-through font-medium">
                              {currentProdPricing.originalPrice.toLocaleString()} {t('sum', 'so‘m')}
                            </span>
                          )}
                        </div>
                      ) : currentProdPricing.hasDiscount ? (
                        <>
                          <span data-testid="pos-initial-discount-name" className="font-extrabold text-rose-600">
                            {formatProductNameWithDiscount(currentProdObj.name, currentProdPricing.discountPercent)}
                          </span>
                          <span className="inline-flex items-baseline gap-1.5">
                            <strong data-testid="pos-initial-discounted-price" className="text-slate-900 text-xs font-black">
                              {currentProdPricing.discountedPrice.toLocaleString()} {t('sum', 'so‘m')}
                            </strong>
                            <span data-testid="pos-initial-original-price" className="text-[10px] text-slate-400 line-through font-medium">
                              {currentProdPricing.originalPrice.toLocaleString()} {t('sum', 'so‘m')}
                            </span>
                          </span>
                        </>
                      ) : (
                        <span>
                          Narxi:{' '}
                          <strong className="text-slate-600">
                            {currentProdPricing.originalPrice.toLocaleString()} {t('sum', 'so‘m')}
                          </strong>
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {activePromoWarnings.length > 0 && (
                  <div
                    data-testid="promo-warnings-box"
                    className="p-2.5 rounded-2xl border border-amber-300 bg-amber-50/90 text-amber-800 text-[11px] font-bold flex items-start gap-2"
                  >
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                    <div className="space-y-0.5">
                      {activePromoWarnings.map((w, i) => (
                        <div key={i}>{typeof w === 'string' ? w : w.message}</div>
                      ))}
                    </div>
                  </div>
                )}

                {activeBonusItems.length > 0 ? (
                  <div
                    data-testid="bonus-products-section"
                    className="p-3 max-sm:p-2.5 rounded-2xl max-sm:rounded-xl border-2 border-emerald-400/80 dark:border-emerald-500/50 bg-gradient-to-br from-emerald-50 via-teal-50/70 to-white dark:from-emerald-950/60 dark:via-teal-950/40 dark:to-slate-900 shadow-xs space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="w-6 h-6 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-xs">
                          <Gift className="w-3.5 h-3.5" />
                        </span>
                        <span className="text-xs font-black text-emerald-900 dark:text-emerald-200 truncate">
                          Bonus mahsulot qo‘shildi
                        </span>
                      </div>
                      <span className="px-2 py-0.5 rounded-lg bg-emerald-600 text-white text-[10px] font-black uppercase tracking-wide shrink-0">
                        BONUS · 0 so‘m
                      </span>
                    </div>
                    <div className="space-y-1.5">
                      {activeBonusItems.map((b, i) => (
                        <div
                          key={`${b.promoId}-${b.bonusProductId}-${i}`}
                          className="flex items-center justify-between gap-2 bg-white/95 dark:bg-slate-900/80 px-2.5 py-2 rounded-xl border border-emerald-200 dark:border-emerald-600/40"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-extrabold text-slate-900 leading-snug break-words">
                              {b.productName}
                            </div>
                            <div className="text-[10px] font-bold text-emerald-700 dark:text-emerald-300 mt-0.5">
                              Aksiya ({b.promoLabel || b.promoType}) · Bepul bonus
                            </div>
                          </div>
                          <span className="px-2 py-1 rounded-lg bg-emerald-100 dark:bg-emerald-500/20 text-emerald-800 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-500/40 text-[11px] font-black shrink-0 tabular-nums">
                            +{formatSaleItemQtyDisplay(b)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : singleProductMatchedPromos.length > 0 && (
                  <div
                    data-testid="promo-hint-banner"
                    className="p-2.5 rounded-2xl max-sm:rounded-xl border border-emerald-300/80 dark:border-emerald-500/40 bg-emerald-50/70 dark:bg-emerald-950/35 space-y-1"
                  >
                    <div className="flex items-center gap-1.5 text-[11px] font-extrabold text-emerald-800 dark:text-emerald-300">
                      <Gift className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      <span>Aksiyali mahsulot — bonus sharti</span>
                    </div>
                    {singleProductMatchedPromos.slice(0, 2).map((pr) => {
                      const bonusProd = productMap.get(pr.bonusProductId);
                      return (
                        <div key={pr.id} className="text-[11px] font-semibold text-slate-700 dark:text-slate-200 flex items-center justify-between gap-2 flex-wrap">
                          <span>
                            {pr.mainQty} {currentProdObj?.unit || 'dona'} olganda:{' '}
                            <strong className="text-emerald-700 dark:text-emerald-300">
                              +{pr.bonusQty} {bonusProd?.unit || 'dona'} {bonusProd?.name || 'Bonus mahsulot'}
                            </strong>
                          </span>
                          <span className="px-1.5 py-0.5 rounded-md bg-emerald-600 text-white text-[10px] font-black shrink-0">
                            Bonus ({pr.promoType})
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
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

                {/* 30 talik slotlar ustida doim ko'rinadigan qidiruv maydoni */}
                <div className="relative shrink-0" ref={productSearchRef}>
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    data-testid="pos-slots-search-input"
                    placeholder="Mahsulot nomi bo‘yicha qidirish..."
                    value={productSearchQuery}
                    onFocus={() => setIsProductSearchOpen(true)}
                    onChange={(e) => {
                      setProductSearchQuery(e.target.value);
                      setIsProductSearchOpen(true);
                    }}
                    className="w-full pl-8 pr-8 py-2 max-sm:py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/25 focus:border-blue-500"
                  />
                  {productSearchQuery && (
                    <button
                      type="button"
                      aria-label="Qidiruvni tozalash"
                      onClick={() => {
                        setProductSearchQuery('');
                        setIsProductSearchOpen(false);
                      }}
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded-lg text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}

                  {isProductSearchOpen && productSearchQuery.trim().length > 0 && (
                    <div
                      data-testid="pos-slots-search-results"
                      className="absolute left-0 right-0 top-full mt-1.5 z-40 bg-white border border-slate-200 rounded-2xl shadow-xl max-h-48 overflow-y-auto p-1.5 space-y-1"
                    >
                      {searchedSaleProducts.length === 0 ? (
                        <div className="py-3 px-2 text-center text-[11px] font-semibold text-slate-400">
                          Mos mahsulot topilmadi
                        </div>
                      ) : (
                        searchedSaleProducts.map((p) => {
                          const outOfStock = (Number(p.stock) || 0) <= 0;
                          const hasPromo = activePromotions.some((pr) => pr.mainProductId === p.id);
                          return (
                            <button
                              key={p.id}
                              type="button"
                              disabled={outOfStock}
                              onClick={() => {
                                const emptyIdx = slots.findIndex((s) => !s.productId && !s.isBonus);
                                if (emptyIdx === -1) {
                                  setSaleError('Barcha 30 ta slot band. Yangi mahsulot qo‘shish uchun biror slotni tozalang.');
                                  setIsProductSearchOpen(false);
                                  return;
                                }
                                handleSlotProductChange(emptyIdx, p.id);
                                setProductSearchQuery('');
                                setIsProductSearchOpen(false);
                                setTimeout(() => {
                                  document.querySelector(`[data-slot-number="${emptyIdx + 1}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
                                }, 40);
                              }}
                              className={`w-full text-left px-2.5 py-2 rounded-xl text-xs flex items-center justify-between gap-2 transition-colors ${
                                outOfStock
                                  ? 'opacity-45 cursor-not-allowed text-slate-400'
                                  : 'hover:bg-blue-50/70 dark:hover:bg-blue-950/40 text-slate-800 cursor-pointer'
                              }`}
                            >
                              <span className="font-bold truncate">{formatQuickSaleProductLine(p)}</span>
                              <span className="flex items-center gap-1 shrink-0">
                                {hasPromo && (
                                  <span className="text-[10px] font-black px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300">
                                    Aksiya
                                  </span>
                                )}
                                {outOfStock && (
                                  <span className="text-[10px] font-bold text-rose-500">Tugagan</span>
                                )}
                              </span>
                            </button>
                          );
                        })
                      )}
                    </div>
                  )}
                </div>

                <div
                  data-testid="pos-slots-grid"
                  className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-[290px] sm:max-h-[320px] overflow-y-auto overflow-x-hidden pr-1 py-0.5"
                >
                  {slots.map((slot, idx) => {
                    const isBonusSlot = slot.isBonus === true;
                    const isPromoMainSlot = !isBonusSlot && slot.isPromoMain === true;
                    const isSlotActive = Boolean(slot.productId);
                    const slotProd = isSlotActive ? productMap.get(slot.productId) : null;
                    const slotPricing = slotProd && !isBonusSlot ? calculateProductDiscountPricing(slotProd) : null;
                    const isSlotWeighted = Boolean(slotProd && !isBonusSlot && isKgProductForGramSale(slotProd, storeType));
                    const isSlotGramUnit = Boolean(slotProd && !isBonusSlot && !isSlotWeighted && isGramUnitProduct(slotProd));
                    const isSlotGramInput = isSlotWeighted || isSlotGramUnit;
                    const slotMax = isSlotActive && !isBonusSlot ? getMaxAllowedQtyForSlot(slots, idx, slot.productId, products, storeType) : 0;
                    const currentSlotQty = isSlotActive ? Math.max(0, Math.floor(Number(slot.qty) || 0)) : 0;
                    const slotWeightedPricing = isSlotWeighted ? calculateWeightedProductPricing(slotProd, slot.qty) : null;
                    const slotGramUnitPricing = isSlotGramUnit ? calculateGramUnitProductPricing(slotProd, slot.qty) : null;
                    const lineTotal = isBonusSlot
                      ? 0
                      : isSlotWeighted
                        ? (slotWeightedPricing?.finalTotal || 0)
                        : isSlotGramUnit
                          ? (slotGramUnitPricing?.finalTotal || 0)
                          : (slotPricing ? currentSlotQty * slotPricing.discountedPrice : 0);
                    const originalLineTotal = isBonusSlot
                      ? 0
                      : isSlotWeighted
                        ? (slotWeightedPricing?.originalWeightTotal || 0)
                        : isSlotGramUnit
                          ? (slotGramUnitPricing?.originalWeightTotal || 0)
                          : (slotPricing ? currentSlotQty * slotPricing.originalPrice : 0);

                    const cardColorClass = isBonusSlot
                      ? 'bg-emerald-50/90 dark:bg-emerald-950/35 border-emerald-400 ring-1 ring-emerald-400/40 shadow-sm opacity-100'
                      : isPromoMainSlot
                        ? 'bg-rose-50/75 dark:bg-rose-950/30 border-rose-500 ring-1 ring-rose-500/35 shadow-sm opacity-100'
                        : isSlotActive
                          ? 'bg-white dark:bg-[#152037] border-blue-500/70 dark:border-blue-400/70 ring-1 ring-blue-500/20 shadow-sm opacity-100'
                          : 'bg-slate-50/70 dark:bg-[#0B1325]/80 border-slate-200/70 dark:border-slate-800/80 opacity-60';

                    const badgeColorClass = isBonusSlot
                      ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                      : isPromoMainSlot
                        ? 'bg-rose-100 text-rose-700 border-rose-300'
                        : isSlotActive
                          ? 'bg-blue-50 text-blue-700 border-blue-200/80 dark:bg-blue-500/20 dark:text-blue-300 dark:border-blue-500/40'
                          : 'bg-slate-100 text-slate-400 border-slate-200/70 dark:bg-slate-800/70 dark:text-slate-500 dark:border-slate-700/60';

                    return (
                      <div
                        key={slot.slotNumber}
                        data-slot-number={slot.slotNumber}
                        data-slot-role={isBonusSlot ? 'bonus' : isPromoMainSlot ? 'main' : 'standard'}
                        className={`min-w-0 rounded-2xl p-3 border transition-all flex flex-col justify-between gap-2 ${cardColorClass}`}
                      >
                        <div className="flex items-center justify-between gap-2 min-w-0">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className={`text-[10px] font-black px-2 py-0.5 rounded-lg border shrink-0 ${badgeColorClass}`}>
                              {slot.slotNumber}-slot
                            </span>
                            {isBonusSlot && (
                              <span className="text-[10px] font-black px-1.5 py-0.5 rounded-md bg-emerald-600 text-white truncate">
                                Bonus
                              </span>
                            )}
                            {isPromoMainSlot && (
                              <span className="text-[10px] font-black px-1.5 py-0.5 rounded-md bg-rose-600 text-white truncate">
                                Aksiya {(slot.promoTypes || []).join(', ')}
                              </span>
                            )}
                          </div>

                          {isBonusSlot ? (
                            <span className="text-[11px] font-black text-emerald-700 shrink-0">
                              0 {t('sum', 'so‘m')}
                            </span>
                          ) : isSlotActive ? (
                            <div className="flex items-center gap-1.5 min-w-0">
                              <div className="flex items-baseline gap-1 min-w-0">
                                {slotPricing?.hasDiscount && (
                                  <span
                                    data-testid={`pos-slot-original-total-${slot.slotNumber}`}
                                    className="text-[10px] font-medium text-slate-400 line-through shrink-0"
                                  >
                                    {originalLineTotal.toLocaleString()}
                                  </span>
                                )}
                                <span
                                  data-testid={`pos-slot-total-${slot.slotNumber}`}
                                  className="text-[11px] font-black text-emerald-600 truncate"
                                >
                                  {lineTotal.toLocaleString()} {t('sum', 'so‘m')}
                                </span>
                              </div>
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

                        {isBonusSlot ? (
                          <div className="w-full min-w-0 px-2.5 py-2 rounded-xl border border-emerald-300 bg-white/90 text-xs font-bold text-emerald-900 truncate">
                            {slotProd?.name || slot.productName || 'Bonus mahsulot'}
                          </div>
                        ) : (
                          <>
                            {slotPricing?.hasDiscount && slotProd && (
                              <div className="flex items-center justify-between gap-2 px-0.5 min-w-0">
                                <span
                                  data-testid={`pos-slot-discount-name-${slot.slotNumber}`}
                                  className="text-[11px] font-extrabold text-rose-600 truncate"
                                >
                                  {formatProductNameWithDiscount(slotProd.name, slotPricing.discountPercent)}
                                </span>
                                <span className="inline-flex items-baseline gap-1 shrink-0">
                                  <span
                                    data-testid={`pos-slot-discounted-unit-${slot.slotNumber}`}
                                    className="text-xs font-black text-slate-900"
                                  >
                                    {slotPricing.discountedPrice.toLocaleString()} {t('sum', 'so‘m')}
                                  </span>
                                  <span
                                    data-testid={`pos-slot-original-unit-${slot.slotNumber}`}
                                    className="text-[10px] text-slate-400 line-through"
                                  >
                                    {slotPricing.originalPrice.toLocaleString()}
                                  </span>
                                </span>
                              </div>
                            )}
                            <select
                              value={slot.productId}
                              onChange={(e) => handleSlotProductChange(idx, e.target.value)}
                              aria-label={`${slot.slotNumber}-slot mahsuloti`}
                              className={`w-full min-w-0 max-w-full px-2.5 py-2 rounded-xl border text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-blue-500/30 cursor-pointer ${
                                isSlotActive
                                  ? 'bg-slate-50 border-slate-200 text-slate-900'
                                  : 'bg-white/70 dark:bg-[#10192D] border-slate-200/80 text-slate-600'
                              }`}
                            >
                              <option value="">Mahsulot tanlang...</option>
                                {products.map(p => {
                                  const rem = getMaxAllowedQtyForSlot(slots, idx, p.id, products, storeType);
                                  const isPickable = rem > 0 || slot.productId === p.id;
                                  const pPricing = calculateProductDiscountPricing(p);
                                  const unitSuffix = isKgProductForGramSale(p, storeType)
                                    ? ' / kg'
                                    : isGramUnitProduct(p)
                                      ? (() => {
                                          const w = resolveProductUnitWeightGrams(p);
                                          return ` / ${Number.isInteger(w) ? w : formatDecimalCommaUZ(w, 3)} g`;
                                        })()
                                      : '';
                                  return (
                                    <option key={p.id} value={p.id} disabled={!isPickable}>
                                      {formatProductNameWithDiscount(p.name, pPricing.discountPercent)} — {pPricing.discountedPrice.toLocaleString()} {t('sum', 'so‘m')}{unitSuffix}
                                    </option>
                                  );
                                })}
                            </select>
                          </>
                        )}

                        <div className="flex items-center justify-between gap-2 pt-0.5 min-w-0">
                          <div className="min-w-0 flex-1 text-[10px] font-semibold text-slate-500 truncate">
                            {isSlotGramUnit && slotGramUnitPricing && slotGramUnitPricing.grams > 0
                              ? formatGramUnitDualQty(slotGramUnitPricing.donaQty, slotGramUnitPricing.grams)
                              : isSlotGramUnit && slotProd
                                ? `1 dona = ${formatDecimalCommaUZ(resolveProductUnitWeightGrams(slotProd), 3)} g`
                                : ''}
                          </div>

                          {isSlotGramInput ? (
                            <div className="flex items-center gap-1.5 shrink-0">
                              <input
                                type="number"
                                min={1}
                                step="1"
                                max={slotMax || undefined}
                                value={slot.qty}
                                placeholder={isSlotGramUnit ? '700' : '500'}
                                data-testid={`pos-slot-weight-input-${slot.slotNumber}`}
                                aria-label={`${slot.slotNumber}-slot og‘irligi (gramm)`}
                                onKeyDown={blockInvalidQtyKey}
                                onChange={(e) => handleSlotQtyChange(idx, e.target.value)}
                                className="w-20 h-7 px-2 text-center rounded-lg border border-slate-200 bg-slate-50 text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                              />
                              <span
                                data-testid={`pos-slot-weight-unit-${slot.slotNumber}`}
                                className="text-[11px] font-bold text-slate-500 shrink-0"
                              >
                                gramm
                              </span>
                            </div>
                          ) : (
                          <div className={`flex items-center gap-1 shrink-0 ${!isSlotActive || isBonusSlot ? 'opacity-65' : ''}`}>
                            <button
                              type="button"
                              disabled={!isSlotActive || isBonusSlot || currentSlotQty <= 0}
                              onClick={() => handleSlotQtyDelta(idx, -1)}
                              aria-label={`${slot.slotNumber}-slot miqdorini kamaytirish`}
                              className={`w-7 h-7 max-sm:w-9 max-sm:h-9 rounded-lg border flex items-center justify-center transition-colors ${
                                isSlotActive && !isBonusSlot && currentSlotQty > 0
                                  ? 'bg-slate-100 border-slate-200 text-slate-700 hover:bg-slate-200 cursor-pointer'
                                  : 'bg-slate-100/70 border-slate-200/60 text-slate-400 cursor-not-allowed'
                              }`}
                            >
                              <Minus className="w-3 h-3" />
                            </button>

                            {isBonusSlot ? (
                              <div
                                aria-label={`${slot.slotNumber}-slot miqdori`}
                                className="min-w-12 px-1.5 h-7 max-sm:h-9 flex items-center justify-center rounded-lg border border-emerald-300 bg-emerald-100/70 text-xs font-bold text-emerald-800 select-none cursor-not-allowed"
                              >
                                {slot.isWeighted ? `${slot.qty} kg` : slot.isGramUnitSale ? formatGramUnitDualQty(slot.qty, slot.soldGrams) : slot.qty}
                              </div>
                            ) : (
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
                                className={`w-12 h-7 max-sm:h-9 text-center rounded-lg border text-xs font-bold focus:outline-none ${
                                  isSlotActive
                                    ? 'bg-slate-50 border-slate-200 text-slate-900 focus:ring-2 focus:ring-blue-500/30'
                                    : 'bg-slate-100/70 border-slate-200/60 text-slate-400 cursor-not-allowed select-none'
                                }`}
                              />
                            )}

                            <button
                              type="button"
                              disabled={!isSlotActive || isBonusSlot || currentSlotQty >= slotMax}
                              onClick={() => handleSlotQtyDelta(idx, 1)}
                              aria-label={`${slot.slotNumber}-slot miqdorini oshirish`}
                              className={`w-7 h-7 max-sm:w-9 max-sm:h-9 rounded-lg border flex items-center justify-center transition-colors ${
                                isSlotActive && !isBonusSlot && currentSlotQty < slotMax
                                  ? 'bg-slate-100 border-slate-200 text-slate-700 hover:bg-slate-200 cursor-pointer'
                                  : 'bg-slate-100/70 border-slate-200/60 text-slate-400 cursor-not-allowed'
                              }`}
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {activePromoWarnings.length > 0 && (
                  <div
                    data-testid="promo-warnings-box"
                    className="p-2.5 rounded-2xl border border-amber-300 bg-amber-50/90 text-amber-800 text-[11px] font-bold flex items-start gap-2 shrink-0"
                  >
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                    <div className="space-y-0.5">
                      {activePromoWarnings.map((w, i) => (
                        <div key={i}>{typeof w === 'string' ? w : w.message}</div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Pastki qism: Naqd, Karta va Pul o'tkazmasi to'lov turlari */}
            <div className="shrink-0 space-y-3 max-sm:space-y-2 pt-1">
              <div>
                <label className="block font-bold text-slate-700 mb-1.5 max-sm:mb-1">To‘lov turi</label>
                <div className="grid grid-cols-3 max-sm:grid-cols-2 gap-2 max-sm:gap-1.5">
                  <button
                    type="button"
                    data-testid="payment-type-cash-btn"
                    onClick={() => setPaymentType('Naqd')}
                    className={`py-2.5 max-sm:py-2 max-sm:min-h-[38px] px-2.5 rounded-2xl max-sm:rounded-xl border font-bold text-xs flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                      paymentType === 'Naqd'
                        ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white border-blue-500/50 shadow-md shadow-blue-600/20'
                        : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    <Banknote className="w-4 h-4 shrink-0" />
                    <span>Naqd</span>
                  </button>
                  <button
                    type="button"
                    data-testid="payment-type-card-btn"
                    onClick={() => setPaymentType('Karta')}
                    className={`py-2.5 max-sm:py-2 max-sm:min-h-[38px] px-2.5 rounded-2xl max-sm:rounded-xl border font-bold text-xs flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                      paymentType === 'Karta'
                        ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white border-blue-500/50 shadow-md shadow-blue-600/20'
                        : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    <CreditCard className="w-4 h-4 shrink-0" />
                    <span>Karta</span>
                  </button>
                  <button
                    type="button"
                    data-testid="payment-type-transfer-btn"
                    onClick={() => setPaymentType("Pul o'tkazmasi")}
                    className={`py-2.5 max-sm:py-2 max-sm:min-h-[38px] max-sm:col-span-2 px-2 rounded-2xl max-sm:rounded-xl border font-bold text-xs flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                      paymentType === "Pul o'tkazmasi"
                        ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white border-blue-500/50 shadow-md shadow-blue-600/20'
                        : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    <ArrowLeftRight className="w-4 h-4 shrink-0" />
                    <span className="truncate max-sm:whitespace-normal">Pul o'tkazmasi</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 max-sm:grid-cols-2 gap-3 max-sm:gap-2">
                <div>
                  <label className="block font-bold text-slate-700 mb-1 max-sm:text-[11px]">
                    Kelishilgan summa
                  </label>
                  <div className="relative">
                    <input
                      type="text"
                      inputMode="numeric"
                      data-testid="agreed-total-input"
                      aria-label="Kelishilgan summa"
                      placeholder="0"
                      value={formatAgreedTotalDisplay(agreedTotalInput)}
                      onKeyDown={handleAgreedTotalKeyDown}
                      onChange={handleAgreedTotalChange}
                      className="w-full p-3 max-sm:p-2.5 pr-12 max-sm:pr-10 bg-slate-50 border border-slate-200 rounded-2xl max-sm:rounded-xl font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                    />
                    <span className="pointer-events-none absolute right-3.5 max-sm:right-2.5 top-1/2 -translate-y-1/2 text-xs max-sm:text-[10px] font-bold text-slate-400">
                      {t('sum', 'so‘m')}
                    </span>
                  </div>
                </div>

                <div className="p-3 max-sm:p-2.5 bg-emerald-50 rounded-2xl max-sm:rounded-xl border border-emerald-100 flex flex-col justify-center">
                  <span className="text-[10px] text-emerald-700 font-extrabold uppercase">Jami hisob:</span>
                  <span data-testid="sale-total-display" className="text-base max-sm:text-sm font-black text-emerald-800 dark:text-emerald-200 mt-0.5 tabular-nums truncate">
                    {displayedTotalAmount.toLocaleString()} {t('sum', 'so‘m')}
                  </span>
                  {isSlotsExpanded && slotsSummary.validItemCount > 0 && (
                    <span data-testid="sale-total-items-count" className="text-[10px] font-semibold text-emerald-700/80 dark:text-emerald-300 mt-0.5">
                      {slotsSummary.validItemCount} xil
                    </span>
                  )}
                </div>
              </div>

              {saleError && (
                <div className="p-2.5 rounded-2xl max-sm:rounded-xl bg-rose-50 border border-rose-200/80 text-rose-600 text-xs font-bold flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{saleError}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={!canConfirmSale || isSubmittingSale}
                className={`w-full font-extrabold py-3.5 max-sm:py-3 max-sm:min-h-[42px] rounded-2xl max-sm:rounded-xl transition-all mt-1 ${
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
          <form onSubmit={handleDebtSubmit} className="space-y-4 max-sm:space-y-2.5 text-xs font-sans">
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
                className="w-full p-3 max-sm:p-2.5 bg-slate-50 border border-slate-200 rounded-2xl max-sm:rounded-xl font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500/20"
              />
            </div>

            <div className="grid grid-cols-2 max-sm:grid-cols-2 gap-3 max-sm:gap-2">
              <div>
                <label className="block font-bold text-slate-700 mb-1 max-sm:text-[11px]">
                  {t('debtorPhoneLabel', 'Telefon raqami')}
                </label>
                <input
                  type="text"
                  placeholder="+998 90 123 45 67"
                  value={debtPhone}
                  onChange={(e) => setDebtPhone(e.target.value)}
                  className="w-full p-3 max-sm:p-2.5 bg-slate-50 border border-slate-200 rounded-2xl max-sm:rounded-xl font-semibold text-slate-900 focus:outline-none"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1 max-sm:text-[11px]">
                  {t('debtAmountInputLabel', 'Qarz summasi (so‘m)')} *
                </label>
                <input
                  type="number"
                  required
                  placeholder="80000"
                  value={debtAmount}
                  onChange={(e) => setDebtAmount(e.target.value)}
                  className="w-full p-3 max-sm:p-2.5 bg-slate-50 border border-slate-200 rounded-2xl max-sm:rounded-xl font-black text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500/20"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 max-sm:grid-cols-2 gap-3 max-sm:gap-2">
              <div>
                <label className="block font-bold text-slate-700 mb-1 max-sm:text-[11px]">
                  {t('dueDateLabel', 'To‘lash muddati')}
                </label>
                <input
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  className="w-full p-3 max-sm:p-2.5 bg-slate-50 border border-slate-200 rounded-2xl max-sm:rounded-xl font-semibold text-slate-900 focus:outline-none"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1 max-sm:text-[11px]">
                  {t('debtNoteLabel', 'Izoh / Mahsulotlar')}
                </label>
                <input
                  type="text"
                  placeholder="Tovar xaridi..."
                  value={debtNote}
                  onChange={(e) => setDebtNote(e.target.value)}
                  className="w-full p-3 max-sm:p-2.5 bg-slate-50 border border-slate-200 rounded-2xl max-sm:rounded-xl font-semibold text-slate-900 focus:outline-none"
                />
              </div>
            </div>

            <button
              type="submit"
              className="w-full bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-white font-extrabold py-3.5 max-sm:py-3 max-sm:min-h-[42px] rounded-2xl max-sm:rounded-xl shadow-lg shadow-amber-500/25 transition-all mt-2 cursor-pointer"
            >
              {t('btnAddDebt', 'Qarzni Kiritish')}
            </button>
          </form>
        )}

        {/* 3. PRODUCT FORM WITH STORE-SPECIFIC FIELDS */}
        {type === 'product' && (
          <form onSubmit={handleProductSubmit} className="space-y-4 max-sm:space-y-2.5 text-xs font-sans">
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
                className="w-full p-3 max-sm:p-2.5 bg-slate-50 border border-slate-200 rounded-2xl max-sm:rounded-xl font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              />
            </div>

            <div className="grid grid-cols-2 max-sm:grid-cols-2 gap-3 max-sm:gap-2">
              <div>
                <label className="block font-bold text-slate-700 mb-1 max-sm:text-[11px]">{t('colCategory', 'Kategoriya')}</label>
                <CategoryCombobox
                  value={prodCategory}
                  onChange={setProdCategory}
                  categories={storeCategories.length > 0 ? storeCategories : (storeConfig.categories || [])}
                  standardCategories={storeConfig.categories || []}
                  onAddCategory={addStoreCategory}
                  onDeleteCategory={deleteStoreCategory}
                  required
                  testId="add-product-category"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1 max-sm:text-[11px]">{t('fieldUnit', 'O‘lchov birligi')}</label>
                <select
                  value={prodUnit}
                  onChange={(e) => {
                    const nextUnit = e.target.value;
                    setProdUnit(nextUnit);
                    setProdUnitWeightError('');
                    if (isGramUnit(nextUnit) && !String(prodUnitWeightGrams || '').trim()) {
                      setProdUnitWeightGrams('1000');
                    }
                  }}
                  className="w-full p-3 max-sm:p-2.5 bg-slate-50 border border-slate-200 rounded-2xl max-sm:rounded-xl font-semibold text-slate-900 focus:outline-none cursor-pointer"
                >
                  {storeConfig.units.map(u => (
                    <option key={u} value={u}>{u}</option>
                  ))}
                </select>
              </div>
            </div>

            {isGramUnit(prodUnit) && (
              <div
                data-testid="add-product-unit-weight-field"
                className="p-4 max-sm:p-3.5 rounded-2xl border-2 border-blue-200 dark:border-blue-500/40 bg-gradient-to-br from-blue-50/95 via-indigo-50/60 to-white dark:from-blue-950/50 dark:via-indigo-950/35 dark:to-slate-900/60 shadow-xs space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <label
                    htmlFor="add-product-unit-weight-input"
                    className="flex items-center gap-2 text-xs font-extrabold text-slate-900 dark:text-slate-100 leading-tight"
                  >
                    <span className="w-7 h-7 rounded-xl bg-blue-600/10 dark:bg-blue-500/20 border border-blue-200/80 dark:border-blue-500/35 text-blue-600 dark:text-blue-300 flex items-center justify-center shrink-0">
                      <Scale className="w-3.5 h-3.5" />
                    </span>
                    <span>1 dona og‘irligi (gramm)</span>
                  </label>
                  <span className="px-2 py-0.5 rounded-lg bg-blue-600/10 dark:bg-blue-500/20 border border-blue-200/80 dark:border-blue-400/30 text-[10px] font-extrabold text-blue-700 dark:text-blue-300 shrink-0">
                    Bo‘sh qolsa: 1000 g
                  </span>
                </div>

                <div className="flex items-stretch rounded-xl border-2 border-blue-300/80 dark:border-blue-500/45 bg-white focus-within:border-blue-600 dark:focus-within:border-blue-400 focus-within:ring-4 focus-within:ring-blue-500/15 overflow-hidden transition-all shadow-xs">
                  <input
                    id="add-product-unit-weight-input"
                    type="number"
                    min="1"
                    step="any"
                    placeholder="1000"
                    data-testid="add-product-unit-weight-input"
                    value={prodUnitWeightGrams}
                    onChange={(e) => {
                      setProdUnitWeightGrams(e.target.value);
                      if (prodUnitWeightError) setProdUnitWeightError('');
                    }}
                    className="flex-1 min-w-0 px-3.5 py-2.5 bg-transparent text-sm font-black text-slate-900 placeholder:text-slate-400 placeholder:font-semibold focus:outline-none tabular-nums"
                  />
                  <span className="px-3.5 max-sm:px-3 flex items-center justify-center bg-blue-600/10 dark:bg-blue-500/20 border-l border-blue-200 dark:border-blue-500/35 text-xs font-black tracking-wide text-blue-700 dark:text-blue-300 shrink-0 select-none">
                    gramm
                  </span>
                </div>

                {prodUnitWeightError ? (
                  <p className="text-[11px] font-bold text-rose-600 dark:text-rose-400 leading-snug">{prodUnitWeightError}</p>
                ) : (
                  <p className="text-[11px] font-medium text-slate-600 dark:text-slate-300 leading-relaxed break-words">
                    Sotish narxi shu og‘irlik (<strong className="font-extrabold text-slate-900 dark:text-white">1 dona = {formatDecimalCommaUZ(parseGramUnitWeightInput(prodUnitWeightGrams).grams || 1000, 3)} gramm</strong>) uchun hisoblanadi. Bo‘sh qoldirilsa 1000 gramm olinadi.
                  </p>
                )}
              </div>
            )}

            <div className="grid grid-cols-3 max-sm:grid-cols-2 gap-2.5 max-sm:gap-2">
              <div>
                <label className="block font-bold text-slate-700 mb-1 max-sm:text-[11px]">{t('colPrice', 'Sotish narxi')} *</label>
                <input
                  type="number"
                  required
                  placeholder="15000"
                  value={prodPrice}
                  onChange={(e) => setProdPrice(e.target.value)}
                  className="w-full p-3 max-sm:p-2.5 bg-slate-50 border border-slate-200 rounded-2xl max-sm:rounded-xl font-bold text-slate-900 focus:outline-none"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1 max-sm:text-[11px]">{t('colCostPrice', 'Tannarxi')}</label>
                <input
                  type="number"
                  placeholder="12000"
                  value={prodCost}
                  onChange={(e) => setProdCost(e.target.value)}
                  className="w-full p-3 max-sm:p-2.5 bg-slate-50 border border-slate-200 rounded-2xl max-sm:rounded-xl font-semibold text-slate-900 focus:outline-none"
                />
              </div>

              <div className="max-sm:col-span-2">
                <label className="block font-bold text-slate-700 mb-1 max-sm:text-[11px]">{t('colStock', 'Miqdor')} *</label>
                <input
                  type="number"
                  step="any"
                  min="0"
                  required
                  placeholder="20"
                  value={prodStock}
                  onChange={(e) => setProdStock(e.target.value)}
                  className="w-full p-3 max-sm:p-2.5 bg-slate-50 border border-slate-200 rounded-2xl max-sm:rounded-xl font-bold text-slate-900 focus:outline-none"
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
                <div className="grid grid-cols-2 max-sm:grid-cols-1 gap-3">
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
                <div className="grid grid-cols-3 max-sm:grid-cols-1 gap-2.5">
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
                <div className="grid grid-cols-2 max-sm:grid-cols-1 gap-3">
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
                <div className="grid grid-cols-2 max-sm:grid-cols-1 gap-3">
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

            {/* Miqdor hisobi: faqat "Kam" va "Yetarli" chegaralari */}
            <div
              data-testid="add-product-thresholds-section"
              className="p-3.5 max-sm:p-2.5 rounded-2xl max-sm:rounded-xl bg-slate-50 border border-slate-200/80 space-y-2.5 max-sm:space-y-1.5"
            >
              <div className="text-[11px] max-sm:text-[10px] font-black uppercase tracking-wider text-slate-600">
                Miqdor hisobi
              </div>
              <div className="grid grid-cols-2 max-sm:grid-cols-2 gap-3 max-sm:gap-2">
                <div>
                  <label className="text-xs max-sm:text-[11px] font-bold text-slate-700 block mb-1">
                    Kam
                  </label>
                  <input
                    type="number"
                    min="0"
                    step={prodUnit === 'kg' ? 'any' : '1'}
                    required
                    data-testid="add-product-threshold-low"
                    value={prodLowThreshold}
                    onKeyDown={(e) => {
                      if (['-', '+', 'e', 'E'].includes(e.key)) e.preventDefault();
                    }}
                    onChange={(e) => {
                      setProdThreshError('');
                      setProdLowThreshold(e.target.value);
                    }}
                    className="w-full p-2.5 max-sm:p-2 bg-white border border-slate-200 rounded-xl font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500/20"
                  />
                </div>
                <div>
                  <label className="text-xs max-sm:text-[11px] font-bold text-slate-700 block mb-1">
                    Yetarli
                  </label>
                  <input
                    type="number"
                    min="0"
                    step={prodUnit === 'kg' ? 'any' : '1'}
                    required
                    data-testid="add-product-threshold-sufficient"
                    value={prodSuffThreshold}
                    onKeyDown={(e) => {
                      if (['-', '+', 'e', 'E'].includes(e.key)) e.preventDefault();
                    }}
                    onChange={(e) => {
                      setProdThreshError('');
                      setProdSuffThreshold(e.target.value);
                    }}
                    className="w-full p-2.5 max-sm:p-2 bg-white border border-slate-200 rounded-xl font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                  />
                </div>
              </div>
              {prodThreshError && (
                <p data-testid="add-product-threshold-error" className="text-[11px] font-bold text-rose-600">
                  {prodThreshError}
                </p>
              )}
            </div>

            <button
              type="submit"
              className="w-full bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white font-extrabold py-3.5 max-sm:py-3 max-sm:min-h-[42px] rounded-2xl max-sm:rounded-xl shadow-lg shadow-blue-600/25 transition-all mt-2 cursor-pointer"
            >
              {t('btnAddProduct', 'Mahsulotni Saqlash')}
            </button>
          </form>
        )}

        {/* 4. ORDER FORM */}
        {type === 'order' && (
          <form onSubmit={handleOrderSubmit} className="space-y-4 max-sm:space-y-2.5 text-xs font-sans">
            <div>
              <label className="block font-bold text-slate-700 mb-1">{t('colOrderProduct', 'Buyurtma tovari')} *</label>
              <input
                type="text"
                required
                placeholder="Masalan: Yangi partiya tovarlari"
                value={orderProduct}
                onChange={(e) => setOrderProduct(e.target.value)}
                className="w-full p-3 max-sm:p-2.5 bg-slate-50 border border-slate-200 rounded-2xl max-sm:rounded-xl font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-purple-500/20"
              />
            </div>

            <div className="grid grid-cols-2 max-sm:grid-cols-2 gap-3 max-sm:gap-2">
              <div>
                <label className="block font-bold text-slate-700 mb-1 max-sm:text-[11px]">{t('colOrderSupplier', 'Yetkazib beruvchi')} *</label>
                <input
                  type="text"
                  required
                  placeholder="Distribyutor nomi..."
                  value={orderSupplier}
                  onChange={(e) => setOrderSupplier(e.target.value)}
                  className="w-full p-3 max-sm:p-2.5 bg-slate-50 border border-slate-200 rounded-2xl max-sm:rounded-xl font-semibold text-slate-900 focus:outline-none"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1 max-sm:text-[11px]">{t('colOrderQty', 'Miqdori')}</label>
                <input
                  type="text"
                  placeholder={t('orderQtyPlaceholder', '50 dona / 10 qop')}
                  value={orderQty}
                  onChange={(e) => setOrderQty(e.target.value)}
                  className="w-full p-3 max-sm:p-2.5 bg-slate-50 border border-slate-200 rounded-2xl max-sm:rounded-xl font-semibold text-slate-900 focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 max-sm:grid-cols-2 gap-3 max-sm:gap-2">
              <div>
                <label className="block font-bold text-slate-700 mb-1 max-sm:text-[11px]">{t('colOrderTotal', 'Jami summa (so‘m)')}</label>
                <input
                  type="number"
                  placeholder="750000"
                  value={orderTotal}
                  onChange={(e) => setOrderTotal(e.target.value)}
                  className="w-full p-3 max-sm:p-2.5 bg-slate-50 border border-slate-200 rounded-2xl max-sm:rounded-xl font-bold text-slate-900 focus:outline-none"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1 max-sm:text-[11px]">Yetib kelish sanasi</label>
                <input
                  type="date"
                  value={orderArrivalDate}
                  onChange={(e) => setOrderArrivalDate(e.target.value)}
                  className="w-full p-3 max-sm:p-2.5 bg-slate-50 border border-slate-200 rounded-2xl max-sm:rounded-xl font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-purple-500/20"
                />
              </div>
            </div>

            <button
              type="submit"
              className="w-full bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 text-white font-extrabold py-3.5 max-sm:py-3 max-sm:min-h-[42px] rounded-2xl max-sm:rounded-xl shadow-lg shadow-purple-600/25 transition-all mt-2 cursor-pointer"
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
