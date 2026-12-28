import type { DemoOrder } from "./demoDb";
import { MAX_MONEY_CENTS } from "./money";
import {
  isActiveRefundStatus,
  isExemptQuote,
  isRefundExecutionSucceeded,
  orderTotals,
  paymentFacts,
  quoteLines,
  REFUND_TYPES,
  requiresCustomerConfirm,
  type CancellationHalt,
  type CancellationRequest,
  type CancellationResolution,
  type Entry,
  type PaymentCorrectionDecision,
  type PaymentCorrectionRequest,
  type QuoteLineSnapshot,
  type Receipt,
  type RefundDecision,
  type RefundExecution,
  type RefundExecutionVerification,
  type RefundRequest,
  type RefundStatus,
  type Reversal,
  type Revision,
  type Trade,
} from "./trade";

const QUOTE_AUTHOR_ROLES = new Set(["admin", "support"]);
const CANCELLATION_REQUESTER_ROLES = new Set(["customer", "support", "admin"]);
const CANCELLATION_STATUSES = new Set([
  "requested",
  "approved",
  "completed",
  "rejected",
  "withdrawn",
]);
const REFUND_STATUSES = new Set<RefundStatus>([
  "review",
  "approved",
  "completed",
  "rejected",
  "verification",
  "failed",
]);
const REFUND_DECISION_KINDS = new Set(["approved", "rejected", "revoked"]);
const REFUND_EXECUTION_OUTCOMES = new Set(["success", "unknown", "failed"]);
const LOCK_SOURCES = new Set(["customer", "receipt", "simulated_paid"]);

export function normalizeReferenceKey(channel: string, reference?: string): string | null {
  const trimmedRef = reference?.trim() ?? "";
  if (!trimmedRef) return null;
  return `${channel.trim().toLowerCase()}\0${trimmedRef.toLowerCase()}`;
}

export function isValidEntry(entry: Entry | undefined | null): entry is Entry {
  if (!entry?.actor) return false;
  return (
    typeof entry.id === "string" &&
    Number.isFinite(Date.parse(entry.at)) &&
    typeof entry.actor.id === "string" &&
    typeof entry.actor.name === "string"
  );
}

function sameLineSnapshots(left: QuoteLineSnapshot[], right: QuoteLineSnapshot[]): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

export function isValidZeroApproval(revision: Revision): boolean {
  const { approval } = revision;
  if (!approval) return true;

  const isSelfApproval = revision.actor.id === approval.actor.id;
  const hasRequiredSelfNote = !approval.self || Boolean(approval.note.trim());
  const allLinesZero = revision.lines.every((line) => line.cents === 0);

  return (
    isValidEntry(approval) &&
    approval.actor.role === "admin" &&
    approval.self === isSelfApproval &&
    hasRequiredSelfNote &&
    Boolean(revision.zeroNote.trim()) &&
    allLinesZero
  );
}

export function isValidRevision(
  order: DemoOrder,
  revision: Revision,
  index: number,
  previousRevision?: Revision,
): boolean {
  if (!isValidEntry(revision)) return false;
  if (!QUOTE_AUTHOR_ROLES.has(revision.actor.role)) return false;
  if (revision.version !== index + 1) return false;
  if (revision.before.length !== order.order_items.length) return false;
  if (revision.lines.length !== revision.before.length) return false;
  if (index > 0 && (!previousRevision || !sameLineSnapshots(revision.before, previousRevision.lines))) {
    return false;
  }
  if (typeof revision.zeroNote !== "string") return false;

  let revisionTotalCents = 0;
  let beforeTotalCents = 0;
  const linesMatchOrder = revision.lines.every((line, lineIndex) => {
    const orderItem = order.order_items[lineIndex];
    const beforeLine = revision.before[lineIndex];
    const reasonEntry = revision.reasons?.[lineIndex];
    const validCents =
      line.cents === null ||
      (Number.isSafeInteger(line.cents) && line.cents >= 0 && line.cents <= MAX_MONEY_CENTS);
    const validBeforeCents =
      beforeLine.cents === null ||
      (Number.isSafeInteger(beforeLine.cents) &&
        beforeLine.cents >= 0 &&
        beforeLine.cents <= MAX_MONEY_CENTS);

    if (line.cents !== null) revisionTotalCents += line.cents * orderItem.quantity;
    if (beforeLine.cents !== null) beforeTotalCents += beforeLine.cents * orderItem.quantity;

    return (
      line.id === orderItem.id &&
      beforeLine.id === orderItem.id &&
      reasonEntry?.id === line.id &&
      validCents &&
      validBeforeCents
    );
  });

  if (
    !Number.isSafeInteger(revisionTotalCents) ||
    revisionTotalCents > MAX_MONEY_CENTS ||
    !Number.isSafeInteger(beforeTotalCents) ||
    beforeTotalCents > MAX_MONEY_CENTS
  ) {
    return false;
  }

  return linesMatchOrder && isValidZeroApproval(revision);
}

export function isValidLock(
  lock: Trade["lock"],
  currentVersion: number,
  orderUserId?: string,
): boolean {
  if (!lock) return true;
  if (!isValidEntry(lock) || lock.version !== currentVersion || !LOCK_SOURCES.has(lock.via)) {
    return false;
  }
  if (lock.via === "customer") {
    return (
      lock.actor.role === "customer" &&
      lock.receiptId === undefined &&
      (orderUserId === undefined || lock.actor.id === orderUserId)
    );
  }
  if (lock.via === "receipt") {
    return (
      QUOTE_AUTHOR_ROLES.has(lock.actor.role) &&
      typeof lock.receiptId === "string" &&
      lock.receiptId.length > 0
    );
  }
  return QUOTE_AUTHOR_ROLES.has(lock.actor.role) && lock.receiptId === undefined;
}

export function isValidReceiptEntry(
  order: DemoOrder,
  trade: Trade,
  entry: unknown,
): entry is Receipt {
  if (!entry || typeof entry !== "object") return false;
  const candidate = entry as Partial<Receipt>;
  if (candidate.kind !== "receipt") return false;
  if (!isValidEntry(candidate as Entry)) return false;
  if (!QUOTE_AUTHOR_ROLES.has((candidate as Entry).actor.role)) return false;
  if (candidate.orderId !== order.id) return false;
  if (candidate.quoteVersion !== trade.quotes.length) return false;
  if (
    typeof candidate.operationId !== "string" ||
    !candidate.operationId.trim() ||
    candidate.operationId !== candidate.operationId.trim()
  ) {
    return false;
  }
  if (
    typeof candidate.cents !== "number" ||
    !Number.isSafeInteger(candidate.cents) ||
    candidate.cents <= 0 ||
    candidate.cents > MAX_MONEY_CENTS
  ) {
    return false;
  }
  if (typeof candidate.channel !== "string" || !candidate.channel.trim()) return false;
  if (typeof candidate.receivedAt !== "string" || !Number.isFinite(Date.parse(candidate.receivedAt))) {
    return false;
  }
  if (
    candidate.reference !== undefined &&
    (typeof candidate.reference !== "string" || !candidate.reference.trim())
  ) {
    return false;
  }
  if (
    candidate.note !== undefined &&
    (typeof candidate.note !== "string" || !candidate.note.trim())
  ) {
    return false;
  }
  if (
    candidate.correctsReceiptId !== undefined &&
    (typeof candidate.correctsReceiptId !== "string" || !candidate.correctsReceiptId.trim())
  ) {
    return false;
  }
  return true;
}

export function isValidReversalEntry(
  order: DemoOrder,
  entry: unknown,
): entry is Reversal {
  if (!entry || typeof entry !== "object") return false;
  const candidate = entry as Partial<Reversal>;
  if (candidate.kind !== "reversal") return false;
  if (!isValidEntry(candidate as Entry)) return false;
  if ((candidate as Entry).actor.role !== "admin") return false;
  if (candidate.orderId !== order.id) return false;
  if (
    typeof candidate.operationId !== "string" ||
    !candidate.operationId.trim() ||
    candidate.operationId !== candidate.operationId.trim()
  ) {
    return false;
  }
  if (
    typeof candidate.cents !== "number" ||
    !Number.isSafeInteger(candidate.cents) ||
    candidate.cents <= 0 ||
    candidate.cents > MAX_MONEY_CENTS
  ) {
    return false;
  }
  if (typeof candidate.reverses !== "string" || !candidate.reverses.trim()) return false;
  if (typeof candidate.reason !== "string" || !candidate.reason.trim()) return false;
  if (
    candidate.requestId !== undefined &&
    (typeof candidate.requestId !== "string" || !candidate.requestId.trim())
  ) {
    return false;
  }
  return true;
}

function isValidCorrectionDecision(decision: unknown): decision is PaymentCorrectionDecision {
  if (!decision || typeof decision !== "object") return false;
  const candidate = decision as Partial<PaymentCorrectionDecision>;
  if (!isValidEntry(candidate as Entry)) return false;
  if ((candidate as Entry).actor.role !== "admin") return false;
  if (candidate.decision !== "approved" && candidate.decision !== "rejected") return false;
  if (
    typeof candidate.operationId !== "string" ||
    !candidate.operationId.trim() ||
    candidate.operationId !== candidate.operationId.trim()
  ) {
    return false;
  }
  if (typeof candidate.reason !== "string" || !candidate.reason.trim()) return false;
  if (candidate.decision === "approved") {
    return typeof candidate.reversalId === "string" && candidate.reversalId.trim().length > 0;
  }
  return candidate.reversalId === undefined;
}

export function validPayments(order: DemoOrder, trade: Trade): boolean {
  if (!Array.isArray(trade.payments)) return false;
  if (trade.payments.length === 0) {
    return trade.lock?.via !== "receipt";
  }

  if (trade.paymentEvidence !== "verified" || isExemptQuote(order, trade)) return false;

  const { subtotalCents, hasUnpricedQuote } = orderTotals(order);
  if (hasUnpricedQuote || subtotalCents <= 0) return false;

  if (!trade.lock || trade.lock.version !== trade.quotes.length) return false;
  if (requiresCustomerConfirm(order, trade)) {
    if (trade.lock.via !== "customer") return false;
  } else if (trade.lock.via !== "customer" && trade.lock.via !== "receipt") {
    return false;
  }

  const seenIds = new Set<string>();
  const seenOps = new Set<string>();
  const receiptsById = new Map<string, Receipt>();
  const reversedIds = new Set<string>();
  let runningCents = 0;

  for (const [index, entry] of trade.payments.entries()) {
    if (entry.kind === "receipt") {
      if (!isValidReceiptEntry(order, trade, entry)) return false;
      if (seenIds.has(entry.id) || seenOps.has(entry.operationId)) return false;
      seenIds.add(entry.id);
      seenOps.add(entry.operationId);
      receiptsById.set(entry.id, entry);

      if (index === 0 && trade.lock.via === "receipt" && trade.lock.receiptId !== entry.id) {
        return false;
      }

      runningCents += entry.cents;
      if (!Number.isSafeInteger(runningCents) || runningCents > subtotalCents) return false;
      continue;
    }

    if (entry.kind === "reversal") {
      if (index === 0) return false;
      if (!isValidReversalEntry(order, entry)) return false;
      if (seenIds.has(entry.id) || seenOps.has(entry.operationId)) return false;
      seenIds.add(entry.id);
      seenOps.add(entry.operationId);

      const target = receiptsById.get(entry.reverses);
      if (!target || reversedIds.has(target.id)) return false;
      if (entry.cents !== target.cents || entry.quoteVersion !== target.quoteVersion) return false;
      reversedIds.add(target.id);

      runningCents -= entry.cents;
      if (!Number.isSafeInteger(runningCents) || runningCents < 0) return false;
      continue;
    }

    return false;
  }

  // Only active (unreversed) receipts must have unique non-empty channel+reference within this order.
  const activeRefs = new Set<string>();
  for (const [id, receipt] of receiptsById) {
    if (reversedIds.has(id)) continue;
    const refKey = normalizeReferenceKey(receipt.channel, receipt.reference);
    if (refKey) {
      if (activeRefs.has(refKey)) return false;
      activeRefs.add(refKey);
    }
  }

  return true;
}

export function validPaymentCorrections(order: DemoOrder, trade: Trade): boolean {
  const corrections = trade.paymentCorrections;
  if (corrections === undefined) {
    return !trade.payments.some((entry) => entry.kind === "reversal" && entry.requestId !== undefined);
  }
  if (!Array.isArray(corrections)) return false;
  if (corrections.length > 0 && trade.paymentEvidence !== "verified") return false;

  const receiptsById = new Map<string, Receipt>();
  const reversalsById = new Map<string, Reversal>();
  const reversedIds = new Set<string>();
  for (const entry of trade.payments) {
    if (entry.kind === "receipt") receiptsById.set(entry.id, entry);
    else if (entry.kind === "reversal") {
      reversalsById.set(entry.id, entry);
      reversedIds.add(entry.reverses);
    }
  }

  const seenReqIds = new Set<string>();
  const seenReqOps = new Set<string>();
  const pendingReceiptIds = new Set<string>();
  const requestsById = new Map<string, PaymentCorrectionRequest>();

  for (const req of corrections) {
    if (!req || typeof req !== "object") return false;
    if (!isValidEntry(req)) return false;
    if (!QUOTE_AUTHOR_ROLES.has(req.actor.role)) return false;
    if (req.orderId !== order.id) return false;
    if (
      typeof req.operationId !== "string" ||
      !req.operationId.trim() ||
      req.operationId !== req.operationId.trim()
    ) {
      return false;
    }
    if (typeof req.reason !== "string" || !req.reason.trim()) return false;
    if (!receiptsById.has(req.receiptId)) return false;
    if (seenReqIds.has(req.id) || seenReqOps.has(req.operationId)) return false;
    seenReqIds.add(req.id);
    seenReqOps.add(req.operationId);
    requestsById.set(req.id, req);

    if (!req.resolution) {
      // Cancelled orders cannot carry unresolved payment corrections; reversed receipts cannot retain open requests.
      if (order.status === "cancelled") return false;
      if (reversedIds.has(req.receiptId) || pendingReceiptIds.has(req.receiptId)) return false;
      pendingReceiptIds.add(req.receiptId);
      continue;
    }

    if (!isValidCorrectionDecision(req.resolution)) return false;
    if (req.resolution.decision === "approved") {
      const reversal = req.resolution.reversalId
        ? reversalsById.get(req.resolution.reversalId)
        : undefined;
      if (
        !reversal ||
        reversal.reverses !== req.receiptId ||
        reversal.requestId !== req.id ||
        reversal.operationId !== req.resolution.operationId
      ) {
        return false;
      }
    }
  }

  // Every reversal citing a requestId must point to an approved correction for the same receipt.
  for (const reversal of reversalsById.values()) {
    if (!reversal.requestId) continue;
    const req = requestsById.get(reversal.requestId);
    if (
      !req ||
      req.receiptId !== reversal.reverses ||
      req.resolution?.decision !== "approved" ||
      req.resolution.reversalId !== reversal.id
    ) {
      return false;
    }
  }

  return true;
}

function isValidOperationId(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && value === value.trim();
}

function isValidCancellationHalt(halt: unknown): halt is CancellationHalt {
  if (!halt || typeof halt !== "object") return false;
  const candidate = halt as Partial<CancellationHalt>;
  return (
    isValidEntry(candidate as Entry) &&
    QUOTE_AUTHOR_ROLES.has((candidate as Entry).actor.role) &&
    isValidOperationId(candidate.operationId) &&
    typeof candidate.reason === "string" &&
    candidate.reason.trim().length > 0 &&
    typeof candidate.progressNote === "string" &&
    candidate.progressNote.trim().length > 0
  );
}

function isValidCancellationResolution(
  resolution: unknown,
  expectedDecision: CancellationResolution["decision"],
): resolution is CancellationResolution {
  if (!resolution || typeof resolution !== "object") return false;
  const candidate = resolution as Partial<CancellationResolution>;
  if (!isValidEntry(candidate as Entry)) return false;
  if (!isValidOperationId(candidate.operationId)) return false;
  if (candidate.decision !== expectedDecision) return false;
  if (typeof candidate.reason !== "string") return false;

  if (expectedDecision === "withdrawn") {
    return (candidate as Entry).actor.role === "customer";
  }
  return (
    QUOTE_AUTHOR_ROLES.has((candidate as Entry).actor.role) &&
    candidate.reason.trim().length > 0
  );
}

export function validCancellations(order: DemoOrder, trade: Trade): boolean {
  if (!Array.isArray(trade.cancellations)) return false;

  const seenIds = new Set<string>();
  const seenOps = new Set<string>();
  let activeCount = 0;
  let approvedHaltedCount = 0;
  let completedCount = 0;

  for (const req of trade.cancellations) {
    if (!req || typeof req !== "object") return false;
    const candidate = req as Partial<CancellationRequest>;
    if (!isValidEntry(candidate as Entry)) return false;
    if (!CANCELLATION_REQUESTER_ROLES.has((candidate as Entry).actor.role)) return false;
    if (candidate.orderId !== order.id) return false;
    if (!isValidOperationId(candidate.operationId)) return false;
    if (!candidate.status || !CANCELLATION_STATUSES.has(candidate.status)) return false;
    if (typeof candidate.reason !== "string" || !candidate.reason.trim()) return false;
    if (typeof candidate.requiresHalt !== "boolean") return false;

    if (seenIds.has(candidate.id as string) || seenOps.has(candidate.operationId)) return false;
    seenIds.add(candidate.id as string);
    seenOps.add(candidate.operationId);

    if (candidate.halt !== undefined) {
      if (!candidate.requiresHalt || !isValidCancellationHalt(candidate.halt)) return false;
      if (seenIds.has(candidate.halt.id) || seenOps.has(candidate.halt.operationId)) return false;
      seenIds.add(candidate.halt.id);
      seenOps.add(candidate.halt.operationId);
    }

    if (candidate.status === "requested") {
      if (candidate.halt !== undefined || candidate.resolution !== undefined) return false;
      activeCount++;
      continue;
    }

    if (candidate.status === "approved") {
      // Approved state represents a halted in-progress order awaiting final cancellation confirmation.
      if (!candidate.requiresHalt || !candidate.halt || candidate.resolution !== undefined) {
        return false;
      }
      activeCount++;
      approvedHaltedCount++;
      continue;
    }

    if (candidate.status === "withdrawn" || candidate.status === "rejected") {
      if (candidate.halt !== undefined) return false;
      if (!isValidCancellationResolution(candidate.resolution, candidate.status)) return false;
      if (
        seenIds.has(candidate.resolution.id) ||
        seenOps.has(candidate.resolution.operationId)
      ) {
        return false;
      }
      seenIds.add(candidate.resolution.id);
      seenOps.add(candidate.resolution.operationId);
      continue;
    }

    // status === "completed"
    if (candidate.requiresHalt && !candidate.halt) return false;
    if (!isValidCancellationResolution(candidate.resolution, "completed")) return false;
    if (
      seenIds.has(candidate.resolution.id) ||
      seenOps.has(candidate.resolution.operationId)
    ) {
      return false;
    }
    seenIds.add(candidate.resolution.id);
    seenOps.add(candidate.resolution.operationId);
    completedCount++;
  }

  if (activeCount > 1 || completedCount > 1) return false;
  if (completedCount > 0 && (activeCount > 0 || order.status !== "cancelled")) return false;
  if (activeCount > 0 && (order.status === "completed" || order.status === "cancelled")) {
    return false;
  }

  if (trade.fulfillment === "halted") {
    if (order.status !== "in_progress" || approvedHaltedCount !== 1) return false;
  } else if (approvedHaltedCount > 0) {
    return false;
  }

  // Non-exempt orders cancelled with verified payment activity (paid, partial, or reversed-to-zero) must have a completed cancellation request.
  const exempt = isExemptQuote(order, trade);
  const { payment } = paymentFacts(order, trade);
  if (
    order.status === "cancelled" &&
    !exempt &&
    (payment === "partial" || payment === "paid" || trade.payments.length > 0) &&
    completedCount !== 1
  ) {
    return false;
  }

  return true;
}

export function validExceptionStart(order: DemoOrder, trade: Trade): boolean {
  const ex = trade.exceptionStart;
  const { payment } = paymentFacts(order, trade);
  if (!ex) {
    return !(order.status === "in_progress" && payment === "partial");
  }

  if (!isValidEntry(ex) || ex.actor.role !== "admin") return false;
  if (typeof ex.reason !== "string" || !ex.reason.trim()) return false;
  if (
    typeof ex.operationId !== "string" ||
    !ex.operationId.trim() ||
    ex.operationId !== ex.operationId.trim()
  ) {
    return false;
  }
  if (trade.paymentEvidence !== "verified" || isExemptQuote(order, trade) || !trade.lock) {
    return false;
  }
  const cancelledAfterHalt =
    order.status === "cancelled" &&
    trade.cancellations.some((req) => req.status === "completed" && Boolean(req.halt));
  if (order.status !== "in_progress" && order.status !== "completed" && !cancelledAfterHalt) {
    return false;
  }
  if (ex.quoteVersion !== trade.quotes.length) return false;

  const { subtotalCents, hasUnpricedQuote } = orderTotals(order);
  if (hasUnpricedQuote || subtotalCents <= 0) return false;
  if (
    !Number.isSafeInteger(ex.paidCents) ||
    !Number.isSafeInteger(ex.remainingCents) ||
    ex.paidCents <= 0 ||
    ex.remainingCents <= 0 ||
    ex.paidCents + ex.remainingCents !== subtotalCents
  ) {
    return false;
  }
  return true;
}

export function validQuotes(order: DemoOrder, trade: Trade): boolean {
  if (!Array.isArray(trade.quotes)) return false;

  const allRevisionsValid = trade.quotes.every((revision, index) =>
    isValidRevision(order, revision, index, trade.quotes[index - 1]),
  );
  if (!allRevisionsValid) return false;

  const latestRevision = trade.quotes.at(-1);
  if (latestRevision && !sameLineSnapshots(latestRevision.lines, quoteLines(order))) {
    return false;
  }

  return isValidLock(trade.lock, trade.quotes.length, order.user_id);
}

function isValidRefundVerification(
  verification: unknown,
): verification is RefundExecutionVerification {
  if (!verification || typeof verification !== "object") return false;
  const candidate = verification as Partial<RefundExecutionVerification>;
  return (
    isValidEntry(candidate as Entry) &&
    QUOTE_AUTHOR_ROLES.has((candidate as Entry).actor.role) &&
    isValidOperationId(candidate.operationId) &&
    (candidate.outcome === "success" || candidate.outcome === "failed") &&
    typeof candidate.note === "string" &&
    candidate.note.trim().length > 0
  );
}

function isValidRefundDecision(
  decision: unknown,
  expectedVersion: number,
  requestedCents: number,
): decision is RefundDecision {
  if (!decision || typeof decision !== "object") return false;
  const candidate = decision as Partial<RefundDecision>;
  if (!isValidEntry(candidate as Entry)) return false;
  if ((candidate as Entry).actor.role !== "admin") return false;
  if (candidate.version !== expectedVersion) return false;
  if (!isValidOperationId(candidate.operationId)) return false;
  if (!candidate.decision || !REFUND_DECISION_KINDS.has(candidate.decision)) return false;
  if (typeof candidate.reason !== "string") return false;
  if (
    candidate.customerReconfirmed !== undefined &&
    typeof candidate.customerReconfirmed !== "boolean"
  ) {
    return false;
  }

  if (candidate.decision === "approved") {
    if (
      typeof candidate.approvedCents !== "number" ||
      !Number.isSafeInteger(candidate.approvedCents) ||
      candidate.approvedCents <= 0 ||
      candidate.approvedCents > MAX_MONEY_CENTS
    ) {
      return false;
    }
    if (candidate.approvedCents !== requestedCents && !candidate.reason.trim()) {
      return false;
    }
    return true;
  }

  return candidate.approvedCents === null && candidate.reason.trim().length > 0;
}

function isValidRefundExecution(
  orderId: string,
  requestId: string,
  exec: unknown,
  approvedByVersion: Map<number, RefundDecision>,
): exec is RefundExecution {
  if (!exec || typeof exec !== "object") return false;
  const candidate = exec as Partial<RefundExecution>;
  if (!isValidEntry(candidate as Entry)) return false;
  if (!QUOTE_AUTHOR_ROLES.has((candidate as Entry).actor.role)) return false;
  if (candidate.orderId !== orderId || candidate.requestId !== requestId) return false;
  if (!isValidOperationId(candidate.operationId)) return false;
  if (
    typeof candidate.approvalVersion !== "number" ||
    !Number.isInteger(candidate.approvalVersion)
  ) {
    return false;
  }
  const approval = approvedByVersion.get(candidate.approvalVersion);
  if (!approval || approval.approvedCents === null) return false;
  if (candidate.cents !== approval.approvedCents) return false;
  if (typeof candidate.channel !== "string" || !candidate.channel.trim()) return false;
  if (!candidate.result || !REFUND_EXECUTION_OUTCOMES.has(candidate.result)) return false;
  if (
    candidate.reference !== undefined &&
    (typeof candidate.reference !== "string" || !candidate.reference.trim())
  ) {
    return false;
  }
  if (
    candidate.note !== undefined &&
    (typeof candidate.note !== "string" || !candidate.note.trim())
  ) {
    return false;
  }
  if (candidate.result === "unknown") {
    if (candidate.verification !== undefined && !isValidRefundVerification(candidate.verification)) {
      return false;
    }
  } else if (candidate.verification !== undefined) {
    return false;
  }
  return true;
}

export function validRefunds(order: DemoOrder, trade: Trade): boolean {
  if (!Array.isArray(trade.refunds)) return false;
  if (trade.refunds.length === 0) return true;

  if (trade.paymentEvidence !== "verified" || isExemptQuote(order, trade)) return false;
  if (!trade.payments.some((entry) => entry.kind === "receipt")) return false;
  const { paidCents } = paymentFacts(order, trade);
  if (paidCents === null || paidCents < 0) return false;

  const seenIds = new Set<string>();
  const seenOps = new Set<string>();
  let activeCount = 0;
  let totalRefundedCents = 0;
  let activeReservedCents = 0;

  for (const rawReq of trade.refunds) {
    if (!rawReq || typeof rawReq !== "object") return false;
    const req = rawReq as Partial<RefundRequest>;
    if (!isValidEntry(req as Entry)) return false;
    if ((req as Entry).actor.role !== "support") return false;
    if (req.orderId !== order.id) return false;
    if (!isValidOperationId(req.operationId)) return false;
    if (typeof req.type !== "string" || !(REFUND_TYPES as readonly string[]).includes(req.type)) {
      return false;
    }
    if (
      order.status !== "cancelled" &&
      (req.type === "Full Cancellation Refund" || req.type === "Partial Cancellation Refund")
    ) {
      return false;
    }
    if (
      order.status !== "completed" &&
      order.status !== "cancelled" &&
      req.type === "After-Sales Adjustment"
    ) {
      return false;
    }
    if (
      typeof req.requestedCents !== "number" ||
      !Number.isSafeInteger(req.requestedCents) ||
      req.requestedCents <= 0 ||
      req.requestedCents > MAX_MONEY_CENTS
    ) {
      return false;
    }
    if (typeof req.reason !== "string" || !req.reason.trim()) return false;
    if (typeof req.agreement !== "string" || !req.agreement.trim()) return false;
    if (!req.status || !REFUND_STATUSES.has(req.status)) return false;
    if (!Array.isArray(req.decisions) || !Array.isArray(req.executions)) return false;

    const reqId = req.id as string;
    if (seenIds.has(reqId) || seenOps.has(req.operationId)) return false;
    seenIds.add(reqId);
    seenOps.add(req.operationId);

    const approvedByVersion = new Map<number, RefundDecision>();
    const revokedVersions = new Set<number>();
    let decisionState: "review" | "approved" | "rejected" = "review";
    let currentApprovalVersion: number | null = null;

    for (const [index, rawDecision] of req.decisions.entries()) {
      if (!isValidRefundDecision(rawDecision, index + 1, req.requestedCents)) return false;
      if (seenIds.has(rawDecision.id) || seenOps.has(rawDecision.operationId)) return false;
      seenIds.add(rawDecision.id);
      seenOps.add(rawDecision.operationId);

      if (rawDecision.decision === "approved") {
        if (decisionState !== "review") return false;
        decisionState = "approved";
        currentApprovalVersion = rawDecision.version;
        approvedByVersion.set(rawDecision.version, rawDecision);
      } else if (rawDecision.decision === "rejected") {
        if (decisionState !== "review") return false;
        decisionState = "rejected";
        currentApprovalVersion = null;
      } else {
        if (decisionState !== "approved" || currentApprovalVersion === null) return false;
        revokedVersions.add(currentApprovalVersion);
        decisionState = "review";
        currentApprovalVersion = null;
      }
    }

    let previousVersion = 0;
    let succeededCount = 0;
    let unresolvedUnknownCount = 0;
    let lastExecOnCurrent: RefundExecution | undefined;
    let succeededCentsOnReq = 0;

    for (const [execIndex, rawExec] of req.executions.entries()) {
      if (!isValidRefundExecution(order.id, reqId, rawExec, approvedByVersion)) return false;
      if (seenIds.has(rawExec.id) || seenOps.has(rawExec.operationId)) return false;
      seenIds.add(rawExec.id);
      seenOps.add(rawExec.operationId);

      if (rawExec.verification) {
        if (
          seenIds.has(rawExec.verification.id) ||
          seenOps.has(rawExec.verification.operationId)
        ) {
          return false;
        }
        seenIds.add(rawExec.verification.id);
        seenOps.add(rawExec.verification.operationId);
      }

      if (rawExec.approvalVersion < previousVersion) return false;
      previousVersion = rawExec.approvalVersion;

      const isSucceeded = isRefundExecutionSucceeded(rawExec);
      const isUnresolvedUnknown = rawExec.result === "unknown" && !rawExec.verification;

      if (revokedVersions.has(rawExec.approvalVersion) && (isSucceeded || isUnresolvedUnknown)) {
        return false;
      }

      // No further execution may follow a succeeded or unresolved unknown execution.
      if ((isSucceeded || isUnresolvedUnknown) && execIndex !== req.executions.length - 1) {
        return false;
      }

      if (isSucceeded) {
        succeededCount++;
        succeededCentsOnReq += rawExec.cents;
      }
      if (isUnresolvedUnknown) unresolvedUnknownCount++;

      if (currentApprovalVersion !== null && rawExec.approvalVersion === currentApprovalVersion) {
        lastExecOnCurrent = rawExec;
      }
    }

    if (succeededCount > 1 || unresolvedUnknownCount > 1) return false;

    const latestDecision = req.decisions.at(-1);
    if (req.status === "review") {
      if (decisionState !== "review" || succeededCount > 0 || unresolvedUnknownCount > 0) {
        return false;
      }
    } else if (req.status === "rejected") {
      if (decisionState !== "rejected" || succeededCount > 0 || unresolvedUnknownCount > 0) {
        return false;
      }
    } else if (req.status === "approved") {
      if (
        decisionState !== "approved" ||
        !latestDecision ||
        latestDecision.decision !== "approved" ||
        lastExecOnCurrent !== undefined ||
        succeededCount > 0 ||
        unresolvedUnknownCount > 0
      ) {
        return false;
      }
    } else if (req.status === "verification") {
      if (
        decisionState !== "approved" ||
        !lastExecOnCurrent ||
        lastExecOnCurrent.result !== "unknown" ||
        lastExecOnCurrent.verification !== undefined ||
        succeededCount > 0
      ) {
        return false;
      }
    } else if (req.status === "failed") {
      const lastConfirmedFailed =
        lastExecOnCurrent &&
        (lastExecOnCurrent.result === "failed" ||
          lastExecOnCurrent.verification?.outcome === "failed");
      if (
        decisionState !== "approved" ||
        !lastConfirmedFailed ||
        succeededCount > 0 ||
        unresolvedUnknownCount > 0
      ) {
        return false;
      }
    } else {
      // req.status === "completed"
      if (
        decisionState !== "approved" ||
        !lastExecOnCurrent ||
        !isRefundExecutionSucceeded(lastExecOnCurrent) ||
        succeededCount !== 1 ||
        unresolvedUnknownCount > 0
      ) {
        return false;
      }
    }

    if (isActiveRefundStatus(req.status)) {
      activeCount++;
      if (req.status === "review") {
        activeReservedCents += req.requestedCents;
      } else if (latestDecision?.decision === "approved" && latestDecision.approvedCents !== null) {
        activeReservedCents += latestDecision.approvedCents;
      }
    }

    totalRefundedCents += succeededCentsOnReq;
    if (!Number.isSafeInteger(totalRefundedCents) || totalRefundedCents > paidCents) {
      return false;
    }
  }

  if (activeCount > 1) return false;
  if (
    !Number.isSafeInteger(totalRefundedCents + activeReservedCents) ||
    totalRefundedCents + activeReservedCents > paidCents
  ) {
    return false;
  }
  if (
    order.status !== "cancelled" &&
    order.status !== "completed" &&
    totalRefundedCents + activeReservedCents > 0 &&
    totalRefundedCents + activeReservedCents >= paidCents
  ) {
    return false;
  }

  return true;
}
