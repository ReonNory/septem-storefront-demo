import type { CartItem } from "./cartStore";
import { ORDER_STATUS_LIST, type OrderStatus } from "./config";
import type { DemoOrder, DemoState, LegacyState } from "./demoDb";
import {
  isExemptQuote,
  normalizeReferenceKey,
  orderTotals,
  paymentFacts,
  type Audit,
  type CancellationRequest,
  type ExceptionStart,
  type PaymentCorrectionRequest,
  type PaymentState,
  type Receipt,
  type RefundRequest,
  type Reversal,
  type Trade,
  validCancellations,
  validExceptionStart,
  validPaymentCorrections,
  validPayments,
  validQuotes,
  validRefunds,
} from "./trade";

const LINE_TEXT_FIELDS = [
  "product_name",
  "product_image",
  "tier_name",
  "addon_name",
  "zone_name",
] as const;

const PROFILE_ROLES = new Set(["admin", "support", "customer", "booster"]);
const AUDIT_ACTOR_ROLES = new Set(["support", "customer", "admin"]);
const AUDIT_ACTIONS = new Set([
  "order.created",
  "order.updated",
  "role.changed",
  "quote.updated",
  "quote.approved",
  "quote.accepted",
  "payment.recorded",
  "payment.reversed",
  "payment.correction_requested",
  "payment.correction_rejected",
  "fulfillment.exception_started",
  "cancellation.requested",
  "cancellation.withdrawn",
  "cancellation.rejected",
  "cancellation.halted",
  "cancellation.completed",
  "refund.requested",
  "refund.approved",
  "refund.rejected",
  "refund.revoked",
  "refund.executed",
  "refund.verified",
]);
const TRADE_SOURCES = new Set(["sample", "checkout", "v1"]);

export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function validLine(line: unknown): boolean {
  if (!isPlainRecord(line)) return false;

  const validQuantity =
    typeof line.quantity === "number" &&
    Number.isInteger(line.quantity) &&
    line.quantity > 0 &&
    line.quantity <= 99;
  const validUnitPrice =
    typeof line.unit_price === "number" &&
    Number.isFinite(line.unit_price) &&
    line.unit_price >= 0;

  return (
    Number.isInteger(line.product_id) &&
    validQuantity &&
    validUnitPrice &&
    typeof line.is_quote === "boolean" &&
    LINE_TEXT_FIELDS.every((field) => typeof line[field] === "string")
  );
}

export function validGuestCartLines(value: unknown): value is CartItem[] {
  return Array.isArray(value) && value.every((item) => validLine(item) && typeof item.item_key === "string");
}

export function validOrder(order: DemoOrder | undefined | null): boolean {
  if (!order || !ORDER_STATUS_LIST.includes(order.status)) return false;

  const requiredStrings = [
    order.id,
    order.order_no,
    order.user_id,
    order.customer_email,
    order.character_name,
    order.discord_username,
    order.server_region,
    order.customer_note,
    order.staff_note,
  ];
  if (!requiredStrings.every((field) => typeof field === "string")) return false;
  if (typeof order.has_quote_items !== "boolean") return false;
  if (!Number.isFinite(order.subtotal) || order.subtotal < 0) return false;
  if (!Number.isFinite(Date.parse(order.created_at))) return false;
  if (!Array.isArray(order.order_items)) return false;

  const itemsValid = order.order_items.every(
    (item) =>
      validLine(item) &&
      typeof item.id === "string" &&
      typeof item.price_confirmed === "boolean",
  );
  if (!itemsValid) return false;

  const { subtotalCents, hasUnpricedQuote } = orderTotals(order);
  return (
    Number.isSafeInteger(subtotalCents) &&
    order.subtotal === subtotalCents / 100 &&
    order.has_quote_items === hasUnpricedQuote
  );
}

export function validAuditEntry(entry: Audit | undefined | null): boolean {
  if (!entry?.actor) return false;

  return (
    typeof entry.id === "string" &&
    typeof entry.actor.name === "string" &&
    typeof entry.actor.id === "string" &&
    AUDIT_ACTOR_ROLES.has(entry.actor.role) &&
    Number.isFinite(Date.parse(entry.at)) &&
    typeof entry.subjectId === "string" &&
    AUDIT_ACTIONS.has(entry.action) &&
    isPlainRecord(entry.after) &&
    (entry.before === null || isPlainRecord(entry.before)) &&
    typeof entry.reason === "string" &&
    typeof entry.internalNote === "string"
  );
}

export function isValidPaymentForOrder(
  orderStatus: OrderStatus,
  payment: PaymentState,
  exempt: boolean,
): boolean {
  if (exempt) return payment === "exempt";
  if (orderStatus === "pending") return payment === "unpaid" || payment === "partial";
  if (orderStatus === "in_progress") {
    return payment === "paid" || payment === "partial" || payment === "unverified";
  }
  if (orderStatus === "cancelled") {
    return (
      payment === "unpaid" ||
      payment === "partial" ||
      payment === "paid" ||
      payment === "unverified"
    );
  }
  return payment === "paid" || payment === "unverified";
}

function expectedFulfillment(order: DemoOrder, trade: Trade): Trade["fulfillment"] {
  if (order.status === "paid") {
    return trade.paymentEvidence === "verified" ? "pending" : "unverified";
  }
  if (
    order.status === "in_progress" &&
    trade.fulfillment === "halted" &&
    trade.cancellations.some((req) => req.status === "approved" && Boolean(req.halt))
  ) {
    return "halted";
  }
  return order.status;
}

export function validOrderLedger(order: DemoOrder, trade: Trade | undefined): boolean {
  if (!trade || "payment" in trade || !Array.isArray(trade.quotes)) return false;
  if (trade.migratedStatus !== undefined && !ORDER_STATUS_LIST.includes(trade.migratedStatus)) return false;
  if (trade.paymentEvidence !== "verified" && trade.paymentEvidence !== "unverified") return false;
  if (
    !validPayments(order, trade) ||
    !validPaymentCorrections(order, trade) ||
    !validCancellations(order, trade) ||
    !validRefunds(order, trade) ||
    !validExceptionStart(order, trade)
  ) {
    return false;
  }

  const exempt = isExemptQuote(order, trade);
  const validExemptFlow =
    !exempt ||
    (order.status !== "paid" &&
      (order.status === "pending" ||
        order.status === "cancelled" ||
        trade.lock?.via === "customer"));
  if (exempt && trade.paymentEvidence !== "verified") return false;
  if (trade.lock?.via === "simulated_paid" && trade.paymentEvidence !== "unverified") return false;
  const validPayment = isValidPaymentForOrder(order.status, paymentFacts(order, trade).payment, exempt);

  return (
    trade.orderId === order.id &&
    TRADE_SOURCES.has(trade.source) &&
    ORDER_STATUS_LIST.includes(trade.originalStatus) &&
    trade.fulfillment === expectedFulfillment(order, trade) &&
    validPayment &&
    validExemptFlow &&
    validQuotes(order, trade)
  );
}

function hasMatchingReceiptAudit(audit: Audit[], orderId: string, receipt: Receipt): boolean {
  return audit.some((event) => {
    if (event.action !== "payment.recorded") return false;
    if (event.orderId !== orderId || event.subjectId !== receipt.id) return false;
    const after = event.after as Record<string, unknown>;
    return (
      after.operationId === receipt.operationId &&
      after.cents === receipt.cents &&
      after.quoteVersion === receipt.quoteVersion &&
      after.channel === receipt.channel
    );
  });
}

function hasMatchingReversalAudit(audit: Audit[], orderId: string, reversal: Reversal): boolean {
  return audit.some((event) => {
    if (event.action !== "payment.reversed") return false;
    if (event.orderId !== orderId || event.subjectId !== reversal.id) return false;
    const after = event.after as Record<string, unknown>;
    return (
      after.operationId === reversal.operationId &&
      after.reverses === reversal.reverses &&
      after.cents === reversal.cents &&
      after.quoteVersion === reversal.quoteVersion
    );
  });
}

function hasMatchingCorrectionRequestAudit(
  audit: Audit[],
  orderId: string,
  req: PaymentCorrectionRequest,
): boolean {
  return audit.some((event) => {
    if (event.action !== "payment.correction_requested") return false;
    if (event.orderId !== orderId || event.subjectId !== req.id) return false;
    const after = event.after as Record<string, unknown>;
    return after.operationId === req.operationId && after.receiptId === req.receiptId;
  });
}

function hasMatchingCorrectionRejectAudit(
  audit: Audit[],
  orderId: string,
  req: PaymentCorrectionRequest,
): boolean {
  if (req.resolution?.decision !== "rejected") return false;
  const rejectOpId = req.resolution.operationId;
  return audit.some((event) => {
    if (event.action !== "payment.correction_rejected") return false;
    if (event.orderId !== orderId || event.subjectId !== req.id) return false;
    const after = event.after as Record<string, unknown>;
    return after.operationId === rejectOpId && after.receiptId === req.receiptId;
  });
}

function hasMatchingExceptionStartAudit(
  audit: Audit[],
  orderId: string,
  ex: ExceptionStart,
): boolean {
  return audit.some((event) => {
    if (event.action !== "fulfillment.exception_started") return false;
    if (event.orderId !== orderId || event.subjectId !== ex.id) return false;
    const after = event.after as Record<string, unknown>;
    return (
      after.operationId === ex.operationId &&
      after.quoteVersion === ex.quoteVersion &&
      after.paidCents === ex.paidCents &&
      after.remainingCents === ex.remainingCents
    );
  });
}

function hasMatchingCancellationAudit(
  audit: Audit[],
  orderId: string,
  reqId: string,
  action:
    | "cancellation.requested"
    | "cancellation.withdrawn"
    | "cancellation.rejected"
    | "cancellation.halted"
    | "cancellation.completed",
  operationId: string,
): boolean {
  return audit.some((event) => {
    if (event.action !== action) return false;
    if (event.orderId !== orderId || event.subjectId !== reqId) return false;
    const after = event.after as Record<string, unknown>;
    return after.operationId === operationId;
  });
}

function validateCancellationAudits(
  audit: Audit[],
  orderId: string,
  cancellations: CancellationRequest[],
  seenEntryIds: Set<string>,
  seenOperationIds: Set<string>,
): boolean {
  for (const req of cancellations) {
    if (seenEntryIds.has(req.id) || seenOperationIds.has(req.operationId)) return false;
    seenEntryIds.add(req.id);
    seenOperationIds.add(req.operationId);
    if (
      !hasMatchingCancellationAudit(
        audit,
        orderId,
        req.id,
        "cancellation.requested",
        req.operationId,
      )
    ) {
      return false;
    }

    if (req.halt) {
      if (seenEntryIds.has(req.halt.id) || seenOperationIds.has(req.halt.operationId)) {
        return false;
      }
      seenEntryIds.add(req.halt.id);
      seenOperationIds.add(req.halt.operationId);
      if (
        !hasMatchingCancellationAudit(
          audit,
          orderId,
          req.id,
          "cancellation.halted",
          req.halt.operationId,
        )
      ) {
        return false;
      }
    }

    if (req.resolution) {
      if (
        seenEntryIds.has(req.resolution.id) ||
        seenOperationIds.has(req.resolution.operationId)
      ) {
        return false;
      }
      seenEntryIds.add(req.resolution.id);
      seenOperationIds.add(req.resolution.operationId);
      const resolutionAction =
        req.resolution.decision === "completed"
          ? "cancellation.completed"
          : req.resolution.decision === "rejected"
            ? "cancellation.rejected"
            : "cancellation.withdrawn";
      if (
        !hasMatchingCancellationAudit(
          audit,
          orderId,
          req.id,
          resolutionAction,
          req.resolution.operationId,
        )
      ) {
        return false;
      }
    }
  }
  return true;
}

function hasMatchingRefundAudit(
  audit: Audit[],
  orderId: string,
  subjectId: string,
  action:
    | "refund.requested"
    | "refund.approved"
    | "refund.rejected"
    | "refund.revoked"
    | "refund.executed"
    | "refund.verified",
  operationId: string,
): boolean {
  return audit.some((event) => {
    if (event.action !== action) return false;
    if (event.orderId !== orderId || event.subjectId !== subjectId) return false;
    const after = event.after as Record<string, unknown>;
    return after.operationId === operationId;
  });
}

function validateRefundAudits(
  audit: Audit[],
  orderId: string,
  refunds: RefundRequest[],
  seenEntryIds: Set<string>,
  seenOperationIds: Set<string>,
): boolean {
  for (const req of refunds) {
    if (seenEntryIds.has(req.id) || seenOperationIds.has(req.operationId)) return false;
    seenEntryIds.add(req.id);
    seenOperationIds.add(req.operationId);
    if (!hasMatchingRefundAudit(audit, orderId, req.id, "refund.requested", req.operationId)) {
      return false;
    }

    for (const decision of req.decisions) {
      if (seenEntryIds.has(decision.id) || seenOperationIds.has(decision.operationId)) {
        return false;
      }
      seenEntryIds.add(decision.id);
      seenOperationIds.add(decision.operationId);
      const action =
        decision.decision === "approved"
          ? "refund.approved"
          : decision.decision === "rejected"
            ? "refund.rejected"
            : "refund.revoked";
      if (!hasMatchingRefundAudit(audit, orderId, req.id, action, decision.operationId)) {
        return false;
      }
    }

    for (const exec of req.executions) {
      if (seenEntryIds.has(exec.id) || seenOperationIds.has(exec.operationId)) return false;
      seenEntryIds.add(exec.id);
      seenOperationIds.add(exec.operationId);
      if (!hasMatchingRefundAudit(audit, orderId, exec.id, "refund.executed", exec.operationId)) {
        return false;
      }
      if (exec.verification) {
        if (
          seenEntryIds.has(exec.verification.id) ||
          seenOperationIds.has(exec.verification.operationId)
        ) {
          return false;
        }
        seenEntryIds.add(exec.verification.id);
        seenOperationIds.add(exec.verification.operationId);
        if (
          !hasMatchingRefundAudit(
            audit,
            orderId,
            exec.id,
            "refund.verified",
            exec.verification.operationId,
          )
        ) {
          return false;
        }
      }
    }
  }
  return true;
}

export function validLedger(db: DemoState): boolean {
  if (!Array.isArray(db.trades) || !Array.isArray(db.audit)) return false;
  if (!db.audit.every((entry) => validAuditEntry(entry))) return false;

  const tradesByOrderId = new Map(db.trades.map((trade) => [trade?.orderId, trade]));
  if (db.trades.length !== db.orders.length || tradesByOrderId.size !== db.orders.length) {
    return false;
  }

  if (new Set(db.orders.map((order) => order.id)).size !== db.orders.length) return false;
  if (!db.orders.every((order) => validOrderLedger(order, tradesByOrderId.get(order.id)))) {
    return false;
  }

  const allReceiptsById = new Map<string, Receipt>();
  const allReversedReceiptIds = new Set<string>();
  for (const trade of tradesByOrderId.values()) {
    for (const entry of trade.payments) {
      if (entry.kind === "receipt") allReceiptsById.set(entry.id, entry);
      else allReversedReceiptIds.add(entry.reverses);
    }
  }

  const seenEntryIds = new Set<string>();
  const seenOperationIds = new Set<string>();
  const seenActiveReferenceKeys = new Set<string>();

  for (const order of db.orders) {
    const trade = tradesByOrderId.get(order.id);
    if (!trade) return false;

    for (const entry of trade.payments) {
      if (seenEntryIds.has(entry.id) || seenOperationIds.has(entry.operationId)) return false;
      seenEntryIds.add(entry.id);
      seenOperationIds.add(entry.operationId);

      if (entry.kind === "receipt") {
        if (entry.correctsReceiptId !== undefined) {
          if (
            entry.correctsReceiptId === entry.id ||
            !allReceiptsById.has(entry.correctsReceiptId) ||
            !allReversedReceiptIds.has(entry.correctsReceiptId)
          ) {
            return false;
          }
        }
        if (!allReversedReceiptIds.has(entry.id)) {
          const refKey = normalizeReferenceKey(entry.channel, entry.reference);
          if (refKey) {
            if (seenActiveReferenceKeys.has(refKey)) return false;
            seenActiveReferenceKeys.add(refKey);
          }
        }
        if (!hasMatchingReceiptAudit(db.audit, order.id, entry)) return false;
      } else {
        if (!hasMatchingReversalAudit(db.audit, order.id, entry)) return false;
      }
    }

    for (const req of trade.paymentCorrections ?? []) {
      if (seenEntryIds.has(req.id) || seenOperationIds.has(req.operationId)) return false;
      seenEntryIds.add(req.id);
      seenOperationIds.add(req.operationId);
      if (!hasMatchingCorrectionRequestAudit(db.audit, order.id, req)) return false;

      if (req.resolution?.decision === "rejected") {
        if (seenOperationIds.has(req.resolution.operationId)) return false;
        seenOperationIds.add(req.resolution.operationId);
        if (!hasMatchingCorrectionRejectAudit(db.audit, order.id, req)) return false;
      }
    }

    if (trade.exceptionStart) {
      if (
        seenEntryIds.has(trade.exceptionStart.id) ||
        seenOperationIds.has(trade.exceptionStart.operationId)
      ) {
        return false;
      }
      seenEntryIds.add(trade.exceptionStart.id);
      seenOperationIds.add(trade.exceptionStart.operationId);
      if (!hasMatchingExceptionStartAudit(db.audit, order.id, trade.exceptionStart)) return false;
    }

    if (
      !validateCancellationAudits(
        db.audit,
        order.id,
        trade.cancellations,
        seenEntryIds,
        seenOperationIds,
      )
    ) {
      return false;
    }

    if (
      !validateRefundAudits(
        db.audit,
        order.id,
        trade.refunds,
        seenEntryIds,
        seenOperationIds,
      )
    ) {
      return false;
    }
  }

  return true;
}

export function validState(db: DemoState | LegacyState): boolean {
  if (typeof db !== "object" || db === null) return false;
  if (typeof db.simulatePriceChange !== "boolean") return false;
  if (!Array.isArray(db.profiles) || db.profiles.length === 0) return false;

  const profilesValid = db.profiles.every(
    (profile) =>
      Boolean(profile) &&
      typeof profile.id === "string" &&
      typeof profile.email === "string" &&
      typeof profile.display_name === "string" &&
      PROFILE_ROLES.has(profile.role),
  );
  if (!profilesValid) return false;

  const activeUserValid =
    db.activeUserId === null || db.profiles.some((profile) => profile.id === db.activeUserId);
  if (!activeUserValid) return false;

  const passwordsValid =
    isPlainRecord(db.passwords) &&
    db.profiles.every((profile) => typeof db.passwords[profile.email.toLowerCase()] === "string");
  if (!passwordsValid) return false;

  const favoritesValid =
    isPlainRecord(db.favorites) &&
    Object.values(db.favorites).every((ids) => Array.isArray(ids) && ids.every(Number.isInteger));
  if (!favoritesValid) return false;

  const cartsValid =
    isPlainRecord(db.carts) &&
    Object.values(db.carts).every(
      (rows) =>
        Array.isArray(rows) &&
        rows.every((row) => validLine(row) && typeof row.item_key === "string"),
    );
  if (!cartsValid) return false;

  return Array.isArray(db.orders) && db.orders.every((order) => validOrder(order));
}
