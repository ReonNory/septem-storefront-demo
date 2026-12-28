import QuotePanel from "./QuotePanel";
import ReasonDialog from "./ReasonDialog";
import { useHydrated } from "./useHydrated";
import { useCallback, useEffect, useState } from "react";
import { useStore } from "@nanostores/react";
import {
  ArrowLeft,
  CheckCircle2,
  Copy,
  Check,
  RefreshCw,
  ExternalLink,
} from "lucide-react";
import { $auth, isStaffRole } from "@/lib/authStore";
import {
  cancelOrderDirect,
  createCancellationOperationId,
  fetchOrderById,
  requestCancellation,
  withdrawCancellationRequest,
  type OrderRecord,
} from "@/lib/ordersApi";
import type { CancellationStatus, RefundStatus, RefundSummaryState } from "@/lib/trade";
import type { PublicTimelineCategory, PublicTimelineTone } from "@/lib/publicTimeline";
import {
  DISCORD_INVITE_URL,
  formatMoney,
  ORDER_STATUS_META,
  QUOTE_NOTE_EN,
  QUOTE_PLACEHOLDER,
  type OrderStatus,
} from "@/lib/config";
import { formatCents } from "./quoteDraft";
import SetupBanner from "./SetupBanner";

const PAYMENT_STATUS_LABEL: Record<OrderRecord["payment"], string> = {
  unpaid: "Unpaid",
  partial: "Partially Paid",
  paid: "Paid in Full",
  exempt: "No Payment Required",
  unverified: "Payment Unverified",
};

function PublicPaymentActivity({ order }: { order: OrderRecord }) {
  const showBalanceReminder =
    order.status === "in_progress" &&
    order.payment === "partial" &&
    order.remainingCents !== null &&
    order.remainingCents > 0;
  const hasHistory = order.payments.length > 0;

  if (!hasHistory && !showBalanceReminder) return null;

  const reversedIds = new Set(
    order.payments
      .filter((entry) => entry.kind === "reversal" && "reverses" in entry)
      .map((entry) => ("reverses" in entry ? entry.reverses : "")),
  );

  return (
    <section
      aria-label="Payment summary"
      className="mt-4 space-y-3 rounded-xl border border-white/12 bg-[#0b1220] p-4 text-sm text-slate-200"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-bold text-[#F0C75E]">
          Payment Summary · {PAYMENT_STATUS_LABEL[order.payment]}
        </h3>
        {order.status !== "cancelled" &&
          !order.quote.exempt &&
          order.remainingCents !== null &&
          order.remainingCents > 0 && (
            <span className="text-xs font-semibold text-sky-200">
              Balance due: {formatCents(order.remainingCents)}
            </span>
          )}
      </div>

      {showBalanceReminder && order.remainingCents !== null && (
        <p className="rounded border border-sky-400/35 bg-sky-500/10 px-3 py-2 text-xs text-sky-100">
          Service is in progress. Remaining balance due before completion:{" "}
          <strong className="text-white">{formatCents(order.remainingCents)}</strong>.
        </p>
      )}

      {hasHistory && (
        <ol className="space-y-2">
          {order.payments.map((entry) => {
            if (entry.kind === "reversal") {
              return (
                <li
                  key={entry.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-400/25 bg-rose-500/10 px-3 py-2 text-xs text-rose-100"
                >
                  <span className="flex flex-wrap items-center gap-2">
                    <strong className="font-bold">−{formatCents(entry.cents)}</strong>
                    <span>Payment adjustment (reversal)</span>
                  </span>
                  <span className="text-rose-200/80">
                    {new Date(entry.at).toLocaleString()}
                  </span>
                </li>
              );
            }

            const isReversed =
              ("reversed" in entry && Boolean(entry.reversed)) || reversedIds.has(entry.id);
            const displayTime =
              ("receivedAt" in entry && entry.receivedAt) || entry.at;

            return (
              <li
                key={entry.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/10 bg-black/25 px-3 py-2 text-xs"
              >
                <span className="flex flex-wrap items-center gap-2">
                  <strong
                    className={
                      isReversed ? "text-slate-400 line-through" : "text-emerald-300"
                    }
                  >
                    +{formatCents(entry.cents)}
                  </strong>
                  <span className="text-slate-200">
                    {"channel" in entry && entry.channel ? entry.channel : "Simulated payment"}
                  </span>
                  {isReversed && (
                    <span className="rounded bg-rose-500/20 px-1.5 py-0.5 text-[11px] font-bold text-rose-200">
                      Reversed
                    </span>
                  )}
                </span>
                <span className="text-slate-400">
                  {new Date(displayTime).toLocaleString()}
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

const CANCELLATION_PUBLIC_LABEL: Record<CancellationStatus, string> = {
  requested: "Requested · Under Review",
  approved: "Service Halted · Finalizing Cancellation",
  completed: "Cancellation Completed",
  rejected: "Request Rejected",
  withdrawn: "Request Withdrawn",
};

function CustomerCancellationSection({
  order,
  role,
  userId,
  saved,
}: {
  order: OrderRecord;
  role?: string;
  userId?: string;
  saved: (order: OrderRecord) => void;
}) {
  const [dialogMode, setDialogMode] = useState<"direct" | "request" | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const isOwnerCustomer = role === "customer" && userId === order.user_id;
  const isClosed = order.status === "completed" || order.status === "cancelled";
  const active = order.cancellations.find(
    (entry) => entry.status === "requested" || entry.status === "approved",
  );
  const canWithdraw =
    isOwnerCustomer &&
    Boolean(active) &&
    active?.status === "requested" &&
    order.fulfillment !== "halted";
  const showRefundNote =
    order.status === "cancelled" &&
    !order.quote.exempt &&
    order.refunds.length === 0 &&
    (order.paidCents === null || order.paidCents > 0);
  const hasActions = isOwnerCustomer && !isClosed;

  if (!hasActions && order.cancellations.length === 0 && !showRefundNote) return null;

  function handleDialogConfirm(reason: string) {
    setError("");
    setNotice("");
    if (dialogMode === "direct") {
      const res = cancelOrderDirect({ orderId: order.id, reason });
      setDialogMode(null);
      if (!res.ok || !res.order) {
        setError(res.error || "Could not cancel order.");
        return;
      }
      setNotice("Order cancelled.");
      saved(res.order);
      return;
    }

    if (dialogMode === "request") {
      const res = requestCancellation({
        orderId: order.id,
        operationId: createCancellationOperationId(),
        reason,
      });
      setDialogMode(null);
      if (!res.ok || !res.order) {
        setError(res.error || "Could not submit cancellation request.");
        return;
      }
      setNotice("Cancellation request submitted for staff review.");
      saved(res.order);
    }
  }

  function handleWithdraw() {
    if (!active) return;
    setError("");
    setNotice("");
    const res = withdrawCancellationRequest({
      orderId: order.id,
      requestId: active.id,
      operationId: createCancellationOperationId(),
    });
    if (!res.ok || !res.order) {
      setError(res.error || "Could not withdraw cancellation request.");
      return;
    }
    setNotice("Cancellation request withdrawn.");
    saved(res.order);
  }

  return (
    <section
      aria-label="Cancellation status"
      className="mt-4 space-y-3 rounded-xl border border-white/12 bg-[#0b1220] p-4 text-sm text-slate-200"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-bold text-[#F0C75E]">
          Cancellation ·{" "}
          {active
            ? CANCELLATION_PUBLIC_LABEL[active.status]
            : order.status === "cancelled"
              ? "Cancelled"
              : "None"}
        </h3>

        {hasActions && (
          <div className="flex flex-wrap gap-2">
            {order.canDirectCancel && (
              <button
                type="button"
                onClick={() => setDialogMode("direct")}
                className="cursor-pointer rounded-full border border-rose-400/50 bg-rose-500/15 px-3 py-1.5 text-xs font-bold text-rose-100 hover:bg-rose-500/25"
              >
                Cancel Order
              </button>
            )}
            {!order.canDirectCancel && !active && (
              <button
                type="button"
                onClick={() => setDialogMode("request")}
                className="cursor-pointer rounded-full border border-amber-400/50 bg-amber-500/15 px-3 py-1.5 text-xs font-bold text-amber-100 hover:bg-amber-500/25"
              >
                Request Cancellation
              </button>
            )}
            {canWithdraw && (
              <button
                type="button"
                onClick={handleWithdraw}
                className="cursor-pointer rounded-full border border-white/25 px-3 py-1.5 text-xs font-bold text-slate-100 hover:border-white/50"
              >
                Withdraw Request
              </button>
            )}
          </div>
        )}
      </div>

      {active?.status === "requested" && (
        <p className="rounded border border-amber-400/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-100">
          {active.requiresHalt
            ? "Cancellation requested. Staff will review and halt active service before confirming cancellation."
            : "Cancellation request submitted — awaiting staff review."}
        </p>
      )}

      {active?.status === "approved" && (
        <p className="rounded border border-rose-400/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-100">
          Service has been halted. Staff are finalizing your cancellation.
        </p>
      )}

      {showRefundNote && (
        <p className="rounded border border-sky-400/35 bg-sky-500/10 px-3 py-2 text-xs text-sky-100">
          Cancellation completed. Any refund for paid amounts is handled separately while your
          payment record remains visible above.
        </p>
      )}

      {order.cancellations.length > 0 && (
        <ol className="space-y-2">
          {order.cancellations.map((entry) => {
            const isPublic = "submittedBy" in entry;
            const submittedByCustomer = isPublic
              ? entry.submittedBy === "customer"
              : entry.actor.role === "customer";
            const customerReason = isPublic
              ? entry.customerReason
              : entry.actor.role === "customer"
                ? entry.reason
                : undefined;
            const haltedAt = isPublic ? entry.haltedAt : entry.halt?.at;
            const resolvedAt = isPublic ? entry.resolvedAt : entry.resolution?.at;

            return (
              <li
                key={entry.id}
                className="rounded-lg border border-white/10 bg-black/25 px-3 py-2 text-xs text-slate-200"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <strong className="text-white">
                    {CANCELLATION_PUBLIC_LABEL[entry.status]}
                  </strong>
                  <span className="text-slate-400">
                    {submittedByCustomer ? "Submitted by you" : "Submitted by staff"} ·{" "}
                    {new Date(entry.at).toLocaleString()}
                  </span>
                </div>
                {customerReason && (
                  <p className="mt-1 text-slate-300">Your reason: {customerReason}</p>
                )}
                {haltedAt && (
                  <p className="mt-1 text-rose-200">
                    Service halted: {new Date(haltedAt).toLocaleString()}
                  </p>
                )}
                {resolvedAt && (
                  <p className="mt-1 text-slate-400">
                    Updated: {new Date(resolvedAt).toLocaleString()}
                  </p>
                )}
              </li>
            );
          })}
        </ol>
      )}

      {notice && (
        <p role="status" className="text-xs text-emerald-300">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" className="text-xs text-rose-300">
          {error}
        </p>
      )}

      {dialogMode && (
        <ReasonDialog
          title={
            dialogMode === "direct"
              ? `Cancel order ${order.order_no}?`
              : `Request cancellation for ${order.order_no}?`
          }
          action={dialogMode === "direct" ? "Confirm Cancellation" : "Submit Request"}
          missingReason="Enter a cancellation reason."
          onDismiss={() => setDialogMode(null)}
          onConfirm={handleDialogConfirm}
        />
      )}
    </section>
  );
}

const REFUND_SUMMARY_PUBLIC_LABEL: Record<RefundSummaryState, string> = {
  none: "In Progress",
  partial: "Partially Refunded",
  refunded: "Refunded",
};

const REFUND_PUBLIC_STATUS_LABEL: Record<RefundStatus, string> = {
  review: "Under Review",
  approved: "Approved · Processing Payout",
  verification: "Processing · Verifying Result",
  failed: "Processing · Retrying",
  completed: "Refund Completed",
  rejected: "Request Closed",
};

function PublicRefundActivity({ order }: { order: OrderRecord }) {
  if (order.refunds.length === 0 && order.refundedCents === 0) return null;

  return (
    <section
      aria-label="Refund status"
      className="mt-4 space-y-3 rounded-xl border border-white/12 bg-[#0b1220] p-4 text-sm text-slate-200"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-bold text-[#F0C75E]">
          Refund Status · {REFUND_SUMMARY_PUBLIC_LABEL[order.refundState]}
        </h3>
        {order.refundedCents > 0 && (
          <span className="text-xs font-semibold text-purple-200">
            Total refunded: {formatCents(order.refundedCents)}
            {order.netPaidCents !== null ? ` · Net paid: ${formatCents(order.netPaidCents)}` : ""}
          </span>
        )}
      </div>

      <ol className="space-y-2">
        {order.refunds.map((entry) => {
          const isPublic = "updatedAt" in entry;
          const approvedCents = isPublic
            ? entry.approvedCents
            : entry.status !== "review" && entry.status !== "rejected"
              ? (entry.decisions.at(-1)?.approvedCents ?? undefined)
              : undefined;
          const refundedCents = isPublic
            ? entry.refundedCents
            : entry.status === "completed"
              ? entry.executions.find(
                  (exec) => exec.result === "success" || exec.verification?.outcome === "success",
                )?.cents
              : undefined;
          const completedAt = isPublic
            ? entry.completedAt
            : entry.status === "completed"
              ? entry.executions.find(
                  (exec) => exec.result === "success" || exec.verification?.outcome === "success",
                )?.at
              : undefined;

          return (
            <li
              key={entry.id}
              className="rounded-lg border border-white/10 bg-black/25 px-3 py-2 text-xs text-slate-200"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong className="text-white">
                  {entry.type} · {REFUND_PUBLIC_STATUS_LABEL[entry.status]}
                </strong>
                <span className="text-slate-400">
                  {new Date(completedAt ?? entry.at).toLocaleString()}
                </span>
              </div>
              {refundedCents !== undefined ? (
                <p className="mt-1 font-semibold text-purple-200">
                  Refunded amount: {formatCents(refundedCents)}
                </p>
              ) : approvedCents !== undefined ? (
                <p className="mt-1 font-semibold text-sky-200">
                  Approved refund amount: {formatCents(approvedCents)}
                </p>
              ) : null}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

const TIMELINE_DOT_CLASS: Record<PublicTimelineTone, string> = {
  neutral: "bg-slate-400",
  gold: "bg-[#F0C75E]",
  emerald: "bg-emerald-400",
  sky: "bg-sky-400",
  amber: "bg-amber-400",
  rose: "bg-rose-400",
  purple: "bg-purple-400",
};

const TIMELINE_CATEGORY_LABEL: Record<PublicTimelineCategory, string> = {
  order: "Order",
  quote: "Quote",
  payment: "Payment",
  fulfillment: "Fulfillment",
  cancellation: "Cancellation",
  refund: "Refund",
};

function PublicOrderTimeline({ order }: { order: OrderRecord }) {
  const [showAll, setShowAll] = useState(false);
  const events = order.timeline;
  if (events.length === 0) return null;

  const limit = 6;
  const visible = showAll ? events : events.slice(0, limit);
  const hiddenCount = Math.max(0, events.length - limit);

  return (
    <section
      aria-label="Order timeline"
      className="mt-4 space-y-3 rounded-xl border border-white/12 bg-[#0b1220] p-4 text-sm text-slate-200"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-bold text-[#F0C75E]">Order Timeline</h3>
        <span className="text-xs text-slate-400">
          Public milestones · Newest first
        </span>
      </div>

      <ol className="relative space-y-2.5 border-l border-white/15 pl-4">
        {visible.map((event) => {
          const parsedAt = event.at ? Date.parse(event.at) : Number.NaN;
          const hasValidTime = Boolean(event.at) && Number.isFinite(parsedAt);
          return (
            <li key={event.id} className="relative min-w-0 break-words">
              <span
                aria-hidden="true"
                className={`absolute -left-[21px] top-[6px] h-2.5 w-2.5 rounded-full ring-4 ring-[#0b1220] ${TIMELINE_DOT_CLASS[event.tone]}`}
              />
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <strong className="text-xs font-bold text-white">{event.title}</strong>
                  <span className="rounded bg-white/8 px-1.5 py-0.5 text-[10px] font-semibold text-slate-300">
                    {TIMELINE_CATEGORY_LABEL[event.category]}
                  </span>
                </div>
                {hasValidTime && event.at ? (
                  <time className="text-[11px] text-slate-400" dateTime={event.at}>
                    {new Date(parsedAt).toLocaleString()}
                  </time>
                ) : (
                  <span className="text-[11px] text-slate-400">Time not recorded</span>
                )}
              </div>
              {event.detail && (
                <p className="mt-0.5 text-xs leading-relaxed text-slate-300">{event.detail}</p>
              )}
            </li>
          );
        })}
      </ol>

      {hiddenCount > 0 && (
        <button
          type="button"
          onClick={() => setShowAll((prev) => !prev)}
          className="cursor-pointer text-xs font-semibold text-[#F0C75E] hover:underline"
        >
          {showAll ? "Show fewer updates" : `Show all ${events.length} updates`}
        </button>
      )}
    </section>
  );
}

const PROGRESS_STEPS: OrderStatus[] = [
  "pending",
  "paid",
  "in_progress",
  "completed",
];

const EXEMPT_PROGRESS_STEPS: OrderStatus[] = [
  "pending",
  "in_progress",
  "completed",
];

export default function OrderDetailView() {
  const hydrated = useHydrated();
  const auth = useStore($auth);
  const viewerId = auth.user?.id;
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

  const load = useCallback(async (id: string) => {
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
  }, []);

  useEffect(() => {
    if (!auth.initialized) return;
    if (!viewerId) {
      setLoading(false);
      return;
    }
    if (!orderId) {
      setLoading(false);
      setError("Missing order ID.");
      return;
    }
    void load(orderId);
  }, [auth.initialized, viewerId, orderId, load]);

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

  if (!hydrated || !auth.initialized) {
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
  const progressSteps = order.quote.exempt ? EXEMPT_PROGRESS_STEPS : PROGRESS_STEPS;
  const activeStepIdx = progressSteps.indexOf(order.status);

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
                Switch to Support via DEMO to manage this order in Staff Orders (or expand sample{" "}
                <span className="whitespace-nowrap font-mono text-[#F0C75E]">SP-20261224-A102</span>{" "}
                if following the 3-minute tour). This demo never collects real payments.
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

          <div className="flex flex-wrap items-center gap-[8px]">
            <span
              className={`rounded-full border px-[14px] py-[5px] text-[13px] font-bold ${st.badgeClass}`}
            >
              {st.label}
            </span>
            {order.quote.exempt && (
              <span className="rounded-full border border-emerald-400/40 bg-emerald-500/15 px-[12px] py-[5px] text-[12px] font-bold text-emerald-300">
                No Payment Required
              </span>
            )}
            {order.payment === "partial" && order.paidCents !== null && (
              <span className="rounded-full border border-sky-400/40 bg-sky-500/15 px-[12px] py-[5px] text-[12px] font-bold text-sky-200">
                Partial · {formatCents(order.paidCents)} paid
              </span>
            )}
            {order.fulfillment === "halted" ? (
              <span className="rounded-full border border-rose-400/45 bg-rose-500/15 px-[12px] py-[5px] text-[12px] font-bold text-rose-200">
                Service Halted
              </span>
            ) : order.hasActiveCancellation ? (
              <span className="rounded-full border border-amber-400/45 bg-amber-500/15 px-[12px] py-[5px] text-[12px] font-bold text-amber-200">
                Cancellation Requested
              </span>
            ) : null}
            {order.refundState === "refunded" ? (
              <span className="rounded-full border border-purple-400/45 bg-purple-500/15 px-[12px] py-[5px] text-[12px] font-bold text-purple-200">
                Refunded
              </span>
            ) : order.refundState === "partial" ? (
              <span className="rounded-full border border-purple-400/45 bg-purple-500/15 px-[12px] py-[5px] text-[12px] font-bold text-purple-200">
                Partially Refunded · {formatCents(order.refundedCents)}
              </span>
            ) : null}
            {order.hasActiveRefund && (
              <span className="rounded-full border border-amber-400/45 bg-amber-500/15 px-[12px] py-[5px] text-[12px] font-bold text-amber-200">
                Refund in Progress
              </span>
            )}
          </div>
        </div>

        <p className="mt-[12px] text-[13px] text-slate-300">
          {order.status === "pending" && order.quote.locked
            ? order.quote.exempt
              ? "Final scope is locked with no payment required. Ready for fulfillment."
              : "Final price and services are locked. Awaiting simulated payment or fulfillment."
            : order.status === "pending" && isStaffRole(auth.profile?.role)
              ? "Reservation received. Manage quotes, simulated payments, and status in Staff Orders."
              : st.description}
        </p>

        {/* 状态进度条 */}
        {order.status !== "cancelled" && (
          <ol
            aria-label="Order progress"
            className={`mt-[20px] grid grid-cols-2 gap-[8px] ${
              order.quote.exempt ? "sm:grid-cols-3" : "sm:grid-cols-4"
            }`}
          >
            {progressSteps.map((step, idx) => {
              const isPartialPaymentStep =
                step === "paid" && order.payment === "partial";
              const isHaltedStep =
                step === "in_progress" && order.fulfillment === "halted";
              const reached =
                idx <= activeStepIdx && !isPartialPaymentStep && !isHaltedStep;
              const meta = ORDER_STATUS_META[step];
              return (
                <li
                  key={step}
                  className={`rounded-[8px] border px-[12px] py-[10px] text-center ${
                    isHaltedStep
                      ? "border-rose-400/55 bg-rose-500/15 text-rose-200"
                      : isPartialPaymentStep
                        ? "border-sky-400/55 bg-sky-500/15 text-sky-200"
                        : reached
                          ? "border-[#F0C75E]/55 bg-[#F0C75E]/12 text-[#F0C75E]"
                          : "border-white/10 bg-white/[0.02] text-slate-400"
                  }`}
                >
                  <div className="text-[11px] font-bold uppercase tracking-wider">
                    Step {idx + 1}
                  </div>
                  <div className="mt-[2px] text-[13px] font-extrabold">
                    {isHaltedStep
                      ? "Service Halted"
                      : isPartialPaymentStep
                        ? "Partially Paid"
                        : meta.label}
                  </div>
                </li>
              );
            })}
          </ol>
        )}

        {/* Discord 对接按钮 */}
        <div className="mt-[22px] flex flex-col gap-[10px] sm:flex-row sm:flex-wrap">
          <a
            href={DISCORD_INVITE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex w-full items-center justify-center gap-[8px] rounded-full bg-[#5865F2] px-[22px] py-[11px] text-[14px] font-bold text-white shadow-[0_0_20px_rgba(88,101,242,0.4)] transition-colors hover:bg-[#4752C4] sm:w-auto"
          >
            <span>Open demo walkthrough</span>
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

        <QuotePanel key={order.id+":"+order.quote.version+":"+order.quote.locked} order={order} role={auth.profile?.role} userId={auth.user?.id} saved={setOrder}/>
        <PublicPaymentActivity order={order} />
        <CustomerCancellationSection
          order={order}
          role={auth.profile?.role}
          userId={auth.user?.id}
          saved={setOrder}
        />
        <PublicRefundActivity order={order} />
        <PublicOrderTimeline order={order} />
        {(order.status === "pending" || order.status === "paid") && (
          <p className="mt-[14px] text-[12px] leading-relaxed text-slate-400">
            In Support mode, search Staff Orders for{" "}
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
                    <div className="min-h-4 text-xs text-[#F0C75E]">{order.quote.negotiated.includes(it.id) ? "Negotiated Price" : ""}</div>
                    {it.is_quote && it.price_confirmed && (
                      <p className="mt-[6px] text-[11px] font-semibold text-[#7AE835]">
                        Priced by staff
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

          <div className="mt-[12px] space-y-[8px] border-t border-white/10 pt-[14px]">
            <div className="flex items-baseline justify-between">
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
            <div className="flex items-baseline justify-between text-[13px] text-slate-300">
              <span>Paid</span>
              <span className="font-bold text-white">
                {order.paidCents === null ? "Unverified" : formatCents(order.paidCents)}
              </span>
            </div>
            {order.refundedCents > 0 && (
              <>
                <div className="flex items-baseline justify-between text-[13px] text-purple-200">
                  <span>Refunded</span>
                  <span className="font-bold">−{formatCents(order.refundedCents)}</span>
                </div>
                {order.netPaidCents !== null && (
                  <div className="flex items-baseline justify-between text-[13px] text-slate-200">
                    <span>Net paid</span>
                    <span className="font-bold text-white">
                      {formatCents(order.netPaidCents)}
                    </span>
                  </div>
                )}
              </>
            )}
            {!order.quote.exempt && order.remainingCents !== null && (
              <div className="flex items-baseline justify-between text-[13px] text-slate-300">
                <span>Balance due</span>
                <span
                  className={
                    order.remainingCents > 0
                      ? "font-bold text-[#F0C75E]"
                      : "font-bold text-emerald-300"
                  }
                >
                  {formatCents(order.remainingCents)}
                </span>
              </div>
            )}
            {order.has_quote_items && order.status !== "cancelled" && (
              <p className="text-[11px] text-slate-400">
                Final balance will be calculated once all quote items are priced.
              </p>
            )}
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
              <dt className="text-slate-400">Contact Handle</dt>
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
            {isStaffRole(auth.profile?.role) && order.staff_note && (
              <div className="rounded-[8px] border border-amber-400/35 bg-amber-500/10 p-[10px]">
                <dt className="text-[11px] font-bold uppercase tracking-wider text-amber-300">
                  Internal Note (Staff Only · Hidden from Customer)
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
