// src/pages/Dashboard.jsx
import React, { useState, useMemo, useEffect } from 'react';
import { StatCard } from '../components/StatCard';
import {
  ShoppingCart,
  UserPlus,
  Package,
  ShoppingBag,
  ArrowRight,
  ChevronDown,
  Sparkles,
  TrendingUp,
  AlertCircle,
  Wallet
} from 'lucide-react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  PieChart,
  Pie,
  Cell
} from 'recharts';
import { useAuth } from '../context/AuthContext';
import { useStore } from '../context/StoreContext';
import { useLanguage } from '../context/LanguageContext';
import { QuickActionModal } from '../components/QuickActionModal';
import { StoreIcon } from '../components/StoreIcon';
import { getLocalDateString, getOffsetDateString, getTashkentHour } from '../utils/dateUtils';
import { resolveProductStatus } from '../utils/stockThresholdUtils';
import {
  isGramUnit,
  isGramUnitProduct,
  resolveProductUnitWeightGrams,
  roundStockQty,
  formatGramUnitDualQty,
  formatProductStockDisplay,
  formatSaleItemQtyDisplay
} from '../utils/weightUtils';
import {
  isReturnedSale,
  isDebtCollectionSale,
  getSaleFinancials,
  aggregateSalesFinancials,
  formatChartAxisNumber,
  calculateGrowthMetrics,
  getPaidSaleBreakdownLines,
  calculateReportPeriodExpenses
} from '../utils/financeUtils.js';

export const Dashboard = ({ setActiveTab }) => {
  const { user } = useAuth();
  const {
    storeConfig,
    products,
    debts,
    orders,
    activities,
    stats,
    currentStore,
    sales = [],
    expenses = [],
    isOwner,
    isEmployee,
    isDebtsAllowed,
    isInstallmentAllowed,
    installmentStats,
    currentUserName,
    currentUserId
  } = useStore();

  const { t } = useLanguage();

  const expandedStorageKey = `savatchi_${currentUserId || 'guest'}_${currentStore?.id || 'default'}_today_sales_expanded`;
  const [isTodaySalesExpanded, setIsTodaySalesExpanded] = useState(() => {
    try {
      return sessionStorage.getItem(expandedStorageKey) === 'true';
    } catch (e) {
      return false;
    }
  });
  useEffect(() => {
    try {
      setIsTodaySalesExpanded(sessionStorage.getItem(expandedStorageKey) === 'true');
    } catch (e) {
      setIsTodaySalesExpanded(false);
    }
  }, [expandedStorageKey]);

  const setExpandedState = (next) => {
    const resolved = Boolean(next);
    setIsTodaySalesExpanded(resolved);
    try {
      if (resolved) {
        sessionStorage.setItem(expandedStorageKey, 'true');
      } else {
        sessionStorage.removeItem(expandedStorageKey);
      }
    } catch (e) {}
  };
  const [quickModalType, setQuickModalType] = useState(null); // 'sale' | 'debt' | 'product' | 'order'

  // Store-type revenue scale (kept for fallback when no real data)
  const storeRevenueScale = useMemo(() => {
    const avgPrice = storeConfig.sampleProducts?.length
      ? storeConfig.sampleProducts.reduce((sum, p) => sum + (p.price || 0), 0) / storeConfig.sampleProducts.length
      : 25000;
    const foodBaseline = 20000;
    const ratio = avgPrice / foodBaseline;
    return Math.min(15, Math.max(0.8, ratio));
  }, [storeConfig]);

  // Real today's sales from shared state (00:00 inclusive - ertangi 00:00 exclusive, Asia/Tashkent)
  const today = useMemo(() => getLocalDateString(), []);
  const isEntryOnTashkentDay = (entry, dayStr) => {
    if (!entry) return false;
    if (entry.date) return getLocalDateString(entry.date) === dayStr;
    if (entry.createdAt) return getLocalDateString(entry.createdAt) === dayStr;
    return dayStr === today;
  };
  const getEntryTashkentHour = (entry) => {
    if (entry?.time !== undefined && entry?.time !== null && String(entry.time).trim() !== '') {
      const h = parseInt(String(entry.time).trim().split(':')[0], 10);
      if (!isNaN(h) && h >= 0 && h <= 23) return h;
    }
    if (entry?.date && typeof entry.date === 'string' && entry.date.includes('T')) {
      return getTashkentHour(entry.date);
    }
    if (entry?.createdAt) {
      return getTashkentHour(entry.createdAt);
    }
    if (entry?.updatedAt) {
      return getTashkentHour(entry.updatedAt);
    }
    return 12;
  };
  const formatHourOnlyLabel = (entry) => `${String(getEntryTashkentHour(entry)).padStart(2, '0')}:00`;

  const todaySalesList = useMemo(() => {
    return sales.filter(s => {
      if (!s || !isEntryOnTashkentDay(s, today) || isReturnedSale(s) || isDebtCollectionSale(s)) return false;
      return true;
    });
  }, [sales, today]);
  
  // Bugungi tovar savdolari soni
  const todaySalesCount = todaySalesList.length;

  // Bugungi to'lov turlari va yalpi foyda (financeUtils / aggregateSalesFinancials bilan bir xil formula)
  const todayAllSalesList = useMemo(() => {
    return sales.filter(s => s && isEntryOnTashkentDay(s, today) && !isReturnedSale(s));
  }, [sales, today]);

  const todayFinSummary = useMemo(() => {
    return aggregateSalesFinancials(todayAllSalesList, products, today);
  }, [todayAllSalesList, products, today]);

  const todayCashSales = todayFinSummary.cashSales;
  const todayCardSales = todayFinSummary.cardSales;
  const todayTransferSales = todayFinSummary.transferSales || 0;
  const todayGrossProfit = todayFinSummary.grossProfit;

  // MUHIM: Bugungi haqiqiy pul tushumi (kassa kirimi)
  // Muddatli shartnomaning to'liq narxi (6M) emas, faqat haqiqatda qabul qilingan summalar
  const todaySalesAmount = todayFinSummary.cashReceipts;

  // Bugungi xarajatlar (faqat bugungi Asia/Tashkent sanasi)
  const todayExpensesList = useMemo(() => {
    return (Array.isArray(expenses) ? expenses : []).filter(e => e && isEntryOnTashkentDay(e, today));
  }, [expenses, today]);
  const todayExpensesTotal = useMemo(() => {
    return calculateReportPeriodExpenses(todayExpensesList, 'Bugun');
  }, [todayExpensesList]);
  // Bugungi foyda = bugungi yalpi foyda - bugungi qo'shimcha xarajatlar (faqat bir marta ayriladi)
  const todayProfitAfterExpenses = todayGrossProfit - todayExpensesTotal;

  // Bugungi pul tushumi yozuvlari (grafik uchun — faqat haqiqiy kassa kirimi > 0 bo'lgan tranzaksiyalar)
  const todayCashFlowEntries = useMemo(() => {
    return todayAllSalesList.map(s => {
      const fin = getSaleFinancials(s, products);
      return { ...s, cashAmount: fin.cashReceipt };
    }).filter(s => s.cashAmount > 0);
  }, [todayAllSalesList, products]);

  // Bugun sotilgan mahsulotlar bo'yicha ma'lumotlar
  const todayProductsBreakdown = useMemo(() => {
    const map = {};
    todaySalesList.forEach(s => {
      const entryLines = (Array.isArray(s.items) && s.items.length > 0)
        ? getPaidSaleBreakdownLines(s)
        : [s];
      entryLines.forEach(it => {
        const name = it.productName || it.product || 'Noma\'lum mahsulot';
        const itUnit = it.unit || 'dona';
        const isGram = it.isGramUnitSale === true || isGramUnit(itUnit);
        if (!map[name]) {
          map[name] = {
            name,
            qty: 0,
            soldGrams: 0,
            isGramUnitSale: isGram,
            unit: itUnit,
            total: 0,
            emoji: it.emoji || '📦'
          };
        }
        const q = Number(it.qty) || 0;
        map[name].qty = roundStockQty(map[name].qty + (q > 0 ? q : 1));
        if (isGram) {
          map[name].isGramUnitSale = true;
          const uw = resolveProductUnitWeightGrams(it.unitWeightGrams);
          const sg = it.soldGrams !== undefined && it.soldGrams !== null
            ? (Number(it.soldGrams) || 0)
            : Math.round((q > 0 ? q : 1) * uw * 100) / 100;
          map[name].soldGrams += sg;
        }
        map[name].total += Number(it.total) || 0;
      });
    });
    return Object.values(map).sort((a, b) => b.total - a.total);
  }, [todaySalesList]);

  // All-time merchandise sales stats (filtered up to today, excluding future, returns, and debt collections)
  const validAllSales = useMemo(() => {
    return sales.filter(s => {
      if (!s || isReturnedSale(s) || isDebtCollectionSale(s)) return false;
      const sDate = s.date || today;
      if (sDate > today) return false;
      return true;
    });
  }, [sales, today]);
  const allSalesAmount = useMemo(() => validAllSales.reduce((sum, s) => sum + (Number(s.total) || 0), 0), [validAllSales]);
  const allSalesCount = validAllSales.length;

  // Barcha kunlar uchun haqiqiy pul tushumi yozuvlari (grafik uchun)
  const allCashFlowEntries = useMemo(() => {
    return sales.filter(s => {
      if (!s || isReturnedSale(s)) return false;
      const sDate = s.date || today;
      if (sDate > today) return false;
      return true;
    }).map(s => {
      const fin = getSaleFinancials(s, products);
      return { ...s, cashAmount: fin.cashReceipt };
    }).filter(s => s.cashAmount > 0);
  }, [sales, today, products]);
  const allCashTotal = useMemo(() => allCashFlowEntries.reduce((sum, s) => sum + s.cashAmount, 0), [allCashFlowEntries]);
  const allCashCount = allCashFlowEntries.length;

  // Kechagi kassa kirimi va sof foyda bilan solishtirish
  const { salesGrowthMetrics, profitGrowthMetrics } = useMemo(() => {
    const yesterdayStr = getOffsetDateString(-1);
    const yesterdayAllSales = sales.filter(s => s && isEntryOnTashkentDay(s, yesterdayStr) && !isReturnedSale(s));
    const yesterdayFin = aggregateSalesFinancials(yesterdayAllSales, products, yesterdayStr);
    const yesterdayExpensesTotal = (Array.isArray(expenses) ? expenses : [])
      .filter(e => e && isEntryOnTashkentDay(e, yesterdayStr))
      .reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
    const yesterdayProfitAfterExpenses = yesterdayFin.grossProfit - yesterdayExpensesTotal;
    return {
      salesGrowthMetrics: calculateGrowthMetrics(todaySalesAmount, yesterdayFin.cashReceipts),
      profitGrowthMetrics: calculateGrowthMetrics(todayProfitAfterExpenses, yesterdayProfitAfterExpenses)
    };
  }, [todaySalesAmount, todayProfitAfterExpenses, sales, products, expenses]);

  // Compact 'Bugungi savdo grafikasi' data
  const compactSalesChartData = useMemo(() => {
    const sortedToday = [...todayCashFlowEntries].sort((a, b) => (a.time || '').localeCompare(b.time || ''));

    if (sortedToday.length === 0) {
      return [
        { time: '08:00', fullDate: today, clockTime: '08:00', product: '', amount: 0 },
        { time: '12:00', fullDate: today, clockTime: '12:00', product: '', amount: 0 },
        { time: '16:00', fullDate: today, clockTime: '16:00', product: '', amount: 0 },
        { time: '20:00', fullDate: today, clockTime: '20:00', product: '', amount: 0 },
      ];
    }

    if (sortedToday.length === 1) {
      const s = sortedToday[0];
      return [
        { time: '08:00', fullDate: today, clockTime: '08:00', product: 'Boshlanish', amount: 0 },
        {
          time: s.time || '12:00',
          fullDate: s.date || today,
          clockTime: s.time || '',
          product: s.product || '',
          qty: s.qty,
          unit: s.unit,
          ...(s.isGramUnitSale ? {
            isGramUnitSale: true,
            soldGrams: s.soldGrams,
            unitWeightGrams: s.unitWeightGrams
          } : {}),
          seller: s.seller,
          paymentType: s.paymentType,
          amount: s.cashAmount
        }
      ];
    }

    return sortedToday.map((s, idx) => ({
      time: s.time || `T-${idx + 1}`,
      fullDate: s.date || today,
      clockTime: s.time || '',
      product: s.product || '',
      qty: s.qty,
      unit: s.unit,
      ...(s.isGramUnitSale ? {
        isGramUnitSale: true,
        soldGrams: s.soldGrams,
        unitWeightGrams: s.unitWeightGrams
      } : {}),
      seller: s.seller,
      paymentType: s.paymentType,
      amount: s.cashAmount
    }));
  }, [todayCashFlowEntries, today]);

  // Top products pie/donut data — from real sales aggregation
  const pieData = useMemo(() => {
    const COLORS = ['#10B981', '#3B82F6', '#06B6D4', '#8B5CF6', '#F59E0B', '#EC4899'];
    const activeValidSales = sales.filter(s => s && !isReturnedSale(s) && (s.date || today) <= today);
    if (activeValidSales.length === 0) {
      return [
        { name: "Ma'lumot yo'q", value: 1, percentage: '100%', color: '#CBD5E1' },
      ];
    }
    // Aggregate sales by product name
    const productMap = {};
    activeValidSales.forEach(s => {
      const entryLines = (Array.isArray(s.items) && s.items.length > 0)
        ? getPaidSaleBreakdownLines(s)
        : [s];
      entryLines.forEach(it => {
        const name = it.productName || it.product || 'Noma\'lum';
        if (!productMap[name]) productMap[name] = 0;
        productMap[name] += Number(it.qty) || 1;
      });
    });
    const sorted = Object.entries(productMap).sort((a, b) => b[1] - a[1]);
    const topItems = sorted.slice(0, 5);
    const othersQty = sorted.slice(5).reduce((s, [, v]) => s + v, 0);
    const totalQty = sorted.reduce((s, [, v]) => s + v, 0);
    const result = topItems.map(([name, value], i) => ({
      name,
      value,
      percentage: totalQty > 0 ? `${Math.round((value / totalQty) * 100)}%` : '0%',
      color: COLORS[i % COLORS.length]
    }));
    if (othersQty > 0) {
      result.push({
        name: 'Boshqalar',
        value: othersQty,
        percentage: `${Math.round((othersQty / totalQty) * 100)}%`,
        color: '#CBD5E1'
      });
    }
    return result;
  }, [sales, storeConfig]);

  // Custom Chart Tooltip
  const CustomChartTooltip = ({ active, payload }) => {
    if (active && payload && payload.length) {
      const data = payload[0].payload;
      return (
        <div className="bg-white px-3.5 py-2.5 rounded-2xl shadow-xl border border-slate-100 text-center font-sans space-y-0.5">
          <div className="text-[10px] text-slate-600 dark:text-slate-300 font-extrabold uppercase">
            {data.fullDate ? `${data.fullDate} ${data.clockTime || ''}`.trim() : data.time}
          </div>
          {data.product && data.product !== 'Boshlanish' && (
            <div className="text-[11px] font-bold text-slate-800 truncate max-w-[200px] mx-auto">
              {data.product}{' '}
              {data.qty
                ? (data.isGramUnitSale || isGramUnit(data.unit)
                    ? `(${formatSaleItemQtyDisplay(data)})`
                    : `(${data.qty} ${data.unit || 'dona'})`)
                : ''}
            </div>
          )}
          {data.paymentType && (
            <div className="text-[10px] font-semibold text-slate-500">
              To‘lov: <span className="font-bold text-slate-700">{data.paymentType}</span>
            </div>
          )}
          <div className="text-xs sm:text-sm font-black text-emerald-600">
            {payload[0].value.toLocaleString()} {t('sum', 'so‘m')}
          </div>
        </div>
      );
    }
    return null;
  };

  const getStatusBadge = (status) => {
    if (status === 'Yetarli') {
      return 'bg-emerald-50 text-emerald-600 border border-emerald-100/80';
    }
    if (status === 'Kam') {
      return 'bg-amber-50 text-amber-600 border border-amber-100/80';
    }
    return 'bg-rose-50 text-rose-600 border border-rose-100/80';
  };

  const getStatusLabel = (status) => {
    if (status === 'Yetarli') return t('statusInStock', 'Yetarli');
    if (status === 'Kam') return t('statusLow', 'Kam');
    return t('statusOut', 'Tugagan');
  };

  const userName = user?.displayName ? user.displayName.split(' ')[0] : (currentUserName || 'Foydalanuvchi');
  const storeType = currentStore?.type || storeConfig.id || 'food';

  const visibleActivities = useMemo(() => {
    if (isOwner) return activities;
    return activities.filter(act =>
      (currentUserName && act.user === currentUserName) ||
      (currentUserId && act.userId === currentUserId)
    );
  }, [activities, isOwner, currentUserName, currentUserId]);

  // Real alerts calculated dynamically from actual products, debts, and orders
  const effectiveStoreType = currentStore?.type || storeConfig?.id;
  const realAlerts = useMemo(() => {
    const list = [];
    (products || []).forEach(p => {
      const resolvedStatus = resolveProductStatus(p, p.storeType || effectiveStoreType);
      if (resolvedStatus === 'Tugagan') {
        list.push({
          id: `alert-stock-out-${p.id}`,
          dotColor: 'bg-rose-500',
          dotText: '!',
          title: `${p.name} — omborda tugagan`,
          subtitle: `Zaxira 0 ${p.unit || 'dona'}`,
          subtitleColor: 'text-rose-500'
        });
      } else if (resolvedStatus === 'Kam') {
        list.push({
          id: `alert-stock-low-${p.id}`,
          dotColor: 'bg-amber-500',
          dotText: '!',
          title: `${p.name} — ${isGramUnitProduct(p) ? formatProductStockDisplay(p) : `${p.stock} ${p.unit || 'dona'}`} qoldi`,
          subtitle: 'Kam miqdorda',
          subtitleColor: 'text-amber-500'
        });
      }
    });

    (debts || []).forEach(d => {
      if (!d.isPaid && (Number(d.amount) || 0) > 0) {
        if (d.status === 'Kechikkan' || (d.dueDate && d.dueDate < today)) {
          list.push({
            id: `alert-debt-overdue-${d.id}`,
            dotColor: 'bg-rose-500',
            dotText: 'Q',
            title: `${d.name} — ${(Number(d.amount) || 0).toLocaleString()} so‘m qarz`,
            subtitle: 'Muddati kechikkan',
            subtitleColor: 'text-rose-500'
          });
        } else if (d.status === 'Bugun to‘lanishi kerak' || d.dueDate === today) {
          list.push({
            id: `alert-debt-today-${d.id}`,
            dotColor: 'bg-amber-500',
            dotText: 'Q',
            title: `${d.name} — ${(Number(d.amount) || 0).toLocaleString()} so‘m qarz`,
            subtitle: 'Bugun to‘lanishi kerak',
            subtitleColor: 'text-amber-600'
          });
        }
      }
    });

    (orders || []).forEach(o => {
      // Kechikkan buyurtma: expectedArrivalDate o'tib ketgan, hali yetkazilmagan, bekor qilinmagan
      if (
        o.expectedArrivalDate &&
        o.expectedArrivalDate < today &&
        o.status !== 'Yetkazildi' &&
        o.status !== 'Bekor qilindi'
      ) {
        const arrParts = o.expectedArrivalDate.split('-');
        const arrFormatted = arrParts.length === 3
          ? `${arrParts[2]}.${arrParts[1]}.${arrParts[0]}`
          : o.expectedArrivalDate;
        const daysLate = Math.max(1, Math.floor(
          (new Date(today) - new Date(o.expectedArrivalDate)) / 86400000
        ));
        list.push({
          id: `alert-order-overdue-${o.id}`,
          dotColor: 'bg-orange-500',
          dotText: '!',
          title: `Buyurtma kechikti — ${o.product || 'Buyurtma'}`,
          subtitle: `${o.supplier || o.customerName || 'Ta‘minotchi'} · ${arrFormatted} (${daysLate} kun)`,
          subtitleColor: 'text-orange-600'
        });
      }
    });

    return list;
  }, [products, debts, orders, today]);

  return (
    <div className="space-y-6 sm:space-y-8 max-sm:space-y-3 pb-16 max-sm:pb-8 font-sans select-none max-w-[1600px] mx-auto">
      {/* Welcome Greeting Banner Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 max-sm:gap-2 bg-white p-6 max-sm:p-3 rounded-3xl max-sm:rounded-2xl border border-slate-200/80 shadow-xs hover:border-slate-300 transition-all">
        <div className="flex items-center space-x-4 max-sm:space-x-2.5 min-w-0">
          <div className="w-13 h-13 max-sm:w-9 max-sm:h-9 rounded-2xl max-sm:rounded-xl bg-gradient-to-br from-blue-600 to-indigo-600 text-white flex items-center justify-center shadow-lg shadow-blue-600/20 shrink-0 p-2.5 max-sm:p-2">
            <StoreIcon type={storeType} className="w-7 h-7 max-sm:w-5 max-sm:h-5 text-white" />
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="text-xl sm:text-2xl max-sm:text-sm font-black text-slate-900 tracking-tight flex items-center flex-wrap gap-2 max-sm:gap-1.5 leading-snug">
              <span className="truncate">{t('greetingMorning', 'Xayrli kun')}, {userName}!</span>
            </h1>
            <p className="text-xs font-medium text-slate-600 dark:text-slate-300 mt-1 max-sm:hidden">
              Do‘koningizning asosiy ko‘rsatkichlarini bir joyda kuzating.
            </p>
            <div className="flex flex-wrap items-center gap-2 max-sm:gap-1.5 mt-1.5 max-sm:mt-0.5 text-xs max-sm:text-[11px] font-semibold text-slate-600 dark:text-slate-300">
              <span className="text-slate-800 font-bold truncate max-sm:max-w-[140px]">{currentStore?.name || storeConfig.name}</span>
              <span className="w-1 h-1 rounded-full bg-slate-300"></span>
              <span className="inline-flex items-center gap-1.5 max-sm:gap-1 px-2.5 max-sm:px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200/60 text-[11px] max-sm:text-[10px] font-bold">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
                {t('activeStatus', 'Faol')}
              </span>
              <span className="w-1 h-1 rounded-full bg-slate-300"></span>
              <span className="text-slate-600 dark:text-slate-300 font-medium max-sm:hidden">
                {new Date().toLocaleDateString('uz-UZ', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}
              </span>
              <span className="hidden max-sm:inline text-slate-500 dark:text-slate-400 font-semibold text-[10px] tabular-nums">
                {today.split('-').reverse().join('.')}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center space-x-2 max-sm:hidden">
          <span className="text-xs font-bold px-3.5 py-1.5 rounded-xl bg-blue-50 text-blue-700 border border-blue-100">
            {t('appName', 'Savatchi')} 2.0 SaaS
          </span>
        </div>
      </div>

      {/* Row 1: 4 Top Stat Cards */}
      <div className="grid grid-cols-1 max-sm:grid-cols-2 sm:grid-cols-2 xl:grid-cols-4 gap-5 max-sm:gap-2.5">
        <StatCard
          title={isTodaySalesExpanded ? t('todayGrossProfitCard', 'BUGUNGI FOYDA') : t('todaySales', 'BUGUNGI SAVDO')}
          value={`${(isTodaySalesExpanded ? todayProfitAfterExpenses : todaySalesAmount).toLocaleString()} ${t('sum', 'so\u2018m')}`}
          badgeText={
            (isTodaySalesExpanded ? profitGrowthMetrics : salesGrowthMetrics).isNew
              ? 'Yangi'
              : (isTodaySalesExpanded ? profitGrowthMetrics : salesGrowthMetrics).formattedPercent
          }
          trend={
            (isTodaySalesExpanded ? profitGrowthMetrics : salesGrowthMetrics).isPositive
              ? 'up'
              : (isTodaySalesExpanded ? profitGrowthMetrics : salesGrowthMetrics).isNegative
              ? 'down'
              : 'neutral'
          }
          type="sales"
          showChart={!isTodaySalesExpanded}
          sparklineColor="#10B981"
          sparklineData={
            !isTodaySalesExpanded && compactSalesChartData.some(d => d.amount > 0)
              ? compactSalesChartData.map(d => ({ v: d.amount }))
              : [{ v: 0 }, { v: 0 }]
          }
        />
        <StatCard
          title={t('inventoryStatus', 'OMBOR HOLATI')}
          value={`${stats.totalInventoryCount || products.length} ${t('itemsUnit', 'ta')}`}
          subtext={t('productsWord', 'mahsulot')}
          linkText={t('viewInventory', 'Omborni ko‘rish →')}
          type="inventory"
          showChart={false}
          onAction={() => setActiveTab && setActiveTab('inventory')}
        />
        {isDebtsAllowed ? (
          <StatCard
            title={t('totalDebts', 'JAMI QARZ')}
            value={`${(stats.totalDebtsAmount ?? 0).toLocaleString()} ${t('sum', 'so‘m')}`}
            subtext={`${stats.activeDebtsCount ?? 0} ${t('activeClients', 'faol mijoz')}`}
            linkText={t('viewDebts', 'Qarzlarni ko‘rish →')}
            type="debt"
            showChart={false}
            onAction={() => setActiveTab && setActiveTab('debtors')}
          />
        ) : isInstallmentAllowed ? (
          <StatCard
            title={t('navInstallments', 'MUDDATLI TO‘LOV QOLDIQ')}
            value={`${((installmentStats?.remainingTotalSum) ?? 0).toLocaleString()} ${t('sum', 'so‘m')}`}
            subtext={`${installmentStats?.activeContracts ?? 0} faol shartnoma`}
            linkText={t('viewInstallments', 'Muddatli to‘lovni ko‘rish →')}
            type="debt"
            showChart={false}
            onAction={() => setActiveTab && setActiveTab('installments')}
          />
        ) : (
          <StatCard
            title={t('totalDebts', 'JAMI QARZ')}
            value={`0 ${t('sum', 'so‘m')}`}
            subtext="Mavjud emas"
            type="debt"
            showChart={false}
          />
        )}
        <StatCard
          title={t('ordersTitle', 'BUYURTMALAR')}
          value={`${stats.pendingOrdersCount || orders.length} ${t('itemsUnit', 'ta')}`}
          subtext={t('waitingOrders', 'kutilmoqda')}
          linkText={t('viewOrders', 'Buyurtmalarni ko‘rish →')}
          type="orders"
          showChart={false}
          onAction={() => setActiveTab && setActiveTab('orders')}
        />
      </div>

      {/* Row 2: Middle Cards Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 max-sm:gap-3">
        {/* Column 1: E'TIBOR BERISH KERAK */}
        <div className="bg-white rounded-3xl max-sm:rounded-2xl p-6 max-sm:p-3.5 border border-slate-200/80 shadow-xs flex flex-col justify-between min-w-0">
          <div>
            <div className="flex items-center justify-between pb-3.5 max-sm:pb-2 border-b border-slate-100">
              <h3 className="text-xs max-sm:text-[11px] font-black uppercase tracking-wider text-slate-800 flex items-center gap-2 max-sm:gap-1.5">
                <AlertCircle className="w-4 h-4 max-sm:w-3.5 max-sm:h-3.5 text-amber-500" />
                <span>{t('needsAttention', 'E’TIBOR BERISH KERAK')}</span>
              </h3>
            </div>

            <div className="mt-3.5 max-sm:mt-2.5 space-y-3.5 max-sm:space-y-2">
              {realAlerts.length === 0 ? (
                <div className="text-xs text-slate-500 dark:text-slate-300 text-center py-6 max-sm:py-4">
                  {t('noAlerts', 'Hozircha e’tibor talab qiladigan holatlar yo‘q')}
                </div>
              ) : (
                realAlerts.map((a) => (
                  <div key={a.id} className="flex items-start space-x-3 max-sm:space-x-2 p-1 max-sm:p-0.5">
                    <div
                      className={`w-4 h-4 rounded-full ${a.dotColor} mt-0.5 shrink-0 flex items-center justify-center text-[9px] text-white font-black`}
                    >
                      {a.dotText || '!'}
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-800 leading-snug">{a.title}</div>
                      <div className={`text-[11px] max-sm:text-[10px] font-semibold mt-0.5 ${a.subtitleColor}`}>{a.subtitle}</div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        {/* Column 3: BUGUNGI SAVDO GRAFIKASI */}
        <div
          data-testid="today-sales-chart-card"
          className="bg-white rounded-3xl max-sm:rounded-2xl p-6 max-sm:p-3.5 border border-slate-200/80 shadow-xs flex flex-col justify-between min-w-0"
        >
          <div>
            <div className="flex items-center justify-between pb-2 max-sm:pb-1">
              <h3 className="text-xs max-sm:text-[11px] font-black uppercase tracking-wider text-slate-800 flex items-center gap-2 max-sm:gap-1.5">
                <TrendingUp className="w-4 h-4 max-sm:w-3.5 max-sm:h-3.5 text-emerald-600" />
                <span>{t('todaySalesChart', 'BUGUNGI SAVDO GRAFIKASI')}</span>
              </h3>
              <button
                type="button"
                data-testid="dashboard-today-sales-toggle"
                onClick={() => setExpandedState(!isTodaySalesExpanded)}
                className={`btn-pill-base text-xs max-sm:text-[11px] font-bold px-3 max-sm:px-2.5 py-1 rounded-xl max-sm:rounded-lg ${
                  isTodaySalesExpanded
                    ? 'btn-pill-emerald font-black'
                    : 'btn-pill-inactive text-emerald-700 dark:text-emerald-300'
                }`}
              >
                <span>{isTodaySalesExpanded ? "Qisqartirish" : t('all', 'Barchasi')}</span>
                {isTodaySalesExpanded && <span className="text-[10px]">✕</span>}
              </button>
            </div>

            <div className="h-48 max-sm:h-36 w-full mt-3 max-sm:mt-2">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={compactSalesChartData} margin={{ top: 15, right: 10, left: -20, bottom: 0 }}>
                  <defs>
                    <linearGradient id="salesGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#10B981" stopOpacity={0.35} />
                      <stop offset="100%" stopColor="#10B981" stopOpacity={0.0} />
                    </linearGradient>
                  </defs>
                  <XAxis
                    dataKey="time"
                    stroke="#94A3B8"
                    fontSize={10}
                    tickLine={false}
                    axisLine={false}
                  />
                  <YAxis
                    stroke="#94A3B8"
                    fontSize={9}
                    tickLine={false}
                    axisLine={false}
                    tickFormatter={formatChartAxisNumber}
                  />
                  <Tooltip content={<CustomChartTooltip />} />
                  <Area
                    type="monotone"
                    dataKey="amount"
                    stroke="#10B981"
                    strokeWidth={2.5}
                    fillOpacity={1}
                    fill="url(#salesGrad)"
                    dot={{ r: 4, fill: '#10B981', stroke: '#fff', strokeWidth: 2 }}
                    activeDot={{ r: 6, fill: '#10B981', stroke: '#fff', strokeWidth: 3 }}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      </div>

      {/* Kengaytirilgan Bugungi Savdo Bo'limi (Barchasi bosilganda) */}
      {isTodaySalesExpanded && (
        <div
          data-testid="today-sales-expanded-panel"
          className="bg-white rounded-3xl max-sm:rounded-2xl p-6 sm:p-7 max-sm:p-3.5 border border-emerald-200/90 shadow-md space-y-6 max-sm:space-y-3"
        >
          {/* Header */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-4 max-sm:pb-2.5 border-b border-slate-100 gap-3 max-sm:gap-2">
            <div className="flex items-center space-x-3 max-sm:space-x-2 min-w-0">
              <div className="w-11 h-11 max-sm:w-9 max-sm:h-9 rounded-2xl max-sm:rounded-xl bg-emerald-500 text-white flex items-center justify-center shadow-md shadow-emerald-500/20 shrink-0">
                <TrendingUp className="w-5 h-5 max-sm:w-4 max-sm:h-4 stroke-[2.2]" />
              </div>
              <div className="min-w-0">
                <h2 className="text-base sm:text-lg max-sm:text-xs font-black text-slate-900 tracking-tight flex items-center flex-wrap gap-2 max-sm:gap-1.5">
                  <span>BUGUNGI SAVDONING TO‘LIQ MA’LUMOTLARI</span>
                  <span className="text-xs max-sm:text-[10px] font-bold px-2.5 max-sm:px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-700/50">
                    Bugun
                  </span>
                </h2>
                <p className="text-xs max-sm:text-[11px] text-slate-600 dark:text-slate-300 font-medium max-sm:hidden">
                  Bugungi kunda amalga oshirilgan savdolar, xarajatlar va mahsulotlar tafsiloti
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setExpandedState(false)}
              className="btn-pill-base btn-pill-inactive self-end sm:self-center px-3.5 max-sm:px-2.5 py-1.5 max-sm:py-1 rounded-xl text-xs max-sm:text-[11px] font-bold"
            >
              <span>Yopish</span>
              <span className="text-sm leading-none">✕</span>
            </button>
          </div>

          {/* 6 Summary Mini Cards */}
          <div className="grid grid-cols-1 max-sm:grid-cols-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4 max-sm:gap-2">
            {/* 1. Jami summa */}
            <div className="bg-emerald-50/80 dark:bg-emerald-950/35 p-4 max-sm:p-2.5 rounded-2xl max-sm:rounded-xl border border-emerald-200/80 dark:border-emerald-700/40">
              <span className="text-[11px] max-sm:text-[10px] font-bold text-emerald-900 dark:text-emerald-200 uppercase tracking-wider block sm:truncate max-sm:whitespace-normal max-sm:leading-tight">Bugungi Pul Tushumi</span>
              <div className="text-xl sm:text-2xl max-sm:text-sm font-black text-emerald-700 dark:text-emerald-300 mt-1 max-sm:mt-0.5 tabular-nums">
                {todaySalesAmount.toLocaleString()} <span className="text-xs max-sm:text-[10px] font-bold text-emerald-700 dark:text-emerald-300">so‘m</span>
              </div>
              <div className="text-[11px] max-sm:text-[10px] font-semibold text-emerald-700 dark:text-emerald-300 mt-0.5 sm:truncate max-sm:whitespace-normal max-sm:leading-tight">
                {salesGrowthMetrics.formattedPercent} kechagiga nisbatan
              </div>
            </div>

            {/* 2. Savdolar soni */}
            <div className="bg-blue-50/80 dark:bg-blue-950/35 p-4 max-sm:p-2.5 rounded-2xl max-sm:rounded-xl border border-blue-200/80 dark:border-blue-700/40">
              <span className="text-[11px] max-sm:text-[10px] font-bold text-blue-900 dark:text-blue-200 uppercase tracking-wider block sm:truncate max-sm:whitespace-normal max-sm:leading-tight">Savdolar Soni</span>
              <div className="text-xl sm:text-2xl max-sm:text-sm font-black text-blue-700 dark:text-blue-300 mt-1 max-sm:mt-0.5 tabular-nums">
                {todaySalesCount} <span className="text-xs max-sm:text-[10px] font-bold text-blue-700 dark:text-blue-300">ta chek</span>
              </div>
              <div className="text-[11px] max-sm:text-[10px] font-semibold text-blue-700 dark:text-blue-300 mt-0.5 sm:truncate max-sm:whitespace-normal max-sm:leading-tight">
                O‘rtacha: {todaySalesCount > 0 ? Math.round(todaySalesAmount / todaySalesCount).toLocaleString() : 0} so‘m
              </div>
            </div>

            {/* 3. Naqd savdo */}
            <div
              data-testid="today-modal-cash-card"
              className="bg-slate-50 dark:bg-slate-800/70 p-4 max-sm:p-2.5 rounded-2xl max-sm:rounded-xl border border-slate-200/80 dark:border-slate-700"
            >
              <span className="text-[11px] max-sm:text-[10px] font-bold text-slate-700 dark:text-slate-200 uppercase tracking-wider block sm:truncate max-sm:whitespace-normal max-sm:leading-tight">Naqd Savdo</span>
              <div className="text-xl sm:text-2xl max-sm:text-sm font-black text-slate-900 dark:text-white mt-1 max-sm:mt-0.5 tabular-nums">
                {todayCashSales.toLocaleString()} <span className="text-xs max-sm:text-[10px] font-bold text-slate-600 dark:text-slate-300">so‘m</span>
              </div>
            </div>

            {/* 4. Karta orqali */}
            <div
              data-testid="today-modal-card-card"
              className="bg-purple-50/80 dark:bg-purple-950/35 p-4 max-sm:p-2.5 rounded-2xl max-sm:rounded-xl border border-purple-200/80 dark:border-purple-700/40"
            >
              <span className="text-[11px] max-sm:text-[10px] font-bold text-purple-900 dark:text-purple-200 uppercase tracking-wider block sm:truncate max-sm:whitespace-normal max-sm:leading-tight">Karta Savdosi</span>
              <div className="text-xl sm:text-2xl max-sm:text-sm font-black text-purple-700 dark:text-purple-300 mt-1 max-sm:mt-0.5 tabular-nums">
                {todayCardSales.toLocaleString()} <span className="text-xs max-sm:text-[10px] font-bold text-purple-700 dark:text-purple-300">so‘m</span>
              </div>
            </div>

            {/* 5. O'tkazma savdosi (Pul o'tkazmasi) */}
            <div
              data-testid="today-modal-transfer-card"
              className="bg-indigo-50/80 dark:bg-indigo-950/35 p-4 max-sm:p-2.5 rounded-2xl max-sm:rounded-xl border border-indigo-200/80 dark:border-indigo-700/40"
            >
              <span className="text-[11px] max-sm:text-[10px] font-bold text-indigo-900 dark:text-indigo-200 uppercase tracking-wider block sm:truncate max-sm:whitespace-normal max-sm:leading-tight">O‘tkazma Savdosi</span>
              <div className="text-xl sm:text-2xl max-sm:text-sm font-black text-indigo-700 dark:text-indigo-300 mt-1 max-sm:mt-0.5 tabular-nums">
                {todayTransferSales.toLocaleString()} <span className="text-xs max-sm:text-[10px] font-bold text-indigo-700 dark:text-indigo-300">so‘m</span>
              </div>
            </div>

            {/* 6. Bugungi xarajatlar */}
            <div
              data-testid="today-modal-expenses-card"
              className="bg-rose-50/80 dark:bg-rose-950/35 p-4 max-sm:p-2.5 rounded-2xl max-sm:rounded-xl border border-rose-200/80 dark:border-rose-700/40"
            >
              <span className="text-[11px] max-sm:text-[10px] font-bold text-rose-900 dark:text-rose-200 uppercase tracking-wider block sm:truncate max-sm:whitespace-normal max-sm:leading-tight">Bugungi Xarajatlar</span>
              <div className="text-xl sm:text-2xl max-sm:text-sm font-black text-rose-700 dark:text-rose-300 mt-1 max-sm:mt-0.5 tabular-nums">
                {todayExpensesTotal.toLocaleString()} <span className="text-xs max-sm:text-[10px] font-bold text-rose-700 dark:text-rose-300">so‘m</span>
              </div>
              <div className="text-[11px] max-sm:text-[10px] font-semibold text-rose-700 dark:text-rose-300 mt-0.5">
                {todayExpensesList.length} ta xarajat
              </div>
            </div>
          </div>

          {/* Bugun Sotilgan Mahsulotlar, Savdo Tafsilotlari & Bugungi Xarajatlar */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 max-sm:gap-2.5 pt-2 max-sm:pt-0">
            {/* 1. Bugun Sotilgan Mahsulotlar */}
            <div className="border border-slate-200/80 rounded-2xl max-sm:rounded-xl p-4 max-sm:p-3 bg-white">
              <div className="flex items-center justify-between pb-3 max-sm:pb-2 border-b border-slate-100">
                <h4 className="text-xs max-sm:text-[11px] font-black uppercase tracking-wider text-slate-800">
                  Bugun Sotilgan Mahsulotlar ({todayProductsBreakdown.length})
                </h4>
                <span className="text-[11px] max-sm:text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                  {todayProductsBreakdown.reduce((s, p) => s + p.qty, 0)} dona sotildi
                </span>
              </div>
              <div className="mt-3 max-sm:mt-2 space-y-2 max-sm:space-y-1 max-h-56 max-sm:max-h-44 overflow-y-auto pr-1">
                {todayProductsBreakdown.length === 0 ? (
                  <div className="text-xs text-slate-500 dark:text-slate-300 text-center py-6">
                    Bugun hali mahsulot sotilmagan
                  </div>
                ) : (
                  todayProductsBreakdown.map((item, idx) => (
                    <div key={idx} className="flex items-center justify-between p-2 rounded-xl hover:bg-slate-50 text-xs">
                      <div className="flex items-center space-x-2.5 truncate">
                        <span className="text-base">{item.emoji}</span>
                        <div className="truncate">
                          <span className="font-bold text-slate-900 truncate block">{item.name}</span>
                          <span className="text-[11px] text-slate-600 dark:text-slate-300">
                            {item.isGramUnitSale || isGramUnit(item.unit)
                              ? formatGramUnitDualQty(item.qty, item.soldGrams)
                              : `${item.qty} ${item.unit}`}
                          </span>
                        </div>
                      </div>
                      <div className="font-extrabold text-emerald-700 dark:text-emerald-300 shrink-0">
                        {item.total.toLocaleString()} so‘m
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* 2. Bugungi Barcha Savdolar Tafsiloti */}
            <div data-testid="today-modal-sales-list" className="border border-slate-200/80 rounded-2xl p-4 bg-white">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <h4 className="text-xs font-black uppercase tracking-wider text-slate-800">
                  Savdolar Ro‘yxati ({todaySalesList.length})
                </h4>
                <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                  Bugun
                </span>
              </div>
              <div className="mt-3 space-y-2 max-h-56 overflow-y-auto pr-1">
                {todaySalesList.length === 0 ? (
                  <div className="text-xs text-slate-500 dark:text-slate-300 text-center py-6">
                    Bugungi savdolar mavjud emas
                  </div>
                ) : (
                  todaySalesList.map((sale, idx) => (
                    <div key={sale.id || idx} className="flex items-center justify-between p-2 rounded-xl hover:bg-slate-50 text-xs border border-slate-100">
                      <div className="flex items-center space-x-2.5 truncate">
                        <span
                          data-testid="today-sale-hour-badge"
                          className="px-2 py-1 bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100 font-extrabold text-[10px] rounded-lg shrink-0"
                        >
                          {formatHourOnlyLabel(sale)}
                        </span>
                        <div className="min-w-0 flex-1">
                          <span className="font-bold text-slate-900 dark:text-slate-100 block sm:truncate max-sm:whitespace-normal max-sm:leading-snug">{sale.product}</span>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <span className="font-extrabold text-slate-900 block">
                          {Number(sale.total).toLocaleString()} so‘m
                        </span>
                        <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-md ${
                          sale.paymentType === 'Karta'
                            ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                            : (sale.paymentType === "Pul o'tkazmasi" || sale.paymentType === 'Pul o‘tkazmasi')
                            ? 'bg-violet-50 dark:bg-violet-950/50 text-violet-700 dark:text-violet-300'
                            : 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                        }`}>
                          {sale.paymentType === 'Pul o‘tkazmasi' ? "Pul o'tkazmasi" : (sale.paymentType || 'Naqd')}
                        </span>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* 3. Bugungi Xarajatlar Ro'yxati */}
            <div data-testid="today-modal-expenses-list" className="border border-slate-200/80 rounded-2xl p-4 bg-white">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <h4 className="text-xs font-black uppercase tracking-wider text-slate-800">
                  Bugungi Xarajatlar ({todayExpensesList.length})
                </h4>
                <span className="text-[11px] font-bold text-rose-700 dark:text-rose-300">
                  {todayExpensesTotal.toLocaleString()} so‘m
                </span>
              </div>
              <div className="mt-3 space-y-2 max-h-56 overflow-y-auto pr-1">
                {todayExpensesList.length === 0 ? (
                  <div className="text-xs text-slate-500 dark:text-slate-300 text-center py-6">
                    Bugun xarajat kiritilmagan
                  </div>
                ) : (
                  todayExpensesList.map((exp, idx) => (
                    <div key={exp.id || idx} className="flex items-center justify-between p-2 rounded-xl hover:bg-slate-50 text-xs border border-slate-100">
                      <div className="flex items-center space-x-2.5 truncate">
                        <span
                          data-testid="today-expense-hour-badge"
                          className="px-2 py-1 bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-200 font-extrabold text-[10px] rounded-lg shrink-0"
                        >
                          {formatHourOnlyLabel(exp)}
                        </span>
                        <div className="truncate">
                          <span className="font-bold text-slate-900 block truncate">
                            {exp.name || exp.description || exp.title || exp.category || 'Xarajat'}
                          </span>
                          <span className="text-[10px] text-slate-600 dark:text-slate-300 block truncate">
                            {exp.paymentType || exp.category || 'Naqd'}{exp.note ? ` • ${exp.note}` : ''}
                          </span>
                        </div>
                      </div>
                      <div className="font-extrabold text-rose-700 dark:text-rose-300 shrink-0">
                        -{Number(exp.amount || 0).toLocaleString()} so‘m
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Row 3: Bottom Cards Grid (Employee does not see Recent Actions panel) */}
      <div className={`grid grid-cols-1 ${isEmployee ? 'lg:grid-cols-2' : 'lg:grid-cols-3'} gap-5 max-sm:gap-3`}>
        {/* Column 1: TEZKOR AMALLAR */}
        <div className="bg-white rounded-3xl max-sm:rounded-2xl p-6 max-sm:p-3.5 border border-slate-200/80 shadow-xs flex flex-col justify-between min-w-0">
          <div>
            <h3 className="text-xs max-sm:text-[11px] font-black uppercase tracking-wider text-slate-800 pb-3.5 max-sm:pb-2 border-b border-slate-100 flex items-center gap-2 max-sm:gap-1.5">
              <Sparkles className="w-4 h-4 max-sm:w-3.5 max-sm:h-3.5 text-blue-600" />
              <span>{t('quickActions', 'TEZKOR AMALLAR')}</span>
            </h3>

            <div className="sv-quick-actions-grid grid grid-cols-2 gap-3.5 max-sm:gap-2 mt-4 max-sm:mt-2.5">
              {/* Tile 1: Yangi savdo */}
              <button
                onClick={() => setQuickModalType('sale')}
                className="bg-gradient-to-b from-emerald-50/95 to-emerald-100/55 dark:from-emerald-950/50 dark:to-emerald-900/30 hover:from-emerald-100 hover:to-emerald-100/80 dark:hover:from-emerald-900/60 dark:hover:to-emerald-800/40 p-4 max-sm:p-2.5 rounded-2xl max-sm:rounded-xl text-center max-sm:text-left border border-emerald-200/80 dark:border-emerald-700/45 shadow-xs hover:shadow-md hover:shadow-emerald-500/10 hover:-translate-y-0.5 active:scale-[0.98] transition-all duration-200 group flex flex-col max-sm:flex-row items-center justify-center max-sm:justify-start space-y-2.5 max-sm:space-y-0 max-sm:gap-2 cursor-pointer min-w-0"
              >
                <div className="w-11 h-11 max-sm:w-8 max-sm:h-8 rounded-2xl max-sm:rounded-lg bg-gradient-to-br from-emerald-500 to-teal-600 text-white flex items-center justify-center shadow-md shadow-emerald-500/25 ring-1 ring-white/25 group-hover:scale-105 transition-transform shrink-0">
                  <ShoppingCart className="w-5 h-5 max-sm:w-4 max-sm:h-4 stroke-[2.2]" />
                </div>
                <div className="space-y-0.5 min-w-0">
                  <div className="text-xs max-sm:text-[11px] font-black text-slate-900 dark:text-slate-100 tracking-tight sm:truncate max-sm:whitespace-normal max-sm:leading-tight">{t('newSaleAction', 'Yangi savdo')}</div>
                  <div className="text-[10px] font-bold text-emerald-700 dark:text-emerald-300 sm:truncate max-sm:whitespace-normal max-sm:leading-tight">{t('newSaleSubtitle', 'Savdo qilish')}</div>
                </div>
              </button>

              {/* Tile 2: Qarz qo'shish / Muddatli to'lov */}
              {isDebtsAllowed ? (
                <button
                  onClick={() => setQuickModalType('debt')}
                  className="bg-gradient-to-b from-blue-50/95 to-indigo-100/50 dark:from-blue-950/50 dark:to-indigo-900/30 hover:from-blue-100 hover:to-indigo-100/75 dark:hover:from-blue-900/60 dark:hover:to-indigo-800/40 p-4 max-sm:p-2.5 rounded-2xl max-sm:rounded-xl text-center max-sm:text-left border border-blue-200/80 dark:border-blue-700/45 shadow-xs hover:shadow-md hover:shadow-blue-500/10 hover:-translate-y-0.5 active:scale-[0.98] transition-all duration-200 group flex flex-col max-sm:flex-row items-center justify-center max-sm:justify-start space-y-2.5 max-sm:space-y-0 max-sm:gap-2 cursor-pointer min-w-0"
                >
                  <div className="w-11 h-11 max-sm:w-8 max-sm:h-8 rounded-2xl max-sm:rounded-lg bg-gradient-to-br from-blue-500 to-indigo-600 text-white flex items-center justify-center shadow-md shadow-blue-500/25 ring-1 ring-white/25 group-hover:scale-105 transition-transform shrink-0">
                    <UserPlus className="w-5 h-5 max-sm:w-4 max-sm:h-4 stroke-[2.2]" />
                  </div>
                  <div className="space-y-0.5 min-w-0">
                    <div className="text-xs max-sm:text-[11px] font-black text-slate-900 dark:text-slate-100 tracking-tight sm:truncate max-sm:whitespace-normal max-sm:leading-tight">{t('addDebtAction', 'Qarz qo‘shish')}</div>
                    <div className="text-[10px] font-bold text-blue-700 dark:text-blue-300 sm:truncate max-sm:whitespace-normal max-sm:leading-tight">{t('addDebtSubtitle', 'Qarz kiritish')}</div>
                  </div>
                </button>
              ) : isInstallmentAllowed ? (
                <button
                  onClick={() => setActiveTab && setActiveTab('installments')}
                  className="bg-gradient-to-b from-blue-50/95 to-indigo-100/50 dark:from-blue-950/50 dark:to-indigo-900/30 hover:from-blue-100 hover:to-indigo-100/75 dark:hover:from-blue-900/60 dark:hover:to-indigo-800/40 p-4 max-sm:p-2.5 rounded-2xl max-sm:rounded-xl text-center max-sm:text-left border border-blue-200/80 dark:border-blue-700/45 shadow-xs hover:shadow-md hover:shadow-blue-500/10 hover:-translate-y-0.5 active:scale-[0.98] transition-all duration-200 group flex flex-col max-sm:flex-row items-center justify-center max-sm:justify-start space-y-2.5 max-sm:space-y-0 max-sm:gap-2 cursor-pointer min-w-0"
                >
                  <div className="w-11 h-11 max-sm:w-8 max-sm:h-8 rounded-2xl max-sm:rounded-lg bg-gradient-to-br from-blue-500 to-indigo-600 text-white flex items-center justify-center shadow-md shadow-blue-500/25 ring-1 ring-white/25 group-hover:scale-105 transition-transform shrink-0">
                    <Wallet className="w-5 h-5 max-sm:w-4 max-sm:h-4 stroke-[2.2]" />
                  </div>
                  <div className="space-y-0.5 min-w-0">
                    <div className="text-xs max-sm:text-[11px] font-black text-slate-900 dark:text-slate-100 tracking-tight sm:truncate max-sm:whitespace-normal max-sm:leading-tight">{t('navInstallments', 'Muddatli to‘lov')}</div>
                    <div className="text-[10px] font-bold text-blue-700 dark:text-blue-300 sm:truncate max-sm:whitespace-normal max-sm:leading-tight">Bo‘lib to‘lash</div>
                  </div>
                </button>
              ) : null}

              {/* Tile 3: Mahsulot qo'shish */}
              <button
                onClick={() => setQuickModalType('product')}
                className="bg-gradient-to-b from-amber-50/95 to-orange-100/50 dark:from-amber-950/50 dark:to-orange-900/30 hover:from-amber-100 hover:to-orange-100/75 dark:hover:from-amber-900/60 dark:hover:to-orange-800/40 p-4 max-sm:p-2.5 rounded-2xl max-sm:rounded-xl text-center max-sm:text-left border border-amber-200/80 dark:border-amber-700/45 shadow-xs hover:shadow-md hover:shadow-amber-500/10 hover:-translate-y-0.5 active:scale-[0.98] transition-all duration-200 group flex flex-col max-sm:flex-row items-center justify-center max-sm:justify-start space-y-2.5 max-sm:space-y-0 max-sm:gap-2 cursor-pointer min-w-0"
              >
                <div className="w-11 h-11 max-sm:w-8 max-sm:h-8 rounded-2xl max-sm:rounded-lg bg-gradient-to-br from-amber-500 to-orange-500 text-white flex items-center justify-center shadow-md shadow-amber-500/25 ring-1 ring-white/25 group-hover:scale-105 transition-transform shrink-0">
                  <Package className="w-5 h-5 max-sm:w-4 max-sm:h-4 stroke-[2.2]" />
                </div>
                <div className="space-y-0.5 min-w-0">
                  <div className="text-xs max-sm:text-[11px] font-black text-slate-900 dark:text-slate-100 tracking-tight sm:truncate max-sm:whitespace-normal max-sm:leading-tight">{t('addProductAction', 'Mahsulot qo‘shish')}</div>
                  <div className="text-[10px] font-bold text-amber-700 dark:text-amber-300 sm:truncate max-sm:whitespace-normal max-sm:leading-tight">{t('addProductSubtitle', 'Yangi mahsulot')}</div>
                </div>
              </button>

              {/* Tile 4: Buyurtma qo'shish */}
              <button
                onClick={() => setQuickModalType('order')}
                className="bg-purple-50/80 dark:bg-purple-950/35 hover:bg-purple-100 dark:hover:bg-purple-950/55 p-4 rounded-2xl text-center border border-purple-100 dark:border-purple-700/40 transition-all group flex flex-col items-center justify-center space-y-2 cursor-pointer"
              >
                <div className="w-11 h-11 max-sm:w-8 max-sm:h-8 rounded-2xl max-sm:rounded-lg bg-purple-500 text-white flex items-center justify-center shadow-md shadow-purple-500/20 group-hover:scale-105 transition-transform shrink-0">
                  <ShoppingBag className="w-5 h-5 max-sm:w-4 max-sm:h-4 stroke-[2.2]" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs max-sm:text-[11px] font-black text-slate-900 truncate">{t('addOrderAction', 'Buyurtma qo‘shish')}</div>
                  <div className="text-[10px] font-semibold text-purple-700 dark:text-purple-300 truncate">{t('addOrderSubtitle', 'Yangi buyurtma')}</div>
                </div>
              </button>
            </div>
          </div>
        </div>

        {/* Column 2: SO'NGGI HARAKATLAR (Faqat egasi uchun, xodimga ko'rsatilmaydi) */}
        {!isEmployee && (
          <div className="bg-white rounded-3xl max-sm:rounded-2xl p-6 max-sm:p-3.5 border border-slate-200/80 shadow-xs flex flex-col justify-between min-w-0">
            <div>
              <div className="flex items-center justify-between pb-3.5 max-sm:pb-2 border-b border-slate-100">
                <h3 className="text-xs max-sm:text-[11px] font-black uppercase tracking-wider text-slate-800">
                  {t('recentActions', 'SO‘NGGI HARAKATLAR')}
                </h3>
                {isOwner && (
                  <button
                    onClick={() => setActiveTab && setActiveTab('history')}
                    className="text-xs max-sm:text-[11px] font-bold text-blue-600 hover:text-blue-700 flex items-center gap-1 transition-colors cursor-pointer"
                  >
                    <span>{t('all', 'Barchasi')}</span>
                    <ArrowRight className="w-3.5 h-3.5 max-sm:w-3 max-sm:h-3" />
                  </button>
                )}
              </div>

              <div className="mt-3.5 max-sm:mt-2 space-y-3 max-sm:space-y-1.5">
                {visibleActivities.length === 0 ? (
                  <div className="text-xs text-slate-500 dark:text-slate-300 text-center py-6 max-sm:py-4">
                    {t('noRecentActivities', 'Harakatlar tarixi bo‘sh')}
                  </div>
                ) : (
                  visibleActivities.slice(0, 5).map((act) => (
                    <div key={act.id} className="flex items-center justify-between gap-2 text-xs p-1 max-sm:p-0.5">
                      <div className="flex items-center space-x-3 max-sm:space-x-2 min-w-0 flex-1">
                        <div
                          className={`w-8 h-8 max-sm:w-7 max-sm:h-7 rounded-full ${act.bg || 'bg-blue-500'} text-white font-black text-xs max-sm:text-[10px] flex items-center justify-center shrink-0 shadow-xs`}
                        >
                          {act.initial || act.user?.charAt(0)}
                        </div>
                        <div className="min-w-0">
                          <span className="font-bold text-slate-900 mr-2 max-sm:mr-1.5">{act.user}</span>
                          <span className="text-[11px] max-sm:text-[10px] font-medium text-slate-600 dark:text-slate-300 break-words">{act.detail}</span>
                        </div>
                      </div>
                      <div className="text-[11px] max-sm:text-[10px] font-semibold text-slate-600 dark:text-slate-300 shrink-0 tabular-nums">{act.time}</div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}

        {/* Column 3: TOP MAHSULOTLAR */}
        <div className="bg-white rounded-3xl max-sm:rounded-2xl p-6 max-sm:p-3.5 border border-slate-200/80 shadow-xs flex flex-col justify-between min-w-0">
          <div>
            <h3 className="text-xs max-sm:text-[11px] font-black uppercase tracking-wider text-slate-800 pb-3.5 max-sm:pb-2 border-b border-slate-100">
              {t('topProducts', 'TOP MAHSULOTLAR')}
            </h3>

            <div className="flex items-center justify-between max-sm:gap-2.5 mt-4 max-sm:mt-2.5">
              {/* Donut Chart */}
              <div className="w-36 h-36 max-sm:w-24 max-sm:h-24 relative shrink-0">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Tooltip formatter={(val, name) => [`${val} dona`, name]} />
                    <Pie
                      data={pieData}
                      cx="50%"
                      cy="50%"
                      innerRadius="58%"
                      outerRadius="88%"
                      paddingAngle={3}
                      dataKey="value"
                    >
                      {pieData.map((entry, index) => (
                        <Cell key={`cell-${index}`} fill={entry.color} stroke="none" />
                      ))}
                    </Pie>
                  </PieChart>
                </ResponsiveContainer>
              </div>

              {/* Legend List */}
              <div className="space-y-2 max-sm:space-y-1.5 text-xs max-sm:text-[11px] font-medium pl-3 max-sm:pl-0 w-full min-w-0">
                {pieData.map((item) => (
                  <div key={item.name} className="flex items-center justify-between gap-2 min-w-0">
                    <div className="flex items-center space-x-2 max-sm:space-x-1.5 truncate min-w-0">
                      <span
                        className="w-2.5 h-2.5 max-sm:w-2 max-sm:h-2 rounded-full shrink-0"
                        style={{ backgroundColor: item.color }}
                      ></span>
                      <span className="text-slate-700 font-semibold truncate max-w-[100px] max-sm:max-w-[120px]">{item.name}</span>
                    </div>
                    <span className="text-[11px] max-sm:text-[10px] font-bold text-slate-600 dark:text-slate-300 shrink-0 tabular-nums">
                      {item.value} <span className="text-slate-600 dark:text-slate-300 font-normal">({item.percentage})</span>
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Quick Action Modal */}
      <QuickActionModal
        type={quickModalType}
        isOpen={!!quickModalType}
        onClose={() => setQuickModalType(null)}
      />
    </div>
  );
};
