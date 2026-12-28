import { useHydrated } from "./useHydrated";
import { useCallback, useEffect, useState } from "react";
import { useStore } from "@nanostores/react";
import { Package, RefreshCw, ArrowRight } from "lucide-react";
import { $auth } from "@/lib/authStore";
import { fetchMyOrders, type OrderRecord } from "@/lib/ordersApi";
import { formatMoney, ORDER_STATUS_META, QUOTE_PLACEHOLDER } from "@/lib/config";
import { formatCents } from "./quoteDraft";
import SetupBanner from "./SetupBanner";

function customerPaymentSummaryLine(order: OrderRecord): string | null {
  if (order.quote.exempt) return null;
  if (order.paidCents === null) return "Paid: Unverified";
  const refundSuffix =
    order.refundedCents > 0 ? ` · Refunded ${formatCents(order.refundedCents)}` : "";
  if (order.status === "cancelled") {
    return `Paid ${formatCents(order.paidCents)}${refundSuffix}`;
  }
  if (order.payment === "partial" && order.remainingCents !== null) {
    return `Paid ${formatCents(order.paidCents)} · Balance due ${formatCents(order.remainingCents)}${refundSuffix}`;
  }
  if (order.payment === "paid") {
    return `Paid in full (${formatCents(order.paidCents)})${refundSuffix}`;
  }
  if (!order.has_quote_items && order.remainingCents !== null && order.remainingCents > 0) {
    return `Paid ${formatCents(order.paidCents)} · Balance due ${formatCents(order.remainingCents)}${refundSuffix}`;
  }
  return `Paid ${formatCents(order.paidCents)}${refundSuffix}`;
}

export default function OrdersListView() {
  const hydrated = useHydrated();
  const auth = useStore($auth);
  const viewerId = auth.user?.id;
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [signIn, setSignIn] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (userId: string) => {
    setLoading(true);
    setError(null);
    setSignIn(false);
    const res = await fetchMyOrders(userId).catch(() => null);
    if (!res) {
      setLoading(false);
      setError("We couldn’t load your order information. Check your connection and try again.");
      return;
    }
    setSignIn(Boolean(res.signIn));
    setLoading(false);
    if (!res.ok) {
      setError(res.error || "Failed to load orders.");
      return;
    }
    setOrders(res.orders);
  }, []);

  useEffect(() => {
    if (!auth.initialized) return;
    if (!viewerId) {
      setLoading(false);
      return;
    }
    void load(viewerId);
  }, [auth.initialized, viewerId, load]);

  if (!hydrated || !auth.initialized) {
    return (
      <div className="mx-auto max-w-[1000px] px-[24px] py-[40px] text-slate-400">
        Loading orders...
      </div>
    );
  }

  if (!viewerId) {
    return (
      <div className="mx-auto max-w-[680px] px-[24px] py-[44px] space-y-[20px]">
        <SetupBanner />
        <div className="rounded-[12px] border border-white/10 bg-[#111827]/80 p-[32px] text-center">
          <Package className="mx-auto h-[34px] w-[34px] text-[#F0C75E]" />
          <h1 className="mt-[12px] text-[26px] font-extrabold text-white">
            Sign in to view your orders
          </h1>
          <p className="mt-[8px] text-[14px] text-slate-400">
            Track order status from confirmation through completion.
          </p>
          <a
            href="/login?next=/orders"
            className="mt-[22px] inline-block rounded-full bg-[#D9A33A] px-[24px] py-[10px] text-[14px] font-bold text-[#181104] hover:bg-[#F0C75E]"
          >
            Sign In
          </a>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[1000px] px-[16px] py-[26px] sm:px-[24px] sm:py-[34px]">
      <div className="flex flex-wrap items-center justify-between gap-[12px]">
        <div>
          <h1 className="text-[30px] font-extrabold text-white">My Orders</h1>
          {!loading && !error && (
            <p className="mt-[4px] text-[13px] text-slate-400">
              {orders.length} {orders.length === 1 ? "order" : "orders"} placed on this account
            </p>
          )}
        </div>

        <button
          type="button"
          disabled={loading}
          onClick={() => void load(viewerId)}
          className="inline-flex cursor-pointer items-center gap-[6px] rounded-full border border-white/15 bg-white/[0.04] px-[14px] py-[8px] text-[12px] font-bold text-slate-200 hover:border-[#F0C75E]/50 hover:text-[#F0C75E]"
        >
          <RefreshCw className={`h-[14px] w-[14px] ${loading ? "animate-spin" : ""}`} />
          Refresh
        </button>
      </div>

      {error && (
        <div className="mt-[18px] rounded-[8px] border border-rose-400/35 bg-rose-500/10 p-[14px] text-[13px] text-rose-200">
          {error}{" "}
          {signIn && (
            <a href="/login?reauth=1&next=/orders" className="underline">
              Sign In Again
            </a>
          )}
        </div>
      )}

      {loading ? (
        <p className="mt-[28px] text-[14px] text-slate-400">Loading your orders...</p>
      ) : error ? null : orders.length === 0 ? (
        <div className="mt-[28px] rounded-[12px] border border-white/10 bg-[#111827]/70 p-[40px] text-center">
          <Package className="mx-auto h-[34px] w-[34px] text-slate-500" />
          <p className="mt-[12px] text-[17px] font-bold text-white">No orders yet</p>
          <p className="mt-[6px] text-[13px] text-slate-400">
            Once you submit an order, you can track every step here.
          </p>
          <a
            href="/categories"
            className="mt-[18px] inline-block rounded-full bg-[#D9A33A] px-[22px] py-[10px] text-[13px] font-bold text-[#181104] hover:bg-[#F0C75E]"
          >
            Browse Services
          </a>
        </div>
      ) : (
        <div className="mt-[22px] space-y-[14px]">
          {orders.map((order) => {
            const st = ORDER_STATUS_META[order.status];
            return (
              <a
                key={order.id}
                href={`/orders/detail?id=${encodeURIComponent(order.id)}`}
                className="block rounded-[10px] border border-white/10 bg-[#111827]/80 p-[18px] transition-colors hover:border-[#F0C75E]/50"
              >
                <div className="flex flex-wrap items-center justify-between gap-[10px]">
                  <div className="flex flex-wrap items-center gap-[10px]">
                    <span className="whitespace-nowrap font-mono text-[15px] font-extrabold text-[#F0C75E]">
                      {order.order_no}
                    </span>
                    <span
                      className={`rounded-full border px-[10px] py-[2px] text-[11px] font-bold ${st.badgeClass}`}
                    >
                      {st.label}
                    </span>
                    {order.quote.exempt && (
                      <span className="rounded-full border border-emerald-400/40 bg-emerald-500/15 px-[9px] py-[2px] text-[11px] font-bold text-emerald-300">
                        No Payment Required
                      </span>
                    )}
                    {order.payment === "partial" && order.paidCents !== null && (
                      <span className="rounded-full border border-sky-400/40 bg-sky-500/15 px-[9px] py-[2px] text-[11px] font-bold text-sky-200">
                        Partial · {formatCents(order.paidCents)} paid
                      </span>
                    )}
                    {order.fulfillment === "halted" ? (
                      <span className="rounded-full border border-rose-400/45 bg-rose-500/15 px-[9px] py-[2px] text-[11px] font-bold text-rose-200">
                        Service Halted
                      </span>
                    ) : order.hasActiveCancellation ? (
                      <span className="rounded-full border border-amber-400/45 bg-amber-500/15 px-[9px] py-[2px] text-[11px] font-bold text-amber-200">
                        Cancellation Requested
                      </span>
                    ) : null}
                    {order.refundState === "refunded" ? (
                      <span className="rounded-full border border-purple-400/45 bg-purple-500/15 px-[9px] py-[2px] text-[11px] font-bold text-purple-200">
                        Refunded
                      </span>
                    ) : order.refundState === "partial" ? (
                      <span className="rounded-full border border-purple-400/45 bg-purple-500/15 px-[9px] py-[2px] text-[11px] font-bold text-purple-200">
                        Partially Refunded · {formatCents(order.refundedCents)}
                      </span>
                    ) : null}
                    {order.hasActiveRefund && (
                      <span className="rounded-full border border-amber-400/45 bg-amber-500/15 px-[9px] py-[2px] text-[11px] font-bold text-amber-200">
                        Refund in Progress
                      </span>
                    )}
                  </div>
                  <span className="text-[12px] text-slate-400">
                    {new Date(order.created_at).toLocaleString()}
                  </span>
                </div>

                <div className="mt-[12px] flex flex-wrap items-end justify-between gap-[12px]">
                  <div className="min-w-0 flex-1 space-y-[4px] break-words text-[13px] text-slate-300">
                    {order.order_items.slice(0, 3).map((it) => (
                      <div key={it.id}>
                        <span className="font-semibold text-white">{it.product_name}</span>
                        {it.tier_name ? ` — ${it.tier_name}` : ""}
                        {it.quantity > 1 ? ` × ${it.quantity}` : ""}
                      </div>
                    ))}
                    {order.order_items.length > 3 && (
                      <div className="text-[12px] text-slate-400">
                        +{order.order_items.length - 3} more item(s)
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-[14px]">
                    <div className="text-right">
                      <span className="block text-[18px] font-extrabold text-white">
                        {order.subtotal > 0 ? formatMoney(order.subtotal) : ""}
                        {order.subtotal > 0 && order.has_quote_items ? " + " : ""}
                        {order.has_quote_items
                          ? QUOTE_PLACEHOLDER
                          : order.subtotal === 0
                            ? "$0.00"
                            : ""}
                      </span>
                      {!order.has_quote_items && order.status === "pending" && (
                        <span className="block text-xs text-[#F0C75E]">{order.quote.message}</span>
                      )}
                      {order.has_quote_items && (
                        <span className="block text-[11px] text-[#F0C75E]">
                          Quote pending confirmation
                        </span>
                      )}
                      {(() => {
                        const paymentLine = customerPaymentSummaryLine(order);
                        if (!paymentLine) return null;
                        return (
                          <span
                            className={`mt-[2px] block text-[11px] font-semibold ${
                              order.payment === "partial"
                                ? "text-sky-200"
                                : order.payment === "paid"
                                  ? "text-emerald-300"
                                  : "text-slate-400"
                            }`}
                          >
                            {paymentLine}
                          </span>
                        );
                      })()}
                    </div>
                    <ArrowRight className="h-[18px] w-[18px] text-slate-400" />
                  </div>
                </div>
              </a>
            );
          })}
        </div>
      )}
    </div>
  );
}
