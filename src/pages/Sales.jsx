// src/pages/Sales.jsx
import React, { useState, useMemo } from 'react';
import {
  TrendingUp,
  Package,
  ShoppingCart,
  Receipt,
  Banknote,
  CreditCard,
  LineChart as LineChartIcon,
  Scale,
  Trophy,
  Users,
  ArrowUpRight,
  ArrowRight,
  ArrowLeftRight
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  PieChart,
  Pie,
  Cell
} from 'recharts';
import { useStore } from '../context/StoreContext';
import { useLanguage } from '../context/LanguageContext';
import { getLocalDateString, getOffsetDateString, getPreviousYearLikeForLikeRange } from '../utils/dateUtils';
import {
  isReturnedSale,
  isDebtCollectionSale,
  aggregateSalesFinancials,
  countUniqueSoldProducts,
  formatChartAxisNumber,
  computeChartDomain,
  calculateGrowthMetrics,
  getPaidSaleBreakdownLines,
  resolveTopProductDisplayUnit,
  formatTopProductQuantity
} from '../utils/financeUtils.js';
import {
  resolveProductUnitWeightGrams,
  roundStockQty
} from '../utils/weightUtils.js';
import { useIsMobile } from '../utils/useIsMobile';

export const Sales = () => {
  const { storeConfig, employees, currentStore, sales = [], products = [] } = useStore();
  const { t } = useLanguage();
  const isMobile = useIsMobile();
  const [selectedPeriod, setSelectedPeriod] = useState('Bugun');

  const periods = [
    { key: 'Bugun', labelKey: 'periodToday', fallback: 'Bugun' },
    { key: 'Kecha', labelKey: 'periodYesterday', fallback: 'Kecha' },
    { key: 'Oxirgi 7 kun', labelKey: 'period7Days', fallback: 'Oxirgi 7 kun' },
    { key: 'Oxirgi 30 kun', labelKey: 'period30Days', fallback: 'Oxirgi 30 kun' },
    { key: 'Yil', labelKey: 'periodYear', fallback: 'Yil' }
  ];

  // Store-type price multiplier
  const storeRevenueScale = useMemo(() => {
    const avgPrice = storeConfig.sampleProducts?.length
      ? storeConfig.sampleProducts.reduce((sum, p) => sum + (p.price || 0), 0) / storeConfig.sampleProducts.length
      : 25000;
    const foodBaseline = 20000;
    const ratio = avgPrice / foodBaseline;
    return Math.min(15, Math.max(0.8, ratio));
  }, [storeConfig]);

  // Helper: filter sales by date range (excluding returns and future times)
  const filterSalesByPeriod = (period) => {
    const now = new Date();
    const todayStr = getLocalDateString(now);

    const isValidSale = (s) => {
      if (!s || isReturnedSale(s) || isDebtCollectionSale(s)) return false;
      const sDate = s.date || todayStr;
      if (sDate > todayStr) return false;
      return true;
    };

    switch (period) {
      case 'Bugun':
        return sales.filter(s => isValidSale(s) && (s.date === todayStr || !s.date));
      case 'Kecha': {
        const y = getOffsetDateString(-1, now);
        return sales.filter(s => isValidSale(s) && s.date === y);
      }
      case 'Oxirgi 7 kun': {
        const d7 = getOffsetDateString(-6, now);
        return sales.filter(s => {
          if (!isValidSale(s)) return false;
          const sDate = s.date || todayStr;
          return sDate >= d7 && sDate <= todayStr;
        });
      }
      case 'Oxirgi 30 kun': {
        const d30 = getOffsetDateString(-29, now);
        return sales.filter(s => {
          if (!isValidSale(s)) return false;
          const sDate = s.date || todayStr;
          return sDate >= d30 && sDate <= todayStr;
        });
      }
      case 'Yil': {
        const currentYear = todayStr.substring(0, 4);
        const yearStart = `${currentYear}-01-01`;
        return sales.filter(s => {
          if (!isValidSale(s)) return false;
          const sDate = s.date || todayStr;
          return sDate >= yearStart && sDate <= todayStr;
        });
      }
      default:
        return sales.filter(s => isValidSale(s) && (s.date || todayStr) <= todayStr);
    }
  };

  // Dynamic period-based statistics model from REAL sales data with true comparison
  const periodDataMap = useMemo(() => {
    const now = new Date();
    const todayStr = getLocalDateString(now);

    const isValidMerchandise = (s) => {
      if (!s || isReturnedSale(s) || isDebtCollectionSale(s)) return false;
      const sDate = s.date || todayStr;
      if (sDate > todayStr) return false;
      return true;
    };

    const isValidTransaction = (s) => {
      if (!s || isReturnedSale(s)) return false;
      const sDate = s.date || todayStr;
      if (sDate > todayStr) return false;
      return true;
    };

    const getPeriodFilter = (p) => {
      if (p === 'Bugun') {
        const y = getOffsetDateString(-1, now);
        return {
          current: (s) => isValidMerchandise(s) && (s.date === todayStr || !s.date),
          previous: (s) => isValidMerchandise(s) && s.date === y,
          currentAll: (s) => isValidTransaction(s) && (s.date === todayStr || !s.date),
          label: t('comparisonVsYesterday', 'kechagiga nisbatan')
        };
      }
      if (p === 'Kecha') {
        const y = getOffsetDateString(-1, now);
        const y2 = getOffsetDateString(-2, now);
        return {
          current: (s) => isValidMerchandise(s) && s.date === y,
          previous: (s) => isValidMerchandise(s) && s.date === y2,
          currentAll: (s) => isValidTransaction(s) && s.date === y,
          label: t('comparisonVsPrevDay', 'undan oldingi kunga nisbatan')
        };
      }
      if (p === 'Oxirgi 7 kun') {
        const d7 = getOffsetDateString(-6, now);
        const d14 = getOffsetDateString(-13, now);
        return {
          current: (s) => isValidMerchandise(s) && (s.date || todayStr) >= d7 && (s.date || todayStr) <= todayStr,
          previous: (s) => isValidMerchandise(s) && (s.date || todayStr) >= d14 && (s.date || todayStr) < d7,
          currentAll: (s) => isValidTransaction(s) && (s.date || todayStr) >= d7 && (s.date || todayStr) <= todayStr,
          label: t('comparisonVsPrevious', 'oldingi 7 kunga nisbatan')
        };
      }
      if (p === 'Oxirgi 30 kun') {
        const d30 = getOffsetDateString(-29, now);
        const d60 = getOffsetDateString(-59, now);
        return {
          current: (s) => isValidMerchandise(s) && (s.date || todayStr) >= d30 && (s.date || todayStr) <= todayStr,
          previous: (s) => isValidMerchandise(s) && (s.date || todayStr) >= d60 && (s.date || todayStr) < d30,
          currentAll: (s) => isValidTransaction(s) && (s.date || todayStr) >= d30 && (s.date || todayStr) <= todayStr,
          label: t('comparisonVsPreviousMonth', 'oldingi 30 kunga nisbatan')
        };
      }
      // Yil (like-for-like Year-to-Date)
      const currentYear = todayStr.substring(0, 4);
      const yStart = `${currentYear}-01-01`;
      const { prevYearStartStr, prevYearLikeEndStr } = getPreviousYearLikeForLikeRange(now);
      return {
        current: (s) => isValidMerchandise(s) && (s.date || todayStr) >= yStart && (s.date || todayStr) <= todayStr,
        previous: (s) => isValidMerchandise(s) && (s.date || todayStr) >= prevYearStartStr && (s.date || todayStr) <= prevYearLikeEndStr,
        currentAll: (s) => isValidTransaction(s) && (s.date || todayStr) >= yStart && (s.date || todayStr) <= todayStr,
        label: t('comparisonVsPreviousYear', 'o‘tgan yilga nisbatan')
      };
    };

    const computeStats = (period) => {
      const cfg = getPeriodFilter(period);
      const filtered = sales.filter(cfg.current);
      const prevFiltered = sales.filter(cfg.previous);

      const totalSales = filtered.reduce((sum, s) => sum + (Number(s.total) || 0), 0);
      const prevTotalSales = prevFiltered.reduce((sum, s) => sum + (Number(s.total) || 0), 0);
      const diffSales = totalSales - prevTotalSales;
      const salesGrowth = calculateGrowthMetrics(totalSales, prevTotalSales);

      const itemsSold = filtered.reduce((sum, s) => sum + (Number(s.qty) || 1), 0);
      const prevItemsSold = prevFiltered.reduce((sum, s) => sum + (Number(s.qty) || 1), 0);
      const itemsGrowth = calculateGrowthMetrics(itemsSold, prevItemsSold);

      const uniqueProductsCount = countUniqueSoldProducts(filtered);
      const prevUniqueProductsCount = countUniqueSoldProducts(prevFiltered);
      const uniqueProductsGrowth = calculateGrowthMetrics(uniqueProductsCount, prevUniqueProductsCount);

      const salesCount = filtered.length;
      const prevSalesCount = prevFiltered.length;
      const salesCountGrowth = calculateGrowthMetrics(salesCount, prevSalesCount);

      const averageCheck = salesCount > 0 ? Math.round(totalSales / salesCount) : 0;
      const prevAvgCheck = prevSalesCount > 0 ? Math.round(prevTotalSales / prevSalesCount) : 0;
      const avgCheckGrowth = calculateGrowthMetrics(averageCheck, prevAvgCheck);

      // Kassa kirimi (Haqiqatda qabul qilingan Naqd, Karta va Pul o'tkazmasi to'lovlari)
      const periodCashFin = aggregateSalesFinancials(sales.filter(cfg.currentAll), products, todayStr);
      const cashSales = periodCashFin.cashSales;
      const cardSales = periodCashFin.cardSales;
      const transferSales = periodCashFin.transferSales || 0;
      const pctDenominator = totalSales > 0 ? totalSales : (periodCashFin.cashReceipts || 0);
      const cashPct = pctDenominator > 0 ? ((cashSales / pctDenominator) * 100).toFixed(1) : '0';
      const cardPct = pctDenominator > 0 ? ((cardSales / pctDenominator) * 100).toFixed(1) : '0';
      const transferPct = pctDenominator > 0 ? ((transferSales / pctDenominator) * 100).toFixed(1) : '0';

      return {
        totalSales,
        previousSales: prevTotalSales,
        diffSales,
        diffPct: Math.abs(salesGrowth.rate ?? 0),
        growthPct: salesGrowth.badgeText,
        salesGrowth,
        itemsSold,
        itemsGrowthPct: itemsGrowth.badgeText,
        itemsGrowth,
        uniqueProductsCount,
        uniqueProductsGrowth,
        salesCount,
        salesCountGrowthPct: salesCountGrowth.badgeText,
        salesCountGrowth,
        averageCheck,
        avgCheckGrowthPct: avgCheckGrowth.badgeText,
        avgCheckGrowth,
        cashSales,
        cashPct,
        cardSales,
        cardPct,
        transferSales,
        transferPct,
        comparisonSubtext: cfg.label,
        previousLabel: t('previousSalesLabel', 'Oldingi davr'),
        chartMultiplier: 1,
        multiplier: 1
      };
    };

    return {
      'Bugun': computeStats('Bugun'),
      'Kecha': computeStats('Kecha'),
      'Oxirgi 7 kun': computeStats('Oxirgi 7 kun'),
      'Oxirgi 30 kun': computeStats('Oxirgi 30 kun'),
      'Yil': computeStats('Yil'),
    };
  }, [sales, products, t]);

  const currentStats = periodDataMap[selectedPeriod] || periodDataMap['Bugun'];

  // Dynamic Sales trend chart data from real sales (BarChart columns)
  const chartData = useMemo(() => {
    const now = new Date();
    const todayStr = getLocalDateString(now);

    const filtered = filterSalesByPeriod(selectedPeriod);

    // 1. Bugun
    if (selectedPeriod === 'Bugun') {
      if (filtered.length === 0) return [];
      const hourMap = {};
      filtered.forEach(s => {
        const hNum = parseInt((s.time || '12:00').split(':')[0], 10);
        const h = isNaN(hNum) ? '12:00' : String(hNum).padStart(2, '0') + ':00';
        hourMap[h] = (hourMap[h] || 0) + (Number(s.total) || 0);
      });
      const sorted = Object.entries(hourMap).sort((a, b) => a[0].localeCompare(b[0]));
      return sorted.map(([hour, amount]) => ({
        day: hour,
        date: `Bugun, ${hour}`,
        amount
      }));
    }

    // 2. Kecha
    if (selectedPeriod === 'Kecha') {
      if (filtered.length === 0) return [];
      const hourMap = {};
      filtered.forEach(s => {
        const hNum = parseInt((s.time || '12:00').split(':')[0], 10);
        const h = String(hNum).padStart(2, '0') + ':00';
        hourMap[h] = (hourMap[h] || 0) + (Number(s.total) || 0);
      });
      const sorted = Object.entries(hourMap).sort((a, b) => a[0].localeCompare(b[0]));
      return sorted.map(([hour, amount]) => ({
        day: hour,
        date: `Kecha, ${hour}`,
        amount
      }));
    }

    // 3. Oxirgi 7 kun: Har bir kun uchun ustun (bo'sh kunlarda 0)
    if (selectedPeriod === 'Oxirgi 7 kun') {
      const days = [];
      const daySalesMap = {};
      filtered.forEach(s => {
        const d = s.date || todayStr;
        daySalesMap[d] = (daySalesMap[d] || 0) + (Number(s.total) || 0);
      });

      for (let i = 6; i >= 0; i--) {
        const dStr = getOffsetDateString(-i, now);
        const parts = dStr.split('-');
        const label = parts.length === 3 ? `${parts[2]}.${parts[1]}` : dStr;
        days.push({
          day: label,
          date: dStr,
          amount: daySalesMap[dStr] || 0
        });
      }
      return days;
    }

    // 4. Oxirgi 30 kun: Har bir kun uchun ustun
    if (selectedPeriod === 'Oxirgi 30 kun') {
      const days = [];
      const daySalesMap = {};
      filtered.forEach(s => {
        const d = s.date || todayStr;
        daySalesMap[d] = (daySalesMap[d] || 0) + (Number(s.total) || 0);
      });

      for (let i = 29; i >= 0; i--) {
        const dStr = getOffsetDateString(-i, now);
        const parts = dStr.split('-');
        const label = parts.length === 3 ? `${parts[2]}.${parts[1]}` : dStr;
        days.push({
          day: label,
          date: dStr,
          amount: daySalesMap[dStr] || 0
        });
      }
      return days;
    }

    // 5. Yil: 12 oy bo'yicha guruhlangan ustunlar
    if (selectedPeriod === 'Yil') {
      const monthNames = ['Yan', 'Fev', 'Mar', 'Apr', 'May', 'Iyun', 'Iyul', 'Avg', 'Sen', 'Okt', 'Noy', 'Dek'];
      const currentYear = todayStr.substring(0, 4);
      const currentMonthIndex = parseInt(todayStr.substring(5, 7), 10) - 1;

      const monthSalesMap = {};
      filtered.forEach(s => {
        const d = s.date || todayStr;
        if (d.startsWith(currentYear)) {
          const mIndex = parseInt(d.substring(5, 7), 10) - 1;
          monthSalesMap[mIndex] = (monthSalesMap[mIndex] || 0) + (Number(s.total) || 0);
        }
      });

      return monthNames.map((name, idx) => ({
        day: name,
        date: `${name} ${currentYear}`,
        amount: idx <= currentMonthIndex ? (monthSalesMap[idx] || 0) : 0
      }));
    }

    return [];
  }, [selectedPeriod, sales]);

  const chartDomain = useMemo(() => {
    return computeChartDomain(chartData, ['amount'], 100000);
  }, [chartData]);

  const formatYAxis = formatChartAxisNumber;

  // Payment Breakdown
  const paymentPieData = useMemo(() => {
    if (currentStats.cashSales === 0 && currentStats.cardSales === 0 && currentStats.transferSales === 0) {
      return [{ name: t('noData', 'Ma\'lumot yo\'q'), value: 1, color: '#E2E8F0', isPlaceholder: true }];
    }
    return [
      { name: t('kpiCash', 'Naqd'), value: currentStats.cashSales, color: '#10B981' },
      { name: t('kpiCard', 'Karta'), value: currentStats.cardSales, color: '#3B82F6' },
      { name: "Pul o'tkazmasi", value: currentStats.transferSales, color: '#8B5CF6' }
    ];
  }, [currentStats.cashSales, currentStats.cardSales, currentStats.transferSales, t]);

  // Top Products from real sales data
  const topProductsList = useMemo(() => {
    const filtered = filterSalesByPeriod(selectedPeriod);
    const productByIdMap = new Map();
    const productByNameMap = new Map();
    (products || []).forEach((p) => {
      if (!p) return;
      if (p.id !== undefined && p.id !== null) productByIdMap.set(String(p.id), p);
      if (p.name) productByNameMap.set(String(p.name).trim().toLowerCase(), p);
    });

    const productMap = {};
    filtered.forEach(s => {
      const entryLines = (Array.isArray(s.items) && s.items.length > 0)
        ? getPaidSaleBreakdownLines(s)
        : [s];
      entryLines.forEach(it => {
        const name = it.productName || it.product || 'Noma\'lum';
        const linePid = it.productId ?? it.product_id;
        const catalogProd = (linePid !== undefined && linePid !== null && productByIdMap.get(String(linePid)))
          || productByNameMap.get(String(name).trim().toLowerCase())
          || null;
        const canonicalUnit = resolveTopProductDisplayUnit(it, catalogProd);
        if (!productMap[name]) {
          productMap[name] = { qty: 0, soldGrams: 0, unit: canonicalUnit, total: 0 };
        }
        const rawQty = Number(it.qty);
        const q = Number.isFinite(rawQty) && rawQty > 0 ? rawQty : 0;
        if (canonicalUnit === 'kg') {
          const lineKg = q > 0
            ? q
            : (Number(it.weightGrams) > 0 ? roundStockQty(Number(it.weightGrams) / 1000) : 1);
          productMap[name].qty = roundStockQty(productMap[name].qty + lineKg);
        } else if (canonicalUnit === 'gramm') {
          const uw = resolveProductUnitWeightGrams(it.unitWeightGrams ?? catalogProd);
          const sg = it.soldGrams !== undefined && it.soldGrams !== null
            ? (Number(it.soldGrams) || 0)
            : Math.round((q > 0 ? q : 1) * uw * 1000) / 1000;
          productMap[name].soldGrams = Math.round((productMap[name].soldGrams + sg) * 1000) / 1000;
          productMap[name].qty = roundStockQty(productMap[name].qty + (q > 0 ? q : 1));
        } else {
          productMap[name].qty = roundStockQty(productMap[name].qty + (q > 0 ? q : 1));
        }
        productMap[name].total += Number(it.total) || 0;
      });
    });
    const sorted = Object.entries(productMap)
      .sort((a, b) => b[1].total - a[1].total)
      .slice(0, 5);
    return sorted.map(([name, data], i) => ({
      rank: i + 1,
      name,
      qty: data.qty,
      soldGrams: data.soldGrams,
      unit: data.unit,
      total: data.total
    }));
  }, [sales, products, selectedPeriod]);

  // Seller Stats from real sales data
  const sellerStats = useMemo(() => {
    const filtered = filterSalesByPeriod(selectedPeriod);
    const productByNameMap = new Map();
    (products || []).forEach((p) => {
      if (p?.name && p.id !== undefined && p.id !== null) {
        productByNameMap.set(String(p.name).trim().toLowerCase(), String(p.id).trim());
      }
    });
    const sellerMap = {};
    filtered.forEach(s => {
      const seller = s.seller || 'Noma\'lum';
      if (!sellerMap[seller]) sellerMap[seller] = { salesCount: 0, total: 0, itemsSold: 0, productNamesSet: new Set() };
      sellerMap[seller].salesCount += 1;
      sellerMap[seller].total += Number(s.total) || 0;
      sellerMap[seller].itemsSold += Number(s.qty) || 1;
      const lines = (Array.isArray(s.items) && s.items.length > 0) ? s.items : [s];
      lines.forEach((it) => {
        if (!it || it.isBonus) return;
        const nm = String(it.productName || it.product || it.name || '').trim();
        const rawPid = it.productId !== undefined && it.productId !== null
          ? String(it.productId).trim()
          : (it.product_id !== undefined && it.product_id !== null ? String(it.product_id).trim() : '');
        const pid = rawPid || (nm ? (productByNameMap.get(nm.toLowerCase()) || '') : '');
        if (pid) {
          sellerMap[seller].productNamesSet.add(`id:${pid}`);
        } else if (nm) {
          sellerMap[seller].productNamesSet.add(`name:${nm.toLowerCase()}`);
        }
      });
    });
    const bgColors = ['bg-blue-600', 'bg-indigo-600', 'bg-emerald-600', 'bg-purple-600', 'bg-amber-600'];
    return Object.entries(sellerMap)
      .sort((a, b) => b[1].total - a[1].total)
      .slice(0, 5)
      .map(([name, data], i) => ({
        name,
        salesCount: data.salesCount,
        total: data.total,
        itemsSold: data.itemsSold,
        productNamesSet: data.productNamesSet,
        uniqueProductCount: data.productNamesSet.size,
        initial: name.charAt(0).toUpperCase(),
        bg: bgColors[i % bgColors.length]
      }));
  }, [sales, products, selectedPeriod]);

  return (
    <div className="space-y-6 sm:space-y-8 max-sm:space-y-3 pb-16 max-sm:pb-8 font-sans select-none max-w-[1600px] mx-auto">
      {/* 1. Header & Period Filter Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 max-sm:gap-2">
        <div>
          <h1 className="text-2xl sm:text-3xl max-sm:text-lg font-black text-slate-900 tracking-tight flex items-center flex-wrap gap-3 max-sm:gap-1.5">
            <span>{t('salesTitle', 'SAVDO TAHLILI')}</span>
            <span className="text-xs max-sm:text-[10px] font-black px-3 max-sm:px-2 py-1 max-sm:py-0.5 bg-emerald-50 text-emerald-700 rounded-xl max-sm:rounded-lg border border-emerald-200 shadow-xs">
              {currentStore?.name || storeConfig.name}
            </span>
          </h1>
          <p className="text-xs max-sm:text-[11px] font-medium text-slate-600 dark:text-slate-300 mt-1 max-sm:mt-0.5">
            Savdolar, tushum va sotilgan mahsulotlarni kuzating.
          </p>
        </div>

        {/* Period Selector Pills */}
        <div className="flex items-center space-x-1.5 max-sm:space-x-1 p-1.5 max-sm:p-1 bg-white dark:bg-slate-900 rounded-2xl max-sm:rounded-xl border border-slate-200/80 dark:border-slate-800 shadow-xs overflow-x-auto sm:overflow-x-visible max-sm:w-full scrollbar-none">
          {periods.map((p) => {
            const isSelected = selectedPeriod === p.key;
            return (
              <button
                key={p.key}
                onClick={() => setSelectedPeriod(p.key)}
                className={`btn-pill-base px-3.5 sm:px-4 max-sm:px-2.5 py-2 max-sm:py-1.5 rounded-xl max-sm:rounded-lg text-xs sm:text-sm max-sm:text-[11px] ${isSelected
                    ? 'btn-pill-blue font-black'
                    : 'btn-pill-inactive'
                  }`}
              >
                {t(p.labelKey, p.fallback)}
              </button>
            );
          })}
        </div>
      </div>

      {/* 2. KPI Cards (7 in a row) */}
      <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-7 gap-4 max-sm:gap-2">
        {/* KPI 1: Jami savdo */}
        <div className="bg-white p-5 max-sm:p-3 rounded-3xl max-sm:rounded-2xl border border-slate-200/80 shadow-xs flex flex-col justify-between hover:shadow-md hover:border-emerald-200 transition-all group">
          <div className="flex items-center space-x-3 max-sm:space-x-2 mb-2.5 max-sm:mb-1.5">
            <div className="w-10 h-10 max-sm:w-7 max-sm:h-7 rounded-xl max-sm:rounded-lg bg-emerald-500 text-white flex items-center justify-center shadow-md shadow-emerald-500/20 shrink-0">
              <TrendingUp className="w-5 h-5 max-sm:w-3.5 max-sm:h-3.5 stroke-[2.2]" />
            </div>
            <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-600 dark:text-slate-300 leading-tight">
              {t('kpiTotalSales', 'Jami savdo')}
            </div>
          </div>
          <div>
            <div className="text-base sm:text-lg max-sm:text-sm font-black text-slate-900 tracking-tight tabular-nums">
              {currentStats.totalSales.toLocaleString()} <span className="text-xs max-sm:text-[10px] font-bold text-slate-600 dark:text-slate-300">{t('sum', 'so‘m')}</span>
            </div>
            <div className={`text-[11px] max-sm:text-[10px] font-bold flex items-center gap-1 mt-1 max-sm:mt-0.5 ${
              currentStats.salesGrowth?.isNegative ? 'text-rose-600' : currentStats.salesGrowth?.isZero ? 'text-slate-600 dark:text-slate-300' : 'text-emerald-600'
            }`}>
              <span>{currentStats.salesGrowth ? currentStats.salesGrowth.badgeText : currentStats.growthPct}</span>
            </div>
          </div>
        </div>

        {/* KPI 2: Sotilgan tovarlar */}
        <div
          data-testid="sales-kpi-sold-products"
          className="bg-white p-5 max-sm:p-3 rounded-3xl max-sm:rounded-2xl border border-slate-200/80 shadow-xs flex flex-col justify-between hover:shadow-md hover:border-blue-200 transition-all group"
        >
          <div className="flex items-center space-x-3 max-sm:space-x-2 mb-2.5 max-sm:mb-1.5">
            <div className="w-10 h-10 max-sm:w-7 max-sm:h-7 rounded-xl max-sm:rounded-lg bg-blue-600 text-white flex items-center justify-center shadow-md shadow-blue-600/20 shrink-0">
              <Package className="w-5 h-5 max-sm:w-3.5 max-sm:h-3.5 stroke-[2.2]" />
            </div>
            <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-600 dark:text-slate-300 leading-tight">
              {t('kpiSoldProducts', 'Sotilgan tovarlar')}
            </div>
          </div>
          <div>
            <div className="text-base sm:text-lg max-sm:text-sm font-black text-slate-900 tracking-tight tabular-nums">
              {currentStats.uniqueProductsCount} <span className="text-xs max-sm:text-[10px] font-bold text-slate-600 dark:text-slate-300">xil tovar</span>
            </div>
          </div>
        </div>

        {/* KPI 3: Savdolar soni */}
        <div className="bg-white p-5 max-sm:p-3 rounded-3xl max-sm:rounded-2xl border border-slate-200/80 shadow-xs flex flex-col justify-between hover:shadow-md hover:border-purple-200 transition-all group">
          <div className="flex items-center space-x-3 max-sm:space-x-2 mb-2.5 max-sm:mb-1.5">
            <div className="w-10 h-10 max-sm:w-7 max-sm:h-7 rounded-xl max-sm:rounded-lg bg-purple-600 text-white flex items-center justify-center shadow-md shadow-purple-600/20 shrink-0">
              <ShoppingCart className="w-5 h-5 max-sm:w-3.5 max-sm:h-3.5 stroke-[2.2]" />
            </div>
            <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-600 dark:text-slate-300 leading-tight">
              {t('kpiSalesCount', 'Savdolar soni')}
            </div>
          </div>
          <div>
            <div className="text-base sm:text-lg max-sm:text-sm font-black text-slate-900 tracking-tight tabular-nums">
              {currentStats.salesCount} <span className="text-xs max-sm:text-[10px] font-bold text-slate-600 dark:text-slate-300">{t('itemsUnit', 'ta')}</span>
            </div>
            <div className={`text-[11px] max-sm:text-[10px] font-bold flex items-center gap-1 mt-1 max-sm:mt-0.5 ${
              currentStats.salesCountGrowth?.isNegative ? 'text-rose-600' : currentStats.salesCountGrowth?.isZero ? 'text-slate-600 dark:text-slate-300' : 'text-emerald-600'
            }`}>
              <span>{currentStats.salesCountGrowth ? currentStats.salesCountGrowth.badgeText : currentStats.salesCountGrowthPct}</span>
            </div>
          </div>
        </div>

        {/* KPI 4: O'rtacha chek */}
        <div className="bg-white p-5 max-sm:p-3 rounded-3xl max-sm:rounded-2xl border border-slate-200/80 shadow-xs flex flex-col justify-between hover:shadow-md hover:border-amber-200 transition-all group">
          <div className="flex items-center space-x-3 max-sm:space-x-2 mb-2.5 max-sm:mb-1.5">
            <div className="w-10 h-10 max-sm:w-7 max-sm:h-7 rounded-xl max-sm:rounded-lg bg-amber-500 text-white flex items-center justify-center shadow-md shadow-amber-500/20 shrink-0">
              <Receipt className="w-5 h-5 max-sm:w-3.5 max-sm:h-3.5 stroke-[2.2]" />
            </div>
            <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-600 dark:text-slate-300 leading-tight">
              {t('kpiAverageCheck', 'O‘rtacha chek')}
            </div>
          </div>
          <div>
            <div className="text-base sm:text-lg max-sm:text-sm font-black text-slate-900 tracking-tight tabular-nums">
              {currentStats.averageCheck.toLocaleString()} <span className="text-xs max-sm:text-[10px] font-bold text-slate-600 dark:text-slate-300">{t('sum', 'so‘m')}</span>
            </div>
            <div className={`text-[11px] max-sm:text-[10px] font-bold flex items-center gap-1 mt-1 max-sm:mt-0.5 ${
              currentStats.avgCheckGrowth?.isNegative ? 'text-rose-600' : currentStats.avgCheckGrowth?.isZero ? 'text-slate-600 dark:text-slate-300' : 'text-emerald-600'
            }`}>
              <span>{currentStats.avgCheckGrowth ? currentStats.avgCheckGrowth.badgeText : currentStats.avgCheckGrowthPct}</span>
            </div>
          </div>
        </div>

        {/* KPI 5: Naqd */}
        <div className="bg-white p-5 max-sm:p-3 rounded-3xl max-sm:rounded-2xl border border-slate-200/80 shadow-xs flex flex-col justify-between hover:shadow-md hover:border-emerald-200 transition-all group">
          <div className="flex items-center space-x-3 max-sm:space-x-2 mb-2.5 max-sm:mb-1.5">
            <div className="w-10 h-10 max-sm:w-7 max-sm:h-7 rounded-xl max-sm:rounded-lg bg-emerald-600 text-white flex items-center justify-center shadow-md shadow-emerald-600/20 shrink-0">
              <Banknote className="w-5 h-5 max-sm:w-3.5 max-sm:h-3.5 stroke-[2.2]" />
            </div>
            <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-600 dark:text-slate-300 leading-tight">
              {t('kpiCash', 'Naqd')}
            </div>
          </div>
          <div>
            <div className="text-base sm:text-lg max-sm:text-sm font-black text-slate-900 tracking-tight tabular-nums">
              {currentStats.cashSales.toLocaleString()} <span className="text-xs max-sm:text-[10px] font-bold text-slate-600 dark:text-slate-300">{t('sum', 'so‘m')}</span>
            </div>
            <div className="text-[11px] max-sm:text-[10px] font-semibold text-slate-600 dark:text-slate-300 mt-1 max-sm:mt-0.5">
              {currentStats.cashPct}% ulush
            </div>
          </div>
        </div>

        {/* KPI 6: Karta */}
        <div className="bg-white p-5 max-sm:p-3 rounded-3xl max-sm:rounded-2xl border border-slate-200/80 shadow-xs flex flex-col justify-between hover:shadow-md hover:border-blue-200 transition-all group">
          <div className="flex items-center space-x-3 max-sm:space-x-2 mb-2.5 max-sm:mb-1.5">
            <div className="w-10 h-10 max-sm:w-7 max-sm:h-7 rounded-xl max-sm:rounded-lg bg-blue-600 text-white flex items-center justify-center shadow-md shadow-blue-600/20 shrink-0">
              <CreditCard className="w-5 h-5 max-sm:w-3.5 max-sm:h-3.5 stroke-[2.2]" />
            </div>
            <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-600 dark:text-slate-300 leading-tight">
              {t('kpiCard', 'Karta')}
            </div>
          </div>
          <div>
            <div className="text-base sm:text-lg max-sm:text-sm font-black text-slate-900 tracking-tight tabular-nums">
              {currentStats.cardSales.toLocaleString()} <span className="text-xs max-sm:text-[10px] font-bold text-slate-600 dark:text-slate-300">{t('sum', 'so‘m')}</span>
            </div>
            <div className="text-[11px] max-sm:text-[10px] font-semibold text-slate-600 dark:text-slate-300 mt-1 max-sm:mt-0.5">
              {currentStats.cardPct}% ulush
            </div>
          </div>
        </div>

        {/* KPI 7: O'tkazma to'lov */}
        <div
          data-testid="sales-kpi-transfer"
          className="bg-white p-5 max-sm:p-3 max-sm:col-span-2 rounded-3xl max-sm:rounded-2xl border border-slate-200/80 shadow-xs flex flex-col justify-between hover:shadow-md hover:border-violet-200 transition-all group"
        >
          <div className="flex items-center space-x-3 max-sm:space-x-2 mb-2.5 max-sm:mb-1.5">
            <div className="w-10 h-10 max-sm:w-7 max-sm:h-7 rounded-xl max-sm:rounded-lg bg-violet-600 text-white flex items-center justify-center shadow-md shadow-violet-600/20 shrink-0">
              <ArrowLeftRight className="w-5 h-5 max-sm:w-3.5 max-sm:h-3.5 stroke-[2.2]" />
            </div>
            <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-600 dark:text-slate-300 leading-tight">
              {t('kpiTransferPayment', 'O‘tkazma to‘lov')}
            </div>
          </div>
          <div className="max-sm:flex max-sm:items-baseline max-sm:justify-between">
            <div className="text-base sm:text-lg max-sm:text-sm font-black text-slate-900 tracking-tight tabular-nums">
              {currentStats.transferSales.toLocaleString()} <span className="text-xs max-sm:text-[10px] font-bold text-slate-600 dark:text-slate-300">{t('sum', 'so‘m')}</span>
            </div>
            <div className="text-[11px] max-sm:text-[10px] font-semibold text-slate-600 dark:text-slate-300 mt-1 max-sm:mt-0">
              {currentStats.transferPct}% ulush
            </div>
          </div>
        </div>
      </div>

      {/* 3. Middle Section: Dynamic Sales Graph (Left 8 cols) + Right stack (4 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 max-sm:gap-3">
        {/* Left Chart: SAVDO DINAMIKASI */}
        <div className="lg:col-span-8 bg-white p-6 max-sm:p-3.5 rounded-3xl max-sm:rounded-2xl border border-slate-200/80 shadow-xs flex flex-col justify-between min-w-0">
          <div className="flex items-center justify-between mb-4 max-sm:mb-2">
            <div className="flex items-center space-x-2.5 max-sm:space-x-2">
              <div className="w-8 h-8 max-sm:w-7 max-sm:h-7 rounded-xl max-sm:rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center shadow-xs">
                <LineChartIcon className="w-4 h-4 max-sm:w-3.5 max-sm:h-3.5 stroke-[2.5]" />
              </div>
              <h3 className="font-extrabold text-sm sm:text-base max-sm:text-xs text-slate-900">
                {t('salesDynamics', 'Savdo dinamikasi grafigi')}
              </h3>
            </div>
            <span className="text-xs max-sm:text-[11px] font-bold text-slate-600 dark:text-slate-300">
              {selectedPeriod}
            </span>
          </div>

          <div className="h-[290px] max-sm:h-[190px] w-full pt-2 max-sm:pt-1">
            {chartData.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-slate-600 dark:text-slate-300 space-y-2">
                <div className="w-10 h-10 rounded-2xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-500 dark:text-slate-400">
                  <LineChartIcon className="w-5 h-5" />
                </div>
                <span className="text-xs font-bold">{t('noSalesPeriod', 'Tanlangan davr uchun savdo ma’lumotlari mavjud emas')}</span>
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} margin={{ top: 20, right: 20, left: -10, bottom: 10 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#F1F5F9" />
                  <XAxis
                    dataKey="day"
                    axisLine={{ stroke: '#F1F5F9' }}
                    tickLine={false}
                    tick={{ fill: '#94A3B8', fontSize: 11, fontWeight: 700 }}
                  />
                  <YAxis
                    axisLine={false}
                    tickLine={false}
                    tick={{ fill: '#94A3B8', fontSize: 10, fontWeight: 600 }}
                    tickFormatter={formatYAxis}
                    domain={chartDomain}
                  />
                  <Tooltip
                    content={({ active, payload }) => {
                      if (active && payload && payload.length) {
                        return (
                          <div className="bg-white p-3 rounded-2xl shadow-xl border border-slate-100 text-center font-sans">
                            <div className="text-[10px] text-slate-600 dark:text-slate-300 font-extrabold">
                              {payload[0].payload.day} ({payload[0].payload.date})
                            </div>
                            <div className="text-xs sm:text-sm font-black text-blue-600 mt-0.5">
                              {Number(payload[0].value || 0).toLocaleString('uz-UZ')} {t('sum', 'so‘m')}
                            </div>
                          </div>
                        );
                      }
                      return null;
                    }}
                  />
                  <Bar
                    dataKey="amount"
                    name={t('salesDynamics', 'Savdo')}
                    fill="#3B82F6"
                    radius={[6, 6, 0, 0]}
                    maxBarSize={36}
                    minPointSize={2}
                  />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        {/* Right Stack: Bugun va oldingi savdo + To'lov turlari */}
        <div className="lg:col-span-4 space-y-5 max-sm:space-y-3">
          {/* Section 1: Bugun va oldingi savdo */}
          <div className="bg-white p-6 max-sm:p-3.5 rounded-3xl max-sm:rounded-2xl border border-slate-200/80 shadow-xs">
            <div className="flex items-center space-x-2.5 max-sm:space-x-2 mb-4 max-sm:mb-2.5">
              <div className="w-8 h-8 max-sm:w-7 max-sm:h-7 rounded-xl max-sm:rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center shadow-xs">
                <Scale className="w-4 h-4 max-sm:w-3.5 max-sm:h-3.5 stroke-[2.5]" />
              </div>
              <h3 className="font-extrabold text-sm sm:text-base max-sm:text-xs text-slate-900">
                {t('todayVsPrev', 'Bugun va oldingi savdo')}
              </h3>
            </div>

            <div className="grid grid-cols-2 gap-y-4 max-sm:gap-y-2.5 gap-x-3 pt-1">
              <div>
                <div className="text-[11px] max-sm:text-[10px] font-semibold text-slate-600 dark:text-slate-300">{t('currentSalesLabel', 'Joriy savdo')}</div>
                <div className="text-xs sm:text-sm font-black text-slate-900 mt-0.5 tabular-nums">
                  {currentStats.totalSales.toLocaleString()} {t('sum', 'so‘m')}
                </div>
              </div>

              <div>
                <div className="text-[11px] max-sm:text-[10px] font-semibold text-slate-600 dark:text-slate-300">{currentStats.previousLabel}</div>
                <div className="text-xs sm:text-sm font-black text-slate-900 mt-0.5 tabular-nums">
                  {currentStats.previousSales.toLocaleString()} {t('sum', 'so‘m')}
                </div>
              </div>

              <div>
                <div className="text-[11px] max-sm:text-[10px] font-semibold text-slate-600 dark:text-slate-300">{t('differenceLabel', 'Farq')}</div>
                <div className={`text-xs sm:text-sm font-black mt-0.5 tabular-nums ${
                  currentStats.diffSales < 0 ? 'text-rose-600' : currentStats.diffSales === 0 ? 'text-slate-600 dark:text-slate-300' : 'text-emerald-600'
                }`}>
                  {currentStats.diffSales > 0 ? '+ ' : ''}{currentStats.diffSales.toLocaleString()} {t('sum', 'so‘m')}
                </div>
              </div>

              <div>
                <div className="text-[11px] max-sm:text-[10px] font-semibold text-slate-600 dark:text-slate-300">{t('changePctLabel', 'O‘zgarish')}</div>
                <div className={`text-xs sm:text-sm font-black mt-0.5 flex items-center gap-1 ${
                  currentStats.diffSales < 0 ? 'text-rose-600' : currentStats.diffSales === 0 ? 'text-slate-500' : 'text-emerald-600'
                }`}>
                  <span>{currentStats.salesGrowth ? currentStats.salesGrowth.badgeText : currentStats.growthPct}</span>
                </div>
              </div>
            </div>
          </div>

          {/* Section 2: To‘lov turlari */}
          <div className="bg-white p-6 max-sm:p-3.5 rounded-3xl max-sm:rounded-2xl border border-slate-200/80 shadow-xs">
            <h3 className="font-extrabold text-sm sm:text-base max-sm:text-xs text-slate-900 mb-3 max-sm:mb-2">
              {t('paymentTypesTitle', 'To‘lov turlari taqsimoti')}
            </h3>

            <div className="flex items-center justify-between max-sm:gap-2.5">
              {/* Donut Chart with center value */}
              <div className="relative w-32 h-32 max-sm:w-24 max-sm:h-24 shrink-0 flex items-center justify-center">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={paymentPieData}
                      dataKey="value"
                      cx="50%"
                      cy="50%"
                      innerRadius="58%"
                      outerRadius="88%"
                      paddingAngle={3}
                      strokeWidth={0}
                    >
                      {paymentPieData.map((entry, index) => (
                        <Cell key={`cell-${index}`} fill={entry.color} />
                      ))}
                    </Pie>
                  </PieChart>
                </ResponsiveContainer>
              </div>

              {/* Legend List */}
              <div className="space-y-3 max-sm:space-y-2 pl-3 max-sm:pl-0 w-full min-w-0">
                <div className="flex items-center space-x-2.5 max-sm:space-x-2">
                  <span className="w-3 h-3 max-sm:w-2.5 max-sm:h-2.5 rounded-full bg-emerald-500 shrink-0"></span>
                  <div className="min-w-0">
                    <div className="text-xs max-sm:text-[11px] font-bold text-slate-800 sm:truncate max-sm:whitespace-normal max-sm:leading-tight">
                      {t('kpiCash', 'Naqd')} <span className="font-semibold text-slate-600 dark:text-slate-300 tabular-nums">{currentStats.cashSales.toLocaleString()} {t('sum', 'so‘m')}</span>
                    </div>
                    <div className="text-[11px] max-sm:text-[10px] font-bold text-slate-600 dark:text-slate-300">
                      ({currentStats.cashPct}%)
                    </div>
                  </div>
                </div>

                <div className="flex items-center space-x-2.5 max-sm:space-x-2">
                  <span className="w-3 h-3 max-sm:w-2.5 max-sm:h-2.5 rounded-full bg-blue-500 shrink-0"></span>
                  <div className="min-w-0">
                    <div className="text-xs max-sm:text-[11px] font-bold text-slate-800 sm:truncate max-sm:whitespace-normal max-sm:leading-tight">
                      {t('kpiCard', 'Karta')} <span className="font-semibold text-slate-600 dark:text-slate-300 tabular-nums">{currentStats.cardSales.toLocaleString()} {t('sum', 'so‘m')}</span>
                    </div>
                    <div className="text-[11px] max-sm:text-[10px] font-bold text-slate-600 dark:text-slate-300">
                      ({currentStats.cardPct}%)
                    </div>
                  </div>
                </div>

                <div className="flex items-center space-x-2.5 max-sm:space-x-2" data-testid="sales-payment-transfer-legend">
                  <span className="w-3 h-3 max-sm:w-2.5 max-sm:h-2.5 rounded-full bg-violet-500 shrink-0"></span>
                  <div className="min-w-0">
                    <div className="text-xs max-sm:text-[11px] font-bold text-slate-800 sm:truncate max-sm:whitespace-normal max-sm:leading-tight">
                      Pul o'tkazmasi <span className="font-semibold text-slate-600 dark:text-slate-300 tabular-nums">{currentStats.transferSales.toLocaleString()} {t('sum', 'so‘m')}</span>
                    </div>
                    <div className="text-[11px] max-sm:text-[10px] font-bold text-slate-600 dark:text-slate-300">
                      ({currentStats.transferPct}%)
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 4. Bottom Section: Eng ko‘p sotilgan mahsulotlar + Sotuvchilar bo‘yicha savdo */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 max-sm:gap-3">
        {/* Left: Eng ko‘p sotilgan mahsulotlar */}
        <div className="bg-white p-6 max-sm:p-3.5 rounded-3xl max-sm:rounded-2xl border border-slate-200/80 shadow-xs flex flex-col justify-between min-w-0">
          <div>
            <div className="flex items-center justify-between mb-4 max-sm:mb-2 pb-3 max-sm:pb-2 border-b border-slate-100">
              <div className="flex items-center space-x-2.5 max-sm:space-x-2">
                <div className="w-8 h-8 max-sm:w-7 max-sm:h-7 rounded-xl max-sm:rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center shadow-xs">
                  <Trophy className="w-4 h-4 max-sm:w-3.5 max-sm:h-3.5 stroke-[2.5]" />
                </div>
                <h3 className="font-extrabold text-sm sm:text-base max-sm:text-xs text-slate-900">
                  {t('topSellingProductsTitle', 'Eng ko‘p sotilgan tovarlar')}
                </h3>
              </div>
            </div>

            {/* List of 5 Products */}
            <div className="space-y-3 max-sm:space-y-1.5">
              {topProductsList.map((item) => (
                <div
                  key={item.rank}
                  className="flex items-center justify-between max-sm:gap-2 p-3 max-sm:p-2 rounded-2xl max-sm:rounded-xl hover:bg-slate-50 transition-colors"
                >
                  <div className="flex items-center space-x-3.5 max-sm:space-x-2 truncate min-w-0 flex-1">
                    <span className="w-6 max-sm:w-5 text-xs max-sm:text-[11px] font-black text-blue-600 shrink-0">
                      #{item.rank}
                    </span>
                    <div className="w-9 h-9 max-sm:w-7 max-sm:h-7 rounded-xl max-sm:rounded-lg bg-slate-100 text-slate-700 flex items-center justify-center shrink-0">
                      <Package className="w-4 h-4 max-sm:w-3.5 max-sm:h-3.5 text-slate-600" />
                    </div>
                    <div className="min-w-0">
                      <span className="font-extrabold text-xs sm:text-sm max-sm:text-xs text-slate-800 truncate block">
                        {item.name}
                      </span>
                      <span className="hidden max-sm:block text-[10px] font-bold text-blue-600">
                        {formatTopProductQuantity(item)}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center space-x-6 max-sm:space-x-0 text-right shrink-0">
                    <span className="max-sm:hidden text-xs font-bold text-blue-600 min-w-[60px]">
                      {formatTopProductQuantity(item)}
                    </span>
                    <span className="text-xs sm:text-sm max-sm:text-xs font-black text-slate-900 min-w-[90px] max-sm:min-w-0 tabular-nums">
                      {item.total.toLocaleString()} {t('sum', 'so‘m')}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Right: Sotuvchilar bo‘yicha savdo */}
        <div className="bg-white p-6 max-sm:p-3.5 rounded-3xl max-sm:rounded-2xl border border-slate-200/80 shadow-xs flex flex-col justify-between min-w-0">
          <div>
            <div className="flex items-center justify-between mb-4 max-sm:mb-2 pb-3 max-sm:pb-2 border-b border-slate-100">
              <div className="flex items-center space-x-2.5 max-sm:space-x-2">
                <div className="w-8 h-8 max-sm:w-7 max-sm:h-7 rounded-xl max-sm:rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center shadow-xs">
                  <Users className="w-4 h-4 max-sm:w-3.5 max-sm:h-3.5 stroke-[2.5]" />
                </div>
                <h3 className="font-extrabold text-sm sm:text-base max-sm:text-xs text-slate-900">
                  {t('sellerPerformanceTitle', 'Sotuvchilar bo‘yicha savdo')}
                </h3>
              </div>
            </div>

            {/* Seller Table */}
            {isMobile ? (
              <div className="space-y-2">
                {sellerStats.map((seller, index) => (
                  <div key={index} className="rounded-xl border border-slate-200/80 bg-slate-50/40 dark:bg-slate-900/30 p-2.5 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center space-x-2 min-w-0 flex-1">
                        <div className={`w-7 h-7 rounded-full ${seller.bg} text-white font-black text-[11px] flex items-center justify-center shadow-xs shrink-0`}>
                          {seller.initial}
                        </div>
                        <span className="font-extrabold text-slate-900 text-xs truncate">
                          {seller.name}
                        </span>
                      </div>
                      <span className="font-black text-slate-900 text-xs shrink-0 tabular-nums">
                        {seller.total.toLocaleString()} {t('sum', 'so‘m')}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[10px] text-slate-500 pt-1 border-t border-slate-200/60">
                      <span>{t('colSalesCount', 'Savdolar')}: <strong className="text-slate-700">{seller.salesCount}</strong></span>
                      <span>{t('colItemsSold', 'Sotilgan tovarlar')}: <strong className="text-slate-700 dark:text-slate-200">{seller.uniqueProductCount > 0 ? `${seller.uniqueProductCount} ta tur` : '—'}</strong></span>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs sm:text-sm font-sans">
                <thead>
                  <tr className="text-slate-600 dark:text-slate-300 font-extrabold text-[11px] uppercase tracking-wider border-b border-slate-100">
                    <th className="pb-3 font-semibold">{t('colEmployee', 'Xodim')}</th>
                    <th className="pb-3 text-center font-semibold">{t('colSalesCount', 'Savdolar')}</th>
                    <th className="pb-3 text-right font-semibold">{t('colTotalSales', 'Jami savdo')}</th>
                    <th className="pb-3 text-right font-semibold">{t('colItemsSold', 'Sotilgan tovarlar')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {sellerStats.map((seller, index) => (
                    <tr key={index} className="hover:bg-slate-50 transition-colors">
                      <td className="py-3.5">
                        <div className="flex items-center space-x-2.5">
                          <div className={`w-8 h-8 rounded-full ${seller.bg} text-white font-black text-xs flex items-center justify-center shadow-xs shrink-0`}>
                            {seller.initial}
                          </div>
                          <span className="font-extrabold text-slate-900 text-xs sm:text-sm">
                            {seller.name}
                          </span>
                        </div>
                      </td>
                      <td className="py-3.5 text-center font-bold text-slate-700">
                        {seller.salesCount}
                      </td>
                      <td className="py-3.5 text-right font-black text-slate-900">
                        {seller.total.toLocaleString()} {t('sum', 'so‘m')}
                      </td>
                      <td className="py-3.5 text-right font-bold text-slate-600 dark:text-slate-300 max-w-xs">
                        {seller.uniqueProductCount > 0 ? `${seller.uniqueProductCount} ta tur` : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
