import type { OrderRecord } from "./orderView";
import { blockingActiveRefundForStatus, type RefundStatus } from "./trade";

export type StaffQueueKey =
  "all" | "quote" | "correction" | "balance" | "cancellation" | "refund_review" | "refund_payout";

export interface StaffQueueItem {
  key: StaffQueueKey;
  label: string;
  adminPriority?: boolean;
}

export const STAFF_QUEUE_ITEMS: StaffQueueItem[] = [
  { key: "all", label: "All orders" },
  { key: "quote", label: "Quote actions" },
  { key: "correction", label: "Payment corrections", adminPriority: true },
  { key: "balance", label: "Partial balance due" },
  { key: "cancellation", label: "Cancellation actions" },
  { key: "refund_review", label: "Refund review", adminPriority: true },
  { key: "refund_payout", label: "Refund payout / verify" },
];

export function quoteTaskForOrder(order: OrderRecord): "quote" | "approval" | "confirm" | null {
  const q = order.quote;
  if (q.locked) return null;
  if (order.has_quote_items) return "quote";
  if (q.approvalDue) return "approval";
  if (q.ready && q.needsConfirm) return "confirm";
  return null;
}

function hasRefundInStatuses(order: OrderRecord, statuses: RefundStatus[]): boolean {
  return order.refunds.some((entry) => statuses.includes(entry.status));
}

export function matchesStaffQueue(order: OrderRecord, queue: StaffQueueKey): boolean {
  switch (queue) {
    case "all":
      return true;
    case "quote":
      return quoteTaskForOrder(order) !== null;
    case "correction":
      return order.hasPendingCorrection;
    case "balance":
      return (
        order.payment === "partial" && order.status !== "cancelled" && order.status !== "completed"
      );
    case "cancellation":
      return order.hasActiveCancellation;
    case "refund_review":
      return hasRefundInStatuses(order, ["review"]);
    case "refund_payout":
      return hasRefundInStatuses(order, ["approved", "verification", "failed"]);
  }
}

export function countStaffQueues(orders: OrderRecord[]): Record<StaffQueueKey, number> {
  const counts: Record<StaffQueueKey, number> = {
    all: orders.length,
    quote: 0,
    correction: 0,
    balance: 0,
    cancellation: 0,
    refund_review: 0,
    refund_payout: 0,
  };

  for (const order of orders) {
    if (matchesStaffQueue(order, "quote")) counts.quote += 1;
    if (matchesStaffQueue(order, "correction")) counts.correction += 1;
    if (matchesStaffQueue(order, "balance")) counts.balance += 1;
    if (matchesStaffQueue(order, "cancellation")) counts.cancellation += 1;
    if (matchesStaffQueue(order, "refund_review")) counts.refund_review += 1;
    if (matchesStaffQueue(order, "refund_payout")) counts.refund_payout += 1;
  }

  return counts;
}

export interface LifecycleDimensionSummary {
  fulfillment: string;
  payment: string;
  cancellation: string;
  refund: string;
}

export function summarizeLifecycleDimensions(order: OrderRecord): LifecycleDimensionSummary {
  const blocksComplete = Boolean(blockingActiveRefundForStatus(order.refunds, "completed"));
  const blocksCancelClose = Boolean(blockingActiveRefundForStatus(order.refunds, "cancelled"));

  const fulfillment =
    order.fulfillment === "halted"
      ? "Halted"
      : order.fulfillment === "in_progress"
        ? blocksComplete
          ? "In Progress · Resolve Active Refund"
          : "In Progress"
        : order.fulfillment === "completed"
          ? "Completed"
          : order.fulfillment === "cancelled"
            ? "Cancelled"
            : order.fulfillment === "unverified"
              ? "Unverified"
              : "Pending";

  const payment =
    order.payment === "exempt"
      ? "No Payment Required"
      : order.payment === "paid"
        ? "Paid in Full"
        : order.payment === "partial"
          ? "Partially Paid"
          : order.payment === "unverified"
            ? "Unverified"
            : "Unpaid";

  const activeCancel = order.cancellations.find(
    (entry) => entry.status === "requested" || entry.status === "approved",
  );
  const completedCancel = order.cancellations.find((entry) => entry.status === "completed");
  const cancelBlocker =
    order.hasPendingCorrection && blocksCancelClose
      ? "Resolve Correction & Refund"
      : order.hasPendingCorrection
        ? "Resolve Correction"
        : blocksCancelClose
          ? "Resolve Active Refund"
          : null;
  const cancellation = activeCancel
    ? activeCancel.status === "approved"
      ? `Halted · ${cancelBlocker ?? "Ready to Close"}`
      : `Requested · ${cancelBlocker ?? "Review"}`
    : completedCancel
      ? "Completed"
      : "None";

  const activeRefund = order.refunds.find(
    (entry) =>
      entry.status === "review" ||
      entry.status === "approved" ||
      entry.status === "verification" ||
      entry.status === "failed",
  );
  const refund = activeRefund
    ? activeRefund.status === "review"
      ? "Pending Admin Review"
      : activeRefund.status === "approved"
        ? "Approved · Ready to Execute"
        : activeRefund.status === "verification"
          ? "Pending Verification"
          : "Failed · Retryable"
    : order.refundState === "refunded"
      ? "Refunded"
      : order.refundState === "partial"
        ? "Partially Refunded"
        : "None";

  return { fulfillment, payment, cancellation, refund };
}
