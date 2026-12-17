// src/pages/Orders.jsx
import React, { useState, useEffect } from 'react';
import { ModalPortal } from '../components/ModalPortal';
import {
  ShoppingBag,
  Plus,
  Search,
  Filter,
  Trash2,
  Receipt,
  Truck,
  Clock,
  CheckCircle2,
  Package,
  Calendar,
  Building,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { useLanguage } from '../context/LanguageContext';
import { useToast } from '../context/ToastContext';
import { QuickActionModal } from '../components/QuickActionModal';
import { StoreIcon } from '../components/StoreIcon';
import { ORDER_STATUS, normalizeOrderStatus, isOrderDelivered, isOrderCancelled } from '../utils/orderStatusUtils';
import { useIsMobile } from '../utils/useIsMobile';

export const Orders = () => {
  const {
    orders = [],
    updateOrderStatus,
    deleteOrder,
    currentStore,
    currentUserId,
    storeConfig,
    searchTargetItem,
    setSearchTargetItem,
    isItemPendingDelete,
    setItemPendingDelete,
    cloudHydrationStatus = 'ready',
    cloudErrors = {}
  } = useStore();
  const { t } = useLanguage();
  const { notifyInfo, notifyDelete, notifySuccess, notifyError, showUndoDelete } = useToast();
  const isMobile = useIsMobile();

  const [searchQuery, setSearchQuery] = useState('');
  const [filterStatus, setFilterStatus] = useState('all'); // 'all' | 'Hali yo‘lda' | 'Yetkazildi'
  const [isAddOrderOpen, setIsAddOrderOpen] = useState(false);
  const [deletingOrder, setDeletingOrder] = useState(null);

  useEffect(() => {
    if (searchTargetItem && searchTargetItem.type === 'order') {
      const orderId = searchTargetItem.id || searchTargetItem.item?.id || searchTargetItem.name || '';
      setSearchQuery(orderId);
      setFilterStatus('all');
      setSearchTargetItem(null);
    }
  }, [searchTargetItem, setSearchTargetItem]);

  // Faol (o'chirish jarayonida bo'lmagan) buyurtmalar ro'yxati
  const activeOrders = orders.filter(o => !isItemPendingDelete(o.id));

  // Statistics
  const totalOrdersCount = activeOrders.length;
  const onTheWayCount = activeOrders.filter(o => !isOrderDelivered(o.status) && !isOrderCancelled(o.status)).length;
  const deliveredCount = activeOrders.filter(o => isOrderDelivered(o.status)).length;
  const totalOrderSum = activeOrders.reduce((sum, o) => sum + (Number(o.total) || 0), 0);

  const filteredOrders = activeOrders.filter(o => {
    const customer = String(o.supplier || o.customerName || '');
    const productStr = String(o.product || (Array.isArray(o.items) ? o.items.map(i => i.name).join(', ') : '') || '');
    const idStr = String(o.id || '');
    const q = (searchQuery || '').toLowerCase().trim();

    const matchesSearch = !q ||
                          productStr.toLowerCase().includes(q) ||
                          customer.toLowerCase().includes(q) ||
                          idStr.toLowerCase().includes(q);

    let matchesFilter = true;
    if (filterStatus === ORDER_STATUS.ON_THE_WAY) {
      matchesFilter = !isOrderDelivered(o.status) && !isOrderCancelled(o.status);
    } else if (filterStatus === ORDER_STATUS.DELIVERED) {
      matchesFilter = isOrderDelivered(o.status);
    }

    return matchesSearch && matchesFilter;
  });

  const getStatusBadge = (status) => {
    const norm = normalizeOrderStatus(status);
    if (norm === ORDER_STATUS.DELIVERED) {
      return 'bg-emerald-50 text-emerald-700 border border-emerald-200';
    }
    if (norm === ORDER_STATUS.CANCELLED) {
      return 'bg-rose-50 text-rose-700 border border-rose-200';
    }
    return 'bg-amber-50 text-amber-700 border border-amber-200';
  };

  const getStatusLabel = (status) => {
    const norm = normalizeOrderStatus(status);
    if (norm === ORDER_STATUS.DELIVERED) return t('orderStatusDelivered', ORDER_STATUS.DELIVERED);
    if (norm === ORDER_STATUS.CANCELLED) return t('orderStatusCancelled', ORDER_STATUS.CANCELLED);
    return t('orderStatusOnTheWay', ORDER_STATUS.ON_THE_WAY);
  };

  const storeType = currentStore?.type || storeConfig?.id || 'food';

  return (
    <div className="space-y-6 sm:space-y-8 max-sm:space-y-3 pb-16 max-sm:pb-8 font-sans select-none max-w-[1600px] mx-auto">
      {/* Top Header & New Order Action */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 max-sm:gap-2">
        <div>
          <h1 className="text-2xl sm:text-3xl max-sm:text-lg max-sm:flex-wrap max-sm:gap-1.5 font-black text-slate-900 tracking-tight flex items-center gap-3">
            <span>{t('ordersPageTitle', 'BUYURTMALAR')}</span>
            <span className="text-xs max-sm:text-[10px] font-black px-3 max-sm:px-2 py-1 max-sm:py-0.5 bg-purple-50 dark:bg-purple-950/50 text-purple-700 dark:text-purple-200 rounded-xl max-sm:rounded-lg border border-purple-200 dark:border-purple-700/50 shadow-xs">
              {currentStore?.name || storeConfig?.name || ''}
            </span>
          </h1>
          <p className="text-xs max-sm:text-[11px] font-medium text-slate-600 dark:text-slate-300 mt-1 max-sm:mt-0.5">
            Buyurtmalar holati va yetkazib berilishini kuzating.
          </p>
        </div>

        <button
          onClick={() => setIsAddOrderOpen(true)}
          className="bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 active:scale-[0.98] text-white font-extrabold text-xs sm:text-sm py-3.5 px-6 max-sm:w-full max-sm:py-2.5 max-sm:min-h-[40px] rounded-2xl max-sm:rounded-xl shadow-lg shadow-blue-600/25 flex items-center justify-center space-x-2 max-sm:space-x-1.5 transition-all cursor-pointer"
        >
          <Plus className="w-4 h-4 sm:w-5 sm:h-5 stroke-[2.5]" />
          <span>{t('btnAddOrder', 'Buyurtma qo‘shish')}</span>
        </button>
      </div>

      {/* 4 Orders Metric Stat Cards */}
      <div className="grid grid-cols-1 max-sm:grid-cols-2 sm:grid-cols-2 xl:grid-cols-4 gap-5 max-sm:gap-2">
        {/* Card 1: Jami buyurtmalar */}
        <div className="bg-white p-6 max-sm:p-3 rounded-3xl max-sm:rounded-2xl border border-slate-200/80 shadow-xs hover:shadow-md hover:border-purple-200 transition-all flex items-center justify-between gap-2 group">
          <div className="space-y-1 max-sm:space-y-0.5 min-w-0">
            <span className="text-[11px] max-sm:text-[10px] font-extrabold uppercase tracking-wider text-slate-600 dark:text-slate-300 block sm:truncate max-sm:whitespace-normal max-sm:overflow-visible max-sm:leading-tight break-words">
              {t('statTotalOrders', 'Jami buyurtmalar')}
            </span>
            <div className="text-2xl sm:text-[26px] max-sm:text-base font-black text-slate-900 tracking-tight tabular-nums">
              {totalOrdersCount} <span className="text-sm max-sm:text-[11px] font-bold text-slate-600 dark:text-slate-300">{t('itemsUnit', 'ta')}</span>
            </div>
          </div>
          <div className="w-12 h-12 max-sm:w-8 max-sm:h-8 rounded-2xl max-sm:rounded-xl bg-gradient-to-br from-purple-600 to-indigo-600 text-white flex items-center justify-center shadow-lg shadow-purple-600/25 shrink-0 group-hover:scale-105 transition-transform">
            <ShoppingBag className="w-6 h-6 max-sm:w-4 max-sm:h-4 stroke-[2.2]" />
          </div>
        </div>

        {/* Card 2: Hali yo'lda */}
        <div className="bg-white p-6 max-sm:p-3 rounded-3xl max-sm:rounded-2xl border border-slate-200/80 shadow-xs hover:shadow-md hover:border-amber-200 transition-all flex items-center justify-between gap-2 group">
          <div className="space-y-1 max-sm:space-y-0.5 min-w-0">
            <span className="text-[11px] max-sm:text-[10px] font-extrabold uppercase tracking-wider text-slate-600 dark:text-slate-300 block sm:truncate max-sm:whitespace-normal max-sm:overflow-visible max-sm:leading-tight break-words">
              {t('statOnTheWay', 'Hali yo‘lda')}
            </span>
            <div className="text-2xl sm:text-[26px] max-sm:text-base font-black text-amber-600 tracking-tight tabular-nums">
              {onTheWayCount} <span className="text-sm max-sm:text-[11px] font-bold text-amber-700 dark:text-amber-300">{t('itemsUnit', 'ta')}</span>
            </div>
          </div>
          <div className="w-12 h-12 max-sm:w-8 max-sm:h-8 rounded-2xl max-sm:rounded-xl bg-gradient-to-br from-amber-500 to-amber-600 text-white flex items-center justify-center shadow-lg shadow-amber-500/25 shrink-0 group-hover:scale-105 transition-transform">
            <Clock className="w-6 h-6 max-sm:w-4 max-sm:h-4 stroke-[2.2]" />
          </div>
        </div>

        {/* Card 3: Yetkazildi */}
        <div className="bg-white p-6 max-sm:p-3 rounded-3xl max-sm:rounded-2xl border border-slate-200/80 shadow-xs hover:shadow-md hover:border-emerald-200 transition-all flex items-center justify-between gap-2 group">
          <div className="space-y-1 max-sm:space-y-0.5 min-w-0">
            <span className="text-[11px] max-sm:text-[10px] font-extrabold uppercase tracking-wider text-slate-600 dark:text-slate-300 block sm:truncate max-sm:whitespace-normal max-sm:overflow-visible max-sm:leading-tight break-words">
              {t('statDelivered', 'Yetkazildi')}
            </span>
            <div className="text-2xl sm:text-[26px] max-sm:text-base font-black text-emerald-600 tracking-tight tabular-nums">
              {deliveredCount} <span className="text-sm max-sm:text-[11px] font-bold text-emerald-700 dark:text-emerald-300">{t('itemsUnit', 'ta')}</span>
            </div>
          </div>
          <div className="w-12 h-12 max-sm:w-8 max-sm:h-8 rounded-2xl max-sm:rounded-xl bg-gradient-to-br from-emerald-500 to-teal-600 text-white flex items-center justify-center shadow-lg shadow-emerald-500/25 shrink-0 group-hover:scale-105 transition-transform">
            <CheckCircle2 className="w-6 h-6 max-sm:w-4 max-sm:h-4 stroke-[2.2]" />
          </div>
        </div>

        {/* Card 4: Jami summa */}
        <div className="bg-white p-6 max-sm:p-3 rounded-3xl max-sm:rounded-2xl border border-slate-200/80 shadow-xs hover:shadow-md hover:border-blue-200 transition-all flex items-center justify-between gap-2 group">
          <div className="space-y-1 max-sm:space-y-0.5 min-w-0">
            <span className="text-[11px] max-sm:text-[10px] font-extrabold uppercase tracking-wider text-slate-600 dark:text-slate-300 block sm:truncate max-sm:whitespace-normal max-sm:overflow-visible max-sm:leading-tight break-words">
              {t('statTotalOrderSum', 'Jami buyurtma summasi')}
            </span>
            <div className="text-2xl sm:text-[26px] max-sm:text-sm font-black text-slate-900 tracking-tight tabular-nums">
              {totalOrderSum.toLocaleString()} <span className="text-sm max-sm:text-[10px] font-bold text-slate-600 dark:text-slate-300">{t('sum', 'so‘m')}</span>
            </div>
          </div>
          <div className="w-12 h-12 max-sm:w-8 max-sm:h-8 rounded-2xl max-sm:rounded-xl bg-gradient-to-br from-blue-600 to-indigo-600 text-white flex items-center justify-center shadow-lg shadow-blue-600/25 shrink-0 group-hover:scale-105 transition-transform">
            <Receipt className="w-6 h-6 max-sm:w-4 max-sm:h-4 stroke-[2.2]" />
          </div>
        </div>
      </div>

      {/* Search & Filter Toolbar */}
      <div className="bg-white p-5 max-sm:p-3 rounded-3xl max-sm:rounded-2xl border border-slate-200/80 shadow-xs flex flex-col md:flex-row items-center justify-between gap-4 max-sm:gap-2">
        <div className="relative w-full md:w-96">
          <Search className="w-4 h-4 max-sm:w-3.5 max-sm:h-3.5 text-slate-400 absolute left-4 max-sm:left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            placeholder={t('search', 'Mahsulot yoki yetkazib beruvchi qidirish...')}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-11 max-sm:pl-8 pr-4 py-3 max-sm:py-2 bg-slate-50 border border-slate-200/90 rounded-2xl max-sm:rounded-xl text-xs sm:text-sm max-sm:text-xs font-semibold text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
          />
        </div>

        {/* Filter Pills */}
        <div className="flex items-center space-x-2 max-sm:space-x-1.5 w-full md:w-auto overflow-x-auto md:overflow-x-visible py-1.5 max-sm:py-0.5 px-1 max-sm:px-0 scrollbar-none">
          <button
            onClick={() => setFilterStatus('all')}
            className={`btn-pill-base px-4 max-sm:px-3 py-2.5 max-sm:py-1.5 rounded-2xl max-sm:rounded-xl text-xs sm:text-sm max-sm:text-[11px] ${
              filterStatus === 'all'
                ? 'btn-pill-slate font-black'
                : 'btn-pill-inactive'
            }`}
          >
            <span>{t('filterAllOrders', 'Barcha buyurtmalar')}</span>
            <span className={`px-2 max-sm:px-1.5 py-0.5 rounded-lg text-[11px] max-sm:text-[10px] font-black transition-colors ${
              filterStatus === 'all' ? 'btn-pill-badge-active' : 'btn-pill-badge-inactive'
            }`}>
              {orders.length}
            </span>
          </button>
          <button
            onClick={() => setFilterStatus('Hali yo‘lda')}
            className={`btn-pill-base px-4 max-sm:px-3 py-2.5 max-sm:py-1.5 rounded-2xl max-sm:rounded-xl text-xs sm:text-sm max-sm:text-[11px] ${
              filterStatus === 'Hali yo‘lda'
                ? 'btn-pill-amber font-black'
                : 'btn-pill-inactive'
            }`}
          >
            <span>{t('filterOnTheWay', 'Faqat yo‘ldagilar')}</span>
            <span className={`px-2 max-sm:px-1.5 py-0.5 rounded-lg text-[11px] max-sm:text-[10px] font-black transition-colors ${
              filterStatus === 'Hali yo‘lda' ? 'btn-pill-badge-active' : 'btn-pill-badge-inactive'
            }`}>
              {onTheWayCount}
            </span>
          </button>
          <button
            onClick={() => setFilterStatus('Yetkazildi')}
            className={`btn-pill-base px-4 max-sm:px-3 py-2.5 max-sm:py-1.5 rounded-2xl max-sm:rounded-xl text-xs sm:text-sm max-sm:text-[11px] ${
              filterStatus === 'Yetkazildi'
                ? 'btn-pill-emerald font-black'
                : 'btn-pill-inactive'
            }`}
          >
            <span>{t('filterDelivered', 'Faqat yetkazilganlar')}</span>
            <span className={`px-2 max-sm:px-1.5 py-0.5 rounded-lg text-[11px] max-sm:text-[10px] font-black transition-colors ${
              filterStatus === 'Yetkazildi' ? 'btn-pill-badge-active' : 'btn-pill-badge-inactive'
            }`}>
              {deliveredCount}
            </span>
          </button>
        </div>
      </div>

      {/* Main Orders Table */}
      <div className="bg-white rounded-3xl max-sm:rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
        {isMobile ? (
          <div className="p-2.5 space-y-2">
            {filteredOrders.length === 0 ? (
              <div className="text-center py-8 px-4 text-slate-500 dark:text-slate-300 font-semibold text-xs">
                {cloudHydrationStatus === 'loading' && activeOrders.length === 0 ? (
                  <span data-testid="orders-loading-state">{t('loading', 'Yuklanmoqda...')}</span>
                ) : activeOrders.length === 0 && (cloudErrors?.orders || cloudErrors?.general) ? (
                  <span data-testid="orders-error-state" className="text-rose-600 dark:text-rose-400">
                    {t('ordersLoadError', 'Buyurtmalarni yuklashda xatolik yuz berdi')}
                  </span>
                ) : activeOrders.length === 0 ? (
                  <span data-testid="orders-empty-state">{t('noOrdersYet', 'Hozircha buyurtmalar mavjud emas')}</span>
                ) : (
                  <span data-testid="orders-no-match-state">{t('noOrdersMatch', 'Hech qanday buyurtma topilmadi')}</span>
                )}
              </div>
            ) : (
              filteredOrders.map((o) => {
                const arrivalStr = o.expectedArrivalDate ? (() => {
                  const parts = o.expectedArrivalDate.split('-');
                  return parts.length === 3 ? `${parts[2]}.${parts[1]}.${parts[0]}` : o.expectedArrivalDate;
                })() : '—';
                return (
                  <div key={o.id} className="rounded-xl border border-slate-200/90 bg-slate-50/40 dark:bg-slate-900/30 p-3 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="font-mono font-bold text-blue-600 text-[11px] truncate">{o.id}</span>
                        {o.type === 'customer' && (
                          <span className="text-[10px] font-bold text-purple-700 dark:text-purple-200 bg-purple-50 dark:bg-purple-950/50 border border-purple-200 dark:border-purple-700/50 px-1.5 py-0.5 rounded-md shrink-0">
                            {t('onlineStoreBadge', 'Onlayn Do‘kon')}
                          </span>
                        )}
                      </div>
                      <span
                        data-testid={`order-status-badge-${o.id}`}
                        className={`inline-flex items-center whitespace-nowrap text-[10px] font-bold px-2 py-0.5 rounded-lg border shrink-0 ${getStatusBadge(o.status)}`}
                      >
                        {getStatusLabel(o.status)}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center space-x-2 min-w-0 flex-1">
                        <div className="w-7 h-7 rounded-lg bg-slate-100 text-slate-700 flex items-center justify-center shrink-0">
                          <Package className="w-3.5 h-3.5 text-slate-600" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="font-extrabold text-slate-900 text-xs leading-snug truncate">
                            {o.product || (Array.isArray(o.items) && o.items.length > 0 ? o.items.map(i => `${i.name} (x${i.quantity || 1})`).join(', ') : t('orderNumber', 'Buyurtma'))}
                          </div>
                          <div className="text-[11px] text-slate-500 truncate">
                            {o.supplier || o.customerName || t('supplierOrCustomer', 'Ta’minotchi / Xaridor')}
                            {o.phone ? ` • ${o.phone}` : ''}
                          </div>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <span className="font-black text-slate-900 text-xs tabular-nums">{Number(o.total || 0).toLocaleString()} {t('sum', 'so‘m')}</span>
                      </div>
                    </div>

                    {o.deliveryAddress && (
                      <div className="text-[10px] text-slate-600 dark:text-slate-300 truncate">{o.deliveryAddress}</div>
                    )}

                    <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-200/70 text-[10px] text-slate-500">
                      <div className="flex flex-wrap gap-x-2.5 gap-y-0.5">
                        <span>{t('colOrderQty', 'Miqdor')}: <strong className="text-slate-700">{o.qty || (Array.isArray(o.items) ? `${o.items.length} ${t('typesCountSuffix', 'xil')}` : `1 ${t('unitPiece', 'dona')}`)}</strong></span>
                        <span>{o.date || t('today', 'Bugun')}</span>
                        {o.expectedArrivalDate && <span>→ {arrivalStr}</span>}
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {!isOrderDelivered(o.status) && !isOrderCancelled(o.status) && (
                          <button
                            onClick={async () => {
                              try {
                                const res = await updateOrderStatus(o.id, 'Yetkazildi');
                                if (res?._syncStatus !== 'queued') {
                                  notifySuccess(t('orderDelivered', 'Qabul qilindi'), `Buyurtma #${o.id} yetkazildi deb belgilandi.`);
                                }
                              } catch (err) {
                                notifyError('Xatolik', err?.message || 'Buyurtma holatini saqlab bo‘lmadi.');
                              }
                            }}
                            className="p-1.5 min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg text-slate-500 hover:text-emerald-600 hover:bg-emerald-50 transition-colors cursor-pointer font-bold text-sm leading-none"
                            title="Qabul qildim"
                          >
                            ⊡
                          </button>
                        )}
                        <button
                          onClick={() => setDeletingOrder(o)}
                          className="p-1.5 min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg text-slate-500 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                          title={t('delete', 'O’chirish')}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs sm:text-sm font-sans">
            <thead>
              <tr className="bg-slate-50/90 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 font-extrabold uppercase text-[11px] tracking-wider border-b border-slate-200/80 dark:border-slate-700/80">
                <th className="py-4 px-6">{t('colOrderId', 'Buyurtma ID')}</th>
                <th className="py-4 px-6">{t('colOrderProduct', 'Mahsulot')}</th>
                <th className="py-4 px-6">{t('colOrderSupplier', 'Yetkazib beruvchi')}</th>
                <th className="py-4 px-6">{t('date', 'Sana')}</th>
                <th className="py-4 px-6">{t('colOrderQty', 'Miqdor')}</th>
                <th className="py-4 px-6">{t('colOrderTotal', 'Summa')}</th>
                <th className="py-4 px-6">{t('colOrderArrival', 'Yetib kelish sanasi')}</th>
                <th className="py-4 px-6">{t('colOrderStatus', 'Holat')}</th>
                <th className="py-4 px-6 text-right">{t('actions', 'Amallar')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-medium">
              {filteredOrders.length === 0 ? (
                <tr>
                  <td colSpan="9" className="text-center py-16 text-slate-500 dark:text-slate-300 font-semibold text-sm">
                    {cloudHydrationStatus === 'loading' && activeOrders.length === 0 ? (
                      <span data-testid="orders-loading-state">{t('loading', 'Yuklanmoqda...')}</span>
                    ) : activeOrders.length === 0 && (cloudErrors?.orders || cloudErrors?.general) ? (
                      <span data-testid="orders-error-state" className="text-rose-600 dark:text-rose-400">
                        {t('ordersLoadError', 'Buyurtmalarni yuklashda xatolik yuz berdi')}
                      </span>
                    ) : activeOrders.length === 0 ? (
                      <span data-testid="orders-empty-state">{t('noOrdersYet', 'Hozircha buyurtmalar mavjud emas')}</span>
                    ) : (
                      <span data-testid="orders-no-match-state">{t('noOrdersMatch', 'Hech qanday buyurtma topilmadi')}</span>
                    )}
                  </td>
                </tr>
              ) : (
                filteredOrders.map((o) => (
                  <tr key={o.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-4 px-6 font-mono font-bold text-blue-600 text-xs">
                      {o.id}
                      {o.type === 'customer' && (
                        <span className="block mt-1 text-[10px] font-bold text-purple-700 dark:text-purple-200 bg-purple-50 dark:bg-purple-950/50 border border-purple-200 dark:border-purple-700/50 px-2 py-0.5 rounded-lg w-fit">
                          {t('onlineStoreBadge', 'Onlayn Do‘kon')}
                        </span>
                      )}
                    </td>

                    <td className="py-4 px-6">
                      <div className="flex items-center space-x-3">
                        <div className="w-9 h-9 rounded-xl bg-slate-100 text-slate-700 flex items-center justify-center shrink-0">
                          <Package className="w-4 h-4 text-slate-600" />
                        </div>
                        <div>
                          <div className="font-extrabold text-slate-900 text-sm">
                            {o.product || (Array.isArray(o.items) && o.items.length > 0 ? o.items.map(i => `${i.name} (x${i.quantity || 1})`).join(', ') : t('orderNumber', 'Buyurtma'))}
                          </div>
                          {o.deliveryAddress && (
                            <div className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">
                              {o.deliveryAddress}
                            </div>
                          )}
                        </div>
                      </div>
                    </td>

                    <td className="py-4 px-6">
                      <div className="flex items-center space-x-2 text-slate-700 font-semibold">
                        <Building className="w-3.5 h-3.5 text-slate-500 dark:text-slate-300 shrink-0" />
                        <span>{o.supplier || o.customerName || t('supplierOrCustomer', 'Ta’minotchi / Xaridor')}</span>
                      </div>
                      {o.phone && (
                        <div className="text-[11px] text-slate-600 dark:text-slate-300 pl-5">
                          {o.phone}
                        </div>
                      )}
                    </td>

                    <td className="py-4 px-6 text-slate-500 font-medium">
                      {o.date || t('today', 'Bugun')}
                    </td>

                    <td className="py-4 px-6 font-bold text-slate-700">
                      {o.qty || (Array.isArray(o.items) ? `${o.items.length} ${t('typesCountSuffix', 'xil')}` : `1 ${t('unitPiece', 'dona')}`)}
                    </td>

                    <td className="py-4 px-6 font-black text-slate-900 text-sm">
                      {Number(o.total || 0).toLocaleString()} {t('sum', 'so‘m')}
                    </td>
                    <td className="py-4 px-6 text-slate-500 font-medium text-xs">
                      {o.expectedArrivalDate ? (() => {
                        const parts = o.expectedArrivalDate.split('-');
                        return parts.length === 3 ? `${parts[2]}.${parts[1]}.${parts[0]}` : o.expectedArrivalDate;
                      })() : <span className="text-slate-300">—</span>}
                    </td>

                    <td className="py-4 px-6 whitespace-nowrap">
                      <span
                        data-testid={`order-status-badge-${o.id}`}
                        className={`inline-flex items-center whitespace-nowrap text-xs font-bold px-3 py-1.5 rounded-xl border ${getStatusBadge(o.status)}`}
                      >
                        {getStatusLabel(o.status)}
                      </span>
                    </td>

                    <td className="py-4 px-6 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        {!isOrderDelivered(o.status) && !isOrderCancelled(o.status) && (
                          <button
                            onClick={async () => {
                              try {
                                const res = await updateOrderStatus(o.id, 'Yetkazildi');
                                if (res?._syncStatus !== 'queued') {
                                  notifySuccess(t('orderDelivered', 'Qabul qilindi'), `Buyurtma #${o.id} yetkazildi deb belgilandi.`);
                                }
                              } catch (err) {
                                notifyError('Xatolik', err?.message || 'Buyurtma holatini saqlab bo‘lmadi.');
                              }
                            }}
                            className="p-2 rounded-xl text-slate-400 hover:text-emerald-600 hover:bg-emerald-50 transition-colors cursor-pointer font-bold text-base leading-none"
                            title="Qabul qildim"
                          >
                            ⊡
                          </button>
                        )}
                        <button
                        onClick={() => setDeletingOrder(o)}
                        className="p-2 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                        title={t('delete', 'O’chirish')}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        )}
      </div>

      {/* Delete Order Confirmation Modal */}
      {deletingOrder && (
        <ModalPortal>
          <div className="fixed inset-0 z-[99999] bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-4 max-sm:p-2.5 font-sans select-none animate-in fade-in duration-150">
            <div className="bg-white rounded-3xl max-sm:rounded-2xl p-6 max-sm:p-4 w-full max-w-sm shadow-2xl border border-slate-100 space-y-4 text-center max-sm:max-h-[92dvh] max-sm:overflow-y-auto">
              <div className="w-14 h-14 rounded-2xl bg-rose-50 border border-rose-100 text-rose-600 flex items-center justify-center mx-auto shadow-sm">
                <Trash2 className="w-7 h-7" />
              </div>

              <div className="space-y-1.5">
                <h3 className="font-extrabold text-slate-900 text-base leading-snug">
                  {t('deleteOrderConfirmTitle', 'Buyurtmani o‘chirishni tasdiqlaysizmi?')}
                </h3>
                <p className="text-xs text-slate-600 font-semibold">
                  #{deletingOrder.id} — {deletingOrder.supplier || deletingOrder.customerName || deletingOrder.product || 'Buyurtma'}
                </p>
              </div>

              <div className="flex items-center space-x-3 pt-2">
                <button
                  type="button"
                  onClick={() => setDeletingOrder(null)}
                  className="flex-1 py-3 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs transition-colors cursor-pointer"
                >
                  {t('cancel', 'Bekor qilish')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const targetOrder = deletingOrder;
                    setDeletingOrder(null);
                    if (!targetOrder || isItemPendingDelete(targetOrder.id)) return;

                    // 1. Vaqtincha interfeysdan yashirish (bazaga tegilmaydi)
                    setItemPendingDelete(targetOrder.id, true);

                    // 2. 5 soniyalik bekor qilish bildirishnomasini ko'rsatish
                    showUndoDelete({
                      title: 'Buyurtma o‘chirilmoqda...',
                      seconds: 5,
                      successMessage: 'Buyurtma muvaffaqiyatli o‘chirildi.',
                      persistMeta: {
                        userId: currentUserId,
                        storeId: currentStore?.id,
                        entityType: 'orders',
                        itemId: targetOrder.id
                      },
                      onUndo: () => {
                        setItemPendingDelete(targetOrder.id, false);
                      },
                      onCommit: async () => {
                        try {
                          await deleteOrder(targetOrder.id);
                          setItemPendingDelete(targetOrder.id, false);
                        } catch (err) {
                          setItemPendingDelete(targetOrder.id, false);
                          throw err;
                        }
                      }
                    });
                  }}
                  className="flex-1 py-3 rounded-2xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs shadow-lg shadow-rose-600/25 transition-all cursor-pointer"
                >
                  {t('delete', 'O‘chirish')}
                </button>
              </div>
            </div>
          </div>
        </ModalPortal>
      )}

      {/* Add Order Modal */}
      <QuickActionModal
        type="order"
        isOpen={isAddOrderOpen}
        onClose={() => setIsAddOrderOpen(false)}
      />
    </div>
  );
};
