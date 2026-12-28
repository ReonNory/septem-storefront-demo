import fs from "node:fs";
import { forEachSelection, selectionKey } from "../src/lib/catalogSelections.mjs";

const products = JSON.parse(
  fs.readFileSync(new URL("../src/data/products.json", import.meta.url), "utf8"),
);
const keys = new Set();
let orderable = 0;
let fixed = 0;
let quote = 0;

for (const p of products) {
  let count = 0;
  forEachSelection(p, (opt, tier, zone = "", addon) => {
    const k = selectionKey({
      product_id: p.id,
      tier_name: tier,
      addon_name: addon?.name ?? "",
      zone_name: zone,
    });
    if (keys.has(k)) throw new Error(`Duplicate selection key: ${k}`);
    keys.add(k);
    count++;
    if (opt.quote) quote++;
    else fixed++;
  });
  if (count > 0) orderable++;
}

console.log(
  `Catalog OK: ${products.length} products (${orderable} orderable), ${keys.size} selections (${fixed} fixed, ${quote} quote).`,
);
