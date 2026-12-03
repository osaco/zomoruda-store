import { Suspense } from "react";
import Loading from "../(store)/loading";
import { getPublicStoreSettings } from "@/features/settings/server/queries";
import type { Metadata } from "next";
import { env } from "@/lib/env";
import { serializeJsonLd } from "@/lib/json-ld";
import { site } from "@/lib/site";
import { FeaturedPieces } from "@/features/home/components/FeaturedPieces";
import { GiftBoxSpotlight } from "@/features/home/components/GiftBoxSpotlight";
import { Hero } from "@/features/home/components/Hero";
import { HowItWorks } from "@/features/home/components/HowItWorks";
import { OccasionsIndex } from "@/features/home/components/OccasionsIndex";
import { BotanicalDivider } from "@/features/home/components/BotanicalDivider";
import { getActiveBanners } from "@/features/catalog/server/queries";
import { getHomeGiftBox, getHomeOccasions } from "@/features/home/server/queries";

export const revalidate = 60;

const title = site.nameAr + " — هدايا تُشبه من تُهديها";
const description =
  "متجر زُمُرّدة للهدايا في غزة، الرمال — مفترق البلميرا. بوكسات وورد وعطور وإكسسوارات مرتّبة، نوصلها في موعدها.";
const homeUrl = new URL("/", env.NEXT_PUBLIC_SITE_URL);
const ogImage = new URL("/og-image.png", homeUrl);

export const metadata: Metadata = {
  // `absolute` bypasses the root template, which would otherwise append the
  // store name a second time ("… | زُمُرّدة").
  title: { absolute: title },
  description,
  alternates: { canonical: homeUrl },
  openGraph: {
    type: "website",
    locale: "ar_PS",
    url: env.NEXT_PUBLIC_SITE_URL,
    siteName: site.nameAr,
    title,
    description,
    images: [
      {
        url: ogImage,
        width: 1200,
        height: 630,
        alt: `${site.nameAr} — هدايا تُشبه من تُهديها`,
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title,
    description,
    images: [ogImage],
  },
};

export default async function HomePage() {
  const settings = await getPublicStoreSettings();
  return <><Hero whatsappNumber={settings.orderWhatsappNumber} addressAr={settings.contactAddress} image={settings.homeHero} /><Suspense fallback={<Loading />}><HomeSections boxImage={settings.homeBox} /></Suspense></>;
}

async function HomeSections({ boxImage }: { boxImage: string }) {
  const [occasions, giftBox, banners] = await Promise.all([getHomeOccasions(), getHomeGiftBox(), getActiveBanners()]);

  return (
    <>
      <FeaturedPieces banners={banners} />
      <GiftBoxSpotlight image={boxImage} box={giftBox} />
      <BotanicalDivider />
      <OccasionsIndex occasions={occasions} />
      <BotanicalDivider />
      <HowItWorks />

      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: serializeJsonLd({
            "@context": "https://schema.org",
            "@type": "LocalBusiness",
            name: site.nameAr,
            image: `${env.NEXT_PUBLIC_SITE_URL}/logo.png`,
            telephone: `+${site.whatsapp}`,
            address: {
              "@type": "PostalAddress",
              addressLocality: "غزة",
              addressRegion: "الرمال",
              streetAddress: "مفترق البلميرا",
              addressCountry: "PS",
            },
            openingHours: "Sa-Th 10:00-21:00",
            url: env.NEXT_PUBLIC_SITE_URL,
          }),
        }}
      />
    </>
  );
}
