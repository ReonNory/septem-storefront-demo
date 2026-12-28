import type { DemoOrder, DemoState } from "./demoDb";
import { demoIdentities, makeSeedState, nowIso } from "./demoSeed";
import { validLedger, validState } from "./demoValidation";
import { quoteLines, type Actor, type Audit, type Trade } from "./trade";

export const EXCEPTION_SCENARIO_ORDER_IDS = [
  "demo-order-d204",
  "demo-order-e519",
  "demo-order-f831",
] as const;

export function makeExceptionScenariosState(preferredUserId?: string | null): DemoState {
  const base = makeSeedState();
  const adminProfile = base.profiles.find((p) => p.id === demoIdentities.admin);
  const supportProfile = base.profiles.find((p) => p.id === demoIdentities.support);
  const customerProfile = base.profiles.find((p) => p.id === demoIdentities.customer);
  if (!adminProfile || !supportProfile || !customerProfile) {
    throw new Error("Missing default demo profiles for exception scenarios.");
  }

  const supportActor: Actor = {
    id: supportProfile.id,
    name: supportProfile.display_name,
    role: supportProfile.role,
  };
  const customerActor: Actor = {
    id: customerProfile.id,
    name: customerProfile.display_name,
    role: customerProfile.role,
  };

  if (preferredUserId && base.profiles.some((p) => p.id === preferredUserId)) {
    base.activeUserId = preferredUserId;
  }

  const t = (hoursAgo: number) => nowIso(-Math.round(hoursAgo * 60 * 60 * 1000));

  // 1) D204: Partial payment ($50 / $149) + pending payment correction request
  const d204Order: DemoOrder = {
    id: "demo-order-d204",
    order_no: "SP-20261226-D204",
    user_id: customerProfile.id,
    customer_email: customerProfile.email,
    status: "pending",
    subtotal: 149,
    has_quote_items: false,
    character_name: "SableValkyrie",
    server_region: "EU — Central",
    discord_username: "sam.plays",
    customer_note: "Paid $50 deposit first; remaining balance before start or via exception.",
    staff_note:
      "Scenario D204: Test Admin payment reversal or reject correction then exception start.",
    created_at: t(30),
    updated_at: t(26),
    order_items: [
      {
        id: "scen-oi-d204-1",
        order_id: "demo-order-d204",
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
        created_at: t(30),
      },
    ],
  };

  const d204Trade: Trade = {
    orderId: d204Order.id,
    source: "checkout",
    originalStatus: "pending",
    fulfillment: "pending",
    paymentEvidence: "verified",
    quotes: [],
    lock: {
      id: "scen-lock-d204",
      at: t(28),
      actor: supportActor,
      version: 0,
      via: "receipt",
      receiptId: "scen-rcpt-d204-1",
    },
    payments: [
      {
        id: "scen-rcpt-d204-1",
        at: t(28),
        actor: supportActor,
        kind: "receipt",
        orderId: d204Order.id,
        quoteVersion: 0,
        operationId: "scen-op-d204-pay-1",
        cents: 5000,
        channel: "Bank Transfer (Demo)",
        receivedAt: t(28),
        reference: "DEMO-BT-204A",
        note: "Initial $50 deposit logged by Maya.",
      },
    ],
    paymentCorrections: [
      {
        id: "scen-pcorr-d204-1",
        at: t(26),
        actor: supportActor,
        orderId: d204Order.id,
        receiptId: "scen-rcpt-d204-1",
        operationId: "scen-op-d204-corr-1",
        reason: "Customer noted reference typo — verify before reversing or reject to proceed.",
      },
    ],
    cancellations: [],
    refunds: [],
  };

  const d204Audits: Audit[] = [
    {
      id: "scen-audit-d204-1",
      at: t(30),
      actor: customerActor,
      action: "order.created",
      orderId: d204Order.id,
      subjectId: d204Order.order_no,
      before: null,
      after: { status: "pending", lines: quoteLines(d204Order) },
      reason: "",
      internalNote: "",
    },
    {
      id: "scen-audit-d204-2",
      at: t(28),
      actor: supportActor,
      action: "payment.recorded",
      orderId: d204Order.id,
      subjectId: "scen-rcpt-d204-1",
      before: { paidCents: 0, status: "pending" },
      after: {
        operationId: "scen-op-d204-pay-1",
        cents: 5000,
        paidCents: 5000,
        quoteVersion: 0,
        channel: "Bank Transfer (Demo)",
        status: "pending",
        locked: true,
      },
      reason: "",
      internalNote: "Initial $50 deposit logged by Maya.",
    },
    {
      id: "scen-audit-d204-3",
      at: t(26),
      actor: supportActor,
      action: "payment.correction_requested",
      orderId: d204Order.id,
      subjectId: "scen-pcorr-d204-1",
      before: { receiptId: "scen-rcpt-d204-1", pendingCorrection: false },
      after: {
        operationId: "scen-op-d204-corr-1",
        receiptId: "scen-rcpt-d204-1",
        pendingCorrection: true,
      },
      reason: "Customer noted reference typo — verify before reversing or reject to proceed.",
      internalNote: "",
    },
  ];

  // 2) E519: Paid in full ($175), in progress, active cancellation request awaiting halt
  const e519Order: DemoOrder = {
    id: "demo-order-e519",
    order_no: "SP-20261227-E519",
    user_id: customerProfile.id,
    customer_email: customerProfile.email,
    status: "in_progress",
    subtotal: 175,
    has_quote_items: false,
    character_name: "SableValkyrie",
    server_region: "NA — East",
    discord_username: "sam.plays",
    customer_note: "Stages I-V full relic coaching track.",
    staff_note: "Scenario E519: Active cancellation blocks completion until halted and closed.",
    created_at: t(24),
    updated_at: t(16),
    order_items: [
      {
        id: "scen-oi-e519-1",
        order_id: "demo-order-e519",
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
        created_at: t(24),
      },
    ],
  };

  const e519Trade: Trade = {
    orderId: e519Order.id,
    source: "checkout",
    originalStatus: "pending",
    fulfillment: "in_progress",
    paymentEvidence: "verified",
    quotes: [],
    lock: {
      id: "scen-lock-e519",
      at: t(22),
      actor: supportActor,
      version: 0,
      via: "receipt",
      receiptId: "scen-rcpt-e519-1",
    },
    payments: [
      {
        id: "scen-rcpt-e519-1",
        at: t(22),
        actor: supportActor,
        kind: "receipt",
        orderId: e519Order.id,
        quoteVersion: 0,
        operationId: "scen-op-e519-pay-1",
        cents: 17500,
        channel: "Card (Demo)",
        receivedAt: t(22),
        reference: "DEMO-CARD-519",
        note: "Full $175 payment confirmed before kickoff.",
      },
    ],
    cancellations: [
      {
        id: "scen-cancel-e519-1",
        at: t(16),
        actor: customerActor,
        orderId: e519Order.id,
        operationId: "scen-op-e519-cancel-req",
        status: "requested",
        requiresHalt: true,
        reason: "Schedule conflict this week — please pause and cancel remaining stages.",
      },
    ],
    refunds: [],
  };

  const e519Audits: Audit[] = [
    {
      id: "scen-audit-e519-1",
      at: t(24),
      actor: customerActor,
      action: "order.created",
      orderId: e519Order.id,
      subjectId: e519Order.order_no,
      before: null,
      after: { status: "pending", lines: quoteLines(e519Order) },
      reason: "",
      internalNote: "",
    },
    {
      id: "scen-audit-e519-2",
      at: t(22),
      actor: supportActor,
      action: "payment.recorded",
      orderId: e519Order.id,
      subjectId: "scen-rcpt-e519-1",
      before: { paidCents: 0, status: "pending" },
      after: {
        operationId: "scen-op-e519-pay-1",
        cents: 17500,
        paidCents: 17500,
        quoteVersion: 0,
        channel: "Card (Demo)",
        status: "paid",
        locked: true,
      },
      reason: "",
      internalNote: "Full $175 payment confirmed before kickoff.",
    },
    {
      id: "scen-audit-e519-3",
      at: t(20),
      actor: supportActor,
      action: "order.updated",
      orderId: e519Order.id,
      subjectId: e519Order.order_no,
      before: { status: "paid", note: "" },
      after: { status: "in_progress", note: e519Order.staff_note, lock: e519Trade.lock },
      reason: "",
      internalNote: e519Order.staff_note,
    },
    {
      id: "scen-audit-e519-4",
      at: t(16),
      actor: customerActor,
      action: "cancellation.requested",
      orderId: e519Order.id,
      subjectId: "scen-cancel-e519-1",
      before: { fulfillment: "in_progress", cancellation: "none" },
      after: {
        operationId: "scen-op-e519-cancel-req",
        status: "requested",
        requiresHalt: true,
      },
      reason: "Schedule conflict this week — please pause and cancel remaining stages.",
      internalNote: "",
    },
  ];

  // 3) F831: Bundle negotiated ($89 + $79 → $150 + $0), paid $150, halted & cancelled,
  //    refund request ($90) awaiting Admin review/adjustment
  const f831BeforeOrder: DemoOrder = {
    id: "demo-order-f831",
    order_no: "SP-20261228-F831",
    user_id: customerProfile.id,
    customer_email: customerProfile.email,
    status: "cancelled",
    subtotal: 168,
    has_quote_items: false,
    character_name: "SableValkyrie",
    server_region: "EU — West",
    discord_username: "sam.plays",
    customer_note: "Apex clear + Protocol bundle; agreed to $150 combined rate.",
    staff_note:
      "Scenario F831: Admin can adjust $90 request to $70, revoke, or test unknown verification.",
    created_at: t(18),
    updated_at: t(4),
    order_items: [
      {
        id: "scen-oi-f831-1",
        order_id: "demo-order-f831",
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
        created_at: t(18),
      },
      {
        id: "scen-oi-f831-2",
        order_id: "demo-order-f831",
        product_id: 2,
        product_name: "Sovereign Protocol",
        product_image: "/images/cards/card-2.svg",
        tier_name: "Clear Coaching",
        addon_name: "",
        zone_name: "",
        unit_price: 79,
        is_quote: false,
        price_confirmed: true,
        quantity: 1,
        created_at: t(18),
      },
    ],
  };

  const f831BeforeLines = quoteLines(f831BeforeOrder);
  const f831Order: DemoOrder = {
    ...f831BeforeOrder,
    subtotal: 150,
    order_items: [
      { ...f831BeforeOrder.order_items[0], unit_price: 150 },
      { ...f831BeforeOrder.order_items[1], unit_price: 0 },
    ],
  };
  const f831AfterLines = quoteLines(f831Order);

  const f831Trade: Trade = {
    orderId: f831Order.id,
    source: "checkout",
    originalStatus: "pending",
    fulfillment: "cancelled",
    paymentEvidence: "verified",
    quotes: [
      {
        id: "scen-qrev-f831-1",
        at: t(15),
        actor: supportActor,
        version: 1,
        before: f831BeforeLines,
        lines: f831AfterLines,
        reasons: [
          { id: "scen-oi-f831-1", cents: 15000, reason: "Negotiated Price" },
          { id: "scen-oi-f831-2", cents: 0, reason: "Negotiated Price" },
        ],
        zeroNote: "",
      },
    ],
    lock: {
      id: "scen-lock-f831",
      at: t(14),
      actor: customerActor,
      version: 1,
      via: "customer",
    },
    payments: [
      {
        id: "scen-rcpt-f831-1",
        at: t(12),
        actor: supportActor,
        kind: "receipt",
        orderId: f831Order.id,
        quoteVersion: 1,
        operationId: "scen-op-f831-pay-1",
        cents: 15000,
        channel: "PayPal (Demo)",
        receivedAt: t(12),
        reference: "DEMO-PP-831",
        note: "Bundle total $150 settled after customer confirmation.",
      },
    ],
    cancellations: [
      {
        id: "scen-cancel-f831-1",
        at: t(9),
        actor: customerActor,
        orderId: f831Order.id,
        operationId: "scen-op-f831-cancel-req",
        status: "completed",
        requiresHalt: true,
        reason: "Unable to complete second encounter due to travel.",
        halt: {
          id: "scen-halt-f831-1",
          at: t(8),
          actor: supportActor,
          operationId: "scen-op-f831-cancel-halt",
          reason: "Coach confirmed session paused before Protocol encounter.",
          progressNote:
            "Crown of Eclipse cleared (1/2 items delivered); Sovereign Protocol unstarted.",
        },
        resolution: {
          id: "scen-cclose-f831-1",
          at: t(7),
          actor: supportActor,
          operationId: "scen-op-f831-cancel-done",
          decision: "completed",
          reason: "Service halted and cancellation finalized ahead of partial refund.",
        },
      },
    ],
    refunds: [
      {
        id: "scen-refund-f831-1",
        at: t(4),
        actor: supportActor,
        orderId: f831Order.id,
        operationId: "scen-op-f831-refund-req",
        type: "Partial Cancellation Refund",
        requestedCents: 9000,
        reason: "Sovereign Protocol ($0 bundle line) was not delivered after halt.",
        agreement:
          "Customer requested $90 in Discord; Admin may adjust to $70 based on delivered effort.",
        status: "review",
        decisions: [],
        executions: [],
      },
    ],
  };

  const f831Audits: Audit[] = [
    {
      id: "scen-audit-f831-1",
      at: t(18),
      actor: customerActor,
      action: "order.created",
      orderId: f831Order.id,
      subjectId: f831Order.order_no,
      before: null,
      after: { status: "pending", lines: f831BeforeLines },
      reason: "",
      internalNote: "",
    },
    {
      id: "scen-audit-f831-2",
      at: t(15),
      actor: supportActor,
      action: "quote.updated",
      orderId: f831Order.id,
      subjectId: "scen-qrev-f831-1",
      before: { version: 0, lines: f831BeforeLines },
      after: { version: 1, lines: f831AfterLines },
      reason: "Negotiated Price",
      internalNote: "",
    },
    {
      id: "scen-audit-f831-3",
      at: t(14),
      actor: customerActor,
      action: "quote.accepted",
      orderId: f831Order.id,
      subjectId: "scen-qrev-f831-1",
      before: { locked: false },
      after: { version: 1, locked: true },
      reason: "",
      internalNote: "",
    },
    {
      id: "scen-audit-f831-4",
      at: t(12),
      actor: supportActor,
      action: "payment.recorded",
      orderId: f831Order.id,
      subjectId: "scen-rcpt-f831-1",
      before: { paidCents: 0, status: "pending" },
      after: {
        operationId: "scen-op-f831-pay-1",
        cents: 15000,
        paidCents: 15000,
        quoteVersion: 1,
        channel: "PayPal (Demo)",
        status: "paid",
        locked: true,
      },
      reason: "",
      internalNote: "Bundle total $150 settled after customer confirmation.",
    },
    {
      id: "scen-audit-f831-5",
      at: t(11),
      actor: supportActor,
      action: "order.updated",
      orderId: f831Order.id,
      subjectId: f831Order.order_no,
      before: { status: "paid", note: "" },
      after: { status: "in_progress", note: f831Order.staff_note, lock: f831Trade.lock },
      reason: "",
      internalNote: f831Order.staff_note,
    },
    {
      id: "scen-audit-f831-6",
      at: t(9),
      actor: customerActor,
      action: "cancellation.requested",
      orderId: f831Order.id,
      subjectId: "scen-cancel-f831-1",
      before: { fulfillment: "in_progress", cancellation: "none" },
      after: {
        operationId: "scen-op-f831-cancel-req",
        status: "requested",
        requiresHalt: true,
      },
      reason: "Unable to complete second encounter due to travel.",
      internalNote: "",
    },
    {
      id: "scen-audit-f831-7",
      at: t(8),
      actor: supportActor,
      action: "cancellation.halted",
      orderId: f831Order.id,
      subjectId: "scen-cancel-f831-1",
      before: { fulfillment: "in_progress", status: "requested" },
      after: {
        operationId: "scen-op-f831-cancel-halt",
        fulfillment: "halted",
        status: "approved",
      },
      reason: "Coach confirmed session paused before Protocol encounter.",
      internalNote: "Crown of Eclipse cleared (1/2 items delivered); Sovereign Protocol unstarted.",
    },
    {
      id: "scen-audit-f831-8",
      at: t(7),
      actor: supportActor,
      action: "cancellation.completed",
      orderId: f831Order.id,
      subjectId: "scen-cancel-f831-1",
      before: { fulfillment: "halted", status: "approved" },
      after: {
        operationId: "scen-op-f831-cancel-done",
        fulfillment: "cancelled",
        status: "completed",
      },
      reason: "Service halted and cancellation finalized ahead of partial refund.",
      internalNote: "",
    },
    {
      id: "scen-audit-f831-9",
      at: t(4),
      actor: supportActor,
      action: "refund.requested",
      orderId: f831Order.id,
      subjectId: "scen-refund-f831-1",
      before: { refundState: "none", refundedCents: 0 },
      after: {
        operationId: "scen-op-f831-refund-req",
        type: "Partial Cancellation Refund",
        requestedCents: 9000,
        status: "review",
      },
      reason: "Sovereign Protocol ($0 bundle line) was not delivered after halt.",
      internalNote:
        "Customer requested $90 in Discord; Admin may adjust to $70 based on delivered effort.",
    },
  ];

  // Prepend exception scenarios ahead of the 3 classic seeds so they are immediately visible.
  base.orders = [f831Order, e519Order, d204Order, ...base.orders];
  base.trades = [f831Trade, e519Trade, d204Trade, ...base.trades];
  base.audit = [...d204Audits, ...e519Audits, ...f831Audits, ...base.audit];

  if (!validState(base) || !validLedger(base)) {
    throw new Error("Exception scenario seed failed internal ledger validation.");
  }

  return base;
}
