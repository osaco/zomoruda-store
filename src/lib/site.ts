
export const site = {
  nameAr: process.env.NEXT_PUBLIC_STORE_NAME_AR || "زُمُرّدة",
  nameEn: process.env.NEXT_PUBLIC_STORE_NAME_EN || "Zomoruda",
  tagline: "هدايا تُشبه من تُحبّ",
  descriptionAr:
    "متجر زمردة زُمُرّدة للهدايا في غزة: بوكسات، ورد، عطور، مستحضرات تجميل، أكواب وإكسسوارات وهدايا شخصية. تواصلي معنا لمعرفة القطع المتوفرة.",
  addressAr: "غزة - الرمال، مفترق البلميرا",
  whatsapp: process.env.NEXT_PUBLIC_WHATSAPP_NUMBER || "970567812644",
  instagram: "zomoruda1",
  hoursAr: "السبت - الخميس: 10 صباحاً - 9 مساءً",
  hoursCode: "SAT–THU // 10:00–21:00",
  mapUrl: "https://maps.google.com/?q=Al+Rimal+Gaza",
} as const;

export function whatsappLink(message?: string, number = site.whatsapp) {
  const base = `https://wa.me/${number}`;
  return message ? `${base}?text=${encodeURIComponent(message)}` : base;
}

export const defaultWhatsappMessage =
  "مرحباً " + site.nameAr + " 👋 أرغب بالاستفسار عن منتجاتكم والطلب.";
