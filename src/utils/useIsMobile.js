// src/utils/useIsMobile.js
import { useState, useEffect } from 'react';

const MOBILE_QUERY = '(max-width: 639.98px)';

/**
 * Telefon ekranlari (< 640px) uchun responsive aniqlash hooki.
 * Planshet (>= 768px) va desktop (>= 1024px) da har doim false qaytaradi.
 */
export function useIsMobile() {
  const [isMobile, setIsMobile] = useState(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return false;
    }
    return window.matchMedia(MOBILE_QUERY).matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return undefined;
    }
    const mq = window.matchMedia(MOBILE_QUERY);
    const update = (e) => setIsMobile(Boolean(e ? e.matches : mq.matches));
    update(mq);

    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', update);
      return () => mq.removeEventListener('change', update);
    }
    mq.addListener(update);
    return () => mq.removeListener(update);
  }, []);

  return isMobile;
}
