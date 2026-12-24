import { startingPrice } from "@/lib/productPricing";
import type { APIRoute } from "astro";
import { getCollection } from "astro:content";
import { categoryMatches, type CategoryData } from "@/lib/categoryMatch";

const aliases: Record<number, string[]> = {
  1: ["coe", "apex", "eclipse"],
  2: ["sp", "sovereign", "protocol"],
  4: ["bundle", "citadel"],
  7: ["ranked", "placement"],
  9: ["vod", "replay"],
  10: ["scrim", "quote", "tbd"],
  11: ["role", "tiergroups"],
  13: ["solo", "gauntlet"],
  15: ["sr", "relic", "starforge", "calc"],
  18: ["zones", "shattered", "reach"],
  19: ["stack", "resource"],
  21: ["ghb", "blueprint", "guild", "hall"],
  23: ["bootcamp", "tournament"],
};

export const GET: APIRoute = async () => {
  const [allProducts, allCategories] = await Promise.all([
    getCollection("products"),
    getCollection("categories"),
  ]);

  const visibleProducts = allProducts.filter((p) => !p.data.hidden);
  const dataBySlug = new Map<string, CategoryData>(
    allCategories.map((c) => [c.data.slug, c.data]),
  );

  const products = visibleProducts.map((p) => {
    const d = p.data;
    return {
      id: d.id,
      name: d.name,
      category: d.category,
      highlights: d.highlights.slice(0, 3),
      aliases: aliases[d.id],
      price: startingPrice(d),
      guide: d.guide,
      href: d.externalUrl ?? `/products/${d.id}`,
      external: Boolean(d.externalUrl),
      image: d.image,
    };
  });

  const categories = allCategories
    .filter((c) => !c.data.heading)
    .map((c) => {
      const matched = visibleProducts.filter((p) =>
        categoryMatches(p.data.category, c.data, dataBySlug),
      );
      const href =
        matched.length === 1
          ? `/products/${matched[0].data.id}`
          : `/categories/${c.data.slug}`;
      return {
        slug: c.data.slug,
        title: c.data.title,
        kind: c.data.kind,
        count: matched.length,
        href,
        external: false,
      };
    });

  return new Response(JSON.stringify({ products, categories }), {
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
};
