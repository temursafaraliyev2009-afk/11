// src/pages/ActivityHistory.jsx
import React, { useMemo, useState, useEffect } from 'react';
import {
  Clock,
  Search,
  ShoppingCart,
  Package,
  Receipt,
  ShoppingBag,
  Users,
  Settings,
  Percent,
  Gift,
  Wallet,
  KeyRound,
  RefreshCw,
  ArrowRight,
  RotateCcw
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { useLanguage } from '../context/LanguageContext';
import {
  normalizeActivityRecord,
  filterActivitiesList,
  formatMoneyUZS,
  formatNumberUZS,
  normalizePaymentMethodLabel
} from '../utils/activityUtils';
import {
  isGramUnit,
  resolveProductUnitWeightGrams,
  formatGramUnitDualQty,
  formatDecimalCommaUZ
} from '../utils/weightUtils';

const PAGE_SIZE = 25;

const SNAPSHOT_FIELD_LABELS = {
  name: 'Nomi',
  category: 'Kategoriya',
  unit: "O‘lchov birligi",
  unitWeightGrams: "1 dona og‘irligi (gramm)",
  price: 'Sotish narxi',
  costPrice: 'Tannarx',
  stock: 'Ombor qoldig‘i',
  lowStockThreshold: 'Kam chegarasi',
  sufficientStockThreshold: 'Yetarli chegarasi',
  discountPercent: 'Chegirma (%)',
  effectivePrice: 'Chegirmali narx',
  status: 'Holat',
  total: 'Summa',
  amount: 'Summa',
  paidAmount: 'To‘langan summa',
  totalPaid: 'To‘langan summa',
  remainingAmount: 'Qoldiq summa',
  rentalFee: 'Ijara haqi',
  totalAmount: 'Shartnoma summasi',
  downPayment: 'Boshlang‘ich to‘lov',
  paymentType: 'To‘lov turi',
  date: 'Sana',
  time: 'Vaqt',
  dueDate: 'Muddat',
  note: 'Izoh',
  product: 'Mahsulot',
  productName: 'Mahsulot',
  qty: 'Miqdor',
  supplier: 'Yetkazib beruvchi',
  customerName: 'Mijoz',
  contractNumber: 'Shartnoma #',
  role: 'Lavozim / Rol',
  email: 'Email',
  targetName: 'Taklif qilingan shaxs',
  targetEmail: 'Taklif emaili',
  initialRole: 'Boshlang‘ich rol',
  promoType: 'Aksiya turi',
  mainProduct: 'Asosiy mahsulot',
  mainQty: 'Asosiy miqdor',
  bonusProduct: 'Bonus mahsulot',
  bonusQty: 'Bonus miqdor',
  isActive: 'Faol holat',
  returnedToStock: 'Omborga qaytarildi',
  restoredItemsCount: 'Qaytarilgan tovarlar soni'
};

function formatSnapshotEntryValue(key, val) {
  if (val === null || val === undefined || val === '') return '—';
  if (typeof val === 'boolean') return val ? 'Ha' : 'Yo‘q';
  if (
    ['price', 'costPrice', 'effectivePrice', 'total', 'amount', 'paidAmount', 'totalPaid', 'remainingAmount', 'rentalFee', 'totalAmount', 'downPayment'].includes(key)
  ) {
    return formatMoneyUZS(val);
  }
  if (key === 'discountPercent') return `${Number(val) || 0}%`;
  if (key === 'unitWeightGrams') return `${formatDecimalCommaUZ(val, 3)} gramm`;
  if (key === 'paymentType') return normalizePaymentMethodLabel(val);
  if (typeof val === 'number') return formatNumberUZS(val);
  return String(val);
}

export const ActivityHistory = () => {
  const {
    activities = [],
    employees = [],
    storeConfig,
    currentStore,
    isOwner,
    isEmployee,
    currentUserName,
    currentUserId
  } = useStore();
  const { t } = useLanguage();

  const [selectedUser, setSelectedUser] = useState('all');
  const [selectedActionType, setSelectedActionType] = useState('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [currentPage, setCurrentPage] = useState(1);

  const rawScopedActivities = useMemo(() => {
    return Array.isArray(activities) ? activities : [];
  }, [activities]);

  const baseActivities = useMemo(() => {
    const normalized = rawScopedActivities
      .map(normalizeActivityRecord)
      .filter(Boolean)
      .map((act) => ({
        ...act,
        storeName: act.storeName || (act.storeId === currentStore?.id ? (currentStore?.name || storeConfig.name) : '') || storeConfig.name || ''
      }));

    if (isOwner) return normalized;
    return normalized.filter(
      (act) =>
        (currentUserName && act.user === currentUserName) ||
        (currentUserId && act.userId === currentUserId)
    );
  }, [rawScopedActivities, isOwner, currentUserName, currentUserId, currentStore?.id, currentStore?.name, storeConfig.name]);

  const userFilterOptions = useMemo(() => {
    const set = new Set();
    (employees || []).forEach((e) => {
      if (e?.name) set.add(e.name);
    });
    baseActivities.forEach((act) => {
      if (act?.user) set.add(act.user);
    });
    return Array.from(set);
  }, [employees, baseActivities]);

  const filteredActivities = useMemo(() => {
    return filterActivitiesList(baseActivities, {
      searchQuery,
      selectedUser,
      selectedCategory: 'all',
      selectedActionType,
      selectedStoreId: currentStore?.id || 'all',
      dateFrom,
      dateTo
    });
  }, [baseActivities, searchQuery, selectedUser, selectedActionType, currentStore?.id, dateFrom, dateTo]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, selectedUser, selectedActionType, dateFrom, dateTo]);

  const totalPages = Math.max(1, Math.ceil(filteredActivities.length / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedActivities = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredActivities.slice(start, start + PAGE_SIZE);
  }, [filteredActivities, safePage]);

  const hasActiveFilters = Boolean(
    searchQuery.trim() ||
    selectedUser !== 'all' ||
    selectedActionType !== 'all' ||
    dateFrom ||
    dateTo
  );

  const resetFilters = () => {
    setSearchQuery('');
    setSelectedUser('all');
    setSelectedActionType('all');
    setDateFrom('');
    setDateTo('');
  };

  const getCategoryBadge = (cat) => {
    switch (cat) {
      case 'Savdo':
        return 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200/80 dark:border-emerald-700/40';
      case 'Ombor':
        return 'bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 border-blue-200/80 dark:border-blue-700/40';
      case 'Chegirma':
        return 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-200/80 dark:border-rose-700/40';
      case 'Aksiya':
        return 'bg-purple-50 dark:bg-purple-950/50 text-purple-700 dark:text-purple-200 border-purple-200/80 dark:border-purple-700/50';
      case 'Xarajat':
        return 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700';
      case 'Qarz':
        return 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-200/80 dark:border-amber-700/40';
      case 'Buyurtma':
        return 'bg-purple-50 dark:bg-purple-950/50 text-purple-700 dark:text-purple-200 border-purple-200/80 dark:border-purple-700/50';
      case 'Ijara':
        return 'bg-cyan-50 dark:bg-cyan-950/40 text-cyan-700 dark:text-cyan-300 border-cyan-200/80 dark:border-cyan-700/40';
      case 'Muddatli to‘lov':
      case "Muddatli to'lov":
        return 'bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-200 border-indigo-200/80 dark:border-indigo-700/50';
      case 'Xodimlar':
        return 'bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-200 border-indigo-200/80 dark:border-indigo-700/50';
      default:
        return 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700';
    }
  };

  const getCategoryLabel = (cat) => {
    switch (cat) {
      case 'Savdo': return t('catSales', 'Savdo');
      case 'Ombor': return t('catInventory', 'Ombor');
      case 'Qarz': return t('catDebt', 'Qarz');
      case 'Buyurtma': return t('catOrder', 'Buyurtma');
      case 'Xodimlar': return t('catStaff', 'Xodimlar');
      default: return cat || 'Umumiy';
    }
  };

  const getCategoryIcon = (cat) => {
    switch (cat) {
      case 'Savdo':
        return <ShoppingCart className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-300" />;
      case 'Ombor':
        return <Package className="w-3.5 h-3.5 text-blue-600 dark:text-blue-300" />;
      case 'Chegirma':
        return <Percent className="w-3.5 h-3.5 text-rose-600 dark:text-rose-300" />;
      case 'Aksiya':
        return <Gift className="w-3.5 h-3.5 text-purple-600 dark:text-purple-300" />;
      case 'Xarajat':
        return <Wallet className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300" />;
      case 'Qarz':
        return <Receipt className="w-3.5 h-3.5 text-amber-600 dark:text-amber-300" />;
      case 'Buyurtma':
        return <ShoppingBag className="w-3.5 h-3.5 text-purple-600 dark:text-purple-300" />;
      case 'Ijara':
        return <KeyRound className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-300" />;
      case 'Muddatli to‘lov':
      case "Muddatli to'lov":
        return <Receipt className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-300" />;
      case 'Xodimlar':
        return <Users className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-300" />;
      case 'Sinxron':
        return <RefreshCw className="w-3.5 h-3.5 text-blue-600 dark:text-blue-300" />;
      default:
        return <Settings className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300" />;
    }
  };

  if (isEmployee) {
    return (
      <div className="bg-white rounded-3xl p-12 text-center border border-slate-200/80 shadow-xs max-w-lg mx-auto mt-12 font-sans select-none">
        <div className="w-16 h-16 rounded-2xl bg-amber-50 text-amber-600 flex items-center justify-center mx-auto mb-4 border border-amber-200">
          <Clock className="w-8 h-8" />
        </div>
        <h3 className="text-lg font-black text-slate-800">Ruxsat cheklangan</h3>
        <p className="text-xs text-slate-500 mt-2 font-medium">
          Faoliyat tarixi faqat do‘kon egasi yoki ruxsat berilgan foydalanuvchilar uchun mo‘ljallangan.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6 sm:space-y-8 max-sm:space-y-3 pb-16 max-sm:pb-8 font-sans select-none max-w-[1600px] mx-auto">
      {/* Top Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 max-sm:gap-2">
        <div>
          <h1 className="text-2xl sm:text-3xl max-sm:text-lg max-sm:gap-1.5 font-black text-slate-900 tracking-tight flex items-center gap-3 flex-wrap">
            <span>{t('historyTitle', 'FAOLIYAT TARIXI')}</span>
            <span className="text-xs max-sm:text-[10px] font-black px-3 max-sm:px-2 py-1 max-sm:py-0.5 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-200 rounded-xl max-sm:rounded-lg border border-blue-200 dark:border-blue-700/50 shadow-xs">
              {currentStore?.name || storeConfig.name}
            </span>
          </h1>
          <p className="text-xs max-sm:text-[11px] font-medium text-slate-600 dark:text-slate-300 mt-1 max-sm:mt-0.5">
            Do‘konda kim, qachon va qanday ma’lumotni o‘zgartirganini batafsil ko‘ring.
          </p>
        </div>

        <div className="flex items-center space-x-2.5 max-sm:space-x-2 bg-white px-4 max-sm:px-3 py-2.5 max-sm:py-1.5 rounded-2xl max-sm:rounded-xl border border-slate-200/80 shadow-xs text-xs sm:text-sm max-sm:text-xs font-bold text-slate-700 max-sm:w-full max-sm:justify-center">
          <Clock className="w-4 h-4 max-sm:w-3.5 max-sm:h-3.5 text-blue-600" />
          <span>{t('totalAuditLogs', 'Jami qaydlar')}: {filteredActivities.length} {t('itemsUnit', 'ta')}</span>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="bg-white p-5 max-sm:p-3 rounded-3xl max-sm:rounded-2xl border border-slate-200/80 shadow-xs space-y-3.5 max-sm:space-y-2">
        <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3 max-sm:gap-2">
          <div className="relative w-full lg:w-96">
            <Search className="w-4 h-4 max-sm:w-3.5 max-sm:h-3.5 text-slate-400 absolute left-4 max-sm:left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              placeholder="Foydalanuvchi, mahsulot, amal yoki summa qidirish..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-11 max-sm:pl-8 pr-4 py-2.5 max-sm:py-2 bg-slate-50 border border-slate-200/90 rounded-2xl max-sm:rounded-xl text-xs sm:text-sm max-sm:text-xs font-semibold text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2.5 max-sm:grid max-sm:grid-cols-2 max-sm:gap-1.5 max-sm:w-full">
            {isOwner && (
              <select
                aria-label="Xodim bo‘yicha filtr"
                value={selectedUser}
                onChange={(e) => setSelectedUser(e.target.value)}
                className="px-3.5 py-2.5 max-sm:px-2.5 max-sm:py-1.5 max-sm:w-full bg-slate-50 border border-slate-200 rounded-2xl max-sm:rounded-xl text-xs font-bold text-slate-700 focus:outline-none cursor-pointer"
              >
                <option value="all">{t('filterByUser', 'Xodim bo‘yicha')} ({t('all', 'Barchasi')})</option>
                {userFilterOptions.map((uName) => (
                  <option key={uName} value={uName}>{uName}</option>
                ))}
              </select>
            )}

            <select
              aria-label="Amal turi bo‘yicha filtr"
              value={selectedActionType}
              onChange={(e) => setSelectedActionType(e.target.value)}
              className={`px-3.5 py-2.5 max-sm:px-2.5 max-sm:py-1.5 max-sm:w-full ${!isOwner ? 'max-sm:col-span-2' : ''} bg-slate-50 border border-slate-200 rounded-2xl max-sm:rounded-xl text-xs font-bold text-slate-700 focus:outline-none cursor-pointer`}
            >
              <option value="all">Amal turi (Barchasi)</option>
              <option value="create">Qo‘shish / Yaratish</option>
              <option value="update">Tahrirlash</option>
              <option value="stock">Ombor qoldig‘i</option>
              <option value="discount">Chegirma</option>
              <option value="promotion">Bonus aksiya</option>
              <option value="payment">To‘lov qabuli</option>
              <option value="status">Holat o‘zgarishi</option>
              <option value="cancel">Bekor qilish</option>
              <option value="restore">Qayta tiklash</option>
              <option value="delete">O‘chirish</option>
              <option value="staff">Xodim va takliflar</option>
            </select>
          </div>
        </div>

        {/* Date range row */}
        <div className="flex flex-wrap items-center justify-between gap-3 max-sm:gap-2 pt-2 border-t border-slate-100 text-xs">
          <div className="flex flex-wrap items-center gap-2.5 max-sm:gap-1.5 max-sm:w-full">
            <span className="font-bold text-slate-600 dark:text-slate-300 max-sm:hidden">Sana oralig‘i:</span>
            <input
              type="date"
              aria-label="Boshlanish sanasi"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="px-3 py-1.5 max-sm:px-2 max-sm:py-1.5 max-sm:flex-1 max-sm:min-w-[110px] bg-slate-50 border border-slate-200 rounded-xl text-xs max-sm:text-[11px] font-semibold text-slate-700 focus:outline-none"
            />
            <span className="text-slate-500 dark:text-slate-300 font-bold">—</span>
            <input
              type="date"
              aria-label="Tugash sanasi"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="px-3 py-1.5 max-sm:px-2 max-sm:py-1.5 max-sm:flex-1 max-sm:min-w-[110px] bg-slate-50 border border-slate-200 rounded-xl text-xs max-sm:text-[11px] font-semibold text-slate-700 focus:outline-none"
            />
          </div>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Filtrlarni tozalash</span>
            </button>
          )}
        </div>
      </div>

      {/* Main Activity Log Feed */}
      <div className="bg-white rounded-3xl max-sm:rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
        <div className="divide-y divide-slate-100">
          {paginatedActivities.length === 0 ? (
            <div className="text-center py-16 max-sm:py-10 text-slate-500 dark:text-slate-300 font-semibold text-sm max-sm:text-xs">
              Hech qanday faoliyat yozuvi topilmadi
            </div>
          ) : (
            paginatedActivities.map((act) => {
              const beforeEntries = act.before && typeof act.before === 'object' ? Object.entries(act.before) : [];
              const afterEntries = act.after && typeof act.after === 'object' ? Object.entries(act.after) : [];
              const hasChanges = Array.isArray(act.changes) && act.changes.length > 0;
              const hasItems = Array.isArray(act.items) && act.items.length > 0;
              const hasTotals = act.totals && typeof act.totals === 'object' && Object.keys(act.totals).length > 0;
              const showSnapshots = !hasChanges && (beforeEntries.length > 0 || afterEntries.length > 0);
              const hasInlineDetails = Boolean(
                hasChanges ||
                showSnapshots ||
                hasItems ||
                hasTotals ||
                act.reason ||
                act.paymentType
              );

              return (
                <div
                  key={act.id}
                  data-testid={`activity-row-${act.id}`}
                  className="p-5 sm:p-6 max-sm:p-3 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors space-y-3.5 max-sm:space-y-2"
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 max-sm:gap-1.5">
                    <div className="flex items-start space-x-4 max-sm:space-x-2.5 min-w-0">
                      <div
                        className={`w-11 h-11 max-sm:w-8 max-sm:h-8 rounded-2xl max-sm:rounded-xl ${act.bg || 'bg-blue-600'} text-white font-black text-sm max-sm:text-xs flex items-center justify-center shadow-md shadow-blue-500/20 shrink-0 mt-0.5`}
                      >
                        {act.initial || act.user?.charAt(0)}
                      </div>

                      <div className="space-y-1.5 max-sm:space-y-1 min-w-0 flex-1">
                        <div className="flex items-center gap-2 max-sm:gap-1 flex-wrap">
                          <span className="font-extrabold text-slate-900 text-sm max-sm:text-xs">{act.user}</span>
                          {act.actorRole && (
                            <span className="text-[10px] font-bold px-2 max-sm:px-1.5 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                              {act.actorRole}
                            </span>
                          )}
                          <span className={`text-[10px] uppercase font-extrabold px-2.5 max-sm:px-1.5 py-0.5 rounded-lg max-sm:rounded-md border flex items-center gap-1.5 max-sm:gap-1 ${getCategoryBadge(act.category)}`}>
                            {getCategoryIcon(act.category)}
                            <span>{getCategoryLabel(act.category)}</span>
                          </span>
                          {act.storeName && (
                            <span className="max-sm:hidden text-[10px] font-bold px-2 py-0.5 rounded-md bg-blue-50/70 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 border border-blue-200/60 dark:border-blue-700/40">
                              {act.storeName}
                            </span>
                          )}
                          {act.paymentType && (
                            <span className="text-[10px] font-extrabold px-2 max-sm:px-1.5 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700">
                              {act.paymentType}
                            </span>
                          )}
                          {act.status && (act.status === 'Bekor qilingan' || act.status === 'O‘chirilgan' || act.status === 'Rad etildi' || act.status === 'Bekor qilindi') && (
                            <span className="text-[10px] font-extrabold px-2 max-sm:px-1.5 py-0.5 rounded-md bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border border-rose-200/70 dark:border-rose-700/40">
                              {act.status}
                            </span>
                          )}
                        </div>

                        <div className="text-xs sm:text-sm max-sm:text-xs font-bold text-slate-800 flex items-center gap-2 max-sm:gap-1 flex-wrap">
                          <span>{act.action}</span>
                          {act.entityName && !String(act.action || '').includes(act.entityName) && (
                            <span className="text-xs font-extrabold text-blue-700 dark:text-blue-300">
                              • {act.entityName}
                            </span>
                          )}
                        </div>

                        {act.detail && (
                          <div className="text-xs max-sm:text-[11px] text-slate-600 dark:text-slate-300 font-medium break-words">
                            {act.detail}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex sm:flex-col items-center sm:items-end justify-between sm:justify-start text-xs max-sm:text-[11px] text-slate-600 dark:text-slate-300 font-semibold shrink-0 pl-15 sm:pl-0 max-sm:pl-10 max-sm:w-full max-sm:pt-0.5">
                      <div className="text-slate-700 dark:text-slate-200 font-bold tabular-nums">{act.exactTime || act.time}</div>
                      <div className="text-[11px] max-sm:text-[10px] text-slate-600 dark:text-slate-300 mt-0.5 max-sm:mt-0 tabular-nums">{act.date}</div>
                    </div>
                  </div>

                  {/* Barcha batafsil ma'lumotlar har doim bevosita ko'rinib turadi */}
                  {hasInlineDetails && (
                    <div
                      data-testid={`activity-details-${act.id}`}
                      className="sm:ml-15 p-3.5 max-sm:p-3 rounded-2xl bg-slate-50/80 dark:bg-slate-900/50 border border-slate-200/70 dark:border-slate-800 space-y-3 text-xs"
                    >
                      {act.reason && (
                        <div className="text-xs text-slate-700 dark:text-slate-200">
                          <span className="font-bold text-slate-600 dark:text-slate-300 mr-1.5">Sabab:</span>
                          <span className="font-semibold">{act.reason}</span>
                        </div>
                      )}

                      {/* O'zgarishlar (Oldingi va Yangi qiymatlar alohida va farq bilan) */}
                      {hasChanges && (
                        <div className="rounded-xl border border-slate-200/80 dark:border-slate-700/80 overflow-hidden bg-white dark:bg-slate-800/60">
                          <div className="px-3 py-1.5 bg-slate-100/80 dark:bg-slate-800 text-[10px] font-extrabold uppercase tracking-wider text-slate-600 dark:text-slate-300 border-b border-slate-200/70 dark:border-slate-700">
                            O‘zgarishlar
                          </div>
                          <div className="divide-y divide-slate-100 dark:divide-slate-700/60">
                            {act.changes.map((ch, idx) => (
                              <div key={idx} className="px-3 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                                <span className="font-bold text-slate-700 dark:text-slate-200">{ch.label || ch.field}</span>
                                <div className="flex items-center flex-wrap gap-2">
                                  <span className="px-2 py-0.5 rounded-md bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border border-rose-200/70 dark:border-rose-700/40 font-semibold">
                                    Oldingi: {String(ch.before ?? '—')}
                                  </span>
                                  <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                  <span className="px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-700/40 font-bold">
                                    Yangi: {String(ch.after ?? '—')}
                                  </span>
                                  {ch.diff && (
                                    <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200 font-extrabold">
                                      Farq: {ch.diff}
                                    </span>
                                  )}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Qo'shish / O'chirish / Holat snapshotlari */}
                      {showSnapshots && (
                        <div className={`grid grid-cols-1 ${beforeEntries.length > 0 && afterEntries.length > 0 ? 'md:grid-cols-2' : ''} gap-2.5`}>
                          {beforeEntries.length > 0 && (
                            <div className="p-3 rounded-xl bg-rose-50/50 dark:bg-rose-950/25 border border-rose-200/70 dark:border-rose-800/40 space-y-1">
                              <div className="text-[10px] font-extrabold uppercase tracking-wider text-rose-800 dark:text-rose-200">
                                Oldingi qiymatlar
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1">
                                {beforeEntries.map(([k, v]) => (
                                  <div key={k} className="flex items-center justify-between gap-2 text-xs">
                                    <span className="text-slate-600 dark:text-slate-300 font-medium">{SNAPSHOT_FIELD_LABELS[k] || k}:</span>
                                    <span className="font-bold text-slate-900 dark:text-slate-100">{formatSnapshotEntryValue(k, v)}</span>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}

                          {afterEntries.length > 0 && (
                            <div className="p-3 rounded-xl bg-emerald-50/50 dark:bg-emerald-950/25 border border-emerald-200/70 dark:border-emerald-800/40 space-y-1">
                              <div className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-800 dark:text-emerald-200">
                                Yangi qiymatlar
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1">
                                {afterEntries.map(([k, v]) => (
                                  <div key={k} className="flex items-center justify-between gap-2 text-xs">
                                    <span className="text-slate-600 dark:text-slate-300 font-medium">{SNAPSHOT_FIELD_LABELS[k] || k}:</span>
                                    <span className="font-bold text-slate-900 dark:text-slate-100">{formatSnapshotEntryValue(k, v)}</span>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Mahsulotlar ro'yxati (barcha mahsulotlar darhol ko'rinadi) */}
                      {hasItems && (
                        <div className="rounded-xl border border-slate-200/80 dark:border-slate-700/80 overflow-hidden bg-white dark:bg-slate-800/60">
                          <div className="px-3 py-1.5 bg-slate-100/80 dark:bg-slate-800 text-[10px] font-extrabold uppercase tracking-wider text-slate-600 dark:text-slate-300 border-b border-slate-200/70 dark:border-slate-700">
                            Mahsulotlar ro‘yxati ({act.items.length} ta)
                          </div>
                          <div className="divide-y divide-slate-100 dark:divide-slate-700/60">
                            {act.items.map((it, idx) => (
                              <div key={idx} className="px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                                <div className="font-bold text-slate-800 dark:text-slate-100 flex items-center flex-wrap gap-1.5">
                                  <span>{idx + 1}. {it.name || it.productName || 'Mahsulot'}</span>
                                  {it.isBonus && (
                                    <span className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-purple-50 dark:bg-purple-950/50 text-purple-700 dark:text-purple-200 border border-purple-200/70 dark:border-purple-700/40">
                                      BONUS (0 so‘m)
                                    </span>
                                  )}
                                  {Number(it.discountPercent) > 0 && !it.isBonus && (
                                    <span className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300">
                                      −{it.discountPercent}%{!it.isWeighted && it.originalPrice > it.discountedPrice ? ` (${formatMoneyUZS(it.originalPrice)} → ${formatMoneyUZS(it.discountedPrice)})` : ''}
                                    </span>
                                  )}
                                </div>
                                <div className="text-slate-600 dark:text-slate-300 font-semibold flex items-center gap-3 max-sm:flex-wrap max-sm:gap-x-3 max-sm:gap-y-1">
                                  <span>
                                    {it.isWeighted
                                      ? `${it.weightGrams} gramm (1 kg: ${formatMoneyUZS(it.pricePerKg)})`
                                      : (it.isGramUnitSale || isGramUnit(it.unit))
                                        ? (() => {
                                            const uw = resolveProductUnitWeightGrams(it.unitWeightGrams);
                                            const sg = it.soldGrams !== undefined && it.soldGrams !== null
                                              ? (Number(it.soldGrams) || 0)
                                              : Math.round((Number(it.qty) || 0) * uw * 100) / 100;
                                            const sp = Number(it.unitStandardPrice ?? it.price) || 0;
                                            return `${formatGramUnitDualQty(it.qty, sg)} (1 dona = ${formatDecimalCommaUZ(uw, 3)} gramm: ${formatMoneyUZS(sp)})`;
                                          })()
                                        : `${formatNumberUZS(it.qty)} ${it.unit || 'dona'} × ${formatMoneyUZS(it.price)}`}
                                  </span>
                                  <span className="font-extrabold text-slate-900 dark:text-slate-100">
                                    {it.isBonus ? '0 so‘m' : formatMoneyUZS(it.total)}
                                  </span>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Summalar va to'lov tafsiloti */}
                      {hasTotals && (
                        <div className="flex flex-wrap items-center gap-3 px-3 py-2 rounded-xl bg-white dark:bg-slate-800/70 border border-slate-200/70 dark:border-slate-700/70">
                          {act.totals.autoTotal !== undefined && (
                            <span className="font-semibold text-slate-600 dark:text-slate-300">
                              Avtomatik summa: <strong className="text-slate-900 dark:text-slate-100">{formatMoneyUZS(act.totals.autoTotal)}</strong>
                            </span>
                          )}
                          {act.totals.agreedTotal !== undefined && (
                            <span className="font-semibold text-slate-600 dark:text-slate-300">
                              Kelishilgan summa: <strong className="text-blue-700 dark:text-blue-300">{formatMoneyUZS(act.totals.agreedTotal)}</strong>
                            </span>
                          )}
                          {act.totals.finalTotal !== undefined && (
                            <span className="font-semibold text-slate-600 dark:text-slate-300">
                              Yakuniy summa: <strong className="text-emerald-700 dark:text-emerald-300">{formatMoneyUZS(act.totals.finalTotal)}</strong>
                            </span>
                          )}
                          {act.totals.paidAmount !== undefined && (
                            <span className="font-semibold text-slate-600 dark:text-slate-300">
                              To‘langan: <strong className="text-slate-900 dark:text-slate-100">{formatMoneyUZS(act.totals.paidAmount)}</strong>
                            </span>
                          )}
                          {act.totals.remainingAmount !== undefined && (
                            <span className="font-semibold text-slate-600 dark:text-slate-300">
                              Qoldiq: <strong className="text-amber-700 dark:text-amber-300">{formatMoneyUZS(act.totals.remainingAmount)}</strong>
                            </span>
                          )}
                          {act.paymentType && (
                            <span className="font-semibold text-slate-600 dark:text-slate-300">
                              To‘lov turi: <strong className="text-slate-900 dark:text-slate-100">{act.paymentType}</strong>
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Pagination Footer */}
        {filteredActivities.length > PAGE_SIZE && (
          <div className="px-5 py-3.5 border-t border-slate-100 flex items-center justify-between text-xs font-bold text-slate-600 dark:text-slate-300">
            <span>
              {(safePage - 1) * PAGE_SIZE + 1}–{Math.min(safePage * PAGE_SIZE, filteredActivities.length)} / {filteredActivities.length} ta
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
              >
                Oldingi
              </button>
              <span className="px-2">
                {safePage} / {totalPages}
              </span>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
              >
                Keyingi
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
