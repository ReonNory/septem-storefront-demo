import type { CollectionEntry } from "astro:content";

// Match the orderable combinations in supabase/catalog.mjs. Null means no fixed starting price.
export function startingPrice(p: CollectionEntry<"products">["data"]): number | null {
  if (p.externalUrl || p.guide) return null;
  const prices: number[] = [];
  function add(item: { price: number; quote?: boolean }, extra = 0) {
    if (!item.quote) prices.push(Math.round((item.price + extra) * 100) / 100);
  }

  if (p.zones?.length) {
    for (const zone of p.zones) {
      if (!zone.tiers?.length) add(zone);
      for (const option of [...(zone.tiers ?? []), ...(zone.achievements ?? [])]) add(option);
    }
  } else if (p.tierGroups?.length) {
    for (const group of p.tierGroups) for (const option of group.options) add(option);
  } else {
    const tiers = p.tiers?.length ? p.tiers : [{ name: "", price: p.price }];
    const hasServiceFixed = tiers.some(
      (t) => !t.quote && !("stackSize" in t && t.stackSize),
    );
    for (const tier of tiers) {
      if (hasServiceFixed && "stackSize" in tier && tier.stackSize) continue;
      if (!p.addons?.length || tier.name === "Custom") add(tier);
      for (const addon of p.addons ?? []) add(tier, addon.price);
    }
  }
  return prices.length ? Math.min(...prices) : null;
}
