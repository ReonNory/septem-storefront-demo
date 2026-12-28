import type { CartItem } from "./cartStore";
import { ORDER_STATUS_LIST, type OrderStatus } from "./config";
import type {
  DemoCheckoutRequest,
  DemoOrder,
  DemoOrderItem,
  DemoState,
  LegacyState,
} from "./demoDb";
import { MAX_MONEY_CENTS } from "./money";
import {
  isExemptQuote,
  normalizeReferenceKey,
  orderTotals,
  paymentFacts,
  quoteLines,
  type Audit,
  type CancellationRequest,
  type ExceptionStart,
  type PaymentCorrectionRequest,
  type PaymentState,
  type QuoteLineSnapshot,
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

export interface CheckoutPayloadLine {
  item_key: string;
  product_id: number;
  tier_name: string;
  addon_name: string;
  zone_name: string;
  quantity: number;
  is_quote: boolean;
  unit_price_cents: number;
}

export interface CheckoutPayloadSnapshot {
  lines: CheckoutPayloadLine[];
  character_name: string;
  server_region: string;
  discord_username: string;
  customer_note: string;
}

const CHECKOUT_PAYLOAD_KEYS = [
  "lines",
  "character_name",
  "server_region",
  "discord_username",
  "customer_note",
] as const;

const CHECKOUT_PAYLOAD_LINE_KEYS = [
  "item_key",
  "product_id",
  "tier_name",
  "addon_name",
  "zone_name",
  "quantity",
  "is_quote",
  "unit_price_cents",
] as const;

export function buildCheckoutPayloadHash(
  items: Pick<
    CartItem,
    | "item_key"
    | "product_id"
    | "tier_name"
    | "addon_name"
    | "zone_name"
    | "quantity"
    | "is_quote"
    | "unit_price"
  >[],
  form: {
    character_name: string;
    server_region: string;
    discord_username: string;
    customer_note: string;
  },
): string {
  const normalizedLines: CheckoutPayloadLine[] = [...items]
    .map((item) => ({
      item_key: item.item_key,
      product_id: item.product_id,
      tier_name: item.tier_name,
      addon_name: item.addon_name,
      zone_name: item.zone_name,
      quantity: item.quantity,
      is_quote: item.is_quote,
      unit_price_cents: item.is_quote ? 0 : Math.round(item.unit_price * 100),
    }))
    .sort((left, right) => left.item_key.localeCompare(right.item_key));

  return JSON.stringify({
    lines: normalizedLines,
    character_name: form.character_name.trim(),
    server_region: form.server_region.trim(),
    discord_username: form.discord_username.trim(),
    customer_note: form.customer_note.trim(),
  });
}

function hasExactKeys(record: Record<string, unknown>, allowed: readonly string[]): boolean {
  const keys = Object.keys(record);
  return keys.length === allowed.length && allowed.every((key) => key in record);
}

export function parseCheckoutPayloadHash(raw: string): CheckoutPayloadSnapshot | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isPlainRecord(parsed) || !hasExactKeys(parsed, CHECKOUT_PAYLOAD_KEYS)) return null;
  if (
    typeof parsed.character_name !== "string" ||
    parsed.character_name !== parsed.character_name.trim() ||
    typeof parsed.server_region !== "string" ||
    parsed.server_region !== parsed.server_region.trim() ||
    typeof parsed.discord_username !== "string" ||
    parsed.discord_username !== parsed.discord_username.trim() ||
    typeof parsed.customer_note !== "string" ||
    parsed.customer_note !== parsed.customer_note.trim()
  ) {
    return null;
  }
  if (!Array.isArray(parsed.lines) || parsed.lines.length === 0) return null;

  const seenKeys = new Set<string>();
  const lines: CheckoutPayloadLine[] = [];
  for (const row of parsed.lines) {
    if (!isPlainRecord(row) || !hasExactKeys(row, CHECKOUT_PAYLOAD_LINE_KEYS)) return null;
    if (
      typeof row.item_key !== "string" ||
      !row.item_key.trim() ||
      seenKeys.has(row.item_key) ||
      typeof row.product_id !== "number" ||
      !Number.isInteger(row.product_id) ||
      typeof row.tier_name !== "string" ||
      typeof row.addon_name !== "string" ||
      typeof row.zone_name !== "string" ||
      typeof row.quantity !== "number" ||
      !Number.isInteger(row.quantity) ||
      row.quantity < 1 ||
      row.quantity > 99 ||
      typeof row.is_quote !== "boolean" ||
      typeof row.unit_price_cents !== "number" ||
      !Number.isSafeInteger(row.unit_price_cents) ||
      row.unit_price_cents < 0 ||
      row.unit_price_cents > MAX_MONEY_CENTS ||
      (row.is_quote && row.unit_price_cents !== 0)
    ) {
      return null;
    }
    seenKeys.add(row.item_key);
    lines.push({
      item_key: row.item_key,
      product_id: row.product_id,
      tier_name: row.tier_name,
      addon_name: row.addon_name,
      zone_name: row.zone_name,
      quantity: row.quantity,
      is_quote: row.is_quote,
      unit_price_cents: row.unit_price_cents,
    });
  }

  const canonical = JSON.stringify({
    lines: [...lines].sort((left, right) => left.item_key.localeCompare(right.item_key)),
    character_name: parsed.character_name,
    server_region: parsed.server_region,
    discord_username: parsed.discord_username,
    customer_note: parsed.customer_note,
  });
  if (canonical !== raw) return null;

  return {
    lines,
    character_name: parsed.character_name,
    server_region: parsed.server_region,
    discord_username: parsed.discord_username,
    customer_note: parsed.customer_note,
  };
}

function matchesOrderFormFacts(payload: CheckoutPayloadSnapshot, order: DemoOrder): boolean {
  return (
    payload.character_name === order.character_name &&
    payload.server_region === order.server_region &&
    payload.discord_username === order.discord_username &&
    payload.customer_note === order.customer_note
  );
}

function matchesOrderLineStructure(
  payloadLines: CheckoutPayloadLine[],
  orderItems: DemoOrderItem[],
): boolean {
  if (payloadLines.length !== orderItems.length) return false;
  const expected = payloadLines
    .map((line) =>
      JSON.stringify([
        line.product_id,
        line.tier_name,
        line.addon_name,
        line.zone_name,
        line.quantity,
        line.is_quote,
      ]),
    )
    .sort();
  const actual = orderItems
    .map((item) =>
      JSON.stringify([
        item.product_id,
        item.tier_name,
        item.addon_name,
        item.zone_name,
        item.quantity,
        item.is_quote,
      ]),
    )
    .sort();
  return expected.every((entry, index) => entry === actual[index]);
}

function matchesInitialCreationLines(
  payloadLines: CheckoutPayloadLine[],
  initialLines: QuoteLineSnapshot[],
): boolean {
  if (payloadLines.length !== initialLines.length) return false;
  const expected = payloadLines
    .map((line) =>
      JSON.stringify([
        line.product_id,
        line.tier_name,
        line.addon_name,
        line.zone_name,
        line.quantity,
        line.is_quote,
        line.unit_price_cents,
      ]),
    )
    .sort();

  const actual: string[] = [];
  for (const line of initialLines) {
    if (!isPlainRecord(line)) return false;
    if (
      !Number.isInteger(line.product_id) ||
      typeof line.tier_name !== "string" ||
      typeof line.addon_name !== "string" ||
      typeof line.zone_name !== "string" ||
      typeof line.quantity !== "number" ||
      !Number.isInteger(line.quantity) ||
      typeof line.is_quote !== "boolean"
    ) {
      return false;
    }
    let initialUnitCents: number;
    if (line.is_quote) {
      if (line.cents !== null) return false;
      initialUnitCents = 0;
    } else {
      if (
        typeof line.cents !== "number" ||
        !Number.isSafeInteger(line.cents) ||
        line.cents < 0 ||
        line.cents > MAX_MONEY_CENTS
      ) {
        return false;
      }
      initialUnitCents = line.cents;
    }
    actual.push(
      JSON.stringify([
        line.product_id,
        line.tier_name,
        line.addon_name,
        line.zone_name,
        line.quantity,
        line.is_quote,
        initialUnitCents,
      ]),
    );
  }
  actual.sort();
  return expected.every((entry, index) => entry === actual[index]);
}

export function isCheckoutRequestBoundToOrder(
  db: Pick<DemoState, "orders" | "trades" | "audit">,
  entry: DemoCheckoutRequest,
): boolean {
  const order = db.orders.find((item) => item.id === entry.orderId);
  const trade = db.trades.find((item) => item.orderId === entry.orderId);
  if (!order || !trade) return false;
  if (order.user_id !== entry.userId) return false;
  if (trade.source !== "checkout") return false;
  if (entry.created_at !== order.created_at) return false;

  const payload = parseCheckoutPayloadHash(entry.payloadHash);
  if (!payload) return false;
  if (!matchesOrderFormFacts(payload, order)) return false;
  if (!matchesOrderLineStructure(payload.lines, order.order_items)) return false;

  const initialLines = trade.quotes[0]?.before ?? quoteLines(order);
  if (!matchesInitialCreationLines(payload.lines, initialLines)) return false;

  return db.audit.some((event) => {
    if (
      event.action !== "order.created" ||
      event.orderId !== order.id ||
      event.subjectId !== order.order_no ||
      event.actor.id !== entry.userId
    ) {
      return false;
    }
    const after = event.after as Record<string, unknown>;
    if ("checkoutRequestId" in after && after.checkoutRequestId !== entry.requestId) {
      return false;
    }
    if (!Array.isArray(after.lines)) return false;
    return matchesInitialCreationLines(payload.lines, after.lines as QuoteLineSnapshot[]);
  });
}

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
  const unitPriceCents =
    typeof line.unit_price === "number" && Number.isFinite(line.unit_price)
      ? Math.round(line.unit_price * 100)
      : Number.NaN;
  const validUnitPrice =
    typeof line.unit_price === "number" &&
    Number.isFinite(line.unit_price) &&
    line.unit_price >= 0 &&
    Number.isSafeInteger(unitPriceCents) &&
    unitPriceCents <= MAX_MONEY_CENTS &&
    line.unit_price === unitPriceCents / 100;

  return (
    Number.isInteger(line.product_id) &&
    validQuantity &&
    validUnitPrice &&
    typeof line.is_quote === "boolean" &&
    LINE_TEXT_FIELDS.every((field) => typeof line[field] === "string")
  );
}

export function validGuestCartLines(value: unknown): value is CartItem[] {
  return (
    Array.isArray(value) &&
    value.every((item) => validLine(item) && typeof item.item_key === "string")
  );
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
  if (!Number.isFinite(Date.parse(order.updated_at))) return false;
  if (!Array.isArray(order.order_items) || order.order_items.length === 0) return false;

  const seenItemIds = new Set<string>();
  const itemsValid = order.order_items.every((item) => {
    if (
      !validLine(item) ||
      typeof item.id !== "string" ||
      !item.id ||
      seenItemIds.has(item.id) ||
      item.order_id !== order.id ||
      typeof item.price_confirmed !== "boolean"
    ) {
      return false;
    }
    seenItemIds.add(item.id);
    return true;
  });
  if (!itemsValid) return false;

  const { subtotalCents, hasUnpricedQuote } = orderTotals(order);
  return (
    Number.isSafeInteger(subtotalCents) &&
    subtotalCents >= 0 &&
    subtotalCents <= MAX_MONEY_CENTS &&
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
  if (trade.migratedStatus !== undefined && !ORDER_STATUS_LIST.includes(trade.migratedStatus))
    return false;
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
  // A v4 service may have started before a full refund. Validate the original payment
  // here; the fulfillment command still checks net paid before advancing service.
  const validPayment = isValidPaymentForOrder(
    order.status,
    paymentFacts(order, trade).payment,
    exempt,
  );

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
      if (seenEntryIds.has(req.resolution.id) || seenOperationIds.has(req.resolution.operationId)) {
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

function validateQuoteAudits(audit: Audit[], order: DemoOrder, trade: Trade): boolean {
  for (const revision of trade.quotes) {
    const hasUpdateAudit = audit.some((event) => {
      if (event.action !== "quote.updated") return false;
      if (event.orderId !== order.id) return false;
      if (event.subjectId !== revision.id && event.subjectId !== order.order_no) return false;
      if (event.actor.id !== revision.actor.id) return false;
      const after = event.after as Record<string, unknown>;
      return after.version === revision.version;
    });
    if (!hasUpdateAudit) return false;

    if (revision.approval) {
      const approval = revision.approval;
      const hasApprovalAudit = audit.some((event) => {
        if (event.action !== "quote.approved") return false;
        if (event.orderId !== order.id || event.subjectId !== revision.id) return false;
        if (event.actor.id !== approval.actor.id) return false;
        const after = event.after as Record<string, unknown>;
        return (
          after.version === revision.version &&
          after.approved === true &&
          after.self === approval.self
        );
      });
      if (!hasApprovalAudit) return false;
    }
  }

  if (trade.lock?.via === "customer") {
    const lock = trade.lock;
    const latestRevisionId = trade.quotes.at(-1)?.id;
    const hasAcceptAudit = audit.some((event) => {
      if (event.action !== "quote.accepted") return false;
      if (event.orderId !== order.id) return false;
      if (
        event.subjectId !== order.order_no &&
        (!latestRevisionId || event.subjectId !== latestRevisionId)
      ) {
        return false;
      }
      if (event.actor.id !== lock.actor.id) return false;
      const after = event.after as Record<string, unknown>;
      return after.version === lock.version && after.locked === true;
    });
    if (!hasAcceptAudit) return false;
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
  expectedAfter?: Record<string, unknown>,
): boolean {
  return audit.some((event) => {
    if (event.action !== action) return false;
    if (event.orderId !== orderId || event.subjectId !== subjectId) return false;
    const after = event.after as Record<string, unknown>;
    if (after.operationId !== operationId) return false;
    if (!expectedAfter) return true;
    return Object.entries(expectedAfter).every(([key, value]) => after[key] === value);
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
    if (
      !hasMatchingRefundAudit(audit, orderId, req.id, "refund.requested", req.operationId, {
        type: req.type,
        requestedCents: req.requestedCents,
      })
    ) {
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
      const expectedDecisionAfter: Record<string, unknown> =
        decision.decision === "approved"
          ? {
              decisionVersion: decision.version,
              requestedCents: req.requestedCents,
              approvedCents: decision.approvedCents,
            }
          : { decisionVersion: decision.version };
      if (
        !hasMatchingRefundAudit(
          audit,
          orderId,
          req.id,
          action,
          decision.operationId,
          expectedDecisionAfter,
        )
      ) {
        return false;
      }
    }

    for (const exec of req.executions) {
      if (seenEntryIds.has(exec.id) || seenOperationIds.has(exec.operationId)) return false;
      seenEntryIds.add(exec.id);
      seenOperationIds.add(exec.operationId);
      if (
        !hasMatchingRefundAudit(audit, orderId, exec.id, "refund.executed", exec.operationId, {
          requestId: req.id,
          approvalVersion: exec.approvalVersion,
          cents: exec.cents,
          channel: exec.channel,
          result: exec.result,
        })
      ) {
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
            {
              requestId: req.id,
              approvalVersion: exec.approvalVersion,
              cents: exec.cents,
              outcome: exec.verification.outcome,
            },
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

    if (!validateQuoteAudits(db.audit, order, trade)) {
      return false;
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

    if (!validateRefundAudits(db.audit, order.id, trade.refunds, seenEntryIds, seenOperationIds)) {
      return false;
    }
  }

  if (db.checkoutRequests !== undefined) {
    if (!Array.isArray(db.checkoutRequests)) return false;
    const seenRequestIds = new Set<string>();
    const seenOrderIds = new Set<string>();
    for (const entry of db.checkoutRequests) {
      if (!isPlainRecord(entry)) return false;
      if (
        typeof entry.requestId !== "string" ||
        !entry.requestId.trim() ||
        entry.requestId !== entry.requestId.trim() ||
        seenRequestIds.has(entry.requestId) ||
        typeof entry.orderId !== "string" ||
        seenOrderIds.has(entry.orderId) ||
        typeof entry.userId !== "string" ||
        typeof entry.payloadHash !== "string" ||
        typeof entry.created_at !== "string" ||
        !Number.isFinite(Date.parse(entry.created_at))
      ) {
        return false;
      }
      if (!isCheckoutRequestBoundToOrder(db, entry)) return false;
      seenRequestIds.add(entry.requestId);
      seenOrderIds.add(entry.orderId);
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

  if (!Array.isArray(db.orders) || !db.orders.every((order) => validOrder(order))) {
    return false;
  }

  if ("checkoutRequests" in db && db.checkoutRequests !== undefined) {
    if (!Array.isArray(db.checkoutRequests)) return false;
    const profileIds = new Set(db.profiles.map((profile) => profile.id));
    const ordersById = new Map(db.orders.map((order) => [order.id, order]));
    const seenRequestIds = new Set<string>();
    const seenOrderIds = new Set<string>();
    for (const entry of db.checkoutRequests) {
      if (!isPlainRecord(entry)) return false;
      const reqId = entry.requestId;
      const userId = entry.userId;
      const orderId = entry.orderId;
      const payloadHash = entry.payloadHash;
      const createdAt = entry.created_at;
      if (
        typeof reqId !== "string" ||
        !reqId.trim() ||
        reqId !== reqId.trim() ||
        seenRequestIds.has(reqId) ||
        typeof userId !== "string" ||
        !profileIds.has(userId) ||
        typeof orderId !== "string" ||
        seenOrderIds.has(orderId) ||
        typeof payloadHash !== "string" ||
        !payloadHash.trim() ||
        typeof createdAt !== "string" ||
        !Number.isFinite(Date.parse(createdAt))
      ) {
        return false;
      }
      const order = ordersById.get(orderId);
      if (!order || order.user_id !== userId || order.created_at !== createdAt) return false;
      const payload = parseCheckoutPayloadHash(payloadHash);
      if (!payload) return false;
      if (!matchesOrderFormFacts(payload, order)) return false;
      if (!matchesOrderLineStructure(payload.lines, order.order_items)) return false;
      seenRequestIds.add(reqId);
      seenOrderIds.add(orderId);
    }
  }

  return true;
}
