import {
  $storageNotice,
  hasExternalChanges,
  isAdminRole,
  isStaffRole,
  saveDemoDb,
  staleNotice,
  storageError,
  uuid,
  type DemoState,
} from "./demoDb";
import { validLedger } from "./demoValidation";
import {
  appendAudit,
  buildOrderView,
  createEntry,
  loadActiveProfile,
  type OrderRecord,
} from "./orderView";
import {
  completedRefundedCents,
  hasActiveCancellation,
  hasActiveRefund,
  isExemptQuote,
  normalizeReferenceKey,
  orderTotals,
  paymentFacts,
  pendingCorrectionRequests,
  requiresCustomerConfirm,
  reversedReceiptIds,
  type ExceptionStart,
  type PaymentCorrectionRequest,
  type Receipt,
  type Reversal,
} from "./trade";

const MAX_PAYMENT_CENTS = Math.floor(Number.MAX_SAFE_INTEGER / 2);

export interface RecordPaymentInput {
  orderId: string;
  quoteVersion: number;
  operationId: string;
  cents: number;
  channel: string;
  receivedAt?: string;
  reference?: string;
  note?: string;
  correctsReceiptId?: string;
}

export interface RecordPaymentResult {
  ok: boolean;
  replayed?: boolean;
  receipt?: Receipt;
  order?: OrderRecord;
  error?: string;
}

export interface RequestPaymentCorrectionInput {
  orderId: string;
  receiptId: string;
  operationId: string;
  reason: string;
}

export interface PaymentCorrectionResult {
  ok: boolean;
  replayed?: boolean;
  request?: PaymentCorrectionRequest;
  order?: OrderRecord;
  error?: string;
}

export interface RejectPaymentCorrectionInput {
  orderId: string;
  requestId: string;
  operationId: string;
  reason: string;
}

export interface ReversePaymentInput {
  orderId: string;
  receiptId: string;
  operationId: string;
  reason: string;
  requestId?: string;
}

export interface ReversePaymentResult {
  ok: boolean;
  replayed?: boolean;
  reversal?: Reversal;
  order?: OrderRecord;
  error?: string;
}

export interface StartOrderWithExceptionInput {
  orderId: string;
  quoteVersion: number;
  operationId: string;
  reason: string;
}

export interface StartOrderWithExceptionResult {
  ok: boolean;
  replayed?: boolean;
  exceptionStart?: ExceptionStart;
  order?: OrderRecord;
  error?: string;
}

export function createPaymentOperationId(): string {
  return `pay-op-${uuid()}`;
}

export function parsePaymentUsdToCents(raw: string): number | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(trimmed)) return null;

  const [wholePart, fracPart = ""] = trimmed.split(".");
  const whole = Number(wholePart);
  const frac = Number(fracPart.padEnd(2, "0"));
  if (!Number.isSafeInteger(whole)) return null;

  const cents = whole * 100 + frac;
  if (!Number.isSafeInteger(cents) || cents <= 0 || cents > MAX_PAYMENT_CENTS) return null;
  return cents;
}

type ExistingOperation =
  | { kind: "receipt"; entry: Receipt }
  | { kind: "reversal"; entry: Reversal }
  | { kind: "correction_request"; entry: PaymentCorrectionRequest }
  | { kind: "correction_rejected"; entry: PaymentCorrectionRequest }
  | { kind: "exception_start"; orderId: string; entry: ExceptionStart }
  | { kind: "cancellation" }
  | { kind: "refund" };

function findExistingOperation(db: DemoState, operationId: string): ExistingOperation | null {
  for (const trade of db.trades) {
    for (const entry of trade.payments) {
      if (entry.operationId === operationId) {
        return entry.kind === "receipt"
          ? { kind: "receipt", entry }
          : { kind: "reversal", entry };
      }
    }
    for (const req of trade.paymentCorrections ?? []) {
      if (req.operationId === operationId) {
        return { kind: "correction_request", entry: req };
      }
      if (req.resolution?.decision === "rejected" && req.resolution.operationId === operationId) {
        return { kind: "correction_rejected", entry: req };
      }
    }
    if (trade.exceptionStart?.operationId === operationId) {
      return { kind: "exception_start", orderId: trade.orderId, entry: trade.exceptionStart };
    }
    for (const req of trade.cancellations) {
      if (
        req.operationId === operationId ||
        req.halt?.operationId === operationId ||
        req.resolution?.operationId === operationId
      ) {
        return { kind: "cancellation" };
      }
    }
    for (const req of trade.refunds) {
      if (req.operationId === operationId) return { kind: "refund" };
      if (req.decisions.some((d) => d.operationId === operationId)) return { kind: "refund" };
      if (
        req.executions.some(
          (e) => e.operationId === operationId || e.verification?.operationId === operationId,
        )
      ) {
        return { kind: "refund" };
      }
    }
  }
  return null;
}

function collectReceiptIndex(db: DemoState) {
  const allReceiptsById = new Map<string, Receipt>();
  const allReversedIds = new Set<string>();
  for (const trade of db.trades) {
    for (const entry of trade.payments) {
      if (entry.kind === "receipt") allReceiptsById.set(entry.id, entry);
      else allReversedIds.add(entry.reverses);
    }
  }
  return { allReceiptsById, allReversedIds };
}

function matchesReceiptReplay(
  existing: Receipt,
  actorId: string,
  orderId: string,
  quoteVersion: number,
  cents: number,
  channel: string,
  reference: string | undefined,
  note: string | undefined,
  receivedAt: string | undefined,
  correctsReceiptId: string | undefined,
): boolean {
  if (existing.orderId !== orderId) return false;
  if (existing.actor.id !== actorId) return false;
  if (existing.quoteVersion !== quoteVersion) return false;
  if (existing.cents !== cents) return false;
  if (existing.channel !== channel) return false;
  if ((existing.reference ?? "") !== (reference ?? "")) return false;
  if ((existing.note ?? "") !== (note ?? "")) return false;
  if ((existing.correctsReceiptId ?? "") !== (correctsReceiptId ?? "")) return false;
  if (receivedAt !== undefined && existing.receivedAt !== receivedAt) return false;
  return true;
}

export function recordPayment(input: RecordPaymentInput): RecordPaymentResult {
  const { db, profile } = loadActiveProfile();
  if (!profile || !isStaffRole(profile.role)) {
    return { ok: false, error: "Staff permissions required to record payments." };
  }

  if (hasExternalChanges()) {
    $storageNotice.set(staleNotice);
    return { ok: false, error: staleNotice };
  }

  const operationId = typeof input.operationId === "string" ? input.operationId.trim() : "";
  if (!operationId) {
    return { ok: false, error: "Operation ID is required." };
  }

  if (
    typeof input.cents !== "number" ||
    !Number.isSafeInteger(input.cents) ||
    input.cents <= 0 ||
    input.cents > MAX_PAYMENT_CENTS
  ) {
    return { ok: false, error: "Payment amount must be a positive whole number of cents." };
  }

  const channel = typeof input.channel === "string" ? input.channel.trim() : "";
  if (!channel) {
    return { ok: false, error: "Select a simulated payment channel." };
  }

  if (!Number.isInteger(input.quoteVersion) || input.quoteVersion < 0) {
    return { ok: false, error: "Invalid quote version." };
  }

  let receivedAt: string | undefined;
  if (input.receivedAt !== undefined) {
    if (typeof input.receivedAt !== "string") {
      return { ok: false, error: "Invalid payment timestamp." };
    }
    const trimmedAt = input.receivedAt.trim();
    if (!trimmedAt || !Number.isFinite(Date.parse(trimmedAt))) {
      return { ok: false, error: "Invalid payment timestamp." };
    }
    receivedAt = trimmedAt;
  }

  if (input.reference !== undefined && typeof input.reference !== "string") {
    return { ok: false, error: "Invalid external reference." };
  }
  if (input.note !== undefined && typeof input.note !== "string") {
    return { ok: false, error: "Invalid internal note." };
  }
  if (input.correctsReceiptId !== undefined && typeof input.correctsReceiptId !== "string") {
    return { ok: false, error: "Invalid corrected receipt reference." };
  }

  const reference = input.reference?.trim() || undefined;
  const note = input.note?.trim() || undefined;
  const correctsReceiptId = input.correctsReceiptId?.trim() || undefined;

  const order = db.orders.find((item) => item.id === input.orderId);
  const trade = db.trades.find((item) => item.orderId === input.orderId);
  if (!order || !trade) {
    return { ok: false, error: "Order not found." };
  }

  // Idempotency lookup runs before balance checks so retries after full payment still succeed.
  const existingOp = findExistingOperation(db, operationId);
  if (existingOp) {
    if (
      existingOp.kind === "receipt" &&
      matchesReceiptReplay(
        existingOp.entry,
        profile.id,
        order.id,
        input.quoteVersion,
        input.cents,
        channel,
        reference,
        note,
        receivedAt,
        correctsReceiptId,
      )
    ) {
      return {
        ok: true,
        replayed: true,
        receipt: existingOp.entry,
        order: buildOrderView(db, order, true),
      };
    }
    return { ok: false, error: "Operation ID was already used with different payment details." };
  }

  if (order.status === "completed" || order.status === "cancelled") {
    return { ok: false, error: "Closed orders cannot accept new payments." };
  }

  if (hasActiveCancellation(trade)) {
    return {
      ok: false,
      error: "Payments are paused while a cancellation request is pending.",
    };
  }

  if (trade.paymentEvidence !== "verified") {
    return {
      ok: false,
      error: "Historical unverified payment order requires verification before recording receipts.",
    };
  }

  if (trade.quotes.length !== input.quoteVersion) {
    return { ok: false, error: "Quote version is outdated. Refresh the order before recording." };
  }

  const { subtotalCents, hasUnpricedQuote } = orderTotals(order);
  if (hasUnpricedQuote) {
    return { ok: false, error: "Complete all TBD quote items before recording payment." };
  }
  if (subtotalCents === 0 || isExemptQuote(order, trade)) {
    return { ok: false, error: "Zero-price or exempt orders cannot record payments." };
  }

  if (requiresCustomerConfirm(order, trade) && trade.lock?.via !== "customer") {
    return { ok: false, error: "Customer must confirm the current quote before payment." };
  }

  const beforeFacts = paymentFacts(order, trade);
  const paidBefore = beforeFacts.paidCents ?? 0;
  const remainingBefore = subtotalCents - paidBefore;
  if (remainingBefore <= 0) {
    return { ok: false, error: "Order is already paid in full." };
  }
  if (input.cents > remainingBefore) {
    return { ok: false, error: "Payment exceeds the remaining balance." };
  }

  const { allReceiptsById, allReversedIds } = collectReceiptIndex(db);
  if (correctsReceiptId !== undefined) {
    if (!allReceiptsById.has(correctsReceiptId) || !allReversedIds.has(correctsReceiptId)) {
      return { ok: false, error: "Correction link must reference an already reversed receipt." };
    }
  }

  const refKey = normalizeReferenceKey(channel, reference);
  if (refKey) {
    let matchedReversedReceiptId: string | null = null;
    for (const receipt of allReceiptsById.values()) {
      if (normalizeReferenceKey(receipt.channel, receipt.reference) !== refKey) continue;
      if (!allReversedIds.has(receipt.id)) {
        return {
          ok: false,
          error:
            "A receipt with the same channel and external reference already exists. Verify before recording.",
        };
      }
      matchedReversedReceiptId = receipt.id;
    }

    if (matchedReversedReceiptId && !correctsReceiptId) {
      return {
        ok: false,
        error:
          "This channel and external reference belong to a reversed receipt. Link the reversed receipt before re-recording.",
      };
    }
    if (matchedReversedReceiptId && correctsReceiptId) {
      const linked = allReceiptsById.get(correctsReceiptId);
      if (!linked || normalizeReferenceKey(linked.channel, linked.reference) !== refKey) {
        return {
          ok: false,
          error: "Linked reversed receipt does not match the reused channel and external reference.",
        };
      }
    }
  }

  const entry = createEntry(profile);
  const receipt: Receipt = {
    ...entry,
    kind: "receipt",
    orderId: order.id,
    quoteVersion: trade.quotes.length,
    operationId,
    cents: input.cents,
    channel,
    receivedAt: receivedAt ?? entry.at,
    ...(reference ? { reference } : {}),
    ...(note ? { note } : {}),
    ...(correctsReceiptId ? { correctsReceiptId } : {}),
  };

  const beforeStatus = order.status;
  const beforeLocked = Boolean(trade.lock);

  trade.payments.push(receipt);
  if (!trade.lock) {
    trade.lock = {
      ...createEntry(profile),
      version: trade.quotes.length,
      via: "receipt",
      receiptId: receipt.id,
    };
  }

  const afterFacts = paymentFacts(order, trade);
  if (afterFacts.payment === "paid" && trade.fulfillment === "pending") {
    order.status = "paid";
  }

  appendAudit(db, profile, {
    action: "payment.recorded",
    orderId: order.id,
    subjectId: receipt.id,
    before: {
      status: beforeStatus,
      payment: beforeFacts.payment,
      paidCents: beforeFacts.paidCents,
      locked: beforeLocked,
    },
    after: {
      status: order.status,
      payment: afterFacts.payment,
      paidCents: afterFacts.paidCents,
      remainingCents: subtotalCents - (afterFacts.paidCents ?? 0),
      quoteVersion: receipt.quoteVersion,
      operationId: receipt.operationId,
      cents: receipt.cents,
      channel: receipt.channel,
      reference: receipt.reference ?? "",
      ...(receipt.correctsReceiptId ? { correctsReceiptId: receipt.correctsReceiptId } : {}),
      lock: trade.lock,
    },
    reason: "",
    internalNote: receipt.note ?? "",
  });

  order.updated_at = entry.at;
  if (!validLedger(db)) {
    return { ok: false, error: "Invalid payment ledger state. Changes were not saved." };
  }
  if (!saveDemoDb(db)) {
    return { ok: false, error: storageError() };
  }

  return {
    ok: true,
    replayed: false,
    receipt,
    order: buildOrderView(db, order, true),
  };
}

export function requestPaymentCorrection(
  input: RequestPaymentCorrectionInput,
): PaymentCorrectionResult {
  const { db, profile } = loadActiveProfile();
  if (!profile || !isStaffRole(profile.role)) {
    return { ok: false, error: "Staff permissions required to request a payment correction." };
  }

  if (hasExternalChanges()) {
    $storageNotice.set(staleNotice);
    return { ok: false, error: staleNotice };
  }

  const operationId = typeof input.operationId === "string" ? input.operationId.trim() : "";
  const receiptId = typeof input.receiptId === "string" ? input.receiptId.trim() : "";
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (!operationId || !receiptId || !reason) {
    return { ok: false, error: "Operation ID, target receipt, and a reason are required." };
  }

  const order = db.orders.find((item) => item.id === input.orderId);
  const trade = db.trades.find((item) => item.orderId === input.orderId);
  if (!order || !trade) {
    return { ok: false, error: "Order not found." };
  }

  const existingOp = findExistingOperation(db, operationId);
  if (existingOp) {
    if (
      existingOp.kind === "correction_request" &&
      existingOp.entry.orderId === order.id &&
      existingOp.entry.actor.id === profile.id &&
      existingOp.entry.receiptId === receiptId &&
      existingOp.entry.reason === reason
    ) {
      return {
        ok: true,
        replayed: true,
        request: existingOp.entry,
        order: buildOrderView(db, order, true),
      };
    }
    return { ok: false, error: "Operation ID was already used with different details." };
  }

  if (
    trade.fulfillment !== "pending" ||
    order.status === "in_progress" ||
    order.status === "completed" ||
    order.status === "cancelled"
  ) {
    return { ok: false, error: "Payment corrections are only allowed before fulfillment starts." };
  }

  if (hasActiveCancellation(trade)) {
    return {
      ok: false,
      error: "Payment corrections are paused while a cancellation request is pending.",
    };
  }

  if (hasActiveRefund(trade)) {
    return {
      ok: false,
      error: "Payment corrections are paused while a refund request is active.",
    };
  }

  if (trade.paymentEvidence !== "verified") {
    return { ok: false, error: "Historical unverified orders cannot use receipt corrections." };
  }

  const target = trade.payments.find((entry) => entry.id === receiptId);
  if (target?.kind !== "receipt") {
    return { ok: false, error: "Target receipt was not found on this order." };
  }

  if (reversedReceiptIds(trade).has(target.id)) {
    return { ok: false, error: "This receipt has already been reversed." };
  }

  const corrections = trade.paymentCorrections ?? [];
  if (corrections.some((req) => req.receiptId === target.id && !req.resolution)) {
    return { ok: false, error: "A pending correction request already exists for this receipt." };
  }

  const request: PaymentCorrectionRequest = {
    ...createEntry(profile),
    orderId: order.id,
    receiptId: target.id,
    operationId,
    reason,
  };
  trade.paymentCorrections = [...corrections, request];

  appendAudit(db, profile, {
    action: "payment.correction_requested",
    orderId: order.id,
    subjectId: request.id,
    before: { receiptId: target.id, pendingCorrection: false },
    after: {
      receiptId: target.id,
      operationId,
      cents: target.cents,
      pendingCorrection: true,
    },
    reason,
    internalNote: "",
  });

  order.updated_at = request.at;
  if (!validLedger(db)) {
    return { ok: false, error: "Invalid payment ledger state. Changes were not saved." };
  }
  if (!saveDemoDb(db)) {
    return { ok: false, error: storageError() };
  }

  return {
    ok: true,
    replayed: false,
    request,
    order: buildOrderView(db, order, true),
  };
}

export function rejectPaymentCorrection(
  input: RejectPaymentCorrectionInput,
): PaymentCorrectionResult {
  const { db, profile } = loadActiveProfile();
  if (!profile || !isAdminRole(profile.role)) {
    return { ok: false, error: "Admin permissions required to reject a payment correction." };
  }

  if (hasExternalChanges()) {
    $storageNotice.set(staleNotice);
    return { ok: false, error: staleNotice };
  }

  const operationId = typeof input.operationId === "string" ? input.operationId.trim() : "";
  const requestId = typeof input.requestId === "string" ? input.requestId.trim() : "";
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (!operationId || !requestId || !reason) {
    return { ok: false, error: "Operation ID, request ID, and rejection reason are required." };
  }

  const order = db.orders.find((item) => item.id === input.orderId);
  const trade = db.trades.find((item) => item.orderId === input.orderId);
  if (!order || !trade) {
    return { ok: false, error: "Order not found." };
  }

  const existingOp = findExistingOperation(db, operationId);
  if (existingOp) {
    if (
      existingOp.kind === "correction_rejected" &&
      existingOp.entry.orderId === order.id &&
      existingOp.entry.id === requestId &&
      existingOp.entry.resolution?.actor.id === profile.id &&
      existingOp.entry.resolution.reason === reason
    ) {
      return {
        ok: true,
        replayed: true,
        request: existingOp.entry,
        order: buildOrderView(db, order, true),
      };
    }
    return { ok: false, error: "Operation ID was already used with different details." };
  }

  if (hasActiveCancellation(trade)) {
    return {
      ok: false,
      error: "Payment correction decisions are paused while a cancellation request is pending.",
    };
  }

  const request = (trade.paymentCorrections ?? []).find((req) => req.id === requestId);
  if (!request) {
    return { ok: false, error: "Correction request not found on this order." };
  }
  if (request.resolution) {
    return { ok: false, error: "Correction request has already been resolved." };
  }

  const decisionEntry = createEntry(profile);
  request.resolution = {
    ...decisionEntry,
    decision: "rejected",
    operationId,
    reason,
  };

  appendAudit(db, profile, {
    action: "payment.correction_rejected",
    orderId: order.id,
    subjectId: request.id,
    before: { receiptId: request.receiptId, decision: "pending" },
    after: {
      receiptId: request.receiptId,
      operationId,
      decision: "rejected",
    },
    reason,
    internalNote: request.reason,
  });

  order.updated_at = decisionEntry.at;
  if (!validLedger(db)) {
    return { ok: false, error: "Invalid payment ledger state. Changes were not saved." };
  }
  if (!saveDemoDb(db)) {
    return { ok: false, error: storageError() };
  }

  return {
    ok: true,
    replayed: false,
    request,
    order: buildOrderView(db, order, true),
  };
}

export function reversePayment(input: ReversePaymentInput): ReversePaymentResult {
  const { db, profile } = loadActiveProfile();
  if (!profile || !isAdminRole(profile.role)) {
    return { ok: false, error: "Admin permissions required to reverse a payment." };
  }

  if (hasExternalChanges()) {
    $storageNotice.set(staleNotice);
    return { ok: false, error: staleNotice };
  }

  const operationId = typeof input.operationId === "string" ? input.operationId.trim() : "";
  const receiptId = typeof input.receiptId === "string" ? input.receiptId.trim() : "";
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  const requestId =
    typeof input.requestId === "string" ? input.requestId.trim() || undefined : undefined;

  if (!operationId || !receiptId || !reason) {
    return { ok: false, error: "Operation ID, target receipt, and a reason are required." };
  }
  if (input.requestId !== undefined && typeof input.requestId !== "string") {
    return { ok: false, error: "Invalid correction request ID." };
  }

  const order = db.orders.find((item) => item.id === input.orderId);
  const trade = db.trades.find((item) => item.orderId === input.orderId);
  if (!order || !trade) {
    return { ok: false, error: "Order not found." };
  }

  const existingOp = findExistingOperation(db, operationId);
  if (existingOp) {
    if (
      existingOp.kind === "reversal" &&
      existingOp.entry.orderId === order.id &&
      existingOp.entry.actor.id === profile.id &&
      existingOp.entry.reverses === receiptId &&
      existingOp.entry.reason === reason &&
      (requestId === undefined || existingOp.entry.requestId === requestId)
    ) {
      return {
        ok: true,
        replayed: true,
        reversal: existingOp.entry,
        order: buildOrderView(db, order, true),
      };
    }
    return { ok: false, error: "Operation ID was already used with different details." };
  }

  // Re-check fulfillment state at execution time; no reversals after service starts.
  if (
    trade.fulfillment !== "pending" ||
    order.status === "in_progress" ||
    order.status === "completed" ||
    order.status === "cancelled"
  ) {
    return { ok: false, error: "Payments can only be reversed before fulfillment starts." };
  }

  if (hasActiveCancellation(trade)) {
    return {
      ok: false,
      error: "Reversals are paused while a cancellation request is pending.",
    };
  }

  if (hasActiveRefund(trade)) {
    return {
      ok: false,
      error: "Reversals are paused while a refund request is active.",
    };
  }

  if (trade.paymentEvidence !== "verified") {
    return { ok: false, error: "Historical unverified orders cannot reverse receipts." };
  }

  const target = trade.payments.find((entry) => entry.id === receiptId);
  if (target?.kind !== "receipt") {
    return { ok: false, error: "Target receipt was not found on this order." };
  }

  if (reversedReceiptIds(trade).has(target.id)) {
    return { ok: false, error: "This receipt has already been reversed." };
  }

  const openRequest = (trade.paymentCorrections ?? []).find(
    (req) => req.receiptId === target.id && !req.resolution,
  );
  if (requestId !== undefined) {
    if (!openRequest || openRequest.id !== requestId) {
      return { ok: false, error: "Matching pending correction request not found." };
    }
  }

  const beforeFacts = paymentFacts(order, trade);
  const refundedSoFar = completedRefundedCents(trade);
  if ((beforeFacts.paidCents ?? 0) - target.cents < refundedSoFar) {
    return {
      ok: false,
      error: "Cannot reverse this receipt because funds have already been refunded.",
    };
  }
  const beforeStatus = order.status;
  const entry = createEntry(profile);

  const reversal: Reversal = {
    ...entry,
    kind: "reversal",
    orderId: order.id,
    quoteVersion: target.quoteVersion,
    operationId,
    cents: target.cents,
    reverses: target.id,
    reason,
    ...(openRequest ? { requestId: openRequest.id } : {}),
  };

  trade.payments.push(reversal);
  if (openRequest) {
    openRequest.resolution = {
      ...entry,
      decision: "approved",
      operationId,
      reason,
      reversalId: reversal.id,
    };
  }

  const afterFacts = paymentFacts(order, trade);
  const { subtotalCents } = orderTotals(order);
  if (order.status === "paid" && afterFacts.payment !== "paid" && trade.fulfillment === "pending") {
    order.status = "pending";
  }

  appendAudit(db, profile, {
    action: "payment.reversed",
    orderId: order.id,
    subjectId: reversal.id,
    before: {
      status: beforeStatus,
      payment: beforeFacts.payment,
      paidCents: beforeFacts.paidCents,
      locked: Boolean(trade.lock),
    },
    after: {
      status: order.status,
      payment: afterFacts.payment,
      paidCents: afterFacts.paidCents,
      remainingCents: subtotalCents - (afterFacts.paidCents ?? 0),
      quoteVersion: reversal.quoteVersion,
      operationId: reversal.operationId,
      reverses: reversal.reverses,
      cents: reversal.cents,
      ...(reversal.requestId ? { requestId: reversal.requestId } : {}),
      lock: trade.lock,
    },
    reason,
    internalNote: openRequest ? openRequest.reason : "",
  });

  order.updated_at = entry.at;
  if (!validLedger(db)) {
    return { ok: false, error: "Invalid payment ledger state. Changes were not saved." };
  }
  if (!saveDemoDb(db)) {
    return { ok: false, error: storageError() };
  }

  return {
    ok: true,
    replayed: false,
    reversal,
    order: buildOrderView(db, order, true),
  };
}

export function startOrderWithException(
  input: StartOrderWithExceptionInput,
): StartOrderWithExceptionResult {
  const { db, profile } = loadActiveProfile();
  if (!profile || !isAdminRole(profile.role)) {
    return { ok: false, error: "Admin permissions required to approve an exception start." };
  }

  if (hasExternalChanges()) {
    $storageNotice.set(staleNotice);
    return { ok: false, error: staleNotice };
  }

  const operationId = typeof input.operationId === "string" ? input.operationId.trim() : "";
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (!operationId || !reason) {
    return { ok: false, error: "Operation ID and a non-empty exception reason are required." };
  }
  if (!Number.isInteger(input.quoteVersion) || input.quoteVersion < 0) {
    return { ok: false, error: "Invalid quote version." };
  }

  const order = db.orders.find((item) => item.id === input.orderId);
  const trade = db.trades.find((item) => item.orderId === input.orderId);
  if (!order || !trade) {
    return { ok: false, error: "Order not found." };
  }

  const existingOp = findExistingOperation(db, operationId);
  if (existingOp) {
    if (
      existingOp.kind === "exception_start" &&
      existingOp.orderId === order.id &&
      existingOp.entry.actor.id === profile.id &&
      existingOp.entry.quoteVersion === input.quoteVersion &&
      existingOp.entry.reason === reason
    ) {
      return {
        ok: true,
        replayed: true,
        exceptionStart: existingOp.entry,
        order: buildOrderView(db, order, true),
      };
    }
    return { ok: false, error: "Operation ID was already used with different details." };
  }

  if (order.status !== "pending" || trade.fulfillment !== "pending") {
    return { ok: false, error: "Only pending orders can use an exception start." };
  }
  if (hasActiveCancellation(trade)) {
    return {
      ok: false,
      error: "Resolve the active cancellation request before starting fulfillment.",
    };
  }
  if (trade.paymentEvidence !== "verified") {
    return { ok: false, error: "Historical unverified orders cannot use an exception start." };
  }
  if (trade.quotes.length !== input.quoteVersion) {
    return { ok: false, error: "Quote version is outdated. Refresh the order before starting." };
  }
  if (pendingCorrectionRequests(trade).length > 0) {
    return { ok: false, error: "Resolve pending payment corrections before starting fulfillment." };
  }

  const { subtotalCents, hasUnpricedQuote } = orderTotals(order);
  if (hasUnpricedQuote || subtotalCents <= 0 || isExemptQuote(order, trade)) {
    return { ok: false, error: "Exception start applies only to priced orders with a partial payment." };
  }
  if (!trade.lock || (requiresCustomerConfirm(order, trade) && trade.lock.via !== "customer")) {
    return { ok: false, error: "Quote confirmation and lock are required before exception start." };
  }

  const facts = paymentFacts(order, trade);
  if (facts.payment !== "partial" || facts.paidCents === null || facts.paidCents <= 0) {
    return {
      ok: false,
      error: "Exception start requires a verified partial payment greater than $0 and below the total.",
    };
  }

  const remainingCents = subtotalCents - facts.paidCents;
  const entry = createEntry(profile);
  const exceptionStart: ExceptionStart = {
    ...entry,
    quoteVersion: trade.quotes.length,
    paidCents: facts.paidCents,
    remainingCents,
    reason,
    operationId,
  };

  trade.exceptionStart = exceptionStart;
  order.status = "in_progress";
  trade.fulfillment = "in_progress";

  appendAudit(db, profile, {
    action: "fulfillment.exception_started",
    orderId: order.id,
    subjectId: exceptionStart.id,
    before: {
      status: "pending",
      fulfillment: "pending",
      payment: facts.payment,
      paidCents: facts.paidCents,
      remainingCents,
    },
    after: {
      status: "in_progress",
      fulfillment: "in_progress",
      payment: facts.payment,
      paidCents: facts.paidCents,
      remainingCents,
      quoteVersion: exceptionStart.quoteVersion,
      operationId: exceptionStart.operationId,
      lock: trade.lock,
    },
    reason,
    internalNote: "",
  });

  order.updated_at = entry.at;
  if (!validLedger(db)) {
    return { ok: false, error: "Invalid payment ledger state. Changes were not saved." };
  }
  if (!saveDemoDb(db)) {
    return { ok: false, error: storageError() };
  }

  return {
    ok: true,
    replayed: false,
    exceptionStart,
    order: buildOrderView(db, order, true),
  };
}
