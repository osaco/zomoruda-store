import { publicCatalogRead } from "@/lib/data/public-catalog";
import "server-only";
import { cache } from "react";
import { site } from "@/lib/site";
import { getRepos } from "@/lib/data";
import { SETTING_KEYS, type StoreSettings } from "../keys";

export const getStoreSettings = cache(async (): Promise<StoreSettings> => {
  const all = new Map((await getRepos().settings.all()).map((s) => [s.key, s.value]));
  return {
    homeHero: all.get(SETTING_KEYS.homeHero) || "/showcase/rose-bouquet.webp",
    homeBox: all.get(SETTING_KEYS.homeBox) || "/home/gift-studio.webp",
    ordersPaused: all.get(SETTING_KEYS.ordersPaused) === "true",
    ordersPausedMessage: all.get(SETTING_KEYS.ordersPausedMessage) ?? "استقبال الطلبات متوقف مؤقتاً.",
    bankDetails: all.get(SETTING_KEYS.bankDetails) ?? "",
    contactInstagram: all.get(SETTING_KEYS.contactInstagram) || site.instagram,
    contactAddress: all.get(SETTING_KEYS.contactAddress) || site.addressAr,
    contactHours: all.get(SETTING_KEYS.contactHours) || site.hoursAr,
    contactMapUrl: all.get(SETTING_KEYS.contactMapUrl) || site.mapUrl,
    orderWhatsappNumber: all.get(SETTING_KEYS.orderWhatsappNumber) || site.whatsapp,
    announcement: all.get(SETTING_KEYS.announcement) ?? "",
  };
});

// Whitelist the fields used by the public layout. Checkout and admin use live settings.
export const getPublicStoreSettings = cache(() => publicCatalogRead("storefront-settings", async () => {
  const s = await getStoreSettings();
  return {
    homeHero: s.homeHero, homeBox: s.homeBox, ordersPaused: s.ordersPaused, ordersPausedMessage: s.ordersPausedMessage,
    announcement: s.announcement, orderWhatsappNumber: s.orderWhatsappNumber, contactInstagram: s.contactInstagram,
    contactAddress: s.contactAddress, contactHours: s.contactHours, contactMapUrl: s.contactMapUrl,
  };
}));
