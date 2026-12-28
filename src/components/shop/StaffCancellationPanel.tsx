import { useId, useState } from "react";
import {
  completeCancellation,
  createCancellationOperationId,
  haltOrderForCancellation,
  rejectCancellationRequest,
  requestCancellation,
  type OrderRecord,
} from "@/lib/ordersApi";
import {
  activeRefundBlocksTransitionError,
  blockingActiveRefundForStatus,
  type CancellationRequest,
  type CancellationStatus,
} from "@/lib/trade";
import ReasonDialog from "./ReasonDialog";
import { useDraftGuard } from "./useDraftGuard";

const FIELD_CLASS =
  "min-w-0 w-full rounded border border-white/20 bg-[#101827] px-2.5 py-2 text-sm text-white outline-none focus:border-[#F0C75E]";

const STATUS_LABELS: Record<CancellationStatus, string> = {
  requested: "Cancellation Requested",
  approved: "Service Halted · Confirm Cancellation",
  completed: "Cancellation Completed",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
};

type DialogAction =
  | { kind: "request" }
  | { kind: "reject"; request: CancellationRequest }
  | { kind: "complete"; request: CancellationRequest };

interface StaffCancellationPanelProps {
  order: OrderRecord;
  saved: (order: OrderRecord) => void;
}

function isStaffCancellations(
  entries: OrderRecord["cancellations"],
): entries is CancellationRequest[] {
  return entries.every((entry) => "operationId" in entry);
}

export default function StaffCancellationPanel({ order, saved }: StaffCancellationPanelProps) {
  const idPrefix = useId();
  const [haltReason, setHaltReason] = useState("");
  const [progressNote, setProgressNote] = useState("");
  const [haltOperationId, setHaltOperationId] = useState(() => createCancellationOperationId());
  const [dialog, setDialog] = useState<DialogAction | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const hasHaltDraft = Boolean(haltReason.trim() || progressNote.trim());
  useDraftGuard(`cancel:${order.id}`, hasHaltDraft);

  const requests = isStaffCancellations(order.cancellations) ? order.cancellations : [];
  const active = requests.find(
    (entry) => entry.status === "requested" || entry.status === "approved",
  );
  const isClosed = order.status === "completed" || order.status === "cancelled";

  // Unpaid/unstarted directly-cancellable orders with no cancellation history use the Status dropdown directly.
  if (order.canDirectCancel && requests.length === 0) return null;
  if (isClosed && requests.length === 0) return null;

  const canStaffRequest = !isClosed && !active && !order.canDirectCancel;
  const showHaltForm =
    Boolean(active) &&
    active?.status === "requested" &&
    active.requiresHalt &&
    order.fulfillment === "in_progress";
  const blockedByPendingCorrection = order.hasPendingCorrection;
  const blockingRefund = blockingActiveRefundForStatus(order.refunds, "cancelled");
  const blockedByActiveRefund = Boolean(blockingRefund);
  const canCompleteNow =
    Boolean(active) &&
    !blockedByPendingCorrection &&
    !blockedByActiveRefund &&
    ((!active?.requiresHalt && active?.status === "requested") ||
      (Boolean(active?.requiresHalt) &&
        active?.status === "approved" &&
        order.fulfillment === "halted"));

  function handleHaltSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!active) return;
    setError("");
    setNotice("");

    const res = haltOrderForCancellation({
      orderId: order.id,
      requestId: active.id,
      operationId: haltOperationId,
      reason: haltReason,
      progressNote,
    });
    if (!res.ok || !res.order) {
      setError(res.error || "Could not halt service.");
      return;
    }

    setHaltReason("");
    setProgressNote("");
    setHaltOperationId(createCancellationOperationId());
    setNotice("Service halted. Confirm cancellation once handoff is complete.");
    saved(res.order);
  }

  function handleDialogConfirm(reason: string) {
    if (!dialog) return;
    setError("");
    setNotice("");
    const opId = createCancellationOperationId();

    if (dialog.kind === "request") {
      const res = requestCancellation({
        orderId: order.id,
        operationId: opId,
        reason,
      });
      setDialog(null);
      if (!res.ok || !res.order) {
        setError(res.error || "Could not submit cancellation request.");
        return;
      }
      setNotice("Cancellation request submitted.");
      saved(res.order);
      return;
    }

    if (dialog.kind === "reject") {
      const res = rejectCancellationRequest({
        orderId: order.id,
        requestId: dialog.request.id,
        operationId: opId,
        reason,
      });
      setDialog(null);
      if (!res.ok || !res.order) {
        setError(res.error || "Could not reject cancellation request.");
        return;
      }
      setNotice("Cancellation request rejected. Order processing resumed.");
      saved(res.order);
      return;
    }

    if (dialog.kind === "complete") {
      const res = completeCancellation({
        orderId: order.id,
        requestId: dialog.request.id,
        operationId: opId,
        reason,
      });
      setDialog(null);
      if (!res.ok || !res.order) {
        setError(res.error || "Could not complete cancellation.");
        return;
      }
      setNotice("Order cancellation confirmed and completed.");
      saved(res.order);
    }
  }

  const dialogProps = dialog
    ? dialog.kind === "request"
      ? {
          title: `Request cancellation for ${order.order_no}?`,
          action: "Submit request",
          missingReason: "Enter a cancellation request reason.",
        }
      : dialog.kind === "reject"
        ? {
            title: `Reject cancellation request for ${order.order_no}?`,
            action: "Reject request",
            missingReason: "Enter a reason for rejecting this cancellation request.",
          }
        : {
            title: `Confirm cancellation complete for ${order.order_no}?`,
            action: "Confirm Cancellation",
            missingReason: "Enter a confirmation reason for completing cancellation.",
          }
    : null;

  const headingStatus = active
    ? STATUS_LABELS[active.status]
    : requests.some((entry) => entry.status === "completed")
      ? "Cancellation Completed"
      : "No Active Request";

  return (
    <section
      aria-label={`Cancellation workflow for ${order.order_no}`}
      className="mt-4 space-y-3 rounded-xl border border-white/15 bg-[#0b1220] p-4 text-sm text-slate-200"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-bold text-[#F0C75E]">Cancellation · {headingStatus}</h3>
        {canStaffRequest && (
          <button
            type="button"
            onClick={() => setDialog({ kind: "request" })}
            className="cursor-pointer rounded-full border border-rose-400/50 bg-rose-500/15 px-3 py-1.5 text-xs font-bold text-rose-100 hover:bg-rose-500/25"
          >
            Request Cancellation
          </button>
        )}
      </div>

      {active && (
        <div className="space-y-3 rounded-lg border border-amber-400/35 bg-amber-500/10 p-3 text-xs text-amber-100">
          <p className="font-semibold">
            {active.status === "approved"
              ? blockedByPendingCorrection && blockedByActiveRefund
                ? "Service is halted — resolve pending payment corrections and the active refund below before confirming cancellation."
                : blockedByPendingCorrection
                  ? "Service is halted — resolve pending payment corrections before confirming cancellation."
                  : blockedByActiveRefund
                    ? "Service is halted — resolve the active refund below before confirming cancellation."
                    : "Service is halted — confirm cancellation below to close this order."
              : blockedByPendingCorrection && blockedByActiveRefund
                ? "Active cancellation request — new payments and new refunds are paused. Resolve pending payment corrections and the active refund before closing cancellation."
                : blockedByPendingCorrection
                  ? "Active cancellation request — new payments are paused. Admin must resolve pending payment corrections before closing cancellation."
                  : blockedByActiveRefund
                    ? "Active cancellation request — new payments and new refunds are paused. Resolve the active refund below before closing cancellation."
                    : "Active cancellation request — fulfillment transitions, new payments, and direct reversals are paused until resolved."}
          </p>
          <p className="text-slate-100">
            Requested by <strong>{active.actor.name}</strong> ({active.actor.role}) ·{" "}
            {new Date(active.at).toLocaleString()}
          </p>
          <p className="text-slate-200">Reason: {active.reason}</p>

          {active.halt && (
            <div className="rounded border border-rose-400/35 bg-rose-500/15 p-2.5 text-rose-100">
              <p className="font-semibold">
                Halted by {active.halt.actor.name} · {new Date(active.halt.at).toLocaleString()}
              </p>
              <p className="mt-0.5">Halt reason: {active.halt.reason}</p>
              <p className="mt-0.5">Fulfilled progress: {active.halt.progressNote}</p>
            </div>
          )}

          {showHaltForm && (
            <form
              onSubmit={handleHaltSubmit}
              className="space-y-2.5 rounded-lg border border-white/15 bg-black/30 p-3"
            >
              <p className="font-semibold text-rose-200">
                In-progress order: halt fulfillment and record completed work before confirming
                cancellation.
              </p>
              <div className="grid gap-2.5 sm:grid-cols-2">
                <label
                  htmlFor={`${idPrefix}-halt-reason`}
                  className="flex flex-col gap-1 text-xs text-slate-200"
                >
                  Halt reason
                  <input
                    id={`${idPrefix}-halt-reason`}
                    type="text"
                    placeholder="Why service is being halted"
                    value={haltReason}
                    onChange={(e) => {
                      setHaltReason(e.target.value);
                      setHaltOperationId(createCancellationOperationId());
                      setError("");
                    }}
                    className={FIELD_CLASS}
                  />
                </label>
                <label
                  htmlFor={`${idPrefix}-progress`}
                  className="flex flex-col gap-1 text-xs text-slate-200"
                >
                  Fulfilled progress record
                  <input
                    id={`${idPrefix}-progress`}
                    type="text"
                    placeholder="e.g. Completed 2 of 5 sessions"
                    value={progressNote}
                    onChange={(e) => {
                      setProgressNote(e.target.value);
                      setHaltOperationId(createCancellationOperationId());
                      setError("");
                    }}
                    className={FIELD_CLASS}
                  />
                </label>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="submit"
                  className="cursor-pointer rounded bg-rose-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-rose-500"
                >
                  Halt Service
                </button>
                <button
                  type="button"
                  onClick={() => setDialog({ kind: "reject", request: active })}
                  className="cursor-pointer rounded border border-white/25 px-3 py-1.5 text-xs font-bold text-slate-100 hover:border-white/50"
                >
                  Reject Request
                </button>
              </div>
            </form>
          )}

          {blockedByPendingCorrection && (
            <p className="rounded border border-rose-400/40 bg-rose-500/15 px-2.5 py-2 text-xs font-semibold text-rose-100">
              Pending payment correction requests must be resolved (rejected or reversed before
              start) before confirming cancellation.
            </p>
          )}

          {blockingRefund && (
            <p className="rounded border border-rose-400/40 bg-rose-500/15 px-2.5 py-2 text-xs font-semibold text-rose-100">
              {activeRefundBlocksTransitionError(blockingRefund, "cancelled")}
            </p>
          )}

          {!showHaltForm && (
            <div className="flex flex-wrap gap-2">
              {canCompleteNow && (
                <button
                  type="button"
                  onClick={() => setDialog({ kind: "complete", request: active })}
                  className="cursor-pointer rounded bg-rose-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-rose-500"
                >
                  {active.status === "approved"
                    ? "Confirm Cancellation Complete"
                    : "Approve & Complete Cancellation"}
                </button>
              )}
              {active.status === "requested" && (
                <button
                  type="button"
                  onClick={() => setDialog({ kind: "reject", request: active })}
                  className="cursor-pointer rounded border border-white/25 px-3 py-1.5 text-xs font-bold text-slate-100 hover:border-white/50"
                >
                  Reject Request
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {requests.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-xs font-semibold text-slate-400">
            Cancellation history (staff view · append order)
          </p>
          <ol className="space-y-2">
            {requests.map((entry) => (
              <li
                key={entry.id}
                className="rounded-lg border border-white/10 bg-black/25 px-3 py-2 text-xs text-slate-200"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <strong className="text-white">{STATUS_LABELS[entry.status]}</strong>
                  <span className="text-slate-400">
                    {entry.actor.name} ({entry.actor.role}) · {new Date(entry.at).toLocaleString()}
                  </span>
                </div>
                <p className="mt-1 text-slate-300">Request reason: {entry.reason}</p>
                {entry.halt && (
                  <p className="mt-1 text-rose-200">
                    Halted ({entry.halt.actor.name}): {entry.halt.reason} · Progress:{" "}
                    {entry.halt.progressNote}
                  </p>
                )}
                {entry.resolution && (
                  <p className="mt-1 text-slate-300">
                    Resolution ({entry.resolution.decision} by {entry.resolution.actor.name}):{" "}
                    {entry.resolution.reason || "No note"}
                  </p>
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

      {dialog && dialogProps && (
        <ReasonDialog
          title={dialogProps.title}
          action={dialogProps.action}
          missingReason={dialogProps.missingReason}
          onDismiss={() => setDialog(null)}
          onConfirm={handleDialogConfirm}
        />
      )}
    </section>
  );
}
