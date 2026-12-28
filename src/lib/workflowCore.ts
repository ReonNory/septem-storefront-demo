import {
  $storageNotice,
  hasExternalChanges,
  saveDemoDb,
  staleNotice,
  storageError,
  type DemoState,
} from "./demoDb";
import { validLedger } from "./demoValidation";
import type {
  CancellationRequest,
  ExceptionStart,
  PaymentCorrectionRequest,
  Receipt,
  RefundDecision,
  RefundExecution,
  RefundRequest,
  Reversal,
} from "./trade";

export type TradeOperationMatch =
  | { kind: "receipt"; orderId: string; entry: Receipt }
  | { kind: "reversal"; orderId: string; entry: Reversal }
  | { kind: "correction_request"; orderId: string; entry: PaymentCorrectionRequest }
  | { kind: "correction_rejected"; orderId: string; entry: PaymentCorrectionRequest }
  | { kind: "exception_start"; orderId: string; entry: ExceptionStart }
  | { kind: "cancel_requested"; orderId: string; entry: CancellationRequest }
  | { kind: "cancel_halted"; orderId: string; entry: CancellationRequest }
  | { kind: "cancel_resolved"; orderId: string; entry: CancellationRequest }
  | { kind: "refund_requested"; orderId: string; request: RefundRequest }
  | { kind: "refund_decision"; orderId: string; request: RefundRequest; decision: RefundDecision }
  | {
      kind: "refund_execution";
      orderId: string;
      request: RefundRequest;
      execution: RefundExecution;
    }
  | {
      kind: "refund_verification";
      orderId: string;
      request: RefundRequest;
      execution: RefundExecution;
    };

export function indexTradeOperations(db: DemoState): Map<string, TradeOperationMatch> {
  const index = new Map<string, TradeOperationMatch>();
  for (const trade of db.trades) {
    const { orderId } = trade;
    for (const entry of trade.payments) {
      index.set(
        entry.operationId,
        entry.kind === "receipt"
          ? { kind: "receipt", orderId, entry }
          : { kind: "reversal", orderId, entry },
      );
    }
    for (const req of trade.paymentCorrections ?? []) {
      index.set(req.operationId, { kind: "correction_request", orderId, entry: req });
      // Approved payment corrections intentionally share their linked reversal's operationId,
      // so only rejected resolutions register an independent operationId entry.
      if (req.resolution?.decision === "rejected") {
        index.set(req.resolution.operationId, {
          kind: "correction_rejected",
          orderId,
          entry: req,
        });
      }
    }
    if (trade.exceptionStart) {
      index.set(trade.exceptionStart.operationId, {
        kind: "exception_start",
        orderId,
        entry: trade.exceptionStart,
      });
    }
    for (const req of trade.cancellations) {
      index.set(req.operationId, { kind: "cancel_requested", orderId, entry: req });
      if (req.halt) {
        index.set(req.halt.operationId, { kind: "cancel_halted", orderId, entry: req });
      }
      if (req.resolution) {
        index.set(req.resolution.operationId, { kind: "cancel_resolved", orderId, entry: req });
      }
    }
    for (const req of trade.refunds) {
      index.set(req.operationId, { kind: "refund_requested", orderId, request: req });
      for (const decision of req.decisions) {
        index.set(decision.operationId, {
          kind: "refund_decision",
          orderId,
          request: req,
          decision,
        });
      }
      for (const execution of req.executions) {
        index.set(execution.operationId, {
          kind: "refund_execution",
          orderId,
          request: req,
          execution,
        });
        if (execution.verification) {
          index.set(execution.verification.operationId, {
            kind: "refund_verification",
            orderId,
            request: req,
            execution,
          });
        }
      }
    }
  }
  return index;
}

export function findTradeOperation(db: DemoState, operationId: string): TradeOperationMatch | null {
  return indexTradeOperations(db).get(operationId) ?? null;
}

export function checkWorkflowStale(): string | null {
  if (!hasExternalChanges()) return null;
  $storageNotice.set(staleNotice);
  return staleNotice;
}

export function persistWorkflowState(db: DemoState, invalidLedgerError?: string): string | null {
  if (invalidLedgerError && !validLedger(db)) {
    return invalidLedgerError;
  }
  if (!saveDemoDb(db)) {
    return storageError();
  }
  return null;
}
