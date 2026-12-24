import { selectionKey } from "@/lib/catalogSelections.mjs";
import { useStore } from "@nanostores/react";
import { useEffect, useState } from "react";
import { ShoppingCart, Trash2, Plus, Minus, ArrowRight, Info, X } from "lucide-react";
import { $auth } from "@/lib/authStore";
import {
  $cart,
  $cartLoading,
  $cartMergeNotice,
  clearCart,
  dismissCartMergeNotice,
  getCartSummary,
  removeCartItem,
  updateCartQuantity,
} from "@/lib/cartStore";
import {
  formatMoney,
  QUOTE_NOTE_EN,
  QUOTE_PLACEHOLDER,
} from "@/lib/config";

export default function CartView({ selections }: { selections: Set<string> }) {
  const auth = useStore($auth);
  const items = useStore($cart);
  const loading = useStore($cartLoading);
  const mergeNotice = useStore($cartMergeNotice);
  const { totalCount, subtotal, hasQuoteItems } = getCartSummary(items);
  // HeaderActions can restore the guest cart before this island hydrates.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const isBusy = !mounted || !auth.initialized || loading;

  return (
    <div className="mx-auto max-w-[1120px] px-[16px] py-[26px] sm:px-[24px] sm:py-[34px]">
      <div className="flex flex-wrap items-end justify-between gap-[12px]">
        <div>
          <h1 className="text-[30px] font-extrabold text-white">
            Shopping Cart
          </h1>
          <p className="mt-[4px] text-[13px] text-slate-400">
            {isBusy
              ? "Loading your cart..."
              : `${totalCount} ${totalCount === 1 ? "item" : "items"}${
                  !auth.user && totalCount > 0
                    ? " · Saved locally on this device (automatically merges when you sign in)"
                    : ""
                }`}
          </p>
        </div>

        {!isBusy && items.length > 0 && (
          <button
            type="button"
            onClick={() => void clearCart()}
            className="min-h-11 cursor-pointer px-2 text-[12px] font-semibold text-slate-400 hover:text-rose-300"
          >
            Clear Cart
          </button>
        )}
      </div>

      {!isBusy && mergeNotice && (
        <div
          role="status"
          className="mt-[18px] flex items-start justify-between gap-[12px] rounded-[10px] border border-[#F0C75E]/40 bg-[#F0C75E]/10 px-[16px] py-[12px] text-[13px] text-[#FDE68A]"
        >
          <div className="flex items-start gap-[10px]">
            <Info className="mt-[2px] h-[16px] w-[16px] shrink-0 text-[#F0C75E]" />
            <p className="leading-relaxed">
              {mergeNotice.existingItemCount > 0 ? (
                <>
                  Merged your guest cart ({mergeNotice.guestItemCount}{" "}
                  {mergeNotice.guestItemCount === 1 ? "item" : "items"}) with{" "}
                  <strong className="text-white">
                    {mergeNotice.existingItemCount}{" "}
                    {mergeNotice.existingItemCount === 1 ? "item" : "items"}
                  </strong>{" "}
                  already saved in your account. Please review your items before
                  checkout.
                </>
              ) : (
                <>
                  Your guest cart ({mergeNotice.guestItemCount}{" "}
                  {mergeNotice.guestItemCount === 1 ? "item" : "items"}) was
                  synced to your account.
                </>
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={() => dismissCartMergeNotice()}
            aria-label="Dismiss notice"
            className="shrink-0 cursor-pointer rounded p-[2px] text-slate-300 hover:bg-white/10 hover:text-white"
          >
            <X className="h-[15px] w-[15px]" />
          </button>
        </div>
      )}

      {isBusy ? (
        <div className="mt-[28px] space-y-[12px]">
          <div className="h-[108px] animate-pulse rounded-[10px] border border-white/10 bg-[#111827]/60" />
          <div className="h-[108px] animate-pulse rounded-[10px] border border-white/10 bg-[#111827]/60" />
        </div>
      ) : items.length === 0 ? (
        <div className="mt-[28px] rounded-[12px] border border-white/10 bg-[#111827]/70 p-[42px] text-center">
          <ShoppingCart className="mx-auto h-[36px] w-[36px] text-slate-500" />
          <p className="mt-[14px] text-[18px] font-bold text-white">
            Your cart is empty
          </p>
          <p className="mt-[6px] text-[13px] text-slate-400">
            Pick a service, choose your tier or add-ons, and add it to your cart.
          </p>
          <a
            href="/categories"
            className="mt-[20px] inline-block rounded-full bg-[#D9A33A] px-[24px] py-[10px] text-[14px] font-bold text-[#181104] hover:bg-[#F0C75E]"
          >
            Browse All Services
          </a>
        </div>
      ) : (
        <div className="mt-[24px] grid gap-[24px] lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start">
          {/* 商品列表 */}
          <div className="space-y-[12px]">
            {items.map((item) => (
              <div
                key={item.item_key}
                className="flex flex-col gap-[14px] rounded-[10px] border border-white/10 bg-[#111827]/80 p-[16px] sm:flex-row sm:items-center"
              >
                <div className="flex min-w-0 flex-1 items-start gap-[12px] sm:items-center sm:gap-[14px]">
                  <a
                    href={`/products/${item.product_id}`}
                    className="h-[76px] w-[76px] shrink-0 overflow-hidden rounded-[7px] border border-white/10 bg-black/40 sm:h-[84px] sm:w-[96px]"
                  >
                    {item.product_image ? (
                      <img
                        src={item.product_image}
                        alt={item.product_name}
                        className="h-full w-full object-cover object-top"
                      />
                    ) : null}
                  </a>

                  <div className="min-w-0 flex-1">
                    <a
                      href={`/products/${item.product_id}`}
                      className="text-[16px] font-bold text-white hover:text-[#F0C75E]"
                    >
                      {item.product_name}
                      {!selections.has(selectionKey(item)) && <span className="ml-2 text-amber-300">Selection unavailable</span>}
                    </a>

                    <div className="mt-[6px] flex flex-wrap gap-[6px]">
                      {item.zone_name && (
                        <span className="rounded bg-white/10 px-[8px] py-[2px] text-[11px] font-semibold text-slate-200">
                          Zone: {item.zone_name}
                        </span>
                      )}
                      {item.tier_name && (
                        <span className="rounded bg-white/10 px-[8px] py-[2px] text-[11px] font-semibold text-slate-200">
                          Tier: {item.tier_name}
                        </span>
                      )}
                      {item.addon_name && (
                        <span className="rounded bg-[#F0C75E]/15 px-[8px] py-[2px] text-[11px] font-semibold text-[#F0C75E]">
                          Add-on: {item.addon_name}
                        </span>
                      )}
                    </div>

                    {item.is_quote && (
                      <p className="mt-[6px] text-[11px] font-semibold text-[#F0C75E]">
                        {QUOTE_PLACEHOLDER} · {QUOTE_NOTE_EN}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-[14px] sm:flex-col sm:items-end">
                  <div className="text-right">
                    {item.is_quote ? (
                      <span className="text-[18px] font-extrabold text-[#F0C75E]">
                        {QUOTE_PLACEHOLDER}
                      </span>
                    ) : (
                      <span className="text-[18px] font-extrabold text-white">
                        {formatMoney(item.unit_price * item.quantity)}
                      </span>
                    )}
                    {!item.is_quote && item.quantity > 1 && (
                      <span className="block text-[11px] text-slate-400">
                        {formatMoney(item.unit_price)} each
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-[12px]">
                    {item.is_quote ? (
                      <span className="rounded-[6px] border border-white/10 bg-[#0f1422] px-[10px] py-[6px] text-[12px] font-semibold text-slate-300">
                        Qty: {item.quantity}
                      </span>
                    ) : (
                      <div className="flex items-center rounded-[6px] border border-white/15 bg-[#0f1422]">
                        <button
                          type="button"
                          onClick={() =>
                            void updateCartQuantity(item.item_key, item.quantity - 1)
                          }
                          className="flex h-11 w-11 cursor-pointer items-center justify-center text-slate-300 hover:text-white sm:h-[34px] sm:w-[34px]"
                          aria-label="Decrease quantity"
                        >
                          <Minus className="h-[14px] w-[14px]" />
                        </button>
                        <span className="min-w-[28px] text-center text-[13px] font-bold text-white">
                          {item.quantity}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            void updateCartQuantity(item.item_key, item.quantity + 1)
                          }
                          className="flex h-11 w-11 cursor-pointer items-center justify-center text-slate-300 hover:text-white sm:h-[34px] sm:w-[34px]"
                          disabled={item.quantity >= 99}
                          aria-label="Increase quantity"
                        >
                          <Plus className="h-[14px] w-[14px]" />
                        </button>
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={() => void removeCartItem(item.item_key)}
                      className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-[6px] border border-white/10 text-slate-400 hover:border-rose-400/50 hover:text-rose-300 sm:h-[34px] sm:w-[34px]"
                      aria-label="Remove item"
                    >
                      <Trash2 className="h-[15px] w-[15px]" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>

          {/* 汇总卡片 */}
          <aside className="rounded-[10px] border border-white/10 bg-[#111827]/85 p-[22px] lg:sticky lg:top-[80px]">
            <h2 className="text-[18px] font-bold text-white">Order Summary</h2>

            <div className="mt-[16px] space-y-[10px] border-b border-white/10 pb-[14px] text-[14px]">
              <div className="flex justify-between text-slate-300">
                <span>Items</span>
                <span className="font-semibold text-white">{totalCount}</span>
              </div>
              <div className="flex justify-between text-slate-300">
                <span>Estimated Total</span>
                <span className="text-[20px] font-extrabold text-[#F0C75E]">
                  {subtotal > 0 ? formatMoney(subtotal) : ""}
                  {subtotal > 0 && hasQuoteItems ? " + " : ""}
                  {hasQuoteItems ? QUOTE_PLACEHOLDER : subtotal === 0 ? "$0.00" : ""}
                </span>
              </div>
            </div>

            {hasQuoteItems && (
              <div className="mt-[12px] rounded-[7px] border border-[#F0C75E]/30 bg-[#F0C75E]/10 p-[10px] text-[12px] leading-relaxed text-[#F0C75E]">
                Includes custom quote item(s). {QUOTE_NOTE_EN}.
              </div>
            )}

            {items.some(item => !selections.has(selectionKey(item))) ? (
              <p role="alert" className="mt-4 text-sm text-amber-300">
                Remove unavailable selections before checkout. Open the service to choose a new option.
              </p>
            ) : (
              <a
                href={auth.user ? "/checkout" : "/login?next=/checkout"}
                className="mt-[18px] flex w-full items-center justify-center gap-[8px] rounded-full bg-[#D9A33A] py-[12px] text-[14px] font-bold text-[#181104] transition-colors hover:bg-[#F0C35A]"
              >
                <span>
                  {auth.user ? "Proceed to Checkout" : "Sign In to Checkout"}
                </span>
                <ArrowRight className="h-[16px] w-[16px]" />
              </a>
            )}

            <p className="mt-[12px] text-center text-[11px] leading-relaxed text-slate-400">
              No online payment is charged here. After placing your order, you&apos;ll
              get an Order ID to confirm details &amp; pay via demo contact.
            </p>
          </aside>
        </div>
      )}
    </div>
  );
}
