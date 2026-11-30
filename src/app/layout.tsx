import { IntroHead } from "@/features/home/components/AppIntro";
import type { Metadata, Viewport } from "next";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { Amiri, Cairo, Courier_Prime, Newsreader, Reem_Kufi } from "next/font/google";
import "./globals.css";
import { site } from "@/lib/site";
import { env } from "@/lib/env";
import { RegisterServiceWorker } from "@/components/pwa/RegisterServiceWorker";

/**
 * Both families are self-hosted by next/font (no external <link>).
 * `display: swap` plus matched fallback metrics keep the CLS at ~0 while the
 * real face streams in.
 */
const cairo = Cairo({
  subsets: ["arabic", "latin"],
  weight: ["400", "600"],
  variable: "--font-cairo",
  display: "swap",
  preload: true,
  adjustFontFallback: true,
});

const reemKufi = Reem_Kufi({
  subsets: ["arabic", "latin"],
  weight: ["500", "700"],
  variable: "--font-reem-kufi",
  display: "swap",
  preload: true,
  adjustFontFallback: true,
});

const newsreader = Newsreader({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  style: ["normal", "italic"],
  variable: "--font-newsreader",
  display: "swap",
  adjustFontFallback: true,
});

const amiri = Amiri({
  subsets: ["arabic", "latin"],
  weight: ["400", "700"],
  variable: "--font-amiri",
  display: "swap",
  adjustFontFallback: true,
});

const courierPrime = Courier_Prime({
  subsets: ["latin"],
  weight: ["400", "700"],
  variable: "--font-courier-prime",
  display: "swap",
  adjustFontFallback: true,
});

const ogImagePath = join(process.cwd(), "public", "og-image.png");
const hasOgImage = existsSync(ogImagePath);

export const metadata: Metadata = {
  metadataBase: new URL(env.NEXT_PUBLIC_SITE_URL),
  applicationName: site.nameAr,
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: site.nameAr, statusBarStyle: "default" },
  title: {
    default: `${site.nameAr} | ${site.nameEn}`,
    template: `%s | ${site.nameAr}`,
  },
  description: site.descriptionAr,
  keywords: [
    "هدايا",
    "غزة",
    "زمرودة",
    "بوكس هدايا",
    "ورد",
    "عطور",
    "إكسسوارات",
  ],
  openGraph: {
    title: `${site.nameAr} | ${site.nameEn}`,
    description: site.descriptionAr,
    locale: "ar_PS",
    type: "website",
    ...(hasOgImage ? { images: [{ url: "/og-image.png", width: 1200, height: 630 }] } : {}),
  },
  ...(hasOgImage ? { twitter: { card: "summary_large_image" as const, images: ["/og-image.png"] } } : {}),
};

export const viewport: Viewport = {
  themeColor: "#1e1229",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="ar"
      dir="rtl"
      suppressHydrationWarning
      // Tells Next.js the global `scroll-behavior: smooth` is intentional, so
      // it can still jump instantly on route transitions instead of gliding.
      data-scroll-behavior="smooth"
      className={`${cairo.variable} ${reemKufi.variable} ${newsreader.variable} ${amiri.variable} ${courierPrime.variable}`}
    >
      <head><IntroHead /></head>
      <body className="flex min-h-dvh flex-col">
        <button type="button" id="zm-intro-skip" aria-label="تخطي افتتاحية زمردة" />
        <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:start-2 focus:top-2 focus:z-50 focus:rounded-full focus:bg-primary focus:px-4 focus:py-2 focus:text-white">
          تخطّي إلى المحتوى
        </a>
        {children}
        <RegisterServiceWorker />
      </body>
    </html>
  );
}
