import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ensureDemoBeforeEach,
  data,
  paymentFacts,
  buildOrderView,
  loadDemoDb,
  saveDemoDb,
  DEMO_DB_KEY,
  switchDemoRole,
  resetAllDemoData,
  $cart,
  createOrderFromCart,
  createPaymentOperationId,
  parsePaymentUsdToCents,
  recordPayment,
  rejectPaymentCorrection,
  requestPaymentCorrection,
  reversePayment,
  startOrderWithException,
  updateOrderByStaff,
  acceptQuote,
  approveZero,
  publishQuote,
  fetchOrderById,
  form,
  legacyLedger,
  rows,
  fixture,
} from "./helpers.mjs";

ensureDemoBeforeEach();
test("3A v3 migrates once with audit, quotes, locks, guest cart and unknown Paid intact", async (t) => {
  const order = await fixture([150]);
  assert.ok(publishQuote(order.id, 0, rows(order, [13000])).ok);
  const original = data.get(DEMO_DB_KEY);
  try {
    const old = legacyLedger(loadDemoDb(), 3);
    old.orders[0].status = "paid";
    old.trades[0].fulfillment = "unverified";
    old.trades[0].payment = "unverified";
    old.trades[0].lock = {
      id: "v3-sim-paid-lock",
      at: "2026-12-27T12:00:00.000Z",
      actor: { id: "demo-support-002", name: "Maya (Demo Support)", role: "support" },
      version: 1,
      via: "simulated_paid",
    };
    old.guestCart = [structuredClone(Object.values(old.carts).flat()[0])];
    assert.ok(old.guestCart[0]?.item_key);
    const raw = JSON.stringify(old);
    data.set(DEMO_DB_KEY, raw);
    const write = t.mock.method(window.localStorage, "setItem", () => {
      throw Error("quota");
    });
    const failed = await import("../../src/lib/demoDb.ts?3a-quota");
    failed.loadDemoDb();
    assert.equal(data.get(DEMO_DB_KEY), raw);
    assert.match(failed.$storageNotice.get(), /save/);
    write.mock.restore();
    const spy = t.mock.method(window.localStorage, "setItem");
    const migrated = (await import("../../src/lib/demoDb.ts?3a-retry")).loadDemoDb();
    assert.equal(migrated.version, 4);
    assert.equal(migrated.trades[0].migratedStatus, "paid");
    assert.equal(migrated.trades[0].originalStatus, "pending");
    assert.deepEqual(legacyLedger(migrated, 3), old);
    const staff = buildOrderView(migrated, migrated.orders[0], true);
    assert.equal(staff.paidCents, null);
    assert.match(staff.migrationNote, /Original status: Paid/);
    assert.equal(buildOrderView(migrated, migrated.orders[0]).migrationNote, undefined);
    assert.deepEqual((await import("../../src/lib/demoDb.ts?3a-reload")).loadDemoDb(), migrated);
    assert.equal(spy.mock.callCount(), 1);
  } finally {
    data.set(DEMO_DB_KEY, original);
  }
});

test("3A v3 preserves current exempt approval and customer lock without inventing a receipt", async () => {
  const order = await fixture([150]);
  await switchDemoRole("admin");
  assert.ok(publishQuote(order.id, 0, rows(order, [0]), "Gift").ok);
  assert.ok(approveZero(order.id, 1, "Verified gift").ok);
  await switchDemoRole("customer");
  assert.ok(acceptQuote(order.id, 1).ok);
  const original = data.get(DEMO_DB_KEY);
  try {
    const old = legacyLedger(loadDemoDb(), 3);
    data.set(DEMO_DB_KEY, JSON.stringify(old));
    const db = (await import("../../src/lib/demoDb.ts?3a-exempt")).loadDemoDb();
    assert.equal(db.version, 4);
    assert.deepEqual(legacyLedger(db, 3), old);
    assert.deepEqual(paymentFacts(db.orders[0], db.trades[0]), { payment: "exempt", paidCents: 0 });
    assert.deepEqual(db.trades[0].payments, []);
  } finally {
    data.set(DEMO_DB_KEY, original);
  }
});

test("3A rejects corrupt legacy ledgers and inconsistent v4 evidence without overwriting storage", async () => {
  const original = data.get(DEMO_DB_KEY);
  try {
    const db = loadDemoDb();
    const bad = [
      legacyLedger(db, 2),
      legacyLedger(db, 3),
      legacyLedger(db, 3),
      structuredClone(db),
      structuredClone(db),
    ];
    bad[0].trades[0].payments.push({ cents: 1 });
    bad[1].trades[0].payments.push({ cents: 1 });
    bad[2].trades[0].payment = "paid";
    bad[3].trades[0].payment = "unpaid";
    delete bad[4].trades[0].paymentEvidence;
    for (const [i, state] of bad.entries()) {
      const raw = JSON.stringify(state);
      data.set(DEMO_DB_KEY, raw);
      const probe = await import(`../../src/lib/demoDb.ts?3a-invalid-${i}`);
      assert.equal(probe.saveDemoDb(probe.loadDemoDb()), false);
      assert.match(probe.$storageNotice.get(), /Invalid/);
      assert.equal(data.get(DEMO_DB_KEY), raw);
    }
  } finally {
    data.set(DEMO_DB_KEY, original);
  }
});

test("3B P01 split receipts lock on first payment, update balances without auto-starting, and persist across reload", async () => {
  const order = await fixture([150]);
  const initialView = (await fetchOrderById(order.id)).order;
  assert.equal(initialView.payment, "unpaid");
  assert.equal(initialView.paidCents, 0);
  assert.equal(initialView.remainingCents, 15000);
  assert.equal(initialView.quote.locked, false);

  // First receipt ($50) with only amount & channel (no reference, no note) locks price & services
  const op1 = createPaymentOperationId();
  const first = recordPayment({
    orderId: order.id,
    quoteVersion: 0,
    operationId: op1,
    cents: 5000,
    channel: "Bank Transfer (Demo)",
  });
  assert.equal(first.ok, true);
  assert.equal(first.replayed, false);
  assert.equal(first.order.status, "pending");
  assert.equal(first.order.fulfillment, "pending");
  assert.equal(first.order.payment, "partial");
  assert.equal(first.order.paidCents, 5000);
  assert.equal(first.order.remainingCents, 10000);
  assert.equal(first.order.quote.locked, true);
  assert.equal(first.receipt.reference, undefined);
  assert.equal(first.receipt.note, undefined);

  const tradeAfterFirst = loadDemoDb().trades.find((t) => t.orderId === order.id);
  assert.equal(tradeAfterFirst.lock.via, "receipt");
  assert.equal(tradeAfterFirst.lock.receiptId, first.receipt.id);
  assert.equal(tradeAfterFirst.lock.version, 0);

  // Second receipt ($100) pays order in full but does NOT auto-start fulfillment
  const op2 = createPaymentOperationId();
  const second = recordPayment({
    orderId: order.id,
    quoteVersion: 0,
    operationId: op2,
    cents: 10000,
    channel: "Card (Demo)",
    reference: "CARD-2026-001",
    note: "Final balance received",
  });
  assert.equal(second.ok, true);
  assert.equal(second.replayed, false);
  assert.equal(second.order.status, "paid");
  assert.equal(second.order.fulfillment, "pending");
  assert.equal(second.order.payment, "paid");
  assert.equal(second.order.paidCents, 15000);
  assert.equal(second.order.remainingCents, 0);
  assert.equal(second.order.payments.length, 2);

  // Lock still points to the first receipt
  const tradeAfterSecond = loadDemoDb().trades.find((t) => t.orderId === order.id);
  assert.equal(tradeAfterSecond.lock.via, "receipt");
  assert.equal(tradeAfterSecond.lock.receiptId, first.receipt.id);

  // Fulfillment can now advance to in_progress -> completed while keeping payment="paid"
  const started = await updateOrderByStaff(order.id, { status: "in_progress" });
  assert.equal(started.ok, true);
  assert.equal(started.order.fulfillment, "in_progress");
  assert.equal(started.order.payment, "paid");
  assert.equal(started.order.paidCents, 15000);
  assert.equal(started.order.remainingCents, 0);

  const completed = await updateOrderByStaff(order.id, { status: "completed" });
  assert.equal(completed.ok, true);
  assert.equal(completed.order.fulfillment, "completed");
  assert.equal(completed.order.payment, "paid");

  // Reloading fresh module accepts v4 ledger with receipts and audit intact
  const reloadedMod = await import("../../src/lib/demoDb.ts?3b-p01-reload");
  const reloaded = reloadedMod.loadDemoDb();
  assert.equal(reloadedMod.$storageNotice.get(), "");
  const reloadedTrade = reloaded.trades.find((t) => t.orderId === order.id);
  assert.equal(reloadedTrade.payments.length, 2);
  assert.equal(reloadedTrade.lock.receiptId, first.receipt.id);
});

test("3B P03 idempotency replays matching operationId even after full payment, rejects mismatches, and allows duplicate blank references", async () => {
  const order = await fixture([150]);
  const op1 = "op-k1";
  const op2 = "op-k2";
  const op3 = "op-k3";

  // 1) First $50 without reference
  const first = recordPayment({
    orderId: order.id,
    quoteVersion: 0,
    operationId: op1,
    cents: 5000,
    channel: "Bank Transfer (Demo)",
  });
  assert.equal(first.ok, true);
  assert.equal(first.replayed, false);
  const auditCountAfterFirst = loadDemoDb().audit.length;

  // 2) Exact retry of op1 returns original receipt without adding payment or audit
  const replay1 = recordPayment({
    orderId: order.id,
    quoteVersion: 0,
    operationId: op1,
    cents: 5000,
    channel: "Bank Transfer (Demo)",
  });
  assert.equal(replay1.ok, true);
  assert.equal(replay1.replayed, true);
  assert.equal(replay1.receipt.id, first.receipt.id);
  assert.equal(replay1.order.paidCents, 5000);
  assert.equal(loadDemoDb().audit.length, auditCountAfterFirst);

  // 3) Same operationId with different amount / channel / note / actor / order is rejected
  assert.equal(
    recordPayment({
      orderId: order.id,
      quoteVersion: 0,
      operationId: op1,
      cents: 6000,
      channel: "Bank Transfer (Demo)",
    }).ok,
    false,
  );
  assert.equal(
    recordPayment({
      orderId: order.id,
      quoteVersion: 0,
      operationId: op1,
      cents: 5000,
      channel: "Card (Demo)",
    }).ok,
    false,
  );
  await switchDemoRole("admin");
  const crossActor = recordPayment({
    orderId: order.id,
    quoteVersion: 0,
    operationId: op1,
    cents: 5000,
    channel: "Bank Transfer (Demo)",
  });
  assert.equal(crossActor.ok, false);
  assert.equal(crossActor.receipt, undefined);
  await switchDemoRole("support");

  // 4) Independent $50 with new operationId and blank reference succeeds (blank references never collide)
  const second = recordPayment({
    orderId: order.id,
    quoteVersion: 0,
    operationId: op2,
    cents: 5000,
    channel: "Bank Transfer (Demo)",
    reference: "   ",
  });
  assert.equal(second.ok, true);
  assert.equal(second.replayed, false);
  assert.notEqual(second.receipt.id, first.receipt.id);
  assert.equal(second.order.paidCents, 10000);
  assert.equal(second.order.remainingCents, 5000);

  // 5) Final $50 with non-blank reference pays order in full
  const third = recordPayment({
    orderId: order.id,
    quoteVersion: 0,
    operationId: op3,
    cents: 5000,
    channel: "PayPal (Demo)",
    reference: "PP-9988",
  });
  assert.equal(third.ok, true);
  assert.equal(third.order.payment, "paid");
  const auditCountAfterFull = loadDemoDb().audit.length;

  // 6) Retry of op3 AFTER full payment still succeeds idempotently without duplicating
  const replayAfterFull = recordPayment({
    orderId: order.id,
    quoteVersion: 0,
    operationId: op3,
    cents: 5000,
    channel: "PayPal (Demo)",
    reference: "  PP-9988  ",
  });
  assert.equal(replayAfterFull.ok, true);
  assert.equal(replayAfterFull.replayed, true);
  assert.equal(replayAfterFull.receipt.id, third.receipt.id);
  assert.equal(loadDemoDb().audit.length, auditCountAfterFull);

  // 7) Duplicate non-blank reference on same channel (even on another order, case-insensitive) is rejected
  await switchDemoRole("customer");
  const cartItems = $cart.get();
  const secondOrderRes = await createOrderFromCart(cartItems, form);
  assert.equal(secondOrderRes.ok, true);
  const otherOrderId = secondOrderRes.order.id;
  await switchDemoRole("support");
  assert.equal(
    recordPayment({
      orderId: otherOrderId,
      quoteVersion: 0,
      operationId: createPaymentOperationId(),
      cents: 5000,
      channel: "paypal (demo)",
      reference: "pp-9988",
    }).ok,
    false,
  );
  // Same reference string on a different channel is allowed
  assert.equal(
    recordPayment({
      orderId: otherOrderId,
      quoteVersion: 0,
      operationId: createPaymentOperationId(),
      cents: 5000,
      channel: "Card (Demo)",
      reference: "PP-9988",
    }).ok,
    true,
  );
});

test("3B P04 rejects invalid amounts, overpayments, stale versions, unconfirmed/TBD/exempt/legacy orders, and unauthorized roles", async () => {
  // Pure USD parser: no silent rounding, rejects 0, negative, >2 decimals, non-numeric, unsafe ints
  assert.equal(parsePaymentUsdToCents("50"), 5000);
  assert.equal(parsePaymentUsdToCents("50.5"), 5050);
  assert.equal(parsePaymentUsdToCents("0.01"), 1);
  assert.equal(parsePaymentUsdToCents(""), null);
  assert.equal(parsePaymentUsdToCents("0"), null);
  assert.equal(parsePaymentUsdToCents("0.00"), null);
  assert.equal(parsePaymentUsdToCents("-10"), null);
  assert.equal(parsePaymentUsdToCents("10.123"), null);
  assert.equal(parsePaymentUsdToCents("1e2"), null);
  assert.equal(parsePaymentUsdToCents("99999999999999999"), null);

  const order = await fixture([150]);
  const beforeAudit = loadDemoDb().audit.length;

  // Invalid amounts & inputs
  for (const badInput of [
    { cents: 0 },
    { cents: -500 },
    { cents: 10.5 },
    { cents: Number.NaN },
    { cents: 15001 }, // overpayment
    { cents: 5000, channel: "   " },
    { cents: 5000, operationId: "   " },
    { cents: 5000, quoteVersion: 1 }, // stale / mismatched version
    { cents: 5000, receivedAt: "not-a-date" },
  ]) {
    const res = recordPayment({
      orderId: order.id,
      quoteVersion: 0,
      operationId: createPaymentOperationId(),
      channel: "Card (Demo)",
      ...badInput,
    });
    assert.equal(res.ok, false);
  }
  assert.equal(loadDemoDb().audit.length, beforeAudit);

  // Price increase requires customer confirmation before payment
  assert.ok(publishQuote(order.id, 0, rows(order, [18000])).ok);
  assert.equal(
    recordPayment({
      orderId: order.id,
      quoteVersion: 1,
      operationId: createPaymentOperationId(),
      cents: 5000,
      channel: "Card (Demo)",
    }).ok,
    false,
  );
  // Stale quoteVersion 0 also rejected
  assert.equal(
    recordPayment({
      orderId: order.id,
      quoteVersion: 0,
      operationId: createPaymentOperationId(),
      cents: 5000,
      channel: "Card (Demo)",
    }).ok,
    false,
  );

  // Mixed TBD order (A102) rejected before quoting AND after quoting until customer confirms
  await resetAllDemoData();
  await switchDemoRole("support");
  const a102 = loadDemoDb().orders.find((o) => o.order_no === "SP-20261224-A102");
  assert.equal(
    recordPayment({
      orderId: a102.id,
      quoteVersion: 0,
      operationId: createPaymentOperationId(),
      cents: 1000,
      channel: "Card (Demo)",
    }).ok,
    false,
  );
  assert.ok(publishQuote(a102.id, 0, rows(a102, [8900, 3100])).ok);
  assert.equal(
    recordPayment({
      orderId: a102.id,
      quoteVersion: 1,
      operationId: createPaymentOperationId(),
      cents: 5000,
      channel: "Card (Demo)",
    }).ok,
    false,
  );
  await switchDemoRole("customer");
  assert.ok(acceptQuote(a102.id, 1).ok);
  await switchDemoRole("support");
  assert.equal(
    recordPayment({
      orderId: a102.id,
      quoteVersion: 1,
      operationId: createPaymentOperationId(),
      cents: 5000,
      channel: "Card (Demo)",
    }).ok,
    true,
  );

  // Exempt / zero-price order rejects payment
  await resetAllDemoData();
  const zeroOrder = await fixture([90]);
  await switchDemoRole("admin");
  assert.ok(publishQuote(zeroOrder.id, 0, rows(zeroOrder, [0]), "Promo").ok);
  assert.ok(approveZero(zeroOrder.id, 1, "Approved").ok);
  await switchDemoRole("customer");
  assert.ok(acceptQuote(zeroOrder.id, 1).ok);
  await switchDemoRole("support");
  assert.equal(
    recordPayment({
      orderId: zeroOrder.id,
      quoteVersion: 1,
      operationId: createPaymentOperationId(),
      cents: 100,
      channel: "Card (Demo)",
    }).ok,
    false,
  );

  // Legacy unverified order (B408) & completed order (C915) reject new receipts
  const b408 = loadDemoDb().orders.find((o) => o.order_no === "SP-20261222-B408");
  const c915 = loadDemoDb().orders.find((o) => o.order_no === "SP-20261218-C915");
  for (const blocked of [b408, c915]) {
    assert.equal(
      recordPayment({
        orderId: blocked.id,
        quoteVersion: 0,
        operationId: createPaymentOperationId(),
        cents: 1000,
        channel: "Card (Demo)",
      }).ok,
      false,
    );
  }

  // Unauthorized roles (customer, guest, booster/coach) cannot record payments
  await resetAllDemoData();
  const cleanOrder = await fixture([100]);
  await switchDemoRole("customer");
  assert.equal(
    recordPayment({
      orderId: cleanOrder.id,
      quoteVersion: 0,
      operationId: createPaymentOperationId(),
      cents: 1000,
      channel: "Card (Demo)",
    }).ok,
    false,
  );
  await switchDemoRole("guest");
  assert.equal(
    recordPayment({
      orderId: cleanOrder.id,
      quoteVersion: 0,
      operationId: createPaymentOperationId(),
      cents: 1000,
      channel: "Card (Demo)",
    }).ok,
    false,
  );
  const dbWithCoach = loadDemoDb();
  dbWithCoach.activeUserId = "demo-coach-004";
  assert.ok(saveDemoDb(dbWithCoach));
  assert.equal(
    recordPayment({
      orderId: cleanOrder.id,
      quoteVersion: 0,
      operationId: createPaymentOperationId(),
      cents: 1000,
      channel: "Card (Demo)",
    }).ok,
    false,
  );
});

test("3B P07 blocks manual Paid, locks pricing & cancellation after partial payment, and strips internal payment fields from customers", async () => {
  const { canSetStatus, fetchMyOrders } = await import("../../src/lib/ordersApi.ts");
  const order = await fixture([150]);

  // Direct manual Paid transition is blocked
  assert.equal(canSetStatus((await fetchOrderById(order.id)).order, "paid"), false);
  assert.equal((await updateOrderByStaff(order.id, { status: "paid" })).ok, false);

  // Record partial payment with internal reference & note
  const opId = "op-secret-777";
  const rec = recordPayment({
    orderId: order.id,
    quoteVersion: 0,
    operationId: opId,
    cents: 5000,
    channel: "Bank Transfer (Demo)",
    reference: "EXT-REF-SECRET-888",
    note: "Internal reconciliation note XYZ",
  });
  assert.equal(rec.ok, true);

  // After partial payment: cannot re-quote, cannot start (3D exception not added yet), cannot direct-cancel
  assert.equal(publishQuote(order.id, 0, rows(order, [14000])).ok, false);
  assert.equal(canSetStatus(rec.order, "in_progress"), false);
  assert.equal(canSetStatus(rec.order, "cancelled"), false);
  assert.equal(
    (await updateOrderByStaff(order.id, { status: "cancelled", reason: "Bypass cancel" })).ok,
    false,
  );

  // Staff view includes internal payment fields
  const staffView = (await fetchOrderById(order.id)).order;
  assert.equal(staffView.payments[0].reference, "EXT-REF-SECRET-888");
  assert.equal(staffView.payments[0].note, "Internal reconciliation note XYZ");
  assert.equal(staffView.payments[0].operationId, opId);
  assert.equal(staffView.payments[0].actor.role, "support");

  // Customer list & detail hide reference, note, operationId, and staff actor identity
  await switchDemoRole("customer");
  const customerDetail = (await fetchOrderById(order.id)).order;
  const customerList = (await fetchMyOrders(order.user_id)).orders.find((o) => o.id === order.id);
  for (const view of [customerDetail, customerList]) {
    assert.equal(view.paidCents, 5000);
    assert.equal(view.remainingCents, 10000);
    assert.equal(view.payment, "partial");
    assert.equal(view.payments.length, 1);
    assert.equal(view.payments[0].cents, 5000);
    assert.equal(view.payments[0].channel, "Bank Transfer (Demo)");
    const serialized = JSON.stringify(view);
    assert.equal(serialized.includes("EXT-REF-SECRET-888"), false);
    assert.equal(serialized.includes("Internal reconciliation note XYZ"), false);
    assert.equal(serialized.includes(opId), false);
    assert.equal(serialized.includes("Maya"), false);
    assert.equal(serialized.includes("demo-support-002"), false);
  }
});

test("3B P08 storage quota failure and stale-tab conflicts leave no orphan lock, receipt, or audit", async (t) => {
  const order = await fixture([150]);
  const beforeRaw = data.get(DEMO_DB_KEY);
  const beforeAudit = loadDemoDb().audit.length;

  // 1) Storage quota error during recordPayment leaves storage & in-memory reloads clean
  const failWrite = t.mock.method(window.localStorage, "setItem", () => {
    throw Error("quota");
  });
  const failed = recordPayment({
    orderId: order.id,
    quoteVersion: 0,
    operationId: "op-quota-1",
    cents: 5000,
    channel: "Card (Demo)",
  });
  failWrite.mock.restore();
  assert.equal(failed.ok, false);
  assert.match(failed.error, /save/i);
  assert.equal(data.get(DEMO_DB_KEY), beforeRaw);
  const afterFailDb = loadDemoDb();
  assert.equal(afterFailDb.audit.length, beforeAudit);
  const afterFailTrade = afterFailDb.trades.find((tr) => tr.orderId === order.id);
  assert.equal(afterFailTrade.lock, undefined);
  assert.deepEqual(afterFailTrade.payments, []);

  // Retry with same operationId after storage recovers succeeds
  const recovered = recordPayment({
    orderId: order.id,
    quoteVersion: 0,
    operationId: "op-quota-1",
    cents: 5000,
    channel: "Card (Demo)",
  });
  assert.equal(recovered.ok, true);

  // 2) Stale-tab conflict (another tab modifies storage) blocks both new payment and replay
  const syncedRaw = data.get(DEMO_DB_KEY);
  const anotherTabSnapshot = JSON.parse(syncedRaw);
  anotherTabSnapshot.simulatePriceChange = !anotherTabSnapshot.simulatePriceChange;
  const externalRaw = JSON.stringify(anotherTabSnapshot);
  try {
    data.set(DEMO_DB_KEY, externalRaw);

    const staleNew = recordPayment({
      orderId: order.id,
      quoteVersion: 0,
      operationId: "op-stale-new",
      cents: 2000,
      channel: "Card (Demo)",
    });
    assert.equal(staleNew.ok, false);
    assert.match(staleNew.error, /another tab|Reload/i);
    assert.equal(data.get(DEMO_DB_KEY), externalRaw);

    const staleReplay = recordPayment({
      orderId: order.id,
      quoteVersion: 0,
      operationId: "op-quota-1",
      cents: 5000,
      channel: "Card (Demo)",
    });
    assert.equal(staleReplay.ok, false);
    assert.match(staleReplay.error, /another tab|Reload/i);
    assert.equal(data.get(DEMO_DB_KEY), externalRaw);
  } finally {
    data.set(DEMO_DB_KEY, syncedRaw);
  }
});

test("3B P10 rejects tampered v4 payment ledgers (missing audit, missing/bypassed lock, duplicates, cross-order, overpayment, premature reversal) while preserving raw storage", async () => {
  const order = await fixture([150]);
  const rec = recordPayment({
    orderId: order.id,
    quoteVersion: 0,
    operationId: "op-valid-1",
    cents: 5000,
    channel: "Bank Transfer (Demo)",
    reference: "REF-100",
  });
  assert.equal(rec.ok, true);
  const validDb = loadDemoDb();
  const cases = [];

  // 1) Missing payment.recorded audit
  const noAudit = structuredClone(validDb);
  noAudit.audit = noAudit.audit.filter((e) => e.action !== "payment.recorded");
  cases.push(["missing-audit", noAudit]);

  // 2) Missing lock on order with receipt
  const noLock = structuredClone(validDb);
  delete noLock.trades[0].lock;
  cases.push(["missing-lock", noLock]);

  // 3) Receipt lock pointing to wrong receiptId
  const wrongLockId = structuredClone(validDb);
  wrongLockId.trades[0].lock.receiptId = "non-existent-receipt";
  cases.push(["wrong-lock-receipt-id", wrongLockId]);

  // 4) Duplicate operationId within same order
  const dupOp = structuredClone(validDb);
  const secondReceipt = structuredClone(dupOp.trades[0].payments[0]);
  secondReceipt.id = "dup-op-receipt-2";
  delete secondReceipt.reference;
  dupOp.trades[0].payments.push(secondReceipt);
  const secondAudit = structuredClone(dupOp.audit.find((e) => e.action === "payment.recorded"));
  secondAudit.id = "dup-op-audit-2";
  secondAudit.subjectId = secondReceipt.id;
  dupOp.audit.push(secondAudit);
  cases.push(["duplicate-operation-id", dupOp]);

  // 5) Overpayment (receipt exceeds subtotal)
  const overpaid = structuredClone(validDb);
  overpaid.trades[0].payments[0].cents = 20000;
  overpaid.audit.find((e) => e.action === "payment.recorded").after.cents = 20000;
  cases.push(["overpayment", overpaid]);

  // 6) Cross-order receipt orderId mismatch
  const crossOrder = structuredClone(validDb);
  crossOrder.trades[0].payments[0].orderId = crossOrder.orders[1].id;
  cases.push(["cross-order-receipt", crossOrder]);

  // 7) Bypassed customer confirmation (price increased to $180, forged lock.via="receipt")
  await resetAllDemoData();
  const hiked = await fixture([150]);
  assert.ok(publishQuote(hiked.id, 0, rows(hiked, [18000])).ok);
  const forgedBypass = loadDemoDb();
  const forgedReceipt = {
    id: "forged-rcpt-1",
    at: "2026-12-28T01:00:00.000Z",
    actor: { id: "demo-support-002", name: "Maya (Demo Support)", role: "support" },
    kind: "receipt",
    orderId: hiked.id,
    quoteVersion: 1,
    operationId: "op-forged-bypass",
    cents: 5000,
    channel: "Card (Demo)",
    receivedAt: "2026-12-28T01:00:00.000Z",
  };
  forgedBypass.trades[0].payments.push(forgedReceipt);
  forgedBypass.trades[0].lock = {
    id: "forged-lock-1",
    at: "2026-12-28T01:00:00.000Z",
    actor: { id: "demo-support-002", name: "Maya (Demo Support)", role: "support" },
    version: 1,
    via: "receipt",
    receiptId: forgedReceipt.id,
  };
  forgedBypass.audit.push({
    id: "forged-audit-1",
    at: "2026-12-28T01:00:00.000Z",
    actor: { id: "demo-support-002", name: "Maya (Demo Support)", role: "support" },
    action: "payment.recorded",
    orderId: hiked.id,
    subjectId: forgedReceipt.id,
    before: { status: "pending" },
    after: {
      operationId: forgedReceipt.operationId,
      cents: forgedReceipt.cents,
      quoteVersion: 1,
      channel: forgedReceipt.channel,
    },
    reason: "",
    internalNote: "",
  });
  cases.push(["bypassed-customer-confirm", forgedBypass]);

  // 8) Reversal missing its matching payment.reversed audit is rejected
  const unauditedRev = structuredClone(validDb);
  unauditedRev.trades[0].payments.push({
    id: "rev-no-audit",
    at: "2026-12-28T02:00:00.000Z",
    actor: { id: "demo-admin-001", name: "Alex (Demo Admin)", role: "admin" },
    kind: "reversal",
    orderId: order.id,
    quoteVersion: 0,
    operationId: "op-rev-no-audit",
    cents: 5000,
    reverses: unauditedRev.trades[0].payments[0].id,
    reason: "Test",
  });
  cases.push(["reversal-without-audit", unauditedRev]);

  const original = data.get(DEMO_DB_KEY);
  try {
    for (const [label, badState] of cases) {
      const raw = JSON.stringify(badState);
      data.set(DEMO_DB_KEY, raw);
      const probe = await import(`../../src/lib/demoDb.ts?3b-p10-${label}`);
      assert.equal(probe.saveDemoDb(probe.loadDemoDb()), false, `Expected ${label} to be rejected`);
      assert.match(probe.$storageNotice.get(), /Invalid/, `Expected Invalid notice for ${label}`);
      assert.equal(data.get(DEMO_DB_KEY), raw, `Expected raw snapshot preserved for ${label}`);
    }
  } finally {
    data.set(DEMO_DB_KEY, original);
  }
});

test("3C P02 full reversal resets balance to zero without unlocking or enabling direct cancel, and re-recording links reversed reference", async () => {
  const { canSetStatus } = await import("../../src/lib/ordersApi.ts");
  const order = await fixture([150]);

  // 1) Support mistakenly records $80 instead of $50 with external reference TX-80
  const wrong = recordPayment({
    orderId: order.id,
    quoteVersion: 0,
    operationId: createPaymentOperationId(),
    cents: 8000,
    channel: "Card (Demo)",
    reference: "TX-80",
  });
  assert.equal(wrong.ok, true);
  assert.equal(wrong.order.paidCents, 8000);
  assert.equal(wrong.order.remainingCents, 7000);
  assert.equal(wrong.order.quote.locked, true);

  // 2) Admin reverses the full $80 receipt; idempotent replay returns same reversal
  await switchDemoRole("admin");
  const revOp = createPaymentOperationId();
  const rev = reversePayment({
    orderId: order.id,
    receiptId: wrong.receipt.id,
    operationId: revOp,
    reason: "Wrong amount entered ($80 instead of $50)",
  });
  assert.equal(rev.ok, true);
  assert.equal(rev.replayed, false);
  assert.equal(rev.reversal.cents, 8000);
  assert.equal(rev.reversal.reverses, wrong.receipt.id);
  assert.equal(rev.order.paidCents, 0);
  assert.equal(rev.order.remainingCents, 15000);
  assert.equal(rev.order.payment, "unpaid");
  assert.equal(rev.order.status, "pending");
  // Lock persists even after balance returns to zero; re-quoting and legacy direct cancel stay blocked
  assert.equal(rev.order.quote.locked, true);
  assert.equal(publishQuote(order.id, 0, rows(order, [14000])).ok, false);
  assert.equal(canSetStatus(rev.order, "cancelled"), false);
  assert.equal(
    (await updateOrderByStaff(order.id, { status: "cancelled", reason: "Try cancel at 0" })).ok,
    false,
  );

  const auditCountAfterRev = loadDemoDb().audit.length;
  const revReplay = reversePayment({
    orderId: order.id,
    receiptId: wrong.receipt.id,
    operationId: revOp,
    reason: "Wrong amount entered ($80 instead of $50)",
  });
  assert.equal(revReplay.ok, true);
  assert.equal(revReplay.replayed, true);
  assert.equal(revReplay.reversal.id, rev.reversal.id);
  assert.equal(loadDemoDb().audit.length, auditCountAfterRev);

  // 3) Re-recording with same reference TX-80 requires linking correctsReceiptId
  await switchDemoRole("support");
  const unlinkedReuse = recordPayment({
    orderId: order.id,
    quoteVersion: 0,
    operationId: createPaymentOperationId(),
    cents: 5000,
    channel: "Card (Demo)",
    reference: "TX-80",
  });
  assert.equal(unlinkedReuse.ok, false);

  const corrected = recordPayment({
    orderId: order.id,
    quoteVersion: 0,
    operationId: createPaymentOperationId(),
    cents: 5000,
    channel: "Card (Demo)",
    reference: "TX-80",
    correctsReceiptId: wrong.receipt.id,
  });
  assert.equal(corrected.ok, true);
  assert.equal(corrected.receipt.correctsReceiptId, wrong.receipt.id);
  assert.equal(corrected.order.paidCents, 5000);
  assert.equal(corrected.order.remainingCents, 10000);
  assert.equal(corrected.order.payment, "partial");
  assert.equal(corrected.order.payments.length, 3);

  // Reloading fresh module accepts full 3-entry ledger (receipt -> reversal -> corrected receipt)
  const reloadedMod = await import("../../src/lib/demoDb.ts?3c-p02-reload");
  const reloaded = reloadedMod.loadDemoDb();
  assert.equal(reloadedMod.$storageNotice.get(), "");
  assert.equal(reloaded.trades.find((t) => t.orderId === order.id).payments.length, 3);
});

test("3C P05 Support correction requests block start without moving money, Admin can reject or auto-resolve via direct reversal, and duplicates/cross-order/post-start reversals are blocked", async () => {
  const { canSetStatus } = await import("../../src/lib/ordersApi.ts");
  const order = await fixture([150]);

  // Pay $50 + $100 -> paid
  const r1 = recordPayment({
    orderId: order.id,
    quoteVersion: 0,
    operationId: createPaymentOperationId(),
    cents: 5000,
    channel: "Bank Transfer (Demo)",
  });
  const r2 = recordPayment({
    orderId: order.id,
    quoteVersion: 0,
    operationId: createPaymentOperationId(),
    cents: 10000,
    channel: "Bank Transfer (Demo)",
  });
  assert.equal(r1.ok && r2.ok, true);
  assert.equal(r2.order.status, "paid");

  // Support cannot directly reverse
  assert.equal(
    reversePayment({
      orderId: order.id,
      receiptId: r2.receipt.id,
      operationId: createPaymentOperationId(),
      reason: "Support try reverse",
    }).ok,
    false,
  );

  // Support submits a correction request for r2 (blank reason rejected; valid reason succeeds without altering balance)
  assert.equal(
    requestPaymentCorrection({
      orderId: order.id,
      receiptId: r2.receipt.id,
      operationId: createPaymentOperationId(),
      reason: "   ",
    }).ok,
    false,
  );

  const reqOp1 = createPaymentOperationId();
  const req1 = requestPaymentCorrection({
    orderId: order.id,
    receiptId: r2.receipt.id,
    operationId: reqOp1,
    reason: "Belongs to another order SP-OTHER",
  });
  assert.equal(req1.ok, true);
  assert.equal(req1.replayed, false);
  assert.equal(req1.order.paidCents, 15000);
  assert.equal(req1.order.status, "paid");
  assert.equal(req1.order.hasPendingCorrection, true);

  // Replay of same request operationId succeeds; second open request on same receipt is rejected
  const req1Replay = requestPaymentCorrection({
    orderId: order.id,
    receiptId: r2.receipt.id,
    operationId: reqOp1,
    reason: "Belongs to another order SP-OTHER",
  });
  assert.equal(req1Replay.ok, true);
  assert.equal(req1Replay.replayed, true);
  assert.equal(req1Replay.request.id, req1.request.id);

  assert.equal(
    requestPaymentCorrection({
      orderId: order.id,
      receiptId: r2.receipt.id,
      operationId: createPaymentOperationId(),
      reason: "Duplicate pending request",
    }).ok,
    false,
  );

  // Pending correction blocks starting fulfillment
  assert.equal(canSetStatus(req1.order, "in_progress"), false);
  assert.equal((await updateOrderByStaff(order.id, { status: "in_progress" })).ok, false);

  // Support cannot reject correction requests
  assert.equal(
    rejectPaymentCorrection({
      orderId: order.id,
      requestId: req1.request.id,
      operationId: createPaymentOperationId(),
      reason: "Support reject attempt",
    }).ok,
    false,
  );

  // Customer view hides internal correction request text, actor identity, and request array
  await switchDemoRole("customer");
  const custView = (await fetchOrderById(order.id)).order;
  assert.equal(custView.paymentCorrections, undefined);
  assert.equal(JSON.stringify(custView).includes("SP-OTHER"), false);
  assert.equal(JSON.stringify(custView).includes("Maya"), false);

  // Admin rejects req1 -> original request text stays intact, decision appended, replay works
  await switchDemoRole("admin");
  const rejOp = createPaymentOperationId();
  const rej = rejectPaymentCorrection({
    orderId: order.id,
    requestId: req1.request.id,
    operationId: rejOp,
    reason: "Verified bank statement matches this order",
  });
  assert.equal(rej.ok, true);
  assert.equal(rej.replayed, false);
  assert.equal(rej.request.reason, "Belongs to another order SP-OTHER");
  assert.equal(rej.request.resolution.decision, "rejected");
  assert.equal(rej.order.hasPendingCorrection, false);
  assert.equal(rej.order.paidCents, 15000);

  const rejReplay = rejectPaymentCorrection({
    orderId: order.id,
    requestId: req1.request.id,
    operationId: rejOp,
    reason: "Verified bank statement matches this order",
  });
  assert.equal(rejReplay.ok, true);
  assert.equal(rejReplay.replayed, true);

  // Support submits a second request for r2; Admin directly reverses r2 -> auto-resolves open request & drops status paid -> pending
  await switchDemoRole("support");
  const req2 = requestPaymentCorrection({
    orderId: order.id,
    receiptId: r2.receipt.id,
    operationId: createPaymentOperationId(),
    reason: "Confirmed misattributed transfer",
  });
  assert.equal(req2.ok, true);

  await switchDemoRole("admin");
  const directRev = reversePayment({
    orderId: order.id,
    receiptId: r2.receipt.id,
    operationId: createPaymentOperationId(),
    reason: "Confirmed misattributed — reversing full $100",
  });
  assert.equal(directRev.ok, true);
  assert.equal(directRev.reversal.requestId, req2.request.id);
  assert.equal(directRev.order.status, "pending");
  assert.equal(directRev.order.payment, "partial");
  assert.equal(directRev.order.paidCents, 5000);
  assert.equal(directRev.order.remainingCents, 10000);
  assert.equal(directRev.order.hasPendingCorrection, false);
  const resolvedReq2 = directRev.order.paymentCorrections.find((c) => c.id === req2.request.id);
  assert.equal(resolvedReq2.resolution.decision, "approved");
  assert.equal(resolvedReq2.resolution.reversalId, directRev.reversal.id);

  // Customer view after reversal sees public reversal amount/kind without internal reason/requestId/actor
  await switchDemoRole("customer");
  const custAfterRev = (await fetchOrderById(order.id)).order;
  assert.equal(custAfterRev.paidCents, 5000);
  assert.equal(
    custAfterRev.payments.some((p) => p.kind === "reversal" && p.cents === 10000),
    true,
  );
  assert.equal(JSON.stringify(custAfterRev).includes("misattributed"), false);
  assert.equal(JSON.stringify(custAfterRev).includes(req2.request.id), false);
  assert.equal(JSON.stringify(custAfterRev).includes("Alex"), false);

  // Blocked reversals: duplicate reversal, reversing a reversal, cross-order reversal
  await switchDemoRole("admin");
  assert.equal(
    reversePayment({
      orderId: order.id,
      receiptId: r2.receipt.id,
      operationId: createPaymentOperationId(),
      reason: "Double reverse attempt",
    }).ok,
    false,
  );
  assert.equal(
    reversePayment({
      orderId: order.id,
      receiptId: directRev.reversal.id,
      operationId: createPaymentOperationId(),
      reason: "Reverse a reversal attempt",
    }).ok,
    false,
  );

  // Cross-order reversal attempt
  await switchDemoRole("customer");
  const otherRes = await createOrderFromCart($cart.get(), form);
  assert.equal(otherRes.ok, true);
  await switchDemoRole("admin");
  assert.equal(
    reversePayment({
      orderId: otherRes.order.id,
      receiptId: r1.receipt.id,
      operationId: createPaymentOperationId(),
      reason: "Cross-order reverse attempt",
    }).ok,
    false,
  );

  // Pay remaining $100, start fulfillment -> post-start correction request & reversal are both rejected
  assert.equal(
    recordPayment({
      orderId: order.id,
      quoteVersion: 0,
      operationId: createPaymentOperationId(),
      cents: 10000,
      channel: "Card (Demo)",
    }).ok,
    true,
  );
  assert.equal((await updateOrderByStaff(order.id, { status: "in_progress" })).ok, true);
  assert.equal(
    requestPaymentCorrection({
      orderId: order.id,
      receiptId: r1.receipt.id,
      operationId: createPaymentOperationId(),
      reason: "Post-start request attempt",
    }).ok,
    false,
  );
  assert.equal(
    reversePayment({
      orderId: order.id,
      receiptId: r1.receipt.id,
      operationId: createPaymentOperationId(),
      reason: "Post-start reversal attempt",
    }).ok,
    false,
  );
});

test("3C P08/P10 handles reversal quota failures cleanly and rejects tampered v4 reversals or corrections while preserving raw storage", async (t) => {
  const order = await fixture([150]);
  const r1 = recordPayment({
    orderId: order.id,
    quoteVersion: 0,
    operationId: createPaymentOperationId(),
    cents: 5000,
    channel: "Card (Demo)",
    reference: "CARD-3C-1",
  });
  assert.equal(r1.ok, true);

  // Quota error during reversal leaves storage & balance intact
  await switchDemoRole("admin");
  const rawBeforeQuota = data.get(DEMO_DB_KEY);
  const failWrite = t.mock.method(window.localStorage, "setItem", () => {
    throw Error("quota");
  });
  const failedRev = reversePayment({
    orderId: order.id,
    receiptId: r1.receipt.id,
    operationId: "op-rev-quota",
    reason: "Quota test",
  });
  failWrite.mock.restore();
  assert.equal(failedRev.ok, false);
  assert.equal(data.get(DEMO_DB_KEY), rawBeforeQuota);
  assert.equal((await fetchOrderById(order.id)).order.paidCents, 5000);

  // Now perform a valid request + reversal to produce a valid base snapshot for tampering checks
  const req = requestPaymentCorrection({
    orderId: order.id,
    receiptId: r1.receipt.id,
    operationId: "op-req-base",
    reason: "Base request",
  });
  assert.equal(req.ok, true);
  const rev = reversePayment({
    orderId: order.id,
    receiptId: r1.receipt.id,
    operationId: "op-rev-base",
    reason: "Base reversal",
    requestId: req.request.id,
  });
  assert.equal(rev.ok, true);

  const validDb = loadDemoDb();
  const cases = [];

  // 1) Support actor forged on a reversal
  const supportRev = structuredClone(validDb);
  supportRev.trades[0].payments[1].actor.role = "support";
  cases.push(["support-reversal", supportRev]);

  // 2) Partial reversal (cents != original receipt cents)
  const partialRev = structuredClone(validDb);
  partialRev.trades[0].payments[1].cents = 2000;
  partialRev.audit.find((e) => e.action === "payment.reversed").after.cents = 2000;
  cases.push(["partial-reversal", partialRev]);

  // 3) Duplicate reversal targeting same receipt
  const dupRev = structuredClone(validDb);
  const secondRev = structuredClone(dupRev.trades[0].payments[1]);
  secondRev.id = "rev-dup-2";
  secondRev.operationId = "op-rev-dup-2";
  delete secondRev.requestId;
  dupRev.trades[0].payments.push(secondRev);
  const secondRevAudit = structuredClone(dupRev.audit.find((e) => e.action === "payment.reversed"));
  secondRevAudit.id = "audit-rev-dup-2";
  secondRevAudit.subjectId = secondRev.id;
  secondRevAudit.after.operationId = secondRev.operationId;
  dupRev.audit.push(secondRevAudit);
  cases.push(["duplicate-reversal", dupRev]);

  // 4) Open pending correction left on an already reversed receipt
  const staleOpenReq = structuredClone(validDb);
  delete staleOpenReq.trades[0].paymentCorrections[0].resolution;
  delete staleOpenReq.trades[0].payments[1].requestId;
  cases.push(["open-request-on-reversed", staleOpenReq]);

  // 5) Reversal citing a non-existent requestId
  const badReqRef = structuredClone(validDb);
  badReqRef.trades[0].payments[1].requestId = "missing-req-id";
  cases.push(["missing-request-link", badReqRef]);

  // 6) correctsReceiptId pointing to an active (unreversed) receipt
  await resetAllDemoData();
  const o2 = await fixture([150]);
  const activeR1 = recordPayment({
    orderId: o2.id,
    quoteVersion: 0,
    operationId: "op-active-1",
    cents: 5000,
    channel: "Card (Demo)",
  });
  const activeR2 = recordPayment({
    orderId: o2.id,
    quoteVersion: 0,
    operationId: "op-active-2",
    cents: 5000,
    channel: "Card (Demo)",
  });
  assert.equal(activeR1.ok && activeR2.ok, true);
  const badCorrectsLink = loadDemoDb();
  badCorrectsLink.trades[0].payments[1].correctsReceiptId = activeR1.receipt.id;
  cases.push(["corrects-unreversed-receipt", badCorrectsLink]);

  const original = data.get(DEMO_DB_KEY);
  try {
    for (const [label, badState] of cases) {
      const raw = JSON.stringify(badState);
      data.set(DEMO_DB_KEY, raw);
      const probe = await import(`../../src/lib/demoDb.ts?3c-p10-${label}`);
      assert.equal(probe.saveDemoDb(probe.loadDemoDb()), false, `Expected ${label} to be rejected`);
      assert.match(probe.$storageNotice.get(), /Invalid/, `Expected Invalid notice for ${label}`);
      assert.equal(data.get(DEMO_DB_KEY), raw, `Expected raw snapshot preserved for ${label}`);
    }
  } finally {
    data.set(DEMO_DB_KEY, original);
  }
});

test("3D P09 Admin exception start on partial payment keeps balance & lock, blocks post-start reversal and unpaid completion (Option A), then allows completion once paid in full", async () => {
  const { canSetStatus } = await import("../../src/lib/ordersApi.ts");
  const order = await fixture([150]);

  // Zero-paid order cannot use exception start
  await switchDemoRole("admin");
  assert.equal(
    startOrderWithException({
      orderId: order.id,
      quoteVersion: 0,
      operationId: createPaymentOperationId(),
      reason: "Try before any payment",
    }).ok,
    false,
  );

  // Legacy unverified order (B408) cannot use exception start
  const b408 = loadDemoDb().orders.find((o) => o.order_no === "SP-20261222-B408");
  assert.equal(
    startOrderWithException({
      orderId: b408.id,
      quoteVersion: 0,
      operationId: createPaymentOperationId(),
      reason: "Try on legacy unverified",
    }).ok,
    false,
  );

  // Record $50 partial payment ($100 remaining)
  await switchDemoRole("support");
  const first = recordPayment({
    orderId: order.id,
    quoteVersion: 0,
    operationId: createPaymentOperationId(),
    cents: 5000,
    channel: "Bank Transfer (Demo)",
  });
  assert.equal(first.ok, true);

  // Support cannot approve exception start
  assert.equal(
    startOrderWithException({
      orderId: order.id,
      quoteVersion: 0,
      operationId: createPaymentOperationId(),
      reason: "Support attempt",
    }).ok,
    false,
  );

  // Pending correction blocks Admin exception start until resolved
  const pendingReq = requestPaymentCorrection({
    orderId: order.id,
    receiptId: first.receipt.id,
    operationId: createPaymentOperationId(),
    reason: "Check bank slip first",
  });
  assert.equal(pendingReq.ok, true);

  await switchDemoRole("admin");
  assert.equal(
    startOrderWithException({
      orderId: order.id,
      quoteVersion: 0,
      operationId: createPaymentOperationId(),
      reason: "VIP start while correction open",
    }).ok,
    false,
  );

  // Reject correction so exception start is unblocked
  assert.equal(
    rejectPaymentCorrection({
      orderId: order.id,
      requestId: pendingReq.request.id,
      operationId: createPaymentOperationId(),
      reason: "Bank slip confirmed",
    }).ok,
    true,
  );

  // Blank reason rejected
  assert.equal(
    startOrderWithException({
      orderId: order.id,
      quoteVersion: 0,
      operationId: createPaymentOperationId(),
      reason: "   ",
    }).ok,
    false,
  );

  // Valid Admin exception start succeeds, retains partial payment, $100 remaining, and original lock
  const exOp = createPaymentOperationId();
  const started = startOrderWithException({
    orderId: order.id,
    quoteVersion: 0,
    operationId: exOp,
    reason: "Approved milestone kickoff for returning player",
  });
  assert.equal(started.ok, true);
  assert.equal(started.replayed, false);
  assert.equal(started.order.status, "in_progress");
  assert.equal(started.order.fulfillment, "in_progress");
  assert.equal(started.order.payment, "partial");
  assert.equal(started.order.paidCents, 5000);
  assert.equal(started.order.remainingCents, 10000);
  assert.equal(started.order.quote.locked, true);
  assert.equal(
    started.order.exceptionStart.reason,
    "Approved milestone kickoff for returning player",
  );

  // Idempotent replay of exception start
  const auditCountAfterStart = loadDemoDb().audit.length;
  const exReplay = startOrderWithException({
    orderId: order.id,
    quoteVersion: 0,
    operationId: exOp,
    reason: "Approved milestone kickoff for returning player",
  });
  assert.equal(exReplay.ok, true);
  assert.equal(exReplay.replayed, true);
  assert.equal(loadDemoDb().audit.length, auditCountAfterStart);

  // Customer view hides internal exceptionStart reason & admin actor
  await switchDemoRole("customer");
  const custInProgress = (await fetchOrderById(order.id)).order;
  assert.equal(custInProgress.exceptionStart, undefined);
  assert.equal(JSON.stringify(custInProgress).includes("milestone kickoff"), false);
  assert.equal(JSON.stringify(custInProgress).includes("Alex"), false);

  // Post-start reversal & correction requests are both rejected; Option A blocks Completed while balance remains
  await switchDemoRole("admin");
  assert.equal(
    reversePayment({
      orderId: order.id,
      receiptId: first.receipt.id,
      operationId: createPaymentOperationId(),
      reason: "Try post-start reversal",
    }).ok,
    false,
  );
  assert.equal(canSetStatus(started.order, "completed"), false);
  assert.equal((await updateOrderByStaff(order.id, { status: "completed" })).ok, false);

  // Collect remaining $100 -> payment becomes "paid", fulfillment stays "in_progress" (no auto-complete)
  const finalPay = recordPayment({
    orderId: order.id,
    quoteVersion: 0,
    operationId: createPaymentOperationId(),
    cents: 10000,
    channel: "Card (Demo)",
  });
  assert.equal(finalPay.ok, true);
  assert.equal(finalPay.order.payment, "paid");
  assert.equal(finalPay.order.paidCents, 15000);
  assert.equal(finalPay.order.remainingCents, 0);
  assert.equal(finalPay.order.status, "in_progress");
  assert.equal(finalPay.order.fulfillment, "in_progress");

  // Now that balance is paid in full, marking Completed succeeds
  assert.equal(canSetStatus(finalPay.order, "completed"), true);
  const completed = await updateOrderByStaff(order.id, { status: "completed" });
  assert.equal(completed.ok, true);
  assert.equal(completed.order.status, "completed");
  assert.equal(completed.order.payment, "paid");

  // Tamper checks: in_progress + partial without exceptionStart, missing exception audit, or completed + partial are rejected
  const validDb = loadDemoDb();
  const cases = [];

  const noExAudit = structuredClone(validDb);
  noExAudit.audit = noExAudit.audit.filter((e) => e.action !== "fulfillment.exception_started");
  cases.push(["missing-exception-audit", noExAudit]);

  const completedPartial = structuredClone(validDb);
  // Remove second payment so order appears completed while partial
  const secondPayId = completedPartial.trades[0].payments[1].id;
  completedPartial.trades[0].payments = completedPartial.trades[0].payments.slice(0, 1);
  completedPartial.audit = completedPartial.audit.filter((e) => e.subjectId !== secondPayId);
  cases.push(["completed-while-partial", completedPartial]);

  const inProgressNoException = structuredClone(completedPartial);
  inProgressNoException.orders[0].status = "in_progress";
  inProgressNoException.trades[0].fulfillment = "in_progress";
  delete inProgressNoException.trades[0].exceptionStart;
  inProgressNoException.audit = inProgressNoException.audit.filter(
    (e) => e.action !== "fulfillment.exception_started",
  );
  cases.push(["in-progress-partial-without-exception", inProgressNoException]);

  const original = data.get(DEMO_DB_KEY);
  try {
    for (const [label, badState] of cases) {
      const raw = JSON.stringify(badState);
      data.set(DEMO_DB_KEY, raw);
      const probe = await import(`../../src/lib/demoDb.ts?3d-p09-${label}`);
      assert.equal(probe.saveDemoDb(probe.loadDemoDb()), false, `Expected ${label} to be rejected`);
      assert.match(probe.$storageNotice.get(), /Invalid/, `Expected Invalid notice for ${label}`);
      assert.equal(data.get(DEMO_DB_KEY), raw, `Expected raw snapshot preserved for ${label}`);
    }
  } finally {
    data.set(DEMO_DB_KEY, original);
  }
});

test("3E customer public payment summary exposes safe balances and reversed markers while hiding internal fields across all order states", async () => {
  const { fetchMyOrders } = await import("../../src/lib/ordersApi.ts");
  const order = await fixture([150]);

  // 1) Support records $80 with internal reference & note, then submits a correction request
  const wrongOp = "op-3e-wrong-80";
  const wrong = recordPayment({
    orderId: order.id,
    quoteVersion: 0,
    operationId: wrongOp,
    cents: 8000,
    channel: "Card (Demo)",
    reference: "SECRET-REF-80",
    note: "Internal note 80",
  });
  assert.equal(wrong.ok, true);

  const reqOp = "op-3e-req-80";
  const req = requestPaymentCorrection({
    orderId: order.id,
    receiptId: wrong.receipt.id,
    operationId: reqOp,
    reason: "Internal check 80",
  });
  assert.equal(req.ok, true);
  assert.equal(req.order.hasPendingCorrection, true);

  // While correction request is pending: customer list & detail hide hasPendingCorrection and all internal data
  await switchDemoRole("customer");
  const custPendingDetail = (await fetchOrderById(order.id)).order;
  const custPendingList = (await fetchMyOrders(order.user_id)).orders.find(
    (o) => o.id === order.id,
  );
  for (const view of [custPendingDetail, custPendingList]) {
    assert.equal(view.hasPendingCorrection, false);
    assert.equal(view.paymentCorrections, undefined);
    assert.equal(view.paidCents, 8000);
    assert.equal(view.remainingCents, 7000);
    const json = JSON.stringify(view);
    for (const secret of [
      "SECRET-REF-80",
      "Internal note 80",
      "Internal check 80",
      wrongOp,
      reqOp,
      "Maya",
      "demo-support-002",
    ]) {
      assert.equal(json.includes(secret), false, `Customer view leaked ${secret}`);
    }
  }

  // 2) Admin reverses $80, Support re-records $50 linked to reversed receipt, Admin approves exception start
  await switchDemoRole("admin");
  const revOp = "op-3e-rev-80";
  const rev = reversePayment({
    orderId: order.id,
    receiptId: wrong.receipt.id,
    operationId: revOp,
    reason: "Admin reversal secret",
    requestId: req.request.id,
  });
  assert.equal(rev.ok, true);

  await switchDemoRole("support");
  const fixedOp = "op-3e-fixed-50";
  const fixed = recordPayment({
    orderId: order.id,
    quoteVersion: 0,
    operationId: fixedOp,
    cents: 5000,
    channel: "Card (Demo)",
    reference: "SECRET-REF-80",
    note: "Internal corrected note 50",
    correctsReceiptId: wrong.receipt.id,
  });
  assert.equal(fixed.ok, true);

  await switchDemoRole("admin");
  const exOp = "op-3e-ex-start";
  const started = startOrderWithException({
    orderId: order.id,
    quoteVersion: 0,
    operationId: exOp,
    reason: "Secret VIP kickoff",
  });
  assert.equal(started.ok, true);

  // Post-exception-start correction request is also rejected
  await switchDemoRole("support");
  assert.equal(
    requestPaymentCorrection({
      orderId: order.id,
      receiptId: fixed.receipt.id,
      operationId: createPaymentOperationId(),
      reason: "Post-exception-start attempt",
    }).ok,
    false,
  );

  // Customer list & detail see 3 public entries in append order (with reversed: true on first), safe balances, zero leaks
  await switchDemoRole("customer");
  const custDetail = (await fetchOrderById(order.id)).order;
  const custList = (await fetchMyOrders(order.user_id)).orders.find((o) => o.id === order.id);
  for (const view of [custDetail, custList]) {
    assert.equal(view.status, "in_progress");
    assert.equal(view.payment, "partial");
    assert.equal(view.paidCents, 5000);
    assert.equal(view.remainingCents, 10000);
    assert.equal(view.hasPendingCorrection, false);
    assert.equal(view.paymentCorrections, undefined);
    assert.equal(view.exceptionStart, undefined);
    assert.equal(view.payments.length, 3);
    assert.equal(view.payments[0].kind, "receipt");
    assert.equal(view.payments[0].cents, 8000);
    assert.equal(view.payments[0].reversed, true);
    assert.equal(view.payments[1].kind, "reversal");
    assert.equal(view.payments[1].cents, 8000);
    assert.equal(view.payments[2].kind, "receipt");
    assert.equal(view.payments[2].cents, 5000);
    assert.equal(view.payments[2].reversed, undefined);

    const json = JSON.stringify(view);
    for (const secret of [
      "SECRET-REF-80",
      "Internal note 80",
      "Internal check 80",
      "Admin reversal secret",
      "Internal corrected note 50",
      "Secret VIP kickoff",
      wrongOp,
      reqOp,
      revOp,
      fixedOp,
      exOp,
      "Maya",
      "Alex",
      "demo-support-002",
      "demo-admin-001",
    ]) {
      assert.equal(json.includes(secret), false, `Customer view leaked ${secret}`);
    }
  }

  // 3) Edge balances for customer: TBD, legacy unverified, cancelled unpaid, and exempt
  await resetAllDemoData();
  const a102 = (await fetchOrderById("demo-order-102")).order;
  assert.equal(a102.paidCents, 0);
  assert.equal(a102.remainingCents, null);

  const b408 = (await fetchOrderById("demo-order-408")).order;
  assert.equal(b408.payment, "unverified");
  assert.equal(b408.paidCents, null);
  assert.equal(b408.remainingCents, null);
  assert.equal(b408.migrationNote, undefined);

  const cancelledOrder = await fixture([90]);
  assert.equal(
    (
      await updateOrderByStaff(cancelledOrder.id, {
        status: "cancelled",
        reason: "No longer needed",
      })
    ).ok,
    true,
  );
  await switchDemoRole("customer");
  const custCancelled = (await fetchOrderById(cancelledOrder.id)).order;
  assert.equal(custCancelled.paidCents, 0);
  assert.equal(custCancelled.remainingCents, null);

  await resetAllDemoData();
  const zeroOrder = await fixture([90]);
  await switchDemoRole("admin");
  assert.ok(publishQuote(zeroOrder.id, 0, rows(zeroOrder, [0]), "Comp").ok);
  assert.ok(approveZero(zeroOrder.id, 1, "Approved comp").ok);
  await switchDemoRole("customer");
  assert.ok(acceptQuote(zeroOrder.id, 1).ok);
  const custExempt = (await fetchOrderById(zeroOrder.id)).order;
  assert.equal(custExempt.payment, "exempt");
  assert.equal(custExempt.paidCents, 0);
  assert.equal(custExempt.remainingCents, 0);
});
