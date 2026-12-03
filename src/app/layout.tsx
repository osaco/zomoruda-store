import { IntroHead } from "@/features/home/components/AppIntro";
import type { Metadata, Viewport } from "next";
import { existsSync } from "node:fs";
import { join } from "node:path";
import "./fonts/faces.css";
import "./globals.css";
import { site } from "@/lib/site";
import { env } from "@/lib/env";
import { RegisterServiceWorker } from "@/components/pwa/RegisterServiceWorker";

const ogImagePath = join(process.cwd(), "public", "og-image.png");
const hasOgImage = existsSync(ogImagePath);
const metadataBase = new URL(env.NEXT_PUBLIC_SITE_URL);
const ogImage = new URL("/og-image.png", metadataBase);

export const metadata: Metadata = {
  metadataBase,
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
    ...(hasOgImage ? { images: [{ url: ogImage, width: 1200, height: 630 }] } : {}),
  },
  ...(hasOgImage ? { twitter: { card: "summary_large_image" as const, images: [ogImage] } } : {}),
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
