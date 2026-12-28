import type { UserProfile } from "./authStore";
import { $cart, type CartItem } from "./cartStore";
import type { OrderStatus, UserRole } from "./config";
import {
  isAdminRole,
  isStaffRole,
  lookupCatalogPrice,
  makeOrderNo,
  recalcOrderTotals,
  uuid,
  verifyPersistedSnapshotCurrent,
  type DemoCheckoutRequest,
  type DemoOrder,
  type DemoOrderItem,
} from "./demoDb";
import { buildCheckoutPayloadHash, isCheckoutRequestBoundToOrder } from "./demoValidation";
import { persistWorkflowState } from "./workflowCore";
import {
  appendAudit,
  buildOrderView,
  canSetStatus,
  loadActiveProfile,
  type OrderRecord,
} from "./orderView";
import {
  cancelOrderDirect,
  completeCancellation,
  createCancellationOperationId,
  haltOrderForCancellation,
  rejectCancellationRequest,
  requestCancellation,
  withdrawCancellationRequest,
  type CancellationWorkflowResult,
  type CompleteCancellationInput,
  type DirectCancelOrderInput,
  type DirectCancelOrderResult,
  type HaltOrderForCancellationInput,
  type RejectCancellationInput,
  type RequestCancellationInput,
  type WithdrawCancellationInput,
} from "./cancellationWorkflow";
import {
  createPaymentOperationId,
  parsePaymentUsdToCents,
  recordPayment,
  rejectPaymentCorrection,
  requestPaymentCorrection,
  reversePayment,
  startOrderWithException,
  type PaymentCorrectionResult,
  type RecordPaymentInput,
  type RecordPaymentResult,
  type RejectPaymentCorrectionInput,
  type RequestPaymentCorrectionInput,
  type ReversePaymentInput,
  type ReversePaymentResult,
  type StartOrderWithExceptionInput,
  type StartOrderWithExceptionResult,
} from "./paymentWorkflow";
import { acceptQuote, approveZero, publishQuote } from "./quoteWorkflow";
import {
  approveRefundRequest,
  createRefundOperationId,
  createRefundRequest,
  executeRefund,
  rejectRefundRequest,
  revokeRefundApproval,
  verifyRefundExecution,
  type ApproveRefundRequestInput,
  type CreateRefundRequestInput,
  type ExecuteRefundInput,
  type RefundWorkflowResult,
  type RejectRefundRequestInput,
  type RevokeRefundApprovalInput,
  type VerifyRefundExecutionInput,
} from "./refundWorkflow";
import {
  activeRefundBlocksTransitionError,
  blockingActiveRefundForStatus,
  PAYMENT_CHANNELS,
  quoteLines,
  REFUND_TYPES,
  tradeFor,
} from "./trade";

export type OrderItemRecord = DemoOrderItem;
export type { OrderRecord };

export interface CheckoutFormInput {
  character_name: string;
  server_region: string;
  discord_username: string;
  customer_note: string;
}

export type OrderPriceChange = {
  index: number;
  unit_price: number;
  is_quote: boolean;
};

export type CheckoutRecovery = "login" | "orders" | "cart";

export interface CheckoutOrderOptions {
  requestId?: string;
}

export function createCheckoutRequestId(): string {
  return `chk-op-${uuid()}`;
}

function isValidCheckoutItem(item: CartItem | undefined | null): item is CartItem {
  if (!item || typeof item !== "object") return false;
  return (
    typeof item.item_key === "string" &&
    item.item_key.trim().length > 0 &&
    Number.isInteger(item.product_id) &&
    Number.isInteger(item.quantity) &&
    item.quantity > 0 &&
    item.quantity <= 99 &&
    typeof item.unit_price === "number" &&
    Number.isFinite(item.unit_price) &&
    item.unit_price >= 0 &&
    typeof item.is_quote === "boolean" &&
    typeof item.product_name === "string" &&
    typeof item.product_image === "string" &&
    typeof item.tier_name === "string" &&
    typeof item.addon_name === "string" &&
    typeof item.zone_name === "string"
  );
}

type ResolvedCartLine = {
  item: CartItem;
  unit_price: number;
  is_quote: boolean;
  product_name: string;
  product_image: string;
};

function resolveCartItemsAgainstCatalog(items: CartItem[], simulatePriceChange: boolean) {
  const invalidKeys: string[] = [];
  const changes: OrderPriceChange[] = [];
  const resolved: ResolvedCartLine[] = [];
  let simulateNextFixed = simulatePriceChange;

  for (const [index, item] of items.entries()) {
    const authPrice = lookupCatalogPrice({
      product_id: item.product_id,
      tier_name: item.tier_name,
      addon_name: item.addon_name,
      zone_name: item.zone_name,
    });
    if (!authPrice) {
      invalidKeys.push(item.item_key);
      continue;
    }

    let expectedUnit = authPrice.price;
    const expectedQuote = authPrice.quote;

    // Optional toggle from DemoSwitcher to let reviewers test price-change confirmation
    if (simulateNextFixed && !expectedQuote) {
      simulateNextFixed = false;
      expectedUnit = Math.round((expectedUnit + 15) * 100) / 100;
    }

    if (
      expectedQuote !== item.is_quote ||
      (!expectedQuote && Math.abs(expectedUnit - item.unit_price) > 0.001)
    ) {
      changes.push({ index, unit_price: expectedUnit, is_quote: expectedQuote });
    }
    resolved.push({
      item,
      unit_price: expectedUnit,
      is_quote: expectedQuote,
      product_name: authPrice.product_name,
      product_image: authPrice.product_image,
    });
  }

  return { invalidKeys, changes, resolved };
}

export async function fetchAudit(orderId?: string) {
  const { db, profile } = loadActiveProfile();
  if (!profile || !isStaffRole(profile.role) || (!orderId && !isAdminRole(profile.role))) {
    return { ok: false, events: [] };
  }
  if (orderId !== undefined && !db.orders.some((order) => order.id === orderId)) {
    return { ok: false, events: [] };
  }
  const orderNumbers = new Map(db.orders.map((order) => [order.id, order.order_no]));
  const events = db.audit
    .filter(
      (event) =>
        orderId === undefined || (event.orderId === orderId && event.action !== "role.changed"),
    )
    .map((event) => ({
      ...event,
      orderNo: event.orderId ? orderNumbers.get(event.orderId) : undefined,
    }));
  return { ok: true, events };
}

export async function createOrderFromCart(
  items: CartItem[],
  form: CheckoutFormInput,
  options?: CheckoutOrderOptions,
): Promise<{
  ok: boolean;
  replayed?: boolean;
  order?: { id: string };
  error?: string;
  recovery?: CheckoutRecovery;
  invalidKeys?: string[];
  changes?: OrderPriceChange[];
}> {
  const staleError = verifyPersistedSnapshotCurrent();
  if (staleError) return { ok: false, error: staleError };

  const { db, profile } = loadActiveProfile();
  if (!profile) {
    return {
      ok: false,
      recovery: "login",
      error: "Sign in (or pick a Demo role) to continue checkout.",
    };
  }
  if (profile.role !== "customer") {
    return { ok: false, error: "Switch to Customer to place an order." };
  }
  if (!Array.isArray(items) || items.length === 0) {
    return { ok: false, error: "Your cart is empty." };
  }

  let requestId: string | undefined;
  if (options?.requestId !== undefined) {
    if (
      typeof options.requestId !== "string" ||
      !options.requestId.trim() ||
      options.requestId !== options.requestId.trim()
    ) {
      return { ok: false, error: "Invalid checkout request ID." };
    }
    requestId = options.requestId;
  }

  const submittedKeys = new Set<string>();
  for (const item of items) {
    if (!isValidCheckoutItem(item)) {
      return {
        ok: false,
        recovery: "cart",
        error: "Check cart item quantities (1–99) and details before submitting.",
      };
    }
    if (submittedKeys.has(item.item_key)) {
      return {
        ok: false,
        recovery: "cart",
        error: "Duplicate cart item detected. Refresh your cart and try again.",
      };
    }
    submittedKeys.add(item.item_key);
  }

  const payloadHash = buildCheckoutPayloadHash(items, form);
  if (requestId) {
    const existingReq = (db.checkoutRequests ?? []).find((entry) => entry.requestId === requestId);
    if (existingReq) {
      const replayStaleError = verifyPersistedSnapshotCurrent();
      if (replayStaleError) return { ok: false, error: replayStaleError };
      if (
        existingReq.userId === profile.id &&
        existingReq.payloadHash === payloadHash &&
        isCheckoutRequestBoundToOrder(db, existingReq)
      ) {
        return { ok: true, replayed: true, order: { id: existingReq.orderId } };
      }
      return {
        ok: false,
        error: "Checkout request ID was already used with different details.",
      };
    }
  }

  // Verify every submitted item matches a live row in the customer's persisted cart
  const cartRows = db.carts[profile.id] ?? [];
  const cartByKey = new Map(cartRows.map((row) => [row.item_key, row]));
  for (const item of items) {
    const stored = cartByKey.get(item.item_key);
    if (
      !stored ||
      stored.user_id !== profile.id ||
      stored.product_id !== item.product_id ||
      stored.tier_name !== item.tier_name ||
      stored.addon_name !== item.addon_name ||
      stored.zone_name !== item.zone_name ||
      stored.quantity !== item.quantity
    ) {
      return {
        ok: false,
        recovery: "cart",
        error:
          "Your cart has changed or was already submitted. Review your cart before trying again.",
      };
    }
  }

  // Rolling 10-minute rate limit simulation (5 orders per account)
  const tenMinAgo = Date.now() - 10 * 60 * 1000;
  const recentOrders = db.orders.filter(
    (order) => order.user_id === profile.id && new Date(order.created_at).getTime() >= tenMinAgo,
  );
  if (recentOrders.length >= 5) {
    return {
      ok: false,
      error: "Demo rate limit reached: max 5 orders in 10 minutes. Reset demo data or wait.",
    };
  }

  // Validate against authoritative catalog prices
  const { invalidKeys, changes, resolved } = resolveCartItemsAgainstCatalog(
    items,
    db.simulatePriceChange,
  );
  if (invalidKeys.length > 0) return { ok: false, invalidKeys };
  if (changes.length > 0) return { ok: false, changes };

  // Atomic local commit: create order + remove only submitted cart rows + record requestId
  const orderId = uuid();
  const createdAt = new Date().toISOString();
  const orderItems: DemoOrderItem[] = resolved.map((line) => ({
    id: uuid(),
    order_id: orderId,
    product_id: line.item.product_id,
    product_name: line.product_name,
    product_image: line.product_image,
    tier_name: line.item.tier_name,
    addon_name: line.item.addon_name,
    zone_name: line.item.zone_name,
    unit_price: line.is_quote ? 0 : line.unit_price,
    is_quote: line.is_quote,
    price_confirmed: !line.is_quote,
    quantity: line.item.quantity,
    created_at: createdAt,
  }));

  const order: DemoOrder = {
    id: orderId,
    order_no: makeOrderNo(),
    user_id: profile.id,
    customer_email: profile.email,
    status: "pending",
    subtotal: 0,
    has_quote_items: false,
    character_name: form.character_name.trim(),
    server_region: form.server_region.trim(),
    discord_username: form.discord_username.trim(),
    customer_note: form.customer_note.trim(),
    staff_note: "",
    created_at: createdAt,
    updated_at: createdAt,
    order_items: orderItems,
  };
  recalcOrderTotals(order);

  db.orders.unshift(order);
  db.trades.unshift(tradeFor(order, "checkout"));
  appendAudit(db, profile, {
    action: "order.created",
    orderId: order.id,
    subjectId: order.order_no,
    before: null,
    after: {
      status: order.status,
      lines: quoteLines(order),
      checkoutRequestId: requestId ?? null,
    },
    reason: "",
    internalNote: "",
  });
  db.carts[profile.id] = cartRows.filter((row) => !submittedKeys.has(row.item_key));
  if (requestId) {
    const checkoutRecord: DemoCheckoutRequest = {
      requestId,
      userId: profile.id,
      orderId: order.id,
      payloadHash,
      created_at: createdAt,
    };
    db.checkoutRequests = [...(db.checkoutRequests ?? []), checkoutRecord];
  }
  const persistError = persistWorkflowState(db);
  if (persistError) return { ok: false, error: persistError };

  $cart.set($cart.get().filter((item) => !submittedKeys.has(item.item_key)));
  return { ok: true, replayed: false, order: { id: order.id } };
}

export async function fetchMyOrders(
  userId: string,
): Promise<{ ok: boolean; orders: OrderRecord[]; signIn?: boolean; error?: string }> {
  const { db, profile } = loadActiveProfile();
  if (!profile) {
    return { ok: false, signIn: true, orders: [], error: "Please sign in to view your orders." };
  }
  if (userId !== profile.id) return { ok: false, orders: [], error: "Access denied." };
  const orders = db.orders
    .filter((order) => order.user_id === userId)
    .map((order) => buildOrderView(db, order));
  return { ok: true, orders };
}

export async function fetchOrderById(
  orderId: string,
): Promise<{ ok: boolean; order?: OrderRecord; signIn?: boolean; error?: string }> {
  const { db, profile } = loadActiveProfile();
  if (!profile) return { ok: false, signIn: true, error: "Please sign in to view this order." };
  const order = db.orders.find((entry) => entry.id === orderId);
  if (!order) return { ok: false, error: "Order not found." };
  if (order.user_id !== profile.id && !isStaffRole(profile.role)) {
    return { ok: false, error: "Access denied for this order." };
  }
  return { ok: true, order: buildOrderView(db, order, isStaffRole(profile.role)) };
}

export async function fetchAllOrdersForStaff(
  statusFilter?: OrderStatus | "all",
): Promise<{ ok: boolean; orders: OrderRecord[]; error?: string }> {
  const { db, profile } = loadActiveProfile();
  if (!profile || !isStaffRole(profile.role)) {
    return { ok: false, orders: [], error: "Staff permissions required." };
  }
  const orders =
    statusFilter && statusFilter !== "all"
      ? db.orders.filter((order) => order.status === statusFilter)
      : db.orders;
  return { ok: true, orders: orders.map((order) => buildOrderView(db, order, true)) };
}

export async function updateOrderByStaff(
  orderId: string,
  patch: { status?: OrderStatus; staff_note?: string; reason?: string },
): Promise<{ ok: boolean; order?: OrderRecord; error?: string }> {
  const { db, profile } = loadActiveProfile();
  if (!profile || !isStaffRole(profile.role)) {
    return { ok: false, error: "Staff permissions required." };
  }
  const order = db.orders.find((entry) => entry.id === orderId);
  if (!order) return { ok: false, error: "Order not found." };

  const before = { status: order.status, note: order.staff_note };
  const trade = db.trades.find((entry) => entry.orderId === orderId);
  if (!trade) return { ok: false, error: "Order trade record not found." };

  if (patch.status === "cancelled" && order.status !== "cancelled" && !patch.reason?.trim()) {
    return { ok: false, error: "Enter a cancellation reason." };
  }
  if (patch.status !== undefined) {
    if (patch.status === "completed" && order.status !== "completed") {
      const blockingRefund = blockingActiveRefundForStatus(trade.refunds, "completed");
      if (blockingRefund) {
        return {
          ok: false,
          error: activeRefundBlocksTransitionError(blockingRefund, "completed"),
        };
      }
    }
    if (!canSetStatus(buildOrderView(db, order, true), patch.status)) {
      return {
        ok: false,
        error: "Check the current status and confirm outstanding quotes before advancing.",
      };
    }
    order.status = patch.status;
  }
  if (patch.staff_note !== undefined) order.staff_note = patch.staff_note;
  if (before.status === order.status && before.note === order.staff_note) {
    return { ok: true, order: buildOrderView(db, order, true) };
  }

  if (before.status !== order.status && order.status !== "paid") {
    trade.fulfillment = order.status;
  }

  appendAudit(db, profile, {
    action: "order.updated",
    orderId,
    subjectId: order.order_no,
    before,
    after: { status: order.status, note: order.staff_note, lock: trade.lock },
    reason: patch.reason?.trim() ?? "",
    internalNote: order.staff_note,
  });
  order.updated_at = new Date().toISOString();
  const persistError = persistWorkflowState(db);
  if (persistError) return { ok: false, error: persistError };
  return { ok: true, order: buildOrderView(db, order, true) };
}

export async function fetchAllProfilesForAdmin(): Promise<{
  ok: boolean;
  profiles: UserProfile[];
  error?: string;
}> {
  const { db, profile } = loadActiveProfile();
  if (!profile || !isAdminRole(profile.role)) {
    return {
      ok: false,
      profiles: [],
      error: "Admin permissions required (blocked for support & customers).",
    };
  }
  return { ok: true, profiles: db.profiles };
}

export async function updateUserRoleByAdmin(
  userId: string,
  role: UserRole,
  reason = "",
): Promise<{ ok: boolean; profile?: UserProfile; error?: string }> {
  const { db, profile } = loadActiveProfile();
  if (!profile || !isAdminRole(profile.role)) {
    return { ok: false, error: "Admin permissions required." };
  }
  const target = db.profiles.find((entry) => entry.id === userId);
  if (!target) return { ok: false, error: "User not found." };
  if (profile.id === userId) return { ok: false, error: "You cannot change your own role." };
  if (
    !["admin", "customer", "support", "booster"].includes(role) ||
    !reason.trim() ||
    role === target.role
  ) {
    return { ok: false, error: "Choose a different valid role and enter a reason." };
  }
  appendAudit(db, profile, {
    action: "role.changed",
    orderId: null,
    subjectId: userId,
    before: { role: target.role },
    after: { role },
    reason: reason.trim(),
    internalNote: "",
  });
  target.role = role;
  const persistError = persistWorkflowState(db);
  if (persistError) return { ok: false, error: persistError };
  return { ok: true, profile: target };
}

export {
  acceptQuote,
  approveRefundRequest,
  approveZero,
  cancelOrderDirect,
  canSetStatus,
  completeCancellation,
  createCancellationOperationId,
  createPaymentOperationId,
  createRefundOperationId,
  createRefundRequest,
  executeRefund,
  haltOrderForCancellation,
  parsePaymentUsdToCents,
  PAYMENT_CHANNELS,
  publishQuote,
  recordPayment,
  REFUND_TYPES,
  rejectCancellationRequest,
  rejectPaymentCorrection,
  rejectRefundRequest,
  requestCancellation,
  requestPaymentCorrection,
  reversePayment,
  revokeRefundApproval,
  startOrderWithException,
  verifyRefundExecution,
  withdrawCancellationRequest,
};
export type {
  ApproveRefundRequestInput,
  CancellationWorkflowResult,
  CompleteCancellationInput,
  CreateRefundRequestInput,
  DirectCancelOrderInput,
  DirectCancelOrderResult,
  ExecuteRefundInput,
  HaltOrderForCancellationInput,
  PaymentCorrectionResult,
  RecordPaymentInput,
  RecordPaymentResult,
  RefundWorkflowResult,
  RejectCancellationInput,
  RejectPaymentCorrectionInput,
  RejectRefundRequestInput,
  RequestCancellationInput,
  RequestPaymentCorrectionInput,
  ReversePaymentInput,
  ReversePaymentResult,
  RevokeRefundApprovalInput,
  StartOrderWithExceptionInput,
  StartOrderWithExceptionResult,
  VerifyRefundExecutionInput,
  WithdrawCancellationInput,
};
