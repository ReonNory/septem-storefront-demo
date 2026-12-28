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
  $storageNotice,
  demoIdentities,
  switchDemoRole,
  resetAllDemoData,
  $cart,
  addToCart,
  completeCancellation,
  createCancellationOperationId,
  createOrderFromCart,
  createPaymentOperationId,
  haltOrderForCancellation,
  recordPayment,
  requestCancellation,
  updateOrderByStaff,
  acceptQuote,
  approveZero,
  publishQuote,
  fetchOrderById,
  updateUserRoleByAdmin,
  form,
  paymentAt,
  legacyLedger,
  rows,
  fixture,
} from "./helpers.mjs";

ensureDemoBeforeEach();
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
  const quoteSample = db.orders[0].order_items[1];
  await addToCart({
    product_id: quoteSample.product_id,
    product_name: quoteSample.product_name,
    product_image: quoteSample.product_image,
    tier_name: quoteSample.tier_name,
    addon_name: quoteSample.addon_name,
    zone_name: quoteSample.zone_name,
    unit_price: 0,
    is_quote: true,
    quantity: 1,
  });
  const cartRows = $cart.get();
  const quoteRow = cartRows.find((row) => row.is_quote);
  const fixedRow = cartRows.find((row) => !row.is_quote);
  const items = [quoteRow, fixedRow];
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
    (await (await import("../../src/lib/ordersApi.ts")).fetchAudit(order.id)).events.length,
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

test("malformed nested data is rejected on save and recovered with a warning if corrupted in storage", async () => {
  const beforeRaw = data.get(DEMO_DB_KEY);
  const db = loadDemoDb();
  db.orders[0].order_items = [null];
  assert.equal(saveDemoDb(db), false);
  assert.equal(data.get(DEMO_DB_KEY), beforeRaw);

  // If external storage already contains malformed nested data, a fresh load recovers in read-only mode
  const corrupted = JSON.parse(beforeRaw);
  corrupted.orders[0].order_items = [null];
  data.set(DEMO_DB_KEY, JSON.stringify(corrupted));
  try {
    const fresh = await import("../../src/lib/demoDb.ts?malformed-8c");
    assert.equal(fresh.loadDemoDb().orders[0].order_items.length, 2);
    assert.match(fresh.$storageNotice.get(), /Invalid/);
  } finally {
    data.set(DEMO_DB_KEY, beforeRaw);
  }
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
  const quoteSample = db.orders[0].order_items[1];
  await addToCart({
    product_id: quoteSample.product_id,
    product_name: quoteSample.product_name,
    product_image: quoteSample.product_image,
    tier_name: quoteSample.tier_name,
    addon_name: quoteSample.addon_name,
    zone_name: quoteSample.zone_name,
    unit_price: 0,
    is_quote: true,
    quantity: 1,
  });
  const quoteRow = $cart.get().find((row) => row.is_quote);
  const result = await createOrderFromCart([quoteRow], form);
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
    const failed = await import("../../src/lib/demoDb.ts?failed");
    failed.loadDemoDb();
    assert.equal(data.get(DEMO_DB_KEY), raw);
    assert.match(failed.$storageNotice.get(), /save/);
    fail.mock.restore();
    const migrated = (await import("../../src/lib/demoDb.ts?upgrade")).loadDemoDb();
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
    assert.deepEqual((await import("../../src/lib/demoDb.ts?reload")).loadDemoDb(), migrated);
    assert.equal(data.get(DEMO_DB_KEY), saved);
    for (const version of [2, 42]) {
      const damaged = JSON.stringify({ ...old, version });
      data.set(DEMO_DB_KEY, damaged);
      const other = await import("../../src/lib/demoDb.ts?invalid=" + version);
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
    migrated = (await import("../../src/lib/demoDb.ts?c06")).loadDemoDb();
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
  const api = await import("../../src/lib/ordersApi.ts");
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
    const next = (await import("../../src/lib/demoDb.ts?v2")).loadDemoDb();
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
  const reloaded = (await import("../../src/lib/demoDb.ts?a01-reload")).loadDemoDb();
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
    const paidProbe = await import("../../src/lib/demoDb.ts?a01-forged-paid");
    assert.equal(paidProbe.saveDemoDb(paidProbe.loadDemoDb()), false);
    assert.match(paidProbe.$storageNotice.get(), /Invalid/);

    const forgedNoLock = JSON.parse(validRaw);
    forgedNoLock.orders[0].status = "in_progress";
    forgedNoLock.trades[0].fulfillment = "in_progress";
    delete forgedNoLock.trades[0].lock;
    data.set(DEMO_DB_KEY, JSON.stringify(forgedNoLock));
    const lockProbe = await import("../../src/lib/demoDb.ts?a01-forged-nolock");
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
  const { fetchAudit } = await import("../../src/lib/ordersApi.ts");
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
  const { summary } = await import("../../src/lib/trade.ts");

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
      const probe = await import(`../../src/lib/demoDb.ts?c04-${label}`);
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
  const { isExemptQuote } = await import("../../src/lib/trade.ts");
  const { canSetStatus, fetchAllOrdersForStaff, fetchMyOrders } = await import(
    "../../src/lib/ordersApi.ts"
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
  const reloadProbe = await import("../../src/lib/demoDb.ts?c02-cancelled-unpaid");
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
    const badProbe = await import("../../src/lib/demoDb.ts?c02-forged-unpaid");
    assert.equal(badProbe.saveDemoDb(badProbe.loadDemoDb()), false);
    assert.match(badProbe.$storageNotice.get(), /Invalid/);
  } finally {
    data.set(DEMO_DB_KEY, validRaw);
  }
});

test("C05 cancellation, fulfillment, and refund boundaries keep terminal records and payment facts separate", async () => {
  const { canSetStatus } = await import("../../src/lib/ordersApi.ts");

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
    const migrated = (
      await import("../../src/lib/demoDb.ts?c05-legacy-cancelled-paid")
    ).loadDemoDb();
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
    const failedMod = await import("../../src/lib/demoDb.ts?c06-fail-upgrade");
    failedMod.loadDemoDb();
    assert.equal(data.get(DEMO_DB_KEY), v1Raw);
    assert.match(failedMod.$storageNotice.get(), /save/);
    failWrite.mock.restore();

    // 2) Successful v1 -> v4 upgrade preserves originalStatus and never fabricates receipts
    const migrated = (await import("../../src/lib/demoDb.ts?c06-followup-upgrade")).loadDemoDb();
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
    const reloaded = (await import("../../src/lib/demoDb.ts?c06-followup-reload")).loadDemoDb();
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
    "../../src/lib/trade.ts"
  );
  const { isValidZeroApproval, isValidRevision, isValidLock } = await import(
    "../../src/lib/tradeValidation.ts"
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
    "../../src/lib/demoValidation.ts"
  );
  const { makeSeedState } = await import("../../src/lib/demoSeed.ts");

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
  const { validateQuoteSubmission } = await import("../../src/lib/quoteWorkflow.ts");
  const { makeSeedState } = await import("../../src/lib/demoSeed.ts");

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
  } = await import("../../src/components/shop/quoteDraft.ts");
  const { makeSeedState } = await import("../../src/lib/demoSeed.ts");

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
