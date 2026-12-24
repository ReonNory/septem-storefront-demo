import { useEffect, useState } from "react";
import { useStore } from "@nanostores/react";
import {
  ArrowLeft,
  CheckCircle2,
  Copy,
  Check,
  RefreshCw,
  ExternalLink,
} from "lucide-react";
import { $auth } from "@/lib/authStore";
import { fetchOrderById, type OrderRecord } from "@/lib/ordersApi";
import {
  DISCORD_INVITE_URL,
  formatMoney,
  ORDER_STATUS_META,
  QUOTE_NOTE_EN,
  QUOTE_PLACEHOLDER,
  type OrderStatus,
} from "@/lib/config";
import SetupBanner from "./SetupBanner";

const PROGRESS_STEPS: OrderStatus[] = [
  "pending",
  "paid",
  "in_progress",
  "completed",
];

export default function OrderDetailView() {
  const auth = useStore($auth);
  const [order, setOrder] = useState<OrderRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [signIn, setSignIn] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [justCreated, setJustCreated] = useState(false);
  const [orderId, setOrderId] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    setOrderId(params.get("id"));
    setJustCreated(params.get("created") === "1");
  }, []);

  const load = async (id: string) => {
    setLoading(true);
    setError(null);
    setSignIn(false);
    const res = await fetchOrderById(id).catch(() => null);
    if (!res) {
      setLoading(false);
      setError("We couldn’t load your order information. Check your connection and try again.");
      return;
    }
    setSignIn(Boolean(res.signIn));
    setLoading(false);
    if (!res.ok || !res.order) {
      setError(res.error || "Order not found.");
      return;
    }
    setOrder(res.order);
  };

  useEffect(() => {
    if (!auth.initialized) return;
    if (!auth.user) {
      setLoading(false);
      return;
    }
    if (!orderId) {
      setLoading(false);
      setError("Missing order ID.");
      return;
    }
    void load(orderId);
  }, [auth.initialized, auth.user?.id, orderId]);

  const copySummary = async () => {
    if (!order) return;
    const lines = [
      `Order ID: ${order.order_no}`,
      `Character: ${order.character_name} (${order.server_region})`,
      `Discord: ${order.discord_username}`,
      `Items:`,
      ...order.order_items.map((it) => {
        const opts = [it.zone_name, it.tier_name, it.addon_name]
          .filter(Boolean)
          .join(" / ");
        const priceStr =
          it.is_quote && !it.price_confirmed
            ? `${QUOTE_PLACEHOLDER} (Quote)`
            : formatMoney(it.unit_price * it.quantity);
        return `- ${it.product_name}${opts ? ` [${opts}]` : ""} x${it.quantity} — ${priceStr}`;
      }),
      order.customer_note ? `Note: ${order.customer_note}` : "",
    ].filter(Boolean);

    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    } catch {
      // Fallback ignored
    }
  };

  if (!auth.initialized) {
    return (
      <div className="mx-auto max-w-[960px] px-[24px] py-[40px] text-slate-400">
        Loading order...
      </div>
    );
  }

  if (!auth.user) {
    return (
      <div className="mx-auto max-w-[680px] px-[24px] py-[44px] space-y-[20px]">
        <SetupBanner />
        <div className="rounded-[12px] border border-white/10 bg-[#111827]/80 p-[32px] text-center">
          <h1 className="text-[24px] font-extrabold text-white">
            Sign in to view this order
          </h1>
          <a
            href={`/login?next=${encodeURIComponent(
              typeof window !== "undefined"
                ? window.location.pathname + window.location.search
                : "/orders",
            )}`}
            className="mt-[20px] inline-block rounded-full bg-[#D9A33A] px-[24px] py-[10px] text-[14px] font-bold text-[#181104] hover:bg-[#F0C75E]"
          >
            Sign In
          </a>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="mx-auto max-w-[960px] px-[24px] py-[40px] text-slate-400">
        Loading order details...
      </div>
    );
  }

  if (error || !order) {
    return (
      <div className="mx-auto max-w-[760px] px-[24px] py-[40px]">
        <a
          href="/orders"
          className="inline-flex items-center gap-[6px] text-[13px] font-semibold text-slate-400 hover:text-white"
        >
          <ArrowLeft className="h-[14px] w-[14px]" /> Back to My Orders
        </a>
        <div className="mt-[18px] rounded-[10px] border border-rose-400/35 bg-rose-500/10 p-[20px] text-[14px] text-rose-200">
          {error || "Order not found."}{" "}
          {signIn ? <a href="/login?reauth=1&next=/orders" className="underline">Sign In Again</a>
            : orderId && <button type="button" className="underline" onClick={() => void load(orderId)}>Try again</button>}
        </div>
      </div>
    );
  }

  const st = ORDER_STATUS_META[order.status];
  const activeStepIdx = PROGRESS_STEPS.indexOf(order.status);

  return (
    <div className="mx-auto max-w-[980px] px-[16px] py-[26px] sm:px-[24px] sm:py-[34px]">
      <div className="flex flex-wrap items-center justify-between gap-[10px]">
        <a
          href="/orders"
          className="inline-flex items-center gap-[6px] text-[13px] font-semibold text-slate-400 hover:text-white"
        >
          <ArrowLeft className="h-[14px] w-[14px]" /> Back to My Orders
        </a>

        <button
          type="button"
          onClick={() => void load(order.id)}
          className="inline-flex cursor-pointer items-center gap-[6px] rounded-full border border-white/15 bg-white/[0.04] px-[14px] py-[7px] text-[12px] font-bold text-slate-200 hover:border-[#F0C75E]/50 hover:text-[#F0C75E]"
        >
          <RefreshCw className="h-[13px] w-[13px]" />
          Refresh Status
        </button>
      </div>

      {/* 刚下单成功提示 + Discord 入口 */}
      {justCreated && (
        <div className="mt-[18px] rounded-[12px] border border-[#4EB80D]/45 bg-[#4EB80D]/12 p-[22px]">
          <div className="flex items-start gap-[12px]">
            <CheckCircle2 className="mt-[2px] h-[24px] w-[24px] shrink-0 text-[#7AE835]" />
            <div>
              <h2 className="text-[18px] font-extrabold text-white sm:text-[20px]">
                Order Placed! Your Order ID is{" "}
                <span className="whitespace-nowrap font-mono text-[#F0C75E]">
                  {order.order_no}
                </span>
              </h2>
              <p className="mt-[6px] text-[14px] leading-relaxed text-slate-200">
                Next step: copy your order summary and message our staff via demo contact to confirm payment and schedule your service.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* 主头部 + Discord CTA */}
      <div className="mt-[20px] rounded-[12px] border border-white/10 bg-[#111827]/85 p-[18px] sm:p-[24px]">
        <div className="flex flex-wrap items-start justify-between gap-[16px]">
          <div>
            <span className="text-[11px] font-bold uppercase tracking-[0.2em] text-slate-400">
              Order Number
            </span>
            <h1 className="mt-[4px] whitespace-nowrap font-mono text-[22px] font-extrabold text-[#F0C75E] sm:text-[28px]">
              {order.order_no}
            </h1>
            <p className="mt-[4px] text-[12px] text-slate-400">
              Placed on {new Date(order.created_at).toLocaleString()}
            </p>
          </div>

          <span
            className={`rounded-full border px-[14px] py-[5px] text-[13px] font-bold ${st.badgeClass}`}
          >
            {st.label}
          </span>
        </div>

        <p className="mt-[12px] text-[13px] text-slate-300">{st.description}</p>

        {/* 状态进度条 */}
        {order.status !== "cancelled" && (
          <div className="mt-[20px] grid grid-cols-2 gap-[8px] sm:grid-cols-4">
            {PROGRESS_STEPS.map((step, idx) => {
              const reached = idx <= activeStepIdx;
              const meta = ORDER_STATUS_META[step];
              return (
                <div
                  key={step}
                  className={`rounded-[8px] border px-[12px] py-[10px] text-center ${
                    reached
                      ? "border-[#F0C75E]/55 bg-[#F0C75E]/12 text-[#F0C75E]"
                      : "border-white/10 bg-white/[0.02] text-slate-500"
                  }`}
                >
                  <div className="text-[11px] font-bold uppercase tracking-wider">
                    Step {idx + 1}
                  </div>
                  <div className="mt-[2px] text-[13px] font-extrabold">
                    {meta.label}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Discord 对接按钮 */}
        <div className="mt-[22px] flex flex-col gap-[10px] sm:flex-row sm:flex-wrap">
          <a
            href={DISCORD_INVITE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex w-full items-center justify-center gap-[8px] rounded-full bg-[#5865F2] px-[22px] py-[11px] text-[14px] font-bold text-white shadow-[0_0_20px_rgba(88,101,242,0.4)] transition-colors hover:bg-[#4752C4] sm:w-auto"
          >
            <span>Demo Community Link to Confirm &amp; Pay</span>
            <ExternalLink className="h-[15px] w-[15px]" />
          </a>

          <button
            type="button"
            onClick={() => void copySummary()}
            className="inline-flex w-full cursor-pointer items-center justify-center gap-[7px] rounded-full border border-white/15 bg-white/[0.04] px-[18px] py-[11px] text-[13px] font-bold text-slate-200 transition-colors hover:border-[#F0C75E]/60 hover:text-[#F0C75E] sm:w-auto"
          >
            {copied ? (
              <>
                <Check className="h-[15px] w-[15px] text-[#7AE835]" />
                <span>Copied Order Summary!</span>
              </>
            ) : (
              <>
                <Copy className="h-[15px] w-[15px]" />
                <span>Copy Order Summary for Discord</span>
              </>
            )}
          </button>
        </div>

        {(order.status === "pending" || order.status === "paid") && (
          <p className="mt-[14px] text-[12px] leading-relaxed text-slate-400">
            Need to update your character/server details or cancel this order before it starts? Message our staff via demo contact with Order ID{" "}
            <span className="whitespace-nowrap font-mono font-semibold text-slate-200">
              {order.order_no}
            </span>
            .
          </p>
        )}
      </div>

      {/* 明细 + 角色信息 */}
      <div className="mt-[20px] grid gap-[20px] lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="rounded-[12px] border border-white/10 bg-[#111827]/80 p-[22px]">
          <h2 className="text-[18px] font-bold text-white">Order Items</h2>
          <div className="mt-[14px] divide-y divide-white/10">
            {order.order_items.map((it) => {
              const awaitingQuote = it.is_quote && !it.price_confirmed;
              return (
                <div
                  key={it.id}
                  className="flex items-start justify-between gap-[14px] py-[14px]"
                >
                  <div className="min-w-0">
                    <a
                      href={`/products/${it.product_id}`}
                      className="text-[15px] font-bold text-white hover:text-[#F0C75E]"
                    >
                      {it.product_name}
                    </a>
                    <div className="mt-[4px] flex flex-wrap gap-[6px]">
                      {it.zone_name && (
                        <span className="rounded bg-white/10 px-[7px] py-[2px] text-[11px] text-slate-200">
                          Zone: {it.zone_name}
                        </span>
                      )}
                      {it.tier_name && (
                        <span className="rounded bg-white/10 px-[7px] py-[2px] text-[11px] text-slate-200">
                          Tier: {it.tier_name}
                        </span>
                      )}
                      {it.addon_name && (
                        <span className="rounded bg-[#F0C75E]/15 px-[7px] py-[2px] text-[11px] text-[#F0C75E]">
                          Add-on: {it.addon_name}
                        </span>
                      )}
                      <span className="rounded bg-white/5 px-[7px] py-[2px] text-[11px] text-slate-400">
                        Qty: {it.quantity}
                      </span>
                    </div>
                    {awaitingQuote && (
                      <p className="mt-[6px] text-[11px] font-semibold text-[#F0C75E]">
                        {QUOTE_PLACEHOLDER} · {QUOTE_NOTE_EN}
                      </p>
                    )}
                    {it.is_quote && it.price_confirmed && (
                      <p className="mt-[6px] text-[11px] font-semibold text-[#7AE835]">
                        Quote confirmed by staff
                      </p>
                    )}
                  </div>

                  <div className="shrink-0 text-right">
                    <span
                      className={`text-[16px] font-extrabold ${
                        awaitingQuote ? "text-[#F0C75E]" : "text-white"
                      }`}
                    >
                      {awaitingQuote
                        ? QUOTE_PLACEHOLDER
                        : formatMoney(it.unit_price * it.quantity)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="mt-[12px] flex items-baseline justify-between border-t border-white/10 pt-[14px]">
            <span className="text-[14px] font-semibold text-slate-300">
              Total
            </span>
            <span className="text-[24px] font-extrabold text-[#F0C75E]">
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

        <aside className="space-y-[14px] rounded-[12px] border border-white/10 bg-[#111827]/80 p-[22px]">
          <h2 className="text-[17px] font-bold text-white">Character Details</h2>
          <dl className="space-y-[10px] break-words text-[13px]">
            <div>
              <dt className="text-slate-400">Character Name</dt>
              <dd className="font-bold text-white">{order.character_name}</dd>
            </div>
            <div>
              <dt className="text-slate-400">Region / Server</dt>
              <dd className="font-bold text-white">{order.server_region}</dd>
            </div>
            <div>
              <dt className="text-slate-400">Discord Username</dt>
              <dd className="font-bold text-white">{order.discord_username}</dd>
            </div>
            {order.customer_note && (
              <div>
                <dt className="text-slate-400">Your Note</dt>
                <dd className="whitespace-pre-wrap text-slate-200">
                  {order.customer_note}
                </dd>
              </div>
            )}
            {order.staff_note && (
              <div className="rounded-[8px] border border-[#F0C75E]/30 bg-[#F0C75E]/10 p-[10px]">
                <dt className="text-[11px] font-bold uppercase tracking-wider text-[#F0C75E]">
                  Staff Update
                </dt>
                <dd className="mt-[4px] whitespace-pre-wrap text-slate-100">
                  {order.staff_note}
                </dd>
              </div>
            )}
          </dl>
        </aside>
      </div>
    </div>
  );
}
