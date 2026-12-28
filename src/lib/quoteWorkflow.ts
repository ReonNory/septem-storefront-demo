import {
  isStaffRole,
  recalcOrderTotals,
  type DemoOrder,
  type DemoProfile,
  type DemoState,
} from "./demoDb";
import { MAX_MONEY_CENTS } from "./money";
import {
  appendAudit,
  buildOrderView,
  createEntry,
  loadActiveProfile,
  type OrderRecord,
} from "./orderView";
import { persistWorkflowState } from "./workflowCore";
import {
  hasActiveCancellation,
  quoteLines,
  summary,
  type PriceInput,
  type QuoteLineSnapshot,
  type Revision,
  type Trade,
} from "./trade";

export type QuoteValidationResult =
  | { ok: false; error: string }
  | {
      ok: true;
      before: QuoteLineSnapshot[];
      reasons: PriceInput[];
      changedReasons: string[];
      updatedPrices: Map<number, number>;
      isZeroOrder: boolean;
      trimmedZeroNote: string;
    };

export function validateQuoteSubmission(
  order: DemoOrder,
  latestRevision: Revision | undefined,
  version: number,
  rows: PriceInput[],
  zeroNote = "",
): QuoteValidationResult {
  if (!Array.isArray(rows) || rows.length !== order.order_items.length) {
    return { ok: false, error: "Staff must submit the complete order." };
  }

  const before = quoteLines(order);
  const reasons: PriceInput[] = [];
  const changedReasons: string[] = [];
  const updatedPrices = new Map<number, number>();
  let changed = false;
  let totalCents = 0;
  let hasUnpricedQuote = false;

  for (const [index, item] of order.order_items.entries()) {
    const row = rows[index];
    if (!row || row.id !== item.id) {
      return { ok: false, error: "Check the order lines." };
    }

    const { cents, reason, note } = row;
    const previousCents = before[index].cents;

    if (cents === null && previousCents !== null) {
      return { ok: false, error: "A priced line cannot return to TBD." };
    }
    if (cents !== null && (!Number.isSafeInteger(cents) || cents < 0 || cents > MAX_MONEY_CENTS)) {
      return { ok: false, error: "Invalid unit price." };
    }

    totalCents += (cents ?? 0) * item.quantity;
    if (!Number.isSafeInteger(totalCents) || totalCents > MAX_MONEY_CENTS) {
      return { ok: false, error: "Total out of range." };
    }
    if (cents === null) {
      hasUnpricedQuote = true;
    }

    if (previousCents === cents) {
      reasons.push(latestRevision?.reasons[index] ?? { id: item.id, cents });
      continue;
    }

    changed = true;
    if (reason !== undefined && reason !== "Negotiated Price" && reason !== "Other") {
      return { ok: false, error: "Invalid reason." };
    }
    if ((previousCents !== null || cents === 0) && !reason) {
      return { ok: false, error: "Choose a reason for each adjustment." };
    }
    if (reason === "Other" && (typeof note !== "string" || !note.trim())) {
      return { ok: false, error: "Explain Other." };
    }

    const trimmedNote = reason === "Other" && typeof note === "string" ? note.trim() : "";
    reasons.push({ id: item.id, cents, reason, note: trimmedNote });
    if (reason) changedReasons.push(reason);
    if (cents !== null) updatedPrices.set(index, cents);
  }

  const isZeroOrder = totalCents === 0 && !hasUnpricedQuote;
  if (!changed && !(isZeroOrder && version === 0)) {
    return { ok: false, error: "Change at least one price." };
  }
  if (isZeroOrder && (typeof zeroNote !== "string" || !zeroNote.trim())) {
    return { ok: false, error: "Explain the entire zero-price order." };
  }

  return {
    ok: true,
    before,
    reasons,
    changedReasons,
    updatedPrices,
    isZeroOrder,
    trimmedZeroNote: isZeroOrder ? zeroNote.trim() : "",
  };
}

function runQuoteAction(
  orderId: string,
  expectedVersion: number,
  mutate: (
    db: DemoState,
    profile: DemoProfile,
    order: DemoOrder,
    trade: Trade,
  ) => string | undefined,
): { ok: boolean; order?: OrderRecord; error?: string } {
  const { db, profile } = loadActiveProfile();
  const order = db.orders.find((item) => item.id === orderId);
  const trade = db.trades.find((item) => item.orderId === orderId);

  if (
    !order ||
    !profile ||
    !trade ||
    trade.lock ||
    hasActiveCancellation(trade) ||
    order.status !== "pending" ||
    trade.quotes.length !== expectedVersion
  ) {
    return { ok: false, error: "Unavailable, locked or outdated quote. Refresh the order." };
  }

  const error = mutate(db, profile, order, trade);
  if (error) return { ok: false, error };

  order.updated_at = new Date().toISOString();
  const persistError = persistWorkflowState(db);
  if (persistError) return { ok: false, error: persistError };
  return { ok: true, order: buildOrderView(db, order, isStaffRole(profile.role)) };
}

export function publishQuote(orderId: string, version: number, rows: PriceInput[], zeroNote = "") {
  return runQuoteAction(orderId, version, (db, profile, order, trade) => {
    if (!isStaffRole(profile.role)) {
      return "Staff must submit the complete order.";
    }

    const validation = validateQuoteSubmission(order, trade.quotes.at(-1), version, rows, zeroNote);
    if (!validation.ok) return validation.error;

    for (const [index, cents] of validation.updatedPrices) {
      const item = order.order_items[index];
      item.unit_price = cents / 100;
      item.price_confirmed = true;
    }
    recalcOrderTotals(order);

    const revision: Revision = {
      ...createEntry(profile),
      version: version + 1,
      before: validation.before,
      lines: quoteLines(order),
      reasons: validation.reasons,
      zeroNote: validation.trimmedZeroNote,
    };
    trade.quotes.push(revision);

    appendAudit(db, profile, {
      action: "quote.updated",
      orderId,
      subjectId: revision.id,
      before: { lines: validation.before, version },
      after: { lines: revision.lines, version: revision.version, reasons: validation.reasons },
      reason: validation.changedReasons.join(", "),
      internalNote: revision.zeroNote,
    });
    return undefined;
  });
}

export function approveZero(orderId: string, version: number, note = "") {
  return runQuoteAction(orderId, version, (db, profile, order, trade) => {
    const latestRevision = trade.quotes.at(-1);
    if (
      profile.role !== "admin" ||
      !latestRevision?.zeroNote ||
      !summary(order, trade).approvalDue
    ) {
      return "No eligible approval.";
    }

    const isSelfApproval = latestRevision.actor.id === profile.id;
    if (typeof note !== "string" || (isSelfApproval && !note.trim())) {
      return "Self-approval requires an explanation.";
    }

    const trimmedNote = note.trim();
    latestRevision.approval = {
      ...createEntry(profile),
      self: isSelfApproval,
      note: trimmedNote,
    };

    appendAudit(db, profile, {
      action: "quote.approved",
      orderId,
      subjectId: latestRevision.id,
      before: { version, approved: false },
      after: { version, approved: true, self: isSelfApproval },
      reason: latestRevision.zeroNote,
      internalNote: trimmedNote,
    });
    return undefined;
  });
}

export function acceptQuote(orderId: string, version: number) {
  return runQuoteAction(orderId, version, (db, profile, order, trade) => {
    if (
      profile.role !== "customer" ||
      profile.id !== order.user_id ||
      !summary(order, trade).ready
    ) {
      return "Only the owner can confirm a complete, approved quote.";
    }

    trade.lock = { ...createEntry(profile), version, via: "customer" };
    appendAudit(db, profile, {
      action: "quote.accepted",
      orderId,
      subjectId: trade.quotes.at(-1)?.id ?? order.order_no,
      before: { version, locked: false },
      after: { version, locked: true, lines: quoteLines(order) },
      reason: "",
      internalNote: "",
    });
    return undefined;
  });
}
