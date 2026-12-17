import React from 'react';
import { useCart } from '../context/CartContext';
import { useLanguage } from '../context/LanguageContext';
import { Star, Heart, ShoppingBag, Plus, Minus, Eye, Check } from 'lucide-react';

export const ProductCard = ({ product }) => {
  const { t, tProduct, tUnit } = useLanguage();
  const {
    cart,
    addToCart,
    updateQuantity,
    removeFromCart,
    toggleWishlist,
    isInWishlist,
    formatPrice,
    setSelectedProductModal
  } = useCart();

  const cartItem = cart.find(item => item.id === product.id);
  const isWishlisted = isInWishlist(product.id);

  return (
    <div className="group relative bg-white dark:bg-slate-900 rounded-3xl max-sm:rounded-2xl border border-gray-100 dark:border-gray-800/80 shadow-sm hover:shadow-xl hover:border-emerald-500/30 transition-all duration-300 flex flex-col justify-between overflow-hidden">
      {/* Top Image Section */}
      <div className="relative aspect-square max-sm:aspect-[4/3] overflow-hidden bg-gray-50 dark:bg-slate-800/40 p-4 max-sm:p-2">
        {/* Badge */}
        {product.badge && (
          <span className={`absolute top-3 left-3 max-sm:top-2 max-sm:left-2 z-10 ${product.badgeColor || 'bg-emerald-600'} text-white text-[11px] max-sm:text-[9px] font-extrabold px-2.5 py-1 max-sm:px-1.5 max-sm:py-0.5 rounded-full shadow-md`}>
            {product.badge}
          </span>
        )}

        {/* Wishlist Button */}
        <button
          onClick={() => toggleWishlist(product)}
          className={`absolute top-3 right-3 max-sm:top-2 max-sm:right-2 z-10 p-2 max-sm:p-1.5 rounded-full backdrop-blur-md transition-all duration-200 ${
            isWishlisted
              ? 'bg-rose-500 text-white shadow-lg shadow-rose-500/30 scale-110'
              : 'bg-white/80 dark:bg-slate-900/80 text-gray-400 hover:text-rose-500 hover:bg-white'
          }`}
          title={isWishlisted ? t('removeFromWishlist', "Saralanganlardan o'chirish") : t('addToWishlist', "Saralanganlarga saqlash")}
        >
          <Heart className={`w-4 h-4 max-sm:w-3.5 max-sm:h-3.5 ${isWishlisted ? 'fill-white' : ''}`} />
        </button>

        {/* Quick View Button on Hover */}
        <button
          onClick={() => setSelectedProductModal(product)}
          className="absolute inset-x-4 bottom-3 z-10 opacity-0 group-hover:opacity-100 transition-all duration-300 bg-slate-900/80 hover:bg-slate-900 text-white text-xs font-semibold py-2 px-3 rounded-xl backdrop-blur-md flex items-center justify-center space-x-1.5 shadow-lg transform translate-y-2 group-hover:translate-y-0"
        >
          <Eye className="w-3.5 h-3.5" />
          <span>{t('quickView', "Tezkor ko'rish")}</span>
        </button>

        {/* Product Image */}
        <img
          src={product.image}
          alt={tProduct(product.name)}
          onError={(e) => {
            if (e.currentTarget.dataset.fallbackApplied) return;
            e.currentTarget.dataset.fallbackApplied = '1';
            e.currentTarget.src = '/logo.svg';
          }}
          className="w-full h-full object-cover rounded-2xl group-hover:scale-105 transition-transform duration-500"
          loading="lazy"
        />
      </div>

      {/* Content Section */}
      <div className="p-4 max-sm:p-2.5 flex-1 flex flex-col justify-between space-y-3 max-sm:space-y-1.5">
        <div>
          {/* Seller / Subtitle */}
          <div className="flex items-center justify-between text-[11px] max-sm:text-[10px] text-gray-400 font-medium mb-1 max-sm:mb-0.5 gap-1">
            <span className="truncate">{product.seller || 'Savatchi Market'}</span>
            <div className="flex items-center space-x-1 max-sm:space-x-0.5 text-amber-500 font-bold shrink-0">
              <Star className="w-3.5 h-3.5 max-sm:w-3 max-sm:h-3 fill-amber-400 text-amber-400" />
              <span>{product.rating}</span>
              <span className="text-gray-400 font-normal max-sm:hidden">({product.reviewsCount})</span>
            </div>
          </div>

          {/* Title */}
          <h3
            onClick={() => setSelectedProductModal(product)}
            className="text-sm max-sm:text-xs font-bold text-gray-900 dark:text-gray-100 line-clamp-2 hover:text-emerald-600 dark:hover:text-emerald-400 cursor-pointer transition-colors leading-snug"
          >
            {tProduct(product.name)}
          </h3>
        </div>

        {/* Unit & Price */}
        <div>
          <div className="text-[11px] max-sm:text-[10px] font-medium text-gray-400">
            {tUnit(product.unit)} {t('unitFor', 'uchun')}
          </div>

          <div className="flex items-baseline flex-wrap space-x-2 max-sm:space-x-1 mt-0.5 tabular-nums">
            <span className="text-base max-sm:text-xs font-extrabold text-emerald-600 dark:text-emerald-400">
              {formatPrice(product.price)}
            </span>
            {product.originalPrice && (
              <span className="text-xs max-sm:text-[10px] text-gray-400 line-through">
                {formatPrice(product.originalPrice)}
              </span>
            )}
          </div>
        </div>

        {/* Add to Cart Actions */}
        <div className="pt-1 max-sm:pt-0.5">
          {cartItem ? (
            <div className="flex items-center justify-between bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-500/30 rounded-xl max-sm:rounded-lg p-1">
              <button
                onClick={() => {
                  if (cartItem.quantity === 1) {
                    removeFromCart(product.id);
                  } else {
                    updateQuantity(product.id, -1);
                  }
                }}
                className="w-8 h-8 max-sm:w-7 max-sm:h-7 rounded-lg bg-white dark:bg-slate-900 text-emerald-600 dark:text-emerald-400 font-bold flex items-center justify-center hover:bg-emerald-600 hover:text-white transition-colors shadow-sm"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>

              <span className="font-extrabold text-sm max-sm:text-xs text-emerald-700 dark:text-emerald-300 tabular-nums">
                {cartItem.quantity} <span className="max-sm:hidden">{tUnit(product.unit.includes('kg') ? 'kg' : 'dona')}</span>
              </span>

              <button
                onClick={() => updateQuantity(product.id, 1)}
                className="w-8 h-8 max-sm:w-7 max-sm:h-7 rounded-lg bg-emerald-600 text-white font-bold flex items-center justify-center hover:bg-emerald-700 transition-colors shadow-sm"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <button
              onClick={() => addToCart(product)}
              className="w-full bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-600 text-emerald-700 dark:text-emerald-300 hover:text-white font-bold py-2.5 max-sm:py-2 max-sm:min-h-[36px] px-4 max-sm:px-2 rounded-xl max-sm:rounded-lg border border-emerald-200 dark:border-emerald-900/60 hover:border-emerald-600 transition-all duration-200 flex items-center justify-center space-x-2 max-sm:space-x-1 text-xs max-sm:text-[11px] group-hover:shadow-md"
            >
              <ShoppingBag className="w-4 h-4 max-sm:w-3.5 max-sm:h-3.5 shrink-0" />
              <span className="truncate">{t('addToCart', "Savatchaga qo'shish")}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
