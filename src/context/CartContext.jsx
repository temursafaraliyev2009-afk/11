import React, { createContext, useContext, useState, useEffect, useMemo } from 'react';
import { useLanguage } from './LanguageContext';
import { useStore, getOrdersKey } from './StoreContext';
import { getLocalDateString } from '../utils/dateUtils';
import { isSupabaseConfigured } from '../lib/supabase';
import { createPublicStorefrontOrder, generateUUIDv4 } from '../services/supabaseDataService';
import { ORDER_STATUS } from '../utils/orderStatusUtils';

const CartContext = createContext();

export function generateStorefrontOrderId(existingIds = new Set()) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const candidate = `ORD-${generateUUIDv4()}`;
    if (!existingIds.has(candidate)) {
      return candidate;
    }
  }
  throw new Error("Buyurtma ID sini yaratishda takrorlanish yuz berdi. Qayta urinib ko'ring.");
}

export const CartProvider = ({ children }) => {
  const { lang, setLang } = useLanguage();
  // Get active store context for proper user-scoped order syncing
  const { currentStore, selectedStoreId, currentUserId } = useStore();
  const storeActiveId = currentStore?.id || selectedStoreId || null;

  // Cart Items
  const [cart, setCart] = useState(() => {
    try {
      const saved = localStorage.getItem('savatchi_cart');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  // Wishlist Items
  const [wishlist, setWishlist] = useState(() => {
    try {
      const saved = localStorage.getItem('savatchi_wishlist');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  // Currency (UZS or USD)
  const [currency, setCurrency] = useState('UZS'); // 'UZS' or 'USD'
  const exchangeRate = 12800; // 1 USD = 12,800 UZS

  // Unified Language ('UZ', 'RU', 'EN') linked to LanguageContext
  const language = (lang || 'uz').toUpperCase();
  const setLanguage = (newLang) => {
    if (newLang) setLang(newLang.toLowerCase());
  };

  // Active Region
  const [region, setRegion] = useState({ id: 'tashkent', name: 'Toshkent shahri', time: '15-30 daqiqa' });

  // Drawer / Modal states
  const [isCartOpen, setIsCartOpen] = useState(false);
  const [isCheckoutOpen, setIsCheckoutOpen] = useState(false);
  const [selectedProductModal, setSelectedProductModal] = useState(null);

  // Promo Code
  const [discountPercent, setDiscountPercent] = useState(0);
  const [appliedCoupon, setAppliedCoupon] = useState('');

  // Toast Notifications
  const [toasts, setToasts] = useState([]);

  // Orders History
  const [orders, setOrders] = useState(() => {
    try {
      const saved = localStorage.getItem('savatchi_orders');
      return saved ? JSON.parse(saved) : [
        {
          id: 'ORD-8921',
          date: '2026-09-08 14:30',
          total: 15630000,
          status: 'Yetkazildi',
          itemsCount: 2,
          deliveryAddress: 'Toshkent, Chilonzor 19, 45-uy'
        }
      ];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    localStorage.setItem('savatchi_cart', JSON.stringify(cart));
  }, [cart]);

  useEffect(() => {
    localStorage.setItem('savatchi_wishlist', JSON.stringify(wishlist));
  }, [wishlist]);

  useEffect(() => {
    localStorage.setItem('savatchi_orders', JSON.stringify(orders));
  }, [orders]);

  // Listen for real-time status updates and deletions from the admin dashboard
  useEffect(() => {
    const handleStatusUpdate = (e) => {
      const { id, status } = e.detail || {};
      if (id && status) {
        setOrders(prev => prev.map(o => o.id === id ? { ...o, status } : o));
      }
    };

    const handleOrderDeleted = (e) => {
      const { id } = e.detail || {};
      if (id) {
        setOrders(prev => prev.filter(o => o.id !== id));
      }
    };

    window.addEventListener('savatchi_order_status_updated', handleStatusUpdate);
    window.addEventListener('savatchi_order_deleted', handleOrderDeleted);
    return () => {
      window.removeEventListener('savatchi_order_status_updated', handleStatusUpdate);
      window.removeEventListener('savatchi_order_deleted', handleOrderDeleted);
    };
  }, []);

  const showToast = (message, type = 'success') => {
    const id = Date.now();
    setToasts(prev => [...prev, { id, message, type }]);
    setTimeout(() => {
      setToasts(prev => prev.filter(t => t.id !== id));
    }, 3000); // Aniq 3 soniya
  };

  const addToCart = (product, quantity = 1) => {
    setCart(prev => {
      const existing = prev.find(item => item.id === product.id);
      if (existing) {
        return prev.map(item =>
          item.id === product.id ? { ...item, quantity: item.quantity + quantity } : item
        );
      }
      return [...prev, { ...product, quantity }];
    });
    showToast(`"${product.name.slice(0, 25)}..." Savatchaga qo'shildi!`, 'success');
  };

  const removeFromCart = (productId) => {
    setCart(prev => prev.filter(item => item.id !== productId));
    showToast("Mahsulot savatchadan olib tashlandi", 'info');
  };

  const updateQuantity = (productId, delta) => {
    setCart(prev =>
      prev.map(item => {
        if (item.id === productId) {
          const newQty = item.quantity + delta;
          return newQty > 0 ? { ...item, quantity: newQty } : item;
        }
        return item;
      })
    );
  };

  const clearCart = () => {
    setCart([]);
  };

  const toggleWishlist = (product) => {
    setWishlist(prev => {
      const exists = prev.some(item => item.id === product.id);
      if (exists) {
        showToast("Saralanganlardan olib tashlandi", 'info');
        return prev.filter(item => item.id !== product.id);
      } else {
        showToast("Saralanganlarga saqlandi ❤️", 'success');
        return [...prev, product];
      }
    });
  };

  const isInWishlist = (productId) => {
    return wishlist.some(item => item.id === productId);
  };

  const applyPromoCode = (code) => {
    const cleanCode = code.trim().toUpperCase();
    if (cleanCode === 'SAVATCHI2026') {
      setDiscountPercent(15);
      setAppliedCoupon('SAVATCHI2026 (15% Chegirma)');
      showToast("15% Promo-kod muvaffaqiyatli qo'llandi! 🎉", 'success');
      return true;
    } else if (cleanCode === 'SUPER10') {
      setDiscountPercent(10);
      setAppliedCoupon('SUPER10 (10% Chegirma)');
      showToast("10% Promo-kod muvaffaqiyatli qo'llandi! 🎉", 'success');
      return true;
    } else {
      showToast("Noto'g'ri promo-kod kiritildi", 'error');
      return false;
    }
  };

  const createOrder = async (shippingDetails) => {
    if (!Array.isArray(cart) || cart.length === 0) {
      const err = new Error("Savatcha bo'sh. Avval mahsulot tanlang.");
      showToast(err.message, 'error');
      throw err;
    }

    const customerName = String(shippingDetails?.fullName || '').trim();
    const deliveryAddr = String(shippingDetails?.address || '').trim();
    if (customerName.length < 2 || !deliveryAddr) {
      const err = new Error("Iltimos, ismingiz va manzilingizni to'liq kiriting.");
      showToast(err.message, 'error');
      throw err;
    }

    for (const item of cart) {
      const q = Number(item?.quantity);
      if (!item?.id || !Number.isFinite(q) || q <= 0) {
        const err = new Error("Savatchadagi mahsulot miqdori noto'g'ri.");
        showToast(err.message, 'error');
        throw err;
      }
    }

    const subtotal = cart.reduce((sum, item) => sum + Number(item.price || 0) * Number(item.quantity || 0), 0);
    const discountAmount = (subtotal * discountPercent) / 100;
    const finalTotal = subtotal - discountAmount;

    const resolvedStoreId = storeActiveId || 'store_food';
    const storeOrdersKey = 'savatchi_orders_' + resolvedStoreId;
    const scopedKey = currentUserId ? getOrdersKey(currentUserId, resolvedStoreId) : null;

    let existingStoreOrders = [];
    let existingScopedOrders = [];
    const existingIds = new Set((orders || []).map(o => String(o?.id || '')));
    try {
      const existingRaw = localStorage.getItem(storeOrdersKey);
      existingStoreOrders = existingRaw ? JSON.parse(existingRaw) : [];
      if (!Array.isArray(existingStoreOrders)) existingStoreOrders = [];
      existingStoreOrders.forEach(o => { if (o?.id) existingIds.add(String(o.id)); });

      if (scopedKey) {
        const scopedRaw = localStorage.getItem(scopedKey);
        existingScopedOrders = scopedRaw ? JSON.parse(scopedRaw) : [];
        if (!Array.isArray(existingScopedOrders)) existingScopedOrders = [];
        existingScopedOrders.forEach(o => { if (o?.id) existingIds.add(String(o.id)); });
      }
    } catch (e) {
      console.warn('Failed to inspect existing local orders:', e);
    }

    const requestedId = shippingDetails?.orderId ? String(shippingDetails.orderId).trim() : null;
    if (requestedId && existingIds.has(requestedId)) {
      const err = new Error(`Buyurtma ID to'qnashuvi: #${requestedId} allaqachon mavjud.`);
      showToast(err.message, 'error');
      throw err;
    }

    const orderId = requestedId || generateStorefrontOrderId(existingIds);
    const productSummary = cart.map(i => `${i.name} (x${i.quantity || 1})`).join(', ');
    const totalQtyCount = cart.reduce((sum, item) => sum + Number(item.quantity || 1), 0);

    const newOrder = {
      id: orderId,
      date: new Date().toLocaleString('uz-UZ'),
      total: finalTotal,
      status: ORDER_STATUS.ON_THE_WAY,
      itemsCount: totalQtyCount,
      items: [...cart],
      deliveryAddress: `${deliveryAddr}, ${shippingDetails?.city || region.name}`,
      paymentMethod: shippingDetails?.paymentMethod
    };

    const adminOrder = {
      id: orderId,
      product: productSummary || 'Onlayn Xarid',
      supplier: customerName,
      customerName,
      customerPhone: shippingDetails?.phone || '',
      phone: shippingDetails?.phone || '',
      deliveryAddress: `${deliveryAddr}, ${shippingDetails?.city || region.name}`,
      date: getLocalDateString(new Date()),
      qty: `${totalQtyCount} dona`,
      total: finalTotal,
      status: ORDER_STATUS.ON_THE_WAY,
      type: 'customer',
      items: [...cart],
      storeId: resolvedStoreId,
      updatedAt: new Date().toISOString()
    };

    if (isSupabaseConfigured && resolvedStoreId && !String(resolvedStoreId).startsWith('store_food')) {
      try {
        const rpcRes = await createPublicStorefrontOrder(resolvedStoreId, adminOrder);
        if (rpcRes?.mode === 'rpc' && rpcRes?.data?.total !== undefined && Number.isFinite(Number(rpcRes.data.total))) {
          newOrder.total = Number(rpcRes.data.total);
          adminOrder.total = Number(rpcRes.data.total);
        }
      } catch (err) {
        const msg = err?.message || "Buyurtmani serverda saqlab bo'lmadi.";
        showToast(msg, 'error');
        throw err;
      }
    }

    // Persist locally only after Cloud validation/insert succeeds (or in offline/demo mode)
    try {
      localStorage.setItem(storeOrdersKey, JSON.stringify([adminOrder, ...existingStoreOrders.filter(o => o?.id !== adminOrder.id)]));
      if (scopedKey) {
        localStorage.setItem(scopedKey, JSON.stringify([adminOrder, ...existingScopedOrders.filter(o => o?.id !== adminOrder.id)]));
      }
    } catch (e) {
      console.warn('Failed to persist order in localStorage:', e);
    }

    setOrders(prev => [newOrder, ...prev.filter(o => o?.id !== newOrder.id)]);

    try {
      window.dispatchEvent(new CustomEvent('savatchi_order_created', { detail: adminOrder }));
    } catch (e) {}

    clearCart();
    setDiscountPercent(0);
    setAppliedCoupon('');
    setIsCheckoutOpen(false);
    showToast(`Buyurtma #${newOrder.id} qabul qilindi! Express yetkazib berish yo'lga chiqmoqda.`, 'success');
    return newOrder;
  };

  const formatPrice = (priceInUZS) => {
    if (currency === 'USD') {
      const usd = (priceInUZS / exchangeRate).toFixed(2);
      return `$${usd}`;
    }
    return `${priceInUZS.toLocaleString('uz-UZ')} so'm`;
  };

  const cartSubtotal = cart.reduce((sum, item) => sum + item.price * item.quantity, 0);
  const discountAmount = (cartSubtotal * discountPercent) / 100;
  const cartTotal = cartSubtotal - discountAmount;

  return (
    <CartContext.Provider
      value={{
        cart,
        wishlist,
        currency,
        setCurrency,
        language,
        setLanguage,
        region,
        setRegion,
        isCartOpen,
        setIsCartOpen,
        isCheckoutOpen,
        setIsCheckoutOpen,
        selectedProductModal,
        setSelectedProductModal,
        discountPercent,
        appliedCoupon,
        toasts,
        orders,
        addToCart,
        removeFromCart,
        updateQuantity,
        clearCart,
        toggleWishlist,
        isInWishlist,
        applyPromoCode,
        createOrder,
        formatPrice,
        cartSubtotal,
        discountAmount,
        cartTotal
      }}
    >
      {children}
    </CartContext.Provider>
  );
};

export const useCart = () => useContext(CartContext);
