export function isDiscordCategory(_slug: string): boolean {
  return false;
}

export interface CategoryData {
  slug: string;
  category: string;
  parent?: string;
}

/**
 * Category names are not globally unique (e.g. "Coaching & Guides" sits under
 * both Raid Coaching and Studio & Custom). A product matches a subcategory only
 * when it lists both the subcategory name and its root top-level category name.
 */
export function categoryMatches(
  productCategories: string[],
  category: CategoryData,
  bySlug: ReadonlyMap<string, CategoryData>,
): boolean {
  if (!productCategories.includes(category.category)) return false;

  let root = category;
  const seen = new Set<string>();
  while (root.parent && !seen.has(root.slug)) {
    seen.add(root.slug);
    const parent = bySlug.get(root.parent);
    if (!parent) break;
    root = parent;
  }

  if (root.slug === category.slug) return true;
  return productCategories.includes(root.category);
}
