import { useEffect, useState } from "react";
import { useStore } from "@nanostores/react";
import {
  ShieldCheck,
  RefreshCw,
  Search,
  Check,
  Users,
  DollarSign,
} from "lucide-react";
import { $auth, isAdminRole, isStaffRole } from "@/lib/authStore";
import {
  fetchAllOrdersForStaff,
  updateOrderByStaff,
  updateOrderItemPriceByStaff,
  type OrderRecord,
} from "@/lib/ordersApi";
import {
  formatMoney,
  ORDER_STATUS_LIST,
  ORDER_STATUS_META,
  QUOTE_NOTE_ZH,
  QUOTE_PLACEHOLDER,
  type OrderStatus,
} from "@/lib/config";
import SetupBanner from "./SetupBanner";

export default function StaffOrdersView() {
  const auth = useStore($auth);
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [statusFilter, setStatusFilter] = useState<OrderStatus | "all">("all");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Per-order draft status & staff_note
  const [draftStatus, setDraftStatus] = useState<Record<string, OrderStatus>>({});
  const [draftNote, setDraftNote] = useState<Record<string, string>>({});
  const [savingOrderId, setSavingOrderId] = useState<string | null>(null);
  const [savedOrderId, setSavedOrderId] = useState<string | null>(null);

  // Per-item draft quote price
  const [draftPrice, setDraftPrice] = useState<Record<string, string>>({});
  const [savingItemId, setSavingItemId] = useState<string | null>(null);

  const role = auth.profile?.role;
  const staff = isStaffRole(role);
  const admin = isAdminRole(role);

  const syncDrafts = (list: OrderRecord[]) => {
    const stMap: Record<string, OrderStatus> = {};
    const noteMap: Record<string, string> = {};
    const priceMap: Record<string, string> = {};
    for (const o of list) {
      stMap[o.id] = o.status;
      noteMap[o.id] = o.staff_note || "";
      for (const it of o.order_items) {
        priceMap[it.id] =
          it.is_quote && !it.price_confirmed ? "" : String(it.unit_price);
      }
    }
    setDraftStatus(stMap);
    setDraftNote(noteMap);
    setDraftPrice(priceMap);
  };

  const loadOrders = async (filter: OrderStatus | "all" = statusFilter) => {
    setLoading(true);
    setError(null);
    const res = await fetchAllOrdersForStaff(filter);
    setLoading(false);
    if (!res.ok) {
      setError(res.error || "Failed to load orders.");
      return;
    }
    setOrders(res.orders);
    syncDrafts(res.orders);
  };

  useEffect(() => {
    if (!auth.initialized) return;
    if (!auth.user || !staff) {
      setLoading(false);
      return;
    }
    void loadOrders(statusFilter);
  }, [auth.initialized, auth.user?.id, staff, statusFilter]);

  if (!auth.initialized) {
    return (
      <div className="mx-auto max-w-[1180px] px-[24px] py-[40px] text-slate-400">
        Loading staff portal...
      </div>
    );
  }

  if (!auth.user) {
    return (
      <div className="mx-auto max-w-[680px] px-[24px] py-[44px] space-y-[20px]">
        <SetupBanner />
        <div className="rounded-[12px] border border-white/10 bg-[#111827]/80 p-[32px] text-center">
          <ShieldCheck className="mx-auto h-[34px] w-[34px] text-[#F0C75E]" />
          <h1 className="mt-[12px] text-[24px] font-extrabold text-white">
            Staff Sign-In Required
          </h1>
          <p className="mt-[6px] text-[14px] text-slate-400">
            Sign in with a support or admin account to manage orders.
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
          <h1 className="text-[22px] font-extrabold text-white">
            Access Denied · 无权限访问
          </h1>
          <p className="mt-[8px] text-[14px] text-rose-200">
            This portal is restricted to Support (客服) and Admin (主控) accounts.
          </p>
          <a
            href="/account"
            className="mt-[18px] inline-block rounded-full border border-white/20 px-[20px] py-[8px] text-[13px] font-bold text-white hover:border-[#F0C75E]"
          >
            Back to My Account
          </a>
        </div>
      </div>
    );
  }

  const handleSaveOrder = async (orderId: string) => {
    setSavingOrderId(orderId);
    setSavedOrderId(null);
    const res = await updateOrderByStaff(orderId, {
      status: draftStatus[orderId],
      staff_note: draftNote[orderId] ?? "",
    });
    setSavingOrderId(null);
    if (!res.ok || !res.order) {
      setError(res.error || "Failed to update order.");
      return;
    }
    setOrders((prev) => prev.map((o) => (o.id === orderId ? res.order! : o)));
    setSavedOrderId(orderId);
    setTimeout(() => {
      setSavedOrderId((curr) => (curr === orderId ? null : curr));
    }, 2000);
  };

  const handleConfirmQuotePrice = async (orderId: string, itemId: string) => {
    const raw = (draftPrice[itemId] || "").trim();
    const parsed = Number(raw);
    if (!raw || Number.isNaN(parsed) || parsed < 0) {
      setError("Please enter a valid non-negative price before confirming.");
      return;
    }

    setSavingItemId(itemId);
    setError(null);
    const res = await updateOrderItemPriceByStaff(itemId, orderId, parsed, true);
    setSavingItemId(null);
    if (!res.ok || !res.order) {
      setError(res.error || "Failed to update quote price.");
      return;
    }
    setOrders((prev) => prev.map((o) => (o.id === orderId ? res.order! : o)));
  };

  const query = search.trim().toLowerCase();
  const filteredOrders = orders.filter((o) => {
    if (!query) return true;
    return (
      o.order_no.toLowerCase().includes(query) ||
      o.character_name.toLowerCase().includes(query) ||
      o.discord_username.toLowerCase().includes(query) ||
      o.customer_email.toLowerCase().includes(query) ||
      o.server_region.toLowerCase().includes(query)
    );
  });

  return (
    <div className="mx-auto max-w-[1180px] px-[16px] py-[26px] sm:px-[24px] sm:py-[34px]">
      <div className="flex flex-wrap items-center justify-between gap-[14px]">
        <div>
          <span className="inline-flex items-center gap-[6px] rounded-full border border-[#F0C75E]/40 bg-[#F0C75E]/10 px-[10px] py-[3px] text-[11px] font-bold text-[#F0C75E]">
            <ShieldCheck className="h-[13px] w-[13px]" />
            {admin ? "Admin · 主控" : "Support · 客服"}
          </span>
          <h1 className="mt-[8px] text-[28px] font-extrabold text-white">
            Staff Orders · 客服订单后台
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-[10px]">
          {admin && (
            <a
              href="/staff/users"
              className="inline-flex items-center gap-[6px] rounded-full border border-indigo-400/40 bg-indigo-500/15 px-[15px] py-[8px] text-[12px] font-bold text-indigo-200 hover:bg-indigo-500/25"
            >
              <Users className="h-[14px] w-[14px]" />
              Account Roles · 账号管理
            </a>
          )}
          <button
            type="button"
            onClick={() => void loadOrders(statusFilter)}
            className="inline-flex cursor-pointer items-center gap-[6px] rounded-full border border-white/15 bg-white/[0.04] px-[14px] py-[8px] text-[12px] font-bold text-slate-200 hover:border-[#F0C75E]/50 hover:text-[#F0C75E]"
          >
            <RefreshCw className={`h-[14px] w-[14px] ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* 筛选 + 搜索 */}
      <div className="mt-[22px] flex flex-wrap items-center justify-between gap-[12px]">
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
            All · 全部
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

        <div className="relative w-full sm:w-[280px]">
          <Search className="pointer-events-none absolute left-[11px] top-1/2 h-[15px] w-[15px] -translate-y-1/2 text-slate-500" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search Order ID, Discord, Character..."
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
      ) : filteredOrders.length === 0 ? (
        <div className="mt-[26px] rounded-[10px] border border-white/10 bg-[#111827]/70 p-[34px] text-center text-[14px] text-slate-400">
          No matching orders found.
        </div>
      ) : (
        <div className="mt-[20px] space-y-[16px]">
          {filteredOrders.map((order) => {
            const stMeta = ORDER_STATUS_META[order.status];
            return (
              <div
                key={order.id}
                className="rounded-[12px] border border-white/10 bg-[#111827]/85 p-[16px] sm:p-[20px]"
              >
                {/* 订单头部 */}
                <div className="flex flex-wrap items-center justify-between gap-[10px] border-b border-white/10 pb-[12px]">
                  <div className="flex flex-wrap items-center gap-[10px]">
                    <span className="font-mono text-[16px] font-extrabold text-[#F0C75E]">
                      {order.order_no}
                    </span>
                    <span
                      className={`rounded-full border px-[10px] py-[2px] text-[11px] font-bold ${stMeta.badgeClass}`}
                    >
                      {stMeta.label} · {stMeta.labelZh}
                    </span>
                    {order.has_quote_items && (
                      <span className="rounded-full border border-[#F0C75E]/40 bg-[#F0C75E]/15 px-[9px] py-[2px] text-[11px] font-bold text-[#F0C75E]">
                        有待改价面议项
                      </span>
                    )}
                  </div>
                  <span className="text-[12px] text-slate-400">
                    {new Date(order.created_at).toLocaleString()}
                  </span>
                </div>

                {/* 客户信息 + 金额 */}
                <div className="mt-[12px] grid gap-[10px] rounded-[8px] bg-black/25 p-[12px] text-[13px] sm:grid-cols-2 lg:grid-cols-4">
                  <div>
                    <span className="block text-[11px] text-slate-400">Character / 角色</span>
                    <span className="font-bold text-white">{order.character_name}</span>
                  </div>
                  <div>
                    <span className="block text-[11px] text-slate-400">Server / 区服</span>
                    <span className="font-bold text-white">{order.server_region}</span>
                  </div>
                  <div>
                    <span className="block text-[11px] text-slate-400">Discord</span>
                    <span className="font-bold text-[#9BA5FF]">{order.discord_username}</span>
                  </div>
                  <div>
                    <span className="block text-[11px] text-slate-400">Email / Total</span>
                    <span className="block truncate text-[12px] text-slate-300">
                      {order.customer_email}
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
                  </div>
                </div>

                {order.customer_note && (
                  <p className="mt-[10px] rounded-[6px] border border-white/10 bg-white/[0.02] px-[12px] py-[8px] text-[12px] text-slate-300">
                    <span className="font-bold text-slate-400">Customer Note: </span>
                    {order.customer_note}
                  </p>
                )}

                {/* 订单明细（面议项可由客服直接修改价格） */}
                <div className="mt-[14px] space-y-[8px]">
                  {order.order_items.map((it) => {
                    const awaitingQuote = it.is_quote && !it.price_confirmed;
                    return (
                      <div
                        key={it.id}
                        className="flex flex-wrap items-center justify-between gap-[10px] rounded-[8px] border border-white/10 bg-[#0f1422]/80 px-[12px] py-[10px] text-[13px]"
                      >
                        <div className="min-w-0">
                          <span className="font-bold text-white">
                            {it.product_name}
                          </span>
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
                                ? `${QUOTE_PLACEHOLDER} · ${QUOTE_NOTE_ZH}`
                                : "已确认报价"}
                            </span>
                          )}
                        </div>

                        {it.is_quote ? (
                          <div className="flex w-full items-center gap-[6px] sm:w-auto">
                            <div className="relative flex-1 sm:flex-none">
                              <DollarSign className="pointer-events-none absolute left-[7px] top-1/2 h-[13px] w-[13px] -translate-y-1/2 text-slate-400" />
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                value={draftPrice[it.id] ?? ""}
                                onChange={(e) =>
                                  setDraftPrice((prev) => ({
                                    ...prev,
                                    [it.id]: e.target.value,
                                  }))
                                }
                                placeholder="输入单价"
                                className="w-full rounded-[6px] border border-[#F0C75E]/40 bg-[#111827] py-[6px] pl-[22px] pr-[8px] text-[16px] font-bold text-white outline-none focus:border-[#F0C75E] sm:w-[112px] sm:py-[5px] sm:text-[12px]"
                              />
                            </div>
                            <button
                              type="button"
                              disabled={savingItemId === it.id}
                              onClick={() =>
                                void handleConfirmQuotePrice(order.id, it.id)
                              }
                              className="shrink-0 cursor-pointer rounded-[6px] bg-[#D9A33A] px-[12px] py-[7px] text-[12px] font-extrabold text-[#181104] hover:bg-[#F0C75E] disabled:opacity-50 sm:px-[10px] sm:py-[5px] sm:text-[11px]"
                            >
                              {savingItemId === it.id ? "..." : "确认修改价格"}
                            </button>
                          </div>
                        ) : (
                          <span className="font-bold text-slate-200">
                            {formatMoney(it.unit_price * it.quantity)}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* 状态更新与客服备注 */}
                <div className="mt-[14px] flex flex-col gap-[10px] border-t border-white/10 pt-[14px] lg:flex-row lg:items-center">
                  <div className="flex min-w-0 items-center gap-[8px]">
                    <label className="shrink-0 text-[12px] font-bold text-slate-400">
                      Status / 状态:
                    </label>
                    <select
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
                        <option key={st} value={st}>
                          {ORDER_STATUS_META[st].label} ({ORDER_STATUS_META[st].labelZh})
                        </option>
                      ))}
                    </select>
                  </div>

                  <input
                    type="text"
                    value={draftNote[order.id] ?? ""}
                    onChange={(e) =>
                      setDraftNote((prev) => ({
                        ...prev,
                        [order.id]: e.target.value,
                      }))
                    }
                    placeholder="Staff note shown to customer (e.g. Scheduled for 8PM EST)..."
                    className="min-w-0 flex-1 rounded-[7px] border border-white/15 bg-[#0f1422] px-[12px] py-[8px] text-[16px] text-white outline-none focus:border-[#F0C75E] sm:py-[7px] sm:text-[13px]"
                  />

                  <button
                    type="button"
                    disabled={savingOrderId === order.id}
                    onClick={() => void handleSaveOrder(order.id)}
                    className="inline-flex w-full shrink-0 cursor-pointer items-center justify-center gap-[6px] rounded-full bg-[#4EB80D] px-[18px] py-[10px] text-[13px] font-bold text-white transition-colors hover:bg-[#5ACB12] disabled:opacity-50 lg:w-auto lg:py-[8px]"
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
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
