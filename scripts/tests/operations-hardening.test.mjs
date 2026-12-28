import historicalRefunds from "./refunds-v4-fddcae8.json" with { type: "json" };
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ensureDemoBeforeEach,
  $storageNotice,
  countStaffQueues,
  matchesStaffQueue,
  summarizeLifecycleDimensions,
  loadDemoDb,
  saveDemoDb,
  DEMO_DB_KEY,
  demoIdentities,
  isPersistedStateValid,
  isPersistedLedgerValid,
  switchDemoRole,
  resetAllDemoData,
  loadExceptionScenarios,
  $cart,
  addToCart,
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
  parsePaymentUsdToCents,
  recordPayment,
  rejectCancellationRequest,
  rejectPaymentCorrection,
  requestCancellation,
  requestPaymentCorrection,
  reversePayment,
  startOrderWithException,
  updateOrderByStaff,
  withdrawCancellationRequest,
  acceptQuote,
  approveZero,
  publishQuote,
  fetchAllOrdersForStaff,
  fetchOrderById,
  form,
  rows,
  fixture,
  assertPersistedSnapshotValid,
  assertPayloadHidesInternal,
  createPaidFixedOrderFixture,
} from "./helpers.mjs";

ensureDemoBeforeEach();
test("6A public order timeline covers full lifecycle milestones with zero internal data leaks", async () => {
  await switchDemoRole("customer");
  await addToCart({
    product_id: 2,
    product_name: "Sovereign Protocol",
    product_image: "/images/cards/card-2.svg",
    tier_name: "Clear Coaching",
    addon_name: "",
    zone_name: "",
    unit_price: 79,
    is_quote: false,
    quantity: 1,
  });
  const created = await createOrderFromCart($cart.get(), {
    character_name: "TimelineTester",
    server_region: "EU — Central",
    discord_username: "timeline.sam",
    customer_note: "Customer public note",
  });
  assert.equal(created.ok, true);
  const orderId = created.order.id;

  // Support publishes quote with Other internal note + Negotiated Price
  await switchDemoRole("support");
  const beforeView = (await fetchOrderById(orderId)).order;
  const qRes = publishQuote(
    orderId,
    0,
    [
      { id: beforeView.order_items[0].id, cents: 15000, reason: "Negotiated Price" },
      {
        id: beforeView.order_items[1].id,
        cents: 0,
        reason: "Other",
        note: "SECRET_QUOTE_OTHER_NOTE",
      },
    ],
    "",
  );
  assert.equal(qRes.ok, true);

  // Customer confirms final price
  await switchDemoRole("customer");
  assert.equal((await acceptQuote(orderId, 1)).ok, true);

  // Support logs deposit with secret reference/note, requests correction; Admin rejects, then reverses and re-records deposit + exception start + final balance
  await switchDemoRole("support");
  const r1 = recordPayment({
    orderId,
    quoteVersion: 1,
    cents: 5000,
    channel: "Bank Transfer (Demo)",
    operationId: createPaymentOperationId(),
    reference: "SECRET_REF_001",
    note: "SECRET_PAY_NOTE_001",
  });
  assert.equal(r1.ok, true);
  const cReq = requestPaymentCorrection({
    orderId,
    receiptId: r1.receipt.id,
    operationId: createPaymentOperationId(),
    reason: "SECRET_CORRECTION_REASON",
  });
  assert.equal(cReq.ok, true);

  await switchDemoRole("admin");
  assert.equal(
    reversePayment({
      orderId,
      receiptId: r1.receipt.id,
      operationId: createPaymentOperationId(),
      reason: "SECRET_REVERSAL_REASON",
    }).ok,
    true,
  );

  const r2 = recordPayment({
    orderId,
    quoteVersion: 1,
    cents: 5000,
    channel: "Card (Demo)",
    operationId: createPaymentOperationId(),
    reference: "SECRET_REF_002",
    note: "SECRET_PAY_NOTE_002",
  });
  assert.equal(r2.ok, true);
  assert.equal(
    startOrderWithException({
      orderId,
      quoteVersion: 1,
      operationId: createPaymentOperationId(),
      reason: "SECRET_EXCEPTION_START_REASON",
    }).ok,
    true,
  );
  assert.equal(
    recordPayment({
      orderId,
      quoteVersion: 1,
      cents: 10000,
      channel: "Card (Demo)",
      operationId: createPaymentOperationId(),
    }).ok,
    true,
  );

  // Staff submits cancellation on behalf (internal reason), halts (secret reason/progress), completes (secret resolution reason)
  await switchDemoRole("support");
  const cancelReq = requestCancellation({
    orderId,
    operationId: createCancellationOperationId(),
    reason: "SECRET_STAFF_CANCEL_REASON",
  });
  assert.equal(cancelReq.ok, true);
  assert.equal(
    haltOrderForCancellation({
      orderId,
      requestId: cancelReq.request.id,
      operationId: createCancellationOperationId(),
      reason: "SECRET_HALT_REASON",
      progressNote: "SECRET_PROGRESS_NOTE",
    }).ok,
    true,
  );
  assert.equal(
    completeCancellation({
      orderId,
      requestId: cancelReq.request.id,
      operationId: createCancellationOperationId(),
      reason: "SECRET_COMPLETE_CANCEL_REASON",
    }).ok,
    true,
  );

  // Support requests $90 refund -> Admin adjusts to $70 -> revokes -> re-approves $70 -> unknown -> verify failed -> retry success
  const refReq = createRefundRequest({
    orderId,
    operationId: createRefundOperationId(),
    type: "Partial Cancellation Refund",
    requestedCents: 9000,
    reason: "SECRET_REFUND_REASON",
    agreement: "SECRET_REFUND_AGREEMENT",
  });
  assert.equal(refReq.ok, true);

  await switchDemoRole("admin");
  assert.equal(
    approveRefundRequest({
      orderId,
      requestId: refReq.request.id,
      operationId: createRefundOperationId(),
      approvedCents: 7000,
      reason: "SECRET_ADJUST_REASON_1",
      customerReconfirmed: true,
    }).ok,
    true,
  );
  assert.equal(
    revokeRefundApproval({
      orderId,
      requestId: refReq.request.id,
      operationId: createRefundOperationId(),
      reason: "SECRET_REVOKE_REASON",
    }).ok,
    true,
  );
  assert.equal(
    approveRefundRequest({
      orderId,
      requestId: refReq.request.id,
      operationId: createRefundOperationId(),
      approvedCents: 7000,
      reason: "SECRET_ADJUST_REASON_2",
      customerReconfirmed: true,
    }).ok,
    true,
  );

  await switchDemoRole("support");
  const uExec = executeRefund({
    orderId,
    requestId: refReq.request.id,
    approvalVersion: 3,
    operationId: createRefundOperationId(),
    channel: "Card (Demo)",
    result: "unknown",
    reference: "SECRET_REFUND_EXEC_REF_1",
    note: "SECRET_REFUND_EXEC_NOTE_1",
  });
  assert.equal(uExec.ok, true);
  assert.equal(
    verifyRefundExecution({
      orderId,
      requestId: refReq.request.id,
      executionId: uExec.execution.id,
      operationId: createRefundOperationId(),
      outcome: "failed",
      note: "SECRET_VERIFY_FAIL_NOTE",
    }).ok,
    true,
  );
  assert.equal(
    executeRefund({
      orderId,
      requestId: refReq.request.id,
      approvalVersion: 3,
      operationId: createRefundOperationId(),
      channel: "Card (Demo)",
      result: "success",
      reference: "SECRET_REFUND_EXEC_REF_2",
      note: "SECRET_REFUND_EXEC_NOTE_2",
    }).ok,
    true,
  );

  await switchDemoRole("customer");
  const custOrder = (await fetchOrderById(orderId)).order;
  assert.ok(Array.isArray(custOrder.timeline));
  const titles = custOrder.timeline.map((ev) => ev.title);
  assert.ok(titles.includes("Order placed"));
  assert.ok(titles.some((t) => t.startsWith("Quote v1 published · $150.00")));
  assert.ok(titles.includes("Final price confirmed & locked"));
  assert.ok(titles.includes("Payment received · +$50.00"));
  assert.ok(titles.includes("Payment adjustment · −$50.00"));
  assert.ok(titles.includes("Payment received · +$100.00"));
  assert.ok(titles.includes("Service started"));
  assert.ok(titles.includes("Cancellation requested"));
  assert.ok(titles.includes("Service halted"));
  assert.ok(titles.includes("Cancellation completed"));
  assert.ok(titles.includes("Refund request opened"));
  assert.ok(titles.includes("Refund approved · $70.00"));
  assert.ok(titles.includes("Refund completed · $70.00"));

  // Timeline must be strictly newest-first and contain zero internal details
  for (let i = 1; i < custOrder.timeline.length; i += 1) {
    assert.ok(
      Date.parse(custOrder.timeline[i - 1].at) >= Date.parse(custOrder.timeline[i].at),
      "Timeline should be ordered newest first",
    );
  }
  const serialized = JSON.stringify(custOrder.timeline);
  for (const secret of [
    "SECRET_QUOTE_OTHER_NOTE",
    "SECRET_REF_001",
    "SECRET_PAY_NOTE_001",
    "SECRET_CORRECTION_REASON",
    "SECRET_REVERSAL_REASON",
    "SECRET_REF_002",
    "SECRET_PAY_NOTE_002",
    "SECRET_EXCEPTION_START_REASON",
    "SECRET_STAFF_CANCEL_REASON",
    "SECRET_HALT_REASON",
    "SECRET_PROGRESS_NOTE",
    "SECRET_COMPLETE_CANCEL_REASON",
    "SECRET_REFUND_REASON",
    "SECRET_REFUND_AGREEMENT",
    "SECRET_ADJUST_REASON_1",
    "SECRET_REVOKE_REASON",
    "SECRET_ADJUST_REASON_2",
    "SECRET_REFUND_EXEC_REF_1",
    "SECRET_REFUND_EXEC_NOTE_1",
    "SECRET_VERIFY_FAIL_NOTE",
    "SECRET_REFUND_EXEC_REF_2",
    "SECRET_REFUND_EXEC_NOTE_2",
    "$90.00",
    "Maya",
    "Alex",
    "revoked",
    "exception",
  ]) {
    assert.equal(
      serialized.toLowerCase().includes(secret.toLowerCase()),
      false,
      `Public timeline leaked internal string: ${secret}`,
    );
  }
});

test("6A loadExceptionScenarios loads 3 audited exception orders that pass validLedger and support full workflows", async () => {
  assert.equal(loadDemoDb().orders.length, 3);

  await switchDemoRole("admin");
  assert.equal(await loadExceptionScenarios(), true);

  // Active role stays Admin after loading exception scenarios
  const db = loadDemoDb();
  assert.equal(db.activeUserId, demoIdentities.admin);
  assert.equal(db.orders.length, 6);
  assert.equal(db.trades.length, 6);

  // Fresh module load accepts the seeded exception state without read-only fallback
  const reloaded = await import("../../src/lib/demoDb.ts?6a-scenarios-reload");
  assert.equal(reloaded.loadDemoDb().orders.length, 6);
  assert.equal(reloaded.$storageNotice.get(), "");

  const staffRes = await fetchAllOrdersForStaff("all");
  assert.equal(staffRes.ok, true);
  const counts = countStaffQueues(staffRes.orders);
  assert.deepEqual(counts, {
    all: 6,
    quote: 1,
    correction: 1,
    balance: 1,
    cancellation: 1,
    refund_review: 1,
    refund_payout: 0,
  });

  // Follow-up 1: D204 reject correction -> exception start -> pay remaining $99 -> completed
  const d204 = staffRes.orders.find((o) => o.id === "demo-order-d204");
  assert.ok(d204);
  assert.equal(
    rejectPaymentCorrection({
      orderId: d204.id,
      requestId: d204.paymentCorrections[0].id,
      operationId: createPaymentOperationId(),
      reason: "Reference verified valid",
    }).ok,
    true,
  );
  assert.equal(
    startOrderWithException({
      orderId: d204.id,
      quoteVersion: 0,
      operationId: createPaymentOperationId(),
      reason: "VIP deposit exception approved",
    }).ok,
    true,
  );
  assert.equal(
    recordPayment({
      orderId: d204.id,
      quoteVersion: 0,
      cents: 9900,
      channel: "Card (Demo)",
      operationId: createPaymentOperationId(),
    }).ok,
    true,
  );
  assert.equal((await updateOrderByStaff(d204.id, { status: "completed" })).ok, true);

  // Follow-up 2: E519 halt -> complete cancellation
  await switchDemoRole("support");
  const e519 = (await fetchOrderById("demo-order-e519")).order;
  assert.equal(
    haltOrderForCancellation({
      orderId: e519.id,
      requestId: e519.cancellations[0].id,
      operationId: createCancellationOperationId(),
      reason: "Coach paused run at Stage II",
      progressNote: "Stages I-II finished",
    }).ok,
    true,
  );
  assert.equal(
    completeCancellation({
      orderId: e519.id,
      requestId: e519.cancellations[0].id,
      operationId: createCancellationOperationId(),
      reason: "Finalized cancellation after halt",
    }).ok,
    true,
  );

  // Follow-up 3: F831 Admin adjusts $90 -> $70, executes locked $70; Customer sees clean public timeline
  await switchDemoRole("admin");
  const f831 = (await fetchOrderById("demo-order-f831")).order;
  assert.equal(
    approveRefundRequest({
      orderId: f831.id,
      requestId: f831.refunds[0].id,
      operationId: createRefundOperationId(),
      approvedCents: 7000,
      reason: "Adjusted for delivered first encounter",
      customerReconfirmed: true,
    }).ok,
    true,
  );
  assert.equal(
    executeRefund({
      orderId: f831.id,
      requestId: f831.refunds[0].id,
      approvalVersion: 1,
      operationId: createRefundOperationId(),
      channel: "PayPal (Demo)",
      result: "success",
    }).ok,
    true,
  );

  await switchDemoRole("customer");
  const custF831 = (await fetchOrderById("demo-order-f831")).order;
  assert.equal(custF831.refundedCents, 7000);
  assert.equal(custF831.netPaidCents, 8000);
  assert.ok(custF831.timeline.some((ev) => ev.title === "Refund completed · $70.00"));
  assert.equal(JSON.stringify(custF831.timeline).includes("$90.00"), false);

  // Reset restores clean 3-order baseline
  assert.equal(await resetAllDemoData(), true);
  assert.equal(loadDemoDb().orders.length, 3);
});

test("6B staffQueue pure helpers classify queues and four-dimension summaries accurately", async () => {
  await switchDemoRole("admin");
  assert.equal(await loadExceptionScenarios(), true);

  const staffRes = await fetchAllOrdersForStaff("all");
  const d204 = staffRes.orders.find((o) => o.id === "demo-order-d204");
  const e519 = staffRes.orders.find((o) => o.id === "demo-order-e519");
  const f831 = staffRes.orders.find((o) => o.id === "demo-order-f831");

  assert.equal(matchesStaffQueue(d204, "correction"), true);
  assert.equal(matchesStaffQueue(d204, "balance"), true);
  assert.equal(matchesStaffQueue(d204, "cancellation"), false);
  assert.deepEqual(summarizeLifecycleDimensions(d204), {
    fulfillment: "Pending",
    payment: "Partially Paid",
    cancellation: "None",
    refund: "None",
  });

  assert.equal(matchesStaffQueue(e519, "cancellation"), true);
  assert.deepEqual(summarizeLifecycleDimensions(e519), {
    fulfillment: "In Progress",
    payment: "Paid in Full",
    cancellation: "Requested · Review",
    refund: "None",
  });

  assert.equal(matchesStaffQueue(f831, "refund_review"), true);
  assert.equal(matchesStaffQueue(f831, "refund_payout"), false);
  assert.deepEqual(summarizeLifecycleDimensions(f831), {
    fulfillment: "Cancelled",
    payment: "Paid in Full",
    cancellation: "Completed",
    refund: "Pending Admin Review",
  });

  // Approve F831 -> moves from refund_review to refund_payout
  assert.equal(
    approveRefundRequest({
      orderId: f831.id,
      requestId: f831.refunds[0].id,
      operationId: createRefundOperationId(),
      approvedCents: 7000,
      reason: "Queue transition check",
    }).ok,
    true,
  );
  const f831Approved = (await fetchOrderById("demo-order-f831")).order;
  assert.equal(matchesStaffQueue(f831Approved, "refund_review"), false);
  assert.equal(matchesStaffQueue(f831Approved, "refund_payout"), true);
  assert.equal(summarizeLifecycleDimensions(f831Approved).refund, "Approved · Ready to Execute");
});

test("8A cross-workflow fixtures verify persisted snapshots and customer payload boundaries", async () => {
  const { orderId, receipts } = await createPaidFixedOrderFixture({ payCentsList: [8900] });
  assert.equal(receipts.length, 1);

  await switchDemoRole("support");
  const staffNote = "Internal 8A fixture note only for staff";
  assert.equal((await updateOrderByStaff(orderId, { staff_note: staffNote })).ok, true);

  await switchDemoRole("customer");
  const customerView = await fetchOrderById(orderId);
  assert.equal(customerView.ok, true);
  assertPayloadHidesInternal(customerView, [staffNote, demoIdentities.support, "Maya"]);
  assertPersistedSnapshotValid();
});

test("8B01-02 reversing the last receipt to zero succeeds after rejected refunds while active and completed refunds still block", async () => {
  // 1) No refund history -> reversing sole receipt to zero succeeds and keeps first-receipt lock
  const noHistory = await createPaidFixedOrderFixture({ payCentsList: [8900] });
  await switchDemoRole("admin");
  const revNoHistory = reversePayment({
    orderId: noHistory.orderId,
    receiptId: noHistory.receipts[0].id,
    operationId: createPaymentOperationId(),
    reason: "Reversing sole receipt with no refund history",
  });
  assert.equal(revNoHistory.ok, true, revNoHistory.error);
  assert.equal(revNoHistory.order.paidCents, 0);
  assert.equal(revNoHistory.order.payment, "unpaid");
  assert.equal(revNoHistory.order.quote.locked, true);
  assertPersistedSnapshotValid();

  // 2) Rejected refund history -> zero reserved / zero refunded -> reversing sole receipt to zero succeeds
  await resetAllDemoData();
  const rejectedCase = await createPaidFixedOrderFixture({ payCentsList: [8900] });
  await switchDemoRole("support");
  const rejReq = createRefundRequest({
    orderId: rejectedCase.orderId,
    operationId: createRefundOperationId(),
    type: "Item / Scope Reduction",
    requestedCents: 3000,
    reason: "Customer asked for discount before start",
    agreement: "Pending review",
  });
  assert.equal(rejReq.ok, true, rejReq.error);

  await switchDemoRole("admin");
  const rejected = rejectRefundRequest({
    orderId: rejectedCase.orderId,
    requestId: rejReq.request.id,
    operationId: createRefundOperationId(),
    reason: "Will reverse misrecorded payment instead",
  });
  assert.equal(rejected.ok, true, rejected.error);

  const revAfterReject = reversePayment({
    orderId: rejectedCase.orderId,
    receiptId: rejectedCase.receipts[0].id,
    operationId: createPaymentOperationId(),
    reason: "Reverse misrecorded sole payment after refund rejection",
  });
  assert.equal(revAfterReject.ok, true, revAfterReject.error);
  assert.equal(revAfterReject.order.paidCents, 0);
  assert.equal(revAfterReject.order.payment, "unpaid");
  assert.equal(revAfterReject.order.quote.locked, true);
  assert.equal(revAfterReject.order.refunds.length, 1);
  assert.equal(revAfterReject.order.refunds[0].status, "rejected");
  const persistedAfterReject = assertPersistedSnapshotValid();
  const persistedTrade = persistedAfterReject.trades.find(
    (entry) => entry.orderId === rejectedCase.orderId,
  );
  assert.equal(persistedTrade.lock?.via, "receipt");
  assert.equal(persistedTrade.refunds.length, 1);

  // After reversing to zero, creating a new refund is still rejected
  await switchDemoRole("support");
  assert.equal(
    createRefundRequest({
      orderId: rejectedCase.orderId,
      operationId: createRefundOperationId(),
      type: "Other",
      requestedCents: 1000,
      reason: "Try refund at zero balance",
      agreement: "Should fail",
    }).ok,
    false,
  );

  // 3) Active refund request -> reversing sole receipt blocked and snapshot unchanged
  await resetAllDemoData();
  const activeCase = await createPaidFixedOrderFixture({ payCentsList: [8900] });
  await switchDemoRole("support");
  assert.equal(
    createRefundRequest({
      orderId: activeCase.orderId,
      operationId: createRefundOperationId(),
      type: "Item / Scope Reduction",
      requestedCents: 3000,
      reason: "Active refund blocks reversal",
      agreement: "Under review",
    }).ok,
    true,
  );
  await switchDemoRole("admin");
  const activeBeforeRaw = window.localStorage.getItem(DEMO_DB_KEY);
  const revDuringActive = reversePayment({
    orderId: activeCase.orderId,
    receiptId: activeCase.receipts[0].id,
    operationId: createPaymentOperationId(),
    reason: "Should be blocked by active refund",
  });
  assert.equal(revDuringActive.ok, false);
  assert.equal(window.localStorage.getItem(DEMO_DB_KEY), activeBeforeRaw);
  assertPersistedSnapshotValid();

  // 4) Completed refund -> reversing sole receipt blocked and snapshot unchanged
  await resetAllDemoData();
  const completedCase = await createPaidFixedOrderFixture({ payCentsList: [8900] });
  await switchDemoRole("support");
  const compReq = createRefundRequest({
    orderId: completedCase.orderId,
    operationId: createRefundOperationId(),
    type: "Item / Scope Reduction",
    requestedCents: 3000,
    reason: "Partial refund before start",
    agreement: "Agreed $30 back",
  });
  assert.equal(compReq.ok, true);
  await switchDemoRole("admin");
  assert.equal(
    approveRefundRequest({
      orderId: completedCase.orderId,
      requestId: compReq.request.id,
      operationId: createRefundOperationId(),
      approvedCents: 3000,
      reason: "Approved",
    }).ok,
    true,
  );
  assert.equal(
    executeRefund({
      orderId: completedCase.orderId,
      requestId: compReq.request.id,
      approvalVersion: 1,
      operationId: createRefundOperationId(),
      channel: "Stripe (Demo)",
      result: "success",
    }).ok,
    true,
  );
  const completedBeforeRaw = window.localStorage.getItem(DEMO_DB_KEY);
  const revAfterCompleted = reversePayment({
    orderId: completedCase.orderId,
    receiptId: completedCase.receipts[0].id,
    operationId: createPaymentOperationId(),
    reason: "Should be blocked by completed refund",
  });
  assert.equal(revAfterCompleted.ok, false);
  assert.equal(window.localStorage.getItem(DEMO_DB_KEY), completedBeforeRaw);
  assertPersistedSnapshotValid();

  // Tamper check: order with zero payment history cannot carry fabricated rejected refund history
  const tampered = structuredClone(persistedAfterReject);
  const tamperedTrade = tampered.trades.find((entry) => entry.orderId === rejectedCase.orderId);
  tamperedTrade.payments = [];
  tamperedTrade.lock = undefined;
  assert.equal(isPersistedLedgerValid(tampered), false);
});

test("8B03-06 customer cancellation commands and replays never expose internal request objects or staff details", async () => {
  // Scenario 1: Staff submits cancellation on behalf (secret reason) -> Customer withdraws & replays
  const s1 = await createPaidFixedOrderFixture({ payCentsList: [8900] });
  await switchDemoRole("support");
  const staffNote = "SECRET_8B_STAFF_NOTE";
  assert.equal((await updateOrderByStaff(s1.orderId, { staff_note: staffNote })).ok, true);
  const staffReq = requestCancellation({
    orderId: s1.orderId,
    operationId: createCancellationOperationId(),
    reason: "SECRET_8B_STAFF_BEHALF_REASON",
  });
  assert.equal(staffReq.ok, true);
  assert.equal(staffReq.requestId, staffReq.request.id);

  await switchDemoRole("customer");
  const wdOp = createCancellationOperationId();
  const wdRes = withdrawCancellationRequest({
    orderId: s1.orderId,
    requestId: staffReq.requestId,
    operationId: wdOp,
    reason: "Keep my order active",
  });
  assert.equal(wdRes.ok, true, wdRes.error);
  assert.equal(wdRes.request, undefined);
  assert.equal("request" in wdRes, false);
  assert.equal(wdRes.requestId, staffReq.requestId);
  assertPayloadHidesInternal(wdRes, [
    "SECRET_8B_STAFF_BEHALF_REASON",
    staffNote,
    demoIdentities.support,
    "Maya",
  ]);

  const wdReplay = withdrawCancellationRequest({
    orderId: s1.orderId,
    requestId: staffReq.requestId,
    operationId: wdOp,
    reason: "Keep my order active",
  });
  assert.equal(wdReplay.ok, true);
  assert.equal(wdReplay.replayed, true);
  assert.equal(wdReplay.request, undefined);
  assert.equal("request" in wdReplay, false);
  assert.equal(wdReplay.requestId, staffReq.requestId);
  assertPayloadHidesInternal(wdReplay, [
    "SECRET_8B_STAFF_BEHALF_REASON",
    staffNote,
    demoIdentities.support,
    "Maya",
  ]);

  // Scenario 2: Customer submits cancellation -> Admin rejects (secret reason) -> Customer replays original opId
  const custOp = createCancellationOperationId();
  const custReq = requestCancellation({
    orderId: s1.orderId,
    operationId: custOp,
    reason: "Customer schedule conflict",
  });
  assert.equal(custReq.ok, true, custReq.error);
  assert.equal(custReq.request, undefined);
  assert.equal("request" in custReq, false);
  assert.equal(typeof custReq.requestId, "string");
  assertPayloadHidesInternal(custReq, [
    "SECRET_8B_STAFF_BEHALF_REASON",
    staffNote,
    demoIdentities.support,
    "Maya",
  ]);

  await switchDemoRole("admin");
  const adminReject = rejectCancellationRequest({
    orderId: s1.orderId,
    requestId: custReq.requestId,
    operationId: createCancellationOperationId(),
    reason: "SECRET_8B_ADMIN_REJECT_REASON",
  });
  assert.equal(adminReject.ok, true, adminReject.error);
  assert.equal(adminReject.request.resolution.reason, "SECRET_8B_ADMIN_REJECT_REASON");

  await switchDemoRole("customer");
  const custReplay = requestCancellation({
    orderId: s1.orderId,
    operationId: custOp,
    reason: "Customer schedule conflict",
  });
  assert.equal(custReplay.ok, true);
  assert.equal(custReplay.replayed, true);
  assert.equal(custReplay.request, undefined);
  assert.equal("request" in custReplay, false);
  assert.equal(custReplay.requestId, custReq.requestId);
  assertPayloadHidesInternal(custReplay, [
    "SECRET_8B_ADMIN_REJECT_REASON",
    "SECRET_8B_STAFF_BEHALF_REASON",
    staffNote,
    demoIdentities.admin,
    demoIdentities.support,
    "Alex",
    "Maya",
  ]);

  // Failed customer replay with mismatched details does not leak staff info either
  const mismatch = requestCancellation({
    orderId: s1.orderId,
    operationId: custOp,
    reason: "Different reason",
  });
  assert.equal(mismatch.ok, false);
  assertPayloadHidesInternal(mismatch, [
    "SECRET_8B_ADMIN_REJECT_REASON",
    "SECRET_8B_STAFF_BEHALF_REASON",
    demoIdentities.admin,
    demoIdentities.support,
  ]);

  // Other customer commands (cancelOrderDirect, acceptQuote, fetchOrderById) also strip staff details
  await resetAllDemoData();
  const directTarget = await createOrderFromCart($cart.get(), form);
  assert.equal(directTarget.ok, true);
  await switchDemoRole("support");
  assert.equal(
    (await updateOrderByStaff(directTarget.order.id, { staff_note: "SECRET_DIRECT_NOTE" })).ok,
    true,
  );
  await switchDemoRole("customer");
  const directRes = cancelOrderDirect({
    orderId: directTarget.order.id,
    reason: "Changed my mind",
  });
  assert.equal(directRes.ok, true);
  assertPayloadHidesInternal(directRes, ["SECRET_DIRECT_NOTE", demoIdentities.support, "Maya"]);

  // acceptQuote customer response check on A102
  await resetAllDemoData();
  const a102 = loadDemoDb().orders[0];
  await switchDemoRole("support");
  assert.equal(
    (await updateOrderByStaff(a102.id, { staff_note: "SECRET_QUOTE_STAFF_NOTE" })).ok,
    true,
  );
  assert.equal(
    publishQuote(a102.id, 0, [
      { id: a102.order_items[0].id, cents: 8900 },
      { id: a102.order_items[1].id, cents: 3100, reason: "Other", note: "SECRET_OTHER_QUOTE_NOTE" },
    ]).ok,
    true,
  );
  await switchDemoRole("customer");
  const acceptRes = acceptQuote(a102.id, 1);
  assert.equal(acceptRes.ok, true);
  assertPayloadHidesInternal(acceptRes, [
    "SECRET_QUOTE_STAFF_NOTE",
    "SECRET_OTHER_QUOTE_NOTE",
    demoIdentities.support,
    "Maya",
  ]);
  assertPersistedSnapshotValid();
});

test("8C01-04 checkout validates real cart ownership, positive quantities, and requestId idempotency across replay, mismatch, cross-customer, and re-purchase", async () => {
  const { signUpWithEmail } = await import("../../src/lib/authStore.ts");
  const { createCheckoutRequestId } = await import("../../src/lib/ordersApi.ts");

  await switchDemoRole("customer");
  const initialCart = $cart.get();
  assert.equal(initialCart.length, 1);

  // 1) Invalid quantity (0, negative, float, >99) is rejected without corrupting persisted snapshot
  const beforeInvalidRaw = window.localStorage.getItem(DEMO_DB_KEY);
  for (const badQty of [0, -1, 1.5, 100]) {
    const badRes = await createOrderFromCart([{ ...initialCart[0], quantity: badQty }], form);
    assert.equal(badRes.ok, false, `quantity ${badQty} must be rejected`);
  }
  assert.equal(window.localStorage.getItem(DEMO_DB_KEY), beforeInvalidRaw);
  assertPersistedSnapshotValid();

  // 2) Duplicate submission without requestId using already-consumed cart items is rejected
  const firstNoId = await createOrderFromCart(initialCart, form);
  assert.equal(firstNoId.ok, true);
  const countAfterFirst = loadDemoDb().orders.length;
  const secondNoId = await createOrderFromCart(initialCart, form);
  assert.equal(secondNoId.ok, false);
  assert.equal(loadDemoDb().orders.length, countAfterFirst);
  assertPersistedSnapshotValid();

  // 3) Re-add same item and checkout with explicit requestId -> replay returns original order
  await addToCart({ ...initialCart[0], quantity: 1 });
  const freshCart = $cart.get();
  const reqId = createCheckoutRequestId();
  const created = await createOrderFromCart(freshCart, form, { requestId: reqId });
  assert.equal(created.ok, true);
  assert.equal(created.replayed, false);
  const countAfterReq = loadDemoDb().orders.length;
  assertPersistedSnapshotValid();

  // Exact replay after cart is empty returns the same order without creating a duplicate
  const replayed = await createOrderFromCart(freshCart, form, { requestId: reqId });
  assert.equal(replayed.ok, true);
  assert.equal(replayed.replayed, true);
  assert.equal(replayed.order.id, created.order.id);
  assert.equal(loadDemoDb().orders.length, countAfterReq);

  // Same requestId with different payload (note changed) is rejected
  const mismatched = await createOrderFromCart(
    freshCart,
    { ...form, customer_note: "Tampered note" },
    { requestId: reqId },
  );
  assert.equal(mismatched.ok, false);
  assert.equal(mismatched.order, undefined);
  assert.equal(loadDemoDb().orders.length, countAfterReq);

  // Cross-customer replay with another customer's requestId is rejected and leaks no order ID
  const reg = await signUpWithEmail("other8c@septem.example", "pass1234", "Other Buyer");
  assert.equal(reg.ok, true);
  await addToCart({ ...initialCart[0], quantity: 1 });
  const crossCustomer = await createOrderFromCart($cart.get(), form, { requestId: reqId });
  assert.equal(crossCustomer.ok, false);
  assert.equal(JSON.stringify(crossCustomer).includes(created.order.id), false);

  // Original customer can re-add the same service and place a new order with a new requestId
  await switchDemoRole("customer");
  await addToCart({ ...initialCart[0], quantity: 1 });
  const rebuy = await createOrderFromCart($cart.get(), form, {
    requestId: createCheckoutRequestId(),
  });
  assert.equal(rebuy.ok, true);
  assert.equal(rebuy.replayed, false);
  assert.notEqual(rebuy.order.id, created.order.id);
  assertPersistedSnapshotValid();

  // Guest cart merge + simulated price review + confirmed submit with requestId works cleanly
  await resetAllDemoData();
  const db = loadDemoDb();
  db.simulatePriceChange = true;
  saveDemoDb(db);
  await switchDemoRole("guest");
  await addToCart({ ...initialCart[0], quantity: 1 });
  await switchDemoRole("customer");
  const merged = $cart.get();
  assert.equal(merged[0].quantity, 2);
  const priceCheckReqId = createCheckoutRequestId();
  const priceCheck = await createOrderFromCart(merged, form, { requestId: priceCheckReqId });
  assert.equal(priceCheck.ok, false);
  assert.deepEqual(priceCheck.changes, [{ index: 0, unit_price: 104, is_quote: false }]);
  const confirmed = await createOrderFromCart([{ ...merged[0], unit_price: 104 }], form, {
    requestId: createCheckoutRequestId(),
  });
  assert.equal(confirmed.ok, true);
  assert.equal(confirmed.replayed, false);
  assert.equal(loadDemoDb().orders[0].subtotal, 208);
  assertPersistedSnapshotValid();
});

test("8C05-09 unified save validation and ledger checks reject corrupted foreign keys, spoofed customer lock, missing quote audits, and altered refund audits", async () => {
  const { signUpWithEmail } = await import("../../src/lib/authStore.ts");

  // 1) saveDemoDb blocks invalid candidate states and preserves the original persisted snapshot
  const beforeRaw = window.localStorage.getItem(DEMO_DB_KEY);
  const brokenDb = loadDemoDb();
  brokenDb.orders[0].order_items[0].quantity = 0;
  assert.equal(saveDemoDb(brokenDb), false);
  assert.equal(window.localStorage.getItem(DEMO_DB_KEY), beforeRaw);
  assertPersistedSnapshotValid();

  // 2) Foreign key check: mutating order_item.order_id fails validState
  const fkMutated = loadDemoDb();
  fkMutated.orders[0].order_items[0].order_id = fkMutated.orders[1].id;
  assert.equal(isPersistedStateValid(fkMutated), false);
  assert.equal(saveDemoDb(fkMutated), false);

  // 3) Quote audit + customer lock actor identity checks
  await resetAllDemoData();
  const a102 = loadDemoDb().orders[0];
  await switchDemoRole("support");
  assert.equal(
    publishQuote(a102.id, 0, [
      { id: a102.order_items[0].id, cents: 8900 },
      { id: a102.order_items[1].id, cents: 3100, reason: "Negotiated Price" },
    ]).ok,
    true,
  );
  await switchDemoRole("customer");
  assert.equal(acceptQuote(a102.id, 1).ok, true);
  assertPersistedSnapshotValid();

  // Deleting quote.updated audit fails validLedger
  const missingQuoteAudit = loadDemoDb();
  missingQuoteAudit.audit = missingQuoteAudit.audit.filter((ev) => ev.action !== "quote.updated");
  assert.equal(isPersistedLedgerValid(missingQuoteAudit), false);

  // Deleting quote.accepted audit fails validLedger
  const missingAcceptAudit = loadDemoDb();
  missingAcceptAudit.audit = missingAcceptAudit.audit.filter(
    (ev) => ev.action !== "quote.accepted",
  );
  assert.equal(isPersistedLedgerValid(missingAcceptAudit), false);

  // Spoofing customer lock actor.id to a different customer fails validLedger
  const reg = await signUpWithEmail("spoof8c@septem.example", "pass1234", "Other Customer");
  assert.equal(reg.ok, true);
  const otherCustomerId = loadDemoDb().profiles.find(
    (p) => p.email === "spoof8c@septem.example",
  ).id;
  const spoofedLock = loadDemoDb();
  const a102Trade = spoofedLock.trades.find((t) => t.orderId === a102.id);
  a102Trade.lock.actor.id = otherCustomerId;
  assert.equal(isPersistedLedgerValid(spoofedLock), false);

  // 4) Altering refund execution audit cents / approvalVersion fails validLedger
  await resetAllDemoData();
  const paid = await createPaidFixedOrderFixture({ payCentsList: [8900] });
  await switchDemoRole("support");
  const refReq = createRefundRequest({
    orderId: paid.orderId,
    operationId: createRefundOperationId(),
    type: "Item / Scope Reduction",
    requestedCents: 3000,
    reason: "Scope reduction",
    agreement: "Agreed $30",
  });
  assert.equal(refReq.ok, true);
  await switchDemoRole("admin");
  assert.equal(
    approveRefundRequest({
      orderId: paid.orderId,
      requestId: refReq.request.id,
      operationId: createRefundOperationId(),
      approvedCents: 3000,
      reason: "Approved",
    }).ok,
    true,
  );
  assert.equal(
    executeRefund({
      orderId: paid.orderId,
      requestId: refReq.request.id,
      approvalVersion: 1,
      operationId: createRefundOperationId(),
      channel: "Stripe (Demo)",
      result: "success",
    }).ok,
    true,
  );
  assertPersistedSnapshotValid();

  const alteredRefundCents = loadDemoDb();
  const execAudit = alteredRefundCents.audit.find((ev) => ev.action === "refund.executed");
  execAudit.after.cents = 2900;
  assert.equal(isPersistedLedgerValid(alteredRefundCents), false);

  const alteredRefundVersion = loadDemoDb();
  const execAuditV = alteredRefundVersion.audit.find((ev) => ev.action === "refund.executed");
  execAuditV.after.approvalVersion = 99;
  assert.equal(isPersistedLedgerValid(alteredRefundVersion), false);

  // 5) Exception scenarios (D204/E519/F831) still pass hardened validState & validLedger
  await switchDemoRole("admin");
  assert.equal(await loadExceptionScenarios(), true);
  assertPersistedSnapshotValid();
});

test("8D01-04 enforces refund type matrix across create/approve/execute/validation, blocks uncancelled refunds to $0, enforces netPaid fulfillment gates, and sets cancelled exempt balance to null", async () => {
  const { canSetStatus } = await import("../../src/lib/ordersApi.ts");
  const { allowedRefundTypesForOrder } = await import("../../src/lib/trade.ts");

  // 1) Pure matrix helper checks across all lifecycle states
  assert.deepEqual(allowedRefundTypesForOrder({ status: "pending" }), [
    "Item / Scope Reduction",
    "Other",
  ]);
  assert.deepEqual(allowedRefundTypesForOrder({ status: "paid" }), [
    "Item / Scope Reduction",
    "Other",
  ]);
  assert.deepEqual(allowedRefundTypesForOrder({ status: "in_progress" }), [
    "Item / Scope Reduction",
    "Other",
  ]);
  assert.deepEqual(allowedRefundTypesForOrder({ status: "completed" }), [
    "After-Sales Adjustment",
    "Other",
  ]);
  assert.deepEqual(allowedRefundTypesForOrder({ status: "cancelled" }), [
    "Full Cancellation Refund",
    "Partial Cancellation Refund",
    "Other",
  ]);

  // 2) Uncancelled paid/unstarted order: blocks cancellation & after-sales types and blocks refunding to $0 net paid
  const unstartedPaid = await createPaidFixedOrderFixture({ payCentsList: [8900] });
  await switchDemoRole("support");
  for (const disallowedType of [
    "Full Cancellation Refund",
    "Partial Cancellation Refund",
    "After-Sales Adjustment",
  ]) {
    const badType = createRefundRequest({
      orderId: unstartedPaid.orderId,
      operationId: createRefundOperationId(),
      type: disallowedType,
      requestedCents: 2000,
      reason: "Disallowed type before cancel/complete",
      agreement: "Should be blocked by matrix",
    });
    assert.equal(
      badType.ok,
      false,
      `Expected ${disallowedType} to be blocked on paid unstarted order`,
    );
  }

  // Uncancelled order cannot request full $89 refund (net paid would drop to $0) via Item/Scope Reduction or Other
  for (const allowedType of ["Item / Scope Reduction", "Other"]) {
    const fullAttempt = createRefundRequest({
      orderId: unstartedPaid.orderId,
      operationId: createRefundOperationId(),
      type: allowedType,
      requestedCents: 8900,
      reason: "Trying to zero out uncancelled order",
      agreement: "Must cancel first",
    });
    assert.equal(
      fullAttempt.ok,
      false,
      `Uncancelled order must not allow ${allowedType} to refund down to $0`,
    );
  }

  // Allowed partial refund ($30) leaves $59 net paid (> $0), and Admin cannot adjust approval up to full $89
  const partialReq = createRefundRequest({
    orderId: unstartedPaid.orderId,
    operationId: createRefundOperationId(),
    type: "Item / Scope Reduction",
    requestedCents: 3000,
    reason: "Reduced coaching scope",
    agreement: "Customer agreed to $30 credit",
  });
  assert.equal(partialReq.ok, true, partialReq.error);

  await switchDemoRole("admin");
  const adjustToZero = approveRefundRequest({
    orderId: unstartedPaid.orderId,
    requestId: partialReq.request.id,
    operationId: createRefundOperationId(),
    approvedCents: 8900,
    reason: "Attempt to approve full refund on uncancelled order",
  });
  assert.equal(adjustToZero.ok, false);

  // Admin approves $88.99 (leaves $0.01 net paid > 0) -> succeeds, and order can still start & complete
  assert.equal(
    approveRefundRequest({
      orderId: unstartedPaid.orderId,
      requestId: partialReq.request.id,
      operationId: createRefundOperationId(),
      approvedCents: 8899,
      reason: "Keep $0.01 net paid while active",
    }).ok,
    true,
  );
  assert.equal(
    executeRefund({
      orderId: unstartedPaid.orderId,
      requestId: partialReq.request.id,
      approvalVersion: 1,
      operationId: createRefundOperationId(),
      channel: "Card (Demo)",
      result: "success",
    }).ok,
    true,
  );

  // Second refund attempting to drain the final $0.01 on uncancelled order is blocked
  await switchDemoRole("support");
  assert.equal(
    createRefundRequest({
      orderId: unstartedPaid.orderId,
      operationId: createRefundOperationId(),
      type: "Other",
      requestedCents: 1,
      reason: "Drain final cent while uncancelled",
      agreement: "Should be blocked",
    }).ok,
    false,
  );

  // Order with positive netPaidCents ($0.01) can still start and complete normally
  assert.equal(
    (await updateOrderByStaff(unstartedPaid.orderId, { status: "in_progress" })).ok,
    true,
  );
  assert.equal((await updateOrderByStaff(unstartedPaid.orderId, { status: "completed" })).ok, true);
  assertPersistedSnapshotValid();

  // 3) Completed order: blocks cancellation & Item/Scope Reduction, allows After-Sales Adjustment full refund to $0
  assert.equal(
    createRefundRequest({
      orderId: unstartedPaid.orderId,
      operationId: createRefundOperationId(),
      type: "Full Cancellation Refund",
      requestedCents: 1,
      reason: "Completed order cannot use cancellation refund",
      agreement: "Blocked",
    }).ok,
    false,
  );
  assert.equal(
    createRefundRequest({
      orderId: unstartedPaid.orderId,
      operationId: createRefundOperationId(),
      type: "Item / Scope Reduction",
      requestedCents: 1,
      reason: "Completed order uses after-sales instead",
      agreement: "Blocked",
    }).ok,
    false,
  );
  const afterFull = createRefundRequest({
    orderId: unstartedPaid.orderId,
    operationId: createRefundOperationId(),
    type: "After-Sales Adjustment",
    requestedCents: 1,
    reason: "Full after-sales goodwill refund",
    agreement: "Refund final remaining cent after completion",
  });
  assert.equal(afterFull.ok, true, afterFull.error);
  await switchDemoRole("admin");
  assert.equal(
    approveRefundRequest({
      orderId: unstartedPaid.orderId,
      requestId: afterFull.request.id,
      operationId: createRefundOperationId(),
      approvedCents: 1,
    }).ok,
    true,
  );
  const afterExec = executeRefund({
    orderId: unstartedPaid.orderId,
    requestId: afterFull.request.id,
    approvalVersion: 1,
    operationId: createRefundOperationId(),
    channel: "Card (Demo)",
    result: "success",
  });
  assert.equal(afterExec.ok, true, afterExec.error);
  assert.equal(afterExec.order.status, "completed");
  assert.equal(afterExec.order.fulfillment, "completed");
  assert.equal(afterExec.order.netPaidCents, 0);
  assert.equal(afterExec.order.refundState, "refunded");
  assertPersistedSnapshotValid();

  // 4) Live completion is blocked by 9C04-05 (N02) while Item / Scope Reduction is active;
  // defensive approval & execution matrix re-checks still protect legacy pre-9C mismatched snapshots.
  await resetAllDemoData();
  const statusShift = await createPaidFixedOrderFixture({ payCentsList: [8900] });
  await switchDemoRole("support");
  const shiftReq = createRefundRequest({
    orderId: statusShift.orderId,
    operationId: createRefundOperationId(),
    type: "Item / Scope Reduction",
    requestedCents: 2000,
    reason: "Pending reduction",
    agreement: "Agreed $20",
  });
  assert.equal(shiftReq.ok, true);
  // Starting service is allowed, while live completion is blocked while reduction request is active
  assert.equal((await updateOrderByStaff(statusShift.orderId, { status: "in_progress" })).ok, true);
  assert.equal((await updateOrderByStaff(statusShift.orderId, { status: "completed" })).ok, false);
  // Simulate a pre-9C snapshot where the order had already completed with an active review request
  {
    const legacySnap = loadDemoDb();
    const o = legacySnap.orders.find((entry) => entry.id === statusShift.orderId);
    const t = legacySnap.trades.find((entry) => entry.orderId === statusShift.orderId);
    o.status = "completed";
    t.fulfillment = "completed";
    assert.equal(saveDemoDb(legacySnap), true);
  }
  await switchDemoRole("admin");
  assert.equal(
    approveRefundRequest({
      orderId: statusShift.orderId,
      requestId: shiftReq.request.id,
      operationId: createRefundOperationId(),
      approvedCents: 2000,
    }).ok,
    false,
  );
  // Admin can still reject the obsolete request cleanly
  assert.equal(
    rejectRefundRequest({
      orderId: statusShift.orderId,
      requestId: shiftReq.request.id,
      operationId: createRefundOperationId(),
      reason: "Order completed; resubmit as After-Sales Adjustment",
    }).ok,
    true,
  );

  // Also test executeRefund defensive re-check on a pre-9C snapshot with an approved reduction on a completed order
  await resetAllDemoData();
  const execShift = await createPaidFixedOrderFixture({ payCentsList: [8900] });
  await switchDemoRole("support");
  const execShiftReq = createRefundRequest({
    orderId: execShift.orderId,
    operationId: createRefundOperationId(),
    type: "Item / Scope Reduction",
    requestedCents: 2000,
    reason: "Approved before completion",
    agreement: "Agreed $20",
  });
  assert.equal(execShiftReq.ok, true);
  await switchDemoRole("admin");
  assert.equal(
    approveRefundRequest({
      orderId: execShift.orderId,
      requestId: execShiftReq.request.id,
      operationId: createRefundOperationId(),
      approvedCents: 2000,
    }).ok,
    true,
  );
  assert.equal((await updateOrderByStaff(execShift.orderId, { status: "in_progress" })).ok, true);
  assert.equal((await updateOrderByStaff(execShift.orderId, { status: "completed" })).ok, false);
  {
    const legacySnap = loadDemoDb();
    const o = legacySnap.orders.find((entry) => entry.id === execShift.orderId);
    const t = legacySnap.trades.find((entry) => entry.orderId === execShift.orderId);
    o.status = "completed";
    t.fulfillment = "completed";
    assert.equal(saveDemoDb(legacySnap), true);
  }
  assert.equal(
    executeRefund({
      orderId: execShift.orderId,
      requestId: execShiftReq.request.id,
      approvalVersion: 1,
      operationId: createRefundOperationId(),
      channel: "Card (Demo)",
      result: "success",
    }).ok,
    false,
  );

  // 5) Cancelled order: allows Full/Partial Cancellation Refund (to $0) & Other; blocks Item/Scope Reduction & After-Sales
  await resetAllDemoData();
  const cancelledOrder = await createPaidFixedOrderFixture({ payCentsList: [8900] });
  await switchDemoRole("customer");
  const cReq = requestCancellation({
    orderId: cancelledOrder.orderId,
    operationId: createCancellationOperationId(),
    reason: "Formal cancel before refund",
  });
  assert.equal(cReq.ok, true);
  await switchDemoRole("support");
  assert.equal(
    completeCancellation({
      orderId: cancelledOrder.orderId,
      requestId: cReq.requestId,
      operationId: createCancellationOperationId(),
      reason: "Confirmed cancelled",
    }).ok,
    true,
  );
  for (const disallowedOnCancelled of ["Item / Scope Reduction", "After-Sales Adjustment"]) {
    assert.equal(
      createRefundRequest({
        orderId: cancelledOrder.orderId,
        operationId: createRefundOperationId(),
        type: disallowedOnCancelled,
        requestedCents: 1000,
        reason: "Wrong type on cancelled order",
        agreement: "Blocked",
      }).ok,
      false,
    );
  }
  const fullCancelRefund = createRefundRequest({
    orderId: cancelledOrder.orderId,
    operationId: createRefundOperationId(),
    type: "Full Cancellation Refund",
    requestedCents: 8900,
    reason: "Full refund after cancellation",
    agreement: "Full $89 returned",
  });
  assert.equal(fullCancelRefund.ok, true, fullCancelRefund.error);
  await switchDemoRole("admin");
  assert.equal(
    approveRefundRequest({
      orderId: cancelledOrder.orderId,
      requestId: fullCancelRefund.request.id,
      operationId: createRefundOperationId(),
      approvedCents: 8900,
    }).ok,
    true,
  );
  const fullCancelExec = executeRefund({
    orderId: cancelledOrder.orderId,
    requestId: fullCancelRefund.request.id,
    approvalVersion: 1,
    operationId: createRefundOperationId(),
    channel: "Card (Demo)",
    result: "success",
  });
  assert.equal(fullCancelExec.ok, true, fullCancelExec.error);
  assert.equal(fullCancelExec.order.netPaidCents, 0);
  assert.equal(fullCancelExec.order.refundState, "refunded");
  assertPersistedSnapshotValid();

  // 6) Fulfillment gates for zero netPaidCents (start, complete, exception start) + exempt & legacy unverified preserved
  await resetAllDemoData();
  const paidForGate = await createPaidFixedOrderFixture({ payCentsList: [8900] });
  const paidView = (await fetchOrderById(paidForGate.orderId)).order;
  assert.equal(canSetStatus(paidView, "in_progress"), true);
  assert.equal(
    canSetStatus(
      { ...paidView, netPaidCents: 0, refundedCents: 8900, refundState: "refunded" },
      "in_progress",
    ),
    false,
  );
  assert.equal(
    canSetStatus(
      {
        ...paidView,
        status: "in_progress",
        fulfillment: "in_progress",
        netPaidCents: 0,
        refundedCents: 8900,
        refundState: "refunded",
      },
      "completed",
    ),
    false,
  );

  // Tamper checks: uncancelled order with Cancellation Refund or zeroed netPaidCents fails validLedger
  const tamperPaid = loadDemoDb();
  const gateTrade = tamperPaid.trades.find((tr) => tr.orderId === paidForGate.orderId);
  gateTrade.refunds.push({
    id: "tamper-ref-zero",
    at: new Date().toISOString(),
    actor: { id: demoIdentities.support, name: "Maya", role: "support" },
    orderId: paidForGate.orderId,
    operationId: "tamper-op-req",
    type: "Full Cancellation Refund",
    requestedCents: 8900,
    reason: "Tampered",
    agreement: "Tampered",
    status: "completed",
    decisions: [
      {
        id: "tamper-dec-1",
        at: new Date().toISOString(),
        actor: { id: demoIdentities.admin, name: "Alex", role: "admin" },
        version: 1,
        operationId: "tamper-op-dec",
        decision: "approved",
        approvedCents: 8900,
        reason: "",
      },
    ],
    executions: [
      {
        id: "tamper-exec-1",
        at: new Date().toISOString(),
        actor: { id: demoIdentities.admin, name: "Alex", role: "admin" },
        orderId: paidForGate.orderId,
        requestId: "tamper-ref-zero",
        approvalVersion: 1,
        operationId: "tamper-op-exec",
        cents: 8900,
        channel: "Card (Demo)",
        result: "success",
      },
    ],
  });
  assert.equal(isPersistedLedgerValid(tamperPaid), false);

  // Exception start is also blocked if a partial order's netPaidCents were zeroed
  await resetAllDemoData();
  const partialForGate = await createPaidFixedOrderFixture({ payCentsList: [5000] });
  await switchDemoRole("admin");
  const partialView = (await fetchOrderById(partialForGate.orderId)).order;
  assert.equal(partialView.netPaidCents, 5000);
  // Simulate persisted zeroed partial order -> startOrderWithException must reject
  const zeroedPartialDb = loadDemoDb();
  const partialTrade = zeroedPartialDb.trades.find((tr) => tr.orderId === partialForGate.orderId);
  partialTrade.refunds.push({
    id: "sim-partial-ref",
    at: new Date().toISOString(),
    actor: { id: demoIdentities.support, name: "Maya", role: "support" },
    orderId: partialForGate.orderId,
    operationId: "sim-partial-op-req",
    type: "Other",
    requestedCents: 5000,
    reason: "Full partial drain",
    agreement: "Zeroed",
    status: "completed",
    decisions: [
      {
        id: "sim-partial-dec",
        at: new Date().toISOString(),
        actor: { id: demoIdentities.admin, name: "Alex", role: "admin" },
        version: 1,
        operationId: "sim-partial-op-dec",
        decision: "approved",
        approvedCents: 5000,
        reason: "",
      },
    ],
    executions: [
      {
        id: "sim-partial-exec",
        at: new Date().toISOString(),
        actor: { id: demoIdentities.admin, name: "Alex", role: "admin" },
        orderId: partialForGate.orderId,
        requestId: "sim-partial-ref",
        approvalVersion: 1,
        operationId: "sim-partial-op-exec",
        cents: 5000,
        channel: "Card (Demo)",
        result: "success",
      },
    ],
  });
  assert.equal(isPersistedLedgerValid(zeroedPartialDb), false);

  // Legacy unverified order (B408) continues to allow normal fulfillment compatibility
  await resetAllDemoData();
  await switchDemoRole("support");
  const b408 = loadDemoDb().orders.find((o) => o.order_no === "SP-20261222-B408");
  const b408View = (await fetchOrderById(b408.id)).order;
  assert.equal(b408View.payment, "unverified");
  assert.equal(b408View.netPaidCents, null);
  assert.equal(canSetStatus(b408View, "in_progress"), true);
  assert.equal((await updateOrderByStaff(b408.id, { status: "in_progress" })).ok, true);
  assert.equal((await updateOrderByStaff(b408.id, { status: "completed" })).ok, true);

  // 7) Exempt order: active exempt keeps remainingCents === 0; cancelled exempt has remainingCents === null
  await resetAllDemoData();
  const exemptOrder = await fixture([90]);
  await switchDemoRole("admin");
  assert.ok(publishQuote(exemptOrder.id, 0, rows(exemptOrder, [0]), "Comp order").ok);
  assert.ok(approveZero(exemptOrder.id, 1, "Approved comp").ok);
  await switchDemoRole("customer");
  assert.ok(acceptQuote(exemptOrder.id, 1).ok);
  const activeExempt = (await fetchOrderById(exemptOrder.id)).order;
  assert.equal(activeExempt.payment, "exempt");
  assert.equal(activeExempt.remainingCents, 0);
  // Active exempt still allows start & complete even though netPaidCents === 0
  await switchDemoRole("support");
  assert.equal(canSetStatus((await fetchOrderById(exemptOrder.id)).order, "in_progress"), true);

  await switchDemoRole("customer");
  const cancelledExempt = cancelOrderDirect({
    orderId: exemptOrder.id,
    reason: "Cancelled before start",
  });
  assert.equal(cancelledExempt.ok, true, cancelledExempt.error);
  assert.equal(cancelledExempt.order.status, "cancelled");
  assert.equal(cancelledExempt.order.payment, "exempt");
  assert.equal(cancelledExempt.order.remainingCents, null);
  assertPersistedSnapshotValid();
});

test("8D05-07 blocks completeCancellation while payment corrections are pending, unblocks Admin resolution during active cancellation without unfreezing new payments/corrections, and syncs queues", async () => {
  // Path A: Unstarted paid order with pending payment correction -> cancellation requested -> Admin reverses target receipt -> completeCancellation succeeds
  const orderA = await createPaidFixedOrderFixture({ payCentsList: [5000, 3900] });
  await switchDemoRole("support");
  const corrA = requestPaymentCorrection({
    orderId: orderA.orderId,
    receiptId: orderA.receipts[0].id,
    operationId: createPaymentOperationId(),
    reason: "Wrong channel logged on deposit",
  });
  assert.equal(corrA.ok, true, corrA.error);

  await switchDemoRole("customer");
  const cancelA = requestCancellation({
    orderId: orderA.orderId,
    operationId: createCancellationOperationId(),
    reason: "Cancelling before service starts",
  });
  assert.equal(cancelA.ok, true, cancelA.error);

  // Queue & lifecycle summary reflect both correction and cancellation pending
  await switchDemoRole("admin");
  const viewA = (await fetchOrderById(orderA.orderId)).order;
  assert.equal(matchesStaffQueue(viewA, "correction"), true);
  assert.equal(matchesStaffQueue(viewA, "cancellation"), true);
  assert.equal(summarizeLifecycleDimensions(viewA).cancellation, "Requested · Resolve Correction");
  assert.equal(
    summarizeLifecycleDimensions({
      ...viewA,
      cancellations: [{ ...viewA.cancellations[0], status: "approved" }],
    }).cancellation,
    "Halted · Resolve Correction",
  );

  // completeCancellation MUST be blocked while payment correction is pending (snapshot unchanged)
  const rawBeforeBlockedClose = window.localStorage.getItem(DEMO_DB_KEY);
  const blockedClose = completeCancellation({
    orderId: orderA.orderId,
    requestId: cancelA.requestId,
    operationId: createCancellationOperationId(),
    reason: "Attempt to close with pending correction",
  });
  assert.equal(blockedClose.ok, false);
  assert.equal(window.localStorage.getItem(DEMO_DB_KEY), rawBeforeBlockedClose);

  // Active cancellation STILL freezes new payments, new correction requests, and direct reversals without a pending correction
  assert.equal(
    requestPaymentCorrection({
      orderId: orderA.orderId,
      receiptId: orderA.receipts[1].id,
      operationId: createPaymentOperationId(),
      reason: "New correction blocked during active cancellation",
    }).ok,
    false,
  );
  assert.equal(
    reversePayment({
      orderId: orderA.orderId,
      receiptId: orderA.receipts[1].id,
      operationId: createPaymentOperationId(),
      reason: "Direct reversal without pending correction still frozen",
    }).ok,
    false,
  );

  // Admin resolves the existing pending correction via reversal (with idempotent replay)
  const revOpA = createPaymentOperationId();
  const resolvedRev = reversePayment({
    orderId: orderA.orderId,
    receiptId: orderA.receipts[0].id,
    requestId: corrA.request.id,
    operationId: revOpA,
    reason: "Approved existing correction during active cancellation",
  });
  assert.equal(resolvedRev.ok, true, resolvedRev.error);
  assert.equal(resolvedRev.order.hasPendingCorrection, false);
  assert.equal(resolvedRev.order.paidCents, 3900);

  const resolvedRevReplay = reversePayment({
    orderId: orderA.orderId,
    receiptId: orderA.receipts[0].id,
    requestId: corrA.request.id,
    operationId: revOpA,
    reason: "Approved existing correction during active cancellation",
  });
  assert.equal(resolvedRevReplay.ok, true);
  assert.equal(resolvedRevReplay.replayed, true);

  // New payment is still frozen while cancellation remains active even after correction cleared
  assert.equal(
    recordPayment({
      orderId: orderA.orderId,
      quoteVersion: 0,
      operationId: createPaymentOperationId(),
      cents: 5000,
      channel: "Card (Demo)",
    }).ok,
    false,
  );

  // Now completeCancellation succeeds cleanly (with idempotent replay)
  const doneOpA = createCancellationOperationId();
  const doneA = completeCancellation({
    orderId: orderA.orderId,
    requestId: cancelA.requestId,
    operationId: doneOpA,
    reason: "Correction resolved; cancelling order",
  });
  assert.equal(doneA.ok, true, doneA.error);
  assert.equal(doneA.order.status, "cancelled");
  assert.equal(doneA.order.paidCents, 3900);
  assert.equal(doneA.order.hasPendingCorrection, false);
  assert.equal(
    completeCancellation({
      orderId: orderA.orderId,
      requestId: cancelA.requestId,
      operationId: doneOpA,
      reason: "Correction resolved; cancelling order",
    }).replayed,
    true,
  );
  assertPersistedSnapshotValid();

  // Path B: Admin resolves existing pending correction via rejection during active cancellation -> then completes cancellation
  await resetAllDemoData();
  const orderB = await createPaidFixedOrderFixture({ payCentsList: [5000] });
  await switchDemoRole("support");
  const corrB = requestPaymentCorrection({
    orderId: orderB.orderId,
    receiptId: orderB.receipts[0].id,
    operationId: createPaymentOperationId(),
    reason: "Suspected typo on deposit",
  });
  assert.equal(corrB.ok, true);

  await switchDemoRole("customer");
  const cancelB = requestCancellation({
    orderId: orderB.orderId,
    operationId: createCancellationOperationId(),
    reason: "Cancel order B",
  });
  assert.equal(cancelB.ok, true);

  await switchDemoRole("admin");
  // Rejecting the existing correction succeeds during active cancellation (with replay)
  const rejOpB = createPaymentOperationId();
  const rejB = rejectPaymentCorrection({
    orderId: orderB.orderId,
    requestId: corrB.request.id,
    operationId: rejOpB,
    reason: "Verified bank receipt matches; keeping receipt",
  });
  assert.equal(rejB.ok, true, rejB.error);
  assert.equal(rejB.order.hasPendingCorrection, false);
  assert.equal(
    rejectPaymentCorrection({
      orderId: orderB.orderId,
      requestId: corrB.request.id,
      operationId: rejOpB,
      reason: "Verified bank receipt matches; keeping receipt",
    }).replayed,
    true,
  );

  const doneB = completeCancellation({
    orderId: orderB.orderId,
    requestId: cancelB.requestId,
    operationId: createCancellationOperationId(),
    reason: "Correction rejected; closing cancellation",
  });
  assert.equal(doneB.ok, true, doneB.error);
  assert.equal(doneB.order.status, "cancelled");
  assertPersistedSnapshotValid();

  // Path C: Persisted tamper check — cancelled order with unresolved payment correction fails validLedger
  const tamperedCancelled = loadDemoDb();
  const tradeB = tamperedCancelled.trades.find((tr) => tr.orderId === orderB.orderId);
  delete tradeB.paymentCorrections[0].resolution;
  assert.equal(isPersistedLedgerValid(tamperedCancelled), false);

  // Path D: D204 exception scenario -> request cancellation -> halt N/A -> Admin resolves correction -> completeCancellation
  await switchDemoRole("admin");
  assert.equal(await loadExceptionScenarios(), true);
  const d204 = loadDemoDb().orders.find((o) => o.order_no === "SP-20261226-D204");
  const d204Cancel = requestCancellation({
    orderId: d204.id,
    operationId: createCancellationOperationId(),
    reason: "Customer asked to cancel D204",
  });
  assert.equal(d204Cancel.ok, true, d204Cancel.error);
  assert.equal(
    completeCancellation({
      orderId: d204.id,
      requestId: d204Cancel.requestId,
      operationId: createCancellationOperationId(),
      reason: "Blocked until D204 correction resolved",
    }).ok,
    false,
  );
  const d204CorrId = loadDemoDb().trades.find((t) => t.orderId === d204.id).paymentCorrections[0]
    .id;
  assert.equal(
    rejectPaymentCorrection({
      orderId: d204.id,
      requestId: d204CorrId,
      operationId: createPaymentOperationId(),
      reason: "Receipt verified before closing cancellation",
    }).ok,
    true,
  );
  assert.equal(
    completeCancellation({
      orderId: d204.id,
      requestId: d204Cancel.requestId,
      operationId: createCancellationOperationId(),
      reason: "D204 correction resolved; closed",
    }).ok,
    true,
  );
  assertPersistedSnapshotValid();
});

test("8E01-03 public timeline omits unknown historical timestamps instead of borrowing updated_at, anchors stably, and deduplicates milestones independently", async () => {
  const { buildPublicOrderTimeline } = await import("../../src/lib/publicTimeline.ts");

  // 1) Seeded in_progress order (B408): unknown start time must be null (not updated_at) and immune to staff_note edits
  await switchDemoRole("customer");
  const b408Initial = (await fetchOrderById("demo-order-408")).order;
  assert.ok(b408Initial);
  const b408Start = b408Initial.timeline.find((ev) => ev.id === "fulfillment-started-fallback");
  assert.ok(b408Start, "B408 should have a fallback start milestone");
  assert.equal(b408Start.at, null);
  assert.deepEqual(
    b408Initial.timeline.map((ev) => ev.id),
    ["fulfillment-started-fallback", "order-placed"],
  );

  // Edit internal staff_note -> updated_at changes, but customer timeline stays byte-for-byte identical
  await switchDemoRole("support");
  const b408BeforeNote = loadDemoDb().orders.find((o) => o.id === "demo-order-408");
  const noteRes = await updateOrderByStaff("demo-order-408", {
    staff_note: "Internal note update that must not touch public timeline timestamps",
  });
  assert.equal(noteRes.ok, true, noteRes.error);
  assert.notEqual(
    loadDemoDb().orders.find((o) => o.id === "demo-order-408").updated_at,
    b408BeforeNote.updated_at,
  );
  await switchDemoRole("customer");
  const b408AfterNote = (await fetchOrderById("demo-order-408")).order;
  assert.deepEqual(b408AfterNote.timeline, b408Initial.timeline);

  // 2) Completing B408 (no start audit, audited completion) must emit EXACTLY ONE "Order completed" and ONE unknown-time start milestone
  await switchDemoRole("support");
  const completeRes = await updateOrderByStaff("demo-order-408", { status: "completed" });
  assert.equal(completeRes.ok, true, completeRes.error);
  await switchDemoRole("customer");
  const b408Done = (await fetchOrderById("demo-order-408")).order;
  const completedEvents = b408Done.timeline.filter((ev) => ev.title === "Order completed");
  assert.equal(completedEvents.length, 1, "Must not emit duplicate Order completed events");
  assert.equal(Number.isFinite(Date.parse(completedEvents[0].at)), true);
  assert.deepEqual(
    b408Done.timeline.map((ev) => ev.title),
    ["Order completed", "Service started", "Order placed"],
  );
  assert.equal(b408Done.timeline[1].at, null);

  // Editing staff_note after completion must still leave the customer timeline unchanged
  await switchDemoRole("support");
  assert.equal(
    (await updateOrderByStaff("demo-order-408", { staff_note: "Post-completion internal note" }))
      .ok,
    true,
  );
  await switchDemoRole("customer");
  const b408DoneAfterNote = (await fetchOrderById("demo-order-408")).order;
  assert.deepEqual(b408DoneAfterNote.timeline, b408Done.timeline);

  // 3) Seeded completed order (C915): unknown completion time is null, immune to staff_note edits, single Order completed
  const c915Initial = (await fetchOrderById("demo-order-915")).order;
  assert.deepEqual(
    c915Initial.timeline.map((ev) => ev.title),
    ["Order completed", "Order placed"],
  );
  assert.equal(c915Initial.timeline[0].at, null);
  await switchDemoRole("support");
  assert.equal(
    (await updateOrderByStaff("demo-order-915", { staff_note: "C915 internal archive note" })).ok,
    true,
  );
  await switchDemoRole("customer");
  const c915AfterNote = (await fetchOrderById("demo-order-915")).order;
  assert.deepEqual(c915AfterNote.timeline, c915Initial.timeline);

  // 4) Migrated v1 cancelled order without cancellation audit: unknown cancellation time is null, immune to staff_note edits
  const legacyCancelled = loadDemoDb();
  const c915Raw = legacyCancelled.orders.find((o) => o.id === "demo-order-915");
  const legacyCancelledOrder = {
    ...c915Raw,
    id: "legacy-cancelled-order",
    order_no: "SP-20261201-L001",
    status: "cancelled",
    created_at: "2026-12-01T10:00:00.000Z",
    updated_at: "2026-12-20T12:00:00.000Z",
    order_items: c915Raw.order_items.map((it) => ({
      ...it,
      id: "legacy-cancelled-oi-1",
      order_id: "legacy-cancelled-order",
    })),
  };
  const legacyCancelledTrade = {
    orderId: legacyCancelledOrder.id,
    source: "v1",
    originalStatus: "cancelled",
    fulfillment: "cancelled",
    paymentEvidence: "unverified",
    migratedStatus: "cancelled",
    quotes: [],
    payments: [],
    cancellations: [],
    refunds: [],
  };
  const legacyTimeline = buildPublicOrderTimeline(legacyCancelledOrder, legacyCancelledTrade, []);
  assert.deepEqual(
    legacyTimeline.map((ev) => ev.title),
    ["Order cancelled", "Order placed"],
  );
  assert.equal(legacyTimeline[0].at, null);

  // 5) Deterministic anchor ordering: unknown-time start sits between earlier known payment (T1) and later known completion (T2)
  const mixedOrder = {
    ...legacyCancelledOrder,
    id: "mixed-anchor-order",
    status: "completed",
    created_at: "2026-12-01T10:00:00.000Z",
    updated_at: "2026-12-28T23:59:59.000Z",
  };
  const mixedTrade = {
    orderId: mixedOrder.id,
    source: "checkout",
    originalStatus: "pending",
    fulfillment: "completed",
    paymentEvidence: "verified",
    quotes: [],
    lock: {
      id: "mix-lock",
      at: "2026-12-02T10:00:00.000Z",
      actor: { id: demoIdentities.support, name: "Maya", role: "support" },
      version: 0,
      via: "receipt",
      receiptId: "mix-rcpt",
    },
    payments: [
      {
        id: "mix-rcpt",
        at: "2026-12-02T10:00:00.000Z",
        actor: { id: demoIdentities.support, name: "Maya", role: "support" },
        kind: "receipt",
        orderId: mixedOrder.id,
        quoteVersion: 0,
        operationId: "mix-op-1",
        cents: 14900,
        channel: "Card (Demo)",
        receivedAt: "2026-12-02T10:00:00.000Z",
      },
    ],
    cancellations: [],
    refunds: [],
  };
  const mixedAudits = [
    {
      id: "mix-audit-complete",
      at: "2026-12-05T10:00:00.000Z",
      actor: { id: demoIdentities.support, name: "Maya", role: "support" },
      action: "order.updated",
      orderId: mixedOrder.id,
      subjectId: mixedOrder.order_no,
      before: { status: "in_progress" },
      after: { status: "completed" },
      reason: "",
      internalNote: "",
    },
  ];
  const mixedTimeline = buildPublicOrderTimeline(mixedOrder, mixedTrade, mixedAudits);
  assert.deepEqual(
    mixedTimeline.map((ev) => [ev.title, ev.at]),
    [
      ["Order completed", "2026-12-05T10:00:00.000Z"],
      ["Service started", null],
      ["Payment received · +$149.00", "2026-12-02T10:00:00.000Z"],
      ["Order placed", "2026-12-01T10:00:00.000Z"],
    ],
  );
});

test("8E04-07 shared pure decimal string cents parser eliminates float drift and aligns quote/payment/refund/validation bounds with SQL 9999999999 cents", async () => {
  const { MAX_MONEY_CENTS, parseUsdToCents } = await import("../../src/lib/money.ts");
  const { parseUnitPriceInput, buildQuoteDraft } = await import(
    "../../src/components/shop/quoteDraft.ts"
  );
  const { validLine, validOrder } = await import("../../src/lib/demoValidation.ts");

  assert.equal(MAX_MONEY_CENTS, 9_999_999_999);

  // 1) Pure decimal parsing: zero float drift on 35184372088832.02 (Math.round(Number(...) * 100) gave ...03)
  assert.equal(
    parseUsdToCents("35184372088832.02", { maxCents: Number.MAX_SAFE_INTEGER }),
    3518437208883202,
  );
  // Default SQL cap ($99,999,999.99) accepts boundary and rejects anything above
  assert.equal(parseUsdToCents("99999999.99"), 9_999_999_999);
  assert.equal(parseUsdToCents("000099999999.99"), 9_999_999_999);
  assert.equal(parseUsdToCents("100000000.00"), null);
  assert.equal(parseUsdToCents("35184372088832.02"), null);
  assert.equal(parseUsdToCents("0", { allowZero: true }), 0);
  assert.equal(parseUsdToCents("0", { allowZero: false }), null);
  assert.equal(parseUsdToCents("10.123"), null);
  assert.equal(parseUsdToCents("1e2"), null);
  assert.equal(parseUsdToCents("-1"), null);

  // 2) quoteDraft & payment parser share exact bounds
  assert.equal(parseUnitPriceInput("99999999.99"), 9_999_999_999);
  assert.equal(Number.isNaN(parseUnitPriceInput("100000000.00")), true);
  assert.equal(Number.isNaN(parseUnitPriceInput("35184372088832.02")), true);
  assert.equal(parsePaymentUsdToCents("99999999.99"), 9_999_999_999);
  assert.equal(parsePaymentUsdToCents("100000000.00"), null);
  assert.equal(parsePaymentUsdToCents("35184372088832.02"), null);

  // 3) Quote draft & publishQuote enforce SQL unit price and subtotal ceiling (9999999999 cents)
  const qty2Item = {
    id: "q2-line",
    unit_price: 89,
    is_quote: false,
    price_confirmed: true,
    quantity: 2,
  };
  const overflowUnitDraft = buildQuoteDraft([qty2Item], ["100000000.00"], {}, {}, 17800);
  assert.equal(overflowUnitDraft.summaryText, "Check unit prices");
  const overflowSubtotalDraft = buildQuoteDraft([qty2Item], ["50000000.00"], {}, {}, 17800);
  assert.equal(overflowSubtotalDraft.summaryText, "Total out of range");

  // publishQuote on real order: unit price > 9999999999 rejected; subtotal > 9999999999 rejected; exact boundary accepted
  await switchDemoRole("customer");
  const boundaryOrder = await fixture([89]);
  await switchDemoRole("support");
  const rawBefore = window.localStorage.getItem(DEMO_DB_KEY);
  const unitOver = publishQuote(boundaryOrder.id, 0, [
    { id: boundaryOrder.order_items[0].id, cents: 10_000_000_000, reason: "Negotiated Price" },
  ]);
  assert.equal(unitOver.ok, false);
  assert.equal(window.localStorage.getItem(DEMO_DB_KEY), rawBefore);

  // Multi-quantity subtotal > 9999999999 rejected
  const dbForQty = loadDemoDb();
  const targetOrder = dbForQty.orders.find((o) => o.id === boundaryOrder.id);
  targetOrder.order_items[0].quantity = 2;
  targetOrder.subtotal = 178;
  assert.equal(saveDemoDb(dbForQty), true);
  const rawBeforeSubOver = window.localStorage.getItem(DEMO_DB_KEY);
  const subtotalOver = publishQuote(boundaryOrder.id, 0, [
    { id: boundaryOrder.order_items[0].id, cents: 5_000_000_000, reason: "Negotiated Price" },
  ]);
  assert.equal(subtotalOver.ok, false);
  assert.equal(subtotalOver.error, "Total out of range.");
  assert.equal(window.localStorage.getItem(DEMO_DB_KEY), rawBeforeSubOver);

  // Exact SQL ceiling ($99,999,999.99) on qty 1 succeeds & passes full persistence validation
  const dbForMax = loadDemoDb();
  const maxOrder = dbForMax.orders.find((o) => o.id === boundaryOrder.id);
  maxOrder.order_items[0].quantity = 1;
  maxOrder.subtotal = 89;
  assert.equal(saveDemoDb(dbForMax), true);
  const maxQuote = publishQuote(boundaryOrder.id, 0, [
    { id: boundaryOrder.order_items[0].id, cents: 9_999_999_999, reason: "Negotiated Price" },
  ]);
  assert.equal(maxQuote.ok, true, maxQuote.error);
  assert.equal(maxQuote.order.subtotalCents, 9_999_999_999);
  assertPersistedSnapshotValid();

  // 4) Payment & refund workflows reject amounts above MAX_MONEY_CENTS (10_000_000_000)
  await resetAllDemoData();
  const paidFixture = await createPaidFixedOrderFixture({ payCentsList: [8900] });
  await switchDemoRole("support");
  assert.equal(
    recordPayment({
      orderId: paidFixture.orderId,
      quoteVersion: 0,
      operationId: createPaymentOperationId(),
      cents: 10_000_000_000,
      channel: "Card (Demo)",
    }).ok,
    false,
  );
  assert.equal(
    createRefundRequest({
      orderId: paidFixture.orderId,
      operationId: createRefundOperationId(),
      type: "Item / Scope Reduction",
      requestedCents: 10_000_000_000,
      reason: "Over SQL cap",
      agreement: "Should reject",
    }).ok,
    false,
  );
  const validRef = createRefundRequest({
    orderId: paidFixture.orderId,
    operationId: createRefundOperationId(),
    type: "Item / Scope Reduction",
    requestedCents: 2000,
    reason: "Valid request",
    agreement: "Agreed $20",
  });
  assert.equal(validRef.ok, true, validRef.error);
  await switchDemoRole("admin");
  assert.equal(
    approveRefundRequest({
      orderId: paidFixture.orderId,
      requestId: validRef.request.id,
      operationId: createRefundOperationId(),
      approvedCents: 10_000_000_000,
      reason: "Over SQL cap",
    }).ok,
    false,
  );

  // 5) Persistence validation (validLine / validOrder / validLedger) rejects values above SQL cap or sub-cent decimals
  const sampleOrder = loadDemoDb().orders[0];
  const sampleItem = sampleOrder.order_items[0];
  assert.equal(validLine({ ...sampleItem, unit_price: 99999999.99 }), true);
  assert.equal(validLine({ ...sampleItem, unit_price: 100000000 }), false);
  assert.equal(validLine({ ...sampleItem, unit_price: 10.123 }), false);

  const oversizedSubtotalOrder = {
    ...sampleOrder,
    subtotal: 100000000,
    has_quote_items: false,
    order_items: [
      {
        ...sampleItem,
        unit_price: 50000000,
        quantity: 2,
        is_quote: false,
        price_confirmed: true,
      },
    ],
  };
  assert.equal(validOrder(oversizedSubtotalOrder), false);

  // Tampered receipt & refund above MAX_MONEY_CENTS fail validLedger
  const tamperDb = loadDemoDb();
  const tamperTrade = tamperDb.trades.find((tr) => tr.orderId === paidFixture.orderId);
  tamperTrade.refunds[0].requestedCents = 10_000_000_000;
  assert.equal(isPersistedLedgerValid(tamperDb), false);
});

test("8F06 sequential stale-snapshot writes are rejected across workflows while simultaneous interleaved writes remain a documented localStorage race", async () => {
  // 1) Sequential stale-snapshot protection:
  // Tab A holds baseline snapshot -> Tab B commits a newer snapshot -> Tab A attempts quote / payment / cancel / refund -> all blocked with stale notice, Tab B's data stays intact.
  const paidFixture = await createPaidFixedOrderFixture({ payCentsList: [5000] });
  const a102 = loadDemoDb().orders.find((o) => o.order_no === "SP-20261224-A102");
  await switchDemoRole("support");

  // Simulate another tab committing a newer persisted snapshot into localStorage
  const baselineRaw = window.localStorage.getItem(DEMO_DB_KEY);
  const tabBDb = JSON.parse(baselineRaw);
  tabBDb.orders.find((o) => o.id === a102.id).staff_note = "Committed by Tab B";
  const tabBRaw = JSON.stringify(tabBDb);
  window.localStorage.setItem(DEMO_DB_KEY, tabBRaw);

  try {
    // Quote publish on stale tab is rejected
    const staleQuote = publishQuote(a102.id, 0, [
      { id: a102.order_items[0].id, cents: 8900 },
      { id: a102.order_items[1].id, cents: 3100 },
    ]);
    assert.equal(staleQuote.ok, false);
    assert.equal(window.localStorage.getItem(DEMO_DB_KEY), tabBRaw);

    // Payment record on stale tab is rejected
    const stalePay = recordPayment({
      orderId: paidFixture.orderId,
      quoteVersion: 0,
      operationId: createPaymentOperationId(),
      cents: 3900,
      channel: "Card (Demo)",
    });
    assert.equal(stalePay.ok, false);
    assert.equal(window.localStorage.getItem(DEMO_DB_KEY), tabBRaw);

    // Cancellation on stale tab is rejected
    const staleCancel = cancelOrderDirect({
      orderId: a102.id,
      reason: "Stale tab cancellation attempt",
    });
    assert.equal(staleCancel.ok, false);
    assert.equal(window.localStorage.getItem(DEMO_DB_KEY), tabBRaw);

    // Refund request on stale tab is rejected
    const staleRefund = createRefundRequest({
      orderId: paidFixture.orderId,
      operationId: createRefundOperationId(),
      type: "Item / Scope Reduction",
      requestedCents: 1000,
      reason: "Stale tab refund attempt",
      agreement: "Blocked",
    });
    assert.equal(staleRefund.ok, false);
    assert.equal(window.localStorage.getItem(DEMO_DB_KEY), tabBRaw);
  } finally {
    // Restore baseline so beforeEach / resetDemoDb sees its own snapshot cleanly
    window.localStorage.setItem(DEMO_DB_KEY, baselineRaw);
  }

  // 2) Documented simultaneous interleaved-write boundary (Decision #5: no write serialization in localStorage demo):
  // Two independent readers both observe the same baseline snapshot S0, then interleave writes without CAS locking.
  // Because localStorage lacks atomic compare-and-swap, the second commit overwrites the first (lost update).
  const sharedStorage = new Map([[DEMO_DB_KEY, baselineRaw]]);
  const readSnapshot = () => sharedStorage.get(DEMO_DB_KEY);
  const tab1Read = readSnapshot();
  const tab2Read = readSnapshot();
  assert.equal(tab1Read, tab2Read);

  // Both tabs check `current === expected` before either executes setItem (interleaved window)
  const tab1PassedCheck = readSnapshot() === tab1Read;
  const tab2PassedCheck = readSnapshot() === tab2Read;
  assert.equal(tab1PassedCheck, true);
  assert.equal(tab2PassedCheck, true);

  const tab1State = JSON.parse(tab1Read);
  tab1State.orders.find((o) => o.id === a102.id).staff_note = "Tab 1 simultaneous edit";
  const tab2State = JSON.parse(tab2Read);
  tab2State.orders.find((o) => o.id === a102.id).staff_note = "Tab 2 simultaneous edit";

  sharedStorage.set(DEMO_DB_KEY, JSON.stringify(tab1State));
  sharedStorage.set(DEMO_DB_KEY, JSON.stringify(tab2State));
  const finalOrder = JSON.parse(sharedStorage.get(DEMO_DB_KEY)).orders.find(
    (o) => o.id === a102.id,
  );
  assert.equal(
    finalOrder.staff_note,
    "Tab 2 simultaneous edit",
    "Simultaneous interleaved writes exhibit last-write-wins without serialization",
  );
});

test("9B workflowCore indexes all trade operationIds, preserves approved-correction reversal identity, and centralizes stale/persist checks", async () => {
  const { checkWorkflowStale, findTradeOperation, indexTradeOperations, persistWorkflowState } =
    await import("../../src/lib/workflowCore.ts");

  await loadExceptionScenarios();
  let db = loadDemoDb();
  const seededIndex = indexTradeOperations(db);
  assert.equal(seededIndex.get("scen-op-d204-pay-1")?.kind, "receipt");
  assert.equal(seededIndex.get("scen-op-d204-corr-1")?.kind, "correction_request");
  assert.equal(seededIndex.get("scen-op-e519-cancel-req")?.kind, "cancel_requested");
  assert.equal(seededIndex.get("scen-op-f831-cancel-req")?.kind, "cancel_requested");
  assert.equal(seededIndex.get("scen-op-f831-cancel-done")?.kind, "cancel_resolved");
  assert.equal(seededIndex.get("scen-op-f831-refund-req")?.kind, "refund_requested");
  assert.equal(findTradeOperation(db, "missing-op-id"), null);

  // Approved correction via direct reversal shares the reversal's operationId -> resolves as "reversal"
  await switchDemoRole("admin");
  const d204 = (await fetchOrderById("demo-order-d204")).order;
  const revOpId = createPaymentOperationId();
  const rev = reversePayment({
    orderId: "demo-order-d204",
    receiptId: d204.payments[0].id,
    operationId: revOpId,
    reason: "9B direct reversal resolves pending correction",
  });
  assert.equal(rev.ok, true, rev.error);
  db = loadDemoDb();
  const revMatch = findTradeOperation(db, revOpId);
  assert.equal(revMatch?.kind, "reversal");
  assert.equal(revMatch?.orderId, "demo-order-d204");

  // Cross-workflow collision: reusing a payment reversal operationId in cancellation is rejected
  const collide = requestCancellation({
    orderId: "demo-order-e519",
    operationId: revOpId,
    reason: "Collision attempt",
  });
  assert.equal(collide.ok, false);

  // checkWorkflowStale() returns null when clean and returns notice on external snapshot change
  assert.equal(checkWorkflowStale(), null);
  const baselineRaw = window.localStorage.getItem(DEMO_DB_KEY);
  try {
    const external = JSON.parse(baselineRaw);
    external.simulatePriceChange = !external.simulatePriceChange;
    window.localStorage.setItem(DEMO_DB_KEY, JSON.stringify(external));
    const staleMsg = checkWorkflowStale();
    assert.equal(typeof staleMsg, "string");
    assert.ok(staleMsg.length > 0);
    assert.equal($storageNotice.get(), staleMsg);
  } finally {
    window.localStorage.setItem(DEMO_DB_KEY, baselineRaw);
    $storageNotice.set("");
  }

  // persistWorkflowState() rejects invalid ledgers with the caller's domain error without overwriting storage
  const invalidDb = structuredClone(loadDemoDb());
  invalidDb.trades[0].payments.push({
    kind: "receipt",
    id: "bad-rec",
    orderId: invalidDb.trades[0].orderId,
    quoteVersion: 0,
    operationId: "bad-op",
    cents: -100,
    channel: "Card (Demo)",
    actor: { id: demoIdentities.support, name: "Maya", role: "support" },
    at: new Date().toISOString(),
    receivedAt: new Date().toISOString(),
  });
  const persistErr = persistWorkflowState(invalidDb, "Custom domain ledger error");
  assert.equal(persistErr, "Custom domain ledger error");
  assert.equal(window.localStorage.getItem(DEMO_DB_KEY), baselineRaw);
});

// A real v4 snapshot from fddcae8 (demo seed only). Five $89 checkouts, one
// historical refund each. No Git history, old build or network required in CI.
test("9C01 v4 refund snapshot loads intact and rejects broken evidence", async () => {
  const raw = JSON.stringify(historicalRefunds);
  const { data } = await import("./helpers.mjs");
  const original = data.get(DEMO_DB_KEY);
  try {
    data.set(DEMO_DB_KEY, raw);
    const fresh = await import("../../src/lib/demoDb.ts?9c-original");
    const restored = fresh.loadDemoDb();
    assert.equal(fresh.$storageNotice.get(), "");
    assert.deepEqual(restored, historicalRefunds);
    assert.equal(data.get(DEMO_DB_KEY), raw);
    assert.equal(fresh.saveDemoDb(restored), true);
    const again = await import("../../src/lib/demoDb.ts?9c-again");
    assert.deepEqual(again.loadDemoDb(), historicalRefunds);
    for (const fault of ["missing-audit", "amount", "duplicate", "type", "overpayment"]) {
      const broken = structuredClone(historicalRefunds);
      const t = historicalTrade(broken, "completed");
      const req = t.refunds[0];
      const exec = req.executions[0];
      if (fault === "missing-audit")
        broken.audit = broken.audit.filter((e) => e.subjectId !== req.id);
      if (fault === "amount") exec.cents--;
      if (fault === "duplicate") req.executions.push(structuredClone(exec));
      if (fault === "type") req.type = "Other";
      if (fault === "overpayment") {
        req.requestedCents++;
        req.decisions[0].approvedCents++;
        exec.cents++;
        for (const event of broken.audit.filter(
          (e) => e.orderId === t.orderId && e.action.startsWith("refund."),
        )) {
          for (const key of ["requestedCents", "approvedCents", "cents", "refundedCents"]) {
            if (event.after[key] === 8900) event.after[key]++;
          }
        }
      }
      const bad = JSON.stringify(broken);
      data.set(DEMO_DB_KEY, bad);
      const probe = await import(`../../src/lib/demoDb.ts?9c-bad-${fault}`);
      probe.loadDemoDb();
      assert.match(probe.$storageNotice.get(), /Invalid demo data/, fault);
      assert.equal(probe.saveDemoDb(restored), false);
      assert.equal(data.get(DEMO_DB_KEY), bad);
    }
  } finally {
    data.set(DEMO_DB_KEY, original);
  }
});

function historicalTrade(db, status) {
  const trade = db.trades.find((t) => t.refunds[0]?.status === status);
  assert.ok(trade, status);
  return trade;
}

function historicalCommand(trade) {
  return {
    orderId: trade.orderId,
    requestId: trade.refunds[0].id,
    operationId: createRefundOperationId(),
    reason: "Resolve old request",
  };
}

test("9C02 a rejected v4 cancellation refund retains history without reserving funds", async () => {
  const old = structuredClone(historicalRefunds);
  const t = historicalTrade(old, "rejected");
  assert.ok(saveDemoDb(old));
  const view = (await fetchOrderById(t.orderId)).order;
  assert.equal(view.reservedRefundCents, 0);
  assert.equal(view.refundedCents, 0);
  await switchDemoRole("support");
  const result = createRefundRequest({
    orderId: t.orderId,
    operationId: createRefundOperationId(),
    type: "Full Cancellation Refund",
    requestedCents: 1,
    reason: "Not cancelled",
    agreement: "No new exception",
  });
  assert.equal(result.ok, false);
  assert.match(result.error, /formally cancelled/);
  await switchDemoRole("admin");
  const reversed = reversePayment({
    orderId: t.orderId,
    receiptId: t.payments[0].id,
    operationId: createPaymentOperationId(),
    reason: "Incorrect historical receipt",
  });
  assert.ok(reversed.ok, reversed.error);
  assert.equal(reversed.order.paidCents, 0);
  const saved = assertPersistedSnapshotValid();
  assert.deepEqual(saved.trades.find((row) => row.orderId === t.orderId).refunds, t.refunds);
});

test("9C03 v4 review and approval can be resolved but not approved or paid against current policy", async () => {
  assert.ok(saveDemoDb(structuredClone(historicalRefunds)));
  for (const status of ["review", "approved"]) {
    const t = historicalTrade(historicalRefunds, status);
    const cmd = () => historicalCommand(t);
    assert.equal((await fetchOrderById(t.orderId)).order.reservedRefundCents, 8900);
    if (status === "approved") {
      const exec = executeRefund({
        ...cmd(),
        approvalVersion: 1,
        channel: "Card (Demo)",
        result: "success",
      });
      assert.equal(exec.ok, false);
      assert.match(exec.error, /formally cancelled/);
      assert.ok(revokeRefundApproval(cmd()).ok);
    }
    const approval = approveRefundRequest({ ...cmd(), approvedCents: 8900 });
    assert.equal(approval.ok, false);
    assert.match(approval.error, /formally cancelled/);
    const rejected = rejectRefundRequest(cmd());
    assert.ok(rejected.ok, rejected.error);
    assert.equal(rejected.order.reservedRefundCents, 0);
    assert.equal(rejected.order.netPaidCents, 8900);
    assertPersistedSnapshotValid();
  }
});

test("9C03 v4 unknown execution stays verifiable exactly once; failure remains revocable", async () => {
  const t = historicalTrade(historicalRefunds, "verification");
  const cmd = () => historicalCommand(t);
  for (const outcome of ["success", "failed"]) {
    assert.ok(saveDemoDb(structuredClone(historicalRefunds)));
    assert.equal(revokeRefundApproval(cmd()).ok, false);
    assert.equal(
      executeRefund({ ...cmd(), approvalVersion: 1, channel: "Card (Demo)", result: "success" }).ok,
      false,
    );
    const input = {
      ...cmd(),
      executionId: t.refunds[0].executions[0].id,
      outcome,
      note: "Verified with original source",
    };
    if (outcome === "success") {
      assert.ok((await updateOrderByStaff(t.orderId, { status: "in_progress" })).ok);
    }
    const result = verifyRefundExecution(input);
    assert.ok(result.ok, result.error);
    if (outcome === "success") {
      assert.equal(result.order.netPaidCents, 0);
      assert.equal((await updateOrderByStaff(t.orderId, { status: "completed" })).ok, false);
    }
    assert.equal(verifyRefundExecution(input).replayed, true);
    assert.equal(
      verifyRefundExecution({ ...input, operationId: createRefundOperationId() }).ok,
      false,
    );
    assert.equal(result.order.refundedCents, outcome === "success" ? 8900 : 0);
    if (outcome === "failed") {
      assert.equal(
        executeRefund({ ...cmd(), approvalVersion: 1, channel: "Card (Demo)", result: "success" })
          .ok,
        false,
      );
      assert.ok(revokeRefundApproval(cmd()).ok);
      assert.ok(rejectRefundRequest(cmd()).ok);
    }
    const snapshot = assertPersistedSnapshotValid();
    const fresh = await import(`../../src/lib/demoDb.ts?9c-${outcome}`);
    assert.deepEqual(fresh.loadDemoDb(), snapshot);
  }
});

test("9C03 successful legacy full refund counts once, blocks fulfillment and survives cancellation", async () => {
  assert.ok(saveDemoDb(structuredClone(historicalRefunds)));
  const t = historicalTrade(historicalRefunds, "completed");
  const { orderId } = t;
  const view = (await fetchOrderById(orderId)).order;
  assert.equal(view.refundedCents, 8900);
  assert.equal(view.netPaidCents, 0);
  assert.equal(view.availableRefundCents, 0);
  assert.equal((await updateOrderByStaff(orderId, { status: "in_progress" })).ok, false);
  assert.equal(
    executeRefund({
      ...historicalCommand(t),
      approvalVersion: 1,
      channel: "Card (Demo)",
      result: "success",
    }).ok,
    false,
  );
  const c = requestCancellation({
    orderId,
    operationId: createCancellationOperationId(),
    reason: "Historical full refund",
  });
  assert.ok(c.ok, c.error);
  const closed = completeCancellation({
    orderId,
    requestId: c.request.id,
    operationId: createCancellationOperationId(),
    reason: "Confirmed cancellation",
  });
  assert.ok(closed.ok, closed.error);
  assert.equal(closed.order.refundedCents, 8900);
  assert.deepEqual(
    assertPersistedSnapshotValid().trades.find((row) => row.orderId === orderId).refunds,
    t.refunds,
  );
});

test("9C03 new reversal cannot drain the last net cent after a partial refund", async () => {
  const { orderId, receipts } = await createPaidFixedOrderFixture({ payCentsList: [4000, 4900] });
  const cmd = () => ({ orderId, operationId: createRefundOperationId(), reason: "Reduced scope" });
  const r = createRefundRequest({
    ...cmd(),
    type: "Other",
    requestedCents: 4000,
    agreement: "Agreed partial refund",
  });
  assert.ok(r.ok, r.error);
  await switchDemoRole("admin");
  const requestId = r.request.id;
  assert.ok(approveRefundRequest({ ...cmd(), requestId, approvedCents: 4000 }).ok);
  assert.ok(
    executeRefund({
      ...cmd(),
      requestId,
      approvalVersion: 1,
      channel: "Card (Demo)",
      result: "success",
    }).ok,
  );
  const before = assertPersistedSnapshotValid();
  const attempt = reversePayment({ ...cmd(), receiptId: receipts[1].id });
  assert.equal(attempt.ok, false);
  assert.match(attempt.error, /already been refunded/);
  assert.deepEqual(assertPersistedSnapshotValid(), before);
});

async function setupActiveScopeReductionOrder({
  startService = true,
  targetStage = "review",
} = {}) {
  const { orderId, receipts } = await createPaidFixedOrderFixture({
    payCentsList: [8900],
    startService,
  });
  await switchDemoRole("support");
  const req = createRefundRequest({
    orderId,
    operationId: createRefundOperationId(),
    type: "Item / Scope Reduction",
    requestedCents: 2000,
    reason: "9C04 scope reduction",
    agreement: "Agreed $20 partial reduction",
  });
  assert.equal(req.ok, true, req.error);
  const requestId = req.request.id;

  let approvalVersion = 0;
  let executionId = "";
  if (targetStage !== "review") {
    await switchDemoRole("admin");
    const app = approveRefundRequest({
      orderId,
      requestId,
      operationId: createRefundOperationId(),
      approvedCents: 2000,
      reason: "Approved $20 reduction",
    });
    assert.equal(app.ok, true, app.error);
    approvalVersion = app.decision.version;
  }

  if (targetStage === "failed" || targetStage === "verification") {
    const exec = executeRefund({
      orderId,
      requestId,
      approvalVersion,
      operationId: createRefundOperationId(),
      channel: "Stripe (Demo)",
      result: targetStage === "failed" ? "failed" : "unknown",
      note: `9C05 ${targetStage} execution`,
    });
    assert.equal(exec.ok, true, exec.error);
    executionId = exec.execution.id;
  }

  assertPersistedSnapshotValid();
  return { orderId, receipts, requestId, approvalVersion, executionId };
}

test("9C04-05 active Item / Scope Reduction refunds block completion across review, approved, failed, and verification stages until resolved", async () => {
  const { canSetStatus } = await import("../../src/lib/ordersApi.ts");

  for (const stage of ["review", "approved", "failed", "verification"]) {
    await resetAllDemoData();
    const { orderId, requestId, approvalVersion, executionId } =
      await setupActiveScopeReductionOrder({ startService: true, targetStage: stage });

    await switchDemoRole("admin");
    const beforeView = (await fetchOrderById(orderId)).order;
    assert.equal(canSetStatus(beforeView, "completed"), false, `stage=${stage}`);
    assert.equal(
      summarizeLifecycleDimensions(beforeView).fulfillment,
      "In Progress · Resolve Active Refund",
    );

    const snapBefore = assertPersistedSnapshotValid();
    const blockedComplete = await updateOrderByStaff(orderId, { status: "completed" });
    assert.equal(blockedComplete.ok, false, `stage=${stage} must block completion`);
    if (stage === "verification") {
      assert.match(blockedComplete.error, /Verify the pending Item \/ Scope Reduction/);
      // Pending verification cannot be auto-revoked or retried
      assert.equal(
        revokeRefundApproval({
          orderId,
          requestId,
          operationId: createRefundOperationId(),
          reason: "Should fail",
        }).ok,
        false,
      );
      assert.equal(
        executeRefund({
          orderId,
          requestId,
          approvalVersion,
          operationId: createRefundOperationId(),
          channel: "Stripe (Demo)",
          result: "success",
        }).ok,
        false,
      );
    } else {
      assert.match(blockedComplete.error, /Item \/ Scope Reduction/);
    }
    assert.deepEqual(assertPersistedSnapshotValid(), snapBefore);

    // Revoking approved/failed returns to review, which MUST remain blocked until rejected or completed
    if (stage === "approved" || stage === "failed") {
      const revoked = revokeRefundApproval({
        orderId,
        requestId,
        operationId: createRefundOperationId(),
        reason: "Revoking to review before testing gate",
      });
      assert.equal(revoked.ok, true, revoked.error);
      assert.equal(revoked.request.status, "review");
      assert.equal(canSetStatus(revoked.order, "completed"), false);
      const stillBlocked = await updateOrderByStaff(orderId, { status: "completed" });
      assert.equal(stillBlocked.ok, false);

      // Rejecting the review request finally unblocks completion
      const rejected = rejectRefundRequest({
        orderId,
        requestId,
        operationId: createRefundOperationId(),
        reason: "Customer opted to keep full service",
      });
      assert.equal(rejected.ok, true, rejected.error);
      assert.equal(canSetStatus(rejected.order, "completed"), true);
    } else if (stage === "review") {
      // Approving and executing to completion also unblocks order completion ($69 net paid > 0)
      const app = approveRefundRequest({
        orderId,
        requestId,
        operationId: createRefundOperationId(),
        approvedCents: 2000,
      });
      assert.equal(app.ok, true, app.error);
      const exec = executeRefund({
        orderId,
        requestId,
        approvalVersion: app.decision.version,
        operationId: createRefundOperationId(),
        channel: "Stripe (Demo)",
        result: "success",
      });
      assert.equal(exec.ok, true, exec.error);
      assert.equal(exec.order.netPaidCents, 6900);
      assert.equal(canSetStatus(exec.order, "completed"), true);
    } else if (stage === "verification") {
      // Verify as failed -> still active ("failed") -> STILL blocked until retried to success
      const verifiedFailed = verifyRefundExecution({
        orderId,
        requestId,
        executionId,
        operationId: createRefundOperationId(),
        outcome: "failed",
        note: "Gateway confirmed no debit",
      });
      assert.equal(verifiedFailed.ok, true, verifiedFailed.error);
      assert.equal(verifiedFailed.request.status, "failed");
      assert.equal(canSetStatus(verifiedFailed.order, "completed"), false);
      assert.equal((await updateOrderByStaff(orderId, { status: "completed" })).ok, false);

      const retried = executeRefund({
        orderId,
        requestId,
        approvalVersion,
        operationId: createRefundOperationId(),
        channel: "Stripe (Demo)",
        result: "success",
      });
      assert.equal(retried.ok, true, retried.error);
      assert.equal(retried.order.refundedCents, 2000);
      assert.equal(canSetStatus(retried.order, "completed"), true);
    }

    const done = await updateOrderByStaff(orderId, { status: "completed" });
    assert.equal(done.ok, true, done.error);
    assert.equal(done.order.status, "completed");
    assertPersistedSnapshotValid();
  }
});

test("9C04-05 active Item / Scope Reduction refunds allow cancellation request and halt while blocking cancellation close until resolved", async () => {
  for (const stage of ["review", "approved", "failed", "verification"]) {
    await resetAllDemoData();
    const { orderId, requestId, executionId } = await setupActiveScopeReductionOrder({
      startService: true,
      targetStage: stage,
    });

    // Decision ②: requesting cancellation and halting in-progress service MUST remain allowed
    await switchDemoRole("support");
    const cancelReq = requestCancellation({
      orderId,
      operationId: createCancellationOperationId(),
      reason: `Customer requested cancel during ${stage} refund`,
    });
    assert.equal(cancelReq.ok, true, cancelReq.error);
    assert.equal(
      summarizeLifecycleDimensions(cancelReq.order).cancellation,
      "Requested · Resolve Active Refund",
    );

    const halted = haltOrderForCancellation({
      orderId,
      requestId: cancelReq.request.id,
      operationId: createCancellationOperationId(),
      reason: "Stopping fulfillment while resolving refund",
      progressNote: "Completed 1 of 3 sessions",
    });
    assert.equal(halted.ok, true, halted.error);
    assert.equal(halted.order.fulfillment, "halted");
    assert.equal(
      summarizeLifecycleDimensions(halted.order).cancellation,
      "Halted · Resolve Active Refund",
    );

    // Completing cancellation MUST be blocked while the scope reduction refund is active
    await switchDemoRole("admin");
    const snapBefore = assertPersistedSnapshotValid();
    const blockedClose = completeCancellation({
      orderId,
      requestId: cancelReq.request.id,
      operationId: createCancellationOperationId(),
      reason: "Premature close attempt",
    });
    assert.equal(blockedClose.ok, false, `stage=${stage} must block cancellation close`);
    if (stage === "verification") {
      assert.match(blockedClose.error, /Verify the pending Item \/ Scope Reduction/);
    } else {
      assert.match(blockedClose.error, /Item \/ Scope Reduction/);
    }
    assert.deepEqual(assertPersistedSnapshotValid(), snapBefore);

    // Staff must still be able to resolve the existing active refund even while cancellation is halted
    if (stage === "review") {
      assert.equal(
        rejectRefundRequest({
          orderId,
          requestId,
          operationId: createRefundOperationId(),
          reason: "Switching to formal cancellation refund",
        }).ok,
        true,
      );
    } else if (stage === "approved" || stage === "failed") {
      const revoked = revokeRefundApproval({
        orderId,
        requestId,
        operationId: createRefundOperationId(),
        reason: "Revoking scope reduction before cancellation close",
      });
      assert.equal(revoked.ok, true, revoked.error);
      // Revoking to review MUST STILL block cancellation close
      assert.equal(
        completeCancellation({
          orderId,
          requestId: cancelReq.request.id,
          operationId: createCancellationOperationId(),
          reason: "Still blocked after revoke",
        }).ok,
        false,
      );
      assert.equal(
        rejectRefundRequest({
          orderId,
          requestId,
          operationId: createRefundOperationId(),
          reason: "Rejecting revoked scope reduction",
        }).ok,
        true,
      );
    } else if (stage === "verification") {
      // Verification entry stays open while halted; confirming success unblocks cancellation close
      const verified = verifyRefundExecution({
        orderId,
        requestId,
        executionId,
        operationId: createRefundOperationId(),
        outcome: "success",
        note: "Confirmed settled at gateway",
      });
      assert.equal(verified.ok, true, verified.error);
      assert.equal(verified.order.refundedCents, 2000);
      assert.equal(verified.order.netPaidCents, 6900);
    }

    // Now cancellation close succeeds and preserves all financial facts
    const closed = completeCancellation({
      orderId,
      requestId: cancelReq.request.id,
      operationId: createCancellationOperationId(),
      reason: "Closing cancellation after active refund resolved",
    });
    assert.equal(closed.ok, true, closed.error);
    assert.equal(closed.order.status, "cancelled");
    assert.equal(closed.order.refundedCents, stage === "verification" ? 2000 : 0);
    assertPersistedSnapshotValid();
  }
});

test("9C04-05 combined payment correction and active scope reduction refund both gate cancellation close, while Other refunds stay unaffected", async () => {
  // 1) Order with BOTH pending payment correction AND active Item / Scope Reduction refund
  const { orderId, receipts } = await createPaidFixedOrderFixture({
    payCentsList: [8900],
    startService: false,
  });
  await switchDemoRole("support");
  const corr = requestPaymentCorrection({
    orderId,
    receiptId: receipts[0].id,
    operationId: createPaymentOperationId(),
    reason: "Double-checking card reference",
  });
  assert.equal(corr.ok, true, corr.error);

  const refund = createRefundRequest({
    orderId,
    operationId: createRefundOperationId(),
    type: "Item / Scope Reduction",
    requestedCents: 1500,
    reason: "Dropped optional stage",
    agreement: "Agreed $15 reduction",
  });
  assert.equal(refund.ok, true, refund.error);

  const cancelReq = requestCancellation({
    orderId,
    operationId: createCancellationOperationId(),
    reason: "Customer cancelled before start",
  });
  assert.equal(cancelReq.ok, true, cancelReq.error);
  assert.equal(
    summarizeLifecycleDimensions(cancelReq.order).cancellation,
    "Requested · Resolve Correction & Refund",
  );

  // Blocked while both exist
  await switchDemoRole("admin");
  assert.equal(
    completeCancellation({
      orderId,
      requestId: cancelReq.request.id,
      operationId: createCancellationOperationId(),
      reason: "Blocked by both",
    }).ok,
    false,
  );

  // Rejecting only the payment correction leaves the active scope reduction blocking close
  const corrRejected = rejectPaymentCorrection({
    orderId,
    requestId: corr.request.id,
    operationId: createPaymentOperationId(),
    reason: "Receipt reference verified",
  });
  assert.equal(corrRejected.ok, true, corrRejected.error);
  assert.equal(
    summarizeLifecycleDimensions(corrRejected.order).cancellation,
    "Requested · Resolve Active Refund",
  );
  assert.equal(
    completeCancellation({
      orderId,
      requestId: cancelReq.request.id,
      operationId: createCancellationOperationId(),
      reason: "Still blocked by active refund",
    }).ok,
    false,
  );

  // Rejecting the active scope reduction too finally allows closing cancellation
  assert.equal(
    rejectRefundRequest({
      orderId,
      requestId: refund.request.id,
      operationId: createRefundOperationId(),
      reason: "Superseded by full cancellation",
    }).ok,
    true,
  );
  const closed = completeCancellation({
    orderId,
    requestId: cancelReq.request.id,
    operationId: createCancellationOperationId(),
    reason: "Both blockers resolved",
  });
  assert.equal(closed.ok, true, closed.error);
  assert.equal(closed.order.status, "cancelled");
  assertPersistedSnapshotValid();

  // 2) Control: an active "Other" refund remains valid under completed/cancelled and is NOT blocked by N02
  await resetAllDemoData();
  const otherOrder = await createPaidFixedOrderFixture({
    payCentsList: [8900],
    startService: true,
  });
  await switchDemoRole("support");
  const otherRefund = createRefundRequest({
    orderId: otherOrder.orderId,
    operationId: createRefundOperationId(),
    type: "Other",
    requestedCents: 1000,
    reason: "Goodwill compensation",
    agreement: "Agreed $10 goodwill credit",
  });
  assert.equal(otherRefund.ok, true, otherRefund.error);
  await switchDemoRole("admin");
  const completedOther = await updateOrderByStaff(otherOrder.orderId, { status: "completed" });
  assert.equal(completedOther.ok, true, completedOther.error);
  assert.equal(completedOther.order.status, "completed");
  assertPersistedSnapshotValid();
});

test("9C06 checkout replay checks persisted snapshot freshness before returning an existing order", async () => {
  const { createCheckoutRequestId } = await import("../../src/lib/ordersApi.ts");
  const { hasExternalChanges, staleNotice } = await import("../../src/lib/demoDb.ts");
  const tabB = await import("../../src/lib/demoDb.ts?9c06-tab-b");

  await switchDemoRole("customer");
  const submittedCart = structuredClone($cart.get());
  assert.equal(submittedCart.length, 1);

  const reqId = createCheckoutRequestId();
  const created = await createOrderFromCart(submittedCart, form, { requestId: reqId });
  assert.equal(created.ok, true, created.error);
  assert.equal(created.replayed, false);
  const createdOrderId = created.order.id;

  // 1) Valid same-snapshot retry still replays the original order cleanly
  const validReplay = await createOrderFromCart(submittedCart, form, { requestId: reqId });
  assert.equal(validReplay.ok, true, validReplay.error);
  assert.equal(validReplay.replayed, true);
  assert.equal(validReplay.order.id, createdOrderId);
  assertPersistedSnapshotValid();

  // 2) Tab B resets demo data so the created order no longer exists in storage -> Tab A replay MUST fail
  const beforeResetRaw = window.localStorage.getItem(DEMO_DB_KEY);
  const originalGetItem = window.localStorage.getItem;
  try {
    tabB.loadDemoDb();
    assert.ok(tabB.resetDemoDb(), "Tab B reset should succeed");
    const tabBAfterResetRaw = window.localStorage.getItem(DEMO_DB_KEY);
    assert.equal(
      JSON.parse(tabBAfterResetRaw).orders.some((o) => o.id === createdOrderId),
      false,
      "Created order must be gone after Tab B reset",
    );
    assert.equal(hasExternalChanges(), true);

    const staleReplayAfterReset = await createOrderFromCart(submittedCart, form, {
      requestId: reqId,
    });
    assert.equal(staleReplayAfterReset.ok, false);
    assert.equal(staleReplayAfterReset.replayed, undefined);
    assert.equal(staleReplayAfterReset.order, undefined);
    assert.equal(staleReplayAfterReset.error, staleNotice);
    assert.equal($storageNotice.get(), staleNotice);
    assert.equal(window.localStorage.getItem(DEMO_DB_KEY), tabBAfterResetRaw);

    // 3) Tab B modifies storage without reset (e.g. switches active role) -> Tab A replay MUST still fail
    const switchedDb = JSON.parse(beforeResetRaw);
    switchedDb.activeUserId = demoIdentities.support;
    const switchedRaw = JSON.stringify(switchedDb);
    window.localStorage.setItem(DEMO_DB_KEY, switchedRaw);

    const staleReplayAfterSwitch = await createOrderFromCart(submittedCart, form, {
      requestId: reqId,
    });
    assert.equal(staleReplayAfterSwitch.ok, false);
    assert.equal(staleReplayAfterSwitch.replayed, undefined);
    assert.equal(staleReplayAfterSwitch.order, undefined);
    assert.equal(staleReplayAfterSwitch.error, staleNotice);
    assert.equal(window.localStorage.getItem(DEMO_DB_KEY), switchedRaw);

    // 4) Unreadable storage blocks replay rather than returning a cached order
    window.localStorage.setItem(DEMO_DB_KEY, beforeResetRaw);
    window.localStorage.getItem = () => {
      throw new Error("Storage disabled");
    };
    const unreadableReplay = await createOrderFromCart(submittedCart, form, { requestId: reqId });
    assert.equal(unreadableReplay.ok, false);
    assert.equal(unreadableReplay.replayed, undefined);
    assert.equal(unreadableReplay.order, undefined);
  } finally {
    window.localStorage.getItem = originalGetItem;
    window.localStorage.setItem(DEMO_DB_KEY, beforeResetRaw);
    $storageNotice.set("");
  }
});

test("9C07 checkout requests bind strictly to order creation facts while preserving quote edits, repurchases, and legacy snapshots", async () => {
  const { createCheckoutRequestId } = await import("../../src/lib/ordersApi.ts");

  await switchDemoRole("customer");
  const baseItem = structuredClone($cart.get()[0]);

  // Create Order A (Alpha) and Order B (Beta) for the same customer with distinct requestIds
  const reqIdA = createCheckoutRequestId();
  const formA = { ...form, character_name: "AlphaHero", customer_note: "Order A note" };
  const orderARes = await createOrderFromCart($cart.get(), formA, { requestId: reqIdA });
  assert.equal(orderARes.ok, true, orderARes.error);
  const orderAId = orderARes.order.id;

  await addToCart({ ...baseItem, quantity: 1 });
  const reqIdB = createCheckoutRequestId();
  const formB = { ...form, character_name: "BetaHero", customer_note: "Order B note" };
  const orderBRes = await createOrderFromCart($cart.get(), formB, { requestId: reqIdB });
  assert.equal(orderBRes.ok, true, orderBRes.error);
  const orderBId = orderBRes.order.id;
  assert.notEqual(orderAId, orderBId);

  const baselineDb = assertPersistedSnapshotValid();
  const baselineRaw = window.localStorage.getItem(DEMO_DB_KEY);

  // 1) Misbinding request A to Order B (while request B still exists -> form mismatch + duplicate order binding)
  const misboundWithDup = structuredClone(baselineDb);
  misboundWithDup.checkoutRequests.find((r) => r.requestId === reqIdA).orderId = orderBId;
  assert.equal(isPersistedStateValid(misboundWithDup), false);
  assert.equal(isPersistedLedgerValid(misboundWithDup), false);
  assert.equal(saveDemoDb(misboundWithDup), false);
  assert.equal(window.localStorage.getItem(DEMO_DB_KEY), baselineRaw);

  // 2) Removing request B and pointing request A to Order B (same customer, different character_name) -> rejected
  const misboundSolo = structuredClone(baselineDb);
  misboundSolo.checkoutRequests = misboundSolo.checkoutRequests.filter(
    (r) => r.requestId === reqIdA,
  );
  misboundSolo.checkoutRequests[0].orderId = orderBId;
  assert.equal(isPersistedStateValid(misboundSolo), false);
  assert.equal(isPersistedLedgerValid(misboundSolo), false);
  assert.equal(saveDemoDb(misboundSolo), false);

  // 3) Duplicate requestId association to the same orderId (even with matching payload/timestamp) -> rejected
  const dupOrderBind = structuredClone(baselineDb);
  dupOrderBind.checkoutRequests.push({
    ...dupOrderBind.checkoutRequests.find((r) => r.requestId === reqIdA),
    requestId: createCheckoutRequestId(),
  });
  assert.equal(isPersistedStateValid(dupOrderBind), false);
  assert.equal(isPersistedLedgerValid(dupOrderBind), false);

  // 4) Identical-item identical-form repurchase: pointing reqC at orderD (even forging created_at) is blocked by order.created audit binding
  await addToCart({ ...baseItem, quantity: 1 });
  const reqIdC = createCheckoutRequestId();
  const resC = await createOrderFromCart($cart.get(), formA, { requestId: reqIdC });
  assert.equal(resC.ok, true, resC.error);
  await addToCart({ ...baseItem, quantity: 1 });
  const reqIdD = createCheckoutRequestId();
  const resD = await createOrderFromCart($cart.get(), formA, { requestId: reqIdD });
  assert.equal(resD.ok, true, resD.error);
  const repurchaseDb = assertPersistedSnapshotValid();

  const forgedSameForm = structuredClone(repurchaseDb);
  forgedSameForm.checkoutRequests = forgedSameForm.checkoutRequests.filter(
    (r) => r.requestId !== reqIdD,
  );
  const reqCEntry = forgedSameForm.checkoutRequests.find((r) => r.requestId === reqIdC);
  const orderD = forgedSameForm.orders.find((o) => o.id === resD.order.id);
  reqCEntry.orderId = orderD.id;
  reqCEntry.created_at = orderD.created_at;
  assert.equal(isPersistedLedgerValid(forgedSameForm), false);
  assert.equal(saveDemoDb(forgedSameForm), false);

  // 5) Re-binding a checkoutRequest to an order created without requestId or to a sample order is rejected
  await addToCart({ ...baseItem, quantity: 1 });
  const noReqRes = await createOrderFromCart($cart.get(), formA);
  assert.equal(noReqRes.ok, true, noReqRes.error);
  const afterNoReqDb = assertPersistedSnapshotValid();

  const bindToNoReq = structuredClone(afterNoReqDb);
  const noReqOrder = bindToNoReq.orders.find((o) => o.id === noReqRes.order.id);
  const reqAForNoReq = bindToNoReq.checkoutRequests.find((r) => r.requestId === reqIdA);
  reqAForNoReq.orderId = noReqOrder.id;
  reqAForNoReq.created_at = noReqOrder.created_at;
  assert.equal(isPersistedLedgerValid(bindToNoReq), false);

  const bindToSample = structuredClone(afterNoReqDb);
  const sampleOrder = bindToSample.orders.find((o) => o.id === "demo-order-102");
  bindToSample.checkoutRequests = [
    {
      requestId: createCheckoutRequestId(),
      userId: sampleOrder.user_id,
      orderId: sampleOrder.id,
      payloadHash: reqAForNoReq.payloadHash,
      created_at: sampleOrder.created_at,
    },
  ];
  assert.equal(isPersistedLedgerValid(bindToSample), false);

  // 6) Deleting order.created audit breaks validLedger for bound checkoutRequest
  const missingCreateAudit = structuredClone(afterNoReqDb);
  missingCreateAudit.audit = missingCreateAudit.audit.filter(
    (ev) => !(ev.action === "order.created" && ev.orderId === orderAId),
  );
  assert.equal(isPersistedLedgerValid(missingCreateAudit), false);

  // 7) Reloading a misbound persisted snapshot enters read-only protection and preserves raw bytes
  const savedBeforeTamper = window.localStorage.getItem(DEMO_DB_KEY);
  try {
    const tamperedRaw = JSON.stringify(misboundSolo);
    window.localStorage.setItem(DEMO_DB_KEY, tamperedRaw);
    const probe = await import("../../src/lib/demoDb.ts?9c07-misbound-reload");
    probe.loadDemoDb();
    assert.match(probe.$storageNotice.get(), /Invalid demo data/);
    assert.equal(window.localStorage.getItem(DEMO_DB_KEY), tamperedRaw);
  } finally {
    window.localStorage.setItem(DEMO_DB_KEY, savedBeforeTamper);
  }

  // 8) Positive: legitimate post-checkout quote edits (including zero-price & TBD quote confirmation) remain valid & replayable
  await resetAllDemoData();
  await switchDemoRole("customer");
  await addToCart({
    product_id: 10,
    product_name: "Team Scrim Strategy Lab",
    product_image: "/images/cards/card-10.svg",
    tier_name: "Single Scrim Block",
    addon_name: "",
    zone_name: "",
    unit_price: 0,
    is_quote: true,
    quantity: 1,
  });
  const mixedCart = structuredClone($cart.get());
  const mixedReqId = createCheckoutRequestId();
  const mixedRes = await createOrderFromCart(mixedCart, formA, { requestId: mixedReqId });
  assert.equal(mixedRes.ok, true, mixedRes.error);
  const mixedOrderId = mixedRes.order.id;

  await switchDemoRole("support");
  const mixedView = (await fetchOrderById(mixedOrderId)).order;
  assert.equal(
    publishQuote(mixedOrderId, 0, [
      { id: mixedView.order_items[0].id, cents: 7500, reason: "Negotiated Price" },
      { id: mixedView.order_items[1].id, cents: 3100, reason: "Negotiated Price" },
    ]).ok,
    true,
  );
  // Second revision to full $0 exempt quote
  assert.equal(
    publishQuote(
      mixedOrderId,
      1,
      [
        { id: mixedView.order_items[0].id, cents: 0, reason: "Negotiated Price" },
        { id: mixedView.order_items[1].id, cents: 0, reason: "Negotiated Price" },
      ],
      "Comped full package",
    ).ok,
    true,
  );
  const afterQuoteDb = assertPersistedSnapshotValid();
  const freshAfterQuote = await import("../../src/lib/demoDb.ts?9c07-post-quote-reload");
  assert.deepEqual(freshAfterQuote.loadDemoDb(), afterQuoteDb);

  // Original request replay still works after legitimate quote edits
  await switchDemoRole("customer");
  const replayAfterQuote = await createOrderFromCart(mixedCart, formA, { requestId: mixedReqId });
  assert.equal(replayAfterQuote.ok, true, replayAfterQuote.error);
  assert.equal(replayAfterQuote.replayed, true);
  assert.equal(replayAfterQuote.order.id, mixedOrderId);

  // 9) Backward compatibility: legacy v4 snapshot without checkoutRequests AND 8C snapshot without checkoutRequestId on order.created both load cleanly
  assert.equal(isPersistedStateValid(historicalRefunds), true);
  assert.equal(isPersistedLedgerValid(historicalRefunds), true);

  const legacy8cSnapshot = structuredClone(afterQuoteDb);
  for (const ev of legacy8cSnapshot.audit) {
    if (ev.action === "order.created") {
      delete ev.after.checkoutRequestId;
    }
  }
  assert.equal(isPersistedStateValid(legacy8cSnapshot), true);
  assert.equal(isPersistedLedgerValid(legacy8cSnapshot), true);
});

test("9C08 checkout builds trusted product_name and product_image from authoritative catalog records", async () => {
  const { createCheckoutRequestId } = await import("../../src/lib/ordersApi.ts");

  // 1) Spoofing product_name only -> order snapshot & audit use authoritative catalog name and image
  await switchDemoRole("customer");
  const cart1 = structuredClone($cart.get());
  const spoofedNameItem = { ...cart1[0], product_name: "wrong" };
  const resName = await createOrderFromCart([spoofedNameItem], form, {
    requestId: createCheckoutRequestId(),
  });
  assert.equal(resName.ok, true, resName.error);
  const orderName = loadDemoDb().orders.find((o) => o.id === resName.order.id);
  assert.equal(orderName.order_items[0].product_name, "Crown of Eclipse (Apex)");
  assert.equal(orderName.order_items[0].product_image, "/images/cards/card-1.svg");
  const auditName = loadDemoDb().audit.find(
    (ev) => ev.action === "order.created" && ev.orderId === resName.order.id,
  );
  assert.equal(auditName.after.lines[0].product_name, "Crown of Eclipse (Apex)");
  assert.equal(auditName.after.lines[0].product_image, "/images/cards/card-1.svg");
  assert.equal(JSON.stringify(orderName).includes("wrong"), false);
  assertPersistedSnapshotValid();

  // 2) Spoofing product_image only -> order snapshot & audit use authoritative catalog image and name
  await addToCart({ ...cart1[0], quantity: 1 });
  const cart2 = structuredClone($cart.get());
  const spoofedImageItem = { ...cart2[0], product_image: "https://evil.example/spoof.png" };
  const resImage = await createOrderFromCart([spoofedImageItem], form, {
    requestId: createCheckoutRequestId(),
  });
  assert.equal(resImage.ok, true, resImage.error);
  const orderImage = loadDemoDb().orders.find((o) => o.id === resImage.order.id);
  assert.equal(orderImage.order_items[0].product_name, "Crown of Eclipse (Apex)");
  assert.equal(orderImage.order_items[0].product_image, "/images/cards/card-1.svg");
  const auditImage = loadDemoDb().audit.find(
    (ev) => ev.action === "order.created" && ev.orderId === resImage.order.id,
  );
  assert.equal(auditImage.after.lines[0].product_image, "/images/cards/card-1.svg");
  assert.equal(JSON.stringify(orderImage).includes("evil.example"), false);
  assertPersistedSnapshotValid();

  // 3) Even if persisted cart row itself has altered name/image (including zone & quote products), checkout derives trusted catalog snapshot
  await addToCart({
    product_id: 18,
    product_name: "Tampered Zone Name",
    product_image: "/tampered-zone.svg",
    zone_name: "Outer Basin",
    tier_name: "Rank 1–10 Route",
    addon_name: "",
    unit_price: 20,
    is_quote: false,
    quantity: 1,
  });
  await addToCart({
    product_id: 10,
    product_name: "Tampered Quote Name",
    product_image: "/tampered-quote.svg",
    zone_name: "",
    tier_name: "Single Scrim Block",
    addon_name: "",
    unit_price: 0,
    is_quote: true,
    quantity: 1,
  });
  const cart3 = structuredClone($cart.get());
  const resMixed = await createOrderFromCart(cart3, form, {
    requestId: createCheckoutRequestId(),
  });
  assert.equal(resMixed.ok, true, resMixed.error);
  const orderMixed = loadDemoDb().orders.find((o) => o.id === resMixed.order.id);
  const zoneLine = orderMixed.order_items.find((i) => i.product_id === 18);
  const quoteLine = orderMixed.order_items.find((i) => i.product_id === 10);
  assert.equal(zoneLine.product_name, "Shattered Reach Expedition");
  assert.equal(zoneLine.product_image, "/images/cards/card-18.svg");
  assert.equal(quoteLine.product_name, "Team Scrim Strategy Lab");
  assert.equal(quoteLine.product_image, "/images/cards/card-10.svg");
  assert.equal(JSON.stringify(orderMixed).includes("Tampered"), false);
  assertPersistedSnapshotValid();
});
