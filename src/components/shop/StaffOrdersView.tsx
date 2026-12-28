import { confirmDiscard, useDraftGuard } from "./useDraftGuard";
import AuditHistory from "./AuditHistory";
import ReasonDialog from "./ReasonDialog";
import QuotePanel from "./QuotePanel";
import StaffCancellationPanel from "./StaffCancellationPanel";
import StaffPaymentPanel from "./StaffPaymentPanel";
import StaffRefundPanel from "./StaffRefundPanel";
import { formatCents } from "./quoteDraft";
import {
  countStaffQueues,
  matchesStaffQueue,
  quoteTaskForOrder,
  STAFF_QUEUE_ITEMS,
  summarizeLifecycleDimensions,
  type StaffQueueKey,
} from "@/lib/staffQueue";
import { useCallback, useEffect, useState } from "react";
import { useStore } from "@nanostores/react";
import { ChevronRight, ShieldCheck, RefreshCw, Search, Check, Users } from "lucide-react";
import { $auth, isAdminRole, isStaffRole } from "@/lib/authStore";
import {
  canSetStatus,
  fetchAllOrdersForStaff,
  updateOrderByStaff,
  type OrderRecord,
} from "@/lib/ordersApi";
import {
  formatMoney,
  ORDER_STATUS_LIST,
  ORDER_STATUS_META,
  QUOTE_PLACEHOLDER,
  type OrderStatus,
} from "@/lib/config";
import { activeRefundBlocksTransitionError, blockingActiveRefundForStatus } from "@/lib/trade";
import { useHydrated } from "./useHydrated";

export default function StaffOrdersView() {
  const hydrated = useHydrated();
  const auth = useStore($auth);
  const viewerId = auth.user?.id;
  const [loadVersion, setLoadVersion] = useState(0);
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [queueFilter, setQueueFilter] = useState<StaffQueueKey>("all");
  const [statusFilter, setStatusFilter] = useState<OrderStatus | "all">("all");
  const [taskFilter, setTaskFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [reasonId, setReasonId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [draftStatus, setDraftStatus] = useState<Record<string, OrderStatus>>({});
  const [draftNote, setDraftNote] = useState<Record<string, string>>({});
  const [quoteNotice, setQuoteNotice] = useState<Record<string, string>>({});
  const [savingOrderId, setSavingOrderId] = useState<string | null>(null);
  const [savedOrderId, setSavedOrderId] = useState<string | null>(null);

  const role = auth.profile?.role;
  const staff = isStaffRole(role);
  const admin = isAdminRole(role);

  const dirtyOrder = (order: OrderRecord) =>
    draftStatus[order.id] !== order.status || draftNote[order.id] !== (order.staff_note ?? "");
  useDraftGuard("orders", staff && orders.some(dirtyOrder));

  const loadOrders = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await fetchAllOrdersForStaff("all");
    setLoading(false);
    if (!res.ok) {
      setError(res.error || "Failed to load orders.");
      return;
    }
    setLoadVersion((version) => version + 1);
    setOrders(res.orders);
    const statuses: Record<string, OrderStatus> = {};
    const notes: Record<string, string> = {};
    for (const order of res.orders) {
      statuses[order.id] = order.status;
      notes[order.id] = order.staff_note ?? "";
    }
    setDraftStatus(statuses);
    setDraftNote(notes);
  }, []);

  useEffect(() => {
    if (!hydrated || !auth.initialized) return;
    if (!viewerId || !staff) {
      setLoading(false);
      return;
    }
    void loadOrders();
  }, [hydrated, auth.initialized, viewerId, staff, loadOrders]);

  if (!hydrated || !auth.initialized) {
    return (
      <div className="mx-auto max-w-[1180px] px-[24px] py-[40px] text-slate-400">
        Loading staff console...
      </div>
    );
  }

  if (!auth.user) {
    return (
      <div className="mx-auto max-w-[680px] px-[24px] py-[44px]">
        <div className="rounded-[12px] border border-white/10 bg-[#111827]/80 p-[32px] text-center">
          <ShieldCheck className="mx-auto h-[34px] w-[34px] text-[#F0C75E]" />
          <h1 className="mt-[12px] text-[24px] font-extrabold text-white">
            Staff Sign-In Required
          </h1>
          <p className="mt-[6px] text-[14px] text-slate-400">
            Switch to Support or Admin via the DEMO button to manage orders.
          </p>
          <a
            href="/login?next=/staff/orders"
            className="mt-[20px] inline-block rounded-full bg-[#D9A33A] px-[24px] py-[10px] text-[14px] font-bold text-[#181104] hover:bg-[#F0C75E]"
          >
            Sign In
          </a>
        </div>
      </div>
    );
  }

  if (!staff) {
    return (
      <div className="mx-auto max-w-[680px] px-[24px] py-[44px]">
        <div className="rounded-[12px] border border-rose-400/35 bg-rose-500/10 p-[28px] text-center">
          <h1 className="text-[22px] font-extrabold text-white">Access Denied</h1>
          <p className="mt-[8px] text-[14px] text-rose-200">
            This console is restricted to Support and Admin accounts. Use the DEMO button to switch
            roles.
          </p>
          <div className="mt-[18px] flex flex-wrap justify-center gap-[10px]">
            <a
              href="/orders"
              className="inline-block rounded-full bg-[#D9A33A] px-[20px] py-[8px] text-[13px] font-bold text-[#181104] hover:bg-[#F0C75E]"
            >
              Go to My Orders
            </a>
            <a
              href="/account"
              className="inline-block rounded-full border border-white/20 px-[20px] py-[8px] text-[13px] font-bold text-white hover:border-[#F0C75E]"
            >
              Back to My Account
            </a>
          </div>
        </div>
      </div>
    );
  }

  const handleSaveOrder = async (orderId: string, reason = "") => {
    setError(null);
    const currentStatus = orders.find((o) => o.id === orderId)?.status;
    const nextStatus = draftStatus[orderId];
    if (!reason && nextStatus === "cancelled" && currentStatus !== "cancelled") {
      setReasonId(orderId);
      return;
    }
    if (
      nextStatus !== currentStatus &&
      (!confirmDiscard(`quote:${orderId}`) ||
        !confirmDiscard(`payment:${orderId}`) ||
        !confirmDiscard(`cancel:${orderId}`) ||
        !confirmDiscard(`refund:${orderId}`))
    ) {
      return;
    }
    setSavingOrderId(orderId);
    setSavedOrderId(null);
    const res = await updateOrderByStaff(orderId, {
      status: nextStatus,
      reason,
      staff_note: draftNote[orderId] ?? "",
    });
    setSavingOrderId(null);
    if (!res.ok || !res.order) {
      setError(res.error || "Failed to update order.");
      return;
    }
    const updated = res.order;
    setOrders((prev) => prev.map((o) => (o.id === orderId ? updated : o)));
    setDraftStatus((prev) => ({ ...prev, [orderId]: updated.status }));
    setSavedOrderId(orderId);
    setTimeout(() => {
      setSavedOrderId((curr) => (curr === orderId ? null : curr));
    }, 2000);
  };

  const syncOrder = (next: OrderRecord) => {
    setOrders((prev) => prev.map((o) => (o.id === next.id ? next : o)));
    setDraftStatus((prev) => ({ ...prev, [next.id]: next.status }));
  };

  const syncQuoteOrder = (next: OrderRecord) => {
    const prev = orders.find((o) => o.id === next.id);
    syncOrder(next);
    const label =
      prev && next.quote.version > prev.quote.version
        ? `Quote v${next.quote.version} published.`
        : next.quote.exempt && !prev?.quote.exempt
          ? `Zero-price quote v${next.quote.version} approved.`
          : "Quote updated.";
    setQuoteNotice((curr) => ({ ...curr, [next.id]: label }));
    setTimeout(() => {
      setQuoteNotice((curr) => {
        if (curr[next.id] !== label) return curr;
        const copy = { ...curr };
        delete copy[next.id];
        return copy;
      });
    }, 3500);
  };

  const queueCounts = countStaffQueues(orders);
  const matchesTask = (order: OrderRecord) =>
    taskFilter === "all" || quoteTaskForOrder(order) === taskFilter;
  const query = search.trim().toLowerCase();
  const matchesFilters = (o: OrderRecord) => {
    if (!matchesStaffQueue(o, queueFilter)) return false;
    if (statusFilter !== "all" && o.status !== statusFilter) return false;
    if (!matchesTask(o)) return false;
    if (!query) return true;
    return (
      o.order_no.toLowerCase().includes(query) ||
      o.character_name.toLowerCase().includes(query) ||
      o.discord_username.toLowerCase().includes(query) ||
      o.customer_email.toLowerCase().includes(query) ||
      o.server_region.toLowerCase().includes(query)
    );
  };

  return (
    <div className="mx-auto max-w-[1180px] px-[16px] py-[26px] sm:px-[24px] sm:py-[34px]">
      <div className="flex flex-wrap items-center justify-between gap-[14px]">
        <div>
          <span className="inline-flex items-center gap-[6px] rounded-full border border-[#F0C75E]/40 bg-[#F0C75E]/10 px-[10px] py-[3px] text-[11px] font-bold text-[#F0C75E]">
            <ShieldCheck className="h-[13px] w-[13px]" />
            {admin ? "Admin" : "Support"}
          </span>
          <h1 className="mt-[8px] text-[28px] font-extrabold text-white">Staff Orders Console</h1>
        </div>

        <div className="flex flex-wrap items-center gap-[10px]">
          {admin && (
            <a
              href="/staff/users"
              className="inline-flex items-center gap-[6px] rounded-full border border-indigo-400/40 bg-indigo-500/15 px-[15px] py-[8px] text-[12px] font-bold text-indigo-200 hover:bg-indigo-500/25"
            >
              <Users className="h-[14px] w-[14px]" />
              Staff Users
            </a>
          )}
          <button
            type="button"
            onClick={() => {
              if (confirmDiscard()) void loadOrders();
            }}
            className="inline-flex cursor-pointer items-center gap-[6px] rounded-full border border-white/15 bg-white/[0.04] px-[14px] py-[8px] text-[12px] font-bold text-slate-200 hover:border-[#F0C75E]/50 hover:text-[#F0C75E]"
          >
            <RefreshCw className={`h-[14px] w-[14px] ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>
      </div>

      {admin && <AuditHistory key={auth.user.id} source={orders} />}

      <section
        aria-label="Operations queue"
        className="mt-[18px] rounded-[12px] border border-white/10 bg-[#111827]/75 p-[14px]"
      >
        <div className="mb-[10px] flex flex-wrap items-center justify-between gap-[8px]">
          <span className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#F0C75E]">
            Operations Queue
          </span>
          <span className="text-[12px] text-slate-400">
            Filter actionable orders without losing unsaved drafts
          </span>
        </div>
        <fieldset
          aria-label="Operations queue filters"
          className="flex flex-wrap gap-[8px] border-0 p-0"
        >
          {STAFF_QUEUE_ITEMS.map((item) => {
            const count = queueCounts[item.key];
            const active = queueFilter === item.key;
            const highlight =
              !active && count > 0 && item.key !== "all" && (!item.adminPriority || admin);
            return (
              <button
                key={item.key}
                type="button"
                aria-pressed={active}
                onClick={() => setQueueFilter(item.key)}
                className={`inline-flex cursor-pointer items-center gap-[6px] rounded-full border px-[12px] py-[6px] text-[12px] font-bold transition-colors ${
                  active
                    ? "border-[#F0C75E] bg-[#F0C75E]/18 text-[#F0C75E]"
                    : highlight
                      ? "border-amber-400/40 bg-amber-500/10 text-amber-100 hover:border-amber-300/70"
                      : "border-white/15 bg-white/[0.03] text-slate-300 hover:border-white/30"
                }`}
              >
                <span>{item.label}</span>
                <span
                  className={`rounded-full px-[6px] py-[1px] text-[11px] ${
                    active
                      ? "bg-[#F0C75E]/25 text-[#FFF3C4]"
                      : count > 0
                        ? "bg-white/10 text-white"
                        : "bg-white/5 text-slate-400"
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </fieldset>
      </section>

      <div className="mt-[16px] flex flex-wrap items-center justify-between gap-[12px]">
        <div className="flex flex-wrap gap-[6px]">
          <button
            type="button"
            onClick={() => setStatusFilter("all")}
            className={`cursor-pointer rounded-full border px-[13px] py-[6px] text-[12px] font-bold transition-colors ${
              statusFilter === "all"
                ? "border-[#F0C75E] bg-[#F0C75E]/15 text-[#F0C75E]"
                : "border-white/15 bg-white/[0.03] text-slate-300 hover:border-white/30"
            }`}
          >
            All
          </button>
          {ORDER_STATUS_LIST.map((st) => {
            const meta = ORDER_STATUS_META[st];
            const active = statusFilter === st;
            return (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`cursor-pointer rounded-full border px-[13px] py-[6px] text-[12px] font-bold transition-colors ${
                  active
                    ? "border-[#F0C75E] bg-[#F0C75E]/15 text-[#F0C75E]"
                    : "border-white/15 bg-white/[0.03] text-slate-300 hover:border-white/30"
                }`}
              >
                {meta.labelZh}
              </button>
            );
          })}
        </div>

        <label className="flex items-center gap-2 text-[13px] font-bold text-slate-300">
          Quote task
          <select
            value={taskFilter}
            onChange={(event) => setTaskFilter(event.target.value)}
            className="cursor-pointer rounded-full border border-white/15 bg-[#111827] px-3 py-2 text-white focus-visible:outline-[#F0C75E]"
          >
            <option value="all">All tasks</option>
            <option value="quote">Awaiting quote</option>
            <option value="approval">Awaiting approval</option>
            <option value="confirm">Awaiting confirmation</option>
          </select>
        </label>

        <div className="relative w-full sm:w-[280px]">
          <Search className="pointer-events-none absolute left-[11px] top-1/2 h-[15px] w-[15px] -translate-y-1/2 text-slate-500" />
          <input
            type="text"
            aria-label="Search orders by ID, player handle, contact, email, or region"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search Order ID, Handle, Region..."
            className="w-full rounded-full border border-white/15 bg-[#111827] py-[8px] pl-[34px] pr-[14px] text-[16px] text-white outline-none focus:border-[#F0C75E]/60 sm:py-[7px] sm:text-[13px]"
          />
        </div>
      </div>

      {error && (
        <div className="mt-[16px] rounded-[8px] border border-rose-400/35 bg-rose-500/10 p-[12px] text-[13px] text-rose-200">
          {error}
        </div>
      )}

      {loading ? (
        <p className="mt-[26px] text-[14px] text-slate-400">Loading orders...</p>
      ) : !orders.some(matchesFilters) ? (
        <div className="mt-[26px] rounded-[10px] border border-white/10 bg-[#111827]/70 p-[34px] text-center text-[14px] text-slate-400">
          No matching orders found.
        </div>
      ) : null}

      {/* Keep quote drafts mounted when switching tasks. */}
      {!loading && (
        <div className="mt-[20px] space-y-[16px]">
          {orders.map((order) => {
            const stMeta = ORDER_STATUS_META[order.status];
            const dimensions = summarizeLifecycleDimensions(order);
            const blockingCompleteRefund =
              order.status !== "completed" && order.status !== "cancelled"
                ? blockingActiveRefundForStatus(order.refunds, "completed")
                : undefined;
            return (
              <details
                key={order.id}
                hidden={!matchesFilters(order)}
                className="group/order rounded-[12px] border border-white/10 bg-[#111827]/85 px-[16px] sm:px-[20px]"
              >
                <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-[10px] rounded-[8px] py-[16px] hover:bg-white/[0.03] focus-visible:outline-2 focus-visible:outline-[#F0C75E] [&::-webkit-details-marker]:hidden">
                  <span className="flex flex-wrap items-center gap-[10px]">
                    <ChevronRight
                      aria-hidden="true"
                      className="size-4 text-[#F0C75E] group-open/order:rotate-90"
                    />
                    <span className="font-mono text-[16px] font-extrabold text-[#F0C75E]">
                      {order.order_no}
                    </span>
                    <span
                      className={`rounded-full border px-[10px] py-[2px] text-[11px] font-bold ${stMeta.badgeClass}`}
                    >
                      {stMeta.label}
                    </span>
                    {dirtyOrder(order) && (
                      <span className="text-xs text-amber-200">Unsaved changes</span>
                    )}
                    {order.has_quote_items && (
                      <span className="rounded-full border border-[#F0C75E]/40 bg-[#F0C75E]/15 px-[9px] py-[2px] text-[11px] font-bold text-[#F0C75E]">
                        Pending Quote
                      </span>
                    )}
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
                    {order.hasPendingCorrection && (
                      <span className="rounded-full border border-amber-400/45 bg-amber-500/15 px-[9px] py-[2px] text-[11px] font-bold text-amber-200">
                        Correction Pending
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
                        Refund Active
                      </span>
                    )}
                  </span>
                  <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
                    <span className="text-[12px] text-slate-400">
                      {new Date(order.created_at).toLocaleString()}
                    </span>
                    <span className="font-extrabold text-[#F0C75E]">
                      {order.subtotal > 0 ? formatMoney(order.subtotal) : ""}
                      {order.subtotal > 0 && order.has_quote_items ? " + " : ""}
                      {order.has_quote_items
                        ? QUOTE_PLACEHOLDER
                        : order.subtotal === 0
                          ? "$0.00"
                          : ""}
                    </span>
                  </span>
                </summary>
                <AuditHistory key={auth.user?.id} source={order} />
                {reasonId === order.id && (
                  <ReasonDialog
                    title={`Cancel order ${order.order_no}?`}
                    action="Confirm cancellation"
                    missingReason="Enter a cancellation reason."
                    onDismiss={() => setReasonId(null)}
                    onConfirm={(reason) => {
                      setReasonId(null);
                      void handleSaveOrder(order.id, reason);
                    }}
                  />
                )}

                <section
                  aria-label={`Lifecycle overview for ${order.order_no}`}
                  className="mb-[10px] grid grid-cols-2 gap-[8px] rounded-[8px] border border-white/10 bg-[#0b1220] p-[10px] text-[12px] sm:grid-cols-4"
                >
                  <div>
                    <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      Fulfillment
                    </span>
                    <span className="font-semibold text-white">{dimensions.fulfillment}</span>
                  </div>
                  <div>
                    <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      Payment
                    </span>
                    <span className="font-semibold text-sky-200">{dimensions.payment}</span>
                  </div>
                  <div>
                    <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      Cancellation
                    </span>
                    <span className="font-semibold text-amber-200">{dimensions.cancellation}</span>
                  </div>
                  <div>
                    <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      Refund
                    </span>
                    <span className="font-semibold text-purple-200">{dimensions.refund}</span>
                  </div>
                </section>

                <div className="grid gap-[10px] rounded-[8px] bg-black/25 p-[12px] text-[13px] sm:grid-cols-2 lg:grid-cols-4">
                  <div>
                    <span className="block text-[11px] text-slate-400">Player Handle</span>
                    <span className="font-bold text-white">{order.character_name}</span>
                  </div>
                  <div>
                    <span className="block text-[11px] text-slate-400">Region</span>
                    <span className="font-bold text-white">{order.server_region}</span>
                  </div>
                  <div>
                    <span className="block text-[11px] text-slate-400">Contact</span>
                    <span className="font-bold text-[#9BA5FF]">{order.discord_username}</span>
                  </div>
                  <div>
                    <span className="block text-[11px] text-slate-400">Email</span>
                    <span className="block truncate text-[12px] text-slate-300">
                      {order.customer_email}
                    </span>
                  </div>
                </div>

                {order.customer_note && (
                  <p className="mt-[10px] rounded-[6px] border border-white/10 bg-white/[0.02] px-[12px] py-[8px] text-[12px] text-slate-300">
                    <span className="font-bold text-slate-400">Customer Note: </span>
                    {order.customer_note}
                  </p>
                )}

                <div className="mt-[14px] space-y-[8px]">
                  {order.order_items.map((it) => {
                    const awaitingQuote = it.is_quote && !it.price_confirmed;
                    return (
                      <div
                        key={it.id}
                        className="flex flex-wrap items-center justify-between gap-[10px] rounded-[8px] border border-white/10 bg-[#0f1422]/80 px-[12px] py-[10px] text-[13px]"
                      >
                        <div className="min-w-0">
                          <span className="font-bold text-white">{it.product_name}</span>
                          <span className="ml-[6px] text-[12px] text-slate-400">
                            {[
                              it.zone_name && `Zone: ${it.zone_name}`,
                              it.tier_name && `Tier: ${it.tier_name}`,
                              it.addon_name && `Add-on: ${it.addon_name}`,
                              `×${it.quantity}`,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                          {it.is_quote && (
                            <span
                              className={`ml-[8px] rounded px-[6px] py-[1px] text-[10px] font-bold ${
                                awaitingQuote
                                  ? "bg-[#F0C75E]/20 text-[#F0C75E]"
                                  : "bg-[#4EB80D]/20 text-[#7AE835]"
                              }`}
                            >
                              {awaitingQuote
                                ? `${QUOTE_PLACEHOLDER} · Awaiting Quote`
                                : "Staff priced"}
                            </span>
                          )}
                        </div>

                        <span className="font-bold text-slate-200">
                          {awaitingQuote
                            ? QUOTE_PLACEHOLDER
                            : formatMoney(it.unit_price * it.quantity)}
                        </span>
                      </div>
                    );
                  })}
                </div>

                {quoteNotice[order.id] && (
                  <p
                    role="status"
                    className="mt-[12px] rounded-[8px] border border-emerald-400/40 bg-emerald-500/12 px-[12px] py-[8px] text-[12px] font-semibold text-emerald-200"
                  >
                    {quoteNotice[order.id]}
                  </p>
                )}

                <QuotePanel
                  key={
                    loadVersion +
                    ":" +
                    order.id +
                    ":" +
                    order.quote.version +
                    ":" +
                    order.quote.exempt +
                    ":" +
                    auth.user?.id
                  }
                  order={order}
                  staff
                  role={role}
                  userId={auth.user?.id}
                  saved={syncQuoteOrder}
                />

                <StaffPaymentPanel
                  key={`pay:${loadVersion}:${order.id}:${auth.user?.id}`}
                  order={order}
                  role={role}
                  saved={syncOrder}
                />

                <StaffCancellationPanel
                  key={`cancel:${loadVersion}:${order.id}:${auth.user?.id}`}
                  order={order}
                  saved={syncOrder}
                />

                <StaffRefundPanel
                  key={`refund:${loadVersion}:${order.id}:${auth.user?.id}`}
                  order={order}
                  role={role}
                  saved={syncOrder}
                />

                {blockingCompleteRefund && (
                  <p className="mt-[12px] rounded-[8px] border border-amber-400/40 bg-amber-500/10 px-[12px] py-[8px] text-[12px] font-semibold text-amber-200">
                    {activeRefundBlocksTransitionError(blockingCompleteRefund, "completed")}
                  </p>
                )}

                <div className="mt-[14px] pb-[16px] flex flex-col gap-[10px] border-t border-white/10 pt-[14px] lg:flex-row lg:items-center">
                  <div className="flex min-w-0 items-center gap-[8px]">
                    <label
                      htmlFor={`status-${order.id}`}
                      className="shrink-0 text-[12px] font-bold text-slate-400"
                    >
                      Status:
                    </label>
                    <select
                      id={`status-${order.id}`}
                      aria-label={`Status for ${order.order_no}`}
                      value={draftStatus[order.id] ?? order.status}
                      onChange={(e) =>
                        setDraftStatus((prev) => ({
                          ...prev,
                          [order.id]: e.target.value as OrderStatus,
                        }))
                      }
                      className="min-w-0 flex-1 rounded-[7px] border border-white/15 bg-[#0f1422] px-[10px] py-[8px] text-[16px] font-semibold text-white outline-none focus:border-[#F0C75E] sm:py-[7px] sm:text-[13px] lg:flex-none"
                    >
                      {ORDER_STATUS_LIST.map((st) => (
                        <option key={st} value={st} disabled={!canSetStatus(order, st)}>
                          {ORDER_STATUS_META[st].label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <label className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="text-[12px] font-semibold text-amber-200">
                      Internal staff note · Hidden from customers
                    </span>
                    <input
                      type="text"
                      aria-label={`Internal staff note for ${order.order_no} (hidden from customers)`}
                      value={draftNote[order.id] ?? ""}
                      onChange={(e) =>
                        setDraftNote((prev) => ({
                          ...prev,
                          [order.id]: e.target.value,
                        }))
                      }
                      placeholder="Internal staff note (staff only, hidden from customers)..."
                      className="block w-full min-w-0 rounded-[7px] border border-white/15 bg-[#0f1422] px-[12px] py-[8px] text-[16px] text-white outline-none focus:border-[#F0C75E] sm:py-[7px] sm:text-[13px]"
                    />
                  </label>

                  <button
                    type="button"
                    disabled={savingOrderId === order.id}
                    onClick={() => void handleSaveOrder(order.id)}
                    className="inline-flex w-full shrink-0 cursor-pointer items-center justify-center gap-[6px] rounded-full bg-[#4EB80D] px-[18px] py-[10px] text-[13px] font-bold text-[#071403] transition-colors hover:bg-[#5ACB12] disabled:opacity-50 lg:w-auto lg:py-[8px]"
                  >
                    {savedOrderId === order.id ? (
                      <>
                        <Check className="h-[15px] w-[15px]" />
                        Saved
                      </>
                    ) : savingOrderId === order.id ? (
                      "Saving..."
                    ) : (
                      "Update Order"
                    )}
                  </button>
                </div>
              </details>
            );
          })}
        </div>
      )}
    </div>
  );
}
