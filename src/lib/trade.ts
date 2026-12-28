import type { DemoOrder } from "./demoDb";
import type { OrderStatus, UserRole } from "./config";

export type Actor = { id: string; name: string; role: UserRole };
export type Entry = { id: string; at: string; actor: Actor };
export type Audit = Entry & {
  action:
    | "order.created"
    | "order.updated"
    | "quote.updated"
    | "quote.approved"
    | "quote.accepted"
    | "payment.recorded"
    | "payment.reversed"
    | "payment.correction_requested"
    | "payment.correction_rejected"
    | "fulfillment.exception_started"
    | "cancellation.requested"
    | "cancellation.withdrawn"
    | "cancellation.rejected"
    | "cancellation.halted"
    | "cancellation.completed"
    | "refund.requested"
    | "refund.approved"
    | "refund.rejected"
    | "refund.revoked"
    | "refund.executed"
    | "refund.verified"
    | "role.changed";
  orderId: string | null;
  subjectId: string;
  before: object | null;
  after: object;
  reason: string;
  internalNote: string;
};

export type PriceInput = {
  id: string;
  cents: number | null;
  reason?: "Negotiated Price" | "Other";
  note?: string;
};

export type QuoteLineSnapshot = ReturnType<typeof quoteLines>[number];

export type Revision = Entry & {
  version: number;
  before: QuoteLineSnapshot[];
  lines: QuoteLineSnapshot[];
  reasons: PriceInput[];
  zeroNote: string;
  approval?: Entry & { self: boolean; note: string };
};

export type PaymentState = "unpaid" | "partial" | "paid" | "exempt" | "unverified";

type PaymentEntry = Entry & {
  orderId: string;
  quoteVersion: number;
  operationId: string;
  cents: number;
};

export const PAYMENT_CHANNELS = [
  "Bank Transfer (Demo)",
  "Card (Demo)",
  "PayPal (Demo)",
  "Discord Invoice (Demo)",
  "Other (Demo)",
] as const;

export type Receipt = PaymentEntry & {
  kind: "receipt";
  channel: string;
  receivedAt: string;
  reference?: string;
  note?: string;
  correctsReceiptId?: string;
};

export type Reversal = PaymentEntry & {
  kind: "reversal";
  reverses: string;
  reason: string;
  requestId?: string;
};

export type PaymentCorrectionDecision = Entry & {
  decision: "approved" | "rejected";
  operationId: string;
  reason: string;
  reversalId?: string;
};

export type PaymentCorrectionRequest = Entry & {
  orderId: string;
  receiptId: string;
  operationId: string;
  reason: string;
  resolution?: PaymentCorrectionDecision;
};

export type ExceptionStart = Entry & {
  quoteVersion: number;
  paidCents: number;
  remainingCents: number;
  reason: string;
  operationId: string;
};

export type CancellationStatus = "requested" | "approved" | "completed" | "rejected" | "withdrawn";

export type CancellationHalt = Entry & {
  operationId: string;
  reason: string;
  progressNote: string;
};

export type CancellationResolution = Entry & {
  operationId: string;
  decision: "completed" | "rejected" | "withdrawn";
  reason: string;
};

export type CancellationRequest = Entry & {
  orderId: string;
  operationId: string;
  status: CancellationStatus;
  reason: string;
  requiresHalt: boolean;
  halt?: CancellationHalt;
  resolution?: CancellationResolution;
};

export const REFUND_TYPES = [
  "Full Cancellation Refund",
  "Partial Cancellation Refund",
  "Item / Scope Reduction",
  "After-Sales Adjustment",
  "Other",
] as const;

export type RefundType = (typeof REFUND_TYPES)[number];

export type RefundStatus =
  "review" | "approved" | "completed" | "rejected" | "verification" | "failed";

export type RefundSummaryState = "none" | "partial" | "refunded";

export type RefundDecision = Entry & {
  version: number;
  operationId: string;
  decision: "approved" | "rejected" | "revoked";
  approvedCents: number | null;
  reason: string;
  customerReconfirmed?: boolean;
};

export type RefundExecutionOutcome = "success" | "unknown" | "failed";

export type RefundExecutionVerification = Entry & {
  operationId: string;
  outcome: "success" | "failed";
  note: string;
};

export type RefundExecution = Entry & {
  orderId: string;
  requestId: string;
  approvalVersion: number;
  operationId: string;
  cents: number;
  channel: string;
  result: RefundExecutionOutcome;
  reference?: string;
  note?: string;
  verification?: RefundExecutionVerification;
};

export type RefundRequest = Entry & {
  orderId: string;
  operationId: string;
  type: RefundType;
  requestedCents: number;
  reason: string;
  agreement: string;
  status: RefundStatus;
  decisions: RefundDecision[];
  executions: RefundExecution[];
};

export interface Trade {
  orderId: string;
  source: "v1" | "sample" | "checkout";
  originalStatus: OrderStatus;
  fulfillment:
    | "pending"
    | "confirmed"
    | "scheduled"
    | "in_progress"
    | "halted"
    | "completed"
    | "cancelled"
    | "unverified";
  // An empty ledger cannot establish the amount for historical simulated payments.
  paymentEvidence: "verified" | "unverified";
  migratedStatus?: OrderStatus;
  quotes: Revision[];
  lock?: Entry & {
    version: number;
    via: "customer" | "receipt" | "simulated_paid";
    receiptId?: string;
  };
  payments: (Receipt | Reversal)[];
  paymentCorrections?: PaymentCorrectionRequest[];
  exceptionStart?: ExceptionStart;
  cancellations: CancellationRequest[];
  refunds: RefundRequest[];
}

export function quoteLines(order: DemoOrder) {
  return order.order_items.map(({ unit_price, ...line }) => ({
    ...line,
    cents: line.is_quote && !line.price_confirmed ? null : Math.round(unit_price * 100),
  }));
}

export function orderTotals(order: DemoOrder) {
  let subtotalCents = 0;
  let hasUnpricedQuote = false;
  for (const line of quoteLines(order)) {
    if (line.cents === null) {
      hasUnpricedQuote = true;
    } else {
      subtotalCents += line.cents * line.quantity;
    }
  }
  return { subtotalCents, hasUnpricedQuote };
}

export function isExemptQuote(order: DemoOrder, trade: Trade): boolean {
  const { subtotalCents, hasUnpricedQuote } = orderTotals(order);
  return !hasUnpricedQuote && subtotalCents === 0 && Boolean(trade.quotes.at(-1)?.approval);
}

// Only validated ledgers reach the view. Approval is version-specific.
export function paymentFacts(
  order: DemoOrder,
  trade: Trade,
): {
  payment: PaymentState;
  paidCents: number | null;
} {
  if (isExemptQuote(order, trade)) return { payment: "exempt", paidCents: 0 };
  if (trade.paymentEvidence === "unverified") return { payment: "unverified", paidCents: null };
  const paidCents = trade.payments.reduce(
    (sum, entry) => sum + (entry.kind === "receipt" ? entry.cents : -entry.cents),
    0,
  );
  if (paidCents === 0) return { payment: "unpaid", paidCents };
  const { subtotalCents } = orderTotals(order);
  return { payment: paidCents === subtotalCents ? "paid" : "partial", paidCents };
}

export function remainingBalanceCents(order: DemoOrder, trade: Trade): number | null {
  if (order.status === "cancelled" || trade.paymentEvidence === "unverified") return null;
  if (isExemptQuote(order, trade)) return 0;
  const { subtotalCents, hasUnpricedQuote } = orderTotals(order);
  if (hasUnpricedQuote) return null;
  const { paidCents } = paymentFacts(order, trade);
  if (paidCents === null) return null;
  return subtotalCents - paidCents;
}

export function requiresCustomerConfirm(order: DemoOrder, trade: Trade): boolean {
  const initialLines = trade.quotes[0]?.before ?? quoteLines(order);
  const baseline = computeBaselineCents(initialLines);
  const { subtotalCents, hasUnpricedQuote } = orderTotals(order);
  if (hasUnpricedQuote) return false;
  return baseline === null || subtotalCents > baseline || subtotalCents === 0;
}

export function reversedReceiptIds(trade: Trade): Set<string> {
  const ids = new Set<string>();
  for (const entry of trade.payments) {
    if (entry.kind === "reversal") ids.add(entry.reverses);
  }
  return ids;
}

export function pendingCorrectionRequests(trade: Trade): PaymentCorrectionRequest[] {
  return (trade.paymentCorrections ?? []).filter((req) => !req.resolution);
}

export function activeCancellationRequest(trade: Trade): CancellationRequest | undefined {
  return trade.cancellations.find((req) => req.status === "requested" || req.status === "approved");
}

export function hasActiveCancellation(trade: Trade): boolean {
  return Boolean(activeCancellationRequest(trade));
}

export function canDirectCancelOrder(order: DemoOrder, trade: Trade): boolean {
  if (order.status === "completed" || order.status === "cancelled") return false;
  if (trade.fulfillment !== "pending") return false;
  if (hasActiveCancellation(trade)) return false;
  if (pendingCorrectionRequests(trade).length > 0) return false;
  if (trade.refunds.length > 0) return false;
  if (isExemptQuote(order, trade)) return true;
  const { payment } = paymentFacts(order, trade);
  return payment === "unpaid" && trade.payments.length === 0;
}

export function isActiveRefundStatus(status: RefundStatus): boolean {
  return (
    status === "review" || status === "approved" || status === "verification" || status === "failed"
  );
}

export function activeRefundRequest(trade: Trade): RefundRequest | undefined {
  return trade.refunds.find((req) => isActiveRefundStatus(req.status));
}

export function hasActiveRefund(trade: Trade): boolean {
  return Boolean(activeRefundRequest(trade));
}

export function activeRefundApproval(request: RefundRequest): RefundDecision | undefined {
  const latest = request.decisions.at(-1);
  if (latest?.decision === "approved" && latest.approvedCents !== null) {
    return latest;
  }
  return undefined;
}

export function isRefundExecutionSucceeded(execution: RefundExecution): boolean {
  return execution.result === "success" || execution.verification?.outcome === "success";
}

export function completedRefundedCents(trade: Trade): number {
  let sum = 0;
  for (const req of trade.refunds) {
    for (const exec of req.executions) {
      if (isRefundExecutionSucceeded(exec)) {
        sum += exec.cents;
      }
    }
  }
  return sum;
}

export function reservedRefundCents(trade: Trade): number {
  const active = activeRefundRequest(trade);
  if (!active) return 0;
  if (active.status === "review") return active.requestedCents;
  const approval = activeRefundApproval(active);
  return approval?.approvedCents ?? 0;
}

export function allowedRefundTypesForOrder(order: Pick<DemoOrder, "status">): RefundType[] {
  if (order.status === "cancelled") {
    return ["Full Cancellation Refund", "Partial Cancellation Refund", "Other"];
  }
  if (order.status === "completed") {
    return ["After-Sales Adjustment", "Other"];
  }
  return ["Item / Scope Reduction", "Other"];
}

export function isRefundTypeAllowedForOrder(
  order: Pick<DemoOrder, "status">,
  type: RefundType,
): boolean {
  return allowedRefundTypesForOrder(order).includes(type);
}

export function blockingActiveRefundForStatus(
  refunds: readonly Pick<RefundRequest, "type" | "status">[],
  nextStatus: OrderStatus,
): Pick<RefundRequest, "type" | "status"> | undefined {
  if (nextStatus !== "completed" && nextStatus !== "cancelled") return undefined;
  const active = refunds.find((entry) => isActiveRefundStatus(entry.status));
  if (!active) return undefined;
  return isRefundTypeAllowedForOrder({ status: nextStatus }, active.type) ? undefined : active;
}

export function activeRefundBlocksTransitionError(
  blocking: Pick<RefundRequest, "type" | "status">,
  target: "completed" | "cancelled",
): string {
  const actionLabel = target === "completed" ? "completing this order" : "completing cancellation";
  if (blocking.status === "verification") {
    return `Verify the pending ${blocking.type} refund execution before ${actionLabel}.`;
  }
  if (blocking.status === "review") {
    return `Approve and finish, or reject, the active ${blocking.type} refund before ${actionLabel}.`;
  }
  return `Complete execution, or revoke and reject, the active ${blocking.type} refund before ${actionLabel}.`;
}

export function maxRefundableCents(order: DemoOrder, trade: Trade): number {
  if (isExemptQuote(order, trade) || trade.paymentEvidence !== "verified") return 0;
  const { paidCents } = paymentFacts(order, trade);
  if (paidCents === null || paidCents <= 0) return 0;
  return Math.max(0, paidCents - completedRefundedCents(trade));
}

export function effectiveMaxRefundableCents(order: DemoOrder, trade: Trade): number {
  const rawMax = maxRefundableCents(order, trade);
  if (rawMax <= 0) return 0;
  if (order.status !== "cancelled" && order.status !== "completed") {
    return Math.max(0, rawMax - 1);
  }
  return rawMax;
}

export function availableRefundCents(order: DemoOrder, trade: Trade): number {
  return Math.max(0, maxRefundableCents(order, trade) - reservedRefundCents(trade));
}

export function netPaidCents(order: DemoOrder, trade: Trade): number | null {
  const { paidCents } = paymentFacts(order, trade);
  if (paidCents === null) return null;
  return paidCents - completedRefundedCents(trade);
}

export function refundSummaryState(order: DemoOrder, trade: Trade): RefundSummaryState {
  const refunded = completedRefundedCents(trade);
  if (refunded <= 0) return "none";
  const { paidCents } = paymentFacts(order, trade);
  if (paidCents !== null && refunded >= paidCents) return "refunded";
  return "partial";
}

export function tradeFor(order: DemoOrder, source: Trade["source"]): Trade {
  return {
    orderId: order.id,
    source,
    originalStatus: order.status,
    fulfillment: order.status === "paid" ? "unverified" : order.status,
    paymentEvidence: order.status === "pending" ? "verified" : "unverified",
    ...(source === "v1" ? { migratedStatus: order.status } : {}),
    quotes: [],
    payments: [],
    paymentCorrections: [],
    cancellations: [],
    refunds: [],
  };
}

export function computeBaselineCents(lines: QuoteLineSnapshot[]): number | null {
  let total = 0;
  for (const line of lines) {
    if (line.cents === null) return null;
    total += line.cents * line.quantity;
  }
  return total;
}

export function resolveQuoteMessage(state: {
  locked: boolean;
  ready: boolean;
  approvalDue: boolean;
  needsConfirm: boolean;
  baseline: number | null;
  subtotalCents: number;
}): string {
  if (state.locked) return "Price and services locked";
  if (!state.ready) {
    return state.approvalDue ? "Awaiting zero-price approval" : "Awaiting quote";
  }
  if (state.needsConfirm) return "Final confirmation required";
  if (state.baseline !== null && state.subtotalCents < state.baseline) {
    return "Lower price effective";
  }
  return "Price effective";
}

export function summary(order: DemoOrder, trade: Trade) {
  const latestRevision = trade.quotes.at(-1);
  const initialLines = trade.quotes[0]?.before ?? quoteLines(order);
  const baseline = computeBaselineCents(initialLines);
  const { subtotalCents, hasUnpricedQuote } = orderTotals(order);

  const isZeroTotal = !hasUnpricedQuote && subtotalCents === 0;
  const exempt = isExemptQuote(order, trade);
  const approvalDue = isZeroTotal && !exempt;
  const locked = Boolean(trade.lock) || order.status !== "pending";
  const needsConfirm = !locked && !hasUnpricedQuote && requiresCustomerConfirm(order, trade);
  const ready = !approvalDue && !hasUnpricedQuote;
  const message = resolveQuoteMessage({
    locked,
    ready,
    approvalDue,
    needsConfirm,
    baseline,
    subtotalCents,
  });

  const negotiated =
    latestRevision?.reasons
      .filter((reason) => reason.reason === "Negotiated Price")
      .map((reason) => reason.id) ?? [];

  return {
    version: trade.quotes.length,
    locked,
    baseline,
    approvalDue,
    needsConfirm,
    ready,
    exempt,
    message,
    negotiated,
  };
}

export {
  normalizeReferenceKey,
  validCancellations,
  validExceptionStart,
  validPaymentCorrections,
  validPayments,
  validQuotes,
  validRefunds,
} from "./tradeValidation";
