import { publicCatalogRead } from "@/lib/data/public-catalog";
import { getRepos } from "@/lib/data";
import type { Metadata } from "next";
import { PageHeader } from "@/components/ui/PageHeader";
import { OccasionChips } from "@/features/catalog/components/OccasionChips";
import { ProductShowcase } from "@/features/catalog/components/ProductShowcase";
import { getOccasions } from "@/features/catalog/server/queries";

export const metadata: Metadata = {
  title: "المناسبات",
  description: "هدايا زمردة المختارة لكل مناسبة: أعياد الميلاد، التخرج، الزواج، والمناسبات الخاصة في غزة.",
  alternates: { canonical: "/occasions" },
};

export const revalidate = 60;

export default async function OccasionsPage() {
  const [occasions, showcases] = await Promise.all([
    getOccasions(),
    publicCatalogRead("occasion-showcases", () => getRepos().products.occasionShowcases()),
  ]);
  return (
    <>
      <PageHeader title="المناسبات" description="هدايا مختارة لكل مناسبة" />
      <OccasionChips occasions={occasions} />
      {occasions.map((occasion) => (
        <ProductShowcase key={occasion.id} title={occasion.nameAr} href={`/occasions/${occasion.slug}`} products={showcases[occasion.id] ?? []} />
      ))}
    </>
  );
}
