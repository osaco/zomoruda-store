import "server-only";
import { publicCatalogRead } from "@/lib/data/public-catalog";
import { cache } from "react";
import { getRepos } from "@/lib/data";
import type { Product } from "@/types/db";
import { isPieceAvailable, selectFeaturedPieces } from "../lib/select-featured";

function publicHomeRead<T>(key: string, read: () => Promise<T>) {
  return cache(() => publicCatalogRead(key, read));
}

/**
 * Home-page reads. Data access goes through `getRepos()` only, so switching
 * from demo seed to Supabase is purely an environment concern.
 */

/** Occasions for the editorial index, active only, in store order. */
export const getHomeOccasions = publicHomeRead("home-occasions", async () => {
  const occasions = await getRepos().occasions.list();
  return occasions
    .filter((o) => o.isActive)
    .sort((a, b) => a.sortOrder - b.sortOrder);
});

/**
 * The three "مختارات" pieces.
 *
 * Prefers the store's own `isFeatured` picks and tops up with newest /
 * best-selling stock so the editorial grid is never half-empty. See
 * `selectFeaturedPieces` for the exact rule.
 */
export const getFeaturedPieces = publicHomeRead("home-featured", async (): Promise<Product[]> => {
  const products = getRepos().products;
  const featured = await products.featured(3);
  if (featured.length === 3) return featured;
  return selectFeaturedPieces(featured, await products.newest(3), []);
});

/** Find the first box shoppers can actually configure. */
export const getHomeGiftBox = publicHomeRead("home-box", async () => {
  const { items } = await getRepos().products.list({ giftBoxesOnly: true, orderableOnly: true, perPage: 20 });
  const box = items.find(product => isPieceAvailable(product) && product.giftBoxCapacity && product.giftBoxProductIds?.length !== 0);
  return box ? { slug: box.slug, nameAr: box.nameAr } : null;
});
