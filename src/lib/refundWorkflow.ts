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
import { MAX_MONEY_CENTS } from "./money";
import {
  appendAudit,
  buildOrderView,
  createEntry,
  loadActiveProfile,
  type OrderRecord,
} from "./orderView";
import {
  activeRefundApproval,
  activeRefundRequest,
  completedRefundedCents,
  effectiveMaxRefundableCents,
  hasActiveCancellation,
  isExemptQuote,
  isRefundExecutionSucceeded,
  isRefundTypeAllowedForOrder,
  maxRefundableCents,
  paymentFacts,
  REFUND_TYPES,
  type RefundDecision,
  type RefundExecution,
  type RefundExecutionOutcome,
  type RefundRequest,
  type RefundType,
} from "./trade";

const MAX_REFUND_CENTS = MAX_MONEY_CENTS;
const REFUND_TYPE_SET = new Set<string>(REFUND_TYPES);
const EXECUTION_OUTCOMES = new Set<RefundExecutionOutcome>(["success", "unknown", "failed"]);

export interface CreateRefundRequestInput {
  orderId: string;
  operationId: string;
  type: RefundType;
  requestedCents: number;
  reason: string;
  agreement: string;
}

export interface ApproveRefundRequestInput {
  orderId: string;
  requestId: string;
  operationId: string;
  approvedCents: number;
  reason?: string;
  customerReconfirmed?: boolean;
}

export interface RejectRefundRequestInput {
  orderId: string;
  requestId: string;
  operationId: string;
  reason: string;
}

export interface RevokeRefundApprovalInput {
  orderId: string;
  requestId: string;
  operationId: string;
  reason: string;
}

export interface ExecuteRefundInput {
  orderId: string;
  requestId: string;
  approvalVersion: number;
  operationId: string;
  channel: string;
  result: RefundExecutionOutcome;
  reference?: string;
  note?: string;
  // Optional guard: if a caller supplies a custom amount, any mismatch against the locked approval is rejected.
  cents?: number;
  expectedCents?: number;
}

export interface VerifyRefundExecutionInput {
  orderId: string;
  requestId: string;
  executionId: string;
  operationId: string;
  outcome: "success" | "failed";
  note: string;
}

export interface RefundWorkflowResult {
  ok: boolean;
  replayed?: boolean;
  request?: RefundRequest;
  decision?: RefundDecision;
  execution?: RefundExecution;
  order?: OrderRecord;
  error?: string;
}

export function createRefundOperationId(): string {
  return `refund-op-${uuid()}`;
}

type ExistingOperation =
  | { kind: "refund_requested"; request: RefundRequest }
  | { kind: "refund_decision"; request: RefundRequest; decision: RefundDecision }
  | { kind: "refund_execution"; request: RefundRequest; execution: RefundExecution }
  | { kind: "refund_verification"; request: RefundRequest; execution: RefundExecution }
  | { kind: "other" };

function findExistingOperation(db: DemoState, operationId: string): ExistingOperation | null {
  for (const trade of db.trades) {
    for (const req of trade.refunds) {
      if (req.operationId === operationId) {
        return { kind: "refund_requested", request: req };
      }
      for (const decision of req.decisions) {
        if (decision.operationId === operationId) {
          return { kind: "refund_decision", request: req, decision };
        }
      }
      for (const execution of req.executions) {
        if (execution.operationId === operationId) {
          return { kind: "refund_execution", request: req, execution };
        }
        if (execution.verification?.operationId === operationId) {
          return { kind: "refund_verification", request: req, execution };
        }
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
    for (const req of trade.cancellations) {
      if (
        req.operationId === operationId ||
        req.halt?.operationId === operationId ||
        req.resolution?.operationId === operationId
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

function refundTypeDisallowedError(type: RefundType): string {
  if (type === "Full Cancellation Refund" || type === "Partial Cancellation Refund") {
    return "Cancellation refunds require the order to be formally cancelled first.";
  }
  if (type === "After-Sales Adjustment") {
    return "After-sales adjustments are only available for completed orders.";
  }
  return "Item / Scope Reduction refunds are only available for active uncancelled orders.";
}

function checkRefundPolicyForOrder(
  order: DemoState["orders"][number],
  trade: DemoState["trades"][number],
  type: RefundType,
  cents: number,
  amountLabel: string,
): string | null {
  if (!isRefundTypeAllowedForOrder(order, type)) {
    return refundTypeDisallowedError(type);
  }
  const maxRefundable = maxRefundableCents(order, trade);
  if (maxRefundable <= 0) {
    return "No refundable balance remains on this order.";
  }
  if (cents > maxRefundable) {
    return `${amountLabel} exceeds the remaining refundable balance.`;
  }
  const effectiveMax = effectiveMaxRefundableCents(order, trade);
  if (cents > effectiveMax) {
    return "Uncancelled orders must keep a positive net paid balance (> $0.00). Complete formal cancellation before issuing a full refund.";
  }
  return null;
}

export function createRefundRequest(input: CreateRefundRequestInput): RefundWorkflowResult {
  const stale = checkStale();
  if (stale) return { ok: false, error: stale };

  const { db, profile } = loadActiveProfile();
  if (profile?.role !== "support") {
    return { ok: false, error: "Only Support can create refund requests." };
  }

  const operationId = typeof input.operationId === "string" ? input.operationId.trim() : "";
  if (!operationId) return { ok: false, error: "Missing refund operation ID." };

  const type = typeof input.type === "string" ? input.type.trim() : "";
  if (!REFUND_TYPE_SET.has(type)) {
    return { ok: false, error: "Select a valid refund type." };
  }

  if (
    typeof input.requestedCents !== "number" ||
    !Number.isSafeInteger(input.requestedCents) ||
    input.requestedCents <= 0 ||
    input.requestedCents > MAX_REFUND_CENTS
  ) {
    return {
      ok: false,
      error: "Requested refund amount must be a positive whole number of cents.",
    };
  }

  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (!reason) return { ok: false, error: "Enter a refund reason." };

  const agreement = typeof input.agreement === "string" ? input.agreement.trim() : "";
  if (!agreement) {
    return { ok: false, error: "Enter the negotiated agreement or basis for this refund." };
  }

  const order = db.orders.find((entry) => entry.id === input.orderId);
  const trade = db.trades.find((entry) => entry.orderId === input.orderId);
  if (!order || !trade) return { ok: false, error: "Order not found." };

  const existingOp = findExistingOperation(db, operationId);
  if (existingOp) {
    if (
      existingOp.kind === "refund_requested" &&
      existingOp.request.orderId === order.id &&
      existingOp.request.actor.id === profile.id &&
      existingOp.request.type === type &&
      existingOp.request.requestedCents === input.requestedCents &&
      existingOp.request.reason === reason &&
      existingOp.request.agreement === agreement
    ) {
      return {
        ok: true,
        replayed: true,
        request: existingOp.request,
        order: buildOrderView(db, order, true),
      };
    }
    return { ok: false, error: "Operation ID was already used with different details." };
  }

  if (hasActiveCancellation(trade)) {
    return {
      ok: false,
      error: "Refund requests are paused while a cancellation request is active.",
    };
  }

  if (trade.paymentEvidence !== "verified") {
    return {
      ok: false,
      error: "Historical unverified payment orders cannot create refund requests.",
    };
  }

  if (isExemptQuote(order, trade)) {
    return { ok: false, error: "Exempt zero-price orders cannot create refund requests." };
  }

  if (activeRefundRequest(trade)) {
    return {
      ok: false,
      error: "An active refund request already exists for this order.",
    };
  }

  const policyError = checkRefundPolicyForOrder(
    order,
    trade,
    type as RefundType,
    input.requestedCents,
    "Requested refund amount",
  );
  if (policyError) {
    return { ok: false, error: policyError };
  }

  const request: RefundRequest = {
    ...createEntry(profile),
    orderId: order.id,
    operationId,
    type: type as RefundType,
    requestedCents: input.requestedCents,
    reason,
    agreement,
    status: "review",
    decisions: [],
    executions: [],
  };
  trade.refunds.push(request);

  appendAudit(db, profile, {
    action: "refund.requested",
    orderId: order.id,
    subjectId: request.id,
    before: {
      paidCents: paymentFacts(order, trade).paidCents,
      refundedCents: completedRefundedCents(trade),
    },
    after: {
      operationId,
      type: request.type,
      requestedCents: request.requestedCents,
      status: request.status,
    },
    reason,
    internalNote: agreement,
  });

  order.updated_at = request.at;
  if (!validLedger(db)) {
    return { ok: false, error: "Refund validation failed. Nothing was saved." };
  }
  if (!saveDemoDb(db)) return { ok: false, error: storageError() };

  return {
    ok: true,
    replayed: false,
    request,
    order: buildOrderView(db, order, true),
  };
}

export function approveRefundRequest(input: ApproveRefundRequestInput): RefundWorkflowResult {
  const stale = checkStale();
  if (stale) return { ok: false, error: stale };

  const { db, profile } = loadActiveProfile();
  if (!profile || !isAdminRole(profile.role)) {
    return { ok: false, error: "Admin permissions required to approve refund requests." };
  }

  const operationId = typeof input.operationId === "string" ? input.operationId.trim() : "";
  const requestId = typeof input.requestId === "string" ? input.requestId.trim() : "";
  if (!operationId || !requestId) {
    return { ok: false, error: "Operation ID and refund request ID are required." };
  }

  if (typeof input.approvedCents !== "number" || !Number.isSafeInteger(input.approvedCents)) {
    return { ok: false, error: "Approved refund amount must be a whole number of cents." };
  }
  if (input.approvedCents === 0) {
    return {
      ok: false,
      error: "Approved amount must be greater than $0.00. Reject the refund request instead.",
    };
  }
  if (input.approvedCents < 0 || input.approvedCents > MAX_REFUND_CENTS) {
    return { ok: false, error: "Approved refund amount must be positive." };
  }

  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  const customerReconfirmed =
    input.customerReconfirmed === undefined ? undefined : Boolean(input.customerReconfirmed);

  const order = db.orders.find((entry) => entry.id === input.orderId);
  const trade = db.trades.find((entry) => entry.orderId === input.orderId);
  if (!order || !trade) return { ok: false, error: "Order not found." };

  const existingOp = findExistingOperation(db, operationId);
  if (existingOp) {
    if (
      existingOp.kind === "refund_decision" &&
      existingOp.request.orderId === order.id &&
      existingOp.request.id === requestId &&
      existingOp.decision.decision === "approved" &&
      existingOp.decision.actor.id === profile.id &&
      existingOp.decision.approvedCents === input.approvedCents &&
      existingOp.decision.reason === reason &&
      existingOp.decision.customerReconfirmed === customerReconfirmed
    ) {
      return {
        ok: true,
        replayed: true,
        request: existingOp.request,
        decision: existingOp.decision,
        order: buildOrderView(db, order, true),
      };
    }
    return { ok: false, error: "Operation ID was already used with different details." };
  }

  const request = trade.refunds.find((entry) => entry.id === requestId);
  if (!request) return { ok: false, error: "Refund request not found on this order." };
  if (request.status !== "review") {
    return { ok: false, error: "Only refund requests pending review can be approved." };
  }

  const adjusted = input.approvedCents !== request.requestedCents;
  if (adjusted && !reason) {
    return {
      ok: false,
      error: "Enter a reason when adjusting the approved refund amount.",
    };
  }

  // Re-check refund type matrix and ceiling against current order state.
  const policyError = checkRefundPolicyForOrder(
    order,
    trade,
    request.type,
    input.approvedCents,
    "Approved refund amount",
  );
  if (policyError) {
    return { ok: false, error: policyError };
  }

  const decision: RefundDecision = {
    ...createEntry(profile),
    version: request.decisions.length + 1,
    operationId,
    decision: "approved",
    approvedCents: input.approvedCents,
    reason,
    ...(customerReconfirmed !== undefined ? { customerReconfirmed } : {}),
  };

  const beforeStatus = request.status;
  request.decisions.push(decision);
  request.status = "approved";

  appendAudit(db, profile, {
    action: "refund.approved",
    orderId: order.id,
    subjectId: request.id,
    before: { status: beforeStatus, requestedCents: request.requestedCents },
    after: {
      operationId,
      decisionVersion: decision.version,
      requestedCents: request.requestedCents,
      approvedCents: decision.approvedCents,
      adjusted,
      status: request.status,
      ...(customerReconfirmed !== undefined ? { customerReconfirmed } : {}),
    },
    reason,
    internalNote: adjusted
      ? `Adjusted from ${request.requestedCents}c to ${decision.approvedCents}c`
      : "",
  });

  order.updated_at = decision.at;
  if (!validLedger(db)) {
    return { ok: false, error: "Refund validation failed. Nothing was saved." };
  }
  if (!saveDemoDb(db)) return { ok: false, error: storageError() };

  return {
    ok: true,
    replayed: false,
    request,
    decision,
    order: buildOrderView(db, order, true),
  };
}

export function rejectRefundRequest(input: RejectRefundRequestInput): RefundWorkflowResult {
  const stale = checkStale();
  if (stale) return { ok: false, error: stale };

  const { db, profile } = loadActiveProfile();
  if (!profile || !isAdminRole(profile.role)) {
    return { ok: false, error: "Admin permissions required to reject refund requests." };
  }

  const operationId = typeof input.operationId === "string" ? input.operationId.trim() : "";
  const requestId = typeof input.requestId === "string" ? input.requestId.trim() : "";
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (!operationId || !requestId) {
    return { ok: false, error: "Operation ID and refund request ID are required." };
  }
  if (!reason) return { ok: false, error: "Enter a rejection reason." };

  const order = db.orders.find((entry) => entry.id === input.orderId);
  const trade = db.trades.find((entry) => entry.orderId === input.orderId);
  if (!order || !trade) return { ok: false, error: "Order not found." };

  const existingOp = findExistingOperation(db, operationId);
  if (existingOp) {
    if (
      existingOp.kind === "refund_decision" &&
      existingOp.request.orderId === order.id &&
      existingOp.request.id === requestId &&
      existingOp.decision.decision === "rejected" &&
      existingOp.decision.actor.id === profile.id &&
      existingOp.decision.reason === reason
    ) {
      return {
        ok: true,
        replayed: true,
        request: existingOp.request,
        decision: existingOp.decision,
        order: buildOrderView(db, order, true),
      };
    }
    return { ok: false, error: "Operation ID was already used with different details." };
  }

  const request = trade.refunds.find((entry) => entry.id === requestId);
  if (!request) return { ok: false, error: "Refund request not found on this order." };
  if (request.status !== "review") {
    return { ok: false, error: "Only refund requests pending review can be rejected." };
  }

  const decision: RefundDecision = {
    ...createEntry(profile),
    version: request.decisions.length + 1,
    operationId,
    decision: "rejected",
    approvedCents: null,
    reason,
  };
  request.decisions.push(decision);
  request.status = "rejected";

  appendAudit(db, profile, {
    action: "refund.rejected",
    orderId: order.id,
    subjectId: request.id,
    before: { status: "review", requestedCents: request.requestedCents },
    after: {
      operationId,
      decisionVersion: decision.version,
      status: request.status,
    },
    reason,
    internalNote: "",
  });

  order.updated_at = decision.at;
  if (!validLedger(db)) {
    return { ok: false, error: "Refund validation failed. Nothing was saved." };
  }
  if (!saveDemoDb(db)) return { ok: false, error: storageError() };

  return {
    ok: true,
    replayed: false,
    request,
    decision,
    order: buildOrderView(db, order, true),
  };
}

export function revokeRefundApproval(input: RevokeRefundApprovalInput): RefundWorkflowResult {
  const stale = checkStale();
  if (stale) return { ok: false, error: stale };

  const { db, profile } = loadActiveProfile();
  if (!profile || !isAdminRole(profile.role)) {
    return { ok: false, error: "Admin permissions required to revoke refund approvals." };
  }

  const operationId = typeof input.operationId === "string" ? input.operationId.trim() : "";
  const requestId = typeof input.requestId === "string" ? input.requestId.trim() : "";
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (!operationId || !requestId) {
    return { ok: false, error: "Operation ID and refund request ID are required." };
  }
  if (!reason) return { ok: false, error: "Enter a reason for revoking this approval." };

  const order = db.orders.find((entry) => entry.id === input.orderId);
  const trade = db.trades.find((entry) => entry.orderId === input.orderId);
  if (!order || !trade) return { ok: false, error: "Order not found." };

  const existingOp = findExistingOperation(db, operationId);
  if (existingOp) {
    if (
      existingOp.kind === "refund_decision" &&
      existingOp.request.orderId === order.id &&
      existingOp.request.id === requestId &&
      existingOp.decision.decision === "revoked" &&
      existingOp.decision.actor.id === profile.id &&
      existingOp.decision.reason === reason
    ) {
      return {
        ok: true,
        replayed: true,
        request: existingOp.request,
        decision: existingOp.decision,
        order: buildOrderView(db, order, true),
      };
    }
    return { ok: false, error: "Operation ID was already used with different details." };
  }

  const request = trade.refunds.find((entry) => entry.id === requestId);
  if (!request) return { ok: false, error: "Refund request not found on this order." };

  const currentApproval = activeRefundApproval(request);
  if (!currentApproval || (request.status !== "approved" && request.status !== "failed")) {
    return {
      ok: false,
      error: "Approval can only be revoked before a successful or pending-verification execution.",
    };
  }

  const hasBlockedExec = request.executions.some(
    (exec) =>
      exec.approvalVersion === currentApproval.version &&
      (isRefundExecutionSucceeded(exec) || (exec.result === "unknown" && !exec.verification)),
  );
  if (hasBlockedExec) {
    return {
      ok: false,
      error: "Cannot revoke approval after execution succeeded or is pending verification.",
    };
  }

  const beforeStatus = request.status;
  const decision: RefundDecision = {
    ...createEntry(profile),
    version: request.decisions.length + 1,
    operationId,
    decision: "revoked",
    approvedCents: null,
    reason,
  };
  request.decisions.push(decision);
  request.status = "review";

  appendAudit(db, profile, {
    action: "refund.revoked",
    orderId: order.id,
    subjectId: request.id,
    before: {
      status: beforeStatus,
      approvalVersion: currentApproval.version,
      approvedCents: currentApproval.approvedCents,
    },
    after: {
      operationId,
      decisionVersion: decision.version,
      revokedVersion: currentApproval.version,
      status: request.status,
    },
    reason,
    internalNote: "",
  });

  order.updated_at = decision.at;
  if (!validLedger(db)) {
    return { ok: false, error: "Refund validation failed. Nothing was saved." };
  }
  if (!saveDemoDb(db)) return { ok: false, error: storageError() };

  return {
    ok: true,
    replayed: false,
    request,
    decision,
    order: buildOrderView(db, order, true),
  };
}

export function executeRefund(input: ExecuteRefundInput): RefundWorkflowResult {
  const stale = checkStale();
  if (stale) return { ok: false, error: stale };

  const { db, profile } = loadActiveProfile();
  if (!profile || !isStaffRole(profile.role)) {
    return { ok: false, error: "Staff permissions required to record refund execution." };
  }

  const operationId = typeof input.operationId === "string" ? input.operationId.trim() : "";
  const requestId = typeof input.requestId === "string" ? input.requestId.trim() : "";
  const channel = typeof input.channel === "string" ? input.channel.trim() : "";
  if (!operationId || !requestId) {
    return { ok: false, error: "Operation ID and refund request ID are required." };
  }
  if (!channel) return { ok: false, error: "Select a simulated refund channel." };
  if (!Number.isInteger(input.approvalVersion) || input.approvalVersion <= 0) {
    return { ok: false, error: "A valid approval version is required to execute a refund." };
  }
  if (!EXECUTION_OUTCOMES.has(input.result)) {
    return { ok: false, error: "Select a valid simulated execution outcome." };
  }
  if (input.reference !== undefined && typeof input.reference !== "string") {
    return { ok: false, error: "Invalid external reference." };
  }
  if (input.note !== undefined && typeof input.note !== "string") {
    return { ok: false, error: "Invalid internal note." };
  }

  const reference = input.reference?.trim() || undefined;
  const note = input.note?.trim() || undefined;

  const order = db.orders.find((entry) => entry.id === input.orderId);
  const trade = db.trades.find((entry) => entry.orderId === input.orderId);
  if (!order || !trade) return { ok: false, error: "Order not found." };

  const existingOp = findExistingOperation(db, operationId);
  if (existingOp) {
    if (
      existingOp.kind === "refund_execution" &&
      existingOp.execution.orderId === order.id &&
      existingOp.execution.requestId === requestId &&
      existingOp.execution.approvalVersion === input.approvalVersion &&
      existingOp.execution.actor.id === profile.id &&
      existingOp.execution.channel === channel &&
      existingOp.execution.result === input.result &&
      (existingOp.execution.reference ?? "") === (reference ?? "") &&
      (existingOp.execution.note ?? "") === (note ?? "") &&
      (input.cents === undefined || input.cents === existingOp.execution.cents) &&
      (input.expectedCents === undefined || input.expectedCents === existingOp.execution.cents)
    ) {
      return {
        ok: true,
        replayed: true,
        request: existingOp.request,
        execution: existingOp.execution,
        order: buildOrderView(db, order, true),
      };
    }
    return { ok: false, error: "Operation ID was already used with different details." };
  }

  const request = trade.refunds.find((entry) => entry.id === requestId);
  if (!request || request.orderId !== order.id) {
    return { ok: false, error: "Refund request does not belong to this order." };
  }

  if (request.status === "verification") {
    return {
      ok: false,
      error:
        "Previous refund execution result is pending verification. Verify the outcome before retrying.",
    };
  }
  if (request.status === "completed") {
    return { ok: false, error: "This refund has already been completed." };
  }
  if (request.status !== "approved" && request.status !== "failed") {
    return {
      ok: false,
      error: "Refund request does not have an active approval ready to execute.",
    };
  }

  const approval = activeRefundApproval(request);
  if (!approval || approval.approvedCents === null) {
    return { ok: false, error: "Approval is no longer active. Request re-approval from Admin." };
  }
  if (approval.version !== input.approvalVersion) {
    return {
      ok: false,
      error: "Approval version is outdated or revoked. Refresh and use the active approval.",
    };
  }

  const lockedCents = approval.approvedCents;
  if (
    (input.cents !== undefined && input.cents !== lockedCents) ||
    (input.expectedCents !== undefined && input.expectedCents !== lockedCents)
  ) {
    return {
      ok: false,
      error:
        "Refund execution uses the locked approved amount and does not accept a custom amount.",
    };
  }

  if (request.executions.some((exec) => isRefundExecutionSucceeded(exec))) {
    return { ok: false, error: "This refund approval has already succeeded once." };
  }
  if (request.executions.some((exec) => exec.result === "unknown" && !exec.verification)) {
    return {
      ok: false,
      error: "An execution is pending verification. Verify it before retrying.",
    };
  }

  const policyError = checkRefundPolicyForOrder(
    order,
    trade,
    request.type,
    lockedCents,
    "Approved amount",
  );
  if (policyError) {
    return { ok: false, error: policyError };
  }

  const beforeStatus = request.status;
  const execution: RefundExecution = {
    ...createEntry(profile),
    orderId: order.id,
    requestId: request.id,
    approvalVersion: approval.version,
    operationId,
    cents: lockedCents,
    channel,
    result: input.result,
    ...(reference ? { reference } : {}),
    ...(note ? { note } : {}),
  };

  request.executions.push(execution);
  request.status =
    input.result === "success"
      ? "completed"
      : input.result === "unknown"
        ? "verification"
        : "failed";

  appendAudit(db, profile, {
    action: "refund.executed",
    orderId: order.id,
    subjectId: execution.id,
    before: {
      status: beforeStatus,
      refundedCents: completedRefundedCents(trade) - (input.result === "success" ? lockedCents : 0),
    },
    after: {
      operationId,
      requestId: request.id,
      approvalVersion: approval.version,
      cents: lockedCents,
      channel,
      result: input.result,
      status: request.status,
      refundedCents: completedRefundedCents(trade),
    },
    reason: "",
    internalNote: note ?? "",
  });

  order.updated_at = execution.at;
  if (!validLedger(db)) {
    return { ok: false, error: "Refund validation failed. Nothing was saved." };
  }
  if (!saveDemoDb(db)) return { ok: false, error: storageError() };

  return {
    ok: true,
    replayed: false,
    request,
    execution,
    order: buildOrderView(db, order, true),
  };
}

export function verifyRefundExecution(input: VerifyRefundExecutionInput): RefundWorkflowResult {
  const stale = checkStale();
  if (stale) return { ok: false, error: stale };

  const { db, profile } = loadActiveProfile();
  if (!profile || !isStaffRole(profile.role)) {
    return { ok: false, error: "Staff permissions required to verify refund execution." };
  }

  const operationId = typeof input.operationId === "string" ? input.operationId.trim() : "";
  const requestId = typeof input.requestId === "string" ? input.requestId.trim() : "";
  const executionId = typeof input.executionId === "string" ? input.executionId.trim() : "";
  const note = typeof input.note === "string" ? input.note.trim() : "";
  if (!operationId || !requestId || !executionId) {
    return { ok: false, error: "Operation ID, refund request ID, and execution ID are required." };
  }
  if (input.outcome !== "success" && input.outcome !== "failed") {
    return { ok: false, error: "Select a verified outcome (success or failed)." };
  }
  if (!note) {
    return {
      ok: false,
      error: "Enter a verification note explaining how the outcome was confirmed.",
    };
  }

  const order = db.orders.find((entry) => entry.id === input.orderId);
  const trade = db.trades.find((entry) => entry.orderId === input.orderId);
  if (!order || !trade) return { ok: false, error: "Order not found." };

  const existingOp = findExistingOperation(db, operationId);
  if (existingOp) {
    if (
      existingOp.kind === "refund_verification" &&
      existingOp.request.orderId === order.id &&
      existingOp.request.id === requestId &&
      existingOp.execution.id === executionId &&
      existingOp.execution.verification?.actor.id === profile.id &&
      existingOp.execution.verification.outcome === input.outcome &&
      existingOp.execution.verification.note === note
    ) {
      return {
        ok: true,
        replayed: true,
        request: existingOp.request,
        execution: existingOp.execution,
        order: buildOrderView(db, order, true),
      };
    }
    return { ok: false, error: "Operation ID was already used with different details." };
  }

  const request = trade.refunds.find((entry) => entry.id === requestId);
  if (!request) return { ok: false, error: "Refund request not found on this order." };
  if (request.status !== "verification") {
    return { ok: false, error: "This refund request is not pending verification." };
  }

  const execution = request.executions.find((entry) => entry.id === executionId);
  if (!execution) return { ok: false, error: "Refund execution not found on this request." };
  if (execution.result !== "unknown" || execution.verification) {
    return { ok: false, error: "Only an unverified unknown execution can be verified." };
  }

  const beforeRefunded = completedRefundedCents(trade);
  const verification = {
    ...createEntry(profile),
    operationId,
    outcome: input.outcome,
    note,
  };
  execution.verification = verification;
  request.status = input.outcome === "success" ? "completed" : "failed";

  appendAudit(db, profile, {
    action: "refund.verified",
    orderId: order.id,
    subjectId: execution.id,
    before: { status: "verification", refundedCents: beforeRefunded },
    after: {
      operationId,
      requestId: request.id,
      approvalVersion: execution.approvalVersion,
      cents: execution.cents,
      outcome: input.outcome,
      status: request.status,
      refundedCents: completedRefundedCents(trade),
    },
    reason: note,
    internalNote: note,
  });

  order.updated_at = verification.at;
  if (!validLedger(db)) {
    return { ok: false, error: "Refund validation failed. Nothing was saved." };
  }
  if (!saveDemoDb(db)) return { ok: false, error: storageError() };

  return {
    ok: true,
    replayed: false,
    request,
    execution,
    order: buildOrderView(db, order, true),
  };
}
