import { atom } from "nanostores";
import { loadDemoDb, saveDemoDb, uuid, type DemoCartRow } from "./demoDb";

export interface CartItem {
  id?: string;
  item_key: string;
  product_id: number;
  product_name: string;
  product_image: string;
  tier_name: string;
  addon_name: string;
  zone_name: string;
  unit_price: number;
  is_quote: boolean;
  quantity: number;
}

export interface AddCartInput {
  product_id: number;
  product_name: string;
  product_image: string;
  tier_name?: string;
  addon_name?: string;
  zone_name?: string;
  unit_price: number;
  is_quote?: boolean;
  quantity?: number;
}

export interface CartMergeNotice {
  guestItemCount: number;
  existingItemCount: number;
  totalItemCount: number;
}

const LOCAL_CART_KEY = "septem_demo_guest_cart_v1";
const MERGE_NOTICE_KEY = "septem_demo_cart_merge_notice_v1";

function readMergeNotice(): CartMergeNotice | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(MERGE_NOTICE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed.guestItemCount === "number" &&
      typeof parsed.existingItemCount === "number" &&
      typeof parsed.totalItemCount === "number"
    ) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function writeMergeNotice(notice: CartMergeNotice | null) {
  if (typeof window === "undefined") return;
  try {
    if (!notice) window.sessionStorage.removeItem(MERGE_NOTICE_KEY);
    else window.sessionStorage.setItem(MERGE_NOTICE_KEY, JSON.stringify(notice));
  } catch {
    // Ignore
  }
}

export const $cart = atom<CartItem[]>([]);
export const $cartLoading = atom<boolean>(false);
export const $cartToast = atom<string | null>(null);
export const $cartMergeNotice = atom<CartMergeNotice | null>(readMergeNotice());

export function dismissCartMergeNotice() {
  writeMergeNotice(null);
  $cartMergeNotice.set(null);
}

let activeUserId: string | null = null;
let toastTimer: ReturnType<typeof setTimeout> | null = null;

export function makeCartKey(parts: {
  product_id: number;
  zone_name?: string;
  tier_name?: string;
  addon_name?: string;
}): string {
  return [
    parts.product_id,
    (parts.zone_name || "").trim(),
    (parts.tier_name || "").trim(),
    (parts.addon_name || "").trim(),
  ].join("|");
}

export function showCartToast(message: string) {
  $cartToast.set(message);
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $cartToast.set(null), 2600);
}

export function readLocalCart(): CartItem[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(LOCAL_CART_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (i) => i && typeof i.product_id === "number" && typeof i.item_key === "string" && i.quantity > 0,
    );
  } catch {
    return [];
  }
}

function writeLocalCart(items: CartItem[]) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(LOCAL_CART_KEY, JSON.stringify(items));
  } catch {
    // Ignore
  }
}

export function clearLocalCart() {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(LOCAL_CART_KEY);
  } catch {
    // Ignore
  }
}

function rowToItem(row: DemoCartRow): CartItem {
  return {
    id: row.id,
    item_key: row.item_key,
    product_id: row.product_id,
    product_name: row.product_name,
    product_image: row.product_image,
    tier_name: row.tier_name,
    addon_name: row.addon_name,
    zone_name: row.zone_name,
    unit_price: row.unit_price,
    is_quote: row.is_quote,
    quantity: row.quantity,
  };
}

export function initGuestCart() {
  activeUserId = null;
  dismissCartMergeNotice();
  $cart.set(readLocalCart());
}

export async function syncCartForUser(userId: string) {
  activeUserId = userId;
  $cartLoading.set(true);
  try {
    const db = loadDemoDb();
    const rows = db.carts[userId] ?? [];
    const serverMap = new Map<string, DemoCartRow>();
    for (const row of rows) serverMap.set(row.item_key, row);

    const guestItems = readLocalCart();
    if (guestItems.length > 0) {
      const existingItemCount = rows.reduce((s, i) => s + i.quantity, 0);
      const guestItemCount = guestItems.reduce((s, i) => s + i.quantity, 0);

      for (const g of guestItems) {
        const existing = serverMap.get(g.item_key);
        const mergedQty = Math.min(99, (existing?.quantity || 0) + g.quantity);
        serverMap.set(g.item_key, {
          id: existing?.id || uuid(),
          user_id: userId,
          item_key: g.item_key,
          product_id: g.product_id,
          product_name: g.product_name,
          product_image: g.product_image,
          tier_name: g.tier_name,
          addon_name: g.addon_name,
          zone_name: g.zone_name,
          unit_price: g.is_quote ? 0 : g.unit_price,
          is_quote: g.is_quote,
          quantity: mergedQty,
          created_at: existing?.created_at || new Date().toISOString(),
        });
      }

      const mergedRows = Array.from(serverMap.values());
      db.carts[userId] = mergedRows;
      saveDemoDb(db);
      clearLocalCart();

      const totalItemCount = mergedRows.reduce((s, i) => s + i.quantity, 0);
      const notice: CartMergeNotice = { guestItemCount, existingItemCount, totalItemCount };
      writeMergeNotice(notice);
      $cartMergeNotice.set(notice);
      $cart.set(mergedRows.map(rowToItem));

      showCartToast(
        existingItemCount > 0
          ? `Merged ${guestItemCount} guest item(s) with ${existingItemCount} saved item(s).`
          : "Your guest cart was synced to your demo account.",
      );
    } else {
      $cart.set(rows.map(rowToItem));
    }
  } finally {
    $cartLoading.set(false);
  }
}

export async function addToCart(
  input: AddCartInput,
): Promise<{ ok: boolean; error?: string; limitExceeded?: boolean }> {
  const tier_name = (input.tier_name || "").trim();
  const addon_name = (input.addon_name || "").trim();
  const zone_name = (input.zone_name || "").trim();
  const is_quote = Boolean(input.is_quote);
  const unit_price = is_quote ? 0 : Number(input.unit_price || 0);
  const addQty = Math.max(1, Math.min(99, input.quantity || 1));
  const item_key = makeCartKey({ product_id: input.product_id, zone_name, tier_name, addon_name });

  const current = $cart.get();
  const existing = current.find((i) => i.item_key === item_key);
  const nextQty = (existing?.quantity || 0) + addQty;
  if (nextQty > 99) return { ok: false, limitExceeded: true };

  const nextItem: CartItem = {
    id: existing?.id || (activeUserId ? uuid() : undefined),
    item_key,
    product_id: input.product_id,
    product_name: input.product_name,
    product_image: input.product_image,
    tier_name,
    addon_name,
    zone_name,
    unit_price,
    is_quote,
    quantity: nextQty,
  };

  if (activeUserId) {
    const db = loadDemoDb();
    const rows = db.carts[activeUserId] ?? [];
    const nextRow: DemoCartRow = {
      id: nextItem.id!,
      user_id: activeUserId,
      item_key,
      product_id: nextItem.product_id,
      product_name: nextItem.product_name,
      product_image: nextItem.product_image,
      tier_name,
      addon_name,
      zone_name,
      unit_price,
      is_quote,
      quantity: nextQty,
      created_at: new Date().toISOString(),
    };
    const nextRows = existing
      ? rows.map((r) => (r.item_key === item_key ? nextRow : r))
      : [...rows, nextRow];
    db.carts[activeUserId] = nextRows;
    saveDemoDb(db);
  }

  const nextList = existing
    ? current.map((i) => (i.item_key === item_key ? nextItem : i))
    : [...current, nextItem];

  $cart.set(nextList);
  if (!activeUserId) writeLocalCart(nextList);
  showCartToast(`Added "${input.product_name}" to cart`);
  return { ok: true };
}

export async function updateCartQuantity(itemKey: string, quantity: number) {
  if (quantity <= 0) return removeCartItem(itemKey);
  const safeQty = Math.min(99, Math.max(1, quantity));
  const current = $cart.get();
  if (!current.some((i) => i.item_key === itemKey)) return;

  if (activeUserId) {
    const db = loadDemoDb();
    db.carts[activeUserId] = (db.carts[activeUserId] ?? []).map((r) =>
      r.item_key === itemKey ? { ...r, quantity: safeQty } : r,
    );
    saveDemoDb(db);
  }

  const nextList = current.map((i) => (i.item_key === itemKey ? { ...i, quantity: safeQty } : i));
  $cart.set(nextList);
  if (!activeUserId) writeLocalCart(nextList);
}

export async function removeCartItem(itemKey: string) {
  const current = $cart.get();
  if (activeUserId) {
    const db = loadDemoDb();
    db.carts[activeUserId] = (db.carts[activeUserId] ?? []).filter((r) => r.item_key !== itemKey);
    saveDemoDb(db);
  }
  const nextList = current.filter((i) => i.item_key !== itemKey);
  $cart.set(nextList);
  if (!activeUserId) writeLocalCart(nextList);
}

export async function clearCart() {
  if (activeUserId) {
    const db = loadDemoDb();
    db.carts[activeUserId] = [];
    saveDemoDb(db);
  }
  $cart.set([]);
  clearLocalCart();
  dismissCartMergeNotice();
}

export function getCartSummary(items: CartItem[]) {
  let totalCount = 0;
  let subtotal = 0;
  let hasQuoteItems = false;

  for (const item of items) {
    totalCount += item.quantity;
    if (item.is_quote) hasQuoteItems = true;
    else subtotal += item.unit_price * item.quantity;
  }

  return {
    totalCount,
    subtotal: Math.round(subtotal * 100) / 100,
    hasQuoteItems,
  };
}
