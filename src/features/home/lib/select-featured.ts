import type { Product } from "@/types/db";

export const FEATURED_LIMIT = 3;

/**
 * Picks the three products shown in the "مختارات" section.
 *
 * There is no dedicated "curated" flag in the schema, and this task must not
 * change the schema. So the rule is a pure, documented fallback chain:
 *
 *   1. products flagged `isFeatured` (the store's own editorial pick),
 *   2. topped up with the newest products,
 *   3. topped up with the best-selling ones.
 *
 * Sold-out products leave room for gifts the shopper can order.
 */
export function selectFeaturedPieces(
  featured: Product[],
  newest: Product[],
  bestSelling: Product[],
  limit = FEATURED_LIMIT,
): Product[] {
  if (limit <= 0) return [];

  const picked: Product[] = [];
  const seen = new Set<string>();

  const push = (product: Product) => {
    if (!product.isActive || !isPieceAvailable(product) || seen.has(product.id) || picked.length >= limit) return;
    seen.add(product.id);
    picked.push(product);
  };

  featured.forEach(push);
  newest.forEach(push);
  bestSelling.forEach(push);

  return picked;
}

/**
 * A product is orderable only when it is not explicitly out of stock.
 * `made_to_order` still counts as available (the store makes it on request).
 */
export function isPieceAvailable(product: Product): boolean {
  return product.availability !== "out_of_stock" && !(product.availability === "in_stock" && product.stockQty < 1);
}
