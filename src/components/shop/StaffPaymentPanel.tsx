import { useId, useState } from "react";
import {
  createPaymentOperationId,
  PAYMENT_CHANNELS,
  parsePaymentUsdToCents,
  recordPayment,
  rejectPaymentCorrection,
  requestPaymentCorrection,
  reversePayment,
  startOrderWithException,
  type OrderRecord,
} from "@/lib/ordersApi";
import type { PaymentCorrectionRequest, Receipt, Reversal } from "@/lib/trade";
import { formatCents } from "./quoteDraft";
import ReasonDialog from "./ReasonDialog";
import { useDraftGuard } from "./useDraftGuard";

const FIELD_CLASS =
  "min-w-0 w-full rounded border border-white/20 bg-[#101827] px-2.5 py-2 text-sm text-white outline-none focus:border-[#F0C75E]";

const PAYMENT_STATUS_LABEL: Record<OrderRecord["payment"], string> = {
  unpaid: "Unpaid",
  partial: "Partially Paid",
  paid: "Paid in Full",
  exempt: "No Payment Required",
  unverified: "Unverified Legacy Payment",
};

type DialogAction =
  | { kind: "request_correction"; receipt: Receipt }
  | { kind: "reverse_direct"; receipt: Receipt }
  | { kind: "approve_reverse"; receipt: Receipt; request: PaymentCorrectionRequest }
  | { kind: "reject_correction"; request: PaymentCorrectionRequest }
  | { kind: "exception_start" };

interface StaffPaymentPanelProps {
  order: OrderRecord;
  role?: string;
  saved: (order: OrderRecord) => void;
}

function isStaffLedgerEntries(entries: OrderRecord["payments"]): entries is (Receipt | Reversal)[] {
  return entries.every((entry) => "operationId" in entry);
}

export default function StaffPaymentPanel({ order, role, saved }: StaffPaymentPanelProps) {
  const idPrefix = useId();
  const isAdmin = role === "admin";
  const [amountInput, setAmountInput] = useState("");
  const [channel, setChannel] = useState<string>(PAYMENT_CHANNELS[0]);
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [correctsReceiptId, setCorrectsReceiptId] = useState("");
  const [operationId, setOperationId] = useState(() => createPaymentOperationId());
  const [dialog, setDialog] = useState<DialogAction | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const hasDraft = Boolean(
    amountInput.trim() || reference.trim() || note.trim() || correctsReceiptId,
  );
  useDraftGuard(`payment:${order.id}`, hasDraft);

  const ledgerEntries = isStaffLedgerEntries(order.payments) ? order.payments : [];
  const reversedIds = new Set(
    ledgerEntries
      .filter((entry): entry is Reversal => entry.kind === "reversal")
      .map((r) => r.reverses),
  );
  const reversedReceipts = ledgerEntries.filter(
    (entry): entry is Receipt => entry.kind === "receipt" && reversedIds.has(entry.id),
  );
  const corrections = order.paymentCorrections ?? [];
  const openCorrectionByReceipt = new Map(
    corrections.filter((req) => !req.resolution).map((req) => [req.receiptId, req]),
  );

  const isClosed = order.status === "completed" || order.status === "cancelled";
  const frozenByCancellation = order.hasActiveCancellation;
  const canCollect =
    !isClosed &&
    !frozenByCancellation &&
    !order.quote.exempt &&
    !order.has_quote_items &&
    order.payment !== "unverified" &&
    order.quote.ready &&
    !order.quote.needsConfirm &&
    order.remainingCents !== null &&
    order.remainingCents > 0;

  const canModifyBeforeStart =
    order.fulfillment === "pending" && !isClosed && !frozenByCancellation && !order.hasActiveRefund;
  const canResolvePendingCorrectionByReversal =
    order.fulfillment === "pending" && !isClosed && !order.hasActiveRefund;
  const canExceptionStart =
    isAdmin &&
    !frozenByCancellation &&
    order.status === "pending" &&
    order.fulfillment === "pending" &&
    order.payment === "partial" &&
    (order.netPaidCents ?? 0) > 0 &&
    order.quote.locked &&
    !order.hasPendingCorrection;

  function updateDraft(next: () => void) {
    next();
    setOperationId(createPaymentOperationId());
    setError("");
    setNotice("");
  }

  function handleRecordPayment(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    setNotice("");

    const cents = parsePaymentUsdToCents(amountInput);
    if (cents === null) {
      setError("Enter a positive USD amount with at most 2 decimal places.");
      return;
    }

    const res = recordPayment({
      orderId: order.id,
      quoteVersion: order.quote.version,
      operationId,
      cents,
      channel,
      reference: reference || undefined,
      note: note || undefined,
      correctsReceiptId: correctsReceiptId || undefined,
    });
    if (!res.ok || !res.order) {
      setError(res.error || "Could not record payment.");
      return;
    }

    setAmountInput("");
    setReference("");
    setNote("");
    setCorrectsReceiptId("");
    setOperationId(createPaymentOperationId());
    setNotice(res.replayed ? "Payment already recorded (idempotent replay)." : "Payment recorded.");
    saved(res.order);
  }

  function handleDialogConfirm(reason: string) {
    if (!dialog) return;
    setError("");
    setNotice("");
    const opId = createPaymentOperationId();

    if (dialog.kind === "request_correction") {
      const res = requestPaymentCorrection({
        orderId: order.id,
        receiptId: dialog.receipt.id,
        operationId: opId,
        reason,
      });
      setDialog(null);
      if (!res.ok || !res.order) {
        setError(res.error || "Could not submit correction request.");
        return;
      }
      setNotice("Correction request submitted for Admin review.");
      saved(res.order);
      return;
    }

    if (dialog.kind === "reject_correction") {
      const res = rejectPaymentCorrection({
        orderId: order.id,
        requestId: dialog.request.id,
        operationId: opId,
        reason,
      });
      setDialog(null);
      if (!res.ok || !res.order) {
        setError(res.error || "Could not reject correction request.");
        return;
      }
      setNotice("Correction request rejected.");
      saved(res.order);
      return;
    }

    if (dialog.kind === "reverse_direct" || dialog.kind === "approve_reverse") {
      const res = reversePayment({
        orderId: order.id,
        receiptId: dialog.receipt.id,
        operationId: opId,
        reason,
        ...(dialog.kind === "approve_reverse" ? { requestId: dialog.request.id } : {}),
      });
      setDialog(null);
      if (!res.ok || !res.order) {
        setError(res.error || "Could not reverse payment.");
        return;
      }
      setNotice("Payment reversed in full.");
      saved(res.order);
      return;
    }

    if (dialog.kind === "exception_start") {
      const res = startOrderWithException({
        orderId: order.id,
        quoteVersion: order.quote.version,
        operationId: opId,
        reason,
      });
      setDialog(null);
      if (!res.ok || !res.order) {
        setError(res.error || "Could not approve exception start.");
        return;
      }
      setNotice(
        "Exception start approved. Collect the remaining balance before marking Completed.",
      );
      saved(res.order);
    }
  }

  const dialogProps = dialog
    ? dialog.kind === "request_correction"
      ? {
          title: `Request correction for ${formatCents(dialog.receipt.cents)} receipt?`,
          action: "Submit request",
          missingReason: "Enter why this receipt needs correction.",
        }
      : dialog.kind === "reject_correction"
        ? {
            title: "Reject payment correction request?",
            action: "Reject request",
            missingReason: "Enter a rejection reason.",
          }
        : dialog.kind === "exception_start"
          ? {
              title: `Approve exception start for ${order.order_no}?`,
              action: "Approve & Start",
              missingReason: "Enter an internal reason for starting with a remaining balance.",
            }
          : {
              title: `Reverse ${formatCents(dialog.receipt.cents)} receipt in full?`,
              action: dialog.kind === "approve_reverse" ? "Approve & Reverse" : "Reverse receipt",
              missingReason: "Enter an internal reversal reason.",
            }
    : null;

  return (
    <section
      aria-label={`Simulated payments for ${order.order_no}`}
      className="mt-4 space-y-3 rounded-xl border border-white/15 bg-[#0b1220] p-4 text-sm text-slate-200"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-bold text-[#F0C75E]">
          Payments (Demo) · {PAYMENT_STATUS_LABEL[order.payment]}
        </h3>
        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-300">
          <span>
            Paid:{" "}
            <strong className="text-white">
              {order.paidCents === null ? "Unverified" : formatCents(order.paidCents)}
            </strong>
          </span>
          {order.remainingCents !== null && (
            <span>
              Remaining:{" "}
              <strong className="text-[#F0C75E]">{formatCents(order.remainingCents)}</strong>
            </span>
          )}
        </div>
      </div>

      {frozenByCancellation && (
        <p className="rounded border border-amber-400/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          {order.hasPendingCorrection
            ? "New payments, new correction requests, and direct reversals are paused while a cancellation request is active. Admin must resolve pending corrections below before completing cancellation."
            : "Payments, corrections, and reversals are paused while a cancellation request is active."}
        </p>
      )}

      {order.hasActiveRefund && (
        <p className="rounded border border-purple-400/40 bg-purple-500/10 px-3 py-2 text-xs text-purple-200">
          Payment corrections and reversals are paused while a refund request is active.
        </p>
      )}

      {order.hasPendingCorrection && (
        <p className="rounded border border-amber-400/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          Pending payment correction request — resolve before starting or completing fulfillment.
        </p>
      )}

      {order.exceptionStart && (
        <div className="rounded border border-sky-400/35 bg-sky-500/10 px-3 py-2 text-xs text-sky-100">
          <p className="font-semibold">
            Exception start approved by {order.exceptionStart.actor.name} (paid{" "}
            {formatCents(order.exceptionStart.paidCents)}, remaining{" "}
            {formatCents(order.exceptionStart.remainingCents)})
          </p>
          <p className="mt-0.5 text-sky-200/90">Reason: {order.exceptionStart.reason}</p>
          {order.payment === "partial" && (
            <p className="mt-1 font-semibold text-amber-200">
              Collect the full remaining balance before marking this order Completed.
            </p>
          )}
        </div>
      )}

      {canExceptionStart && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-amber-400/30 bg-amber-500/10 px-3 py-2">
          <p className="text-xs text-amber-100">
            Partial payment received ({formatCents(order.paidCents ?? 0)} /{" "}
            {formatCents(order.subtotalCents)}). Admin can approve an exception start with a reason.
          </p>
          <button
            type="button"
            onClick={() => setDialog({ kind: "exception_start" })}
            className="cursor-pointer rounded-full border border-amber-300/60 bg-amber-400/20 px-3 py-1.5 text-xs font-bold text-amber-100 hover:bg-amber-400/30"
          >
            Approve Exception Start
          </button>
        </div>
      )}

      {canCollect && (
        <form
          onSubmit={handleRecordPayment}
          className="space-y-3 rounded-lg border border-white/10 bg-black/20 p-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-semibold text-slate-300">
              Record simulated payment · Amount and channel required; reference and note optional
            </p>
            {order.remainingCents !== null && (
              <button
                type="button"
                onClick={() => {
                  const remaining = order.remainingCents;
                  if (remaining !== null) {
                    updateDraft(() => setAmountInput((remaining / 100).toFixed(2)));
                  }
                }}
                className="cursor-pointer text-xs font-semibold text-[#F0C75E] underline"
              >
                Fill remaining ({formatCents(order.remainingCents)})
              </button>
            )}
          </div>

          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            <label
              htmlFor={`${idPrefix}-amount`}
              className="flex flex-col gap-1 text-xs text-slate-300"
            >
              Amount (USD)
              <input
                id={`${idPrefix}-amount`}
                type="text"
                inputMode="decimal"
                placeholder="e.g. 50 or 50.00"
                value={amountInput}
                onChange={(e) => updateDraft(() => setAmountInput(e.target.value))}
                className={FIELD_CLASS}
              />
            </label>

            <label
              htmlFor={`${idPrefix}-channel`}
              className="flex flex-col gap-1 text-xs text-slate-300"
            >
              Simulated channel
              <select
                id={`${idPrefix}-channel`}
                value={channel}
                onChange={(e) => updateDraft(() => setChannel(e.target.value))}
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
              htmlFor={`${idPrefix}-ref`}
              className="flex flex-col gap-1 text-xs text-slate-300"
            >
              External reference (optional)
              <input
                id={`${idPrefix}-ref`}
                type="text"
                placeholder="Optional reference"
                value={reference}
                onChange={(e) => updateDraft(() => setReference(e.target.value))}
                className={FIELD_CLASS}
              />
            </label>

            <label
              htmlFor={`${idPrefix}-note`}
              className="flex flex-col gap-1 text-xs text-slate-300"
            >
              Internal note (optional)
              <input
                id={`${idPrefix}-note`}
                type="text"
                placeholder="Hidden from customers"
                value={note}
                onChange={(e) => updateDraft(() => setNote(e.target.value))}
                className={FIELD_CLASS}
              />
            </label>
          </div>

          {reversedReceipts.length > 0 && (
            <label
              htmlFor={`${idPrefix}-corrects`}
              className="flex flex-col gap-1 text-xs text-slate-300"
            >
              Link reversed receipt (optional; required if reusing its reference)
              <select
                id={`${idPrefix}-corrects`}
                value={correctsReceiptId}
                onChange={(e) => updateDraft(() => setCorrectsReceiptId(e.target.value))}
                className={FIELD_CLASS}
              >
                <option value="">None</option>
                {reversedReceipts.map((r) => (
                  <option key={r.id} value={r.id}>
                    {formatCents(r.cents)} · {r.channel}
                    {r.reference ? ` · Ref ${r.reference}` : ""}
                  </option>
                ))}
              </select>
            </label>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              className="cursor-pointer rounded bg-[#F0C75E] px-4 py-2 text-xs font-bold text-[#101827] hover:bg-[#f7d77f]"
            >
              Record Payment
            </button>
            {hasDraft && (
              <button
                type="button"
                onClick={() =>
                  updateDraft(() => {
                    setAmountInput("");
                    setReference("");
                    setNote("");
                    setCorrectsReceiptId("");
                  })
                }
                className="cursor-pointer text-xs text-slate-400 underline hover:text-white"
              >
                Clear draft
              </button>
            )}
          </div>
        </form>
      )}

      {ledgerEntries.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs font-semibold text-slate-400">
            Payment ledger (staff view · append order)
          </p>
          <ol className="space-y-2">
            {ledgerEntries.map((entry) => {
              if (entry.kind === "reversal") {
                return (
                  <li
                    key={entry.id}
                    className="rounded-lg border border-rose-400/25 bg-rose-500/10 px-3 py-2 text-xs text-rose-100"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold">Reversal −{formatCents(entry.cents)}</span>
                      <span className="text-rose-200/80">
                        {entry.actor.name} · {new Date(entry.at).toLocaleString()}
                      </span>
                    </div>
                    <p className="mt-1 text-rose-200">Reason: {entry.reason}</p>
                  </li>
                );
              }

              const isReversed = reversedIds.has(entry.id);
              const openReq = openCorrectionByReceipt.get(entry.id);
              return (
                <li
                  key={entry.id}
                  className="rounded-lg border border-white/10 bg-black/25 px-3 py-2 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="flex flex-wrap items-center gap-2">
                      <strong
                        className={isReversed ? "text-slate-400 line-through" : "text-emerald-300"}
                      >
                        +{formatCents(entry.cents)}
                      </strong>
                      <span className="text-slate-200">{entry.channel}</span>
                      {entry.reference && (
                        <span className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[11px] text-slate-200">
                          Ref: {entry.reference}
                        </span>
                      )}
                      {isReversed && (
                        <span className="rounded bg-rose-500/20 px-1.5 py-0.5 text-[11px] font-bold text-rose-200">
                          Reversed
                        </span>
                      )}
                    </span>
                    <span className="text-slate-400">
                      {entry.actor.name} · {new Date(entry.at).toLocaleString()}
                    </span>
                  </div>

                  {entry.note && <p className="mt-1 text-slate-300">Note: {entry.note}</p>}

                  {openReq && (
                    <div className="mt-2 rounded border border-amber-400/35 bg-amber-500/10 p-2 text-amber-100">
                      <p className="font-semibold">
                        Correction requested by {openReq.actor.name}: {openReq.reason}
                      </p>
                      {isAdmin && (
                        <div className="mt-2 flex flex-wrap gap-2">
                          {canResolvePendingCorrectionByReversal && (
                            <button
                              type="button"
                              onClick={() =>
                                setDialog({
                                  kind: "approve_reverse",
                                  receipt: entry,
                                  request: openReq,
                                })
                              }
                              className="cursor-pointer rounded bg-rose-500/80 px-2.5 py-1 font-bold text-white hover:bg-rose-500"
                            >
                              Approve &amp; Reverse
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              setDialog({ kind: "reject_correction", request: openReq })
                            }
                            className="cursor-pointer rounded border border-white/25 px-2.5 py-1 font-bold text-slate-100 hover:border-white/50"
                          >
                            Reject request
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {canModifyBeforeStart && !isReversed && !openReq && (
                    <div className="mt-2 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => setDialog({ kind: "request_correction", receipt: entry })}
                        className="cursor-pointer rounded border border-amber-400/40 px-2.5 py-1 font-semibold text-amber-200 hover:bg-amber-500/15"
                      >
                        Request correction
                      </button>
                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() => setDialog({ kind: "reverse_direct", receipt: entry })}
                          className="cursor-pointer rounded border border-rose-400/40 px-2.5 py-1 font-semibold text-rose-200 hover:bg-rose-500/15"
                        >
                          Reverse receipt
                        </button>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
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
