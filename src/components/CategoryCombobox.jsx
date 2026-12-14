// src/components/CategoryCombobox.jsx
import React, { useState, useEffect, useRef, useMemo } from 'react';
import { ChevronDown, Check, Plus, X, AlertTriangle } from 'lucide-react';
import {
  normalizeCategoryDisplay,
  normalizeCategoryKey,
  resolveCanonicalCategory,
  isStandardCategory
} from '../utils/categoryUtils';

/**
 * Mahsulot qo'shish va tahrirlash oynalari uchun yagona inline kategoriya tanlash,
 * erkin kiritish va custom kategoriyalarni xavfsiz o'chirish maydoni.
 */
export const CategoryCombobox = ({
  value = '',
  onChange,
  categories = [],
  standardCategories = [],
  onAddCategory,
  onDeleteCategory,
  placeholder = 'Kategoriya tanlang yoki yozing...',
  required = false,
  inputClassName = 'w-full p-3 pr-9 bg-slate-50 border border-slate-200 rounded-2xl font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20',
  testId = 'product-category-combobox'
}) => {
  const [inputValue, setInputValue] = useState(value || '');
  const [isOpen, setIsOpen] = useState(false);
  const [isFiltering, setIsFiltering] = useState(false);
  const [highlightedIdx, setHighlightedIdx] = useState(-1);
  const [pendingDeleteCat, setPendingDeleteCat] = useState(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const containerRef = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => {
    setInputValue(value || '');
  }, [value]);

  useEffect(() => {
    const handleOutside = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setIsOpen(false);
        setIsFiltering(false);
        setHighlightedIdx(-1);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const canonical = useMemo(
    () => resolveCanonicalCategory(inputValue, categories),
    [inputValue, categories]
  );

  const filteredOptions = useMemo(() => {
    const queryKey = normalizeCategoryKey(inputValue);
    if (!isFiltering || !queryKey) return categories;
    return categories.filter((c) => normalizeCategoryKey(c).includes(queryKey));
  }, [categories, inputValue, isFiltering]);

  const showCreateOption = Boolean(isFiltering && !canonical.isEmpty && !canonical.isDuplicate);
  const selectedKey = normalizeCategoryKey(value);

  const commitCategory = (rawText) => {
    const resolvedObj = resolveCanonicalCategory(rawText, categories);
    if (resolvedObj.isEmpty) {
      return '';
    }
    const finalValue = onAddCategory
      ? (onAddCategory(resolvedObj.value) || resolvedObj.value)
      : resolvedObj.value;
    setInputValue(finalValue);
    if (onChange) onChange(finalValue);
    setIsOpen(false);
    setIsFiltering(false);
    setHighlightedIdx(-1);
    setDeleteError('');
    setPendingDeleteCat(null);
    return finalValue;
  };

  const totalOptionsCount = filteredOptions.length + (showCreateOption ? 1 : 0);

  const handleKeyDown = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!isOpen) setIsOpen(true);
      if (totalOptionsCount > 0) {
        setHighlightedIdx((prev) => (prev + 1) % totalOptionsCount);
      }
      return;
    }

    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!isOpen) setIsOpen(true);
      if (totalOptionsCount > 0) {
        setHighlightedIdx((prev) => (prev <= 0 ? totalOptionsCount - 1 : prev - 1));
      }
      return;
    }

    if (e.key === 'Enter') {
      e.preventDefault();
      if (isOpen && highlightedIdx >= 0 && highlightedIdx < filteredOptions.length) {
        commitCategory(filteredOptions[highlightedIdx]);
        return;
      }
      commitCategory(inputValue);
      return;
    }

    if (e.key === 'Escape') {
      setIsOpen(false);
      setIsFiltering(false);
      setHighlightedIdx(-1);
      setPendingDeleteCat(null);
      setDeleteError('');
      setInputValue(value || '');
    }
  };

  const handleInputChange = (e) => {
    const nextRaw = e.target.value;
    setInputValue(nextRaw);
    setIsOpen(true);
    setIsFiltering(true);
    setHighlightedIdx(-1);
    setDeleteError('');
    if (onChange) onChange(nextRaw);
  };

  const handleBlur = () => {
    setIsOpen(false);
    setIsFiltering(false);
    setHighlightedIdx(-1);
    const cleaned = normalizeCategoryDisplay(inputValue);
    if (cleaned) {
      const resolvedObj = resolveCanonicalCategory(cleaned, categories);
      if (resolvedObj.value !== inputValue) {
        setInputValue(resolvedObj.value);
      }
      if (onChange && resolvedObj.value !== value) {
        onChange(resolvedObj.value);
      }
    }
  };

  const handleRequestDelete = (cat) => {
    setPendingDeleteCat(cat);
    setDeleteError('');
    setIsOpen(false);
  };

  const handleConfirmDelete = async () => {
    if (!pendingDeleteCat || !onDeleteCategory || isDeleting) return;
    setIsDeleting(true);
    setDeleteError('');
    try {
      const res = await onDeleteCategory(pendingDeleteCat);
      if (!res || !res.ok || res.blocked) {
        setDeleteError(
          res?.message ||
            `"${pendingDeleteCat}" kategoriyasini o‘chirib bo‘lmadi.`
        );
        return;
      }
      const deletedKey = normalizeCategoryKey(pendingDeleteCat);
      if (normalizeCategoryKey(inputValue) === deletedKey) {
        const fallback = categories.find((c) => normalizeCategoryKey(c) !== deletedKey) || '';
        setInputValue(fallback);
        if (onChange) onChange(fallback);
      }
      setPendingDeleteCat(null);
      setDeleteError('');
    } catch (err) {
      setDeleteError(err?.message || 'Kategoriyani o‘chirishda xatolik yuz berdi.');
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div ref={containerRef} className="relative" data-testid={testId}>
      <div className="relative">
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-expanded={isOpen}
          aria-autocomplete="list"
          required={required}
          data-testid={`${testId}-input`}
          value={inputValue}
          placeholder={placeholder}
          onFocus={() => {
            setIsOpen(true);
            setIsFiltering(false);
          }}
          onClick={() => {
            if (!isOpen) {
              setIsOpen(true);
              setIsFiltering(false);
            }
          }}
          onChange={handleInputChange}
          onKeyDown={handleKeyDown}
          onBlur={handleBlur}
          className={inputClassName}
        />
        <button
          type="button"
          tabIndex={-1}
          aria-label="Kategoriyalar ro'yxati"
          data-testid={`${testId}-toggle`}
          onMouseDown={(e) => {
            e.preventDefault();
            setIsOpen((prev) => {
              const next = !prev;
              if (next) {
                setIsFiltering(false);
                setPendingDeleteCat(null);
                setDeleteError('');
                inputRef.current?.focus();
              }
              return next;
            });
          }}
          className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-500 hover:text-slate-700 cursor-pointer"
        >
          <ChevronDown className={`w-4 h-4 transition-transform duration-150 ${isOpen ? 'rotate-180' : ''}`} />
        </button>
      </div>

      {isOpen && totalOptionsCount > 0 && (
        <div
          role="listbox"
          data-testid={`${testId}-listbox`}
          className="absolute left-0 right-0 mt-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-xl z-50 max-h-52 overflow-y-auto py-1.5"
        >
          {filteredOptions.map((cat, idx) => {
            const isSelected = normalizeCategoryKey(cat) === selectedKey;
            const isHighlighted = highlightedIdx === idx;
            const isCustom = Boolean(onDeleteCategory && !isStandardCategory(cat, standardCategories));
            return (
              <div
                key={cat}
                role="option"
                aria-selected={isSelected}
                data-testid={`${testId}-option`}
                onMouseDown={(e) => {
                  e.preventDefault();
                  commitCategory(cat);
                }}
                className={`w-full px-3.5 py-2 text-left text-xs font-semibold flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                  isHighlighted
                    ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-200'
                    : isSelected
                    ? 'bg-emerald-50/80 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 font-bold'
                    : 'text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <span className="truncate flex-1">{cat}</span>
                <div className="flex items-center gap-1 shrink-0">
                  {isSelected && <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />}
                  {isCustom && (
                    <button
                      type="button"
                      data-testid={`${testId}-delete-btn`}
                      aria-label={`${cat} kategoriyasini o‘chirish`}
                      title="Kategoriyani o‘chirish"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        handleRequestDelete(cat);
                      }}
                      className="w-5 h-5 rounded-md flex items-center justify-center text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 transition-colors cursor-pointer"
                    >
                      <X className="w-3 h-3 stroke-[2.5]" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}

          {showCreateOption && (
            <button
              type="button"
              role="option"
              data-testid={`${testId}-create-option`}
              onMouseDown={(e) => {
                e.preventDefault();
                commitCategory(canonical.value);
              }}
              className={`w-full px-3.5 py-2 text-left text-xs font-bold flex items-center gap-2 border-t border-slate-100 dark:border-slate-800 transition-colors cursor-pointer ${
                highlightedIdx === filteredOptions.length
                  ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-200'
                  : 'text-blue-600 dark:text-blue-300 hover:bg-blue-50/70 dark:hover:bg-blue-950/40'
              }`}
            >
              <Plus className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Yangi qo‘shish: &ldquo;{canonical.value}&rdquo;</span>
            </button>
          )}
        </div>
      )}

      {pendingDeleteCat && (
        <div
          data-testid={`${testId}-delete-confirm`}
          className="mt-2 p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700 space-y-2.5 text-xs"
        >
          <div className="font-bold text-slate-800 dark:text-slate-100 leading-snug">
            &ldquo;{pendingDeleteCat}&rdquo; kategoriyasini o‘chirishni tasdiqlaysizmi?
          </div>

          {deleteError && (
            <div
              data-testid={`${testId}-delete-error`}
              className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800/60 text-rose-700 dark:text-rose-200 font-semibold flex items-start gap-2 leading-snug"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              <span>{deleteError}</span>
            </div>
          )}

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              data-testid={`${testId}-delete-cancel`}
              disabled={isDeleting}
              onClick={() => {
                setPendingDeleteCat(null);
                setDeleteError('');
              }}
              className="px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 cursor-pointer"
            >
              Bekor qilish
            </button>
            <button
              type="button"
              data-testid={`${testId}-delete-submit`}
              disabled={isDeleting}
              onClick={handleConfirmDelete}
              className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold cursor-pointer disabled:opacity-60"
            >
              {isDeleting ? 'Tekshirilmoqda...' : 'O‘chirish'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
