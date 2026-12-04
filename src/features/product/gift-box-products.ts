import { publicCatalogRead } from "@/lib/data/public-catalog";
import "server-only";
import { getRepos } from "@/lib/data";
import { isPieceAvailable } from "@/features/home/lib/select-featured";

export async function giftBoxProducts(includeInactive = false, allowed?: string[] | null) {
  if (includeInactive) return readProducts(true, allowed);
  return publicCatalogRead("fillings/" + JSON.stringify(allowed ?? null), () => readProducts(false, allowed));
}

async function readProducts(includeInactive: boolean, allowed?: string[] | null) {
  const products = getRepos().products;
  if (allowed) {
    const selected = [];
    for (let i = 0; i < allowed.length; i += 50) {
      selected.push(...await products.getManyByIds(allowed.slice(i, i + 50)));
    }
    return selected.filter(p => p.allowInGiftBox && !p.isGiftBox && (includeInactive || (p.isActive && isPieceAvailable(p))));
  }
  const query = { giftBoxEligible: true, includeInactive, orderableOnly: !includeInactive, perPage: 100 };
  const first = await products.list(query);
  const items = first.items;
  for (let page = 2; page <= first.pageCount; page++) {
    items.push(...(await products.list({ ...query, page })).items);
  }
  return items.filter(product => !product.isGiftBox);
}
