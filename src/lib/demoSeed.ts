import type { DemoState, LegacyState } from "./demoDb";
import { tradeFor } from "./trade";

export const demoIdentities = {
  admin: "demo-admin-001",
  support: "demo-support-002",
  customer: "demo-customer-003",
};

export function nowIso(offsetMs = 0): string {
  return new Date(Date.now() + offsetMs).toISOString();
}

export function upgradeLegacyState(db: LegacyState, source: "v1" | "sample"): DemoState {
  return {
    ...db,
    version: 4,
    trades: db.orders.map((order) => tradeFor(order, source)),
    audit: [],
  };
}

export function makeSeedState(): DemoState {
  return upgradeLegacyState(makeLegacySeedState(), "sample");
}

function makeLegacySeedState(): LegacyState {
  const { admin: adminId, support: supportId, customer: customerId } = demoIdentities;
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
    guestCart: [],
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
