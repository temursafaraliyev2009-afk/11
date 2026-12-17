import React, { useState, useMemo } from 'react';
import { useLanguage } from '../context/LanguageContext';
import { useToast } from '../context/ToastContext';
import { useStore } from '../context/StoreContext';
import { Package, Search, Plus, Trash2, X, Scale } from 'lucide-react';
import { PromotionLinkModal } from '../components/PromotionLinkModal';
import { ProductDiscountModal, PriceTagPercentIcon } from '../components/ProductDiscountModal';
import { CategoryCombobox } from '../components/CategoryCombobox';
import { computeInventoryPairedLayout } from '../utils/promotionUtils';
import { calculateProductDiscountPricing } from '../utils/discountUtils';
import {
  getDefaultStockThresholds,
  validateStockThresholds,
  resolveProductStatus
} from '../utils/stockThresholdUtils';
import {
  isGramUnit,
  isGramUnitProduct,
  resolveProductUnitWeightGrams,
  parseGramUnitWeightInput,
  formatDecimalCommaUZ,
  formatGramUnitStockLines,
  splitGramUnitStockParts
} from '../utils/weightUtils';

export const InventoryPage = () => {
  const { t, tProduct, tCategory, tUnit } = useLanguage();
  const { showUndoDelete, notifySuccess, notifyError } = useToast();
  const {
    products = [],
    promotions = [],
    addProduct,
    deleteProduct,
    storeCategories = [],
    addStoreCategory,
    deleteStoreCategory,
    storeConfig,
    currentStore,
    currentUserId,
    pendingDeleteIds,
    isItemPendingDelete,
    setItemPendingDelete
  } = useStore();
  const [search, setSearch] = useState('');
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [isPromoModalOpen, setIsPromoModalOpen] = useState(false);
  const [isDiscountModalOpen, setIsDiscountModalOpen] = useState(false);

  const effectiveStoreType = currentStore?.type || 'food';
  const defaultThresholds = getDefaultStockThresholds(effectiveStoreType);
  const [newP, setNewP] = useState(() => ({
    name: '',
    price: '',
    stock: '',
    unit: (storeConfig?.units?.[0]) || 'dona',
    unitWeightGrams: '1000',
    category: (storeCategories[0] || storeConfig?.categories?.[0]) || 'Umumiy',
    lowStockThreshold: String(defaultThresholds.low),
    sufficientStockThreshold: String(defaultThresholds.sufficient)
  }));

  const handleOpenAdd = () => {
    const defs = getDefaultStockThresholds(effectiveStoreType);
    setNewP({
      name: '',
      price: '',
      stock: '',
      unit: (storeConfig?.units?.[0]) || 'dona',
      unitWeightGrams: '1000',
      category: (storeCategories[0] || storeConfig?.categories?.[0]) || 'Umumiy',
      lowStockThreshold: String(defs.low),
      sufficientStockThreshold: String(defs.sufficient)
    });
    setIsAddOpen(true);
  };

  const handleAdd = async (e) => {
    e.preventDefault();
    if (!newP.name || !newP.price) return;
    const threshCheck = validateStockThresholds(newP.lowStockThreshold, newP.sufficientStockThreshold, {
      allowDecimal: newP.unit === 'kg'
    });
    if (!threshCheck.ok) {
      notifyError('Miqdor hisobi xatosi', threshCheck.error);
      return;
    }
    let resolvedUnitWeightGrams;
    if (isGramUnit(newP.unit)) {
      const unitWeightCheck = parseGramUnitWeightInput(newP.unitWeightGrams);
      if (!unitWeightCheck.ok) {
        notifyError('Og‘irlik xatosi', unitWeightCheck.error);
        return;
      }
      resolvedUnitWeightGrams = unitWeightCheck.grams;
    }
    try {
      const parsedStock = newP.stock === '' || newP.stock === undefined ? 10 : Number(newP.stock);
      const resolvedCat = addStoreCategory ? addStoreCategory(newP.category) : newP.category;
      const res = await addProduct({
        name: newP.name.trim(),
        price: Number(newP.price),
        stock: parsedStock,
        unit: newP.unit || 'dona',
        ...(isGramUnit(newP.unit) ? { unitWeightGrams: resolvedUnitWeightGrams } : {}),
        category: resolvedCat || newP.category || 'Umumiy',
        lowStockThreshold: threshCheck.low,
        sufficientStockThreshold: threshCheck.sufficient
      });
      if (res?._syncStatus !== 'queued') {
        notifySuccess(t('prodSuccessTitle', 'Mahsulot qo‘shildi!'), `"${newP.name.trim()}" omborga saqlandi.`);
      }
      setIsAddOpen(false);
      const defs = getDefaultStockThresholds(effectiveStoreType);
      setNewP({
        name: '',
        price: '',
        stock: '',
        unit: (storeConfig?.units?.[0]) || 'dona',
        unitWeightGrams: '1000',
        category: (storeCategories[0] || storeConfig?.categories?.[0]) || 'Umumiy',
        lowStockThreshold: String(defs.low),
        sufficientStockThreshold: String(defs.sufficient)
      });
    } catch (err) {
      notifyError('Xatolik', err?.message || 'Mahsulotni saqlashda xatolik yuz berdi.');
    }
  };

  const handleDelete = (id) => {
    const target = products.find(p => p.id === id);
    if (!target || isItemPendingDelete(id)) return;

    // 1. Vaqtincha interfeysdan yashirish
    setItemPendingDelete(id, true);

    // 2. 5 soniyalik bekor qilish bildirishnomasini ko'rsatish
    showUndoDelete({
      title: 'Mahsulot o‘chirilmoqda...',
      seconds: 5,
      successMessage: 'Mahsulot muvaffaqiyatli o‘chirildi.',
      persistMeta: {
        userId: currentUserId,
        storeId: currentStore?.id,
        entityType: 'products',
        itemId: id
      },
      onUndo: () => {
        setItemPendingDelete(id, false);
      },
      onCommit: async () => {
        try {
          await deleteProduct(id);
          setItemPendingDelete(id, false);
        } catch (err) {
          setItemPendingDelete(id, false);
          throw err;
        }
      }
    });
  };

  const activeProducts = products.filter(p => !isItemPendingDelete(p.id) && !pendingDeleteIds.has(p.id));
  const filtered = activeProducts.filter(p => (p.name || '').toLowerCase().includes(search.toLowerCase()));

  const { visiblePairedGroups, visibleNormalItems } = useMemo(() => {
    const sId = currentStore?.id;
    const activePromos = (promotions || []).filter(
      (pr) =>
        pr &&
        pr.isActive !== false &&
        !isItemPendingDelete(pr.id) &&
        (!sId || !pr.storeId || pr.storeId === sId)
    );
    const layout = computeInventoryPairedLayout(activeProducts, activePromos);
    const filteredIds = new Set(filtered.map(p => p.id));
    return {
      visiblePairedGroups: layout.pairedGroups.filter(
        (g) => filteredIds.has(g.mainProduct.id) || filteredIds.has(g.bonusProduct.id)
      ),
      visibleNormalItems: layout.normalItems.filter((it) => filteredIds.has(it.product.id))
    };
  }, [activeProducts, promotions, currentStore?.id, isItemPendingDelete, filtered]);

  return (
    <div className="space-y-6 pb-12 font-sans select-none">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-5 rounded-3xl border border-slate-100 shadow-sm">
        <div>
          <h2 className="text-lg font-black text-slate-900 flex items-center space-x-2">
            <Package className="w-5 h-5 text-blue-600" />
            <span>{t('inventoryManagementTitle', 'Ombor & Zaxiralar Boshqaruvi')}</span>
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-300">{t('inventoryManagementSubtitle', 'Mahsulot qoldig‘i va ombor qiymatini nazorat qiling.')}</p>
        </div>

        <div className="flex items-center space-x-3">
          <div className="relative w-64">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
            <input
              type="text"
              placeholder={t('searchProductPlaceholder', 'Mahsulot qidirish...')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 rounded-xl border border-slate-200 focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setIsDiscountModalOpen(true)}
              data-testid="ombor-discount-btn"
              title="Mahsulotlarga foizli chegirma biriktirish"
              aria-label="Mahsulotlarga chegirma biriktirish"
              className="bg-gradient-to-r from-blue-600 to-indigo-600 text-white font-bold text-xs py-2.5 px-3.5 rounded-xl shadow-lg shadow-blue-600/20 flex items-center justify-center hover:opacity-95 cursor-pointer"
            >
              <PriceTagPercentIcon className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setIsPromoModalOpen(true)}
              data-testid="ombor-promo-link-btn"
              title="Mahsulotlarni bog‘lash va bonus aksiya yaratish"
              aria-label="Mahsulotlarni bog‘lash"
              className="bg-gradient-to-r from-blue-600 to-indigo-600 text-white font-bold text-xs py-2.5 px-3.5 rounded-xl shadow-lg shadow-blue-600/20 flex items-center justify-center hover:opacity-95 cursor-pointer"
            >
              <span>🔗</span>
            </button>
            <button
              onClick={handleOpenAdd}
              className="bg-gradient-to-r from-blue-600 to-indigo-600 text-white font-bold text-xs py-2.5 px-4 rounded-xl shadow-lg shadow-blue-600/20 flex items-center space-x-1.5 hover:opacity-95"
            >
              <Plus className="w-4 h-4" />
              <span>{t('addProductBtn', "Mahsulot Qo'shish")}</span>
            </button>
          </div>
        </div>
      </div>

      <div className="bg-white rounded-3xl border border-slate-100 shadow-sm overflow-hidden">
        {visiblePairedGroups.length > 0 && (
          <div
            data-testid="ombor-paired-slots-section"
            className="p-4 bg-slate-50/50 border-b border-slate-100 space-y-3"
          >
            <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-600 dark:text-slate-300 px-1">
              Bog‘langan aksiya slotlari ({visiblePairedGroups.length})
            </div>
            {visiblePairedGroups.map((group) => {
              const mainP = group.mainProduct;
              const bonusP = group.bonusProduct;
              const mainUnit = tUnit(mainP.unit || 'dona');
              const bonusUnit = tUnit(bonusP.unit || 'dona');
              const mainPricing = calculateProductDiscountPricing(mainP);
              return (
                <div
                  key={group.pairKey}
                  data-testid={`ombor-paired-group-${group.pairKey}`}
                  className="rounded-2xl border border-slate-200 bg-white p-3"
                >
                  {/* Top Slot: Aksiya */}
                  <div
                    data-testid={`ombor-pair-main-slot-${mainP.id}`}
                    className={`relative overflow-hidden rounded-xl border border-rose-200 dark:border-rose-700/50 bg-rose-50/45 dark:bg-rose-950/35 px-3 ${
                      mainPricing.hasDiscount ? 'pt-6 pb-3' : 'py-3'
                    } flex flex-wrap items-center justify-between gap-3 text-xs`}
                  >
                    {mainPricing.hasDiscount && (
                      <span
                        data-testid={`inventory-discount-ribbon-${mainP.id}`}
                        className="absolute top-0 left-0 px-2 py-0.5 bg-rose-600 text-white text-[10px] font-black rounded-br-lg shadow-xs pointer-events-none leading-tight"
                      >
                        −{mainPricing.discountPercent}%
                      </span>
                    )}
                    <div className="flex items-center space-x-3 flex-1 min-w-[180px]">
                      <div className="w-9 h-9 rounded-xl bg-white dark:bg-slate-900/70 border border-rose-200 dark:border-rose-700/50 flex items-center justify-center text-base">
                        {mainP.emoji || '📦'}
                      </div>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-bold text-slate-900">{tProduct(mainP.name)}</span>
                        <span
                          data-testid={`inventory-badge-aksiya-${mainP.id}`}
                          className="px-2 py-0.5 rounded-md bg-rose-600 text-white text-[10px] font-extrabold"
                        >
                          Aksiya
                        </span>
                        <span className="px-1.5 py-0.5 rounded-md bg-white dark:bg-slate-800 text-rose-700 dark:text-rose-200 border border-rose-200 dark:border-rose-700/50 text-[10px] font-bold">
                          {group.promoType}
                        </span>
                      </div>
                    </div>
                    <span className="uppercase font-bold text-blue-600">{tCategory(mainP.category)}</span>
                    {mainPricing.hasDiscount ? (
                      <div className="flex flex-col">
                        <span
                          data-testid={`inventory-discounted-price-${mainP.id}`}
                          className="font-black text-slate-900"
                        >
                          {mainPricing.discountedPrice.toLocaleString()} {t('sum', "so'm")}
                        </span>
                        <span
                          data-testid={`inventory-original-price-${mainP.id}`}
                          className="text-[10px] text-slate-500 dark:text-slate-300 line-through font-medium"
                        >
                          {mainPricing.originalPrice.toLocaleString()} {t('sum', "so'm")}
                        </span>
                      </div>
                    ) : (
                      <span className="font-black">{mainPricing.originalPrice.toLocaleString()} {t('sum', "so'm")}</span>
                    )}
                    <span className="bg-rose-100 dark:bg-rose-950/60 text-rose-800 dark:text-rose-200 px-3 py-1 rounded-xl font-bold inline-flex flex-col leading-tight tabular-nums">
                      {isGramUnitProduct(mainP) ? (() => {
                        const gp = splitGramUnitStockParts(group.mainQty, resolveProductUnitWeightGrams(mainP));
                        return (
                          <>
                            <span>{gp.wholeUnits} dona</span>
                            {gp.remainderGrams > 0 && <span>{formatDecimalCommaUZ(gp.remainderGrams, 2)} gramm</span>}
                          </>
                        );
                      })() : `${group.mainQty} ${mainUnit}`}
                    </span>
                    <button
                      onClick={() => handleDelete(mainP.id)}
                      className="p-2 text-rose-500 hover:bg-rose-100 rounded-xl"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>

                  {/* Vertical Connector */}
                  <div
                    data-testid={`ombor-pair-connector-${group.pairKey}`}
                    className="flex items-center pl-6 my-0.5 select-none"
                  >
                    <div className="flex flex-col items-center">
                      <div className="w-0.5 h-2 bg-slate-300 dark:bg-slate-600" />
                      <span className="px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-600 text-[10px] font-black text-slate-700 dark:text-slate-200 leading-none">
                        ↓ {group.promoType}
                      </span>
                      <div className="w-0.5 h-2 bg-slate-300 dark:bg-slate-600" />
                    </div>
                  </div>

                  {/* Bottom Slot: Bonus */}
                  <div
                    data-testid={`ombor-pair-bonus-slot-${bonusP.id}`}
                    className="rounded-xl border border-emerald-200 dark:border-emerald-700/50 bg-emerald-50/45 dark:bg-emerald-950/35 p-3 flex flex-wrap items-center justify-between gap-3 text-xs"
                  >
                    <div className="flex items-center space-x-3 flex-1 min-w-[180px]">
                      <div className="w-9 h-9 rounded-xl bg-white dark:bg-slate-900/70 border border-emerald-200 dark:border-emerald-700/50 flex items-center justify-center text-base">
                        {bonusP.emoji || '📦'}
                      </div>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-bold text-slate-900">{tProduct(bonusP.name)}</span>
                        <span
                          data-testid={`inventory-badge-bonus-${bonusP.id}`}
                          className="px-2 py-0.5 rounded-md bg-emerald-600 text-white text-[10px] font-extrabold"
                        >
                          Bonus
                        </span>
                        <span className="px-1.5 py-0.5 rounded-md bg-white dark:bg-slate-800 text-emerald-700 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-700/50 text-[10px] font-bold">
                          {group.promoType}
                        </span>
                      </div>
                    </div>
                    <span className="uppercase font-bold text-blue-600">{tCategory(bonusP.category)}</span>
                    <span className="font-black">{(Number(bonusP.price) || 0).toLocaleString()} {t('sum', "so'm")}</span>
                    <span className="bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-200 px-3 py-1 rounded-xl font-bold inline-flex flex-col leading-tight tabular-nums">
                      {isGramUnitProduct(bonusP) ? (() => {
                        const gp = splitGramUnitStockParts(group.bonusQty, resolveProductUnitWeightGrams(bonusP));
                        return (
                          <>
                            <span>{gp.wholeUnits} dona</span>
                            {gp.remainderGrams > 0 && <span>{formatDecimalCommaUZ(gp.remainderGrams, 2)} gramm</span>}
                          </>
                        );
                      })() : `${group.bonusQty} ${bonusUnit}`}
                    </span>
                    <button
                      onClick={() => handleDelete(bonusP.id)}
                      className="p-2 text-rose-500 hover:bg-rose-50 rounded-xl"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {(visibleNormalItems.length > 0 || visiblePairedGroups.length === 0) && (
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="bg-slate-50 text-slate-600 dark:text-slate-300 font-bold border-b border-slate-100">
              <th className="p-4">{t('productCol', 'Mahsulot')}</th>
              <th className="p-4">{t('categoryCol', 'Kategoriya')}</th>
              <th className="p-4">{t('priceCol', 'Narxi')}</th>
              <th className="p-4">{t('stockCol', 'Zaxira miqdori')}</th>
              <th className="p-4 text-right">{t('actions', 'Amallar')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {visibleNormalItems.map(entry => {
              const p = entry.product;
              const unitLabel = tUnit(p.unit || 'dona');
              const pricing = calculateProductDiscountPricing(p);
              return (
              <tr
                key={entry.isSplitRemainder ? `${p.id}-remainder` : p.id}
                data-testid={`inventory-row-${p.id}`}
                className="hover:bg-slate-50/60 transition-colors"
              >
                <td className={`px-4 relative ${pricing.hasDiscount ? 'pt-6 pb-4' : 'py-4'}`}>
                  {pricing.hasDiscount && (
                    <span
                      data-testid={`inventory-discount-ribbon-${p.id}`}
                      className="absolute top-0 left-0 px-2 py-0.5 bg-rose-600 text-white text-[10px] font-black rounded-br-lg shadow-xs pointer-events-none leading-tight"
                    >
                      −{pricing.discountPercent}%
                    </span>
                  )}
                  <div className="flex items-center space-x-3">
                    {(p.imageUrl || p.image) ? (
                      <img src={p.imageUrl || p.image} alt={p.name} className="w-10 h-10 object-cover rounded-xl" />
                    ) : (
                      <div className="w-10 h-10 rounded-xl bg-slate-100 flex items-center justify-center text-lg">
                        {p.emoji || '📦'}
                      </div>
                    )}
                    <span className="font-bold text-slate-900">{tProduct(p.name)}</span>
                  </div>
                </td>
                <td className="p-4 uppercase font-bold text-blue-600">{tCategory(p.category)}</td>
                <td className="p-4">
                  {pricing.hasDiscount ? (
                    <div className="flex flex-col">
                      <span
                        data-testid={`inventory-discounted-price-${p.id}`}
                        className="font-black text-slate-900 text-xs"
                      >
                        {pricing.discountedPrice.toLocaleString()} {t('sum', "so'm")}
                      </span>
                      <span
                        data-testid={`inventory-original-price-${p.id}`}
                        className="text-[10px] text-slate-500 dark:text-slate-300 line-through font-medium"
                      >
                        {pricing.originalPrice.toLocaleString()} {t('sum', "so'm")}
                      </span>
                    </div>
                  ) : (
                    <span className="font-black">{pricing.originalPrice.toLocaleString()} {t('sum', "so'm")}</span>
                  )}
                </td>
                <td className="p-4">
                  {(() => {
                    const rowStatus = resolveProductStatus(p, p.storeType || effectiveStoreType);
                    const badgeCls = rowStatus === 'Yetarli'
                      ? 'bg-emerald-50 text-emerald-600'
                      : rowStatus === 'Kam'
                        ? 'bg-amber-50 text-amber-700'
                        : 'bg-rose-50 text-rose-600';
                    return (
                      <span className={`${badgeCls} px-3 py-1 rounded-xl font-bold inline-flex flex-col leading-tight tabular-nums`}>
                        {isGramUnitProduct(p) ? (() => {
                          const gp = formatGramUnitStockLines(entry.displayStock, resolveProductUnitWeightGrams(p));
                          return (
                            <>
                              {gp.lines.map((line, lineIdx) => (
                                <span key={lineIdx}>{line}</span>
                              ))}
                            </>
                          );
                        })() : `${entry.displayStock} ${unitLabel}`}
                      </span>
                    );
                  })()}
                </td>
                <td className="p-4 text-right">
                  <button
                    onClick={() => handleDelete(p.id)}
                    className="p-2 text-rose-500 hover:bg-rose-50 rounded-xl"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </td>
              </tr>
              );
            })}
          </tbody>
        </table>
        )}
      </div>

      {isAddOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl p-6 w-full max-w-md shadow-2xl border border-slate-100 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="font-bold text-slate-900 text-sm">{t('addNewProductTitle', "Yangi Mahsulot Qo'shish")}</h3>
              <button onClick={() => setIsAddOpen(false)} className="text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleAdd} className="space-y-3 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">{t('productNameField', 'Nomi')}</label>
                <input
                  type="text"
                  required
                  placeholder="Masalan: Farg'ona Olmasi"
                  value={newP.name}
                  onChange={(e) => setNewP({ ...newP, name: e.target.value })}
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{t('priceField', "Narxi (So'm)")}</label>
                  <input
                    type="number"
                    required
                    placeholder="15000"
                    value={newP.price}
                    onChange={(e) => setNewP({ ...newP, price: e.target.value })}
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{t('stockField', 'Zaxira Soni')}</label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    placeholder="50"
                    value={newP.stock}
                    onChange={(e) => setNewP({ ...newP, stock: e.target.value })}
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{t('colCategory', 'Kategoriya')}</label>
                  <CategoryCombobox
                    value={newP.category}
                    onChange={(nextCat) => setNewP({ ...newP, category: nextCat })}
                    categories={storeCategories.length > 0 ? storeCategories : (storeConfig?.categories || ['Umumiy'])}
                    standardCategories={storeConfig?.categories || []}
                    onAddCategory={addStoreCategory}
                    onDeleteCategory={deleteStoreCategory}
                    inputClassName="w-full p-2.5 pr-9 bg-slate-50 border border-slate-200 rounded-xl font-semibold text-slate-900 focus:outline-none"
                    testId="seller-add-product-category"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{t('fieldUnit', 'O‘lchov birligi')}</label>
                  <select
                    value={newP.unit}
                    onChange={(e) => setNewP({
                      ...newP,
                      unit: e.target.value,
                      unitWeightGrams: isGramUnit(e.target.value) && !String(newP.unitWeightGrams || '').trim() ? '1000' : newP.unitWeightGrams
                    })}
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-semibold text-slate-900 focus:outline-none"
                  >
                    {(storeConfig?.units || ['dona', 'kg', 'gramm', 'litr']).map((u) => (
                      <option key={u} value={u}>{u}</option>
                    ))}
                  </select>
                </div>
              </div>
              {isGramUnit(newP.unit) && (
                <div className="p-3.5 rounded-2xl border-2 border-blue-200 dark:border-blue-500/40 bg-gradient-to-br from-blue-50/95 via-indigo-50/60 to-white dark:from-blue-950/50 dark:via-indigo-950/35 dark:to-slate-900/60 shadow-xs space-y-2">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <label
                      htmlFor="seller-add-product-unit-weight-input"
                      className="flex items-center gap-2 text-xs font-extrabold text-slate-900 dark:text-slate-100 leading-tight"
                    >
                      <span className="w-6 h-6 rounded-lg bg-blue-600/10 dark:bg-blue-500/20 border border-blue-200/80 dark:border-blue-500/35 text-blue-600 dark:text-blue-300 flex items-center justify-center shrink-0">
                        <Scale className="w-3.5 h-3.5" />
                      </span>
                      <span>1 dona og‘irligi (gramm)</span>
                    </label>
                    <span className="px-2 py-0.5 rounded-md bg-blue-600/10 dark:bg-blue-500/20 border border-blue-200/80 dark:border-blue-400/30 text-[10px] font-extrabold text-blue-700 dark:text-blue-300 shrink-0">
                      Bo‘sh qolsa: 1000 g
                    </span>
                  </div>
                  <div className="flex items-stretch rounded-xl border-2 border-blue-300/80 dark:border-blue-500/45 bg-white focus-within:border-blue-600 dark:focus-within:border-blue-400 focus-within:ring-4 focus-within:ring-blue-500/15 overflow-hidden transition-all shadow-xs">
                    <input
                      id="seller-add-product-unit-weight-input"
                      type="number"
                      min="1"
                      step="any"
                      placeholder="1000"
                      value={newP.unitWeightGrams ?? ''}
                      onChange={(e) => setNewP({ ...newP, unitWeightGrams: e.target.value })}
                      className="flex-1 min-w-0 px-3 py-2 bg-transparent text-sm font-black text-slate-900 placeholder:text-slate-400 placeholder:font-semibold focus:outline-none tabular-nums"
                    />
                    <span className="px-3 flex items-center justify-center bg-blue-600/10 dark:bg-blue-500/20 border-l border-blue-200 dark:border-blue-500/35 text-xs font-black tracking-wide text-blue-700 dark:text-blue-300 shrink-0 select-none">
                      gramm
                    </span>
                  </div>
                  <p className="text-[11px] font-medium text-slate-600 dark:text-slate-300 leading-relaxed break-words">
                    <strong className="font-extrabold text-slate-900 dark:text-white">
                      1 dona = {formatDecimalCommaUZ(parseGramUnitWeightInput(newP.unitWeightGrams).grams || 1000, 3)} gramm
                    </strong>{' '}
                    (bo‘sh qoldirilsa 1000 gramm olinadi).
                  </p>
                </div>
              )}
              <div
                data-testid="seller-add-product-thresholds-section"
                className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 space-y-2"
              >
                <div className="text-[11px] font-black uppercase tracking-wider text-slate-600">
                  Miqdor hisobi
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Kam</label>
                    <input
                      type="number"
                      min="0"
                      step="1"
                      required
                      data-testid="seller-add-product-threshold-low"
                      value={newP.lowStockThreshold}
                      onKeyDown={(e) => {
                        if (['-', '+', 'e', 'E'].includes(e.key)) e.preventDefault();
                      }}
                      onChange={(e) => setNewP({ ...newP, lowStockThreshold: e.target.value })}
                      className="w-full p-2.5 bg-white border border-slate-200 rounded-xl font-bold"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Yetarli</label>
                    <input
                      type="number"
                      min="0"
                      step="1"
                      required
                      data-testid="seller-add-product-threshold-sufficient"
                      value={newP.sufficientStockThreshold}
                      onKeyDown={(e) => {
                        if (['-', '+', 'e', 'E'].includes(e.key)) e.preventDefault();
                      }}
                      onChange={(e) => setNewP({ ...newP, sufficientStockThreshold: e.target.value })}
                      className="w-full p-2.5 bg-white border border-slate-200 rounded-xl font-bold"
                    />
                  </div>
                </div>
              </div>
              <button
                type="submit"
                className="w-full bg-gradient-to-r from-blue-600 to-indigo-600 text-white font-bold py-3 rounded-xl shadow-lg mt-2"
              >
                {t('save', 'Saqlash')}
              </button>
            </form>
          </div>
        </div>
      )}
      <PromotionLinkModal
        isOpen={isPromoModalOpen}
        onClose={() => setIsPromoModalOpen(false)}
      />
      <ProductDiscountModal
        isOpen={isDiscountModalOpen}
        onClose={() => setIsDiscountModalOpen(false)}
      />
    </div>
  );
};
