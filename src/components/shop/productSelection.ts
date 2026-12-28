import { QUOTE_PLACEHOLDER } from "@/lib/config";

interface Selection {
  tier: string;
  group?: string;
  price: number;
  quote: boolean;
  addon: { name: string; price: number } | null;
  requiresAddon: boolean;
  minimumAddon: number;
  quantity: number;
}

// One selection supplies the price panel, mobile summary and cart.
export function summarizeSelection(selection: Selection) {
  const { tier, group, price, quote, addon, quantity } = selection;
  const needsAddon = !quote && tier !== "Custom" && selection.requiresAddon && !addon;
  const tierName = [group, tier].filter(Boolean).join(" · ");
  const unitCents = quote ? 0 : Math.round((price + (addon?.price ?? 0)) * 100);
  const total = (unitCents * quantity) / 100;
  const displayPrice = quote
    ? QUOTE_PLACEHOLDER
    : needsAddon
      ? "From $" + (total + selection.minimumAddon).toFixed(2)
      : "$" + total.toFixed(2);
  return {
    needsAddon,
    displayPrice,
    item: {
      tier_name: tierName,
      addon_name: addon?.name ?? "",
      zone_name: "",
      unit_price: unitCents / 100,
      is_quote: quote,
      quantity,
    },
  };
}
