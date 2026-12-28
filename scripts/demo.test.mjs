import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

// Load the storefront's TS modules with Node 24, without starting Astro.
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "@/data/products.json") {
      return {
        shortCircuit: true,
        url: new URL("../src/data/products.json", import.meta.url).href,
        importAttributes: { type: "json" },
      };
    }
    if (/^\.\/\w+$/.test(specifier)) return next(specifier + ".ts", context);
    return next(specifier, context);
  },
});

const { paymentFacts } = await import("../src/lib/trade.ts");
const { buildOrderView } = await import("../src/lib/orderView.ts");
const { countStaffQueues, matchesStaffQueue, summarizeLifecycleDimensions } = await import(
  "../src/lib/staffQueue.ts"
);

function paymentAt(db, index = 0) {
  const order = db.orders[index];
  return paymentFacts(
    order,
    db.trades.find((trade) => trade.orderId === order.id),
  ).payment;
}

function legacyLedger(db, version) {
  const old = structuredClone(db);
  old.version = version;
  for (const trade of old.trades) {
    const order = old.orders.find((item) => item.id === trade.orderId);
    const approved = trade.quotes.at(-1)?.approval;
    trade.payment = approved ? "exempt" : order.status === "pending" ? "unpaid" : "unverified";
    delete trade.paymentEvidence;
    delete trade.migratedStatus;
  }
  return old;
}

const data = new Map();
globalThis.window = {
  localStorage: {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    removeItem: (key) => data.delete(key),
  },
};
const { loadDemoDb, saveDemoDb, DEMO_DB_KEY, $storageNotice, demoIdentities } = await import(
  "../src/lib/demoDb.ts"
);
const { switchDemoRole, resetAllDemoData, loadExceptionScenarios } = await import(
  "../src/lib/authStore.ts"
);
const { $cart, addToCart } = await import("../src/lib/cartStore.ts");
const {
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
  updateUserRoleByAdmin,
} = await import("../src/lib/ordersApi.ts");
const form = {
  character_name: "Sam",
  server_region: "EU",
  discord_username: "sam",
  customer_note: "",
};
beforeEach(async () => {
  $storageNotice.set("");
  await resetAllDemoData();
});

test("guest cart merges exactly once", async () => {
  const [line] = $cart.get();
  await switchDemoRole("guest");
  await addToCart(line);
  await switchDemoRole("customer");
  await switchDemoRole("customer");
  assert.equal($cart.get()[0].quantity, 2);
});

test("missing role preserves admin, duplicate customers prefer Sam, reset restores Support", async () => {
  await switchDemoRole("admin");
  await updateUserRoleByAdmin(demoIdentities.support, "customer", "Coverage change");
  assert.equal(await switchDemoRole("support"), false);
  assert.equal(loadDemoDb().activeUserId, demoIdentities.admin);
  await switchDemoRole("customer");
  assert.equal(loadDemoDb().activeUserId, demoIdentities.customer);
  await resetAllDemoData();
  assert.equal(await switchDemoRole("support"), true);
});

test("a leading quote does not consume the simulated increase", async () => {
  const db = loadDemoDb();
  db.simulatePriceChange = true;
  saveDemoDb(db);
  const items = [db.orders[0].order_items[1], ...$cart.get()];
  const first = await createOrderFromCart(items, form);
  assert.deepEqual(first.changes, [{ index: 1, unit_price: 104, is_quote: false }]);
  assert.equal(loadDemoDb().orders.length, 3);
  items[1] = { ...items[1], unit_price: 104 };
  assert.equal((await createOrderFromCart(items, form)).ok, true);
  assert.equal(loadDemoDb().orders[0].subtotal, 104);
});

test("permissions, quote gate, invalid price and terminal states", async () => {
  const order = loadDemoDb().orders[0];
  const status = async (status) => (await updateOrderByStaff(order.id, { status })).ok;
  const quote = async (price) =>
    (await publishQuote(order.id, 0, rows(order, [8900, price * 100]))).ok;
  assert.equal(await quote(31), false);
  await switchDemoRole("support");
  assert.equal(await status("paid"), false);
  assert.equal(await quote(Infinity), false);
  assert.equal(await quote(31), true);
  const [event] = loadDemoDb().audit;
  assert.equal(event.before.lines[1].cents, null);
  assert.equal(event.after.lines[1].cents, 3100);
  assert.equal(
    (await (await import("../src/lib/ordersApi.ts")).fetchAudit(order.id)).events.length,
    1,
  );
  assert.equal(loadDemoDb().orders[0].subtotal, 120);
  assert.equal(await status("completed"), false);
  assert.equal(await status("paid"), false);
  await switchDemoRole("customer");
  assert.ok(acceptQuote(order.id, 1).ok);
  await switchDemoRole("support");
  assert.equal(await status("paid"), false);
  const paidRes = recordPayment({
    orderId: order.id,
    quoteVersion: 1,
    operationId: createPaymentOperationId(),
    cents: 12000,
    channel: "Card (Demo)",
  });
  assert.equal(paidRes.ok, true);
  assert.equal(paidRes.order.status, "paid");
  assert.equal(await quote(17), false);
  assert.equal(await status("in_progress"), true);
  assert.equal(await status("completed"), true);
  assert.equal(await status("cancelled"), false);
});

test("malformed nested data is recovered with a warning", () => {
  const db = loadDemoDb();
  db.orders[0].order_items = [null];
  saveDemoDb(db);
  assert.equal(loadDemoDb().orders[0].order_items.length, 2);
  assert.match($storageNotice.get(), /Invalid/);
});

test("failed persistence does not acknowledge an order or consume the cart", async (t) => {
  t.mock.method(window.localStorage, "setItem", () => {
    throw Error("quota");
  });
  assert.equal((await createOrderFromCart($cart.get(), form)).ok, false);
  assert.equal($cart.get().length, 1);
  assert.equal(loadDemoDb().orders.length, 3);
  assert.match($storageNotice.get(), /save/);
});

test("quote-only checkout skips the increase and cancellation locks the quote", async () => {
  const db = loadDemoDb();
  db.simulatePriceChange = true;
  saveDemoDb(db);
  const result = await createOrderFromCart([db.orders[0].order_items[1]], form);
  assert.equal(result.ok, true);
  const order = loadDemoDb().orders[0];
  assert.equal(loadDemoDb().audit[0].orderId, order.id);
  assert.equal(order.subtotal, 0);
  assert.equal(order.has_quote_items, true);
  await switchDemoRole("support");
  assert.equal(
    (await updateOrderByStaff(order.id, { status: "cancelled", reason: "Requested" })).ok,
    true,
  );
  assert.equal((await publishQuote(order.id, 0, rows(order, [3100]))).ok, false);
  assert.equal((await updateOrderByStaff(order.id, { status: "pending" })).ok, false);
});

test("failed role switch leaves both carts and the selected identity intact", async (t) => {
  const [line] = $cart.get();
  await switchDemoRole("guest");
  await addToCart(line);
  const before = data.get(DEMO_DB_KEY);
  const fail = t.mock.method(window.localStorage, "setItem", () => {
    throw Error("quota");
  });
  assert.equal(await switchDemoRole("customer"), false);
  assert.equal(data.get(DEMO_DB_KEY), before);
  assert.equal(loadDemoDb().activeUserId, null);
  assert.equal($cart.get()[0].quantity, 1);
  fail.mock.restore();
  assert.equal(await switchDemoRole("customer"), true);
  assert.equal($cart.get()[0].quantity, 2);
  assert.deepEqual(loadDemoDb().guestCart, []);
});

test("over-limit merge keeps the guest's full quantity instead of silently truncating it", async () => {
  const [line] = $cart.get();
  await switchDemoRole("guest");
  await addToCart({ ...line, quantity: 99 });
  assert.equal(await switchDemoRole("customer"), false);
  const db = loadDemoDb();
  assert.equal(db.guestCart[0].quantity, 99);
  assert.equal(db.carts[demoIdentities.customer][0].quantity, 1);
  assert.match($storageNotice.get(), /99/);
});

test("a stale page cannot submit, reset or overwrite newer data before the storage event", async () => {
  const original = data.get(DEMO_DB_KEY);
  const changed = JSON.stringify({ ...loadDemoDb(), activeUserId: demoIdentities.support });
  data.set(DEMO_DB_KEY, changed);
  try {
    const result = await createOrderFromCart($cart.get(), form);
    assert.equal(result.ok, false);
    assert.match(result.error, /another tab/);
    assert.equal(await resetAllDemoData(), false);
    assert.equal(data.get(DEMO_DB_KEY), changed);
  } finally {
    data.set(DEMO_DB_KEY, original);
  }
});

test("D01-D02 migrate all v1 statuses once, preserve failed and unsupported snapshots", async (t) => {
  const original = data.get(DEMO_DB_KEY);
  try {
    const { audit, trades, ...old } = loadDemoDb();
    old.version = 1;
    old.orders = ["pending", "paid", "in_progress", "completed", "cancelled"].map((status, i) => {
      const order = structuredClone(old.orders[i ? 1 : 0]);
      order.status = status;
      order.id += i;
      order.order_no += i;
      order.order_items.forEach((item) => {
        item.order_id = order.id;
        item.id += i;
      });
      return order;
    });
    const raw = JSON.stringify(old);
    data.set(DEMO_DB_KEY, raw);
    const fail = t.mock.method(window.localStorage, "setItem", () => {
      throw Error("quota");
    });
    const failed = await import("../src/lib/demoDb.ts?failed");
    failed.loadDemoDb();
    assert.equal(data.get(DEMO_DB_KEY), raw);
    assert.match(failed.$storageNotice.get(), /save/);
    fail.mock.restore();
    const migrated = (await import("../src/lib/demoDb.ts?upgrade")).loadDemoDb();
    assert.equal(migrated.version, 4);
    assert.deepEqual(migrated.orders, old.orders);
    assert.deepEqual(migrated.audit, []);
    assert.deepEqual(
      migrated.orders.map((_, i) => paymentAt(migrated, i)),
      ["unpaid", ...Array(4).fill("unverified")],
    );
    assert.ok(
      migrated.trades.every((x) => !x.payments.length && !x.refunds.length && !x.quotes.length),
    );
    const saved = data.get(DEMO_DB_KEY);
    assert.deepEqual(JSON.parse(saved), migrated);
    assert.deepEqual((await import("../src/lib/demoDb.ts?reload")).loadDemoDb(), migrated);
    assert.equal(data.get(DEMO_DB_KEY), saved);
    for (const version of [2, 42]) {
      const damaged = JSON.stringify({ ...old, version });
      data.set(DEMO_DB_KEY, damaged);
      const other = await import("../src/lib/demoDb.ts?invalid=" + version);
      assert.equal(other.saveDemoDb(other.loadDemoDb()), false);
      assert.equal(data.get(DEMO_DB_KEY), damaged);
    }
  } finally {
    data.set(DEMO_DB_KEY, original);
  }
});

test("C06 migrated Paid has unknown receipts and a staff-only notice independent of notes", async () => {
  const { trades, audit, ...old } = loadDemoDb();
  old.version = 1;
  const paid = old.orders[1];
  paid.status = "paid";
  const original = data.get(DEMO_DB_KEY);
  let migrated;
  try {
    data.set(DEMO_DB_KEY, JSON.stringify(old));
    migrated = (await import("../src/lib/demoDb.ts?c06")).loadDemoDb();
  } finally {
    data.set(DEMO_DB_KEY, original);
  }
  assert.ok(saveDemoDb(migrated));
  await switchDemoRole("support");
  const read = async () => (await fetchOrderById(paid.id)).order;
  const order = await read();
  assert.equal(order.paidCents, null);
  assert.match(order.migrationNote, /Paid.*verify.*collect/i);
  assert.equal((await fetchOrderById(old.orders[0].id)).order.paidCents, 0);
  assert.ok((await updateOrderByStaff(paid.id, { staff_note: "Follow up" })).ok);
  assert.equal((await read()).staff_note, "Follow up");
  assert.equal((await read()).migrationNote, order.migrationNote);
  assert.equal(loadDemoDb().trades[1].originalStatus, "paid");
  await switchDemoRole("customer");
  assert.equal((await read()).migrationNote, undefined);
  assert.equal((await read()).paidCents, null);
});

test("D02-D03 audit follows persisted operations and retains original identity", async (t) => {
  const api = await import("../src/lib/ordersApi.ts");
  const id = loadDemoDb().orders[0].id;
  await switchDemoRole("support");
  const before = data.get(DEMO_DB_KEY);
  const fail = t.mock.method(window.localStorage, "setItem", () => {
    throw Error("quota");
  });
  assert.equal((await updateOrderByStaff(id, { staff_note: "internal" })).ok, false);
  assert.equal(data.get(DEMO_DB_KEY), before);
  fail.mock.restore();
  assert.ok((await updateOrderByStaff(id, { staff_note: "internal" })).ok);
  await switchDemoRole("admin");
  const change = (reason) => updateUserRoleByAdmin(demoIdentities.support, "customer", reason);
  assert.equal((await change("  ")).ok, false);
  assert.ok((await change("Rotation")).ok);
  const [note, role] = loadDemoDb().audit;
  assert.equal(note.actor.role, "support");
  assert.match(note.actor.name, /Maya/);
  assert.equal(role.reason, "Rotation");
  assert.equal(role.before.role, "support");
  assert.equal(role.after.role, "customer");
  await switchDemoRole("customer");
  assert.equal((await api.fetchOrderById(id)).order.staff_note, "");
  assert.ok(!JSON.stringify(await api.fetchMyOrders(demoIdentities.customer)).includes("internal"));
  assert.equal((await api.fetchAudit(id)).ok, false);
});

test("D04 unauthorized direct mutations leave the snapshot unchanged", async () => {
  for (const role of ["guest", "customer", "support"]) {
    await switchDemoRole(role);
    const before = data.get(DEMO_DB_KEY);
    assert.equal((await updateUserRoleByAdmin(demoIdentities.customer, "admin", "test")).ok, false);
    if (role !== "support") {
      assert.equal((await updateOrderByStaff("demo-order-102", { staff_note: "x" })).ok, false);
      assert.equal(
        (await publishQuote("demo-order-102", 0, rows(loadDemoDb().orders[0], [8900, 100]))).ok,
        false,
      );
    } else
      assert.equal((await createOrderFromCart(loadDemoDb().orders[0].order_items, form)).ok, false);
    assert.equal(data.get(DEMO_DB_KEY), before);
  }
});

function rows(o, prices) {
  return prices.map((cents, i) => ({ id: o.order_items[i].id, cents, reason: "Negotiated Price" }));
}
async function fixture(prices) {
  const db = loadDemoDb(),
    o = db.orders[0];
  o.order_items = prices.map((v, i) => ({
    ...o.order_items[0],
    id: "test-" + i,
    unit_price: v,
    quantity: 1,
  }));
  o.subtotal = prices.reduce((x, y) => x + y, 0);
  o.has_quote_items = false;
  saveDemoDb(db);
  await switchDemoRole("support");
  return o;
}
test("Q01-Q02 publish one complete revision or nothing", async (t) => {
  const o = await fixture([50, 50, 52]);
  const raw = data.get(DEMO_DB_KEY);
  const draft = rows(o, [15000, 0, 0]);
  for (const cents of [-1, Infinity, NaN, 1.25, null]) {
    assert.equal(publishQuote(o.id, 0, [{ ...draft[0], cents }, ...draft.slice(1)]).ok, false);
  }
  assert.equal(publishQuote(o.id, 0, draft.slice(1)).ok, false);
  assert.equal(
    publishQuote(o.id, 0, [{ ...draft[0], reason: "Other", note: "  " }, ...draft.slice(1)]).ok,
    false,
  );
  const fail = t.mock.method(window.localStorage, "setItem", () => {
    throw Error("quota");
  });
  assert.equal(publishQuote(o.id, 0, draft).ok, false);
  fail.mock.restore();
  assert.equal(data.get(DEMO_DB_KEY), raw);
  assert.ok(publishQuote(o.id, 0, draft).ok);
  assert.equal(loadDemoDb().audit.length, 1);
  await switchDemoRole("customer");
  const { order } = await fetchOrderById(o.id);
  assert.equal(order.subtotal, 150);
  assert.equal(order.quote.negotiated.length, 3);
  assert.equal(order.quote.needsConfirm, false);
  assert.equal(order.quote.baseline, 15200);
  assert.ok(acceptQuote(o.id, 1).ok);
});

test("Q03 TBD, separate self approval, version expiry and no fake payment", async () => {
  const o = loadDemoDb().orders[0],
    id = o.id;
  await switchDemoRole("admin");
  assert.ok(publishQuote(id, 0, rows(o, [0, null])).ok);
  assert.equal(approveZero(id, 1, "test").ok, false);
  assert.equal(publishQuote(id, 1, rows(o, [0, 0]), " ").ok, false);
  assert.ok(publishQuote(id, 1, rows(o, [0, 0]), "Waiver").ok);
  assert.equal(approveZero(id, 2, " ").ok, false);
  assert.equal((await updateOrderByStaff(id, { status: "paid" })).ok, false);
  await switchDemoRole("customer");
  assert.equal(acceptQuote(id, 2).ok, false);
  await switchDemoRole("admin");
  assert.ok(approveZero(id, 2, "Partner event").ok);
  assert.ok(loadDemoDb().trades[0].quotes[1].approval.self);
  assert.equal((await updateOrderByStaff(id, { status: "paid" })).ok, false);
  assert.ok(publishQuote(id, 2, rows(o, [100, 0])).ok);
  assert.equal(approveZero(id, 2, "again").ok, false);
  assert.ok(publishQuote(id, 3, rows(o, [0, 0]), "New waiver").ok);
  await switchDemoRole("customer");
  assert.equal(acceptQuote(id, 4).ok, false);
  await switchDemoRole("admin");
  assert.ok(approveZero(id, 4, "Verified").ok);
  await switchDemoRole("customer");
  const { order } = await fetchOrderById(id);
  assert.ok(order.quote.exempt && order.quote.needsConfirm);
  assert.ok(!JSON.stringify(order).includes("waiver"));
  assert.ok(acceptQuote(id, 4).ok);
  assert.deepEqual(loadDemoDb().trades[0].payments, []);
});

test("Q04-Q06 compare with accepted scope, reject stale drafts and lock even for Admin", async () => {
  const o = await fixture([150]);
  const change = (v, n) => publishQuote(o.id, v, rows(o, [n]));
  assert.ok(change(0, 18000).ok);
  assert.equal(change(0, 16000).ok, false);
  assert.ok(change(1, 17500).order.quote.needsConfirm);
  await switchDemoRole("customer");
  assert.equal(acceptQuote(o.id, 1).ok, false);
  assert.ok(acceptQuote(o.id, 2).ok);
  for (const role of ["admin", "support"]) {
    await switchDemoRole(role);
    assert.equal(change(2, 100).ok, false);
    assert.ok((await updateOrderByStaff(o.id, { staff_note: role })).ok);
  }
  assert.equal(loadDemoDb().orders[0].subtotal, 175);
});

test("Q05-Q06 pure decrease permits direct payment and locks via receipt without acceptance", async () => {
  const o = await fixture([150]);
  assert.ok(publishQuote(o.id, 0, rows(o, [13000])).ok);
  assert.equal((await updateOrderByStaff(o.id, { status: "paid" })).ok, false);
  const rec = recordPayment({
    orderId: o.id,
    quoteVersion: 1,
    operationId: createPaymentOperationId(),
    cents: 5000,
    channel: "Bank Transfer (Demo)",
  });
  assert.equal(rec.ok, true);
  const lock = loadDemoDb().trades[0].lock;
  assert.equal(lock.via, "receipt");
  assert.equal(lock.receiptId, rec.receipt.id);
  assert.equal(publishQuote(o.id, 1, rows(o, [20000])).ok, false);
});

test("v2 upgrade preserves prior audit events and identities", async () => {
  await switchDemoRole("support");
  await updateOrderByStaff("demo-order-102", { staff_note: "old" });
  const raw = data.get(DEMO_DB_KEY);
  try {
    const db = loadDemoDb();
    data.set(DEMO_DB_KEY, JSON.stringify(legacyLedger(db, 2)));
    const next = (await import("../src/lib/demoDb.ts?v2")).loadDemoDb();
    assert.equal(next.version, 4);
    assert.deepEqual(legacyLedger(next, 2), legacyLedger(db, 2));
    assert.deepEqual(JSON.parse(data.get(DEMO_DB_KEY)), next);
  } finally {
    data.set(DEMO_DB_KEY, raw);
  }
});

test("A01 approved and customer-confirmed zero-price order can start and complete without Paid", async (t) => {
  const order = loadDemoDb().orders[0]; // A102: $89 + TBD
  const id = order.id;

  // Support submits a full-zero quote; Admin (another person) approves it.
  await switchDemoRole("support");
  assert.ok(publishQuote(id, 0, rows(order, [0, 0]), "Community giveaway").ok);
  // Pending approval cannot start or mark paid.
  assert.equal((await updateOrderByStaff(id, { status: "in_progress" })).ok, false);
  assert.equal((await updateOrderByStaff(id, { status: "paid" })).ok, false);

  await switchDemoRole("admin");
  assert.ok(approveZero(id, 1, "Approved giveaway").ok);
  assert.equal(loadDemoDb().trades[0].quotes[0].approval.self, false);

  // Approved but NOT yet confirmed by customer: still cannot start or mark paid.
  await switchDemoRole("support");
  const beforeConfirm = data.get(DEMO_DB_KEY);
  assert.equal((await updateOrderByStaff(id, { status: "in_progress" })).ok, false);
  assert.equal((await updateOrderByStaff(id, { status: "paid" })).ok, false);
  assert.equal(data.get(DEMO_DB_KEY), beforeConfirm);

  // Unauthorized customer call cannot start either.
  await switchDemoRole("customer");
  assert.equal((await updateOrderByStaff(id, { status: "in_progress" })).ok, false);
  // Stale version confirmation fails; current version locks the quote.
  assert.equal(acceptQuote(id, 0).ok, false);
  assert.ok(acceptQuote(id, 1).ok);

  assert.equal((await fetchOrderById(id)).order.paidCents, 0);

  // Storage failure when starting service must leave order and audit untouched.
  await switchDemoRole("support");
  const beforeStart = data.get(DEMO_DB_KEY);
  const fail = t.mock.method(window.localStorage, "setItem", () => {
    throw Error("quota");
  });
  assert.equal((await updateOrderByStaff(id, { status: "in_progress" })).ok, false);
  fail.mock.restore();
  assert.equal(data.get(DEMO_DB_KEY), beforeStart);

  // Start and complete directly, skipping Paid, keeping exempt + lock + empty payments.
  assert.equal((await updateOrderByStaff(id, { status: "paid" })).ok, false);
  assert.ok((await updateOrderByStaff(id, { status: "in_progress" })).ok);
  assert.equal((await updateOrderByStaff(id, { status: "paid" })).ok, false);
  assert.ok((await updateOrderByStaff(id, { status: "completed" })).ok);

  // Simulate page reload and verify persisted invariants.
  const reloaded = (await import("../src/lib/demoDb.ts?a01-reload")).loadDemoDb();
  const savedOrder = reloaded.orders.find((o) => o.id === id);
  const savedTrade = reloaded.trades.find((tr) => tr.orderId === id);
  assert.equal(savedOrder.status, "completed");
  assert.equal(savedTrade.fulfillment, "completed");
  assert.equal(paymentFacts(savedOrder, savedTrade).payment, "exempt");
  assert.equal(savedTrade.lock.via, "customer");
  assert.deepEqual(savedTrade.payments, []);
  const statusAudits = reloaded.audit.filter(
    (e) => e.orderId === id && e.action === "order.updated",
  );
  assert.deepEqual(
    statusAudits.map((e) => e.after.status),
    ["in_progress", "completed"],
  );

  // Tampered snapshots (exempt + paid, or exempt + in_progress without customer lock) must be rejected on reload.
  const validRaw = data.get(DEMO_DB_KEY);
  try {
    const forgedPaid = JSON.parse(validRaw);
    forgedPaid.orders[0].status = "paid";
    forgedPaid.trades[0].fulfillment = "unverified";
    data.set(DEMO_DB_KEY, JSON.stringify(forgedPaid));
    const paidProbe = await import("../src/lib/demoDb.ts?a01-forged-paid");
    assert.equal(paidProbe.saveDemoDb(paidProbe.loadDemoDb()), false);
    assert.match(paidProbe.$storageNotice.get(), /Invalid/);

    const forgedNoLock = JSON.parse(validRaw);
    forgedNoLock.orders[0].status = "in_progress";
    forgedNoLock.trades[0].fulfillment = "in_progress";
    delete forgedNoLock.trades[0].lock;
    data.set(DEMO_DB_KEY, JSON.stringify(forgedNoLock));
    const lockProbe = await import("../src/lib/demoDb.ts?a01-forged-nolock");
    assert.equal(lockProbe.saveDemoDb(lockProbe.loadDemoDb()), false);
    assert.match(lockProbe.$storageNotice.get(), /Invalid/);
  } finally {
    data.set(DEMO_DB_KEY, validRaw);
  }
});

test("A01 fixed-price reduction to zero requires approval and confirmation, while unpaid priced orders cannot skip Paid", async () => {
  // 1) Fixed-price ($150) reduced to $0 still requires customer confirmation before starting.
  const zeroOrder = await fixture([150]);
  await switchDemoRole("admin");
  assert.ok(publishQuote(zeroOrder.id, 0, rows(zeroOrder, [0]), "Full waiver").ok);
  assert.ok(approveZero(zeroOrder.id, 1, "Self check").ok);
  assert.equal(loadDemoDb().trades[0].quotes[0].approval.self, true);

  await switchDemoRole("customer");
  const { order: awaitingConfirm } = await fetchOrderById(zeroOrder.id);
  assert.equal(awaitingConfirm.quote.exempt, true);
  assert.equal(awaitingConfirm.quote.needsConfirm, true);

  await switchDemoRole("support");
  assert.equal((await updateOrderByStaff(zeroOrder.id, { status: "in_progress" })).ok, false);

  // Re-quoting invalidates old approval, so starting stays blocked until re-approved and confirmed.
  assert.ok(publishQuote(zeroOrder.id, 1, rows(zeroOrder, [5000])).ok);
  assert.equal((await updateOrderByStaff(zeroOrder.id, { status: "in_progress" })).ok, false);
  assert.ok(publishQuote(zeroOrder.id, 2, rows(zeroOrder, [0]), "Re-waived").ok);
  await switchDemoRole("admin");
  assert.ok(approveZero(zeroOrder.id, 3, "Re-approved").ok);
  await switchDemoRole("customer");
  assert.ok(acceptQuote(zeroOrder.id, 3).ok);
  await switchDemoRole("support");
  assert.ok((await updateOrderByStaff(zeroOrder.id, { status: "in_progress" })).ok);

  // 2) A normal non-zero locked order (unpaid) must NOT bypass Paid to enter in_progress.
  await resetAllDemoData();
  const paidOrder = loadDemoDb().orders[0];
  await switchDemoRole("support");
  assert.ok(publishQuote(paidOrder.id, 0, rows(paidOrder, [8900, 3100])).ok);
  await switchDemoRole("customer");
  assert.ok(acceptQuote(paidOrder.id, 1).ok);
  await switchDemoRole("support");
  assert.equal((await updateOrderByStaff(paidOrder.id, { status: "in_progress" })).ok, false);
  assert.equal((await updateOrderByStaff(paidOrder.id, { status: "paid" })).ok, false);
  assert.equal(
    recordPayment({
      orderId: paidOrder.id,
      quoteVersion: 1,
      operationId: createPaymentOperationId(),
      cents: 12000,
      channel: "Card (Demo)",
    }).ok,
    true,
  );
  assert.ok((await updateOrderByStaff(paidOrder.id, { status: "in_progress" })).ok);
});

test("A02 second quote revision summarizes only changed line reasons while preserving prior line notes", async () => {
  const o = await fixture([50, 50]);
  const [lineA, lineB] = o.order_items;

  // Round 1: adjust line A with Negotiated Price; keep line B unchanged.
  assert.ok(
    publishQuote(o.id, 0, [
      { id: lineA.id, cents: 4000, reason: "Negotiated Price" },
      { id: lineB.id, cents: 5000 },
    ]).ok,
  );

  // Round 2: keep line A unchanged; adjust only line B with Other + internal explanation.
  assert.ok(
    publishQuote(o.id, 1, [
      { id: lineA.id, cents: 4000 },
      { id: lineB.id, cents: 4500, reason: "Other", note: "VIP internal credit" },
    ]).ok,
  );

  const db = loadDemoDb();
  const quoteAudits = db.audit.filter((e) => e.orderId === o.id && e.action === "quote.updated");
  assert.equal(quoteAudits.length, 2);
  assert.equal(quoteAudits[0].reason, "Negotiated Price");
  // Round 2 audit summary should contain only the reason changed in Round 2.
  assert.equal(quoteAudits[1].reason, "Other");

  // Round 2 quote snapshot must still retain line A's prior Negotiated Price note.
  const latestRevision = db.trades[0].quotes.at(-1);
  assert.equal(latestRevision.reasons[0].reason, "Negotiated Price");
  assert.equal(latestRevision.reasons[1].reason, "Other");
  assert.equal(latestRevision.reasons[1].note, "VIP internal credit");

  // Customer view still sees Negotiated Price for line A, and never sees Other's internal explanation.
  await switchDemoRole("customer");
  const { order } = await fetchOrderById(o.id);
  assert.deepEqual(order.quote.negotiated, [lineA.id]);
  assert.equal(JSON.stringify(order).includes("VIP internal credit"), false);
});
test("E05 shared order audit is scoped, global audit is admin only", async () => {
  const { fetchAudit } = await import("../src/lib/ordersApi.ts");
  const [a, b] = loadDemoDb().orders;
  await switchDemoRole("admin");
  assert.ok((await updateOrderByStaff(a.id, { staff_note: "Admin handoff" })).ok);
  assert.ok((await updateOrderByStaff(b.id, { staff_note: "Another order" })).ok);
  assert.ok((await updateUserRoleByAdmin("demo-coach-004", "customer", "Rotation")).ok);
  const all = await fetchAudit();
  assert.ok(all.ok);
  assert.deepEqual(
    all.events.map((e) => e.action),
    ["order.updated", "order.updated", "role.changed"],
  );
  await switchDemoRole("support");
  const denied = { ok: false, events: [] };
  assert.deepEqual(await fetchAudit(), denied);
  assert.deepEqual(await fetchAudit(""), denied);
  assert.deepEqual(await fetchAudit("unknown"), denied);
  assert.deepEqual((await fetchAudit(a.id)).events, [all.events[0]]);
  assert.deepEqual((await fetchAudit(b.id)).events, [all.events[1]]);
  for (const role of ["customer", "guest"]) {
    await switchDemoRole(role);
    assert.deepEqual(await fetchAudit(a.id), denied);
    assert.deepEqual(await fetchAudit(), denied);
  }
});

test("C04 single integer-cent subtotal source covers mixed quote, gift, exempt, negative, and $999 conflict", async () => {
  const { summary } = await import("../src/lib/trade.ts");

  // 1) Mixed $89 + TBD -> quote $31 -> $120 in integer cents
  await resetAllDemoData();
  const a102 = loadDemoDb().orders[0];
  assert.equal(a102.subtotal, 89);
  assert.equal(a102.has_quote_items, true);
  await switchDemoRole("support");
  const quoted = publishQuote(a102.id, 0, rows(a102, [8900, 3100]));
  assert.ok(quoted.ok);
  assert.equal(quoted.order.subtotal, 120);
  assert.equal(quoted.order.subtotalCents, 12000);
  assert.equal(quoted.order.has_quote_items, false);

  // Reject negative price in publishQuote without changing stored order
  const negQuote = publishQuote(a102.id, 1, rows(a102, [8900, -100]));
  assert.equal(negQuote.ok, false);
  assert.equal(loadDemoDb().orders[0].subtotal, 120);

  // Capture the quoted $89 + $31 = $120 snapshot before fixture() resets demo data
  const quotedDb = structuredClone(loadDemoDb());
  const validRaw = data.get(DEMO_DB_KEY);

  // 2) Gift line ($150 + $0) keeps the $0 line and fulfillment obligation, not exempt
  await resetAllDemoData();
  const giftOrder = await fixture([150, 50]);
  const [mainLine, giftLine] = giftOrder.order_items;
  const giftRes = publishQuote(giftOrder.id, 0, [
    { id: mainLine.id, cents: 15000 },
    { id: giftLine.id, cents: 0, reason: "Negotiated Price" },
  ]);
  assert.ok(giftRes.ok);
  assert.equal(giftRes.order.subtotal, 150);
  assert.equal(giftRes.order.subtotalCents, 15000);
  assert.equal(giftRes.order.order_items.length, 2);
  assert.equal(giftRes.order.order_items[1].unit_price, 0);
  assert.equal(giftRes.order.quote.exempt, false);

  // 3) Full zero-price exempt order: $0 subtotal & $0 paidCents, no fake payment rows or Paid status
  await resetAllDemoData();
  const exemptOrder = await fixture([100]);
  await switchDemoRole("admin");
  assert.ok(
    publishQuote(exemptOrder.id, 0, rows(exemptOrder, [0]), "Full complimentary waiver").ok,
  );
  assert.ok(approveZero(exemptOrder.id, 1, "Approved waiver").ok);
  await switchDemoRole("customer");
  const accepted = acceptQuote(exemptOrder.id, 1);
  assert.ok(accepted.ok);
  assert.equal(accepted.order.subtotal, 0);
  assert.equal(accepted.order.subtotalCents, 0);
  assert.equal(accepted.order.paidCents, 0);
  assert.equal(accepted.order.quote.exempt, true);
  assert.equal(accepted.order.status, "pending");
  assert.equal(loadDemoDb().trades.find((t) => t.orderId === exemptOrder.id).payments.length, 0);

  // 4) In-memory drifted subtotal ($999 or $0) on the $89 + $31 order cannot fool summary()
  const baseOrder = structuredClone(quotedDb.orders.find((o) => o.id === a102.id));
  const baseTrade = structuredClone(quotedDb.trades.find((t) => t.orderId === a102.id));
  baseOrder.subtotal = 0;
  assert.equal(summary(baseOrder, baseTrade).exempt, false);
  assert.equal(summary(baseOrder, baseTrade).approvalDue, false);
  baseOrder.subtotal = 999;
  assert.equal(summary(baseOrder, baseTrade).needsConfirm, true);

  // 5) Tampered snapshots ($999 subtotal conflict, negative subtotal, negative unit_price, has_quote_items mismatch)
  // must be rejected into read-only mode while preserving raw storage untouched.
  const currentRaw = data.get(DEMO_DB_KEY);
  try {
    const cases = [
      [
        "subtotal-999",
        (snap) => {
          const o = snap.orders.find((x) => x.id === a102.id);
          o.subtotal = 999;
        },
      ],
      [
        "subtotal-neg",
        (snap) => {
          const o = snap.orders.find((x) => x.id === a102.id);
          o.subtotal = -50;
        },
      ],
      [
        "unit-neg",
        (snap) => {
          const o = snap.orders.find((x) => x.id === a102.id);
          o.order_items[0].unit_price = -10;
        },
      ],
      [
        "quote-flag-mismatch",
        (snap) => {
          const o = snap.orders.find((x) => x.id === a102.id);
          o.has_quote_items = true;
        },
      ],
    ];
    for (const [label, mutate] of cases) {
      const tampered = JSON.parse(validRaw);
      mutate(tampered);
      const tamperedRaw = JSON.stringify(tampered);
      data.set(DEMO_DB_KEY, tamperedRaw);
      const probe = await import(`../src/lib/demoDb.ts?c04-${label}`);
      const loaded = probe.loadDemoDb();
      assert.match(
        probe.$storageNotice.get(),
        /Invalid/,
        `${label} should trigger read-only invalid notice`,
      );
      assert.equal(probe.saveDemoDb(loaded), false, `${label} must stay read-only`);
      assert.equal(
        data.get(DEMO_DB_KEY),
        tamperedRaw,
        `${label} must preserve original raw snapshot`,
      );
      assert.notEqual(
        loaded.orders.find((x) => x.id === a102.id)?.subtotal,
        999,
        `${label} must never expose $999 subtotal`,
      );
    }
  } finally {
    data.set(DEMO_DB_KEY, currentRaw);
  }
});

test("C01-C03 single exempt source, note/fulfillment/cancel preserve payment facts, and views align with permissions", async () => {
  const { isExemptQuote } = await import("../src/lib/trade.ts");
  const { canSetStatus, fetchAllOrdersForStaff, fetchMyOrders } = await import(
    "../src/lib/ordersApi.ts"
  );

  // 1) C01: Exempt comes solely from latest complete $0 quote + its Admin approval; re-quoting never inherits old approval
  await resetAllDemoData();
  const o = await fixture([120]);
  await switchDemoRole("admin");
  assert.ok(publishQuote(o.id, 0, rows(o, [0]), "Complimentary waiver").ok);
  assert.ok(approveZero(o.id, 1, "Verified complimentary").ok);
  let db = loadDemoDb();
  assert.equal(isExemptQuote(db.orders[0], db.trades[0]), true);
  assert.equal(paymentAt(db), "exempt");

  // Re-quote to $50 -> old approval stays in v1 history, but current exempt becomes false
  assert.ok(publishQuote(o.id, 1, rows(o, [5000])).ok);
  db = loadDemoDb();
  assert.ok(db.trades[0].quotes[0].approval);
  assert.equal(isExemptQuote(db.orders[0], db.trades[0]), false);
  assert.equal(paymentAt(db), "unpaid");

  // Re-quote back to $0 -> still not exempt until v3 is independently approved
  assert.ok(publishQuote(o.id, 2, rows(o, [0]), "Re-waived").ok);
  db = loadDemoDb();
  assert.equal(isExemptQuote(db.orders[0], db.trades[0]), false);
  assert.equal(paymentAt(db), "unpaid");

  // 2) C02: Cancelling an unpaid order preserves payment = "unpaid" & paidCents = 0 across reload and note edits
  await resetAllDemoData();
  const unpaidId = loadDemoDb().orders[0].id;
  await switchDemoRole("support");
  const cancelledRes = await updateOrderByStaff(unpaidId, {
    status: "cancelled",
    reason: "Customer changed mind",
  });
  assert.ok(cancelledRes.ok);
  assert.equal(cancelledRes.order.fulfillment, "cancelled");
  assert.equal(cancelledRes.order.payment, "unpaid");
  assert.equal(cancelledRes.order.paidCents, 0);
  assert.equal(paymentAt(loadDemoDb()), "unpaid");

  // Note-only edit on cancelled unpaid order must not mutate payment or fulfillment
  const notedRes = await updateOrderByStaff(unpaidId, {
    staff_note: "Confirmed cancellation by DM",
  });
  assert.ok(notedRes.ok);
  assert.equal(notedRes.order.fulfillment, "cancelled");
  assert.equal(notedRes.order.payment, "unpaid");
  assert.equal(notedRes.order.paidCents, 0);
  assert.equal(paymentAt(loadDemoDb()), "unpaid");

  // Fresh reload must accept { status: "cancelled", payment: "unpaid" } cleanly
  const reloadProbe = await import("../src/lib/demoDb.ts?c02-cancelled-unpaid");
  const reloaded = reloadProbe.loadDemoDb();
  assert.equal(reloadProbe.$storageNotice.get(), "");
  assert.equal(
    buildOrderView(
      reloaded,
      reloaded.orders.find((o) => o.id === unpaidId),
    ).payment,
    "unpaid",
  );

  // 3) C03: Three views (staff list, customer list, customer detail) and canSetStatus stay aligned
  const staffList = await fetchAllOrdersForStaff("all");
  const staffView = staffList.orders.find((x) => x.id === unpaidId);
  assert.equal(canSetStatus(staffView, "paid"), false);
  assert.equal(canSetStatus(staffView, "in_progress"), false);
  assert.equal(canSetStatus(staffView, "cancelled"), true);

  await switchDemoRole("customer");
  const myList = await fetchMyOrders(staffView.user_id);
  const custListView = myList.orders.find((x) => x.id === unpaidId);
  const custDetailView = (await fetchOrderById(unpaidId)).order;
  for (const v of [staffView, custListView, custDetailView]) {
    assert.equal(v.fulfillment, "cancelled");
    assert.equal(v.payment, "unpaid");
    assert.equal(v.paidCents, 0);
    assert.equal(v.quote.exempt, false);
  }

  // 4) C02 + C03 on confirmed exempt order: start, complete, and note edits keep payment = "exempt" & paidCents = 0
  await resetAllDemoData();
  const ex = await fixture([90]);
  await switchDemoRole("admin");
  assert.ok(publishQuote(ex.id, 0, rows(ex, [0]), "Promo waiver").ok);
  assert.ok(approveZero(ex.id, 1, "Approved promo").ok);
  await switchDemoRole("support");
  const beforeConfirm = (await fetchOrderById(ex.id)).order;
  assert.equal(canSetStatus(beforeConfirm, "in_progress"), false);
  assert.equal(canSetStatus(beforeConfirm, "paid"), false);

  await switchDemoRole("customer");
  assert.ok(acceptQuote(ex.id, 1).ok);
  await switchDemoRole("support");
  const afterConfirm = (await fetchOrderById(ex.id)).order;
  assert.equal(canSetStatus(afterConfirm, "in_progress"), true);
  assert.equal(canSetStatus(afterConfirm, "paid"), false);
  assert.ok((await updateOrderByStaff(ex.id, { status: "in_progress" })).ok);
  assert.ok((await updateOrderByStaff(ex.id, { staff_note: "Coach assigned" })).ok);
  const done = await updateOrderByStaff(ex.id, { status: "completed" });
  assert.ok(done.ok);
  assert.equal(done.order.fulfillment, "completed");
  assert.equal(done.order.payment, "exempt");
  assert.equal(done.order.paidCents, 0);
  assert.equal(paymentAt(loadDemoDb()), "exempt");

  // 5) Guard: tampered snapshot claiming payment="unpaid" on a non-exempt paid order must be rejected
  const validRaw = data.get(DEMO_DB_KEY);
  try {
    const forged = JSON.parse(validRaw);
    const b408 = forged.orders.find((x) => x.order_no === "SP-20261222-B408");
    const b408Trade = forged.trades.find((t) => t.orderId === b408.id);
    b408Trade.paymentEvidence = "verified";
    data.set(DEMO_DB_KEY, JSON.stringify(forged));
    const badProbe = await import("../src/lib/demoDb.ts?c02-forged-unpaid");
    assert.equal(badProbe.saveDemoDb(badProbe.loadDemoDb()), false);
    assert.match(badProbe.$storageNotice.get(), /Invalid/);
  } finally {
    data.set(DEMO_DB_KEY, validRaw);
  }
});

test("C05 cancellation, fulfillment, and refund boundaries keep terminal records and payment facts separate", async () => {
  const { canSetStatus } = await import("../src/lib/ordersApi.ts");

  // 1) Completed order keeps its fulfillment record and cannot be cancelled (post-sale refund stays separate in Phase 5)
  await resetAllDemoData();
  const completedId = loadDemoDb().orders.find((o) => o.status === "completed").id;
  await switchDemoRole("support");
  const completedView = (await fetchOrderById(completedId)).order;
  assert.equal(canSetStatus(completedView, "cancelled"), false);
  assert.equal(
    (await updateOrderByStaff(completedId, { status: "cancelled", reason: "Post-sale dispute" }))
      .ok,
    false,
  );
  assert.equal(loadDemoDb().orders.find((o) => o.id === completedId).status, "completed");

  // 2) Migrated cancelled simulated-Paid order preserves payment="unverified", lock, and empty refunds/payments;
  //    meanwhile active paid or partially paid orders cannot use the legacy direct cancel shortcut before Phase 4.
  const paidOrder = await fixture([150]);
  assert.equal(
    recordPayment({
      orderId: paidOrder.id,
      quoteVersion: 0,
      operationId: createPaymentOperationId(),
      cents: 15000,
      channel: "Card (Demo)",
    }).ok,
    true,
  );
  assert.equal(canSetStatus((await fetchOrderById(paidOrder.id)).order, "cancelled"), false);
  assert.equal(
    (
      await updateOrderByStaff(paidOrder.id, {
        status: "cancelled",
        reason: "Direct cancel attempt",
      })
    ).ok,
    false,
  );

  const originalBeforeLegacyCancel = data.get(DEMO_DB_KEY);
  try {
    const legacy = legacyLedger(loadDemoDb(), 3);
    const legacyTarget = legacy.orders.find((o) => o.id === paidOrder.id);
    const legacyTrade = legacy.trades.find((t) => t.orderId === paidOrder.id);
    legacyTarget.status = "cancelled";
    legacyTrade.fulfillment = "cancelled";
    legacyTrade.payment = "unverified";
    legacyTrade.payments = [];
    legacyTrade.lock = {
      id: "legacy-lock-1",
      at: "2026-12-27T00:00:00.000Z",
      actor: { id: "demo-support-002", name: "Maya (Demo Support)", role: "support" },
      version: 0,
      via: "simulated_paid",
    };
    data.set(DEMO_DB_KEY, JSON.stringify(legacy));
    const migrated = (await import("../src/lib/demoDb.ts?c05-legacy-cancelled-paid")).loadDemoDb();
    const migratedOrder = migrated.orders.find((o) => o.id === paidOrder.id);
    const migratedTrade = migrated.trades.find((t) => t.orderId === paidOrder.id);
    const view = buildOrderView(migrated, migratedOrder, true);
    assert.equal(view.fulfillment, "cancelled");
    assert.equal(view.payment, "unverified");
    assert.equal(view.paidCents, null);
    assert.equal(migratedTrade.lock.via, "simulated_paid");
    assert.deepEqual(migratedTrade.payments, []);
    assert.deepEqual(migratedTrade.refunds, []);
  } finally {
    data.set(DEMO_DB_KEY, originalBeforeLegacyCancel);
  }

  // 3) Cancelling a confirmed exempt order: before start allows direct cancel; during fulfillment requires request -> halt -> complete, preserving exempt, lock, and paidCents=$0
  await resetAllDemoData();
  const exemptOrder = await fixture([80]);
  await switchDemoRole("admin");
  assert.ok(publishQuote(exemptOrder.id, 0, rows(exemptOrder, [0]), "Promo waiver").ok);
  assert.ok(approveZero(exemptOrder.id, 1, "Approved waiver").ok);
  await switchDemoRole("customer");
  assert.ok(acceptQuote(exemptOrder.id, 1).ok);
  await switchDemoRole("support");
  assert.ok((await updateOrderByStaff(exemptOrder.id, { status: "in_progress" })).ok);
  assert.equal(
    (await updateOrderByStaff(exemptOrder.id, { status: "cancelled", reason: "Skip halt" })).ok,
    false,
  );
  const exReq = requestCancellation({
    orderId: exemptOrder.id,
    operationId: createCancellationOperationId(),
    reason: "Customer asked to stop comp run",
  });
  assert.equal(exReq.ok, true);
  assert.equal(exReq.request.requiresHalt, true);
  const exHalted = haltOrderForCancellation({
    orderId: exemptOrder.id,
    requestId: exReq.request.id,
    operationId: createCancellationOperationId(),
    reason: "Halted before delivery",
    progressNote: "0 of 3 runs started",
  });
  assert.equal(exHalted.ok, true);
  const cancelledExempt = completeCancellation({
    orderId: exemptOrder.id,
    requestId: exReq.request.id,
    operationId: createCancellationOperationId(),
    reason: "Confirmed exempt cancellation after halt",
  });
  assert.ok(cancelledExempt.ok);
  assert.equal(cancelledExempt.order.fulfillment, "cancelled");
  assert.equal(cancelledExempt.order.payment, "exempt");
  assert.equal(cancelledExempt.order.paidCents, 0);
  const exemptTrade = loadDemoDb().trades.find((t) => t.orderId === exemptOrder.id);
  assert.equal(exemptTrade.lock.via, "customer");
  assert.deepEqual(exemptTrade.payments, []);
  assert.deepEqual(exemptTrade.refunds, []);
  assert.equal(canSetStatus(cancelledExempt.order, "in_progress"), false);
  assert.equal(publishQuote(exemptOrder.id, 1, rows(exemptOrder, [5000])).ok, false);
});

test("C06 follow-up distinguishes migrated Paid (null), migrated Pending ($0), and confirmed exempt ($0) with snapshot preservation", async (t) => {
  const original = data.get(DEMO_DB_KEY);
  let mainSynced = false;
  try {
    // Use the beforeEach reset: another reset would invalidate the captured snapshot.
    const { trades, audit, ...v1 } = loadDemoDb();
    v1.version = 1;
    const [pendingOrder, paidOrder, progressOrder] = v1.orders;
    pendingOrder.status = "pending";
    paidOrder.status = "paid";
    progressOrder.status = "in_progress";
    const v1Raw = JSON.stringify(v1);

    // 1) Failed write during v1 migration must preserve the original v1 snapshot untouched
    data.set(DEMO_DB_KEY, v1Raw);
    const failWrite = t.mock.method(window.localStorage, "setItem", () => {
      throw Error("quota");
    });
    const failedMod = await import("../src/lib/demoDb.ts?c06-fail-upgrade");
    failedMod.loadDemoDb();
    assert.equal(data.get(DEMO_DB_KEY), v1Raw);
    assert.match(failedMod.$storageNotice.get(), /save/);
    failWrite.mock.restore();

    // 2) Successful v1 -> v4 upgrade preserves originalStatus and never fabricates receipts
    const migrated = (await import("../src/lib/demoDb.ts?c06-followup-upgrade")).loadDemoDb();
    assert.equal(migrated.version, 4);
    // Restore main module's expected snapshot before writing migrated state through main APIs
    data.set(DEMO_DB_KEY, original);
    assert.ok(saveDemoDb(migrated));
    mainSynced = true;

    await switchDemoRole("support");
    const v1Pending = (await fetchOrderById(pendingOrder.id)).order;
    const v1Paid = (await fetchOrderById(paidOrder.id)).order;
    const v1Progress = (await fetchOrderById(progressOrder.id)).order;

    // Migrated Pending: unpaid ($0), NO migrationNote
    assert.equal(v1Pending.payment, "unpaid");
    assert.equal(v1Pending.paidCents, 0);
    assert.equal(v1Pending.migrationNote, undefined);

    // Migrated Paid: unverified (null), staff-only migrationNote referencing Paid
    assert.equal(v1Paid.payment, "unverified");
    assert.equal(v1Paid.paidCents, null);
    assert.match(v1Paid.migrationNote, /Original status: Paid/i);

    // Advancing migrated Paid -> in_progress must keep originalStatus="paid", paidCents=null, and migrationNote
    assert.ok((await updateOrderByStaff(paidOrder.id, { status: "in_progress" })).ok);
    const advancedPaid = (await fetchOrderById(paidOrder.id)).order;
    assert.equal(advancedPaid.fulfillment, "in_progress");
    assert.equal(advancedPaid.payment, "unverified");
    assert.equal(advancedPaid.paidCents, null);
    assert.match(advancedPaid.migrationNote, /Original status: Paid/i);
    assert.equal(
      loadDemoDb().trades.find((x) => x.orderId === paidOrder.id).originalStatus,
      "paid",
    );

    // Migrated In Progress: unverified (null), staff-only migrationNote referencing In progress
    assert.equal(v1Progress.paidCents, null);
    assert.match(v1Progress.migrationNote, /Original status: In progress/i);

    // 3) Confirmed exempt order created from migrated Pending: $0 paidCents, exempt, NO migrationNote, snapshots preserved
    await switchDemoRole("admin");
    assert.ok(publishQuote(pendingOrder.id, 0, rows(pendingOrder, [0, 0]), "Full waiver").ok);
    assert.ok(approveZero(pendingOrder.id, 1, "Admin self-check").ok);
    await switchDemoRole("customer");
    assert.ok(acceptQuote(pendingOrder.id, 1).ok);
    await switchDemoRole("support");
    const exemptView = (await fetchOrderById(pendingOrder.id)).order;
    assert.equal(exemptView.payment, "exempt");
    assert.equal(exemptView.paidCents, 0);
    assert.equal(exemptView.quote.exempt, true);
    assert.equal(exemptView.migrationNote, undefined);

    // Customer never sees migrationNote on migrated Paid, and still sees paidCents=null vs $0 on exempt
    await switchDemoRole("customer");
    assert.equal((await fetchOrderById(paidOrder.id)).order.migrationNote, undefined);
    assert.equal((await fetchOrderById(paidOrder.id)).order.paidCents, null);
    assert.equal((await fetchOrderById(pendingOrder.id)).order.paidCents, 0);

    // Reloading v3 preserves quotes, approval, lock, audit actor role snapshot, and originalStatus
    await switchDemoRole("admin");
    assert.ok((await updateUserRoleByAdmin("demo-support-002", "customer", "Rotation")).ok);
    const persistedRaw = data.get(DEMO_DB_KEY);
    const reloaded = (await import("../src/lib/demoDb.ts?c06-followup-reload")).loadDemoDb();
    assert.equal(reloaded.trades.find((x) => x.orderId === paidOrder.id).originalStatus, "paid");
    const exTrade = reloaded.trades.find((x) => x.orderId === pendingOrder.id);
    assert.equal(exTrade.quotes.length, 1);
    assert.equal(exTrade.quotes[0].approval.actor.role, "admin");
    assert.equal(exTrade.lock.via, "customer");
    // Prior support audit event keeps original "support" role snapshot even after role change
    assert.equal(
      reloaded.audit.find((e) => e.orderId === paidOrder.id && e.action === "order.updated").actor
        .role,
      "support",
    );
    assert.equal(data.get(DEMO_DB_KEY), persistedRaw);
  } finally {
    if (!mainSynced) data.set(DEMO_DB_KEY, original);
  }
});

test("D1: tradeValidation and trade summary helpers can be unit tested directly", async () => {
  const { computeBaselineCents, resolveQuoteMessage, quoteLines } = await import(
    "../src/lib/trade.ts"
  );
  const { isValidZeroApproval, isValidRevision, isValidLock } = await import(
    "../src/lib/tradeValidation.ts"
  );

  const db = loadDemoDb();
  const mixedOrder = db.orders[0];
  const fixedOrder = db.orders[1];
  assert.equal(computeBaselineCents(quoteLines(mixedOrder)), null);
  assert.equal(computeBaselineCents(quoteLines(fixedOrder)), 17500);

  assert.equal(
    resolveQuoteMessage({
      locked: false,
      ready: false,
      approvalDue: true,
      needsConfirm: false,
      baseline: 17500,
      subtotalCents: 0,
    }),
    "Awaiting zero-price approval",
  );
  assert.equal(
    resolveQuoteMessage({
      locked: false,
      ready: true,
      approvalDue: false,
      needsConfirm: false,
      baseline: 17500,
      subtotalCents: 15000,
    }),
    "Lower price effective",
  );

  const fixedSnapshot = quoteLines(fixedOrder);
  const zeroLines = fixedSnapshot.map((line) => ({ ...line, cents: 0 }));
  const baseRevision = {
    id: "rev-1",
    at: "2026-12-28T00:00:00.000Z",
    actor: { id: "demo-admin-001", name: "Alex", role: "admin" },
    version: 1,
    before: fixedSnapshot,
    lines: zeroLines,
    reasons: [{ id: fixedSnapshot[0].id, cents: 0, reason: "Negotiated Price", note: "" }],
    zeroNote: "Full waiver",
  };
  assert.equal(
    isValidZeroApproval({
      ...baseRevision,
      approval: {
        id: "app-1",
        at: "2026-12-28T00:01:00.000Z",
        actor: { id: "demo-admin-001", name: "Alex", role: "admin" },
        self: true,
        note: "   ",
      },
    }),
    false,
  );
  assert.equal(
    isValidZeroApproval({
      ...baseRevision,
      approval: {
        id: "app-2",
        at: "2026-12-28T00:01:00.000Z",
        actor: { id: "demo-admin-001", name: "Alex", role: "admin" },
        self: true,
        note: "Approved with reason",
      },
    }),
    true,
  );
  assert.equal(isValidRevision(fixedOrder, baseRevision, 0), true);
  assert.equal(isValidRevision(fixedOrder, { ...baseRevision, version: 2 }, 0), false);
  assert.equal(
    isValidLock(
      {
        id: "lock-1",
        at: "2026-12-28T00:02:00.000Z",
        actor: { id: "demo-customer-003", name: "Sam", role: "customer" },
        version: 1,
        via: "customer",
      },
      1,
    ),
    true,
  );
  assert.equal(
    isValidLock(
      {
        id: "lock-2",
        at: "2026-12-28T00:02:00.000Z",
        actor: { id: "demo-customer-003", name: "Sam", role: "customer" },
        version: 0,
        via: "customer",
      },
      1,
    ),
    false,
  );
});

test("D2: demoValidation rules can be unit tested independently of localStorage", async () => {
  const { isValidPaymentForOrder, validOrder, validAuditEntry, validOrderLedger } = await import(
    "../src/lib/demoValidation.ts"
  );
  const { makeSeedState } = await import("../src/lib/demoSeed.ts");

  assert.equal(isValidPaymentForOrder("pending", "unpaid", false), true);
  assert.equal(isValidPaymentForOrder("cancelled", "unpaid", false), true);
  assert.equal(isValidPaymentForOrder("cancelled", "unverified", false), true);
  assert.equal(isValidPaymentForOrder("in_progress", "unpaid", false), false);
  assert.equal(isValidPaymentForOrder("in_progress", "exempt", true), true);
  assert.equal(isValidPaymentForOrder("in_progress", "unverified", true), false);

  const seed = makeSeedState();
  const [mixedOrder] = seed.orders;
  const [mixedTrade] = seed.trades;
  assert.equal(validOrder(mixedOrder), true);
  assert.equal(validOrder({ ...mixedOrder, subtotal: 999 }), false);
  assert.equal(validOrderLedger(mixedOrder, mixedTrade), true);
  assert.equal(validOrderLedger(mixedOrder, { ...mixedTrade, payment: "paid" }), false);

  const validAudit = {
    id: "audit-1",
    at: "2026-12-28T00:00:00.000Z",
    actor: { id: "demo-support-002", name: "Maya", role: "support" },
    action: "order.updated",
    orderId: mixedOrder.id,
    subjectId: mixedOrder.order_no,
    before: { status: "pending" },
    after: { status: "cancelled" },
    reason: "Customer requested",
    internalNote: "",
  };
  assert.equal(validAuditEntry(validAudit), true);
  assert.equal(
    validAuditEntry({ ...validAudit, actor: { ...validAudit.actor, role: "booster" } }),
    false,
  );
});

test("D3: validateQuoteSubmission validates drafts purely without mutating orders", async () => {
  const { validateQuoteSubmission } = await import("../src/lib/quoteWorkflow.ts");
  const { makeSeedState } = await import("../src/lib/demoSeed.ts");

  const seed = makeSeedState();
  const mixedOrder = seed.orders[0];
  const snapshotBefore = JSON.stringify(mixedOrder);

  // Priced line cannot revert to TBD
  const revertTbd = validateQuoteSubmission(mixedOrder, undefined, 0, [
    { id: mixedOrder.order_items[0].id, cents: null },
    { id: mixedOrder.order_items[1].id, cents: 3100 },
  ]);
  assert.equal(revertTbd.ok, false);
  assert.match(revertTbd.error, /cannot return to TBD/i);

  // Adjusting a priced line requires a reason; Other requires an explanation
  const missingReason = validateQuoteSubmission(mixedOrder, undefined, 0, [
    { id: mixedOrder.order_items[0].id, cents: 8000 },
    { id: mixedOrder.order_items[1].id, cents: 3100 },
  ]);
  assert.equal(missingReason.ok, false);
  assert.match(missingReason.error, /Choose a reason/i);

  const missingOtherNote = validateQuoteSubmission(mixedOrder, undefined, 0, [
    { id: mixedOrder.order_items[0].id, cents: 8000, reason: "Other", note: "   " },
    { id: mixedOrder.order_items[1].id, cents: 3100 },
  ]);
  assert.equal(missingOtherNote.ok, false);
  assert.match(missingOtherNote.error, /Explain Other/i);

  // Zero-price order requires a whole-order explanation
  const missingZeroNote = validateQuoteSubmission(
    mixedOrder,
    undefined,
    0,
    [
      { id: mixedOrder.order_items[0].id, cents: 0, reason: "Negotiated Price" },
      { id: mixedOrder.order_items[1].id, cents: 0, reason: "Negotiated Price" },
    ],
    "  ",
  );
  assert.equal(missingZeroNote.ok, false);
  assert.match(missingZeroNote.error, /zero-price order/i);

  // Valid submission computes changedReasons and updatedPrices without mutating order
  const validResult = validateQuoteSubmission(mixedOrder, undefined, 0, [
    { id: mixedOrder.order_items[0].id, cents: 8900 },
    { id: mixedOrder.order_items[1].id, cents: 3100 },
  ]);
  assert.equal(validResult.ok, true);
  assert.deepEqual(validResult.changedReasons, []);
  assert.equal(validResult.updatedPrices.get(1), 3100);
  assert.equal(JSON.stringify(mixedOrder), snapshotBefore);
});

test("D4: quoteDraft helpers parse USD inputs, detect dirty drafts, and summarize totals purely", async () => {
  const {
    formatCents,
    initialPriceInputs,
    parseUnitPriceInput,
    hasUnsavedQuoteDraft,
    buildQuoteDraft,
  } = await import("../src/components/shop/quoteDraft.ts");
  const { makeSeedState } = await import("../src/lib/demoSeed.ts");

  assert.equal(formatCents(12050), "$120.50");
  assert.equal(parseUnitPriceInput("  "), null);
  assert.equal(parseUnitPriceInput("31"), 3100);
  assert.equal(parseUnitPriceInput("31.5"), 3150);
  assert.equal(Number.isNaN(parseUnitPriceInput("31.999")), true);
  assert.equal(Number.isNaN(parseUnitPriceInput("-5")), true);

  const mixedOrder = makeSeedState().orders[0];
  const defaults = initialPriceInputs(mixedOrder.order_items);
  assert.deepEqual(defaults, ["89", ""]);
  assert.equal(hasUnsavedQuoteDraft(mixedOrder.order_items, defaults, {}, {}, ""), false);
  assert.equal(hasUnsavedQuoteDraft(mixedOrder.order_items, ["89", "31"], {}, {}, ""), true);
  assert.equal(hasUnsavedQuoteDraft(mixedOrder.order_items, defaults, {}, {}, "Waiver"), true);

  const quoted = buildQuoteDraft(mixedOrder.order_items, ["89", "31"], {}, {}, 8900);
  assert.equal(quoted.totalCents, 12000);
  assert.equal(quoted.deltaCents, 3100);
  assert.equal(quoted.hasPendingTbd, false);
  assert.equal(quoted.isZeroDraft, false);
  assert.equal(quoted.summaryText, "Draft $120.00 · Change +$31.00");

  const zeroDraft = buildQuoteDraft(mixedOrder.order_items, ["0", "0"], {}, {}, 8900);
  assert.equal(zeroDraft.isZeroDraft, true);
  assert.equal(zeroDraft.summaryText, "Draft $0.00 · Change −$89.00");

  const invalidDraft = buildQuoteDraft(mixedOrder.order_items, ["abc", "31"], {}, {}, 8900);
  assert.equal(invalidDraft.summaryText, "Check unit prices");
});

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
    const failed = await import("../src/lib/demoDb.ts?3a-quota");
    failed.loadDemoDb();
    assert.equal(data.get(DEMO_DB_KEY), raw);
    assert.match(failed.$storageNotice.get(), /save/);
    write.mock.restore();
    const spy = t.mock.method(window.localStorage, "setItem");
    const migrated = (await import("../src/lib/demoDb.ts?3a-retry")).loadDemoDb();
    assert.equal(migrated.version, 4);
    assert.equal(migrated.trades[0].migratedStatus, "paid");
    assert.equal(migrated.trades[0].originalStatus, "pending");
    assert.deepEqual(legacyLedger(migrated, 3), old);
    const staff = buildOrderView(migrated, migrated.orders[0], true);
    assert.equal(staff.paidCents, null);
    assert.match(staff.migrationNote, /Original status: Paid/);
    assert.equal(buildOrderView(migrated, migrated.orders[0]).migrationNote, undefined);
    assert.deepEqual((await import("../src/lib/demoDb.ts?3a-reload")).loadDemoDb(), migrated);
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
    const db = (await import("../src/lib/demoDb.ts?3a-exempt")).loadDemoDb();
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
      const probe = await import(`../src/lib/demoDb.ts?3a-invalid-${i}`);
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
  const reloadedMod = await import("../src/lib/demoDb.ts?3b-p01-reload");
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
  const { canSetStatus, fetchMyOrders } = await import("../src/lib/ordersApi.ts");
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
      const probe = await import(`../src/lib/demoDb.ts?3b-p10-${label}`);
      assert.equal(probe.saveDemoDb(probe.loadDemoDb()), false, `Expected ${label} to be rejected`);
      assert.match(probe.$storageNotice.get(), /Invalid/, `Expected Invalid notice for ${label}`);
      assert.equal(data.get(DEMO_DB_KEY), raw, `Expected raw snapshot preserved for ${label}`);
    }
  } finally {
    data.set(DEMO_DB_KEY, original);
  }
});

test("3C P02 full reversal resets balance to zero without unlocking or enabling direct cancel, and re-recording links reversed reference", async () => {
  const { canSetStatus } = await import("../src/lib/ordersApi.ts");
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
  const reloadedMod = await import("../src/lib/demoDb.ts?3c-p02-reload");
  const reloaded = reloadedMod.loadDemoDb();
  assert.equal(reloadedMod.$storageNotice.get(), "");
  assert.equal(reloaded.trades.find((t) => t.orderId === order.id).payments.length, 3);
});

test("3C P05 Support correction requests block start without moving money, Admin can reject or auto-resolve via direct reversal, and duplicates/cross-order/post-start reversals are blocked", async () => {
  const { canSetStatus } = await import("../src/lib/ordersApi.ts");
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
      const probe = await import(`../src/lib/demoDb.ts?3c-p10-${label}`);
      assert.equal(probe.saveDemoDb(probe.loadDemoDb()), false, `Expected ${label} to be rejected`);
      assert.match(probe.$storageNotice.get(), /Invalid/, `Expected Invalid notice for ${label}`);
      assert.equal(data.get(DEMO_DB_KEY), raw, `Expected raw snapshot preserved for ${label}`);
    }
  } finally {
    data.set(DEMO_DB_KEY, original);
  }
});

test("3D P09 Admin exception start on partial payment keeps balance & lock, blocks post-start reversal and unpaid completion (Option A), then allows completion once paid in full", async () => {
  const { canSetStatus } = await import("../src/lib/ordersApi.ts");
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
      const probe = await import(`../src/lib/demoDb.ts?3d-p09-${label}`);
      assert.equal(probe.saveDemoDb(probe.loadDemoDb()), false, `Expected ${label} to be rejected`);
      assert.match(probe.$storageNotice.get(), /Invalid/, `Expected Invalid notice for ${label}`);
      assert.equal(data.get(DEMO_DB_KEY), raw, `Expected raw snapshot preserved for ${label}`);
    }
  } finally {
    data.set(DEMO_DB_KEY, original);
  }
});

test("3E customer public payment summary exposes safe balances and reversed markers while hiding internal fields across all order states", async () => {
  const { fetchMyOrders } = await import("../src/lib/ordersApi.ts");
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

test("4B C01 allows direct cancellation only for unstarted unpaid/exempt orders and enforces staff-reviewed cancellation for paid, partial, reversed-to-zero, and legacy orders", async () => {
  const { canSetStatus } = await import("../src/lib/ordersApi.ts");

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
  assert.equal(partialReq.request.requiresHalt, false);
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
    requestId: partialReq.request.id,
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
  await switchDemoRole("support");
  const doneRev = completeCancellation({
    orderId: revOrder.id,
    requestId: revReq.request.id,
    operationId: createCancellationOperationId(),
    reason: "Verified zero net balance after reversal",
  });
  assert.equal(doneRev.ok, true);
  assert.equal(doneRev.order.status, "cancelled");
  assert.equal(doneRev.order.paidCents, 0);
  assert.equal(doneRev.order.remainingCents, null);
});

test("4B C02 in-progress cancellation enforces halt before completion, supports withdraw/reject/re-request, freezes transitions, and handles exception-started orders", async () => {
  const { canSetStatus } = await import("../src/lib/ordersApi.ts");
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
  assert.equal(req1.request.requiresHalt, true);

  const req1Replay = requestCancellation({
    orderId: order.id,
    operationId: req1Op,
    reason: "Need to stop mid-service",
  });
  assert.equal(req1Replay.ok, true);
  assert.equal(req1Replay.replayed, true);
  assert.equal(req1Replay.request.id, req1.request.id);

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
      requestId: req1.request.id,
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
    requestId: req1.request.id,
    operationId: wdOp,
    reason: "Decided to continue",
  });
  assert.equal(wd.ok, true);
  assert.equal(wd.request.status, "withdrawn");
  assert.equal(wd.order.hasActiveCancellation, false);
  assert.equal(wd.order.fulfillment, "in_progress");

  const wdReplay = withdrawCancellationRequest({
    orderId: order.id,
    requestId: req1.request.id,
    operationId: wdOp,
    reason: "Decided to continue",
  });
  assert.equal(wdReplay.ok, true);
  assert.equal(wdReplay.replayed, true);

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

  await switchDemoRole("support");
  assert.equal(
    haltOrderForCancellation({
      orderId: order.id,
      requestId: req3.request.id,
      operationId: createCancellationOperationId(),
      reason: "Halting",
      progressNote: "   ",
    }).ok,
    false,
  );
  const haltOp = createCancellationOperationId();
  const halted = haltOrderForCancellation({
    orderId: order.id,
    requestId: req3.request.id,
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
      requestId: req3.request.id,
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
      requestId: req3.request.id,
      operationId: createCancellationOperationId(),
      reason: "Too late",
    }).ok,
    false,
  );
  await switchDemoRole("admin");
  assert.equal(
    rejectCancellationRequest({
      orderId: order.id,
      requestId: req3.request.id,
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
  await switchDemoRole("support");
  assert.equal(
    haltOrderForCancellation({
      orderId: exOrder.id,
      requestId: exCancelReq.request.id,
      operationId: createCancellationOperationId(),
      reason: "Stopped partial run",
      progressNote: "1 of 3 milestones done",
    }).ok,
    true,
  );
  const exCancelDone = completeCancellation({
    orderId: exOrder.id,
    requestId: exCancelReq.request.id,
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
  const { fetchMyOrders } = await import("../src/lib/ordersApi.ts");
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
  const reloadedMod = await import("../src/lib/demoDb.ts?4b-c03-reload");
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
      const probe = await import(`../src/lib/demoDb.ts?4b-tamper-${label}`);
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
  const { fetchMyOrders } = await import("../src/lib/ordersApi.ts");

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
      requestId: cancelReq.request.id,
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
  const reloadedMod = await import("../src/lib/demoDb.ts?5b-reload");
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
      const probe = await import(`../src/lib/demoDb.ts?5b-tamper-${label}`);
      assert.equal(probe.saveDemoDb(probe.loadDemoDb()), false, `Expected ${label} to be rejected`);
      assert.match(probe.$storageNotice.get(), /Invalid/, `Expected Invalid notice for ${label}`);
      assert.equal(data.get(DEMO_DB_KEY), raw, `Expected raw snapshot preserved for ${label}`);
    }
  } finally {
    data.set(DEMO_DB_KEY, original);
  }
});

test("6A public order timeline covers full lifecycle milestones with zero internal data leaks", async () => {
  await switchDemoRole("customer");
  const created = await createOrderFromCart(
    [
      {
        item_key: "1||Clear Coaching|",
        product_id: 1,
        product_name: "Crown of Eclipse (Apex)",
        product_image: "/images/cards/card-1.svg",
        tier_name: "Clear Coaching",
        addon_name: "",
        zone_name: "",
        unit_price: 89,
        is_quote: false,
        quantity: 1,
      },
      {
        item_key: "2||Clear Coaching|",
        product_id: 2,
        product_name: "Sovereign Protocol",
        product_image: "/images/cards/card-2.svg",
        tier_name: "Clear Coaching",
        addon_name: "",
        zone_name: "",
        unit_price: 79,
        is_quote: false,
        quantity: 1,
      },
    ],
    {
      character_name: "TimelineTester",
      server_region: "EU — Central",
      discord_username: "timeline.sam",
      customer_note: "Customer public note",
    },
  );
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
  const reloaded = await import("../src/lib/demoDb.ts?6a-scenarios-reload");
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
