import products from "@/data/products.json";
import { forEachSelection, selectionKey } from "./catalogSelections.mjs";
import type { OrderStatus, UserRole } from "./config";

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

export interface DemoState {
  version: 1;
  activeUserId: string | null;
  simulatePriceChange: boolean;
  profiles: DemoProfile[];
  passwords: Record<string, string>;
  carts: Record<string, DemoCartRow[]>;
  favorites: Record<string, number[]>;
  orders: DemoOrder[];
}

export const DEMO_DB_KEY = "septem_demo_db_v1";

// Authoritative simulated server price table built directly from src/data/products.json
const PRICE_TABLE = new Map<string, { price: number; quote: boolean }>();
for (const p of products as Record<string, unknown>[]) {
  forEachSelection(p, (opt: { price: number; quote?: boolean }, tier: string, zone = "", addon?: { name: string; price: number }) => {
    const key = selectionKey({
      product_id: Number(p.id),
      tier_name: tier,
      addon_name: addon?.name ?? "",
      zone_name: zone,
    });
    const quote = Boolean(opt.quote);
    const price = quote ? 0 : Math.round((Number(opt.price || 0) + Number(addon?.price || 0)) * 100) / 100;
    PRICE_TABLE.set(key, { price, quote });
  });
}

export function lookupCatalogPrice(parts: {
  product_id: number;
  tier_name: string;
  addon_name: string;
  zone_name: string;
}) {
  return PRICE_TABLE.get(selectionKey(parts)) ?? null;
}

function nowIso(offsetMs = 0) {
  return new Date(Date.now() + offsetMs).toISOString();
}

export function uuid() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "demo-" + Math.random().toString(36).slice(2, 10) + "-" + Date.now().toString(36);
}

export function makeSeedState(): DemoState {
  const adminId = "demo-admin-001";
  const supportId = "demo-support-002";
  const customerId = "demo-customer-003";
  const coachId = "demo-coach-004";

  const order1Id = "demo-order-102";
  const order2Id = "demo-order-408";
  const order3Id = "demo-order-915";

  return {
    version: 1,
    activeUserId: customerId,
    simulatePriceChange: false,
    profiles: [
      {
        id: adminId,
        email: "admin@septem.example",
        display_name: "Alex (Demo Admin)",
        role: "admin",
        discord_id: "100000000001",
        discord_username: "alex.septem",
        avatar_url: "",
        created_at: nowIso(-1000 * 60 * 60 * 24 * 30),
      },
      {
        id: supportId,
        email: "support@septem.example",
        display_name: "Maya (Demo Support)",
        role: "support",
        discord_id: "100000000002",
        discord_username: "maya.support",
        avatar_url: "",
        created_at: nowIso(-1000 * 60 * 60 * 24 * 20),
      },
      {
        id: customerId,
        email: "player@septem.example",
        display_name: "Sam (Demo Customer)",
        role: "customer",
        discord_id: "100000000003",
        discord_username: "sam.plays",
        avatar_url: "",
        created_at: nowIso(-1000 * 60 * 60 * 24 * 12),
      },
      {
        id: coachId,
        email: "coach@septem.example",
        display_name: "Kai (Demo Coach)",
        role: "booster",
        discord_id: "100000000004",
        discord_username: "kai.coach",
        avatar_url: "",
        created_at: nowIso(-1000 * 60 * 60 * 24 * 8),
      },
    ],
    passwords: {
      "admin@septem.example": "demo1234",
      "support@septem.example": "demo1234",
      "player@septem.example": "demo1234",
      "coach@septem.example": "demo1234",
    },
    carts: {
      [customerId]: [
        {
          id: "demo-cart-1",
          user_id: customerId,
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
          created_at: nowIso(-1000 * 60 * 45),
        },
      ],
    },
    favorites: {
      [customerId]: [1, 15, 21],
    },
    orders: [
      {
        id: order1Id,
        order_no: "SP-20261224-A102",
        user_id: customerId,
        customer_email: "player@septem.example",
        status: "pending",
        subtotal: 89,
        has_quote_items: true,
        character_name: "SableValkyrie",
        server_region: "EU — Central",
        discord_username: "sam.plays",
        customer_note: "Prefer weekend evenings (UTC+1). Open to custom scrim pricing.",
        staff_note: "Switch to Support or Admin via the Demo bar to confirm the TBD quote below!",
        created_at: nowIso(-1000 * 60 * 90),
        updated_at: nowIso(-1000 * 60 * 60),
        order_items: [
          {
            id: "demo-oi-1",
            order_id: order1Id,
            product_id: 1,
            product_name: "Crown of Eclipse (Apex)",
            product_image: "/images/cards/card-1.svg",
            tier_name: "Clear Coaching",
            addon_name: "",
            zone_name: "",
            unit_price: 89,
            is_quote: false,
            price_confirmed: true,
            quantity: 1,
            created_at: nowIso(-1000 * 60 * 90),
          },
          {
            id: "demo-oi-2",
            order_id: order1Id,
            product_id: 10,
            product_name: "Team Scrim Strategy Lab",
            product_image: "/images/cards/card-10.svg",
            tier_name: "Single Scrim Block",
            addon_name: "",
            zone_name: "",
            unit_price: 0,
            is_quote: true,
            price_confirmed: false,
            quantity: 1,
            created_at: nowIso(-1000 * 60 * 90),
          },
        ],
      },
      {
        id: order2Id,
        order_no: "SP-20261222-B408",
        user_id: customerId,
        customer_email: "player@septem.example",
        status: "in_progress",
        subtotal: 175,
        has_quote_items: false,
        character_name: "SableValkyrie",
        server_region: "EU — Central",
        discord_username: "sam.plays",
        customer_note: "Starting from scratch to Stage V.",
        staff_note: "Stages I–III complete. Stage IV scheduled for tomorrow.",
        created_at: nowIso(-1000 * 60 * 60 * 48),
        updated_at: nowIso(-1000 * 60 * 60 * 6),
        order_items: [
          {
            id: "demo-oi-3",
            order_id: order2Id,
            product_id: 15,
            product_name: "Starforge Relic Path",
            product_image: "/images/cards/card-15.svg",
            tier_name: "From scratch → Stage V · Sovereign",
            addon_name: "",
            zone_name: "",
            unit_price: 175,
            is_quote: false,
            price_confirmed: true,
            quantity: 1,
            created_at: nowIso(-1000 * 60 * 60 * 48),
          },
        ],
      },
      {
        id: order3Id,
        order_no: "SP-20261218-C915",
        user_id: customerId,
        customer_email: "player@septem.example",
        status: "completed",
        subtotal: 149,
        has_quote_items: false,
        character_name: "SableValkyrie",
        server_region: "NA — East",
        discord_username: "sam.plays",
        customer_note: "Weekend tournament prep.",
        staff_note: "All 3 VODs delivered and debrief completed.",
        created_at: nowIso(-1000 * 60 * 60 * 24 * 6),
        updated_at: nowIso(-1000 * 60 * 60 * 24 * 4),
        order_items: [
          {
            id: "demo-oi-4",
            order_id: order3Id,
            product_id: 23,
            product_name: "Tournament Prep Boot Camp",
            product_image: "/images/cards/card-23.svg",
            tier_name: "Weekend Intensive",
            addon_name: "",
            zone_name: "",
            unit_price: 149,
            is_quote: false,
            price_confirmed: true,
            quantity: 1,
            created_at: nowIso(-1000 * 60 * 60 * 24 * 6),
          },
        ],
      },
    ],
  };
}

export function loadDemoDb(): DemoState {
  if (typeof window === "undefined") return makeSeedState();
  try {
    const raw = window.localStorage.getItem(DEMO_DB_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as DemoState;
      if (parsed && parsed.version === 1 && Array.isArray(parsed.profiles)) {
        return parsed;
      }
    }
  } catch {
    // Fall back to fresh seed
  }
  const seed = makeSeedState();
  saveDemoDb(seed);
  return seed;
}

export function saveDemoDb(state: DemoState) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(DEMO_DB_KEY, JSON.stringify(state));
  } catch {
    // Ignore quota errors in private browsing
  }
}

export function resetDemoDb(): DemoState {
  const seed = makeSeedState();
  saveDemoDb(seed);
  return seed;
}

export function recalcOrderTotals(order: DemoOrder) {
  let subtotal = 0;
  let hasQuote = false;
  for (const item of order.order_items) {
    if (item.is_quote && !item.price_confirmed) {
      hasQuote = true;
    } else {
      subtotal += Number(item.unit_price || 0) * Number(item.quantity || 1);
    }
  }
  order.subtotal = Math.round(subtotal * 100) / 100;
  order.has_quote_items = hasQuote;
  order.updated_at = nowIso();
}

export function makeOrderNo(): string {
  const d = new Date();
  const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
  const suffix = Math.random().toString(16).slice(2, 6).toUpperCase();
  return `SP-${ymd}-${suffix}`;
}

export function isStaffRole(role?: UserRole | null): boolean {
  return role === "admin" || role === "support";
}

export function isAdminRole(role?: UserRole | null): boolean {
  return role === "admin";
}
