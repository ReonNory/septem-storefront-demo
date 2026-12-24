import type { OrderStatus, UserRole } from "./config";
import type { CartItem } from "./cartStore";
import { $cart } from "./cartStore";
import type { UserProfile } from "./authStore";
import {
  isAdminRole,
  isStaffRole,
  loadDemoDb,
  lookupCatalogPrice,
  makeOrderNo,
  recalcOrderTotals,
  saveDemoDb,
  uuid,
  type DemoOrder,
  type DemoOrderItem,
} from "./demoDb";

export type OrderItemRecord = DemoOrderItem;
export type OrderRecord = DemoOrder;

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

function currentProfile() {
  const db = loadDemoDb();
  if (!db.activeUserId) return { db, profile: null };
  return { db, profile: db.profiles.find((p) => p.id === db.activeUserId) ?? null };
}

export async function createOrderFromCart(
  items: CartItem[],
  form: CheckoutFormInput,
): Promise<{
  ok: boolean;
  order?: { id: string };
  error?: string;
  recovery?: CheckoutRecovery;
  invalidKeys?: string[];
  changes?: OrderPriceChange[];
}> {
  const { db, profile } = currentProfile();
  if (!profile) {
    return { ok: false, recovery: "login", error: "Sign in (or pick a Demo role) to continue checkout." };
  }
  if (items.length === 0) {
    return { ok: false, error: "Your cart is empty." };
  }

  // Rolling 10-minute rate limit simulation (5 orders per account)
  const tenMinAgo = Date.now() - 10 * 60 * 1000;
  const recentOrders = db.orders.filter(
    (o) => o.user_id === profile.id && new Date(o.created_at).getTime() >= tenMinAgo,
  );
  if (recentOrders.length >= 5) {
    return {
      ok: false,
      error: "Demo rate limit reached: max 5 orders in 10 minutes. Reset demo data or wait.",
    };
  }

  // Validate against authoritative catalog prices
  const invalidKeys: string[] = [];
  const changes: OrderPriceChange[] = [];
  const resolved = items.map((item, index) => {
    const authPrice = lookupCatalogPrice({
      product_id: item.product_id,
      tier_name: item.tier_name,
      addon_name: item.addon_name,
      zone_name: item.zone_name,
    });
    if (!authPrice) {
      invalidKeys.push(item.item_key);
      return null;
    }

    let expectedUnit = authPrice.price;
    let expectedQuote = authPrice.quote;

    // Optional toggle from DemoSwitcher to let reviewers test price-change confirmation
    if (db.simulatePriceChange && index === 0 && !expectedQuote) {
      expectedUnit = Math.round((expectedUnit + 15) * 100) / 100;
    }

    if (expectedQuote !== item.is_quote || (!expectedQuote && Math.abs(expectedUnit - item.unit_price) > 0.001)) {
      changes.push({ index, unit_price: expectedUnit, is_quote: expectedQuote });
    }
    return { item, unit_price: expectedUnit, is_quote: expectedQuote };
  });

  if (invalidKeys.length > 0) {
    return { ok: false, invalidKeys };
  }
  if (changes.length > 0) {
    return { ok: false, changes };
  }

  // Atomic local commit: create order + remove only submitted cart rows
  const orderId = uuid();
  const createdAt = new Date().toISOString();
  const orderItems: DemoOrderItem[] = resolved.map((r) => ({
    id: uuid(),
    order_id: orderId,
    product_id: r!.item.product_id,
    product_name: r!.item.product_name,
    product_image: r!.item.product_image,
    tier_name: r!.item.tier_name,
    addon_name: r!.item.addon_name,
    zone_name: r!.item.zone_name,
    unit_price: r!.is_quote ? 0 : r!.unit_price,
    is_quote: r!.is_quote,
    price_confirmed: !r!.is_quote,
    quantity: r!.item.quantity,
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

  const submittedKeys = new Set(items.map((i) => i.item_key));
  db.orders.unshift(order);
  db.carts[profile.id] = (db.carts[profile.id] ?? []).filter((r) => !submittedKeys.has(r.item_key));
  saveDemoDb(db);

  $cart.set($cart.get().filter((i) => !submittedKeys.has(i.item_key)));
  return { ok: true, order: { id: order.id } };
}

export async function fetchMyOrders(
  userId: string,
): Promise<{ ok: boolean; orders: OrderRecord[]; signIn?: boolean; error?: string }> {
  const { db, profile } = currentProfile();
  if (!profile) return { ok: false, signIn: true, orders: [], error: "Please sign in to view your orders." };
  const orders = db.orders.filter((o) => o.user_id === userId);
  return { ok: true, orders };
}

export async function fetchOrderById(
  orderId: string,
): Promise<{ ok: boolean; order?: OrderRecord; signIn?: boolean; error?: string }> {
  const { db, profile } = currentProfile();
  if (!profile) return { ok: false, signIn: true, error: "Please sign in to view this order." };
  const order = db.orders.find((o) => o.id === orderId);
  if (!order) return { ok: false, error: "Order not found." };
  if (order.user_id !== profile.id && !isStaffRole(profile.role)) {
    return { ok: false, error: "Access denied for this order." };
  }
  return { ok: true, order };
}

export async function fetchAllOrdersForStaff(
  statusFilter?: OrderStatus | "all",
): Promise<{ ok: boolean; orders: OrderRecord[]; error?: string }> {
  const { db, profile } = currentProfile();
  if (!profile || !isStaffRole(profile.role)) {
    return { ok: false, orders: [], error: "Staff permissions required." };
  }
  const orders =
    statusFilter && statusFilter !== "all"
      ? db.orders.filter((o) => o.status === statusFilter)
      : db.orders;
  return { ok: true, orders };
}

export async function updateOrderByStaff(
  orderId: string,
  patch: { status?: OrderStatus; staff_note?: string },
): Promise<{ ok: boolean; order?: OrderRecord; error?: string }> {
  const { db, profile } = currentProfile();
  if (!profile || !isStaffRole(profile.role)) {
    return { ok: false, error: "Staff permissions required." };
  }
  const order = db.orders.find((o) => o.id === orderId);
  if (!order) return { ok: false, error: "Order not found." };
  if (patch.status !== undefined) order.status = patch.status;
  if (patch.staff_note !== undefined) order.staff_note = patch.staff_note;
  order.updated_at = new Date().toISOString();
  saveDemoDb(db);
  return { ok: true, order };
}

export async function updateOrderItemPriceByStaff(
  orderItemId: string,
  orderId: string,
  unitPrice: number,
  priceConfirmed: boolean,
): Promise<{ ok: boolean; order?: OrderRecord; error?: string }> {
  const { db, profile } = currentProfile();
  if (!profile || !isStaffRole(profile.role)) {
    return { ok: false, error: "Staff permissions required." };
  }
  const order = db.orders.find((o) => o.id === orderId);
  if (!order) return { ok: false, error: "Order not found." };
  const item = order.order_items.find((it) => it.id === orderItemId);
  if (!item) return { ok: false, error: "Order item not found." };
  if (!item.is_quote) return { ok: false, error: "Fixed-price items cannot be overwritten." };

  item.unit_price = Math.max(0, Math.round(Number(unitPrice || 0) * 100) / 100);
  item.price_confirmed = priceConfirmed;
  recalcOrderTotals(order);
  saveDemoDb(db);
  return { ok: true, order };
}

export async function fetchAllProfilesForAdmin(): Promise<{
  ok: boolean;
  profiles: UserProfile[];
  error?: string;
}> {
  const { db, profile } = currentProfile();
  if (!profile || !isAdminRole(profile.role)) {
    return { ok: false, profiles: [], error: "Admin permissions required (blocked for support & customers)." };
  }
  return { ok: true, profiles: db.profiles };
}

export async function updateUserRoleByAdmin(
  userId: string,
  role: UserRole,
): Promise<{ ok: boolean; profile?: UserProfile; error?: string }> {
  const { db, profile } = currentProfile();
  if (!profile || !isAdminRole(profile.role)) {
    return { ok: false, error: "Admin permissions required." };
  }
  const target = db.profiles.find((p) => p.id === userId);
  if (!target) return { ok: false, error: "User not found." };
  target.role = role;
  saveDemoDb(db);
  return { ok: true, profile: target };
}
