import { useEffect, useState } from "react";
import { fetchAudit, type OrderRecord } from "@/lib/ordersApi";
import type { Audit } from "@/lib/trade";

const actions: Record<Audit["action"], string> = {
  "order.created": "Order created",
  "order.updated": "Order updated",
  "quote.updated": "Quote published",
  "quote.approved": "Zero-price quote approved",
  "quote.accepted": "Quote confirmed",
  "payment.recorded": "Payment recorded",
  "payment.reversed": "Payment reversed",
  "payment.correction_requested": "Payment correction requested",
  "payment.correction_rejected": "Payment correction rejected",
  "fulfillment.exception_started": "Exception start approved",
  "cancellation.requested": "Cancellation requested",
  "cancellation.withdrawn": "Cancellation withdrawn",
  "cancellation.rejected": "Cancellation rejected",
  "cancellation.halted": "Service halted for cancellation",
  "cancellation.completed": "Cancellation completed",
  "refund.requested": "Refund requested",
  "refund.approved": "Refund approved",
  "refund.rejected": "Refund rejected",
  "refund.revoked": "Refund approval revoked",
  "refund.executed": "Refund execution recorded",
  "refund.verified": "Refund execution verified",
  "role.changed": "Role changed",
};

type Result = Awaited<ReturnType<typeof fetchAudit>>;

type AuditCategory = "all" | "quote" | "payment" | "cancellation" | "refund" | "order" | "role";

const AUDIT_CATEGORY_OPTIONS: { key: AuditCategory; label: string; globalOnly?: boolean }[] = [
  { key: "all", label: "All" },
  { key: "quote", label: "Quote" },
  { key: "payment", label: "Payment" },
  { key: "cancellation", label: "Cancellation" },
  { key: "refund", label: "Refund" },
  { key: "order", label: "Fulfillment / Order" },
  { key: "role", label: "Roles", globalOnly: true },
];

function categoryForAction(action: Audit["action"]): Exclude<AuditCategory, "all"> {
  if (action.startsWith("quote.")) return "quote";
  if (action.startsWith("payment.")) return "payment";
  if (action.startsWith("cancellation.")) return "cancellation";
  if (action.startsWith("refund.")) return "refund";
  if (action === "role.changed") return "role";
  return "order";
}

function total(lines: unknown) {
  if (!Array.isArray(lines)) return undefined;
  let cents = 0;
  let pending = false;
  for (const line of lines) {
    if (!line || !Number.isInteger(line.quantity)) return undefined;
    if (line.cents === null) pending = true;
    else if (Number.isInteger(line.cents)) cents += line.cents * line.quantity;
    else return undefined;
  }
  if (pending && !cents) return "TBD";
  return (
    new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100) +
    (pending ? " + TBD" : "")
  );
}

function formatUsd(cents: unknown) {
  if (typeof cents !== "number" || !Number.isSafeInteger(cents)) return undefined;
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
}

function changes(event: Audit) {
  const before: Record<string, unknown> = { ...event.before };
  const after: Record<string, unknown> = { ...event.after };
  before.total = total(before.lines);
  const amount = total(after.lines);
  if (amount) after.total = amount;
  if (typeof before.paidCents === "number") before.paid = formatUsd(before.paidCents);
  if (typeof after.paidCents === "number") after.paid = formatUsd(after.paidCents);
  if (typeof before.refundedCents === "number") before.refunded = formatUsd(before.refundedCents);
  if (typeof after.refundedCents === "number") after.refunded = formatUsd(after.refundedCents);
  if (typeof after.requestedCents === "number") after.requested = formatUsd(after.requestedCents);
  if (typeof after.approvedCents === "number") after.approved = formatUsd(after.approvedCents);
  return [
    "total",
    "paid",
    "refunded",
    "requested",
    "approved",
    "channel",
    "role",
    "status",
    "fulfillment",
    "decision",
    "result",
    "outcome",
    "version",
    "locked",
  ].flatMap(
    (key) => {
      if (!(key in after) || before[key] === after[key]) return [];
      const from = before[key] !== undefined ? `${String(before[key])} → ` : "";
      return [`${key}: ${from}${String(after[key])}`];
    },
  );
}

export default function AuditHistory({ source }: { source: OrderRecord | OrderRecord[] }) {
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [category, setCategory] = useState<AuditCategory>("all");
  const [query, setQuery] = useState("");
  const global = Array.isArray(source);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setResult(null);
    fetchAudit(Array.isArray(source) ? undefined : source.id).then((response) => {
      if (active) setResult(response);
    });
    return () => {
      active = false;
    };
  }, [open, source]);

  const normalizedQuery = query.trim().toLowerCase();
  const filteredEvents =
    result?.ok
      ? result.events
          .slice()
          .reverse()
          .filter((event) => {
            if (category !== "all" && categoryForAction(event.action) !== category) return false;
            if (!normalizedQuery) return true;
            const haystack = [
              actions[event.action],
              event.action,
              event.actor.name,
              event.actor.role,
              event.orderNo ?? "",
              event.subjectId,
              event.reason,
              event.internalNote,
            ]
              .join(" ")
              .toLowerCase();
            return haystack.includes(normalizedQuery);
          })
      : [];

  return (
    <details
      className="my-3 min-w-0 rounded-lg border border-white/10 bg-black/20 text-sm text-slate-200"
      onToggle={(event) => {
        const expanded = event.currentTarget.open;
        setOpen(expanded);
        if (!expanded) setResult(null);
      }}
    >
      <summary className="cursor-pointer rounded-lg px-3 py-2 font-semibold text-[#F0C75E] focus-visible:outline-2">
        {global ? "All activity" : "Order history"}
      </summary>
      {open && (
        <div className="max-h-[60vh] overflow-auto break-words px-3 pb-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-slate-400">Staff only · Newest first</p>
            {result?.ok && result.events.length > 0 && (
              <span className="text-xs text-slate-400">
                Showing {filteredEvents.length} of {result.events.length}
              </span>
            )}
          </div>
          {result?.ok && result.events.length > 0 && (
            <div className="mb-3 space-y-2 rounded-lg border border-white/10 bg-[#0b1220] p-2.5">
              <fieldset
                aria-label="Filter audit events"
                className="flex flex-wrap gap-1.5 border-0 p-0"
              >
                {AUDIT_CATEGORY_OPTIONS.filter((opt) => !opt.globalOnly || global).map((opt) => {
                  const active = category === opt.key;
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setCategory(opt.key)}
                      className={`cursor-pointer rounded-full border px-2.5 py-0.5 text-[11px] font-bold transition-colors ${
                        active
                          ? "border-[#F0C75E] bg-[#F0C75E]/15 text-[#F0C75E]"
                          : "border-white/15 bg-white/[0.03] text-slate-300 hover:border-white/30"
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </fieldset>
              <input
                type="search"
                aria-label={global ? "Filter all activity" : "Filter order history"}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search action, actor, order ID, or reason..."
                className="w-full rounded-md border border-white/15 bg-[#111827] px-2.5 py-1.5 text-[13px] text-white outline-none focus:border-[#F0C75E]/60"
              />
            </div>
          )}
          {!result ? (
            <p>Loading history…</p>
          ) : !result.ok ? (
            <p role="alert">History unavailable.</p>
          ) : result.events.length === 0 ? (
            <p>No events recorded yet.</p>
          ) : filteredEvents.length === 0 ? (
            <p className="text-xs text-slate-400">No audit events match the current filter.</p>
          ) : (
            <ol className="divide-y divide-white/10">
              {filteredEvents.map((event) => (
                  <li key={event.id} className="space-y-1 py-3">
                    <div className="flex flex-wrap justify-between gap-1">
                      <strong className="text-white">{actions[event.action]}</strong>
                      <time className="text-xs text-slate-400" dateTime={event.at}>
                        {new Date(event.at).toLocaleString()}
                      </time>
                    </div>
                    <p>
                      {event.actor.name} · {event.actor.role}
                    </p>
                    {global && (
                      <p className="font-mono text-xs text-amber-200">
                        {event.orderNo ?? event.subjectId}
                      </p>
                    )}
                    {changes(event).map((change) => (
                      <p key={change} className="capitalize">
                        {change}
                      </p>
                    ))}
                    {event.reason && (
                      <p>
                        Reason: <span>{event.reason}</span>
                      </p>
                    )}
                    {event.internalNote && (
                      <p>
                        Internal note: <span>{event.internalNote}</span>
                      </p>
                    )}
                    <details className="text-xs text-slate-300">
                      <summary className="cursor-pointer py-1">Before / after</summary>
                      <pre className="whitespace-pre-wrap break-all rounded bg-black/30 p-2">
                        {JSON.stringify({ before: event.before, after: event.after }, null, 2)}
                      </pre>
                    </details>
                  </li>
                ))}
            </ol>
          )}
        </div>
      )}
    </details>
  );
}
