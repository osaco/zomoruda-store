"use client";

import { useMemo, useState } from "react";
import { MessageCircle, Minus, Plus, Share2, ShoppingBag } from "lucide-react";
import type { Product } from "@/types/db";
import { AVAILABILITY_LABELS_AR } from "@/types/enums";
import { Badge } from "@/components/ui/Badge";
import { Input } from "@/components/ui/Input";
import { discountPercent, formatPrice } from "@/lib/format";
import { whatsappLink } from "@/lib/site";
import { getProductStorefrontImage } from "@/lib/storefront-images";
import { cn } from "@/lib/utils";
import { useCart } from "@/features/cart/store";
import { CARD_MESSAGE_MAX, ITEM_NOTE_MAX } from "@/features/checkout/limits";
import { productWhatsappMessage } from "@/features/orders/lib/whatsapp-message";
import { PhotoUploadField } from "./PhotoUploadField";

export function ProductPurchasePanel({ product, ordersPaused, siteUrl, whatsappNumber }: { product: Product; ordersPaused: boolean; siteUrl: string; whatsappNumber: string }) {
  const add = useCart((s) => s.add);
  const [selected, setSelected] = useState<Record<string, string>>(() =>
    Object.fromEntries(product.options.filter((o) => o.isRequired && o.values[0]).map((o) => [o.nameAr, o.values[0].valueAr])),
  );
  const [quantity, setQuantity] = useState(1);
  const [itemNote, setItemNote] = useState("");
  const [customName, setCustomName] = useState("");
  const [cardMessage, setCardMessage] = useState("");
  const [photoPath, setPhotoPath] = useState<string | null>(null);
  const [shared, setShared] = useState(false);
  const [customFieldFocused, setCustomFieldFocused] = useState(false);

  const chosen = useMemo(
    () =>
      product.options.flatMap((o) => {
        const v = o.values.find((x) => x.valueAr === selected[o.nameAr]);
        return v ? [{ nameAr: o.nameAr, valueAr: v.valueAr, priceDelta: v.priceDelta }] : [];
      }),
    [product.options, selected],
  );
  const nameFee = customName.trim() ? product.namePrice : 0;
  const cardMessageFee = cardMessage.trim() ? product.cardMessagePrice : 0;
  const photoFee = photoPath ? product.photoPrice : 0;
  const unitPrice = product.price + chosen.reduce((d, o) => d + o.priceDelta, 0) + nameFee + cardMessageFee + photoFee;
  const off = discountPercent(product.price, product.compareAtPrice);
  const displayImage = getProductStorefrontImage(product);
  const soldOut = product.availability === "out_of_stock" || (product.availability === "in_stock" && product.stockQty < 1);
  const disabled = soldOut || ordersPaused;
  const missingRequired = product.options.some((option) => option.isRequired && !selected[option.nameAr]) ||
    (product.nameRequired && !customName.trim()) || (product.cardMessageRequired && !cardMessage.trim()) ||
    (product.photoRequired && !photoPath);
  const addToCart = () => add({
    productId: product.id,
    slug: product.slug,
    nameAr: product.nameAr,
    imageUrl: displayImage.src,
    unitPrice: product.price,
    quantity,
    options: chosen,
    itemNote: itemNote.trim() || null,
    customName: customName.trim() || null,
    cardMessage: cardMessage.trim() || null,
    photoPath,
    nameFee,
    cardMessageFee,
    photoFee,
    giftBoxKey: null,
    giftBoxId: null,
    giftBoxName: null,
    isGiftBox: false,
    giftBoxCapacity: null,
  });

  const blurCustomField = () => requestAnimationFrame(() => {
    setCustomFieldFocused(document.activeElement instanceof HTMLElement && document.activeElement.matches("input,select,textarea"));
  });

  const share = async () => {
    const url = `${siteUrl}/product/${product.slug}`;
    if (navigator.share) await navigator.share({ title: product.nameAr, url }).catch(() => {});
    else {
      await navigator.clipboard.writeText(url);
      setShared(true);
    }
  };

  return (
    <div className="space-y-5 pb-24 lg:pb-0" onFocusCapture={(event) => {
      if (event.target instanceof HTMLElement && event.target.matches("input,select,textarea")) setCustomFieldFocused(true);
    }} onBlurCapture={blurCustomField}>
      <div>
        <div className="mb-2 flex flex-wrap gap-1.5">
          {product.isNew && <Badge variant="new">جديد</Badge>}
          {off && <Badge variant="sale">خصم {off}%</Badge>}
          <Badge variant={soldOut ? "danger" : product.availability === "made_to_order" ? "gold" : "success"}>
            {soldOut ? AVAILABILITY_LABELS_AR.out_of_stock : AVAILABILITY_LABELS_AR[product.availability]}
          </Badge>
        </div>
        <h1 className="font-heading text-2xl font-bold leading-snug text-ink md:text-3xl">{product.nameAr}</h1>
        <div className="mt-2 flex items-baseline gap-3">
          <span className="text-2xl font-bold text-primary" aria-live="polite">{formatPrice(unitPrice)}</span>
          {off && <span className="text-muted line-through">{formatPrice(product.compareAtPrice!)}</span>}
        </div>
      </div>

      <p className="text-sm leading-7 text-ink/80">{product.descriptionAr}</p>

      {product.options.map((option) => (
        <fieldset key={option.id}>
          <legend className="mb-2 text-sm font-bold">{option.nameAr}</legend>
          <div className="flex flex-wrap gap-2">
            {option.values.map((value) => {
              const active = selected[option.nameAr] === value.valueAr;
              return (
                <button
                  key={value.valueAr}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setSelected((s) => ({ ...s, [option.nameAr]: value.valueAr }))}
                  className={cn(
                    "tap rounded-full border px-4 py-2 text-sm transition",
                    active ? "border-primary bg-primary text-white" : "border-primary/20 bg-surface hover:border-primary",
                  )}
                >
                  {value.valueAr}
                  {value.priceDelta > 0 && <span className="ms-1 text-xs opacity-80">+{formatPrice(value.priceDelta)}</span>}
                </button>
              );
            })}
          </div>
        </fieldset>
      ))}

      <label className="block space-y-1 text-sm">ملاحظات على هذه الهدية (اختياري)<textarea value={itemNote} onChange={event => setItemNote(event.target.value)} rows={2} maxLength={ITEM_NOTE_MAX} className="field" /></label>

      {(product.allowName || product.allowCardMessage || product.allowPhotoUpload) && (
        <div className="card space-y-4 p-4">
          <p className="text-sm font-bold text-primary">✨ خصّصي هديتك</p>
          {product.allowName && (
            <Input label={`الاسم على الهدية${product.nameRequired ? " (مطلوب)" : " (اختياري)"}`} maxLength={40} value={customName} onChange={(e) => setCustomName(e.target.value)} placeholder="مثال: لين" />
          )}
          {product.allowCardMessage && (
            <div className="space-y-1.5">
              <label htmlFor="card-message" className="text-sm font-medium">رسالة الكرت{product.cardMessageRequired ? " (مطلوبة)" : " (اختيارية)"}</label>
              <textarea
                id="card-message"
                rows={3}
                maxLength={CARD_MESSAGE_MAX}
                value={cardMessage}
                onChange={(e) => setCardMessage(e.target.value)}
                placeholder="اكتبي رسالتك..."
                className="field"
              />
              <p className="text-end text-xs text-muted">{cardMessage.length}/{CARD_MESSAGE_MAX}</p>
            </div>
          )}
          {product.allowPhotoUpload && <PhotoUploadField label={`الصورة المطلوب طباعتها${product.photoRequired ? " (مطلوبة)" : " (اختيارية)"}`} kind="photo" value={photoPath} onChange={setPhotoPath} />}
        </div>
      )}

      <div className="flex items-center gap-3">
        <div className="flex items-center rounded-full border border-primary/15">
          <button type="button" aria-label="زيادة" onClick={() => setQuantity((q) => Math.min(50, q + 1))} className="tap p-3 text-primary"><Plus className="h-4 w-4" /></button>
          <span className="min-w-8 text-center font-bold">{quantity}</span>
          <button type="button" aria-label="إنقاص" onClick={() => setQuantity((q) => Math.max(1, q - 1))} className="tap p-3 text-primary"><Minus className="h-4 w-4" /></button>
        </div>
        <button
          type="button"
          disabled={disabled || missingRequired}
          onClick={addToCart}
          className="btn-primary flex-1"
        >
          <ShoppingBag className="h-5 w-5" />
          {soldOut ? "نفد من المخزون" : ordersPaused ? "الطلبات متوقفة مؤقتاً" : missingRequired ? "أكملي خيارات المنتج" : "أضيفي للسلة"}
        </button>
      </div>

      <div className="flex gap-3">
        <a
          href={whatsappLink(productWhatsappMessage(product, unitPrice, siteUrl, chosen), whatsappNumber)}
          target="_blank"
          rel="noopener noreferrer"
          className="btn flex-1 border border-emerald/30 bg-emerald/10 text-emerald hover:bg-emerald hover:text-white transition"
        >
          <MessageCircle className="h-5 w-5" /> استفسار عن المنتج عبر واتساب
        </a>
        <button type="button" onClick={share} className="btn-secondary" aria-label="مشاركة المنتج">
          <Share2 className="h-5 w-5" />
          <span className="sr-only md:not-sr-only">{shared ? "تم النسخ" : "مشاركة"}</span>
        </button>
      </div>
      <p className="text-xs text-muted">
        ملاحظة: زر الواتساب هنا مخصص للاستفسار السريع عن توفر وتفاصيل المنتج؛ لإتمام الشراء وحفظ طلبك، أضيفي المنتج إلى السلة ثم تابعي خطوات الطلب.
      </p>
      {!customFieldFocused && <div className="fixed inset-x-0 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-30 flex items-center gap-3 border-t border-primary/10 bg-surface/95 px-4 py-3 shadow-soft backdrop-blur lg:hidden">
        <div className="min-w-0">
          <p className="text-xs text-muted">السعر</p>
          <p className="font-bold text-primary">{formatPrice(unitPrice * quantity)}</p>
        </div>
        <button type="button" disabled={disabled || missingRequired} onClick={addToCart} className="btn-primary min-h-11 flex-1 !py-2">
          <ShoppingBag className="h-4 w-4" aria-hidden="true" /> {soldOut ? "نفد من المخزون" : ordersPaused ? "الطلبات متوقفة" : missingRequired ? "أكملي خيارات المنتج" : "أضيفي للسلة"}
        </button>
      </div>}
    </div>
   );
}
