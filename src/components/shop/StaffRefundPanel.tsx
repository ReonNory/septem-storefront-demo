import { useId, useState } from "react";
import {
  approveRefundRequest,
  createRefundOperationId,
  createRefundRequest,
  executeRefund,
  parsePaymentUsdToCents,
  PAYMENT_CHANNELS,
  rejectRefundRequest,
  revokeRefundApproval,
  verifyRefundExecution,
  type OrderRecord,
} from "@/lib/ordersApi";
import {
  activeRefundApproval,
  allowedRefundTypesForOrder,
  isActiveRefundStatus,
  type RefundExecutionOutcome,
  type RefundRequest,
  type RefundStatus,
  type RefundSummaryState,
  type RefundType,
} from "@/lib/trade";
import { formatCents } from "./quoteDraft";
import ReasonDialog from "./ReasonDialog";
import { useDraftGuard } from "./useDraftGuard";

const FIELD_CLASS =
  "min-w-0 w-full rounded border border-white/20 bg-[#101827] px-2.5 py-2 text-sm text-white outline-none focus:border-[#F0C75E]";

const SUMMARY_LABELS: Record<RefundSummaryState, string> = {
  none: "No Refunds",
  partial: "Partially Refunded",
  refunded: "Refunded in Full",
};

const REFUND_STATUS_LABELS: Record<RefundStatus, string> = {
  review: "Pending Admin Review",
  approved: "Approved · Ready to Execute",
  verification: "Pending Verification",
  failed: "Execution Failed · Retryable",
  completed: "Completed",
  rejected: "Rejected",
};

type DialogAction =
  { kind: "reject"; request: RefundRequest } | { kind: "revoke"; request: RefundRequest };

interface StaffRefundPanelProps {
  order: OrderRecord;
  role?: string;
  saved: (order: OrderRecord) => void;
}

function isStaffRefunds(entries: OrderRecord["refunds"]): entries is RefundRequest[] {
  return entries.every((entry) => "operationId" in entry);
}

export default function StaffRefundPanel({ order, role, saved }: StaffRefundPanelProps) {
  const idPrefix = useId();
  const isSupport = role === "support";
  const isAdmin = role === "admin";

  const requests = isStaffRefunds(order.refunds) ? order.refunds : [];
  const active = requests.find((entry) => isActiveRefundStatus(entry.status));
  const activeApproval = active ? activeRefundApproval(active) : undefined;
  const pendingExec =
    active?.status === "verification"
      ? active.executions.find((exec) => exec.result === "unknown" && !exec.verification)
      : undefined;

  const allowedTypes = allowedRefundTypesForOrder(order);

  // Support create form state
  const [refundType, setRefundType] = useState<RefundType>(() => allowedTypes[0]);
  const [requestAmountInput, setRequestAmountInput] = useState("");
  const [requestReason, setRequestReason] = useState("");
  const [agreement, setAgreement] = useState("");
  const [createOpId, setCreateOpId] = useState(() => createRefundOperationId());

  // Admin approval form state
  const [approvedAmountInput, setApprovedAmountInput] = useState(() =>
    active?.status === "review" ? (active.requestedCents / 100).toFixed(2) : "",
  );
  const [approveReason, setApproveReason] = useState("");
  const [customerReconfirmed, setCustomerReconfirmed] = useState(false);
  const [approveOpId, setApproveOpId] = useState(() => createRefundOperationId());

  // Execution form state
  const [execChannel, setExecChannel] = useState<string>(PAYMENT_CHANNELS[0]);
  const [execResult, setExecResult] = useState<RefundExecutionOutcome>("success");
  const [execRef, setExecRef] = useState("");
  const [execNote, setExecNote] = useState("");
  const [execOpId, setExecOpId] = useState(() => createRefundOperationId());

  // Verification form state
  const [verifyNote, setVerifyNote] = useState("");
  const [verifyOpId, setVerifyOpId] = useState(() => createRefundOperationId());

  const [dialog, setDialog] = useState<DialogAction | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const defaultAllowedType = allowedTypes[0];
  const currentTypeAllowed = allowedTypes.includes(refundType);
  if (!currentTypeAllowed) {
    setRefundType(defaultAllowedType);
    setCreateOpId(createRefundOperationId());
  }

  const activeReviewKey =
    active?.status === "review" ? `${active.id}:${active.requestedCents}` : "";
  const [syncedReviewKey, setSyncedReviewKey] = useState(activeReviewKey);
  if (activeReviewKey !== syncedReviewKey) {
    setSyncedReviewKey(activeReviewKey);
    if (active?.status === "review") {
      setApprovedAmountInput((active.requestedCents / 100).toFixed(2));
      setApproveReason("");
      setCustomerReconfirmed(false);
      setApproveOpId(createRefundOperationId());
    }
  }

  const hasCreateDraft = Boolean(
    requestAmountInput.trim() || requestReason.trim() || agreement.trim(),
  );
  const hasApproveDraft = Boolean(
    active?.status === "review" &&
      (approveReason.trim() ||
        (approvedAmountInput.trim() &&
          approvedAmountInput.trim() !== (active.requestedCents / 100).toFixed(2))),
  );
  const hasExecDraft = Boolean(execRef.trim() || execNote.trim());
  const hasVerifyDraft = Boolean(verifyNote.trim());
  useDraftGuard(
    `refund:${order.id}`,
    hasCreateDraft || hasApproveDraft || hasExecDraft || hasVerifyDraft,
  );

  const hasVerifiedPaid =
    order.payment !== "unverified" &&
    !order.quote.exempt &&
    order.paidCents !== null &&
    order.paidCents > 0;

  if (!hasVerifiedPaid && requests.length === 0) return null;

  const maxRefundable = order.maxRefundableCents ?? 0;
  const maxRequestable = order.maxRequestableRefundCents ?? maxRefundable;
  const availableRefund = order.availableRefundCents ?? 0;
  const reservedRefund = order.reservedRefundCents ?? 0;
  const isActiveUncancelledOrder = order.status !== "cancelled" && order.status !== "completed";
  const typeBlocked = active !== undefined && !allowedTypes.includes(active.type);
  const canCreateRefund =
    isSupport && hasVerifiedPaid && !active && !order.hasActiveCancellation && maxRequestable > 0;

  const parsedApprovedCents = parsePaymentUsdToCents(approvedAmountInput);
  const isAmountAdjusted =
    Boolean(active) &&
    parsedApprovedCents !== null &&
    parsedApprovedCents !== active?.requestedCents;

  function handleCreateSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    setNotice("");

    const cents = parsePaymentUsdToCents(requestAmountInput);
    if (cents === null) {
      setError("Enter a positive USD refund amount with at most 2 decimal places.");
      return;
    }

    const res = createRefundRequest({
      orderId: order.id,
      operationId: createOpId,
      type: refundType,
      requestedCents: cents,
      reason: requestReason,
      agreement,
    });
    if (!res.ok || !res.order) {
      setError(res.error || "Could not create refund request.");
      return;
    }

    setRequestAmountInput("");
    setRequestReason("");
    setAgreement("");
    setCreateOpId(createRefundOperationId());
    setNotice("Refund request submitted for Admin approval.");
    saved(res.order);
  }

  function handleApproveSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!active) return;
    setError("");
    setNotice("");

    const trimmed = approvedAmountInput.trim();
    if (trimmed === "0" || trimmed === "0.0" || trimmed === "0.00") {
      setError("Approved amount must be greater than $0.00. Reject the refund request instead.");
      return;
    }
    const cents = parsePaymentUsdToCents(trimmed);
    if (cents === null) {
      setError("Enter a positive USD approved amount with at most 2 decimal places.");
      return;
    }

    const res = approveRefundRequest({
      orderId: order.id,
      requestId: active.id,
      operationId: approveOpId,
      approvedCents: cents,
      reason: approveReason,
      customerReconfirmed: cents !== active.requestedCents ? customerReconfirmed : undefined,
    });
    if (!res.ok || !res.order) {
      setError(res.error || "Could not approve refund request.");
      return;
    }

    setApproveReason("");
    setCustomerReconfirmed(false);
    setApproveOpId(createRefundOperationId());
    setNotice(
      cents !== active.requestedCents
        ? `Refund approved at adjusted amount ${formatCents(cents)} (original ${formatCents(active.requestedCents)} preserved).`
        : `Refund approved for ${formatCents(cents)}.`,
    );
    saved(res.order);
  }

  function handleExecuteSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!active || !activeApproval) return;
    setError("");
    setNotice("");

    const res = executeRefund({
      orderId: order.id,
      requestId: active.id,
      approvalVersion: activeApproval.version,
      operationId: execOpId,
      channel: execChannel,
      result: execResult,
      reference: execRef || undefined,
      note: execNote || undefined,
    });
    if (!res.ok || !res.order) {
      setError(res.error || "Could not record refund execution.");
      return;
    }

    setExecRef("");
    setExecNote("");
    setExecOpId(createRefundOperationId());
    setNotice(
      execResult === "success"
        ? `Refund execution completed for ${formatCents(activeApproval.approvedCents ?? 0)}.`
        : execResult === "unknown"
          ? "Execution outcome recorded as Unknown — verify external result before retrying."
          : "Execution recorded as Failed — you can retry on this same request and approval.",
    );
    saved(res.order);
  }

  function handleVerify(outcome: "success" | "failed") {
    if (!active || !pendingExec) return;
    setError("");
    setNotice("");

    const res = verifyRefundExecution({
      orderId: order.id,
      requestId: active.id,
      executionId: pendingExec.id,
      operationId: verifyOpId,
      outcome,
      note: verifyNote,
    });
    if (!res.ok || !res.order) {
      setError(res.error || "Could not record verification result.");
      return;
    }

    setVerifyNote("");
    setVerifyOpId(createRefundOperationId());
    setNotice(
      outcome === "success"
        ? "Verified as Succeeded — refund completed and recorded once."
        : "Verified as Failed — refund can now be retried on this same request.",
    );
    saved(res.order);
  }

  function handleDialogConfirm(reason: string) {
    if (!dialog) return;
    setError("");
    setNotice("");
    const opId = createRefundOperationId();

    if (dialog.kind === "reject") {
      const res = rejectRefundRequest({
        orderId: order.id,
        requestId: dialog.request.id,
        operationId: opId,
        reason,
      });
      setDialog(null);
      if (!res.ok || !res.order) {
        setError(res.error || "Could not reject refund request.");
        return;
      }
      setNotice("Refund request rejected and quota released.");
      saved(res.order);
      return;
    }

    const res = revokeRefundApproval({
      orderId: order.id,
      requestId: dialog.request.id,
      operationId: opId,
      reason,
    });
    setDialog(null);
    if (!res.ok || !res.order) {
      setError(res.error || "Could not revoke refund approval.");
      return;
    }
    setNotice("Approval revoked — request returned to Pending Admin Review.");
    saved(res.order);
  }

  return (
    <section
      aria-label={`Refunds for ${order.order_no}`}
      className="mt-4 space-y-3 rounded-xl border border-white/15 bg-[#0b1220] p-4 text-sm text-slate-200"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-bold text-[#F0C75E]">
          Refunds (Demo) · {SUMMARY_LABELS[order.refundState]}
        </h3>
        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-300">
          <span>
            Refunded:{" "}
            <strong className="text-purple-200">{formatCents(order.refundedCents)}</strong>
          </span>
          {order.netPaidCents !== null && (
            <span>
              Net paid: <strong className="text-white">{formatCents(order.netPaidCents)}</strong>
            </span>
          )}
          <span>
            Available: <strong className="text-[#F0C75E]">{formatCents(availableRefund)}</strong>
          </span>
          {reservedRefund > 0 && (
            <span>
              Reserved: <strong className="text-amber-200">{formatCents(reservedRefund)}</strong>
            </span>
          )}
        </div>
      </div>

      {active &&
        active.status !== "verification" &&
        (typeBlocked || reservedRefund > maxRequestable) && (
          <p className="rounded border border-amber-400/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
            This request no longer matches the allowed refund type or amount. An Admin can{" "}
            {active.status === "review"
              ? "review it and adjust the amount if eligible, or reject it."
              : "revoke approval and review the request again."}
          </p>
        )}
      {order.hasActiveCancellation && (
        <p className="rounded border border-amber-400/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          {active
            ? "New refund requests are paused while a cancellation request is active. Process, verify, or revoke and reject this active refund before closing cancellation."
            : "New refund requests are paused while a cancellation request is active."}
        </p>
      )}

      {isSupport &&
        !active &&
        hasVerifiedPaid &&
        !order.hasActiveCancellation &&
        maxRefundable > 0 &&
        maxRequestable === 0 && (
          <p className="rounded border border-amber-400/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
            Uncancelled orders must keep a positive net paid balance (&gt; $0.00). Complete formal
            cancellation before refunding the remaining {formatCents(maxRefundable)}.
          </p>
        )}

      {isAdmin &&
        !active &&
        hasVerifiedPaid &&
        maxRequestable > 0 &&
        !order.hasActiveCancellation && (
          <p className="text-xs text-slate-400">
            Refund requests are created by Support and reviewed/approved by Admin (max allowed now:{" "}
            {formatCents(maxRequestable)}).
          </p>
        )}

      {canCreateRefund && (
        <form
          onSubmit={handleCreateSubmit}
          className="space-y-3 rounded-lg border border-white/10 bg-black/20 p-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-semibold text-slate-300">
              Create refund request (Support only · max allowed {formatCents(maxRequestable)}
              {isActiveUncancelledOrder ? "; cancel first for full refund" : ""})
            </p>
            <button
              type="button"
              onClick={() => {
                setRequestAmountInput((maxRequestable / 100).toFixed(2));
                setCreateOpId(createRefundOperationId());
                setError("");
              }}
              className="cursor-pointer text-xs font-semibold text-[#F0C75E] underline"
            >
              Fill max ({formatCents(maxRequestable)})
            </button>
          </div>

          <div className="grid gap-2.5 sm:grid-cols-2">
            <label
              htmlFor={`${idPrefix}-type`}
              className="flex flex-col gap-1 text-xs text-slate-300"
            >
              Refund type
              <select
                id={`${idPrefix}-type`}
                value={currentTypeAllowed ? refundType : defaultAllowedType}
                onChange={(e) => {
                  setRefundType(e.target.value as RefundType);
                  setCreateOpId(createRefundOperationId());
                  setError("");
                }}
                className={FIELD_CLASS}
              >
                {allowedTypes.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </label>

            <label
              htmlFor={`${idPrefix}-req-amount`}
              className="flex flex-col gap-1 text-xs text-slate-300"
            >
              Requested amount (USD)
              <input
                id={`${idPrefix}-req-amount`}
                type="text"
                inputMode="decimal"
                placeholder="e.g. 90 or 70.00"
                value={requestAmountInput}
                onChange={(e) => {
                  setRequestAmountInput(e.target.value);
                  setCreateOpId(createRefundOperationId());
                  setError("");
                }}
                className={FIELD_CLASS}
              />
            </label>

            <label
              htmlFor={`${idPrefix}-req-reason`}
              className="flex flex-col gap-1 text-xs text-slate-300"
            >
              Refund reason
              <input
                id={`${idPrefix}-req-reason`}
                type="text"
                placeholder="Why this refund is requested"
                value={requestReason}
                onChange={(e) => {
                  setRequestReason(e.target.value);
                  setCreateOpId(createRefundOperationId());
                  setError("");
                }}
                className={FIELD_CLASS}
              />
            </label>

            <label
              htmlFor={`${idPrefix}-req-agreement`}
              className="flex flex-col gap-1 text-xs text-slate-300"
            >
              Negotiated agreement (internal basis)
              <input
                id={`${idPrefix}-req-agreement`}
                type="text"
                placeholder="e.g. Customer agreed to partial refund for unfulfilled item"
                value={agreement}
                onChange={(e) => {
                  setAgreement(e.target.value);
                  setCreateOpId(createRefundOperationId());
                  setError("");
                }}
                className={FIELD_CLASS}
              />
            </label>
          </div>

          <button
            type="submit"
            className="cursor-pointer rounded bg-[#F0C75E] px-4 py-2 text-xs font-bold text-[#101827] hover:bg-[#f7d77f]"
          >
            Submit Refund Request
          </button>
        </form>
      )}

      {active && (
        <div className="space-y-3 rounded-lg border border-purple-400/35 bg-purple-500/10 p-3 text-xs text-purple-100">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <strong className="text-sm text-white">
              Active Refund · {REFUND_STATUS_LABELS[active.status]}
            </strong>
            <span className="text-purple-200/90">
              {active.type} · Requested by {active.actor.name}
            </span>
          </div>

          <div className="grid gap-2 rounded bg-black/25 p-2.5 sm:grid-cols-2">
            <p>
              Original requested:{" "}
              <strong className="text-white">{formatCents(active.requestedCents)}</strong>
            </p>
            {activeApproval && activeApproval.approvedCents !== null && (
              <p>
                Locked approved (v{activeApproval.version}):{" "}
                <strong className="text-emerald-300">
                  {formatCents(activeApproval.approvedCents)}
                </strong>
                {activeApproval.approvedCents !== active.requestedCents && (
                  <span className="ml-1.5 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-200">
                    Adjusted by Admin
                  </span>
                )}
              </p>
            )}
            <p className="sm:col-span-2 text-slate-200">Reason: {active.reason}</p>
            <p className="sm:col-span-2 text-slate-300">Agreement: {active.agreement}</p>
            {activeApproval?.reason && (
              <p className="sm:col-span-2 text-amber-200">
                Admin decision note (v{activeApproval.version}): {activeApproval.reason}
                {activeApproval.customerReconfirmed ? " · Customer reconfirmed" : ""}
              </p>
            )}
          </div>

          {isAdmin && active.status === "review" && (
            <form
              onSubmit={handleApproveSubmit}
              className="space-y-2.5 rounded-lg border border-white/15 bg-black/30 p-3"
            >
              <p className="font-semibold text-amber-200">
                Admin Review · Approve as requested, adjust amount (up to{" "}
                {formatCents(maxRequestable)}), or reject
              </p>
              <div className="grid gap-2.5 sm:grid-cols-2">
                <label
                  htmlFor={`${idPrefix}-approve-amount`}
                  className="flex flex-col gap-1 text-xs text-slate-200"
                >
                  Approved amount (USD)
                  <input
                    id={`${idPrefix}-approve-amount`}
                    type="text"
                    inputMode="decimal"
                    value={approvedAmountInput}
                    onChange={(e) => {
                      setApprovedAmountInput(e.target.value);
                      setApproveOpId(createRefundOperationId());
                      setError("");
                    }}
                    className={FIELD_CLASS}
                  />
                </label>

                <label
                  htmlFor={`${idPrefix}-approve-reason`}
                  className="flex flex-col gap-1 text-xs text-slate-200"
                >
                  Decision note {isAmountAdjusted ? "(required for adjustment)" : "(optional)"}
                  <input
                    id={`${idPrefix}-approve-reason`}
                    type="text"
                    placeholder="Reason for adjusting or approving"
                    value={approveReason}
                    onChange={(e) => {
                      setApproveReason(e.target.value);
                      setApproveOpId(createRefundOperationId());
                      setError("");
                    }}
                    className={FIELD_CLASS}
                  />
                </label>
              </div>

              {isAmountAdjusted && (
                <label className="flex items-center gap-2 text-xs text-amber-100">
                  <input
                    type="checkbox"
                    checked={customerReconfirmed}
                    onChange={(e) => {
                      setCustomerReconfirmed(e.target.checked);
                      setApproveOpId(createRefundOperationId());
                    }}
                  />
                  Customer has been re-contacted and confirmed this adjusted amount
                </label>
              )}

              <div className="flex flex-wrap gap-2">
                <button
                  type="submit"
                  disabled={typeBlocked}
                  className="cursor-pointer rounded bg-emerald-500 px-3.5 py-1.5 text-xs font-bold text-[#0b1220] hover:bg-emerald-400"
                >
                  {isAmountAdjusted ? "Approve Adjusted Amount" : "Approve Refund"}
                </button>
                <button
                  type="button"
                  onClick={() => setDialog({ kind: "reject", request: active })}
                  className="cursor-pointer rounded border border-rose-400/50 px-3 py-1.5 text-xs font-bold text-rose-200 hover:bg-rose-500/15"
                >
                  Reject Request
                </button>
              </div>
            </form>
          )}

          {(active.status === "approved" || active.status === "failed") && activeApproval && (
            <form
              onSubmit={handleExecuteSubmit}
              className="space-y-2.5 rounded-lg border border-white/15 bg-black/30 p-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-semibold text-emerald-200">
                  {active.status === "failed"
                    ? "Previous execution failed · Retry using locked approval amount"
                    : "Record simulated refund execution"}
                </p>
                <span className="rounded bg-emerald-500/20 px-2 py-0.5 font-mono text-[11px] font-bold text-emerald-200">
                  Locked: {formatCents(activeApproval.approvedCents ?? 0)} (v
                  {activeApproval.version})
                </span>
              </div>

              <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                <label
                  htmlFor={`${idPrefix}-exec-channel`}
                  className="flex flex-col gap-1 text-xs text-slate-200"
                >
                  Refund channel
                  <select
                    id={`${idPrefix}-exec-channel`}
                    value={execChannel}
                    onChange={(e) => {
                      setExecChannel(e.target.value);
                      setExecOpId(createRefundOperationId());
                      setError("");
                    }}
                    className={FIELD_CLASS}
                  >
                    {PAYMENT_CHANNELS.map((item) => (
                      <option key={item} value={item}>
                        {item}
                      </option>
                    ))}
                  </select>
                </label>

                <label
                  htmlFor={`${idPrefix}-exec-result`}
                  className="flex flex-col gap-1 text-xs text-slate-200"
                >
                  Simulated outcome
                  <select
                    id={`${idPrefix}-exec-result`}
                    value={execResult}
                    onChange={(e) => {
                      setExecResult(e.target.value as RefundExecutionOutcome);
                      setExecOpId(createRefundOperationId());
                      setError("");
                    }}
                    className={FIELD_CLASS}
                  >
                    <option value="success">Success (Simulated)</option>
                    <option value="unknown">Unknown · Pending Verification</option>
                    <option value="failed">Failed (Simulated)</option>
                  </select>
                </label>

                <label
                  htmlFor={`${idPrefix}-exec-ref`}
                  className="flex flex-col gap-1 text-xs text-slate-200"
                >
                  External reference (optional)
                  <input
                    id={`${idPrefix}-exec-ref`}
                    type="text"
                    placeholder="Optional payout ref"
                    value={execRef}
                    onChange={(e) => {
                      setExecRef(e.target.value);
                      setExecOpId(createRefundOperationId());
                      setError("");
                    }}
                    className={FIELD_CLASS}
                  />
                </label>

                <label
                  htmlFor={`${idPrefix}-exec-note`}
                  className="flex flex-col gap-1 text-xs text-slate-200"
                >
                  Internal note (optional)
                  <input
                    id={`${idPrefix}-exec-note`}
                    type="text"
                    placeholder="Hidden from customers"
                    value={execNote}
                    onChange={(e) => {
                      setExecNote(e.target.value);
                      setExecOpId(createRefundOperationId());
                      setError("");
                    }}
                    className={FIELD_CLASS}
                  />
                </label>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="submit"
                  disabled={typeBlocked || reservedRefund > maxRequestable}
                  className="cursor-pointer rounded bg-[#F0C75E] px-3.5 py-1.5 text-xs font-bold text-[#101827] hover:bg-[#f7d77f]"
                >
                  {active.status === "failed"
                    ? "Retry Refund Execution"
                    : "Record Refund Execution"}
                </button>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => setDialog({ kind: "revoke", request: active })}
                    className="cursor-pointer rounded border border-amber-400/50 px-3 py-1.5 text-xs font-bold text-amber-200 hover:bg-amber-500/15"
                  >
                    Revoke Approval
                  </button>
                )}
              </div>
            </form>
          )}

          {active.status === "verification" && pendingExec && (
            <div className="space-y-2.5 rounded-lg border border-amber-400/45 bg-amber-500/15 p-3 text-amber-100">
              <p className="font-semibold">
                Pending Verification · External outcome for {formatCents(pendingExec.cents)} (v
                {pendingExec.approvalVersion}) is unknown. Do not retry until verified.
              </p>
              <label
                htmlFor={`${idPrefix}-verify-note`}
                className="flex flex-col gap-1 text-xs text-amber-100"
              >
                Verification note (required)
                <input
                  id={`${idPrefix}-verify-note`}
                  type="text"
                  placeholder="How the external refund result was confirmed"
                  value={verifyNote}
                  onChange={(e) => {
                    setVerifyNote(e.target.value);
                    setVerifyOpId(createRefundOperationId());
                    setError("");
                  }}
                  className={FIELD_CLASS}
                />
              </label>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => handleVerify("success")}
                  className="cursor-pointer rounded bg-emerald-500 px-3.5 py-1.5 text-xs font-bold text-[#0b1220] hover:bg-emerald-400"
                >
                  Confirm Refund Succeeded
                </button>
                <button
                  type="button"
                  onClick={() => handleVerify("failed")}
                  className="cursor-pointer rounded bg-rose-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-rose-500"
                >
                  Confirm Refund Failed
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {requests.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-xs font-semibold text-slate-400">
            Refund history (staff view · append order)
          </p>
          <ol className="space-y-2">
            {requests.map((entry) => (
              <li
                key={entry.id}
                className="space-y-1.5 rounded-lg border border-white/10 bg-black/25 px-3 py-2 text-xs text-slate-200"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <strong className="text-white">
                    {entry.type} · {REFUND_STATUS_LABELS[entry.status]}
                  </strong>
                  <span className="text-slate-400">
                    {entry.actor.name} · {new Date(entry.at).toLocaleString()}
                  </span>
                </div>
                <p>
                  Requested:{" "}
                  <strong className="text-white">{formatCents(entry.requestedCents)}</strong> ·
                  Reason: {entry.reason} · Agreement: {entry.agreement}
                </p>
                {entry.decisions.length > 0 && (
                  <ul className="space-y-1 border-l-2 border-white/15 pl-2.5 text-slate-300">
                    {entry.decisions.map((decision) => (
                      <li key={decision.id}>
                        <span className="font-semibold text-amber-200">
                          v{decision.version} {decision.decision}
                        </span>
                        {decision.approvedCents !== null
                          ? ` (${formatCents(decision.approvedCents)})`
                          : ""}{" "}
                        by {decision.actor.name}
                        {decision.reason ? ` — ${decision.reason}` : ""}
                      </li>
                    ))}
                  </ul>
                )}
                {entry.executions.length > 0 && (
                  <ul className="space-y-1 border-l-2 border-purple-400/35 pl-2.5 text-slate-300">
                    {entry.executions.map((exec) => (
                      <li key={exec.id}>
                        Exec v{exec.approvalVersion}: {formatCents(exec.cents)} via {exec.channel} ·{" "}
                        <strong className="text-white">{exec.result}</strong> by {exec.actor.name}
                        {exec.reference ? ` · Ref ${exec.reference}` : ""}
                        {exec.note ? ` · Note: ${exec.note}` : ""}
                        {exec.verification && (
                          <span className="block text-emerald-200">
                            Verified {exec.verification.outcome} by {exec.verification.actor.name}:{" "}
                            {exec.verification.note}
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ol>
        </div>
      )}

      {notice && (
        <p role="status" className="text-xs text-emerald-300">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" className="text-xs text-rose-300">
          {error}
        </p>
      )}

      {dialog && (
        <ReasonDialog
          title={
            dialog.kind === "reject"
              ? `Reject refund request for ${order.order_no}?`
              : `Revoke refund approval for ${order.order_no}?`
          }
          action={dialog.kind === "reject" ? "Reject Refund" : "Revoke Approval"}
          missingReason={
            dialog.kind === "reject"
              ? "Enter a reason for rejecting this refund request."
              : "Enter a reason for revoking this approval."
          }
          onDismiss={() => setDialog(null)}
          onConfirm={handleDialogConfirm}
        />
      )}
    </section>
  );
}
