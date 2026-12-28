import { weaponUpgrades } from "./weaponUpgrades.mjs";

// Keep checkout and the SQL price generator on the same option labels.
export function forEachSelection(p, add) {
  if (p.hidden || p.externalUrl || p.guide) return;
  if (p.fullUpgradePrice) {
    for (const option of weaponUpgrades(p)) add(option, option.name);
  } else if (p.zones?.length) {
    for (const zone of p.zones) {
      if (!zone.tiers?.length) add(zone, "", zone.name);
      for (const t of [...(zone.tiers ?? []), ...(zone.achievements ?? [])])
        add(t, t.name, zone.name);
    }
  } else if (p.tierGroups?.length) {
    for (const g of p.tierGroups) {
      for (const t of g.options) add(t, g.name + " · " + t.name);
    }
  } else {
    for (const t of p.tiers?.length ? p.tiers : [{ name: "", price: p.price }]) {
      if (!p.addons?.length || t.quote || t.name === "Custom") add(t, t.name);
      for (const addon of p.addons ?? []) add(t, t.name, "", addon);
    }
  }
}

export function selectionKey({ product_id, tier_name, addon_name, zone_name }) {
  return JSON.stringify([product_id, tier_name, addon_name, zone_name]);
}

export function catalogKeys(products) {
  const keys = new Set();
  for (const p of products) {
    forEachSelection(p, (_, tier, zone = "", addon) => {
      keys.add(
        selectionKey({
          product_id: p.id,
          tier_name: tier,
          addon_name: addon?.name ?? "",
          zone_name: zone,
        }),
      );
    });
  }
  return keys;
}
