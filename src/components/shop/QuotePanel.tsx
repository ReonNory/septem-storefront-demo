import { useState } from "react";
import { acceptQuote, approveZero, publishQuote, type OrderRecord } from "@/lib/ordersApi";
import type { PriceInput } from "@/lib/trade";
import {
  buildQuoteDraft,
  formatCents,
  hasUnsavedQuoteDraft,
  initialPriceInputs,
} from "./quoteDraft";
import { useDraftGuard } from "./useDraftGuard";

const FIELD_CLASS = "min-w-0 w-full rounded border border-white/20 bg-[#101827] p-2 text-white";
const ACTION_CLASS =
  "rounded bg-[#F0C75E] px-4 py-2 font-bold text-[#101827] disabled:opacity-40";

interface QuotePanelProps {
  order: OrderRecord;
  role?: string;
  userId?: string;
  staff?: boolean;
  saved: (order: OrderRecord) => void;
}

function ReceiptSummary({
  paidCents,
  remainingCents,
  exempt,
  staff,
  migrationNote,
  role,
}: {
  paidCents: number | null;
  remainingCents: number | null;
  exempt: boolean;
  staff: boolean;
  migrationNote?: string;
  role?: string;
}) {
  const isStaff = role === "admin" || role === "support";
  return (
    <div className="mt-3 text-sm text-slate-200">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <p>Amount paid: {paidCents === null ? "Unverified" : formatCents(paidCents)}</p>
        {!staff && !exempt && remainingCents !== null && (
          <p className="text-slate-300">
            Remaining balance:{" "}
            <span
              className={
                remainingCents > 0
                  ? "font-semibold text-[#F0C75E]"
                  : "font-semibold text-emerald-300"
              }
            >
              {formatCents(remainingCents)}
            </span>
          </p>
        )}
      </div>
      {isStaff && migrationNote && <p className="mt-1 text-amber-200">{migrationNote}</p>}
    </div>
  );
}

function ZeroApprovalSection({
  authorName,
  zeroNote,
  version,
  isAdmin,
  isSelfApproval,
  approvalNote,
  onApprovalNoteChange,
  onApprove,
}: {
  authorName: string;
  zeroNote: string;
  version: number;
  isAdmin: boolean;
  isSelfApproval: boolean;
  approvalNote: string;
  onApprovalNoteChange: (value: string) => void;
  onApprove: () => void;
}) {
  return (
    <div className="space-y-2 break-words border-b border-white/10 pb-3">
      <p>
        Submitted by {authorName} · {zeroNote}
      </p>
      {isAdmin && (
        <>
          <p>
            {isSelfApproval
              ? "Self-approval · Explain why you are approving your own quote."
              : "Review the published zero-price order."}
          </p>
          <input
            className={FIELD_CLASS}
            aria-label="Approval note"
            placeholder="Internal approval note"
            value={approvalNote}
            onChange={(event) => onApprovalNoteChange(event.target.value)}
          />
          <button type="button" className={ACTION_CLASS} onClick={onApprove}>
            Approve zero-price quote v{version}
          </button>
        </>
      )}
    </div>
  );
}

function StaffQuoteEditor({
  items,
  priceInputs,
  reasons,
  notes,
  zeroNote,
  summaryText,
  isZeroDraft,
  onPriceChange,
  onReasonChange,
  onNoteChange,
  onZeroNoteChange,
  onPublish,
  onDiscard,
}: {
  items: OrderRecord["order_items"];
  priceInputs: string[];
  reasons: Record<string, PriceInput["reason"]>;
  notes: Record<string, string>;
  zeroNote: string;
  summaryText: string;
  isZeroDraft: boolean;
  onPriceChange: (index: number, value: string) => void;
  onReasonChange: (itemId: string, reason: PriceInput["reason"]) => void;
  onNoteChange: (itemId: string, note: string) => void;
  onZeroNoteChange: (value: string) => void;
  onPublish: () => void;
  onDiscard: () => void;
}) {
  return (
    <>
      <p className="text-xs text-slate-400">
        Edit unit prices in USD. Leave unresolved items blank for TBD. Changes stay private until
        published.
      </p>
      {items.map((item, index) => {
        const currentLabel =
          item.is_quote && !item.price_confirmed
            ? "TBD"
            : formatCents(Math.round(item.unit_price * 100));
        return (
          <div key={item.id} className="grid items-center gap-2 sm:grid-cols-[1fr_110px_180px]">
            <label htmlFor={`price-${item.id}`}>
              {item.product_name} × {item.quantity} · {currentLabel}
            </label>
            <input
              className={FIELD_CLASS}
              id={`price-${item.id}`}
              inputMode="decimal"
              placeholder={item.is_quote ? "Unit price" : "USD"}
              value={priceInputs[index]}
              onChange={(event) => onPriceChange(index, event.target.value)}
            />
            <select
              className={FIELD_CLASS}
              aria-label={`Reason for ${item.product_name}`}
              value={reasons[item.id] ?? ""}
              onChange={(event) =>
                onReasonChange(item.id, (event.target.value || undefined) as PriceInput["reason"])
              }
            >
              <option value="">Select reason</option>
              <option>Negotiated Price</option>
              <option>Other</option>
            </select>
            {reasons[item.id] === "Other" && (
              <input
                className={`${FIELD_CLASS} sm:col-span-3`}
                placeholder="Internal explanation"
                value={notes[item.id] ?? ""}
                onChange={(event) => onNoteChange(item.id, event.target.value)}
              />
            )}
          </div>
        );
      })}
      <p aria-live="polite">{summaryText}</p>
      {isZeroDraft && (
        <input
          className={FIELD_CLASS}
          placeholder="Reason for entire zero-price order"
          value={zeroNote}
          onChange={(event) => onZeroNoteChange(event.target.value)}
        />
      )}
      <button type="button" className={ACTION_CLASS} onClick={onPublish}>
        Publish quote
      </button>
      <button type="button" className="ml-3 underline" onClick={onDiscard}>
        Discard
      </button>
    </>
  );
}

function CustomerConfirmSection({
  needsConfirm,
  onConfirm,
}: {
  needsConfirm: boolean;
  onConfirm: () => void;
}) {
  return (
    <>
      <p>
        {needsConfirm ? "Review this offer before proceeding." : "Confirmation is optional."}{" "}
        Confirming permanently locks the price and services. Additions require a new order.
      </p>
      <button type="button" className={ACTION_CLASS} onClick={onConfirm}>
        Confirm Final Price
      </button>
    </>
  );
}

export default function QuotePanel({
  order,
  role,
  userId,
  saved,
  staff = false,
}: QuotePanelProps) {
  const { quote, order_items: items, id } = order;
  const [priceInputs, setPriceInputs] = useState(() => initialPriceInputs(items));
  const [reasons, setReasons] = useState<Record<string, PriceInput["reason"]>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [zeroNote, setZeroNote] = useState("");
  const [approvalNote, setApprovalNote] = useState("");
  const [error, setError] = useState("");

  const isEditing = staff && order.status === "pending" && !quote.locked;
  const quoteDirty =
    isEditing && hasUnsavedQuoteDraft(items, priceInputs, reasons, notes, zeroNote);
  useDraftGuard(`quote:${id}`, quoteDirty || (isEditing && approvalNote !== ""));

  const draft = buildQuoteDraft(items, priceInputs, reasons, notes, order.subtotalCents);
  const isSelfApproval = order.review?.author.id === userId;

  function applyResult(result: { ok: boolean; order?: OrderRecord; error?: string }) {
    if (result.ok && result.order) saved(result.order);
    else setError(result.error ?? "Could not save.");
  }

  function handleApprove() {
    if (
      quoteDirty &&
      !window.confirm("Discard unpublished price edits and approve the published quote?")
    ) {
      return;
    }
    applyResult(approveZero(id, quote.version, approvalNote));
  }

  function handlePublish() {
    if (
      approvalNote &&
      !window.confirm("Discard the approval note and publish a new quote?")
    ) {
      return;
    }
    applyResult(publishQuote(id, quote.version, draft.rows, zeroNote));
  }

  function handleDiscard() {
    setPriceInputs(initialPriceInputs(items));
    setReasons({});
    setNotes({});
    setError("");
    setZeroNote("");
    setApprovalNote("");
  }

  const receipt = (
    <ReceiptSummary
      paidCents={order.paidCents}
      remainingCents={order.remainingCents}
      exempt={order.quote.exempt}
      staff={staff}
      migrationNote={order.migrationNote}
      role={role}
    />
  );

  if (order.status !== "pending") return receipt;

  const showPriceChangeBanner =
    quote.ready && quote.baseline !== null && quote.baseline !== order.subtotalCents;
  const canCustomerConfirm =
    !staff && role === "customer" && userId === order.user_id && quote.ready && !quote.locked;

  return (
    <section className="mt-4 space-y-3 rounded-xl border border-[#F0C75E]/30 bg-[#0b1220] p-4 text-sm text-slate-200">
      <h3 className="font-bold text-[#F0C75E]">
        Quote v{quote.version} · {quote.message}
      </h3>
      {receipt}
      {isEditing && (quoteDirty || approvalNote) && (
        <p className="text-amber-200">Unsaved quote changes</p>
      )}
      {quote.locked && (
        <p>Book additions separately. Contact support about reductions or cancellations.</p>
      )}
      {quote.exempt && <p>No payment required</p>}
      {showPriceChangeBanner && quote.baseline !== null && (
        <p>
          Original {formatCents(quote.baseline)} → Updated {formatCents(order.subtotalCents)}
        </p>
      )}
      {!quote.locked && staff && (
        <>
          {quote.approvalDue && order.review && (
            <ZeroApprovalSection
              authorName={order.review.author.name}
              zeroNote={order.review.note}
              version={quote.version}
              isAdmin={role === "admin"}
              isSelfApproval={isSelfApproval}
              approvalNote={approvalNote}
              onApprovalNoteChange={setApprovalNote}
              onApprove={handleApprove}
            />
          )}
          <StaffQuoteEditor
            items={items}
            priceInputs={priceInputs}
            reasons={reasons}
            notes={notes}
            zeroNote={zeroNote}
            summaryText={draft.summaryText}
            isZeroDraft={draft.isZeroDraft}
            onPriceChange={(index, value) =>
              setPriceInputs((prev) => prev.map((entry, idx) => (idx === index ? value : entry)))
            }
            onReasonChange={(itemId, reason) =>
              setReasons((prev) => ({ ...prev, [itemId]: reason }))
            }
            onNoteChange={(itemId, note) => setNotes((prev) => ({ ...prev, [itemId]: note }))}
            onZeroNoteChange={setZeroNote}
            onPublish={handlePublish}
            onDiscard={handleDiscard}
          />
        </>
      )}
      {canCustomerConfirm && (
        <CustomerConfirmSection
          needsConfirm={quote.needsConfirm}
          onConfirm={() => applyResult(acceptQuote(id, quote.version))}
        />
      )}
      {error && (
        <p role="alert" className="text-red-300">
          {error}
        </p>
      )}
    </section>
  );
}
