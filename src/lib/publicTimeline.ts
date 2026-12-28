import type { DemoOrder } from "./demoDb";
import {
  activeRefundApproval,
  isRefundExecutionSucceeded,
  type Audit,
  type QuoteLineSnapshot,
  type RefundRequest,
  type Trade,
} from "./trade";

export type PublicTimelineCategory =
  | "order"
  | "quote"
  | "payment"
  | "fulfillment"
  | "cancellation"
  | "refund";

export type PublicTimelineTone =
  | "neutral"
  | "gold"
  | "emerald"
  | "sky"
  | "amber"
  | "rose"
  | "purple";

export type PublicTimelineEvent = {
  id: string;
  at: string | null;
  category: PublicTimelineCategory;
  title: string;
  detail?: string;
  tone: PublicTimelineTone;
};

type RankedTimelineEvent = PublicTimelineEvent & {
  rank: number;
};

function formatUsd(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

function summarizeQuoteLines(lines: QuoteLineSnapshot[]): string {
  let cents = 0;
  let hasTbd = false;
  for (const line of lines) {
    if (line.cents === null) hasTbd = true;
    else cents += line.cents * line.quantity;
  }
  if (hasTbd && cents === 0) return "TBD";
  if (hasTbd) return `${formatUsd(cents)} + TBD`;
  return formatUsd(cents);
}

function appendRefundTimelineEvents(
  events: RankedTimelineEvent[],
  refund: RefundRequest,
  refundIndex: number,
) {
  // Never expose requestedCents, internal reason, agreement, decision reasons,
  // revocations, staff identities, external references, or verification notes.
  events.push({
    id: `refund-req-${refundIndex}`,
    at: refund.at,
    category: "refund",
    title: "Refund request opened",
    detail: `${refund.type} · Under review`,
    tone: "amber",
    rank: 60 + refundIndex * 10,
  });

  const latestApproval = activeRefundApproval(refund);
  if (
    latestApproval &&
    latestApproval.approvedCents !== null &&
    refund.status !== "review" &&
    refund.status !== "rejected"
  ) {
    events.push({
      id: `refund-approved-${refundIndex}-v${latestApproval.version}`,
      at: latestApproval.at,
      category: "refund",
      title: `Refund approved · ${formatUsd(latestApproval.approvedCents)}`,
      detail: `${refund.type} · Authorized for payout`,
      tone: "sky",
      rank: 62 + refundIndex * 10,
    });
  }

  const latestRejection = [...refund.decisions]
    .reverse()
    .find((decision) => decision.decision === "rejected");
  if (refund.status === "rejected" && latestRejection) {
    events.push({
      id: `refund-closed-${refundIndex}`,
      at: latestRejection.at,
      category: "refund",
      title: "Refund request closed",
      detail: refund.type,
      tone: "neutral",
      rank: 63 + refundIndex * 10,
    });
  }

  const succeededExec = refund.executions.find((exec) => isRefundExecutionSucceeded(exec));
  if (refund.status === "completed" && succeededExec) {
    events.push({
      id: `refund-completed-${refundIndex}`,
      at: succeededExec.verification?.at ?? succeededExec.at,
      category: "refund",
      title: `Refund completed · ${formatUsd(succeededExec.cents)}`,
      detail: refund.type,
      tone: "purple",
      rank: 66 + refundIndex * 10,
    });
    return;
  }

  const lastExec = refund.executions.at(-1);
  if (refund.status === "verification" && lastExec) {
    events.push({
      id: `refund-verifying-${refundIndex}`,
      at: lastExec.at,
      category: "refund",
      title: "Refund payout verifying",
      detail: "Payout result is being confirmed with the payment channel.",
      tone: "amber",
      rank: 64 + refundIndex * 10,
    });
  } else if (refund.status === "failed" && lastExec) {
    events.push({
      id: `refund-retrying-${refundIndex}`,
      at: lastExec.verification?.at ?? lastExec.at,
      category: "refund",
      title: "Refund payout retrying",
      detail: "Previous payout attempt did not settle and will be retried.",
      tone: "amber",
      rank: 65 + refundIndex * 10,
    });
  }
}

export function buildPublicOrderTimeline(
  order: DemoOrder,
  trade: Trade,
  audit: Audit[],
): PublicTimelineEvent[] {
  const events: RankedTimelineEvent[] = [];

  events.push({
    id: "order-placed",
    at: order.created_at,
    category: "order",
    title: "Order placed",
    detail: `Reservation ${order.order_no} created`,
    tone: "neutral",
    rank: 10,
  });

  const latestRevision = trade.quotes.at(-1);
  for (const revision of trade.quotes) {
    const totalLabel = summarizeQuoteLines(revision.lines);
    const hasNegotiated = revision.reasons.some((item) => item.reason === "Negotiated Price");
    const isZero = revision.lines.every((line) => line.cents === 0);
    events.push({
      id: `quote-v${revision.version}`,
      at: revision.at,
      category: "quote",
      title: `Quote v${revision.version} published · ${totalLabel}`,
      detail: isZero
        ? "Zero-total quote prepared"
        : hasNegotiated
          ? "Includes Negotiated Price adjustment"
          : "Updated pricing published for review",
      tone: "gold",
      rank: 20 + revision.version,
    });

    if (revision.approval && latestRevision?.version === revision.version) {
      events.push({
        id: `quote-zero-approved-v${revision.version}`,
        at: revision.approval.at,
        category: "quote",
        title: "No payment required approved",
        detail: "Confirm the latest quote to lock in this order.",
        tone: "emerald",
        rank: 25 + revision.version,
      });
    }
  }

  if (trade.lock?.via === "customer") {
    events.push({
      id: `quote-locked-v${trade.lock.version}`,
      at: trade.lock.at,
      category: "quote",
      title: "Final price confirmed & locked",
      detail:
        trade.lock.version > 0
          ? `Quote v${trade.lock.version} accepted`
          : "Order pricing accepted",
      tone: "emerald",
      rank: 30,
    });
  }

  for (const [index, entry] of trade.payments.entries()) {
    if (entry.kind === "receipt") {
      const lockedByThisReceipt =
        trade.lock?.via === "receipt" && trade.lock.receiptId === entry.id;
      events.push({
        id: `payment-receipt-${index}`,
        at: entry.receivedAt || entry.at,
        category: "payment",
        title: `Payment received · +${formatUsd(entry.cents)}`,
        detail: lockedByThisReceipt
          ? `${entry.channel} · Price & scope locked`
          : entry.channel,
        tone: "emerald",
        rank: 40 + index,
      });
    } else {
      events.push({
        id: `payment-reversal-${index}`,
        at: entry.at,
        category: "payment",
        title: `Payment adjustment · −${formatUsd(entry.cents)}`,
        detail: "Recorded payment reversed before service start",
        tone: "rose",
        rank: 40 + index,
      });
    }
  }

  // Fulfillment milestones derived strictly from whitelisted status transitions.
  // Exception starts are shown neutrally as "Service started" with zero internal details.
  const orderAudits = audit.filter((event) => event.orderId === order.id);
  let sawStart = false;
  let sawCompleted = false;
  let sawDirectCancelled = false;
  const hasCompletedCancellationRequest = trade.cancellations.some(
    (req) => req.status === "completed",
  );

  for (const [index, event] of orderAudits.entries()) {
    if (event.action === "fulfillment.exception_started") {
      if (!sawStart) {
        sawStart = true;
        events.push({
          id: `fulfillment-started-${index}`,
          at: event.at,
          category: "fulfillment",
          title: "Service started",
          detail: "Fulfillment is underway",
          tone: "sky",
          rank: 48,
        });
      }
      continue;
    }

    if (event.action !== "order.updated") continue;
    const beforeStatus = (event.before as { status?: unknown } | null)?.status;
    const afterStatus = (event.after as { status?: unknown }).status;
    if (beforeStatus === afterStatus) continue;

    if (afterStatus === "in_progress") {
      if (!sawStart) {
        sawStart = true;
        events.push({
          id: `fulfillment-in-progress-${index}`,
          at: event.at,
          category: "fulfillment",
          title: "Service started",
          detail: "Fulfillment is underway",
          tone: "sky",
          rank: 48,
        });
      }
    } else if (afterStatus === "completed") {
      if (!sawCompleted) {
        sawCompleted = true;
        events.push({
          id: `fulfillment-completed-${index}`,
          at: event.at,
          category: "fulfillment",
          title: "Order completed",
          detail: "All scheduled services finished",
          tone: "emerald",
          rank: 55,
        });
      }
    } else if (afterStatus === "cancelled" && !hasCompletedCancellationRequest) {
      if (!sawDirectCancelled) {
        sawDirectCancelled = true;
        events.push({
          id: `fulfillment-cancelled-${index}`,
          at: event.at,
          category: "cancellation",
          title: "Order cancelled",
          detail: "Order cancelled prior to service start",
          tone: "rose",
          rank: 54,
        });
      }
    }
  }

  // Independent fallbacks for migrated/seeded milestones without audit timestamps.
  // Never borrow order.updated_at (which changes on internal staff_note edits).
  const hasHaltedCancellation = trade.cancellations.some((req) => Boolean(req.halt));
  if (!sawStart && order.status === "in_progress") {
    events.push({
      id: "fulfillment-started-fallback",
      at: null,
      category: "fulfillment",
      title: "Service in progress",
      detail: "Active coaching track",
      tone: "sky",
      rank: 48,
    });
  } else if (!sawStart && ((order.status === "completed" && sawCompleted) || hasHaltedCancellation)) {
    events.push({
      id: "fulfillment-started-fallback",
      at: null,
      category: "fulfillment",
      title: "Service started",
      detail: "Started prior to audit tracking",
      tone: "sky",
      rank: 48,
    });
  }

  if (!sawCompleted && order.status === "completed") {
    events.push({
      id: "fulfillment-completed-fallback",
      at: null,
      category: "fulfillment",
      title: "Order completed",
      detail: "Completed prior to audit tracking",
      tone: "emerald",
      rank: 55,
    });
  }

  if (!sawDirectCancelled && !hasCompletedCancellationRequest && order.status === "cancelled") {
    events.push({
      id: "fulfillment-cancelled-fallback",
      at: null,
      category: "cancellation",
      title: "Order cancelled",
      detail: "Cancelled prior to audit tracking",
      tone: "rose",
      rank: 54,
    });
  }

  for (const [index, req] of trade.cancellations.entries()) {
    const byCustomer = req.actor.role === "customer";
    events.push({
      id: `cancel-req-${index}`,
      at: req.at,
      category: "cancellation",
      title: "Cancellation requested",
      detail: byCustomer ? `Your reason: ${req.reason}` : "Submitted for review",
      tone: "amber",
      rank: 50 + index * 3,
    });

    if (req.halt) {
      events.push({
        id: `cancel-halt-${index}`,
        at: req.halt.at,
        category: "cancellation",
        title: "Service halted",
        detail: "Active work paused while cancellation is finalized",
        tone: "rose",
        rank: 51 + index * 3,
      });
    }

    if (req.resolution) {
      if (req.resolution.decision === "completed") {
        events.push({
          id: `cancel-completed-${index}`,
          at: req.resolution.at,
          category: "cancellation",
          title: "Cancellation completed",
          detail: "Order closed as cancelled",
          tone: "rose",
          rank: 52 + index * 3,
        });
      } else if (req.resolution.decision === "withdrawn") {
        events.push({
          id: `cancel-withdrawn-${index}`,
          at: req.resolution.at,
          category: "cancellation",
          title: "Cancellation request withdrawn",
          detail: "Order remains active",
          tone: "neutral",
          rank: 52 + index * 3,
        });
      } else if (req.resolution.decision === "rejected") {
        events.push({
          id: `cancel-rejected-${index}`,
          at: req.resolution.at,
          category: "cancellation",
          title: "Cancellation request declined",
          detail: "Order remains active",
          tone: "neutral",
          rank: 52 + index * 3,
        });
      }
    }
  }

  for (const [index, refund] of trade.refunds.entries()) {
    appendRefundTimelineEvents(events, refund, index);
  }

  const createdMs = Date.parse(order.created_at);
  const baseAnchorMs = Number.isFinite(createdMs) ? createdMs : 0;

  const knownTimes = events
    .map((event) => {
      const ms = event.at ? Date.parse(event.at) : Number.NaN;
      return Number.isFinite(ms) ? { rank: event.rank, ms } : null;
    })
    .filter((entry): entry is { rank: number; ms: number } => entry !== null);

  const anchored = events.map((event) => {
    const parsed = event.at ? Date.parse(event.at) : Number.NaN;
    if (Number.isFinite(parsed)) {
      return { ...event, sortTime: parsed };
    }
    let anchor = baseAnchorMs;
    for (const known of knownTimes) {
      if (known.rank < event.rank && known.ms > anchor) {
        anchor = known.ms;
      }
    }
    return { ...event, sortTime: anchor };
  });

  return anchored
    .sort((left, right) => {
      const diff = right.sortTime - left.sortTime;
      if (diff !== 0) return diff;
      return right.rank - left.rank;
    })
    .map(({ rank: _rank, sortTime: _sortTime, ...event }) => event);
}
