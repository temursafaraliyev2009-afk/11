import React, { useState } from 'react';
import { Navigate } from 'react-router-dom';
import { useLanguage } from '../context/LanguageContext';
import { useStore } from '../context/StoreContext';
import { useToast } from '../context/ToastContext';
import { FileText, Plus, Search, CheckCircle2, X } from 'lucide-react';

export const DebtorsPage = () => {
  const { debts = [], addDebt, payDebt, isDebtsAllowed, isItemPendingDelete } = useStore();
  const { t } = useLanguage();
  const { notifySuccess, notifyError } = useToast();

  const [search, setSearch] = useState('');
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [newDebt, setNewDebt] = useState({ name: '', phone: '', amount: '' });

  if (!isDebtsAllowed) {
    return <Navigate to="/store/seller" replace />;
  }

  const handleAddDebt = async (e) => {
    e.preventDefault();
    if (!newDebt.name || !newDebt.amount) return;
    try {
      const res = await addDebt({
        name: newDebt.name.trim(),
        phone: newDebt.phone || '+998 90 000 00 00',
        amount: Number(newDebt.amount)
      });
      if (res?._syncStatus !== 'queued') {
        notifySuccess(t('debtSuccessTitle', 'Qarz qo‘shildi!'), `${newDebt.name} nomiga qarz kiritildi.`);
      }
      setIsAddOpen(false);
      setNewDebt({ name: '', phone: '', amount: '' });
    } catch (err) {
      notifyError('Xatolik', err?.message || 'Qarzni saqlashda xatolik yuz berdi.');
    }
  };

  const handlePayDebt = async (debt) => {
    const payAmount = Number(debt.amount) || 0;
    if (payAmount <= 0) return;
    try {
      const res = await payDebt(debt.id, payAmount);
      if (res?._syncStatus !== 'queued') {
        notifySuccess(t('debtPaidTitle', 'To‘lov qabul qilindi!'), `${debt.name} qarzi to‘liq yopildi.`);
      }
    } catch (err) {
      notifyError('Xatolik', err?.message || 'To‘lovni saqlashda xatolik yuz berdi.');
    }
  };

  const activeDebtors = (debts || []).filter(
    d => d && !isItemPendingDelete(d.id) && !d.isPaid && Number(d.amount) > 0
  );
  const totalDebt = activeDebtors.reduce((sum, d) => sum + (Number(d.amount) || 0), 0);

  const filtered = activeDebtors.filter(d => (d.name || '').toLowerCase().includes(search.toLowerCase()));

  return (
    <div className="space-y-6 pb-12 font-sans select-none w-full max-w-[1600px] min-w-0 mx-auto">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-5 rounded-3xl border border-slate-100 shadow-sm">
        <div>
          <h2 className="text-lg font-black text-slate-900 flex items-center space-x-2">
            <FileText className="w-5 h-5 text-amber-500" />
            <span>{t('debtorsList', "Qarzdorlar Ro'yxati")}</span>
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-300">{t('debtorsSubtitle', 'Mijozlar qarzi va to‘lovlarini boshqaring.')}</p>
        </div>

        <div className="flex items-center space-x-3">
          <div className="relative w-64">
            <Search className="w-4 h-4 text-slate-500 dark:text-slate-300 absolute left-3.5 top-3" />
            <input
              type="text"
              placeholder={t('searchDebtorByName', "Mijoz ismi bo'yicha...")}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 rounded-xl border border-slate-200 focus:outline-none"
            />
          </div>

          <button
            onClick={() => setIsAddOpen(true)}
            className="bg-gradient-to-r from-amber-500 to-orange-500 text-white font-bold text-xs py-2.5 px-4 rounded-xl shadow-lg shadow-amber-500/20 flex items-center space-x-1.5 hover:opacity-95"
          >
            <Plus className="w-4 h-4" />
            <span>{t('addDebt', "Qarz Qo'shish")}</span>
          </button>
        </div>
      </div>

      <div className="bg-white rounded-3xl border border-slate-100 shadow-sm overflow-hidden w-full">
        <div className="w-full overflow-hidden">
          <table className="w-full text-left text-xs table-fixed border-collapse">
            <colgroup>
              <col className="w-[26%]" />
              <col className="w-[20%]" />
              <col className="w-[22%]" />
              <col className="w-[18%]" />
              <col className="w-[14%]" />
            </colgroup>
            <thead>
              <tr className="bg-slate-50 text-slate-600 dark:text-slate-300 font-bold border-b border-slate-100 text-[10px] sm:text-[11px] uppercase tracking-wider">
                <th className="py-3 px-3 truncate">{t('debtorNameCol', 'Mijoz Ismi')}</th>
                <th className="py-3 px-3 truncate">{t('phoneLabel', 'Telefon')}</th>
                <th className="py-3 px-3 truncate">{t('debtAmountCol', 'Qarz Summasi')}</th>
                <th className="py-3 px-3 truncate">{t('dueDateCol', 'Muddati')}</th>
                <th className="py-3 px-3 text-right truncate">{t('actions', 'Amallar')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-medium">
              {filtered.map(d => (
                <tr key={d.id} className="hover:bg-slate-50/60 transition-colors">
                  <td className="py-3 px-3 font-bold text-slate-900 truncate" title={d.name}>{d.name}</td>
                  <td className="py-3 px-3 text-slate-500 font-medium truncate font-mono">{d.phone}</td>
                  <td className="py-3 px-3 font-black text-amber-600 truncate">{(Number(d.amount) || 0).toLocaleString()} {t('sum', "so'm")}</td>
                  <td className="py-3 px-3 text-slate-600 dark:text-slate-300 font-medium truncate">{d.dueDate || d.givenDate || '—'}</td>
                  <td className="py-3 px-3 text-right">
                    <button
                      onClick={() => handlePayDebt(d)}
                      className="bg-emerald-50 text-emerald-600 font-bold px-2 py-1 rounded-lg hover:bg-emerald-100 transition-colors inline-flex items-center space-x-1 shrink-0 cursor-pointer text-[11px]"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>{t('debtPaidAction', "To'landi")}</span>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {isAddOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl p-6 w-full max-w-md shadow-2xl border border-slate-100 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="font-bold text-slate-900 text-sm">{t('addNewDebt', 'Yangi Qarz Kiritish')}</h3>
              <button onClick={() => setIsAddOpen(false)} className="text-slate-500 dark:text-slate-300">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleAddDebt} className="space-y-3 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">{t('debtorNameCol', 'Mijoz Ismi')}</label>
                <input
                  type="text"
                  required
                  placeholder="Masalan: Sardor Rahimov"
                  value={newDebt.name}
                  onChange={(e) => setNewDebt({ ...newDebt, name: e.target.value })}
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">{t('phoneLabel', 'Telefon Raqami')}</label>
                <input
                  type="text"
                  placeholder="+998 90 123 45 67"
                  value={newDebt.phone}
                  onChange={(e) => setNewDebt({ ...newDebt, phone: e.target.value })}
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">{t('debtAmountCol', "Qarz Summasi (So'm)")}</label>
                <input
                  type="number"
                  required
                  placeholder="100000"
                  value={newDebt.amount}
                  onChange={(e) => setNewDebt({ ...newDebt, amount: e.target.value })}
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl"
                />
              </div>
              <button
                type="submit"
                className="w-full bg-gradient-to-r from-amber-500 to-orange-500 text-white font-bold py-3 rounded-xl shadow-lg mt-2"
              >
                {t('save', 'Saqlash')}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

