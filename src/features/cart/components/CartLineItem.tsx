"use client";

import Image from "next/image";
import Link from "next/link";
import { Minus, Plus, Trash2 } from "lucide-react";
import { formatPrice } from "@/lib/format";
import { catalogImageSize, getStorefrontImageUrl } from "@/lib/storefront-images";
import { cartLineTotal, useCart, type CartLine } from "../store";

export function CartLineItem({ line, compact = false }: { line: CartLine; compact?: boolean }) {
  const setQuantity = useCart((s) => s.setQuantity);
  const remove = useCart((s) => s.remove);
  const imageUrl = catalogImageSize(getStorefrontImageUrl(line.slug, line.imageUrl), "small");

  return (
    <li className={`flex gap-3 py-4 ${line.isGiftBox || line.giftBoxId ? "border-s-4 border-primary bg-primary-light/60 px-3" : "my-2"}`}>
      <Link href={`/product/${line.slug}`} className="shrink-0">
        <Image
          src={imageUrl}
          alt={line.nameAr}
          width={compact ? 64 : 88}
          height={compact ? 64 : 88}
          sizes={compact ? "64px" : "88px"}
          className="rounded-image bg-primary-light object-contain p-1"
        />
      </Link>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex items-start justify-between gap-2">
          <Link href={`/product/${line.slug}`} className="tap inline-flex min-h-11 line-clamp-2 items-center text-sm font-bold text-ink hover:text-primary">
            {line.nameAr}
          </Link>
          <button
            type="button"
            onClick={() => remove(line.key)}
            aria-label={`حذف ${line.nameAr}`}
            className="tap rounded-full p-1 text-muted hover:bg-danger/10 hover:text-danger"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
        {line.options.length > 0 && (
          <p className="text-xs text-muted">{line.options.map((o) => `${o.nameAr}: ${o.valueAr}`).join(" • ")}</p>
        )}
        {line.giftBoxId && <p className="text-xs font-medium text-primary">داخل بوكس: {line.giftBoxName}</p>}
        {line.customName && <p className="text-xs text-muted">الاسم: {line.customName}</p>}
        {line.itemNote && <p className="break-words text-xs text-muted">ملاحظة: {line.itemNote}</p>}
        {line.cardMessage && <p className="line-clamp-1 text-xs text-muted">الكرت: {line.cardMessage}</p>}
        {line.photoPath && <p className="text-xs text-success">✓ تم رفع الصورة</p>}
        <div className="mt-1 flex items-center justify-between">
          {!line.isGiftBox ? <div className="flex items-center rounded-full border border-primary/15">
            <button type="button" aria-label="زيادة الكمية" onClick={() => setQuantity(line.key, line.quantity + 1)} className="tap p-1.5 text-primary">
              <Plus className="h-3.5 w-3.5" />
            </button>
            <span className="min-w-6 text-center text-sm font-bold" aria-live="polite">{line.quantity}</span>
            <button type="button" aria-label="إنقاص الكمية" onClick={() => setQuantity(line.key, line.quantity - 1)} className="tap p-1.5 text-primary">
              <Minus className="h-3.5 w-3.5" />
            </button>
          </div> : <span className="text-xs text-muted">بوكس واحد</span>}
          <span className="text-sm font-bold text-primary">{formatPrice(cartLineTotal(line))}</span>
        </div>
      </div>
    </li>
  );
}
