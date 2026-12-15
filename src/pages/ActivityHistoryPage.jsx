import React, { useMemo } from 'react';
import { useLanguage } from '../context/LanguageContext';
import { useStore } from '../context/StoreContext';
import { Clock, ArrowRight } from 'lucide-react';
import { normalizeActivityRecord, formatMoneyUZS, formatNumberUZS } from '../utils/activityUtils';
import {
  isGramUnit,
  resolveProductUnitWeightGrams,
  formatGramUnitDualQty
} from '../utils/weightUtils';

export const ActivityHistoryPage = () => {
  const { t } = useLanguage();
  const { activities = [], isOwner, isEmployee, currentUserName, currentUserId } = useStore();

  const visibleLogs = useMemo(() => {
    const normalized = (Array.isArray(activities) ? activities : [])
      .map(normalizeActivityRecord)
      .filter(Boolean);
    if (isOwner) return normalized;
    return normalized.filter(
      (act) =>
        (currentUserName && act.user === currentUserName) ||
        (currentUserId && act.userId === currentUserId)
    );
  }, [activities, isOwner, currentUserName, currentUserId]);

  if (isEmployee) {
    return (
      <div className="bg-white rounded-3xl p-12 text-center border border-slate-200/80 shadow-xs max-w-lg mx-auto mt-12 font-sans select-none">
        <div className="w-16 h-16 rounded-2xl bg-amber-50 text-amber-600 flex items-center justify-center mx-auto mb-4 border border-amber-200">
          <Clock className="w-8 h-8" />
        </div>
        <h3 className="text-lg font-black text-slate-800">Ruxsat cheklangan</h3>
        <p className="text-xs text-slate-600 dark:text-slate-300 mt-2 font-medium">
          Faoliyat tarixi faqat do‘kon egasi yoki ruxsat berilgan foydalanuvchilar uchun mo‘ljallangan.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-12 font-sans select-none">
      <div className="bg-white p-5 rounded-3xl border border-slate-100 shadow-sm">
        <h2 className="text-lg font-black text-slate-900 flex items-center space-x-2">
          <Clock className="w-5 h-5 text-indigo-600" />
          <span>{t('activityAuditTitle', 'Faoliyat & Audit Tarixi')}</span>
        </h2>
        <p className="text-xs text-slate-600 dark:text-slate-300">{t('activityAuditSubtitle', 'Do‘konda bajarilgan amallar tarixini ko‘ring.')}</p>
      </div>

      <div className="bg-white rounded-3xl p-6 border border-slate-100 shadow-sm">
        {visibleLogs.length === 0 ? (
          <div className="text-center py-12 text-slate-500 dark:text-slate-300 text-sm font-semibold">
            Hech qanday faoliyat yozuvi topilmadi
          </div>
        ) : (
          <div className="relative border-l-2 border-slate-100 pl-6 space-y-6">
            {visibleLogs.map((log) => (
              <div key={log.id} className="relative space-y-1.5">
                <div className="absolute -left-[31px] top-0.5 w-4 h-4 rounded-full bg-blue-600 ring-4 ring-white"></div>
                <div className="flex items-center space-x-2 flex-wrap gap-y-1">
                  <span className="text-xs font-black text-slate-900">{log.user}</span>
                  {log.actorRole && (
                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                      {log.actorRole}
                    </span>
                  )}
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 uppercase">
                    {log.category}
                  </span>
                  {log.storeName && (
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300">
                      {log.storeName}
                    </span>
                  )}
                  <span className="text-[11px] text-slate-600 dark:text-slate-300 font-medium">
                    • {log.date} {log.exactTime || log.time}
                  </span>
                </div>
                <p className="text-xs font-bold text-slate-800">{log.action}</p>
                {log.detail && (
                  <p className="text-xs font-medium text-slate-600 dark:text-slate-300">{log.detail}</p>
                )}

                {Array.isArray(log.changes) && log.changes.length > 0 && (
                  <div className="mt-1.5 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/70 space-y-1 text-xs">
                    {log.changes.map((c, idx) => (
                      <div key={idx} className="flex items-center justify-between gap-2 flex-wrap">
                        <span className="font-bold text-slate-700 dark:text-slate-200">{c.label || c.field}</span>
                        <span className="inline-flex items-center gap-1.5 flex-wrap text-slate-600 dark:text-slate-300">
                          <span className="text-rose-700 dark:text-rose-300 font-semibold">{String(c.before ?? '—')}</span>
                          <ArrowRight className="w-3 h-3 text-slate-400" />
                          <strong className="text-emerald-700 dark:text-emerald-300">{String(c.after ?? '—')}</strong>
                          {c.diff && <span className="font-extrabold text-slate-700 dark:text-slate-200">({c.diff})</span>}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {Array.isArray(log.items) && log.items.length > 0 && (
                  <div className="mt-1.5 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/70 space-y-1 text-xs">
                    {log.items.map((it, idx) => (
                      <div key={idx} className="flex items-center justify-between gap-2 flex-wrap">
                        <span className="font-bold text-slate-700 dark:text-slate-200">
                          {idx + 1}. {it.name || it.productName} {it.isBonus ? '(BONUS 0 so‘m)' : ''}
                        </span>
                        <span className="text-slate-600 dark:text-slate-300 font-semibold">
                          {it.isWeighted
                            ? `${it.weightGrams} g`
                            : (it.isGramUnitSale || isGramUnit(it.unit))
                              ? (() => {
                                  const uw = resolveProductUnitWeightGrams(it.unitWeightGrams);
                                  const sg = it.soldGrams !== undefined && it.soldGrams !== null
                                    ? (Number(it.soldGrams) || 0)
                                    : Math.round((Number(it.qty) || 0) * uw * 100) / 100;
                                  return formatGramUnitDualQty(it.qty, sg);
                                })()
                              : `${formatNumberUZS(it.qty)} ${it.unit || 'dona'}`} — {it.isBonus ? '0 so‘m' : formatMoneyUZS(it.total)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
