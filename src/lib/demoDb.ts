import { atom } from "nanostores";
import products from "@/data/products.json";
import type { CartItem } from "./cartStore";
import { forEachSelection, selectionKey } from "./catalogSelections.mjs";
import type { OrderStatus, UserRole } from "./config";
import { demoIdentities, makeSeedState, nowIso, upgradeLegacyState } from "./demoSeed";
import { makeExceptionScenariosState } from "./demoScenarios";
import {
  isValidPaymentForOrder,
  validGuestCartLines,
  validLedger,
  validLine,
  validState,
} from "./demoValidation";
import { isExemptQuote, orderTotals, type Audit, type Trade, type PaymentState } from "./trade";

export interface DemoProfile {
  id: string;
  email: string;
  display_name: string;
  role: UserRole;
  discord_id: string | null;
  discord_username: string;
  avatar_url: string;
  created_at: string;
}

export interface DemoCartRow {
  id: string;
  user_id: string;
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
  created_at: string;
}

export interface DemoOrderItem {
  id: string;
  order_id: string;
  product_id: number;
  product_name: string;
  product_image: string;
  tier_name: string;
  addon_name: string;
  zone_name: string;
  unit_price: number;
  is_quote: boolean;
  price_confirmed: boolean;
  quantity: number;
  created_at: string;
}

export interface DemoOrder {
  id: string;
  order_no: string;
  user_id: string;
  customer_email: string;
  status: OrderStatus;
  subtotal: number;
  has_quote_items: boolean;
  character_name: string;
  server_region: string;
  discord_username: string;
  customer_note: string;
  staff_note: string;
  created_at: string;
  updated_at: string;
  order_items: DemoOrderItem[];
}

export interface LegacyState {
  version: 1;
  activeUserId: string | null;
  simulatePriceChange: boolean;
  profiles: DemoProfile[];
  passwords: Record<string, string>;
  guestCart: CartItem[];
  carts: Record<string, DemoCartRow[]>;
  favorites: Record<string, number[]>;
  orders: DemoOrder[];
}

export interface DemoCheckoutRequest {
  requestId: string;
  userId: string;
  orderId: string;
  payloadHash: string;
  created_at: string;
}

export interface DemoState extends Omit<LegacyState, "version"> {
  version: 4;
  trades: Trade[];
  audit: Audit[];
  checkoutRequests?: DemoCheckoutRequest[];
}

// Keep the storage key stable for migration and stale-tab detection.
export const DEMO_DB_KEY = "septem_demo_db_v1";

export interface CatalogSelection {
  price: number;
  quote: boolean;
  product_name: string;
  product_image: string;
}

// Authoritative simulated server price table built directly from src/data/products.json
const PRICE_TABLE = new Map<string, CatalogSelection>();
for (const product of products as Record<string, unknown>[]) {
  const productName = typeof product.name === "string" ? product.name : "";
  const productImage = typeof product.image === "string" ? product.image : "";
  forEachSelection(
    product,
    (
      option: { price: number; quote?: boolean },
      tier: string,
      zone = "",
      addon?: { name: string; price: number },
    ) => {
      const key = selectionKey({
        product_id: Number(product.id),
        tier_name: tier,
        addon_name: addon?.name ?? "",
        zone_name: zone,
      });
      const quote = Boolean(option.quote);
      const price = quote
        ? 0
        : Math.round((Number(option.price || 0) + Number(addon?.price || 0)) * 100) / 100;
      PRICE_TABLE.set(key, {
        price,
        quote,
        product_name: productName,
        product_image: productImage,
      });
    },
  );
}

export function lookupCatalogPrice(parts: {
  product_id: number;
  tier_name: string;
  addon_name: string;
  zone_name: string;
}) {
  return PRICE_TABLE.get(selectionKey(parts)) ?? null;
}

export function uuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `demo-${Math.random().toString(36).slice(2, 10)}-${Date.now().toString(36)}`;
}

export const $storageNotice = atom("");
export const saveError =
  "Could not save demo data. Allow site storage or free up space, then retry.";
export const storageError = () => $storageNotice.get() || saveError;

// Each page edits the snapshot it displayed. A storage event can arrive after
// a click, so check the actual value again immediately before every write.
export const staleNotice = "Demo data changed in another tab. Reload before making changes.";
const legacyCartKey = "septem_demo_guest_cart_v1";
const SUPPORTED_VERSIONS = new Set([1, 2, 3, 4]);

let snapshot: string | null | undefined;
let readOnly = "";

export function hasExternalChanges(): boolean {
  if (typeof window === "undefined" || snapshot === undefined) return false;
  try {
    return window.localStorage.getItem(DEMO_DB_KEY) !== snapshot;
  } catch {
    return false;
  }
}

export function checkForExternalChanges() {
  if (snapshot === undefined) return;
  try {
    if (window.localStorage.getItem(DEMO_DB_KEY) !== snapshot) $storageNotice.set(staleNotice);
  } catch {
    $storageNotice.set(saveError);
  }
}

export function verifyPersistedSnapshotCurrent(): string | null {
  if (typeof window === "undefined") return null;
  if (readOnly) {
    $storageNotice.set(readOnly);
    return readOnly;
  }
  if (snapshot === undefined) return null;
  try {
    if (window.localStorage.getItem(DEMO_DB_KEY) !== snapshot) {
      $storageNotice.set(staleNotice);
      return staleNotice;
    }
    return null;
  } catch {
    $storageNotice.set(saveError);
    return saveError;
  }
}

function readLegacyCart(): CartItem[] {
  const raw = window.localStorage.getItem(legacyCartKey);
  if (raw === null) return [];
  try {
    const lines = JSON.parse(raw);
    if (validGuestCartLines(lines)) return lines;
  } catch {
    // An invalid guest cart should not discard valid profiles and orders.
  }
  $storageNotice.set("Invalid guest cart. Your saved orders are unchanged.");
  return [];
}

type StoredSnapshotResult =
  | { status: "ready"; state: DemoState }
  | { status: "migrated"; state: DemoState }
  | { status: "unsupported" }
  | { status: "invalid" };

type LegacyTrade = Omit<Trade, "paymentEvidence" | "migratedStatus"> & { payment: PaymentState };
type LegacyLedger = Omit<DemoState, "version" | "trades"> & {
  version: 2 | 3;
  trades: LegacyTrade[];
};

function migrateLedger(old: LegacyLedger): DemoState | null {
  if (!Array.isArray(old.trades)) return null;
  const orders = new Map(old.orders.map((order) => [order.id, order]));
  const trades: Trade[] = [];
  for (const row of old.trades) {
    if ("paymentEvidence" in row || "migratedStatus" in row) return null;
    const { payment, ...rest } = row;
    const order = orders.get(row.orderId);
    if (!order || !Array.isArray(row.quotes)) return null;
    if (old.version === 2 && (row.quotes.length || row.lock)) return null;
    if (!Array.isArray(row.payments) || row.payments.length) return null;
    if (payment === "paid" || payment === "partial") return null;
    const trade: Trade = {
      ...rest,
      migratedStatus: order.status,
      paymentEvidence: payment === "unverified" ? "unverified" : "verified",
    };
    if (!isValidPaymentForOrder(order.status, payment, isExemptQuote(order, trade))) return null;
    trades.push(trade);
  }
  return { ...old, version: 4, trades };
}

function parseStoredSnapshot(raw: string): StoredSnapshotResult {
  try {
    const parsed = JSON.parse(raw);
    if (parsed?.version != null && !SUPPORTED_VERSIONS.has(parsed.version)) {
      return { status: "unsupported" };
    }
    if (!validState(parsed)) return { status: "invalid" };
    if (parsed.version === 1) {
      if ("audit" in parsed || "trades" in parsed) return { status: "invalid" };
      const state = upgradeLegacyState(parsed, "v1");
      if (validLedger(state)) return { status: "migrated", state };
    } else if (validGuestCartLines(parsed.guestCart)) {
      if (parsed.version === 4 && validLedger(parsed)) return { status: "ready", state: parsed };
      if (parsed.version === 2 || parsed.version === 3) {
        const state = migrateLedger(parsed);
        if (state && validLedger(state)) return { status: "migrated", state };
      }
    }
  } catch {
    // Preserve unreadable data until an explicit reset.
  }
  return { status: "invalid" };
}

export function loadDemoDb(): DemoState {
  if (typeof window === "undefined") return makeSeedState();
  if (readOnly) return makeSeedState();
  if (snapshot === undefined) {
    try {
      snapshot = window.localStorage.getItem(DEMO_DB_KEY);
    } catch {
      readOnly = "Site storage unavailable. Enable storage and reload. Changes cannot be saved.";
      $storageNotice.set(readOnly);
      return makeSeedState();
    }
  }

  let migratedState: DemoState | undefined;

  if (snapshot !== null) {
    const parsed = parseStoredSnapshot(snapshot);
    if (parsed.status === "ready") return parsed.state;
    if (parsed.status === "unsupported") {
      readOnly = "Unsupported data version. Your data is preserved. Reset Demo Data to replace it.";
      $storageNotice.set(readOnly);
      return makeSeedState();
    }
    if (parsed.status === "invalid") {
      readOnly = "Invalid demo data. Original preserved. Showing read-only samples until reset.";
      $storageNotice.set(readOnly);
      return makeSeedState();
    }
    migratedState = parsed.state;
  }

  if (migratedState && validGuestCartLines(migratedState.guestCart)) {
    saveDemoDb(migratedState);
    return migratedState;
  }

  const next = migratedState ?? makeSeedState();
  if (migratedState && migratedState.guestCart !== undefined) {
    next.guestCart = [];
    $storageNotice.set("Invalid guest cart. Your saved orders are unchanged.");
  } else if (snapshot === null || migratedState) {
    try {
      next.guestCart = readLegacyCart();
    } catch {
      readOnly = "Guest cart unavailable. Enable site storage and reload.";
      $storageNotice.set(readOnly);
      return next;
    }
  }

  if (saveDemoDb(next)) {
    // Presence of guestCart, even when empty, marks migration complete.
    // Failure to remove the old key cannot replay a merge.
    try {
      window.localStorage.removeItem(legacyCartKey);
    } catch {
      $storageNotice.set("Guest cart migrated. A previous copy could not be removed.");
    }
  }
  return next;
}

export function saveDemoDb(state: DemoState): boolean {
  if (typeof window === "undefined") return false;
  if (readOnly) {
    $storageNotice.set(readOnly);
    return false;
  }
  if (!validState(state) || !validLedger(state)) {
    return false;
  }
  try {
    const raw = JSON.stringify(state);
    if (window.localStorage.getItem(DEMO_DB_KEY) !== snapshot) {
      $storageNotice.set(staleNotice);
      return false;
    }
    window.localStorage.setItem(DEMO_DB_KEY, raw);
    snapshot = raw;
    if ($storageNotice.get() === saveError) $storageNotice.set("");
    return true;
  } catch {
    $storageNotice.set(saveError);
    return false;
  }
}

function replaceDemoDb(next: DemoState) {
  if (!validState(next) || !validLedger(next)) {
    return null;
  }
  try {
    // Even an explicit reset or scenario load must not overwrite another tab's newer session.
    if (snapshot !== undefined && window.localStorage.getItem(DEMO_DB_KEY) !== snapshot) {
      $storageNotice.set(staleNotice);
      return null;
    }
    const raw = JSON.stringify(next);
    window.localStorage.setItem(DEMO_DB_KEY, raw);
    snapshot = raw;
    readOnly = "";
    $storageNotice.set("");
    return next;
  } catch {
    $storageNotice.set(saveError);
    return null;
  }
}

export function resetDemoDb() {
  return replaceDemoDb(makeSeedState());
}

export function loadExceptionScenariosDb(preferredUserId?: string | null) {
  return replaceDemoDb(makeExceptionScenariosState(preferredUserId));
}

export function recalcOrderTotals(order: DemoOrder) {
  const { subtotalCents, hasUnpricedQuote } = orderTotals(order);
  order.subtotal = subtotalCents / 100;
  order.has_quote_items = hasUnpricedQuote;
  order.updated_at = nowIso();
}

export function makeOrderNo(): string {
  const now = new Date();
  const ymd = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}`;
  const suffix = Math.random().toString(16).slice(2, 6).toUpperCase();
  return `SP-${ymd}-${suffix}`;
}

export function isStaffRole(role?: UserRole | null): boolean {
  return role === "admin" || role === "support";
}

export function isAdminRole(role?: UserRole | null): boolean {
  return role === "admin";
}

export { demoIdentities, makeSeedState, validLine };
