import {
  $storageNotice,
  hasExternalChanges,
  isStaffRole,
  saveDemoDb,
  staleNotice,
  storageError,
  uuid,
  type DemoOrder,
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
  activeCancellationRequest,
  canDirectCancelOrder,
  paymentFacts,
  pendingCorrectionRequests,
  type CancellationRequest,
} from "./trade";

export interface DirectCancelOrderInput {
  orderId: string;
  reason: string;
}

export interface DirectCancelOrderResult {
  ok: boolean;
  order?: OrderRecord;
  error?: string;
}

export interface RequestCancellationInput {
  orderId: string;
  operationId: string;
  reason: string;
}

export interface WithdrawCancellationInput {
  orderId: string;
  requestId: string;
  operationId: string;
  reason?: string;
}

export interface RejectCancellationInput {
  orderId: string;
  requestId: string;
  operationId: string;
  reason: string;
}

export interface HaltOrderForCancellationInput {
  orderId: string;
  requestId: string;
  operationId: string;
  reason: string;
  progressNote: string;
}

export interface CompleteCancellationInput {
  orderId: string;
  requestId: string;
  operationId: string;
  reason: string;
}

export interface CancellationWorkflowResult {
  ok: boolean;
  replayed?: boolean;
  requestId?: string;
  request?: CancellationRequest;
  order?: OrderRecord;
  error?: string;
}

function buildCancellationResult(
  db: DemoState,
  order: DemoOrder,
  request: CancellationRequest,
  staff: boolean,
  replayed: boolean,
): CancellationWorkflowResult {
  return {
    ok: true,
    replayed,
    requestId: request.id,
    ...(staff ? { request } : {}),
    order: buildOrderView(db, order, staff),
  };
}

export function createCancellationOperationId(): string {
  return `cancel-op-${uuid()}`;
}

type ExistingOperation =
  | { kind: "cancel_requested"; entry: CancellationRequest }
  | { kind: "cancel_halted"; entry: CancellationRequest }
  | { kind: "cancel_resolved"; entry: CancellationRequest }
  | { kind: "other" };

function findExistingOperation(db: DemoState, operationId: string): ExistingOperation | null {
  for (const trade of db.trades) {
    for (const req of trade.cancellations) {
      if (req.operationId === operationId) {
        return { kind: "cancel_requested", entry: req };
      }
      if (req.halt?.operationId === operationId) {
        return { kind: "cancel_halted", entry: req };
      }
      if (req.resolution?.operationId === operationId) {
        return { kind: "cancel_resolved", entry: req };
      }
    }
    for (const entry of trade.payments) {
      if (entry.operationId === operationId) return { kind: "other" };
    }
    for (const req of trade.paymentCorrections ?? []) {
      if (req.operationId === operationId) return { kind: "other" };
      if (req.resolution?.operationId === operationId) return { kind: "other" };
    }
    if (trade.exceptionStart?.operationId === operationId) return { kind: "other" };
    for (const req of trade.refunds) {
      if (req.operationId === operationId) return { kind: "other" };
      if (req.decisions.some((d) => d.operationId === operationId)) return { kind: "other" };
      if (
        req.executions.some(
          (e) => e.operationId === operationId || e.verification?.operationId === operationId,
        )
      ) {
        return { kind: "other" };
      }
    }
  }
  return null;
}

function checkStale(): string | null {
  if (!hasExternalChanges()) return null;
  $storageNotice.set(staleNotice);
  return staleNotice;
}

export function cancelOrderDirect(input: DirectCancelOrderInput): DirectCancelOrderResult {
  const stale = checkStale();
  if (stale) return { ok: false, error: stale };

  const { db, profile } = loadActiveProfile();
  if (!profile) return { ok: false, error: "Sign in to cancel an order." };

  const order = db.orders.find((entry) => entry.id === input.orderId);
  const trade = db.trades.find((entry) => entry.orderId === input.orderId);
  if (!order || !trade) return { ok: false, error: "Order not found." };

  const staff = isStaffRole(profile.role);
  const isOwnerCustomer = profile.role === "customer" && profile.id === order.user_id;
  if (!staff && !isOwnerCustomer) {
    return { ok: false, error: "You do not have permission to cancel this order." };
  }

  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (!reason) {
    return { ok: false, error: "Enter a cancellation reason." };
  }

  if (!canDirectCancelOrder(order, trade)) {
    return {
      ok: false,
      error:
        "This order cannot be cancelled directly. Submit a cancellation request for staff review.",
    };
  }

  const before = { status: order.status, fulfillment: trade.fulfillment, note: order.staff_note };
  order.status = "cancelled";
  trade.fulfillment = "cancelled";
  order.updated_at = new Date().toISOString();

  appendAudit(db, profile, {
    action: "order.updated",
    orderId: order.id,
    subjectId: order.order_no,
    before,
    after: {
      status: order.status,
      fulfillment: trade.fulfillment,
      note: order.staff_note,
      lock: trade.lock,
      directCancel: true,
    },
    reason,
    internalNote: staff ? order.staff_note : "",
  });

  if (!validLedger(db)) {
    return { ok: false, error: "Order ledger validation failed. Cancellation was not saved." };
  }
  if (!saveDemoDb(db)) return { ok: false, error: storageError() };

  return { ok: true, order: buildOrderView(db, order, staff) };
}

export function requestCancellation(
  input: RequestCancellationInput,
): CancellationWorkflowResult {
  const stale = checkStale();
  if (stale) return { ok: false, error: stale };

  const { db, profile } = loadActiveProfile();
  if (!profile) return { ok: false, error: "Sign in to request cancellation." };

  const order = db.orders.find((entry) => entry.id === input.orderId);
  const trade = db.trades.find((entry) => entry.orderId === input.orderId);
  if (!order || !trade) return { ok: false, error: "Order not found." };

  const staff = isStaffRole(profile.role);
  const isOwnerCustomer = profile.role === "customer" && profile.id === order.user_id;
  if (!staff && !isOwnerCustomer) {
    return { ok: false, error: "You do not have permission to request cancellation." };
  }

  const operationId = typeof input.operationId === "string" ? input.operationId.trim() : "";
  if (!operationId) return { ok: false, error: "Missing cancellation operation ID." };

  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (!reason) return { ok: false, error: "Enter a cancellation reason." };

  const existingOp = findExistingOperation(db, operationId);
  if (existingOp) {
    if (
      existingOp.kind === "cancel_requested" &&
      existingOp.entry.orderId === order.id &&
      existingOp.entry.actor.id === profile.id &&
      existingOp.entry.reason === reason
    ) {
      return buildCancellationResult(db, order, existingOp.entry, staff, true);
    }
    return { ok: false, error: "Operation ID was already used with different details." };
  }

  if (order.status === "completed" || order.status === "cancelled") {
    return { ok: false, error: "Completed or cancelled orders cannot request cancellation." };
  }

  if (activeCancellationRequest(trade)) {
    return { ok: false, error: "An active cancellation request already exists for this order." };
  }

  if (canDirectCancelOrder(order, trade)) {
    return {
      ok: false,
      error: "Unpaid unstarted or unstarted exempt orders can be cancelled directly.",
    };
  }

  const requiresHalt = trade.fulfillment === "in_progress";
  const request: CancellationRequest = {
    ...createEntry(profile),
    orderId: order.id,
    operationId,
    status: "requested",
    reason,
    requiresHalt,
  };
  trade.cancellations.push(request);

  appendAudit(db, profile, {
    action: "cancellation.requested",
    orderId: order.id,
    subjectId: request.id,
    before: { status: order.status, fulfillment: trade.fulfillment },
    after: {
      operationId,
      status: request.status,
      requiresHalt,
      fulfillment: trade.fulfillment,
    },
    reason,
    internalNote: "",
  });

  order.updated_at = new Date().toISOString();
  if (!validLedger(db)) {
    return { ok: false, error: "Cancellation validation failed. Nothing was saved." };
  }
  if (!saveDemoDb(db)) return { ok: false, error: storageError() };

  return buildCancellationResult(db, order, request, staff, false);
}

export function withdrawCancellationRequest(
  input: WithdrawCancellationInput,
): CancellationWorkflowResult {
  const stale = checkStale();
  if (stale) return { ok: false, error: stale };

  const { db, profile } = loadActiveProfile();
  if (profile?.role !== "customer") {
    return { ok: false, error: "Only the order owner can withdraw a cancellation request." };
  }

  const order = db.orders.find((entry) => entry.id === input.orderId);
  const trade = db.trades.find((entry) => entry.orderId === input.orderId);
  if (!order || !trade) return { ok: false, error: "Order not found." };
  if (order.user_id !== profile.id) {
    return { ok: false, error: "Only the order owner can withdraw a cancellation request." };
  }

  const operationId = typeof input.operationId === "string" ? input.operationId.trim() : "";
  if (!operationId) return { ok: false, error: "Missing operation ID." };
  const requestId = typeof input.requestId === "string" ? input.requestId.trim() : "";
  if (!requestId) return { ok: false, error: "Missing cancellation request ID." };
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";

  const existingOp = findExistingOperation(db, operationId);
  if (existingOp) {
    if (
      existingOp.kind === "cancel_resolved" &&
      existingOp.entry.orderId === order.id &&
      existingOp.entry.id === requestId &&
      existingOp.entry.resolution?.decision === "withdrawn" &&
      existingOp.entry.resolution.actor.id === profile.id &&
      existingOp.entry.resolution.reason === reason
    ) {
      return buildCancellationResult(db, order, existingOp.entry, false, true);
    }
    return { ok: false, error: "Operation ID was already used with different details." };
  }

  const request = trade.cancellations.find((entry) => entry.id === requestId);
  if (!request) return { ok: false, error: "Cancellation request not found on this order." };
  if (request.status !== "requested" || request.halt || trade.fulfillment === "halted") {
    return {
      ok: false,
      error: "Cancellation request can only be withdrawn before staff approval or halt.",
    };
  }

  request.status = "withdrawn";
  request.resolution = {
    ...createEntry(profile),
    operationId,
    decision: "withdrawn",
    reason,
  };

  appendAudit(db, profile, {
    action: "cancellation.withdrawn",
    orderId: order.id,
    subjectId: request.id,
    before: { status: "requested", fulfillment: trade.fulfillment },
    after: {
      operationId,
      status: "withdrawn",
      fulfillment: trade.fulfillment,
    },
    reason,
    internalNote: "",
  });

  order.updated_at = new Date().toISOString();
  if (!validLedger(db)) {
    return { ok: false, error: "Cancellation validation failed. Nothing was saved." };
  }
  if (!saveDemoDb(db)) return { ok: false, error: storageError() };

  return buildCancellationResult(db, order, request, false, false);
}

export function rejectCancellationRequest(
  input: RejectCancellationInput,
): CancellationWorkflowResult {
  const stale = checkStale();
  if (stale) return { ok: false, error: stale };

  const { db, profile } = loadActiveProfile();
  if (!profile || !isStaffRole(profile.role)) {
    return { ok: false, error: "Only Support or Admin can reject cancellation requests." };
  }

  const order = db.orders.find((entry) => entry.id === input.orderId);
  const trade = db.trades.find((entry) => entry.orderId === input.orderId);
  if (!order || !trade) return { ok: false, error: "Order not found." };

  const operationId = typeof input.operationId === "string" ? input.operationId.trim() : "";
  if (!operationId) return { ok: false, error: "Missing operation ID." };
  const requestId = typeof input.requestId === "string" ? input.requestId.trim() : "";
  if (!requestId) return { ok: false, error: "Missing cancellation request ID." };
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (!reason) return { ok: false, error: "Enter a rejection reason." };

  const existingOp = findExistingOperation(db, operationId);
  if (existingOp) {
    if (
      existingOp.kind === "cancel_resolved" &&
      existingOp.entry.orderId === order.id &&
      existingOp.entry.id === requestId &&
      existingOp.entry.resolution?.decision === "rejected" &&
      existingOp.entry.resolution.actor.id === profile.id &&
      existingOp.entry.resolution.reason === reason
    ) {
      return buildCancellationResult(db, order, existingOp.entry, true, true);
    }
    return { ok: false, error: "Operation ID was already used with different details." };
  }

  const request = trade.cancellations.find((entry) => entry.id === requestId);
  if (!request) return { ok: false, error: "Cancellation request not found on this order." };
  if (request.status !== "requested" || request.halt || trade.fulfillment === "halted") {
    return {
      ok: false,
      error: "Only pending cancellation requests before service halt can be rejected.",
    };
  }

  request.status = "rejected";
  request.resolution = {
    ...createEntry(profile),
    operationId,
    decision: "rejected",
    reason,
  };

  appendAudit(db, profile, {
    action: "cancellation.rejected",
    orderId: order.id,
    subjectId: request.id,
    before: { status: "requested", fulfillment: trade.fulfillment },
    after: {
      operationId,
      status: "rejected",
      fulfillment: trade.fulfillment,
    },
    reason,
    internalNote: "",
  });

  order.updated_at = new Date().toISOString();
  if (!validLedger(db)) {
    return { ok: false, error: "Cancellation validation failed. Nothing was saved." };
  }
  if (!saveDemoDb(db)) return { ok: false, error: storageError() };

  return buildCancellationResult(db, order, request, true, false);
}

export function haltOrderForCancellation(
  input: HaltOrderForCancellationInput,
): CancellationWorkflowResult {
  const stale = checkStale();
  if (stale) return { ok: false, error: stale };

  const { db, profile } = loadActiveProfile();
  if (!profile || !isStaffRole(profile.role)) {
    return { ok: false, error: "Only Support or Admin can halt an in-progress order." };
  }

  const order = db.orders.find((entry) => entry.id === input.orderId);
  const trade = db.trades.find((entry) => entry.orderId === input.orderId);
  if (!order || !trade) return { ok: false, error: "Order not found." };

  const operationId = typeof input.operationId === "string" ? input.operationId.trim() : "";
  if (!operationId) return { ok: false, error: "Missing operation ID." };
  const requestId = typeof input.requestId === "string" ? input.requestId.trim() : "";
  if (!requestId) return { ok: false, error: "Missing cancellation request ID." };
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (!reason) return { ok: false, error: "Enter a reason for halting fulfillment." };
  const progressNote = typeof input.progressNote === "string" ? input.progressNote.trim() : "";
  if (!progressNote) {
    return { ok: false, error: "Record the fulfilled progress before halting service." };
  }

  const existingOp = findExistingOperation(db, operationId);
  if (existingOp) {
    if (
      existingOp.kind === "cancel_halted" &&
      existingOp.entry.orderId === order.id &&
      existingOp.entry.id === requestId &&
      existingOp.entry.halt?.actor.id === profile.id &&
      existingOp.entry.halt.reason === reason &&
      existingOp.entry.halt.progressNote === progressNote
    ) {
      return buildCancellationResult(db, order, existingOp.entry, true, true);
    }
    return { ok: false, error: "Operation ID was already used with different details." };
  }

  const request = trade.cancellations.find((entry) => entry.id === requestId);
  if (!request) return { ok: false, error: "Cancellation request not found on this order." };
  if (
    !request.requiresHalt ||
    request.status !== "requested" ||
    request.halt ||
    trade.fulfillment !== "in_progress" ||
    order.status !== "in_progress"
  ) {
    return {
      ok: false,
      error: "Only an in-progress order with a pending cancellation request can be halted.",
    };
  }

  request.status = "approved";
  request.halt = {
    ...createEntry(profile),
    operationId,
    reason,
    progressNote,
  };
  trade.fulfillment = "halted";

  appendAudit(db, profile, {
    action: "cancellation.halted",
    orderId: order.id,
    subjectId: request.id,
    before: { status: "requested", fulfillment: "in_progress" },
    after: {
      operationId,
      status: "approved",
      fulfillment: "halted",
      progressNote,
    },
    reason,
    internalNote: progressNote,
  });

  order.updated_at = new Date().toISOString();
  if (!validLedger(db)) {
    return { ok: false, error: "Cancellation validation failed. Nothing was saved." };
  }
  if (!saveDemoDb(db)) return { ok: false, error: storageError() };

  return buildCancellationResult(db, order, request, true, false);
}

export function completeCancellation(
  input: CompleteCancellationInput,
): CancellationWorkflowResult {
  const stale = checkStale();
  if (stale) return { ok: false, error: stale };

  const { db, profile } = loadActiveProfile();
  if (!profile || !isStaffRole(profile.role)) {
    return { ok: false, error: "Only Support or Admin can complete cancellation." };
  }

  const order = db.orders.find((entry) => entry.id === input.orderId);
  const trade = db.trades.find((entry) => entry.orderId === input.orderId);
  if (!order || !trade) return { ok: false, error: "Order not found." };

  const operationId = typeof input.operationId === "string" ? input.operationId.trim() : "";
  if (!operationId) return { ok: false, error: "Missing operation ID." };
  const requestId = typeof input.requestId === "string" ? input.requestId.trim() : "";
  if (!requestId) return { ok: false, error: "Missing cancellation request ID." };
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (!reason) return { ok: false, error: "Enter a confirmation reason for cancellation." };

  const existingOp = findExistingOperation(db, operationId);
  if (existingOp) {
    if (
      existingOp.kind === "cancel_resolved" &&
      existingOp.entry.orderId === order.id &&
      existingOp.entry.id === requestId &&
      existingOp.entry.resolution?.decision === "completed" &&
      existingOp.entry.resolution.actor.id === profile.id &&
      existingOp.entry.resolution.reason === reason
    ) {
      return buildCancellationResult(db, order, existingOp.entry, true, true);
    }
    return { ok: false, error: "Operation ID was already used with different details." };
  }

  if (order.status === "completed" || order.status === "cancelled") {
    return { ok: false, error: "Closed orders cannot complete another cancellation." };
  }

  if (pendingCorrectionRequests(trade).length > 0) {
    return {
      ok: false,
      error: "Resolve all pending payment correction requests before completing cancellation.",
    };
  }

  const request = trade.cancellations.find((entry) => entry.id === requestId);
  if (!request) return { ok: false, error: "Cancellation request not found on this order." };

  if (request.requiresHalt) {
    if (request.status !== "approved" || !request.halt || trade.fulfillment !== "halted") {
      return {
        ok: false,
        error: "Halt in-progress service before confirming cancellation.",
      };
    }
  } else if (
    request.status !== "requested" ||
    trade.fulfillment === "in_progress" ||
    trade.fulfillment === "halted"
  ) {
    return {
      ok: false,
      error: "Only an unstarted order with a pending cancellation request can complete directly.",
    };
  }

  const beforeStatus = order.status;
  const beforeFulfillment = trade.fulfillment;
  const { payment, paidCents } = paymentFacts(order, trade);

  request.status = "completed";
  request.resolution = {
    ...createEntry(profile),
    operationId,
    decision: "completed",
    reason,
  };
  trade.fulfillment = "cancelled";
  order.status = "cancelled";

  appendAudit(db, profile, {
    action: "cancellation.completed",
    orderId: order.id,
    subjectId: request.id,
    before: { status: beforeStatus, fulfillment: beforeFulfillment },
    after: {
      operationId,
      status: "cancelled",
      fulfillment: "cancelled",
      payment,
      paidCents,
    },
    reason,
    internalNote: "",
  });

  order.updated_at = new Date().toISOString();
  if (!validLedger(db)) {
    return { ok: false, error: "Cancellation validation failed. Nothing was saved." };
  }
  if (!saveDemoDb(db)) return { ok: false, error: storageError() };

  return buildCancellationResult(db, order, request, true, false);
}
