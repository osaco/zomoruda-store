import { Header } from "@/components/layout/Header";
import { Footer } from "@/components/layout/Footer";
import { BottomNav } from "@/components/layout/BottomNav";
import { FloatingWhatsApp } from "@/components/layout/FloatingWhatsApp";
import { AnnouncementBar } from "@/components/layout/AnnouncementBar";
import { DeferredCartDrawer } from "@/features/cart/components/DeferredCartDrawer";
import { getPublicStoreSettings } from "@/features/settings/server/queries";

export const dynamic = "force-dynamic";

export default async function StoreLayout({ children }: { children: React.ReactNode }) {
  const settings = await getPublicStoreSettings();
  return (
    <>
      <AnnouncementBar
        text={settings.ordersPaused ? settings.ordersPausedMessage : settings.announcement}
        tone={settings.ordersPaused ? "warning" : "default"}
      />
      <Header whatsappNumber={settings.orderWhatsappNumber} />
      <main id="main" className="flex-1 pb-[calc(5rem+env(safe-area-inset-bottom))] lg:pb-0">{children}</main>
      <Footer />
      <BottomNav whatsappNumber={settings.orderWhatsappNumber} />
      <FloatingWhatsApp whatsappNumber={settings.orderWhatsappNumber} />
      <DeferredCartDrawer />
    </>
  );
}
