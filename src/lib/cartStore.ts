import { atom } from "nanostores";
import {
  $storageNotice,
  storageError,
  type DemoState,
  loadDemoDb,
  saveDemoDb,
  uuid,
  type DemoCartRow,
} from "./demoDb";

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

function writeLocalCart(items: CartItem[]) {
  const db = loadDemoDb();
  db.guestCart = items;
  return saveDemoDb(db);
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
  $cart.set(loadDemoDb().guestCart);
}

const mergeLimit = "Merge exceeds 99 per item. Reduce the guest quantity and try again.";

// Stage both carts and the identity in one detached snapshot. Publish the
// new session only after a single successful localStorage write.
export function activateCart(db: DemoState, userId: string, switching: boolean) {
  const rows = db.carts[userId] ?? [];
  const merged = new Map(rows.map((row) => [row.item_key, row]));
  const guest = db.guestCart;
  for (const item of guest) {
    const existing = merged.get(item.item_key);
    const quantity = (existing?.quantity ?? 0) + item.quantity;
    if (quantity > 99) {
      $storageNotice.set(mergeLimit);
      return false;
    }
    merged.set(item.item_key, {
      ...item,
      id: existing?.id ?? uuid(),
      user_id: userId,
      quantity,
      created_at: existing?.created_at ?? new Date().toISOString(),
    });
  }

  const next = Array.from(merged.values());
  if (switching || guest.length) {
    db.activeUserId = userId;
    db.carts[userId] = next;
    db.guestCart = [];
    if (!saveDemoDb(db)) return false;
  }
  if ($storageNotice.get() === mergeLimit) $storageNotice.set("");
  activeUserId = userId;
  $cart.set(next.map(rowToItem));
  if (switching) dismissCartMergeNotice();
  if (guest.length) {
    const guestItemCount = getCartSummary(guest).totalCount;
    const existingItemCount = getCartSummary(rows).totalCount;
    const notice = {
      guestItemCount,
      existingItemCount,
      totalItemCount: guestItemCount + existingItemCount,
    };
    writeMergeNotice(notice);
    $cartMergeNotice.set(notice);
    showCartToast(
      existingItemCount
        ? `Merged ${guestItemCount} guest item(s) with ${existingItemCount} saved item(s).`
        : "Your guest cart was synced to your demo account.",
    );
  }
  return true;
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
    id: existing?.id,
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
    nextItem.id ??= uuid();
    const nextRow: DemoCartRow = {
      id: nextItem.id,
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
    if (!saveDemoDb(db)) return { ok: false, error: storageError() };
  }

  const nextList = existing
    ? current.map((i) => (i.item_key === item_key ? nextItem : i))
    : [...current, nextItem];

  if (!activeUserId && !writeLocalCart(nextList)) return { ok: false, error: storageError() };
  $cart.set(nextList);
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
    if (!saveDemoDb(db)) return;
  }

  const nextList = current.map((i) => (i.item_key === itemKey ? { ...i, quantity: safeQty } : i));
  if (!activeUserId && !writeLocalCart(nextList)) return;
  $cart.set(nextList);
}

export async function removeCartItem(itemKey: string) {
  const current = $cart.get();
  if (activeUserId) {
    const db = loadDemoDb();
    db.carts[activeUserId] = (db.carts[activeUserId] ?? []).filter((r) => r.item_key !== itemKey);
    if (!saveDemoDb(db)) return;
  }
  const nextList = current.filter((i) => i.item_key !== itemKey);
  if (!activeUserId && !writeLocalCart(nextList)) return;
  $cart.set(nextList);
}

export async function clearCart() {
  if (activeUserId) {
    const db = loadDemoDb();
    db.carts[activeUserId] = [];
    if (!saveDemoDb(db)) return;
  }
  if (!activeUserId && !writeLocalCart([])) return;
  $cart.set([]);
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
