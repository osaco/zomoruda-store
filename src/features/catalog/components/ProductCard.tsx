import Image from "next/image";
import Link from "next/link";
import type { Product } from "@/types/db";
import { Badge } from "@/components/ui/Badge";
import { discountPercent, formatPrice } from "@/lib/format";
import { catalogImageSize, getProductStorefrontImage } from "@/lib/storefront-images";

export function ProductCard({ product, priority = false }: { product: Product; priority?: boolean }) {
  const image = getProductStorefrontImage(product);
  const off = discountPercent(product.price, product.compareAtPrice);
  const soldOut = product.availability === "out_of_stock" || (product.availability === "in_stock" && product.stockQty < 1);

  return (
    <Link
      href={`/product/${product.slug}`}
      prefetch={false}
      className="card group flex flex-col overflow-hidden transition duration-200 hover:-translate-y-0.5"
    >
      <div className="relative aspect-square overflow-hidden bg-primary-light">
        <Image
          src={catalogImageSize(image.src, "small")}
          alt={image.alt}
          fill
          sizes="(min-width:1024px) 25vw, (min-width:640px) 33vw, 50vw"
          priority={priority}
          className="object-contain p-3 transition duration-300 group-hover:scale-[1.02]"
        />
        <div className="absolute start-2 top-2 flex flex-col gap-1">
          {off && <Badge variant="sale">-{off}%</Badge>}
          {product.isNew && <Badge variant="new">جديد</Badge>}
          {soldOut && <Badge variant="danger">نفد</Badge>}
        </div>
      </div>
      <div className="flex flex-1 flex-col gap-1 p-3">
        <h3 className="line-clamp-2 text-sm font-bold leading-6 text-ink">{product.nameAr}</h3>
        <div className="mt-auto flex items-baseline gap-2">
          <span className="font-bold text-primary">{formatPrice(product.price)}</span>
          {off && <span className="text-xs text-muted line-through">{formatPrice(product.compareAtPrice!)}</span>}
        </div>
      </div>
    </Link>
  );
}
