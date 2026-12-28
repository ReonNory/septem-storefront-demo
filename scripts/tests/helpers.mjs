import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { beforeEach } from "node:test";

const HOOK_KEY = Symbol.for("septem.demo.ts.hooks");
if (!globalThis[HOOK_KEY]) {
  // Load the storefront's TS modules with Node 24, without starting Astro.
  registerHooks({
    resolve(specifier, context, next) {
      if (specifier === "@/data/products.json") {
        return {
          shortCircuit: true,
          url: new URL("../../src/data/products.json", import.meta.url).href,
          importAttributes: { type: "json" },
        };
      }
      if (/^(?:\.\.?\/)+[\w/-]+$/.test(specifier)) return next(`${specifier}.ts`, context);
      return next(specifier, context);
    },
  });
  globalThis[HOOK_KEY] = true;
}

export const data = new Map();
if (!globalThis.window?.localStorage) {
  globalThis.window = {
    localStorage: {
      getItem: (key) => data.get(key) ?? null,
      setItem: (key, value) => data.set(key, value),
      removeItem: (key) => data.delete(key),
    },
  };
}

export const { paymentFacts } = await import("../../src/lib/trade.ts");
export const { buildOrderView } = await import("../../src/lib/orderView.ts");
export const { countStaffQueues, matchesStaffQueue, summarizeLifecycleDimensions } = await import(
  "../../src/lib/staffQueue.ts"
);
export const { loadDemoDb, saveDemoDb, DEMO_DB_KEY, $storageNotice, demoIdentities } = await import(
  "../../src/lib/demoDb.ts"
);
export const { validState: isPersistedStateValid, validLedger: isPersistedLedgerValid } =
  await import("../../src/lib/demoValidation.ts");
export const { switchDemoRole, resetAllDemoData, loadExceptionScenarios } = await import(
  "../../src/lib/authStore.ts"
);
export const { $cart, addToCart } = await import("../../src/lib/cartStore.ts");
export const {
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
} = await import("../../src/lib/ordersApi.ts");

export const form = {
  character_name: "Sam",
  server_region: "EU",
  discord_username: "sam",
  customer_note: "",
};

const BEFORE_EACH_KEY = Symbol.for("septem.demo.beforeEach");
export function ensureDemoBeforeEach() {
  if (globalThis[BEFORE_EACH_KEY]) return;
  globalThis[BEFORE_EACH_KEY] = true;
  beforeEach(async () => {
    $storageNotice.set("");
    await resetAllDemoData();
  });
}

export function paymentAt(db, index = 0) {
  const order = db.orders[index];
  return paymentFacts(
    order,
    db.trades.find((trade) => trade.orderId === order.id),
  ).payment;
}

export function legacyLedger(db, version) {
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

export function rows(o, prices) {
  return prices.map((cents, i) => ({ id: o.order_items[i].id, cents, reason: "Negotiated Price" }));
}

export async function fixture(prices) {
  const db = loadDemoDb(),
    o = db.orders[0];
  o.order_items = prices.map((v, i) => ({
    ...o.order_items[0],
    id: `test-${i}`,
    unit_price: v,
    quantity: 1,
  }));
  o.subtotal = prices.reduce((x, y) => x + y, 0);
  o.has_quote_items = false;
  saveDemoDb(db);
  await switchDemoRole("support");
  return o;
}

export function assertPersistedSnapshotValid() {
  const raw = window.localStorage.getItem(DEMO_DB_KEY);
  assert.equal(typeof raw, "string");
  const parsed = JSON.parse(raw);
  assert.equal(isPersistedStateValid(parsed), true, "persisted snapshot must pass validState");
  assert.equal(isPersistedLedgerValid(parsed), true, "persisted snapshot must pass validLedger");
  return parsed;
}

export function assertPayloadHidesInternal(payload, forbiddenTokens = []) {
  const serialized = JSON.stringify(payload);
  for (const token of forbiddenTokens) {
    assert.equal(
      serialized.includes(token),
      false,
      `customer payload leaked forbidden token: ${token}`,
    );
  }
}

export async function createPaidFixedOrderFixture({
  payCentsList = [8900],
  channel = "Stripe (Demo)",
  startService = false,
} = {}) {
  await switchDemoRole("customer");
  const checkout = await createOrderFromCart($cart.get(), form);
  assert.equal(checkout.ok, true);
  const orderId = checkout.order.id;

  await switchDemoRole("support");
  const receipts = [];
  for (const cents of payCentsList) {
    const paid = recordPayment({
      orderId,
      quoteVersion: 0,
      operationId: createPaymentOperationId(),
      cents,
      channel,
    });
    assert.equal(paid.ok, true, paid.error);
    receipts.push(paid.receipt);
  }

  if (startService) {
    const started = await updateOrderByStaff(orderId, { status: "in_progress" });
    assert.equal(started.ok, true, started.error);
  }

  assertPersistedSnapshotValid();
  return { orderId, receipts, quoteVersion: 0 };
}
