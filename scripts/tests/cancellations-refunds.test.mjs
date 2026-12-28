import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ensureDemoBeforeEach,
  data,
  loadDemoDb,
  DEMO_DB_KEY,
  switchDemoRole,
  resetAllDemoData,
  $cart,
  approveRefundRequest,
  cancelOrderDirect,
  completeCancellation,
  createCancellationOperationId,
  createRefundOperationId,
  createRefundRequest,
  executeRefund,
  rejectRefundRequest,
  revokeRefundApproval,
  verifyRefundExecution,
  createOrderFromCart,
  createPaymentOperationId,
  haltOrderForCancellation,
  recordPayment,
  rejectCancellationRequest,
  requestCancellation,
  requestPaymentCorrection,
  reversePayment,
  startOrderWithException,
  updateOrderByStaff,
  withdrawCancellationRequest,
  acceptQuote,
  approveZero,
  publishQuote,
  fetchOrderById,
  form,
  rows,
  fixture,
} from "./helpers.mjs";

ensureDemoBeforeEach();
test("4B C01 allows direct cancellation only for unstarted unpaid/exempt orders and enforces staff-reviewed cancellation for paid, partial, reversed-to-zero, and legacy orders", async () => {
  const { canSetStatus } = await import("../../src/lib/ordersApi.ts");

  // 1) Unpaid unstarted order: Customer self-cancels directly (blank reason rejected, requestCancellation rejected)
  const unpaidOrder = await fixture([150]);
  await switchDemoRole("customer");
  assert.equal(
    requestCancellation({
      orderId: unpaidOrder.id,
      operationId: createCancellationOperationId(),
      reason: "Should cancel directly instead",
    }).ok,
    false,
  );
  assert.equal(cancelOrderDirect({ orderId: unpaidOrder.id, reason: "   " }).ok, false);
  const directRes = cancelOrderDirect({
    orderId: unpaidOrder.id,
    reason: "Changed schedule",
  });
  assert.equal(directRes.ok, true);
  assert.equal(directRes.order.status, "cancelled");
  assert.equal(directRes.order.fulfillment, "cancelled");
  assert.equal(directRes.order.payment, "unpaid");
  assert.equal(directRes.order.paidCents, 0);
  assert.equal(directRes.order.remainingCents, null);

  // Terminal cancelled order rejects another cancel or request
  assert.equal(cancelOrderDirect({ orderId: unpaidOrder.id, reason: "Again" }).ok, false);
  assert.equal(
    requestCancellation({
      orderId: unpaidOrder.id,
      operationId: createCancellationOperationId(),
      reason: "Again",
    }).ok,
    false,
  );

  // 2) Unstarted confirmed exempt order: Customer self-cancels directly (A1 decision)
  await resetAllDemoData();
  const exemptOrder = await fixture([80]);
  await switchDemoRole("admin");
  assert.ok(publishQuote(exemptOrder.id, 0, rows(exemptOrder, [0]), "Comp").ok);
  assert.ok(approveZero(exemptOrder.id, 1, "Approved comp").ok);
  await switchDemoRole("customer");
  assert.ok(acceptQuote(exemptOrder.id, 1).ok);
  const directExempt = cancelOrderDirect({
    orderId: exemptOrder.id,
    reason: "No longer needed before start",
  });
  assert.equal(directExempt.ok, true);
  assert.equal(directExempt.order.status, "cancelled");
  assert.equal(directExempt.order.payment, "exempt");
  assert.equal(directExempt.order.paidCents, 0);
  assert.equal(directExempt.order.quote.locked, true);

  // 3) Partially paid unstarted order: direct cancel blocked; Customer requests -> Support completes without halt
  await resetAllDemoData();
  const partialOrder = await fixture([150]);
  const pay1 = recordPayment({
    orderId: partialOrder.id,
    quoteVersion: 0,
    operationId: createPaymentOperationId(),
    cents: 5000,
    channel: "Card (Demo)",
  });
  assert.equal(pay1.ok, true);

  await switchDemoRole("customer");
  assert.equal(cancelOrderDirect({ orderId: partialOrder.id, reason: "Try direct" }).ok, false);
  const reqOp = createCancellationOperationId();
  const partialReq = requestCancellation({
    orderId: partialOrder.id,
    operationId: reqOp,
    reason: "Cannot make raid window",
  });
  assert.equal(partialReq.ok, true);
  assert.equal(partialReq.request, undefined);
  assert.equal(partialReq.order.cancellations.at(-1).requiresHalt, false);
  assert.equal(partialReq.order.hasActiveCancellation, true);
  assert.equal(partialReq.order.status, "pending");

  // Pending cancellation freezes payments, reversals, exception start, and fulfillment start (A3 decision)
  await switchDemoRole("admin");
  assert.equal(
    recordPayment({
      orderId: partialOrder.id,
      quoteVersion: 0,
      operationId: createPaymentOperationId(),
      cents: 10000,
      channel: "Card (Demo)",
    }).ok,
    false,
  );
  assert.equal(
    reversePayment({
      orderId: partialOrder.id,
      receiptId: pay1.receipt.id,
      operationId: createPaymentOperationId(),
      reason: "Frozen during cancellation",
    }).ok,
    false,
  );
  assert.equal(
    startOrderWithException({
      orderId: partialOrder.id,
      quoteVersion: 0,
      operationId: createPaymentOperationId(),
      reason: "Frozen during cancellation",
    }).ok,
    false,
  );

  // Support completes unstarted cancellation -> preserves partial payment ($50), lock, and null remainingCents
  await switchDemoRole("support");
  assert.equal(canSetStatus(partialReq.order, "cancelled"), false);
  const donePartial = completeCancellation({
    orderId: partialOrder.id,
    requestId: partialReq.requestId,
    operationId: createCancellationOperationId(),
    reason: "Reviewed partial deposit and cancelled before kickoff",
  });
  assert.equal(donePartial.ok, true);
  assert.equal(donePartial.order.status, "cancelled");
  assert.equal(donePartial.order.fulfillment, "cancelled");
  assert.equal(donePartial.order.payment, "partial");
  assert.equal(donePartial.order.paidCents, 5000);
  assert.equal(donePartial.order.remainingCents, null);
  assert.equal(donePartial.order.quote.locked, true);

  // 4) Reversed-to-zero unstarted order (payments.length > 0): direct cancel blocked (A2 decision); completes via request -> review
  await resetAllDemoData();
  const revOrder = await fixture([150]);
  const r = recordPayment({
    orderId: revOrder.id,
    quoteVersion: 0,
    operationId: createPaymentOperationId(),
    cents: 5000,
    channel: "Card (Demo)",
  });
  assert.equal(r.ok, true);
  await switchDemoRole("admin");
  assert.equal(
    reversePayment({
      orderId: revOrder.id,
      receiptId: r.receipt.id,
      operationId: createPaymentOperationId(),
      reason: "Wrong order",
    }).ok,
    true,
  );
  await switchDemoRole("customer");
  assert.equal(cancelOrderDirect({ orderId: revOrder.id, reason: "Try direct at zero" }).ok, false);
  const revReq = requestCancellation({
    orderId: revOrder.id,
    operationId: createCancellationOperationId(),
    reason: "Cancel after reversal",
  });
  assert.equal(revReq.ok, true);
  assert.equal(revReq.request, undefined);
  await switchDemoRole("support");
  const doneRev = completeCancellation({
    orderId: revOrder.id,
    requestId: revReq.requestId,
    operationId: createCancellationOperationId(),
    reason: "Verified zero net balance after reversal",
  });
  assert.equal(doneRev.ok, true);
  assert.equal(doneRev.order.status, "cancelled");
  assert.equal(doneRev.order.paidCents, 0);
  assert.equal(doneRev.order.remainingCents, null);
});

test("4B C02 in-progress cancellation enforces halt before completion, supports withdraw/reject/re-request, freezes transitions, and handles exception-started orders", async () => {
  const { canSetStatus } = await import("../../src/lib/ordersApi.ts");
  const order = await fixture([150]);

  // Pay in full and start fulfillment
  assert.equal(
    recordPayment({
      orderId: order.id,
      quoteVersion: 0,
      operationId: createPaymentOperationId(),
      cents: 15000,
      channel: "Bank Transfer (Demo)",
    }).ok,
    true,
  );
  assert.equal((await updateOrderByStaff(order.id, { status: "in_progress" })).ok, true);

  // 1) Customer requests cancellation -> idempotent replay, blocks second active request, blocks completion & skip-halt
  await switchDemoRole("customer");
  const req1Op = createCancellationOperationId();
  const req1 = requestCancellation({
    orderId: order.id,
    operationId: req1Op,
    reason: "Need to stop mid-service",
  });
  assert.equal(req1.ok, true);
  assert.equal(req1.replayed, false);
  assert.equal(req1.request, undefined);
  assert.equal(req1.order.cancellations.at(-1).requiresHalt, true);

  const req1Replay = requestCancellation({
    orderId: order.id,
    operationId: req1Op,
    reason: "Need to stop mid-service",
  });
  assert.equal(req1Replay.ok, true);
  assert.equal(req1Replay.replayed, true);
  assert.equal(req1Replay.request, undefined);
  assert.equal(req1Replay.requestId, req1.requestId);

  assert.equal(
    requestCancellation({
      orderId: order.id,
      operationId: createCancellationOperationId(),
      reason: "Duplicate active request",
    }).ok,
    false,
  );

  // Staff cannot skip halt or mark completed while cancellation request is active
  await switchDemoRole("support");
  const staffView1 = (await fetchOrderById(order.id)).order;
  assert.equal(canSetStatus(staffView1, "completed"), false);
  assert.equal((await updateOrderByStaff(order.id, { status: "completed" })).ok, false);
  assert.equal(
    completeCancellation({
      orderId: order.id,
      requestId: req1.requestId,
      operationId: createCancellationOperationId(),
      reason: "Attempt to skip halt",
    }).ok,
    false,
  );

  // 2) Customer withdraws req1 -> unfreezes completion, preserves withdrawn request in history
  await switchDemoRole("customer");
  const wdOp = createCancellationOperationId();
  const wd = withdrawCancellationRequest({
    orderId: order.id,
    requestId: req1.requestId,
    operationId: wdOp,
    reason: "Decided to continue",
  });
  assert.equal(wd.ok, true);
  assert.equal(wd.request, undefined);
  assert.equal(wd.order.cancellations.at(-1).status, "withdrawn");
  assert.equal(wd.order.hasActiveCancellation, false);
  assert.equal(wd.order.fulfillment, "in_progress");

  const wdReplay = withdrawCancellationRequest({
    orderId: order.id,
    requestId: req1.requestId,
    operationId: wdOp,
    reason: "Decided to continue",
  });
  assert.equal(wdReplay.ok, true);
  assert.equal(wdReplay.replayed, true);
  assert.equal(wdReplay.request, undefined);

  // 3) Support submits req2 on customer's behalf; Admin rejects (blank reason rejected; valid reason preserves req2)
  await switchDemoRole("support");
  const req2 = requestCancellation({
    orderId: order.id,
    operationId: createCancellationOperationId(),
    reason: "Staff logged customer inquiry",
  });
  assert.equal(req2.ok, true);
  await switchDemoRole("admin");
  assert.equal(
    rejectCancellationRequest({
      orderId: order.id,
      requestId: req2.request.id,
      operationId: createCancellationOperationId(),
      reason: "   ",
    }).ok,
    false,
  );
  const rejOp = createCancellationOperationId();
  const rej = rejectCancellationRequest({
    orderId: order.id,
    requestId: req2.request.id,
    operationId: rejOp,
    reason: "Customer confirmed over Discord to continue",
  });
  assert.equal(rej.ok, true);
  assert.equal(rej.request.status, "rejected");
  assert.equal(rej.order.hasActiveCancellation, false);
  assert.equal(
    rejectCancellationRequest({
      orderId: order.id,
      requestId: req2.request.id,
      operationId: rejOp,
      reason: "Customer confirmed over Discord to continue",
    }).replayed,
    true,
  );

  // 4) Customer submits req3 -> Support halts service (requires reason & progressNote) -> withdraw & reject now blocked
  await switchDemoRole("customer");
  const req3 = requestCancellation({
    orderId: order.id,
    operationId: createCancellationOperationId(),
    reason: "Confirmed stop now",
  });
  assert.equal(req3.ok, true);
  assert.equal(req3.request, undefined);

  await switchDemoRole("support");
  assert.equal(
    haltOrderForCancellation({
      orderId: order.id,
      requestId: req3.requestId,
      operationId: createCancellationOperationId(),
      reason: "Halting",
      progressNote: "   ",
    }).ok,
    false,
  );
  const haltOp = createCancellationOperationId();
  const halted = haltOrderForCancellation({
    orderId: order.id,
    requestId: req3.requestId,
    operationId: haltOp,
    reason: "Stopped coaching team immediately",
    progressNote: "Completed 2 of 5 sessions",
  });
  assert.equal(halted.ok, true);
  assert.equal(halted.request.status, "approved");
  assert.equal(halted.order.fulfillment, "halted");
  assert.equal(halted.order.status, "in_progress");
  assert.equal(canSetStatus(halted.order, "completed"), false);
  assert.equal(
    haltOrderForCancellation({
      orderId: order.id,
      requestId: req3.requestId,
      operationId: haltOp,
      reason: "Stopped coaching team immediately",
      progressNote: "Completed 2 of 5 sessions",
    }).replayed,
    true,
  );

  // Once halted, neither withdraw nor reject is permitted
  await switchDemoRole("customer");
  assert.equal(
    withdrawCancellationRequest({
      orderId: order.id,
      requestId: req3.requestId,
      operationId: createCancellationOperationId(),
      reason: "Too late",
    }).ok,
    false,
  );
  await switchDemoRole("admin");
  assert.equal(
    rejectCancellationRequest({
      orderId: order.id,
      requestId: req3.requestId,
      operationId: createCancellationOperationId(),
      reason: "Too late",
    }).ok,
    false,
  );
  assert.equal(halted.order.cancellations.length, 3);

  // 5) Exception-started partial order can also halt and complete cancellation cleanly
  await resetAllDemoData();
  const exOrder = await fixture([150]);
  assert.equal(
    recordPayment({
      orderId: exOrder.id,
      quoteVersion: 0,
      operationId: createPaymentOperationId(),
      cents: 5000,
      channel: "Card (Demo)",
    }).ok,
    true,
  );
  await switchDemoRole("admin");
  assert.equal(
    startOrderWithException({
      orderId: exOrder.id,
      quoteVersion: 0,
      operationId: createCancellationOperationId().replace("cancel-", "pay-"),
      reason: "VIP start",
    }).ok,
    true,
  );
  await switchDemoRole("customer");
  const exCancelReq = requestCancellation({
    orderId: exOrder.id,
    operationId: createCancellationOperationId(),
    reason: "Pause VIP run",
  });
  assert.equal(exCancelReq.ok, true);
  assert.equal(exCancelReq.request, undefined);
  await switchDemoRole("support");
  assert.equal(
    haltOrderForCancellation({
      orderId: exOrder.id,
      requestId: exCancelReq.requestId,
      operationId: createCancellationOperationId(),
      reason: "Stopped partial run",
      progressNote: "1 of 3 milestones done",
    }).ok,
    true,
  );
  const exCancelDone = completeCancellation({
    orderId: exOrder.id,
    requestId: exCancelReq.requestId,
    operationId: createCancellationOperationId(),
    reason: "Confirmed cancellation for exception-started order",
  });
  assert.equal(exCancelDone.ok, true);
  assert.equal(exCancelDone.order.status, "cancelled");
  assert.equal(exCancelDone.order.payment, "partial");
  assert.equal(exCancelDone.order.paidCents, 5000);
  assert.equal(exCancelDone.order.remainingCents, null);
});

test("4B C03 completion preserves paid records & lock, enforces customer privacy, handles quota failures, and rejects tampered cancellation ledgers", async (t) => {
  const { fetchMyOrders } = await import("../../src/lib/ordersApi.ts");
  const order = await fixture([150]);

  assert.equal(
    recordPayment({
      orderId: order.id,
      quoteVersion: 0,
      operationId: createPaymentOperationId(),
      cents: 15000,
      channel: "Bank Transfer (Demo)",
      reference: "BANK-C03-999",
      note: "Private receipt note",
    }).ok,
    true,
  );
  assert.equal((await updateOrderByStaff(order.id, { status: "in_progress" })).ok, true);

  // Staff submits request on customer's behalf with internal phrasing, halts, then completes
  const reqOp = "op-c03-req";
  const req = requestCancellation({
    orderId: order.id,
    operationId: reqOp,
    reason: "Staff internal escalation request text",
  });
  assert.equal(req.ok, true);

  const haltOp = "op-c03-halt";
  const halted = haltOrderForCancellation({
    orderId: order.id,
    requestId: req.request.id,
    operationId: haltOp,
    reason: "Private halt reason XYZ",
    progressNote: "Internal roster progress 2/5",
  });
  assert.equal(halted.ok, true);

  // Quota error during completeCancellation leaves halted state untouched
  const beforeQuotaRaw = data.get(DEMO_DB_KEY);
  const failWrite = t.mock.method(window.localStorage, "setItem", () => {
    throw Error("quota");
  });
  assert.equal(
    completeCancellation({
      orderId: order.id,
      requestId: req.request.id,
      operationId: "op-c03-done",
      reason: "Private completion reason ZZZ",
    }).ok,
    false,
  );
  failWrite.mock.restore();
  assert.equal(data.get(DEMO_DB_KEY), beforeQuotaRaw);
  assert.equal((await fetchOrderById(order.id)).order.fulfillment, "halted");

  // Retry after storage recovers succeeds and preserves payment & lock
  const done = completeCancellation({
    orderId: order.id,
    requestId: req.request.id,
    operationId: "op-c03-done",
    reason: "Private completion reason ZZZ",
  });
  assert.equal(done.ok, true);
  assert.equal(done.order.status, "cancelled");
  assert.equal(done.order.fulfillment, "cancelled");
  assert.equal(done.order.payment, "paid");
  assert.equal(done.order.paidCents, 15000);
  assert.equal(done.order.remainingCents, null);
  assert.equal(done.order.quote.locked, true);

  // Customer list & detail see cancelled status, public cancellation summary, original paid amount & public payments, with zero internal leaks
  await switchDemoRole("customer");
  const custDetail = (await fetchOrderById(order.id)).order;
  const custList = (await fetchMyOrders(order.user_id)).orders.find((o) => o.id === order.id);
  for (const view of [custDetail, custList]) {
    assert.equal(view.status, "cancelled");
    assert.equal(view.payment, "paid");
    assert.equal(view.paidCents, 15000);
    assert.equal(view.remainingCents, null);
    assert.equal(view.payments.length, 1);
    assert.equal(view.cancellations.length, 1);
    assert.equal(view.cancellations[0].status, "completed");
    assert.equal(view.cancellations[0].submittedBy, "staff");
    assert.ok(view.cancellations[0].haltedAt);
    assert.ok(view.cancellations[0].resolvedAt);
    const json = JSON.stringify(view);
    for (const secret of [
      "BANK-C03-999",
      "Private receipt note",
      "Staff internal escalation request text",
      "Private halt reason XYZ",
      "Internal roster progress 2/5",
      "Private completion reason ZZZ",
      reqOp,
      haltOp,
      "op-c03-done",
      "Maya",
      "demo-support-002",
    ]) {
      assert.equal(json.includes(secret), false, `Customer view leaked ${secret}`);
    }
  }

  // Fresh module reload accepts valid v4 ledger with completed cancellation
  const reloadedMod = await import("../../src/lib/demoDb.ts?4b-c03-reload");
  assert.equal(reloadedMod.loadDemoDb().version, 4);
  assert.equal(reloadedMod.$storageNotice.get(), "");

  // Tamper checks: paid cancelled without completed request, missing audit, skipped halt on requiresHalt, halted without approved request
  const validDb = loadDemoDb();
  const cases = [];

  const noCancelReq = structuredClone(validDb);
  noCancelReq.trades[0].cancellations = [];
  cases.push(["paid-cancelled-without-request", noCancelReq]);

  const missingCancelAudit = structuredClone(validDb);
  missingCancelAudit.audit = missingCancelAudit.audit.filter(
    (e) => e.action !== "cancellation.completed",
  );
  cases.push(["missing-cancellation-audit", missingCancelAudit]);

  const skippedHalt = structuredClone(validDb);
  delete skippedHalt.trades[0].cancellations[0].halt;
  cases.push(["skipped-halt-on-requires-halt", skippedHalt]);

  const haltedWithoutApproved = structuredClone(validDb);
  haltedWithoutApproved.orders[0].status = "in_progress";
  haltedWithoutApproved.trades[0].fulfillment = "halted";
  haltedWithoutApproved.trades[0].cancellations = [];
  cases.push(["halted-without-approved-request", haltedWithoutApproved]);

  const original = data.get(DEMO_DB_KEY);
  try {
    for (const [label, badState] of cases) {
      const raw = JSON.stringify(badState);
      data.set(DEMO_DB_KEY, raw);
      const probe = await import(`../../src/lib/demoDb.ts?4b-tamper-${label}`);
      assert.equal(probe.saveDemoDb(probe.loadDemoDb()), false, `Expected ${label} to be rejected`);
      assert.match(probe.$storageNotice.get(), /Invalid/, `Expected Invalid notice for ${label}`);
      assert.equal(data.get(DEMO_DB_KEY), raw, `Expected raw snapshot preserved for ${label}`);
    }
  } finally {
    data.set(DEMO_DB_KEY, original);
  }
});

test("5B R01/R02 enforces Support request + Admin adjust preserving original amount, locked execution, $80 ceiling, and single active refund", async () => {
  const order = await fixture([150]);
  const otherOrder = loadDemoDb().orders[1];

  // Pay $150 on primary order, start, halt, and complete cancellation
  assert.equal(
    recordPayment({
      orderId: order.id,
      quoteVersion: 0,
      operationId: createPaymentOperationId(),
      cents: 15000,
      channel: "Card (Demo)",
    }).ok,
    true,
  );
  assert.equal((await updateOrderByStaff(order.id, { status: "in_progress" })).ok, true);
  const cancelReq = requestCancellation({
    orderId: order.id,
    operationId: createCancellationOperationId(),
    reason: "Customer cancelled after 2/5 progress",
  });
  assert.equal(cancelReq.ok, true);
  assert.equal(
    haltOrderForCancellation({
      orderId: order.id,
      requestId: cancelReq.request.id,
      operationId: createCancellationOperationId(),
      reason: "Paused roster",
      progressNote: "Completed 2/5",
    }).ok,
    true,
  );
  assert.equal(
    completeCancellation({
      orderId: order.id,
      requestId: cancelReq.request.id,
      operationId: createCancellationOperationId(),
      reason: "Confirmed cancelled",
    }).ok,
    true,
  );

  // Role separation: Customer & Admin cannot create refund requests; unverified B408 & exempt orders blocked
  await switchDemoRole("customer");
  assert.equal(
    createRefundRequest({
      orderId: order.id,
      operationId: createRefundOperationId(),
      type: "Partial Cancellation Refund",
      requestedCents: 9000,
      reason: "Customer attempt",
      agreement: "N/A",
    }).ok,
    false,
  );

  await switchDemoRole("admin");
  assert.equal(
    createRefundRequest({
      orderId: order.id,
      operationId: createRefundOperationId(),
      type: "Partial Cancellation Refund",
      requestedCents: 9000,
      reason: "Admin create attempt",
      agreement: "N/A",
    }).ok,
    false,
  );

  await switchDemoRole("support");
  const b408 = loadDemoDb().orders.find((o) => o.order_no === "SP-20261222-B408");
  assert.equal(
    createRefundRequest({
      orderId: b408.id,
      operationId: createRefundOperationId(),
      type: "After-Sales Adjustment",
      requestedCents: 1000,
      reason: "Legacy unverified attempt",
      agreement: "Should fail",
    }).ok,
    false,
  );

  // Support requests $90 refund
  const req1Op = createRefundOperationId();
  const req1 = createRefundRequest({
    orderId: order.id,
    operationId: req1Op,
    type: "Partial Cancellation Refund",
    requestedCents: 9000,
    reason: "Completed 2 of 5 sessions",
    agreement: "Agreed to refund remaining 3 sessions",
  });
  assert.equal(req1.ok, true);
  assert.equal(req1.replayed, false);
  assert.equal(req1.request.requestedCents, 9000);
  assert.equal(req1.request.status, "review");
  assert.equal(req1.order.reservedRefundCents, 9000);
  assert.equal(req1.order.availableRefundCents, 6000);
  assert.equal(req1.order.maxRefundableCents, 15000);

  // Idempotent replay of request creation
  const req1Replay = createRefundRequest({
    orderId: order.id,
    operationId: req1Op,
    type: "Partial Cancellation Refund",
    requestedCents: 9000,
    reason: "Completed 2 of 5 sessions",
    agreement: "Agreed to refund remaining 3 sessions",
  });
  assert.equal(req1Replay.ok, true);
  assert.equal(req1Replay.replayed, true);
  assert.equal(req1Replay.request.id, req1.request.id);

  // Parallel second refund request rejected while active
  assert.equal(
    createRefundRequest({
      orderId: order.id,
      operationId: createRefundOperationId(),
      type: "Partial Cancellation Refund",
      requestedCents: 1000,
      reason: "Parallel attempt",
      agreement: "Should be blocked",
    }).ok,
    false,
  );

  // Support cannot approve refund
  assert.equal(
    approveRefundRequest({
      orderId: order.id,
      requestId: req1.request.id,
      operationId: createRefundOperationId(),
      approvedCents: 7000,
      reason: "Support attempt",
    }).ok,
    false,
  );

  // Admin adjusts $90 -> $70: blank reason rejected, valid reason preserves original $90
  await switchDemoRole("admin");
  assert.equal(
    approveRefundRequest({
      orderId: order.id,
      requestId: req1.request.id,
      operationId: createRefundOperationId(),
      approvedCents: 7000,
      reason: "   ",
    }).ok,
    false,
  );

  const app1Op = createRefundOperationId();
  const app1 = approveRefundRequest({
    orderId: order.id,
    requestId: req1.request.id,
    operationId: app1Op,
    approvedCents: 7000,
    reason: "Pro-rated after actual progress audit",
    customerReconfirmed: true,
  });
  assert.equal(app1.ok, true);
  assert.equal(app1.replayed, false);
  assert.equal(app1.request.requestedCents, 9000);
  assert.equal(app1.decision.approvedCents, 7000);
  assert.equal(app1.decision.version, 1);
  assert.equal(app1.order.reservedRefundCents, 7000);
  assert.equal(app1.order.availableRefundCents, 8000);

  // R01 execution guards: cannot execute $90, cannot execute on another order
  await switchDemoRole("support");
  assert.equal(
    executeRefund({
      orderId: order.id,
      requestId: req1.request.id,
      approvalVersion: 1,
      operationId: createRefundOperationId(),
      channel: "Card (Demo)",
      result: "success",
      expectedCents: 9000,
    }).ok,
    false,
  );
  assert.equal(
    executeRefund({
      orderId: otherOrder.id,
      requestId: req1.request.id,
      approvalVersion: 1,
      operationId: createRefundOperationId(),
      channel: "Card (Demo)",
      result: "success",
    }).ok,
    false,
  );

  // Valid locked execution succeeds at $70 once
  const exec1Op = createRefundOperationId();
  const exec1 = executeRefund({
    orderId: order.id,
    requestId: req1.request.id,
    approvalVersion: 1,
    operationId: exec1Op,
    channel: "Card (Demo)",
    result: "success",
    reference: "REFUND-R01-70",
  });
  assert.equal(exec1.ok, true);
  assert.equal(exec1.replayed, false);
  assert.equal(exec1.execution.cents, 7000);
  assert.equal(exec1.order.fulfillment, "cancelled");
  assert.equal(exec1.order.payment, "paid");
  assert.equal(exec1.order.paidCents, 15000);
  assert.equal(exec1.order.refundedCents, 7000);
  assert.equal(exec1.order.netPaidCents, 8000);
  assert.equal(exec1.order.refundState, "partial");
  assert.equal(exec1.order.availableRefundCents, 8000);

  // Idempotent replay succeeds; duplicate execution with new operationId is rejected
  const exec1Replay = executeRefund({
    orderId: order.id,
    requestId: req1.request.id,
    approvalVersion: 1,
    operationId: exec1Op,
    channel: "Card (Demo)",
    result: "success",
    reference: "REFUND-R01-70",
  });
  assert.equal(exec1Replay.ok, true);
  assert.equal(exec1Replay.replayed, true);
  assert.equal(
    executeRefund({
      orderId: order.id,
      requestId: req1.request.id,
      approvalVersion: 1,
      operationId: createRefundOperationId(),
      channel: "Card (Demo)",
      result: "success",
    }).ok,
    false,
  );

  // R02: $81 exceeds $80 ceiling; $80 succeeds and reaches full "refunded"
  assert.equal(
    createRefundRequest({
      orderId: order.id,
      operationId: createRefundOperationId(),
      type: "Partial Cancellation Refund",
      requestedCents: 8100,
      reason: "Over ceiling attempt",
      agreement: "Should fail",
    }).ok,
    false,
  );
  const req2 = createRefundRequest({
    orderId: order.id,
    operationId: createRefundOperationId(),
    type: "Partial Cancellation Refund",
    requestedCents: 8000,
    reason: "Final balance refund",
    agreement: "Agreed to refund remaining $80",
  });
  assert.equal(req2.ok, true);

  await switchDemoRole("admin");
  const app2 = approveRefundRequest({
    orderId: order.id,
    requestId: req2.request.id,
    operationId: createRefundOperationId(),
    approvedCents: 8000,
  });
  assert.equal(app2.ok, true);
  const exec2 = executeRefund({
    orderId: order.id,
    requestId: req2.request.id,
    approvalVersion: 1,
    operationId: createRefundOperationId(),
    channel: "Card (Demo)",
    result: "success",
  });
  assert.equal(exec2.ok, true);
  assert.equal(exec2.order.refundedCents, 15000);
  assert.equal(exec2.order.netPaidCents, 0);
  assert.equal(exec2.order.refundState, "refunded");
  assert.equal(exec2.order.availableRefundCents, 0);

  await switchDemoRole("support");
  assert.equal(
    createRefundRequest({
      orderId: order.id,
      operationId: createRefundOperationId(),
      type: "Other",
      requestedCents: 100,
      reason: "No balance left",
      agreement: "Should fail",
    }).ok,
    false,
  );
});

test("5B R03 handles raising approved amount with reason, rejecting zero/over-ceiling, revoking approval to invalidate old version, and rejecting request to release quota", async () => {
  const order = await fixture([150]);
  assert.equal(
    recordPayment({
      orderId: order.id,
      quoteVersion: 0,
      operationId: createPaymentOperationId(),
      cents: 15000,
      channel: "Bank Transfer (Demo)",
    }).ok,
    true,
  );

  // Support requests $50
  const req1 = createRefundRequest({
    orderId: order.id,
    operationId: createRefundOperationId(),
    type: "Item / Scope Reduction",
    requestedCents: 5000,
    reason: "Reduced scope",
    agreement: "Initial estimate $50",
  });
  assert.equal(req1.ok, true);

  await switchDemoRole("admin");
  // Zero approval rejected (must use reject instead)
  const zeroApp = approveRefundRequest({
    orderId: order.id,
    requestId: req1.request.id,
    operationId: createRefundOperationId(),
    approvedCents: 0,
    reason: "No refund",
  });
  assert.equal(zeroApp.ok, false);
  assert.match(zeroApp.error, /Reject/);

  // Over ceiling approval rejected
  assert.equal(
    approveRefundRequest({
      orderId: order.id,
      requestId: req1.request.id,
      operationId: createRefundOperationId(),
      approvedCents: 15100,
      reason: "Over paid amount",
    }).ok,
    false,
  );

  // Raising amount requires a reason
  assert.equal(
    approveRefundRequest({
      orderId: order.id,
      requestId: req1.request.id,
      operationId: createRefundOperationId(),
      approvedCents: 8000,
      reason: "",
    }).ok,
    false,
  );

  // Legitimate raise $50 -> $80 succeeds (v1)
  const raised = approveRefundRequest({
    orderId: order.id,
    requestId: req1.request.id,
    operationId: createRefundOperationId(),
    approvedCents: 8000,
    reason: "Added goodwill credit after delay",
  });
  assert.equal(raised.ok, true);
  assert.equal(raised.decision.version, 1);
  assert.equal(raised.decision.approvedCents, 8000);
  assert.equal(raised.request.requestedCents, 5000);

  // Revoke v1 requires reason; once revoked, v1 cannot be executed
  assert.equal(
    revokeRefundApproval({
      orderId: order.id,
      requestId: req1.request.id,
      operationId: createRefundOperationId(),
      reason: "  ",
    }).ok,
    false,
  );
  const revoked = revokeRefundApproval({
    orderId: order.id,
    requestId: req1.request.id,
    operationId: createRefundOperationId(),
    reason: "Recalculating scope credit before payout",
  });
  assert.equal(revoked.ok, true);
  assert.equal(revoked.decision.version, 2);
  assert.equal(revoked.request.status, "review");

  assert.equal(
    executeRefund({
      orderId: order.id,
      requestId: req1.request.id,
      approvalVersion: 1,
      operationId: createRefundOperationId(),
      channel: "Bank Transfer (Demo)",
      result: "success",
    }).ok,
    false,
  );

  // Re-approve at $60 (v3); old v1 stays invalid, v3 executes at $60
  const reapproved = approveRefundRequest({
    orderId: order.id,
    requestId: req1.request.id,
    operationId: createRefundOperationId(),
    approvedCents: 6000,
    reason: "Final agreed credit $60",
  });
  assert.equal(reapproved.ok, true);
  assert.equal(reapproved.decision.version, 3);

  assert.equal(
    executeRefund({
      orderId: order.id,
      requestId: req1.request.id,
      approvalVersion: 1,
      operationId: createRefundOperationId(),
      channel: "Bank Transfer (Demo)",
      result: "success",
    }).ok,
    false,
  );

  const execV3 = executeRefund({
    orderId: order.id,
    requestId: req1.request.id,
    approvalVersion: 3,
    operationId: createRefundOperationId(),
    channel: "Bank Transfer (Demo)",
    result: "success",
  });
  assert.equal(execV3.ok, true);
  assert.equal(execV3.execution.cents, 6000);
  assert.equal(execV3.order.refundedCents, 6000);
  assert.equal(execV3.order.availableRefundCents, 9000);

  // Second request rejected by Admin -> releases quota immediately
  await switchDemoRole("support");
  const req2 = createRefundRequest({
    orderId: order.id,
    operationId: createRefundOperationId(),
    type: "Other",
    requestedCents: 4000,
    reason: "Extra claim",
    agreement: "Pending review",
  });
  assert.equal(req2.ok, true);
  assert.equal(req2.order.availableRefundCents, 5000);

  await switchDemoRole("admin");
  assert.equal(
    rejectRefundRequest({
      orderId: order.id,
      requestId: req2.request.id,
      operationId: createRefundOperationId(),
      reason: "   ",
    }).ok,
    false,
  );
  const rej = rejectRefundRequest({
    orderId: order.id,
    requestId: req2.request.id,
    operationId: createRefundOperationId(),
    reason: "Claim outside agreed scope",
  });
  assert.equal(rej.ok, true);
  assert.equal(rej.request.status, "rejected");
  assert.equal(rej.order.hasActiveRefund, false);
  assert.equal(rej.order.reservedRefundCents, 0);
  assert.equal(rej.order.availableRefundCents, 9000);
});

test("5B R04 blocks retry during pending verification, supports Support/Admin verification to failed+retry or single-counted success", async () => {
  const order = await fixture([150]);
  assert.equal(
    recordPayment({
      orderId: order.id,
      quoteVersion: 0,
      operationId: createPaymentOperationId(),
      cents: 15000,
      channel: "PayPal (Demo)",
    }).ok,
    true,
  );

  // Request 1 ($60): unknown -> retry blocked -> Support verifies failed -> retry succeeds once
  const req1 = createRefundRequest({
    orderId: order.id,
    operationId: createRefundOperationId(),
    type: "Item / Scope Reduction",
    requestedCents: 6000,
    reason: "Item removed",
    agreement: "Agreed $60 refund",
  });
  assert.equal(req1.ok, true);

  await switchDemoRole("admin");
  assert.equal(
    approveRefundRequest({
      orderId: order.id,
      requestId: req1.request.id,
      operationId: createRefundOperationId(),
      approvedCents: 6000,
    }).ok,
    true,
  );

  await switchDemoRole("support");
  const unknown1 = executeRefund({
    orderId: order.id,
    requestId: req1.request.id,
    approvalVersion: 1,
    operationId: createRefundOperationId(),
    channel: "PayPal (Demo)",
    result: "unknown",
  });
  assert.equal(unknown1.ok, true);
  assert.equal(unknown1.request.status, "verification");
  assert.equal(unknown1.order.refundedCents, 0);
  assert.equal(unknown1.order.reservedRefundCents, 6000);

  // Retry while pending verification is strictly blocked
  const blockedRetry = executeRefund({
    orderId: order.id,
    requestId: req1.request.id,
    approvalVersion: 1,
    operationId: createRefundOperationId(),
    channel: "PayPal (Demo)",
    result: "success",
  });
  assert.equal(blockedRetry.ok, false);

  // Admin cannot revoke while pending verification
  await switchDemoRole("admin");
  assert.equal(
    revokeRefundApproval({
      orderId: order.id,
      requestId: req1.request.id,
      operationId: createRefundOperationId(),
      reason: "Try revoke during verification",
    }).ok,
    false,
  );

  // Support verifies failed (A3: Support/Admin both allowed), blank note rejected
  await switchDemoRole("support");
  assert.equal(
    verifyRefundExecution({
      orderId: order.id,
      requestId: req1.request.id,
      executionId: unknown1.execution.id,
      operationId: createRefundOperationId(),
      outcome: "failed",
      note: "   ",
    }).ok,
    false,
  );
  const verifiedFail = verifyRefundExecution({
    orderId: order.id,
    requestId: req1.request.id,
    executionId: unknown1.execution.id,
    operationId: createRefundOperationId(),
    outcome: "failed",
    note: "Gateway logs confirm timeout with zero settlement",
  });
  assert.equal(verifiedFail.ok, true);
  assert.equal(verifiedFail.request.status, "failed");
  assert.equal(verifiedFail.order.refundedCents, 0);
  assert.equal(verifiedFail.order.hasActiveRefund, true);

  // Cannot open a parallel refund request while retryable failed request is active
  assert.equal(
    createRefundRequest({
      orderId: order.id,
      operationId: createRefundOperationId(),
      type: "Other",
      requestedCents: 1000,
      reason: "Duplicate while failed",
      agreement: "Blocked",
    }).ok,
    false,
  );

  // Retry on the SAME request & approval version succeeds cleanly
  const retryOk = executeRefund({
    orderId: order.id,
    requestId: req1.request.id,
    approvalVersion: 1,
    operationId: createRefundOperationId(),
    channel: "PayPal (Demo)",
    result: "success",
  });
  assert.equal(retryOk.ok, true);
  assert.equal(retryOk.request.status, "completed");
  assert.equal(retryOk.order.refundedCents, 6000);

  // Request 2 ($40): unknown -> Admin verifies success -> counted strictly once (total $100)
  const req2 = createRefundRequest({
    orderId: order.id,
    operationId: createRefundOperationId(),
    type: "Item / Scope Reduction",
    requestedCents: 4000,
    reason: "Second adjustment",
    agreement: "Agreed $40",
  });
  assert.equal(req2.ok, true);

  await switchDemoRole("admin");
  assert.equal(
    approveRefundRequest({
      orderId: order.id,
      requestId: req2.request.id,
      operationId: createRefundOperationId(),
      approvedCents: 4000,
    }).ok,
    true,
  );
  const unknown2 = executeRefund({
    orderId: order.id,
    requestId: req2.request.id,
    approvalVersion: 1,
    operationId: createRefundOperationId(),
    channel: "PayPal (Demo)",
    result: "unknown",
  });
  assert.equal(unknown2.ok, true);

  const verifyOp = createRefundOperationId();
  const verifiedOk = verifyRefundExecution({
    orderId: order.id,
    requestId: req2.request.id,
    executionId: unknown2.execution.id,
    operationId: verifyOp,
    outcome: "success",
    note: "PayPal statement confirmed single payout settled",
  });
  assert.equal(verifiedOk.ok, true);
  assert.equal(verifiedOk.replayed, false);
  assert.equal(verifiedOk.request.status, "completed");
  assert.equal(verifiedOk.order.refundedCents, 10000);
  assert.equal(verifiedOk.order.netPaidCents, 5000);

  // Replay of same verification opId succeeds; another verify/execute attempt fails
  const verifyReplay = verifyRefundExecution({
    orderId: order.id,
    requestId: req2.request.id,
    executionId: unknown2.execution.id,
    operationId: verifyOp,
    outcome: "success",
    note: "PayPal statement confirmed single payout settled",
  });
  assert.equal(verifyReplay.ok, true);
  assert.equal(verifyReplay.replayed, true);
  assert.equal(
    verifyRefundExecution({
      orderId: order.id,
      requestId: req2.request.id,
      executionId: unknown2.execution.id,
      operationId: createRefundOperationId(),
      outcome: "success",
      note: "Second verify attempt",
    }).ok,
    false,
  );
});

test("5B R05 + A1/A2/privacy/tamper supports $0 bundled item refund, completed after-sales refund, active-cancel freeze, reversal guard, customer privacy, quota failure, and tamper rejection", async (t) => {
  const { fetchMyOrders } = await import("../../src/lib/ordersApi.ts");

  // R05: $50 + $50 + $52 negotiated to $150 + $0 + $0, paid in full, started (in_progress)
  const order = await fixture([50, 50, 52]);
  assert.equal(publishQuote(order.id, 0, rows(order, [15000, 0, 0])).ok, true);
  assert.equal(
    recordPayment({
      orderId: order.id,
      quoteVersion: 1,
      operationId: createPaymentOperationId(),
      cents: 15000,
      channel: "Card (Demo)",
    }).ok,
    true,
  );
  assert.equal((await updateOrderByStaff(order.id, { status: "in_progress" })).ok, true);

  // Even though bundled line 2/3 is $0.00, Support requests $30 negotiated refund on uncancelled order (R05 + A2)
  const reqR05 = createRefundRequest({
    orderId: order.id,
    operationId: "op-r05-req",
    type: "Item / Scope Reduction",
    requestedCents: 3000,
    reason: "Private R05 zero-item unfulfilled",
    agreement: "Private R05 negotiated $30 credit for bundled $0 line",
  });
  assert.equal(reqR05.ok, true);

  await switchDemoRole("admin");
  const appR05 = approveRefundRequest({
    orderId: order.id,
    requestId: reqR05.request.id,
    operationId: "op-r05-app",
    approvedCents: 2500,
    reason: "Private Admin adjustment to $25",
  });
  assert.equal(appR05.ok, true);

  // Quota failure during execution preserves raw storage & leaves request approved
  const rawBeforeQuota = data.get(DEMO_DB_KEY);
  const failWrite = t.mock.method(window.localStorage, "setItem", () => {
    throw Error("quota");
  });
  const failedExec = executeRefund({
    orderId: order.id,
    requestId: reqR05.request.id,
    approvalVersion: 1,
    operationId: "op-r05-quota",
    channel: "Card (Demo)",
    result: "success",
  });
  failWrite.mock.restore();
  assert.equal(failedExec.ok, false);
  assert.equal(data.get(DEMO_DB_KEY), rawBeforeQuota);

  const execR05 = executeRefund({
    orderId: order.id,
    requestId: reqR05.request.id,
    approvalVersion: 1,
    operationId: "op-r05-exec",
    channel: "Card (Demo)",
    result: "success",
    reference: "SECRET-REFUND-REF-25",
    note: "Private payout note 25",
  });
  assert.equal(execR05.ok, true);
  assert.equal(execR05.order.status, "in_progress");
  assert.equal(execR05.order.payment, "paid");
  assert.equal(execR05.order.refundedCents, 2500);
  assert.equal(execR05.order.netPaidCents, 12500);

  // Active cancellation request pauses new refund creation (A2), resuming after withdraw
  await switchDemoRole("customer");
  const cancelReq = requestCancellation({
    orderId: order.id,
    operationId: createCancellationOperationId(),
    reason: "Temporary pause",
  });
  assert.equal(cancelReq.ok, true);

  await switchDemoRole("support");
  assert.equal(
    createRefundRequest({
      orderId: order.id,
      operationId: createRefundOperationId(),
      type: "Other",
      requestedCents: 1000,
      reason: "Blocked during active cancel",
      agreement: "Blocked",
    }).ok,
    false,
  );

  await switchDemoRole("customer");
  assert.equal(
    withdrawCancellationRequest({
      orderId: order.id,
      requestId: cancelReq.requestId,
      operationId: createCancellationOperationId(),
    }).ok,
    true,
  );

  // A1: Mark order Completed -> after-sales refund succeeds and preserves fulfillment="completed"
  await switchDemoRole("support");
  assert.equal((await updateOrderByStaff(order.id, { status: "completed" })).ok, true);
  const afterSales = createRefundRequest({
    orderId: order.id,
    operationId: "op-a1-req",
    type: "After-Sales Adjustment",
    requestedCents: 2000,
    reason: "Private after-sales reason",
    agreement: "Private after-sales agreement",
  });
  assert.equal(afterSales.ok, true);
  await switchDemoRole("admin");
  assert.equal(
    approveRefundRequest({
      orderId: order.id,
      requestId: afterSales.request.id,
      operationId: "op-a1-app",
      approvedCents: 2000,
    }).ok,
    true,
  );
  const afterExec = executeRefund({
    orderId: order.id,
    requestId: afterSales.request.id,
    approvalVersion: 1,
    operationId: "op-a1-exec",
    channel: "Card (Demo)",
    result: "success",
  });
  assert.equal(afterExec.ok, true);
  assert.equal(afterExec.order.status, "completed");
  assert.equal(afterExec.order.fulfillment, "completed");
  assert.equal(afterExec.order.refundedCents, 4500);
  assert.equal(afterExec.order.netPaidCents, 10500);

  // Customer view sees public refund summary with ZERO internal leaks
  await switchDemoRole("customer");
  const custDetail = (await fetchOrderById(order.id)).order;
  const custList = (await fetchMyOrders(order.user_id)).orders.find((o) => o.id === order.id);
  for (const view of [custDetail, custList]) {
    assert.equal(view.refundState, "partial");
    assert.equal(view.refundedCents, 4500);
    assert.equal(view.netPaidCents, 10500);
    assert.equal(view.reservedRefundCents, undefined);
    assert.equal(view.availableRefundCents, undefined);
    assert.equal(view.refunds.length, 2);
    assert.equal(view.refunds[0].refundedCents, 2500);
    assert.equal(view.refunds[0].requestedCents, undefined);
    const json = JSON.stringify(view);
    for (const secret of [
      "Private R05 zero-item unfulfilled",
      "Private R05 negotiated $30 credit",
      "Private Admin adjustment to $25",
      "SECRET-REFUND-REF-25",
      "Private payout note 25",
      "Private after-sales reason",
      "Private after-sales agreement",
      "op-r05-req",
      "op-r05-app",
      "op-r05-exec",
      "Maya",
      "Alex",
      "3000",
    ]) {
      assert.equal(json.includes(secret), false, `Customer view leaked ${secret}`);
    }
  }

  // Pre-start reversal guard: active refund pauses reversal; after partial refund, cannot reverse below refundedCents
  const pendingCreate = await createOrderFromCart($cart.get(), form);
  assert.equal(pendingCreate.ok, true);
  const pendingOrder = loadDemoDb().orders.find((o) => o.id === pendingCreate.order.id);
  await switchDemoRole("support");
  const p1 = recordPayment({
    orderId: pendingOrder.id,
    quoteVersion: 0,
    operationId: createPaymentOperationId(),
    cents: Math.round(pendingOrder.subtotal * 100),
    channel: "Card (Demo)",
  });
  assert.equal(p1.ok, true);
  const pRef = createRefundRequest({
    orderId: pendingOrder.id,
    operationId: createRefundOperationId(),
    type: "Item / Scope Reduction",
    requestedCents: 2000,
    reason: "Pre-start partial refund",
    agreement: "Agreed $20",
  });
  assert.equal(pRef.ok, true);
  assert.equal(
    requestPaymentCorrection({
      orderId: pendingOrder.id,
      receiptId: p1.receipt.id,
      operationId: createPaymentOperationId(),
      reason: "Blocked while refund active",
    }).ok,
    false,
  );
  await switchDemoRole("admin");
  assert.equal(
    reversePayment({
      orderId: pendingOrder.id,
      receiptId: p1.receipt.id,
      operationId: createPaymentOperationId(),
      reason: "Blocked while refund active",
    }).ok,
    false,
  );
  assert.equal(
    approveRefundRequest({
      orderId: pendingOrder.id,
      requestId: pRef.request.id,
      operationId: createRefundOperationId(),
      approvedCents: 2000,
    }).ok,
    true,
  );
  assert.equal(
    executeRefund({
      orderId: pendingOrder.id,
      requestId: pRef.request.id,
      approvalVersion: 1,
      operationId: createRefundOperationId(),
      channel: "Card (Demo)",
      result: "success",
    }).ok,
    true,
  );
  // Even after refund completed, reversing the $100 receipt would drop paid ($0) below refunded ($20) -> blocked!
  assert.equal(
    reversePayment({
      orderId: pendingOrder.id,
      receiptId: p1.receipt.id,
      operationId: createPaymentOperationId(),
      reason: "Would drop paid below refunded",
    }).ok,
    false,
  );

  // Fresh reload accepts valid v4 ledger with refunds
  const reloadedMod = await import("../../src/lib/demoDb.ts?5b-reload");
  assert.equal(reloadedMod.loadDemoDb().version, 4);
  assert.equal(reloadedMod.$storageNotice.get(), "");

  // Tamper checks
  const validDb = loadDemoDb();
  const targetTradeIdx = validDb.trades.findIndex((tr) => tr.orderId === order.id);
  const cases = [];

  // 1) Admin forged as refund requester
  const adminReq = structuredClone(validDb);
  adminReq.trades[targetTradeIdx].refunds[0].actor.role = "admin";
  cases.push(["admin-requester", adminReq]);

  // 2) Execution cents mismatched against approvedCents
  const badExecCents = structuredClone(validDb);
  badExecCents.trades[targetTradeIdx].refunds[0].executions[0].cents = 3000;
  cases.push(["mismatched-exec-cents", badExecCents]);

  // 3) Missing refund.executed audit
  const missingExecAudit = structuredClone(validDb);
  missingExecAudit.audit = missingExecAudit.audit.filter((e) => e.action !== "refund.executed");
  cases.push(["missing-refund-exec-audit", missingExecAudit]);

  // 4) Refunded exceeds paidCents
  const overPaid = structuredClone(validDb);
  overPaid.trades[targetTradeIdx].refunds[0].decisions[0].approvedCents = 20000;
  overPaid.trades[targetTradeIdx].refunds[0].executions[0].cents = 20000;
  cases.push(["refunded-over-paid", overPaid]);

  // 5) Two active refund requests on same order
  const twoActive = structuredClone(validDb);
  const activeA = structuredClone(twoActive.trades[targetTradeIdx].refunds[0]);
  activeA.id = "ref-active-a";
  activeA.operationId = "op-active-a";
  activeA.status = "review";
  activeA.decisions = [];
  activeA.executions = [];
  const activeB = structuredClone(activeA);
  activeB.id = "ref-active-b";
  activeB.operationId = "op-active-b";
  twoActive.trades[targetTradeIdx].refunds.push(activeA, activeB);
  cases.push(["two-active-refunds", twoActive]);

  const original = data.get(DEMO_DB_KEY);
  try {
    for (const [label, badState] of cases) {
      const raw = JSON.stringify(badState);
      data.set(DEMO_DB_KEY, raw);
      const probe = await import(`../../src/lib/demoDb.ts?5b-tamper-${label}`);
      assert.equal(probe.saveDemoDb(probe.loadDemoDb()), false, `Expected ${label} to be rejected`);
      assert.match(probe.$storageNotice.get(), /Invalid/, `Expected Invalid notice for ${label}`);
      assert.equal(data.get(DEMO_DB_KEY), raw, `Expected raw snapshot preserved for ${label}`);
    }
  } finally {
    data.set(DEMO_DB_KEY, original);
  }
});
