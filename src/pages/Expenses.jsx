// src/pages/Expenses.jsx
// SAVATCHI — Qo'shimcha Xarajatlar sahifasi
import React, { useState, useMemo, useCallback, useEffect } from 'react';
import {
  Plus,
  Search,
  Filter,
  Calendar,
  Edit2,
  Trash2,
  X,
  Wallet,
  TrendingDown,
  Hash,
  Percent,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ChevronDown,
  CreditCard,
  Banknote,
  Building2,
  BarChart3,
  Save
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { useLanguage } from '../context/LanguageContext';
import { useToast } from '../context/ToastContext';
import { getLocalDateString } from '../utils/dateUtils';
import { useIsMobile } from '../utils/useIsMobile';

// Default xarajat turlari ro'yxati
const DEFAULT_EXPENSE_TYPES = [
  'Elektr toki',
  'Xodim maoshi',
  'Internet',
  'Suv',
  'Ijara',
  "Ta'mirlash",
  'Dekoratsiya',
  'Jihozlar',
  'Transport',
  'Reklama',
  'Soliq',
  'Tozalash',
  'Xavfsizlik',
  "Sug'urta",
  "Qog'oz va kanstovar"
];

const EXPENSE_TYPES_STORAGE_KEY = 'savatchi_expense_types_order';
const getExpenseTypesStorageKey = (userId, storeId) =>
  userId && storeId ? `savatchi_${userId}_expense_types_${storeId}` : EXPENSE_TYPES_STORAGE_KEY;

const loadScopedExpenseTypes = (userId, storeId, loadedExpenses = []) => {
  let baseList = [...DEFAULT_EXPENSE_TYPES];
  try {
    const scopedKey = getExpenseTypesStorageKey(userId, storeId);
    const saved = localStorage.getItem(scopedKey) || localStorage.getItem(EXPENSE_TYPES_STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed) && parsed.length > 0) {
        baseList = [...parsed];
      }
    }
  } catch {}
  if (Array.isArray(loadedExpenses) && loadedExpenses.length > 0) {
    loadedExpenses.forEach((exp) => {
      const n = (exp?.name || '').trim();
      if (n && !baseList.includes(n)) baseList.push(n);
    });
  }
  return baseList;
};

const isTransferExpenseType = (type) =>
  type === "Pul o'tkazmasi" ||
  type === 'Pul o‘tkazmasi' ||
  type === "Bank o'tkazmasi" ||
  type === 'Bank o‘tkazmasi';

const formatExpensePaymentLabel = (type) => {
  if (isTransferExpenseType(type)) return "Pul o'tkazmasi";
  return type || 'Naqd';
};

// To'lov usuli lucide ikonkalari
const PaymentIcon = ({ type, className = 'w-4 h-4' }) => {
  if (type === 'Karta') return <CreditCard className={className} />;
  if (isTransferExpenseType(type)) return <Building2 className={className} />;
  return <Banknote className={className} />;
};

const ITEMS_PER_PAGE = 10;

export const Expenses = () => {
  const {
    expenses = [],
    addExpense,
    updateExpense,
    deleteExpense,
    sales = [],
    products = [],
    currentStore,
    currentUserId,
    isEmployee
  } = useStore();
  const { t } = useLanguage();
  const { notifySuccess, notifyError, notifyDelete } = useToast();
  const isMobile = useIsMobile();

  // State
  const [showForm, setShowForm] = useState(false);
  const [editingExpense, setEditingExpense] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterCategory, setFilterCategory] = useState('Barchasi');
  const [currentPage, setCurrentPage] = useState(1);
  const [isSaving, setIsSaving] = useState(false);

  const expenseTypesScopeKey = useMemo(
    () => getExpenseTypesStorageKey(currentUserId, currentStore?.id),
    [currentUserId, currentStore?.id]
  );

  // Xarajat turlari — foydalanuvchi va do'kon kesimida localStorage dan yuklash, custom turlar saqlanadi
  const [expenseTypes, setExpenseTypes] = useState(() =>
    loadScopedExpenseTypes(currentUserId, currentStore?.id, expenses)
  );

  // Do'kon o'zgarganda yoki Bulutdan custom nomli xarajatlar kelganda ro'yxatni tiklash
  useEffect(() => {
    setExpenseTypes(loadScopedExpenseTypes(currentUserId, currentStore?.id, expenses));
  }, [currentUserId, currentStore?.id]);

  useEffect(() => {
    if (!Array.isArray(expenses) || expenses.length === 0) return;
    setExpenseTypes(prev => {
      const missing = expenses
        .map(e => (e?.name || '').trim())
        .filter(n => n && !prev.includes(n));
      return missing.length > 0 ? [...prev, ...missing] : prev;
    });
  }, [expenses]);

  // expenseTypes o'zgarganda tegishli do'kon kalitiga saqlash
  useEffect(() => {
    try {
      const serialized = JSON.stringify(expenseTypes);
      localStorage.setItem(expenseTypesScopeKey, serialized);
      localStorage.setItem(EXPENSE_TYPES_STORAGE_KEY, serialized);
    } catch {}
  }, [expenseTypes, expenseTypesScopeKey]);

  // Bugungi sana (forma uchun)
  const today = getLocalDateString();

  // Form state
  const [formData, setFormData] = useState({
    name: '',
    amount: '',
    date: today,
    paymentType: 'Naqd',
    note: ''
  });

  // Forma to'liqligini tekshirish (disabled logic)
  const isFormValid = useMemo(() => {
    const name = (formData.name || '').trim();
    const amount = Number(formData.amount);
    const date = (formData.date || '').trim();
    const paymentType = (formData.paymentType || '').trim();
    return name.length > 0 && amount > 0 && date.length > 0 && paymentType.length > 0;
  }, [formData]);

  // Reset form
  const resetForm = useCallback(() => {
    setFormData({ name: '', amount: '', date: today, paymentType: 'Naqd', note: '' });
    setEditingExpense(null);
    setShowForm(false);
    setIsSaving(false);
  }, [today]);

  // Open edit form
  const openEditForm = useCallback((expense) => {
    setFormData({
      name: expense.name || '',
      amount: String(expense.amount || ''),
      date: expense.date || today,
      paymentType: isTransferExpenseType(expense.paymentType) ? "Pul o'tkazmasi" : (expense.paymentType || 'Naqd'),
      note: expense.note || ''
    });
    setEditingExpense(expense);
    setShowForm(true);
    setIsSaving(false);
  }, [today]);

  // Handle form submit
  const handleSubmit = useCallback(async (e) => {
    e.preventDefault();
    if (!isFormValid || isSaving) return;
    const name = formData.name.trim();
    const amount = Number(formData.amount);
    if (!name || !amount || amount <= 0) return;

    setIsSaving(true);

    const expenseData = {
      name,
      amount: Math.round(amount),
      date: formData.date || today,
      paymentType: formData.paymentType || 'Naqd',
      note: formData.note.trim()
    };

    try {
      const res = editingExpense
        ? await updateExpense(editingExpense.id, expenseData)
        : await addExpense(expenseData);

      // Yangi tur qo'shilgan bo'lsa ro'yxatga kiriting
      if (name && !expenseTypes.includes(name)) {
        setExpenseTypes(prev => [...prev, name]);
      }

      if (res?._syncStatus !== 'queued') {
        notifySuccess('Saqlandi!', editingExpense ? 'Xarajat yangilandi.' : 'Yangi xarajat kiritildi.');
      }
      resetForm();
    } catch (err) {
      setIsSaving(false);
      notifyError('Xatolik', err?.message || 'Xarajatni saqlashda xatolik yuz berdi.');
    }
  }, [formData, editingExpense, today, addExpense, updateExpense, resetForm, isFormValid, isSaving, expenseTypes, notifySuccess, notifyError]);

  // Handle delete
  const handleDelete = useCallback(async (id) => {
    if (window.confirm("Ushbu xarajatni o'chirmoqchimisiz?")) {
      try {
        const res = await deleteExpense(id);
        if (res?._syncStatus !== 'queued') {
          notifyDelete('Xarajat o‘chirildi.', '');
        }
      } catch (err) {
        notifyError('Xatolik', err?.message || 'Xarajatni o‘chirishda xatolik.');
      }
    }
  }, [deleteExpense, notifyDelete, notifyError]);

  // Xarajat turini yuqoriga ko'chirish
  const moveTypeUp = useCallback((index) => {
    if (index <= 0) return;
    setExpenseTypes(prev => {
      const next = [...prev];
      [next[index - 1], next[index]] = [next[index], next[index - 1]];
      return next;
    });
  }, []);

  // Xarajat turini pastga ko'chirish
  const moveTypeDown = useCallback((index) => {
    setExpenseTypes(prev => {
      if (index >= prev.length - 1) return prev;
      const next = [...prev];
      [next[index], next[index + 1]] = [next[index + 1], next[index]];
      return next;
    });
  }, []);

  // ═══════ FILTRLANGAN VA SARALANGAN XARAJATLAR ═══════
  const filteredExpenses = useMemo(() => {
    let list = [...expenses];

    // Search filter
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      list = list.filter(e =>
        (e.name || '').toLowerCase().includes(q) ||
        (e.note || '').toLowerCase().includes(q)
      );
    }

    // Category filter
    if (filterCategory && filterCategory !== 'Barchasi') {
      if (filterCategory === "Pul o'tkazmasi") {
        list = list.filter(e => isTransferExpenseType(e.paymentType));
      } else {
        list = list.filter(e => (e.paymentType || 'Naqd') === filterCategory);
      }
    }

    // Sort by date descending
    list.sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.id || '').localeCompare(a.id || ''));
    return list;
  }, [expenses, searchQuery, filterCategory]);

  // ═══════ STATISTIKALAR ═══════
  const stats = useMemo(() => {
    const total = filteredExpenses.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
    const count = filteredExpenses.length;
    const avg = count > 0 ? Math.round(total / count) : 0;

    let salesTotal = 0;
    const relevantSales = (sales || []).filter(s => {
      if (!s || !s.date) return false;
      if (s.isReturned || s.status === 'Qaytarilgan' || s.status === 'Bekor qilingan') return false;
      if (s.isDebtCollection || s.saleType === 'debt_collection' || s.saleType === 'installment_payment') return false;
      return true;
    });
    salesTotal = relevantSales.reduce((sum, s) => sum + (Number(s.total) || 0), 0);
    const salesRatio = salesTotal > 0 ? ((total / salesTotal) * 100).toFixed(1) : '0.0';

    return { total, count, avg, salesRatio };
  }, [filteredExpenses, sales]);

  // ═══════ SAHIFALASH ═══════
  const totalPages = Math.max(1, Math.ceil(filteredExpenses.length / ITEMS_PER_PAGE));
  const paginatedExpenses = useMemo(() => {
    const start = (currentPage - 1) * ITEMS_PER_PAGE;
    return filteredExpenses.slice(start, start + ITEMS_PER_PAGE);
  }, [filteredExpenses, currentPage]);

  // Page reset on filter change
  useEffect(() => { setCurrentPage(1); }, [searchQuery, filterCategory]);

  // Unique expense names for suggestions (foydalanuvchi qo'shganlari)
  const uniqueNames = useMemo(() => {
    const names = new Set(expenses.map(e => e.name).filter(Boolean));
    return [...names].sort();
  }, [expenses]);

  // Format date for display
  const formatDate = (dateStr) => {
    if (!dateStr) return '—';
    const parts = dateStr.split('-');
    if (parts.length !== 3) return dateStr;
    return `${parts[2]}.${parts[1]}.${parts[0]}`;
  };

  return (
    <div className="space-y-6 max-sm:space-y-3 pb-12 max-sm:pb-8 font-sans select-none max-w-[1600px] mx-auto">
      {/* ═══════ HEADER ═══════ */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 max-sm:gap-2">
        <div>
          <h1 className="text-2xl sm:text-3xl max-sm:text-lg font-black text-slate-900 tracking-tight flex items-center gap-3 max-sm:gap-2">
            <Wallet className="w-7 h-7 max-sm:w-5 max-sm:h-5 text-orange-500 shrink-0" />
            <span>Qo'shimcha xarajatlar</span>
          </h1>
          <p className="text-xs max-sm:text-[11px] text-slate-600 dark:text-slate-300 mt-1 max-sm:mt-0.5">
            Do'koningiz uchun qo'shimcha xarajatlarni qo'shing va ularni boshqaring
          </p>
        </div>
        <div className="flex items-center gap-3 flex-wrap max-sm:w-full">
          <button
            onClick={() => { setShowForm(true); setEditingExpense(null); setFormData({ name: '', amount: '', date: today, paymentType: 'Naqd', note: '' }); setIsSaving(false); }}
            className="flex items-center justify-center gap-2 max-sm:gap-1.5 px-5 py-2.5 max-sm:w-full max-sm:py-2.5 max-sm:min-h-[40px] bg-gradient-to-r from-blue-600 to-indigo-600 text-white rounded-2xl max-sm:rounded-xl text-sm max-sm:text-xs font-bold shadow-lg shadow-blue-600/25 hover:shadow-xl hover:scale-[1.02] transition-all cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Yangi xarajat qo'shish
          </button>
        </div>
      </div>

      {/* ═══════ STATISTIK KARTALAR ═══════ */}
      <div className="grid grid-cols-1 max-sm:grid-cols-2 sm:grid-cols-2 xl:grid-cols-4 gap-5 max-sm:gap-2">
        {/* Jami xarajatlar */}
        <div className="bg-white p-6 max-sm:p-3 rounded-3xl max-sm:rounded-2xl border border-slate-200/80 shadow-xs hover:shadow-md hover:border-orange-200 transition-all flex items-center justify-between gap-2 group">
          <div className="space-y-1 max-sm:space-y-0.5 min-w-0">
            <span className="text-[11px] max-sm:text-[10px] font-extrabold uppercase tracking-wider text-slate-600 dark:text-slate-300 block sm:truncate max-sm:whitespace-normal max-sm:overflow-visible max-sm:leading-tight break-words">
              Jami xarajatlar
            </span>
            <div className="text-2xl sm:text-[26px] max-sm:text-sm font-black text-slate-900 tracking-tight tabular-nums">
              {stats.total.toLocaleString()} <span className="text-sm max-sm:text-[10px] font-bold text-slate-600 dark:text-slate-300">so'm</span>
            </div>
            <div className="text-[11px] max-sm:text-[10px] font-bold text-slate-600 dark:text-slate-300 mt-1 max-sm:mt-0.5 sm:truncate max-sm:whitespace-normal max-sm:overflow-visible max-sm:leading-tight break-words">
              Barcha vaqt bo'yicha
            </div>
          </div>
          <div className="w-12 h-12 max-sm:w-7 max-sm:h-7 rounded-2xl max-sm:rounded-lg bg-gradient-to-br from-orange-500 to-red-500 text-white flex items-center justify-center shadow-lg shadow-orange-500/25 shrink-0 group-hover:scale-105 transition-transform">
            <Wallet className="w-6 h-6 max-sm:w-3.5 max-sm:h-3.5 stroke-[2.2]" />
          </div>
        </div>

        {/* O'rtacha xarajat */}
        <div className="bg-white p-6 max-sm:p-3 rounded-3xl max-sm:rounded-2xl border border-slate-200/80 shadow-xs hover:shadow-md hover:border-blue-200 transition-all flex items-center justify-between gap-2 group">
          <div className="space-y-1 max-sm:space-y-0.5 min-w-0">
            <span className="text-[11px] max-sm:text-[10px] font-extrabold uppercase tracking-wider text-slate-600 dark:text-slate-300 block sm:truncate max-sm:whitespace-normal max-sm:overflow-visible max-sm:leading-tight break-words">
              O'rtacha xarajat
            </span>
            <div className="text-2xl sm:text-[26px] max-sm:text-sm font-black text-blue-600 tracking-tight tabular-nums">
              {stats.avg.toLocaleString()} <span className="text-sm max-sm:text-[10px] font-bold text-blue-700 dark:text-blue-300">so'm</span>
            </div>
            <div className="text-[11px] max-sm:text-[10px] font-bold text-slate-600 dark:text-slate-300 mt-1 max-sm:mt-0.5 sm:truncate max-sm:whitespace-normal max-sm:overflow-visible max-sm:leading-tight break-words">
              Har bir yozuv uchun
            </div>
          </div>
          <div className="w-12 h-12 max-sm:w-7 max-sm:h-7 rounded-2xl max-sm:rounded-lg bg-gradient-to-br from-blue-600 to-indigo-600 text-white flex items-center justify-center shadow-lg shadow-blue-600/25 shrink-0 group-hover:scale-105 transition-transform">
            <BarChart3 className="w-6 h-6 max-sm:w-3.5 max-sm:h-3.5 stroke-[2.2]" />
          </div>
        </div>

        {/* Jami yozuvlar */}
        <div className="bg-white p-6 max-sm:p-3 rounded-3xl max-sm:rounded-2xl border border-slate-200/80 shadow-xs hover:shadow-md hover:border-emerald-200 transition-all flex items-center justify-between gap-2 group">
          <div className="space-y-1 max-sm:space-y-0.5 min-w-0">
            <span className="text-[11px] max-sm:text-[10px] font-extrabold uppercase tracking-wider text-slate-600 dark:text-slate-300 block sm:truncate max-sm:whitespace-normal max-sm:overflow-visible max-sm:leading-tight break-words">
              Jami yozuvlar
            </span>
            <div className="text-2xl sm:text-[26px] max-sm:text-base font-black text-emerald-600 tracking-tight tabular-nums">
              {stats.count} <span className="text-sm max-sm:text-[10px] font-bold text-emerald-700 dark:text-emerald-300">ta</span>
            </div>
            <div className="text-[11px] max-sm:text-[10px] font-bold text-slate-600 dark:text-slate-300 mt-1 max-sm:mt-0.5 sm:truncate max-sm:whitespace-normal max-sm:overflow-visible max-sm:leading-tight break-words">
              Oylik
            </div>
          </div>
          <div className="w-12 h-12 max-sm:w-7 max-sm:h-7 rounded-2xl max-sm:rounded-lg bg-gradient-to-br from-emerald-500 to-teal-600 text-white flex items-center justify-center shadow-lg shadow-emerald-500/25 shrink-0 group-hover:scale-105 transition-transform">
            <Hash className="w-6 h-6 max-sm:w-3.5 max-sm:h-3.5 stroke-[2.2]" />
          </div>
        </div>

        {/* Savdoga nisbati */}
        <div className="bg-white p-6 max-sm:p-3 rounded-3xl max-sm:rounded-2xl border border-slate-200/80 shadow-xs hover:shadow-md hover:border-purple-200 transition-all flex items-center justify-between gap-2 group">
          <div className="space-y-1 max-sm:space-y-0.5 min-w-0">
            <span className="text-[11px] max-sm:text-[10px] font-extrabold uppercase tracking-wider text-slate-600 dark:text-slate-300 block sm:truncate max-sm:whitespace-normal max-sm:overflow-visible max-sm:leading-tight break-words">
              Savdoga nisbatan
            </span>
            <div className="text-2xl sm:text-[26px] max-sm:text-base font-black text-purple-600 dark:text-purple-400 tracking-tight tabular-nums">
              {stats.salesRatio}%
            </div>
            <div className="text-[11px] max-sm:text-[10px] font-bold text-slate-600 dark:text-slate-300 mt-1 max-sm:mt-0.5 sm:truncate max-sm:whitespace-normal max-sm:overflow-visible max-sm:leading-tight break-words">
              <Percent className="w-3 h-3 inline" /> Xarajat / Tushum
            </div>
          </div>
          <div className="w-12 h-12 max-sm:w-7 max-sm:h-7 rounded-2xl max-sm:rounded-lg bg-gradient-to-br from-purple-600 to-indigo-600 text-white flex items-center justify-center shadow-lg shadow-purple-600/25 shrink-0 group-hover:scale-105 transition-transform">
            <Percent className="w-6 h-6 max-sm:w-3.5 max-sm:h-3.5 stroke-[2.2]" />
          </div>
        </div>
      </div>

      {/* ═══════ JADVAL VA FORMA ═══════ */}
      <div className="flex flex-col xl:flex-row gap-6 max-sm:gap-3">
        {/* LEFT: Table */}
        <div className="flex-1 space-y-4 max-sm:space-y-2.5">
          {/* Search and filter bar */}
          <div className="flex flex-col sm:flex-row gap-3 max-sm:gap-2">
            <div className="relative flex-1">
              <Search className="absolute left-4 max-sm:left-3 top-1/2 -translate-y-1/2 w-4 h-4 max-sm:w-3.5 max-sm:h-3.5 text-slate-400" />
              <input
                type="text"
                placeholder="Xarajat nomi bo'yicha qidirish..."
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                className="w-full pl-11 max-sm:pl-8 pr-4 py-3 max-sm:py-2 bg-white border border-slate-200 rounded-2xl max-sm:rounded-xl text-sm max-sm:text-xs font-semibold text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-400 transition-all"
              />
            </div>
            <div className="relative">
              <Filter className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 max-sm:w-3.5 max-sm:h-3.5 text-slate-400" />
              <select
                value={filterCategory}
                onChange={e => setFilterCategory(e.target.value)}
                className="pl-9 pr-8 py-3 max-sm:py-2 max-sm:w-full bg-white border border-slate-200 rounded-2xl max-sm:rounded-xl text-sm max-sm:text-xs font-semibold text-slate-700 appearance-none cursor-pointer focus:outline-none focus:ring-2 focus:ring-blue-500/30"
              >
                <option value="Barchasi">Barchasi</option>
                <option value="Naqd">Naqd</option>
                <option value="Karta">Karta</option>
                <option value="Pul o'tkazmasi">Pul o'tkazmasi</option>
              </select>
            </div>
          </div>

          {/* Table */}
          <div className="bg-white rounded-3xl max-sm:rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
            {isMobile ? (
              <div className="p-2.5 space-y-2">
                {paginatedExpenses.length === 0 ? (
                  <div className="py-8 px-4 text-center text-slate-400">
                    <Wallet className="w-8 h-8 mx-auto text-slate-300 mb-1.5 stroke-[1.5]" />
                    <div className="font-bold text-xs">Xarajatlar topilmadi</div>
                    <div className="text-[11px] mt-0.5">Yangi xarajat qo'shish uchun yuqoridagi tugmani bosing</div>
                  </div>
                ) : (
                  paginatedExpenses.map(expense => (
                    <div key={expense.id} className="rounded-xl border border-slate-200/90 bg-slate-50/40 dark:bg-slate-900/30 p-3 space-y-1.5 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="font-bold text-slate-900 text-xs truncate">{expense.name}</div>
                          <div className="text-[10px] text-slate-500 mt-0.5">{formatDate(expense.date)}</div>
                        </div>
                        <span className="font-black text-slate-900 text-xs shrink-0 tabular-nums">
                          {Number(expense.amount || 0).toLocaleString()} so'm
                        </span>
                      </div>
                      {expense.note && (
                        <div className="text-[11px] text-slate-600 bg-white/70 dark:bg-slate-800/40 rounded-lg px-2 py-1 border border-slate-200/60 truncate">
                          {expense.note}
                        </div>
                      )}
                      <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-200/60">
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-200/80">
                          <PaymentIcon type={expense.paymentType} className="w-3 h-3" />
                          {formatExpensePaymentLabel(expense.paymentType)}
                        </span>
                        <div className="flex items-center gap-1">
                          <button
                            onClick={() => openEditForm(expense)}
                            className="p-1.5 min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg text-blue-600 hover:bg-blue-50 hover:text-blue-700 transition-colors cursor-pointer"
                            title="Tahrirlash"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => handleDelete(expense.id)}
                            className="p-1.5 min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg text-rose-500 hover:bg-rose-50 hover:text-rose-700 transition-colors cursor-pointer"
                            title="O'chirish"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs sm:text-sm font-sans">
                <thead>
                  <tr className="bg-slate-50/90 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 font-extrabold uppercase text-[11px] tracking-wider border-b border-slate-200/80 dark:border-slate-700/80">
                    <th className="py-4 px-5">Sana</th>
                    <th className="py-4 px-5">Xarajat turi</th>
                    <th className="py-4 px-5">Summa</th>
                    <th className="py-4 px-5">To'lov usuli</th>
                    <th className="py-4 px-5">Izoh</th>
                    <th className="py-4 px-5 text-right">Amallar</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-medium">
                  {paginatedExpenses.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-16 text-center text-slate-400">
                        <Wallet className="w-12 h-12 mx-auto text-slate-300 mb-3 stroke-[1.5]" />
                        <div className="font-bold text-sm">Xarajatlar topilmadi</div>
                        <div className="text-xs mt-1">Yangi xarajat qo'shish uchun yuqoridagi tugmani bosing</div>
                      </td>
                    </tr>
                  ) : (
                    paginatedExpenses.map(expense => (
                      <tr key={expense.id} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-4 px-5 text-slate-600 font-semibold text-xs whitespace-nowrap">
                          {formatDate(expense.date)}
                        </td>
                        <td className="py-4 px-5">
                          <span className="font-bold text-slate-900">{expense.name}</span>
                        </td>
                        <td className="py-4 px-5 font-black text-slate-900 whitespace-nowrap">
                          {Number(expense.amount || 0).toLocaleString()} so'm
                        </td>
                        <td className="py-4 px-5">
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-bold bg-slate-100 text-slate-700 border border-slate-200/80">
                            <PaymentIcon type={expense.paymentType} className="w-3.5 h-3.5" />
                            {formatExpensePaymentLabel(expense.paymentType)}
                          </span>
                        </td>
                        <td className="py-4 px-5 text-slate-500 text-xs max-w-[200px] truncate">
                          {expense.note || '—'}
                        </td>
                        <td className="py-4 px-5 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              onClick={() => openEditForm(expense)}
                              className="p-2 rounded-xl text-blue-600 hover:bg-blue-50 hover:text-blue-700 transition-colors"
                              title="Tahrirlash"
                            >
                              <Edit2 className="w-4 h-4" />
                            </button>
                            <button
                              onClick={() => handleDelete(expense.id)}
                              className="p-2 rounded-xl text-rose-500 hover:bg-rose-50 hover:text-rose-700 transition-colors"
                              title="O'chirish"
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

            {/* Footer: Total + Pagination */}
            <div className="px-5 py-4 border-t border-slate-100 flex flex-col sm:flex-row items-center justify-between gap-3">
              <div className="text-sm font-black text-slate-900">
                Jami: {stats.total.toLocaleString()} so'm
              </div>
              {totalPages > 1 && (
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                    disabled={currentPage === 1}
                    className="p-2 rounded-xl border border-slate-200 text-slate-500 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <span className="px-4 py-2 bg-blue-600 text-white rounded-xl text-xs font-black min-w-[36px] text-center">
                    {currentPage}
                  </span>
                  <button
                    onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                    disabled={currentPage === totalPages}
                    className="p-2 rounded-xl border border-slate-200 text-slate-500 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* RIGHT: Expense Form */}
        {showForm && (
          <div className="w-full xl:w-[360px] shrink-0 max-sm:order-first">
            <div className="bg-white rounded-3xl max-sm:rounded-2xl border border-slate-200/80 shadow-xs p-6 max-sm:p-4 space-y-5 max-sm:space-y-4 sticky max-sm:static top-28">
              <div className="flex items-center justify-between">
                <h3 className="font-black text-slate-900 text-base flex items-center gap-2">
                  <Plus className="w-5 h-5 text-blue-600" />
                  {editingExpense ? 'Xarajatni tahrirlash' : "Yangi xarajat qo'shish"}
                </h3>
                <button onClick={resetForm} className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors">
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form onSubmit={handleSubmit} className="space-y-4">
                {/* Xarajat turi — ro'yxat va tartib boshqaruvi */}
                <div>
                  <label className="text-xs font-bold text-slate-600 mb-1.5 block">
                    Xarajat turi <span className="text-rose-500">*</span>
                  </label>

                  {/* Xarajat turlari ro'yxati (tartib boshqaruvi bilan) */}
                  <div className="mb-2 border border-slate-200 rounded-2xl overflow-hidden max-h-[180px] overflow-y-auto bg-slate-50">
                    {expenseTypes.map((type, index) => {
                      const isSelected = formData.name === type;
                      return (
                        <div
                          key={type}
                          className={`flex items-center justify-between px-3 py-2 cursor-pointer transition-colors border-b border-slate-100 last:border-0 ${
                            isSelected
                              ? 'bg-blue-50 text-blue-700'
                              : 'hover:bg-slate-100 text-slate-700'
                          }`}
                        >
                          <span
                            className="flex-1 text-sm font-semibold truncate"
                            onClick={() => setFormData(prev => ({ ...prev, name: type }))}
                          >
                            {type}
                          </span>
                          {isSelected && (
                            <div className="flex items-center gap-0.5 ml-2 shrink-0">
                              <button
                                type="button"
                                onClick={(e) => { e.stopPropagation(); moveTypeUp(index); }}
                                disabled={index === 0}
                                className="p-1 rounded-lg text-blue-600 hover:bg-blue-100 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                                title="Yuqoriga ko'chirish"
                              >
                                <ChevronUp className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={(e) => { e.stopPropagation(); moveTypeDown(index); }}
                                disabled={index === expenseTypes.length - 1}
                                className="p-1 rounded-lg text-blue-600 hover:bg-blue-100 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                                title="Pastga ko'chirish"
                              >
                                <ChevronDown className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* Erkin kiritish maydoni */}
                  <input
                    type="text"
                    list="expense-names-list"
                    value={formData.name}
                    onChange={e => setFormData(prev => ({ ...prev, name: e.target.value }))}
                    placeholder="Yoki o'z nomini kiriting..."
                    className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-2xl text-sm font-semibold text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-400 transition-all"
                    required
                  />
                  <datalist id="expense-names-list">
                    {uniqueNames.map(n => <option key={n} value={n} />)}
                    {expenseTypes.map(n => <option key={`t-${n}`} value={n} />)}
                  </datalist>
                </div>

                {/* Summa */}
                <div>
                  <label className="text-xs font-bold text-slate-600 mb-1.5 block">
                    Summa <span className="text-rose-500">*</span>
                  </label>
                  <div className="relative">
                    <input
                      type="number"
                      min="0"
                      step="1000"
                      value={formData.amount}
                      onChange={e => setFormData(prev => ({ ...prev, amount: e.target.value }))}
                      placeholder="0"
                      className="w-full pr-12 pl-4 py-3 bg-slate-50 border border-slate-200 rounded-2xl text-sm font-bold text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-400 transition-all"
                      required
                    />
                    <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-600 dark:text-slate-300">so'm</span>
                  </div>
                </div>

                {/* Sana — to'liq kenglikda */}
                <div>
                  <label className="text-xs font-bold text-slate-600 mb-1.5 block">
                    Sana <span className="text-rose-500">*</span>
                  </label>
                  <div className="relative">
                    <Calendar className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
                    <input
                      type="date"
                      value={formData.date}
                      onChange={e => setFormData(prev => ({ ...prev, date: e.target.value }))}
                      className="w-full pl-9 pr-3 py-3 bg-slate-50 border border-slate-200 rounded-2xl text-sm font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-400 transition-all"
                      required
                    />
                  </div>
                </div>

                {/* To'lov usuli */}
                <div>
                  <label className="text-xs font-bold text-slate-600 mb-1.5 block">
                    To'lov usuli <span className="text-rose-500">*</span>
                  </label>
                  <select
                    value={formData.paymentType}
                    onChange={e => setFormData(prev => ({ ...prev, paymentType: e.target.value }))}
                    className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-2xl text-sm font-semibold text-slate-800 appearance-none cursor-pointer focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-400 transition-all"
                  >
                    <option value="Naqd">Naqd</option>
                    <option value="Karta">Karta</option>
                    <option value="Pul o'tkazmasi">Pul o'tkazmasi</option>
                  </select>
                </div>

                {/* Izoh */}
                <div>
                  <label className="text-xs font-bold text-slate-600 mb-1.5 block">
                    Izoh (ixtiyoriy)
                  </label>
                  <div className="relative">
                    <textarea
                      value={formData.note}
                      onChange={e => setFormData(prev => ({ ...prev, note: e.target.value.slice(0, 200) }))}
                      placeholder="Qo'shimcha izoh..."
                      rows={3}
                      maxLength={200}
                      className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-2xl text-sm font-medium text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-400 transition-all resize-none"
                    />
                    <span className="absolute right-3 bottom-2 text-[10px] text-slate-400 font-bold">
                      {(formData.note || '').length} / 200
                    </span>
                  </div>
                </div>

                {/* Buttons */}
                <div className="flex gap-3 pt-1">
                  <button
                    type="button"
                    onClick={resetForm}
                    className="flex-1 flex items-center justify-center gap-2 px-4 py-3 border border-slate-200 rounded-2xl text-sm font-bold text-slate-600 hover:bg-slate-50 transition-colors"
                  >
                    <X className="w-4 h-4" />
                    Bekor qilish
                  </button>
                  <button
                    type="submit"
                    disabled={!isFormValid || isSaving}
                    className={`flex-1 flex items-center justify-center gap-2 px-4 py-3 rounded-2xl text-sm font-bold transition-all ${
                      isFormValid && !isSaving
                        ? 'bg-gradient-to-r from-emerald-500 to-teal-600 text-white shadow-lg shadow-emerald-500/25 hover:shadow-xl hover:scale-[1.02]'
                        : 'bg-slate-100 text-slate-400 cursor-not-allowed'
                    }`}
                  >
                    <Save className="w-4 h-4" />
                    Saqlash
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
