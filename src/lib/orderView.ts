import type { OrderStatus } from "./config";
import { loadDemoDb, uuid, type DemoOrder, type DemoProfile, type DemoState } from "./demoDb";
import { buildPublicOrderTimeline, type PublicTimelineEvent } from "./publicTimeline";
import {
  activeCancellationRequest,
  activeRefundApproval,
  activeRefundRequest,
  availableRefundCents,
  blockingActiveRefundForStatus,
  canDirectCancelOrder,
  completedRefundedCents,
  effectiveMaxRefundableCents,
  isRefundExecutionSucceeded,
  maxRefundableCents,
  netPaidCents,
  orderTotals,
  paymentFacts,
  pendingCorrectionRequests,
  refundSummaryState,
  remainingBalanceCents,
  reservedRefundCents,
  reversedReceiptIds,
  summary,
  type Audit,
  type CancellationRequest,
  type CancellationStatus,
  type Entry,
  type Receipt,
  type RefundRequest,
  type RefundStatus,
  type RefundType,
  type Reversal,
} from "./trade";

const NEXT_STATUSES: Record<OrderStatus, OrderStatus[]> = {
  pending: ["cancelled"],
  paid: ["in_progress"],
  in_progress: ["completed"],
  completed: [],
  cancelled: [],
};

export type PublicPaymentSummary = {
  id: string;
  kind: "receipt" | "reversal";
  cents: number;
  channel?: string;
  at: string;
  receivedAt?: string;
  quoteVersion: number;
  reversed?: boolean;
};

function toPublicPayments(
  entries: (Receipt | Reversal)[],
  reversedIds: Set<string>,
): PublicPaymentSummary[] {
  return entries.map((entry) => ({
    id: entry.id,
    kind: entry.kind,
    cents: entry.cents,
    ...(entry.kind === "receipt"
      ? {
          channel: entry.channel,
          receivedAt: entry.receivedAt,
          ...(reversedIds.has(entry.id) ? { reversed: true } : {}),
        }
      : {}),
    at: entry.at,
    quoteVersion: entry.quoteVersion,
  }));
}

export type PublicCancellationSummary = {
  id: string;
  status: CancellationStatus;
  requiresHalt: boolean;
  submittedBy: "customer" | "staff";
  at: string;
  customerReason?: string;
  haltedAt?: string;
  resolvedAt?: string;
};

function toPublicCancellations(entries: CancellationRequest[]): PublicCancellationSummary[] {
  return entries.map((entry) => ({
    id: entry.id,
    status: entry.status,
    requiresHalt: entry.requiresHalt,
    submittedBy: entry.actor.role === "customer" ? "customer" : "staff",
    at: entry.at,
    ...(entry.actor.role === "customer" ? { customerReason: entry.reason } : {}),
    ...(entry.halt ? { haltedAt: entry.halt.at } : {}),
    ...(entry.resolution ? { resolvedAt: entry.resolution.at } : {}),
  }));
}

export type PublicRefundSummary = {
  id: string;
  type: RefundType;
  status: RefundStatus;
  at: string;
  updatedAt: string;
  approvedCents?: number;
  refundedCents?: number;
  completedAt?: string;
};

function toPublicRefunds(entries: RefundRequest[]): PublicRefundSummary[] {
  return entries.map((entry) => {
    const approval = activeRefundApproval(entry);
    const succeededExec = entry.executions.find((exec) => isRefundExecutionSucceeded(exec));
    const completedAt = succeededExec
      ? (succeededExec.verification?.at ?? succeededExec.at)
      : undefined;
    const lastDecisionAt = entry.decisions.at(-1)?.at;
    const lastExec = entry.executions.at(-1);
    const lastExecAt = lastExec?.verification?.at ?? lastExec?.at;
    const updatedAt =
      [entry.at, lastDecisionAt, lastExecAt]
        .filter((ts): ts is string => Boolean(ts))
        .sort()
        .at(-1) ?? entry.at;

    return {
      id: entry.id,
      type: entry.type,
      status: entry.status,
      at: entry.at,
      updatedAt,
      ...(approval &&
      approval.approvedCents !== null &&
      entry.status !== "review" &&
      entry.status !== "rejected"
        ? { approvedCents: approval.approvedCents }
        : {}),
      ...(entry.status === "completed" && succeededExec
        ? { refundedCents: succeededExec.cents, completedAt }
        : {}),
    };
  });
}

export function loadActiveProfile() {
  const db = loadDemoDb();
  if (!db.activeUserId) return { db, profile: null };
  return {
    db,
    profile: db.profiles.find((profile) => profile.id === db.activeUserId) ?? null,
  };
}

export function createEntry(profile: DemoProfile): Entry {
  return {
    id: uuid(),
    at: new Date().toISOString(),
    actor: { id: profile.id, name: profile.display_name, role: profile.role },
  };
}

export function appendAudit(
  db: DemoState,
  actor: DemoProfile,
  event: Omit<Audit, "id" | "at" | "actor">,
) {
  db.audit.push({
    ...event,
    ...createEntry(actor),
  });
}

function formatStatusLabel(status: OrderStatus): string {
  return status.replace("_", " ").replace(/^./, (char) => char.toUpperCase());
}

export function buildOrderView(db: DemoState, order: DemoOrder, includeStaffFields = false) {
  const trade = db.trades.find((entry) => entry.orderId === order.id);
  if (!trade) {
    throw new Error(`Missing trade record for order ${order.id}`);
  }

  const latestRevision = trade.quotes.at(-1);
  const { subtotalCents, hasUnpricedQuote } = orderTotals(order);
  const quote = summary(order, trade);
  const { payment, paidCents } = paymentFacts(order, trade);
  const remainingCents = remainingBalanceCents(order, trade);
  const pendingCorrections = pendingCorrectionRequests(trade);
  const activeCancellation = activeCancellationRequest(trade);
  const activeRefund = activeRefundRequest(trade);
  const canDirectCancel = canDirectCancelOrder(order, trade);
  const refundedCents = completedRefundedCents(trade);
  const refundState = refundSummaryState(order, trade);
  const netPaid = netPaidCents(order, trade);
  const previousStatus =
    trade.source === "v1" && trade.originalStatus !== "pending"
      ? trade.originalStatus
      : trade.migratedStatus;
  const hasUnknownLegacyPayment =
    previousStatus && previousStatus !== "pending" && paidCents === null;

  return {
    ...order,
    subtotal: subtotalCents / 100,
    subtotalCents,
    has_quote_items: hasUnpricedQuote,
    fulfillment: trade.fulfillment,
    payment,
    staff_note: includeStaffFields ? order.staff_note : "",
    quote,
    paidCents,
    remainingCents,
    refundState,
    refundedCents,
    netPaidCents: netPaid,
    canDirectCancel,
    hasActiveCancellation: Boolean(activeCancellation),
    hasActiveRefund: Boolean(activeRefund),
    hasPendingCorrection: includeStaffFields ? pendingCorrections.length > 0 : false,
    payments: includeStaffFields
      ? trade.payments
      : toPublicPayments(trade.payments, reversedReceiptIds(trade)),
    cancellations: includeStaffFields
      ? trade.cancellations
      : toPublicCancellations(trade.cancellations),
    refunds: includeStaffFields ? trade.refunds : toPublicRefunds(trade.refunds),
    timeline: buildPublicOrderTimeline(order, trade, db.audit),
    ...(includeStaffFields
      ? {
          paymentCorrections: trade.paymentCorrections ?? [],
          reservedRefundCents: reservedRefundCents(trade),
          maxRefundableCents: maxRefundableCents(order, trade),
          maxRequestableRefundCents: effectiveMaxRefundableCents(order, trade),
          availableRefundCents: availableRefundCents(order, trade),
        }
      : {}),
    ...(includeStaffFields && trade.exceptionStart ? { exceptionStart: trade.exceptionStart } : {}),
    ...(includeStaffFields && hasUnknownLegacyPayment
      ? {
          migrationNote: `Migrated order · Original status: ${formatStatusLabel(previousStatus)}. No verified receipt. Please verify payment before collecting any funds.`,
        }
      : {}),
    ...(includeStaffFields && latestRevision
      ? { review: { author: latestRevision.actor, note: latestRevision.zeroNote } }
      : {}),
  };
}

export type OrderRecord = ReturnType<typeof buildOrderView>;
export type { PublicTimelineEvent };

export function canSetStatus(order: OrderRecord, nextStatus: OrderStatus): boolean {
  if (order.status === nextStatus) return true; // Staff can still annotate closed orders.
  if (nextStatus === "paid") return false;

  if (order.hasActiveCancellation && (nextStatus === "in_progress" || nextStatus === "completed")) {
    return false;
  }

  if (order.hasPendingCorrection && (nextStatus === "in_progress" || nextStatus === "completed")) {
    return false;
  }

  if (blockingActiveRefundForStatus(order.refunds, nextStatus)) {
    return false;
  }

  if (nextStatus === "cancelled") {
    return order.canDirectCancel;
  }

  if (order.status === "pending" && nextStatus === "in_progress") {
    return order.quote.exempt && order.quote.locked && !order.has_quote_items;
  }

  // Priced verified orders cannot start or complete once net paid drops to $0.
  if (
    !order.quote.exempt &&
    order.payment !== "unverified" &&
    (nextStatus === "in_progress" || nextStatus === "completed") &&
    (order.netPaidCents === null || order.netPaidCents <= 0)
  ) {
    return false;
  }

  if (order.status === "in_progress" && nextStatus === "completed") {
    if (order.fulfillment === "halted") return false;
    if (order.payment === "partial" || order.payment === "unpaid") return false;
  }

  return NEXT_STATUSES[order.status].includes(nextStatus) && !order.has_quote_items;
}
