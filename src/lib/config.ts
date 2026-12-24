export const SITE_NAME = "Septem";
export const SITE_URL = "https://septem.example";
export const COMMUNITY_URL = "#demo-community";
export const DISCORD_INVITE_URL = COMMUNITY_URL;

export type UserRole = "admin" | "support" | "customer" | "booster";

export type OrderStatus =
  | "pending"
  | "paid"
  | "in_progress"
  | "completed"
  | "cancelled";

export const ORDER_STATUS_LIST: OrderStatus[] = [
  "pending",
  "paid",
  "in_progress",
  "completed",
  "cancelled",
];

export const ORDER_STATUS_META: Record<
  OrderStatus,
  {
    label: string;
    labelZh: string;
    badgeClass: string;
    description: string;
  }
> = {
  pending: {
    label: "Pending Confirmation",
    labelZh: "Pending",
    badgeClass: "border-[#F0C75E]/40 bg-[#F0C75E]/10 text-[#F0C75E]",
    description:
      "Reservation received. Confirm scope, timing, and payment with your coach before starting.",
  },
  paid: {
    label: "Paid",
    labelZh: "Paid",
    badgeClass: "border-sky-400/40 bg-sky-400/10 text-sky-300",
    description:
      "Payment confirmed (simulated). Your coach is finalizing session scheduling.",
  },
  in_progress: {
    label: "In Progress",
    labelZh: "In Progress",
    badgeClass: "border-indigo-400/40 bg-indigo-400/10 text-indigo-300",
    description: "Your coaching track is currently underway.",
  },
  completed: {
    label: "Completed",
    labelZh: "Completed",
    badgeClass: "border-[#4EB80D]/40 bg-[#4EB80D]/15 text-[#7AE835]",
    description: "Session completed. Thank you for exploring the Septem demo!",
  },
  cancelled: {
    label: "Cancelled",
    labelZh: "Cancelled",
    badgeClass: "border-rose-400/40 bg-rose-400/10 text-rose-300",
    description: "This reservation was cancelled.",
  },
};

export const USER_ROLE_META: Record<
  UserRole,
  { label: string; labelZh: string; badgeClass: string }
> = {
  admin: {
    label: "Admin",
    labelZh: "Admin",
    badgeClass: "border-[#F0C75E]/50 bg-[#F0C75E]/15 text-[#F0C75E]",
  },
  support: {
    label: "Support",
    labelZh: "Support",
    badgeClass: "border-indigo-400/40 bg-indigo-400/15 text-indigo-300",
  },
  customer: {
    label: "Customer",
    labelZh: "Customer",
    badgeClass: "border-white/15 bg-white/5 text-slate-300",
  },
  booster: {
    label: "Coach",
    labelZh: "Coach",
    badgeClass: "border-emerald-400/30 bg-emerald-400/10 text-emerald-300",
  },
};

export const QUOTE_PLACEHOLDER = "TBD";
export const QUOTE_NOTE_EN = "Final quote confirmed by staff in the order console";
export const QUOTE_NOTE_ZH = "Confirmed by staff";

export const SERVICE_REGIONS = [
  "NA — East",
  "NA — West",
  "EU — Central",
  "EU — West",
  "OCE — Sydney",
  "APAC — Tokyo",
  "APAC — Singapore",
  "Other / Flexible",
] as const;

export function formatMoney(amount: number): string {
  return `$${Number(amount || 0).toFixed(2)}`;
}
