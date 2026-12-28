import fs from "node:fs";
import path from "node:path";

const distDir = path.resolve("dist");
const products = JSON.parse(fs.readFileSync("src/data/products.json", "utf8"));
const categories = JSON.parse(fs.readFileSync("src/data/categories.json", "utf8"));
const searchIndex = JSON.parse(fs.readFileSync(path.join(distDir, "search-index.json"), "utf8"));
const sitemap = fs.readFileSync(path.join(distDir, "sitemap-0.xml"), "utf8");

const hiddenIds = products.filter((p) => p.hidden).map((p) => p.id);
for (const id of hiddenIds) {
  if (searchIndex.products.some((p) => p.id === id)) {
    throw new Error(`Hidden product #${id} leaked into search-index.json`);
  }
  if (sitemap.includes(`/products/${id}/`)) {
    throw new Error(`Hidden product #${id} leaked into sitemap-0.xml`);
  }
}
for (const priv of [
  "/login",
  "/register",
  "/account",
  "/cart",
  "/checkout",
  "/orders",
  "/staff",
  "/reset-password",
]) {
  if (sitemap.includes(priv)) {
    throw new Error(`Private route ${priv} leaked into sitemap-0.xml`);
  }
}
console.log(
  `Checks OK: ${categories.length} categories, ${products.length} products (${searchIndex.products.length} visible in search), ${hiddenIds.length} hidden excluded from sitemap & search.`,
);
