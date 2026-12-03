import { giftBoxProducts } from "@/features/product/gift-box-products";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getRepos } from "@/lib/data";
import { env } from "@/lib/env";
import { site } from "@/lib/site";
import { PageHeader } from "@/components/ui/PageHeader";
import { ProductShowcase } from "@/features/catalog/components/ProductShowcase";
import { publicCatalogRead } from "@/lib/data/public-catalog";
import { getCategories, getProductBySlug } from "@/features/catalog/server/queries";
import { ProductGallery } from "@/features/product/components/ProductGallery";
import { ProductPurchasePanel } from "@/features/product/components/ProductPurchasePanel";
import { GiftBoxBuilder } from "@/features/product/components/GiftBoxBuilder";
import { getPublicStoreSettings } from "@/features/settings/server/queries";
import { serializeJsonLd } from "@/lib/json-ld";
import { getProductGalleryImages } from "@/lib/storefront-images";

type Props = { params: Promise<{ slug: string }> };

export const revalidate = 60;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const product = await getProductBySlug((await params).slug);
  if (!product?.isActive) return {};
  const firstImage = product.images[0]?.url;
  const image = firstImage ? URL.parse(firstImage, env.NEXT_PUBLIC_SITE_URL) : null;
  return {
    title: product.nameAr,
    description: `${product.nameAr} من متجر زمردة. ${product.descriptionAr}`.slice(0, 160),
    alternates: { canonical: new URL(`/product/${product.slug}`, env.NEXT_PUBLIC_SITE_URL) },
    openGraph: { title: product.nameAr, description: `${product.nameAr} من متجر زمردة. ${product.descriptionAr}`, images: image ? [{ url: image }] : undefined, locale: "ar_PS" },
    twitter: image ? { card: "summary_large_image", images: [image] } : undefined,
  };
}

export default async function ProductPage({ params }: Props) {
  const { slug } = await params;
  const product = await getProductBySlug(slug);
  if (!product || !product.isActive) notFound();

  const [categories, related, settings, giftBoxContents] = await Promise.all([
    getCategories(),
    publicCatalogRead("related/" + product.id, () => getRepos().products.related(product.id, 4, product.categoryId)),
    getPublicStoreSettings(),
    product.isGiftBox ? giftBoxProducts(false, product.giftBoxProductIds) : Promise.resolve([]),
  ]);
  const category = categories.find((c) => c.id === product.categoryId);

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: product.nameAr,
    description: product.descriptionAr,
    image: product.images.map((i) => i.url),
    brand: { "@type": "Brand", name: site.nameAr },
    offers: {
      "@type": "Offer",
      priceCurrency: "ILS",
      price: product.price,
      availability: product.availability === "out_of_stock" ? "https://schema.org/OutOfStock" : "https://schema.org/InStock",
      url: `${env.NEXT_PUBLIC_SITE_URL}/product/${product.slug}`,
    },
  };

  return (
    <>
      <PageHeader
        title=""
        crumbs={category ? [{ href: `/categories/${category.slug}`, label: category.nameAr }] : []}
      />
      <div className="container-page -mt-6 grid gap-8 pb-6 lg:grid-cols-2">
        <ProductGallery images={getProductGalleryImages(product)} />
        {product.isGiftBox ? (
          <GiftBoxBuilder box={product} products={giftBoxContents} ordersPaused={settings.ordersPaused} />
        ) : (
          <ProductPurchasePanel siteUrl={env.NEXT_PUBLIC_SITE_URL} whatsappNumber={settings.orderWhatsappNumber} product={product} ordersPaused={settings.ordersPaused} />
        )}
      </div>
      <ProductShowcase title="قد يعجبكِ أيضاً" products={related} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }} />
    </>
  );
}
