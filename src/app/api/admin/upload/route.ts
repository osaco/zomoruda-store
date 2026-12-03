import { NextResponse } from "next/server";
import { isSupabaseConfigured } from "@/lib/env";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { getActiveSession } from "@/features/auth/session";
import { getRequestIp, isRateLimited } from "@/lib/rate-limit";
import { hasImageSignature, imageFileExtension, readUploadForm, isBodyTooLarge } from "@/lib/image-upload";

const ALLOWED_TYPES = ["image/jpeg", "image/png", "image/webp", "image/avif", "image/heic", "image/heif"];
const MAX_BYTES = 200 * 1024;
const MAX_BODY_BYTES = 410 * 1024;

/** Product image upload (admin only) -> public "products" bucket, returns a public URL. */
export async function POST(request: Request) {
  const session = await getActiveSession();
  if (!session) return NextResponse.json({ ok: false, error: "غير مصرح" }, { status: 401 });
  if (session.role !== "admin") return NextResponse.json({ ok: false, error: "صلاحية المدير مطلوبة" }, { status: 403 });
  if (isBodyTooLarge(request, MAX_BODY_BYTES)) {
    return NextResponse.json({ ok: false, error: "تعذّر رفع الصورة بهذا الحجم" }, { status: 413 });
  }
  try {
    const ip = await getRequestIp(request.headers);
    if (await isRateLimited("admin-upload-ip", ip, 60, 10 * 60)) {
      return NextResponse.json({ ok: false, error: "تم تجاوز حد رفع الصور" }, { status: 429 });
    }
  } catch {
    return NextResponse.json({ ok: false, error: "تعذر التحقق من طلب الرفع" }, { status: 503 });
  }
  const form = await readUploadForm(request, MAX_BODY_BYTES);
  if (form === "too-large") return NextResponse.json({ ok: false, error: "الملف كبير جداً" }, { status: 413 });
  const file = form?.get("file");
  if (!(file instanceof File) || !ALLOWED_TYPES.includes(file.type)) {
    return NextResponse.json({ ok: false, error: "ملف غير صالـح أو صيغة غير مدعومة" }, { status: 400 });
  }
  if (file.size <= 0 || file.size > MAX_BYTES) {
    return NextResponse.json({ ok: false, error: "حجم الصورة بعد الضغط يجب ألا يتجاوز 200 كيلوبايت" }, { status: 400 });
  }
  if (!(await hasImageSignature(file))) {
    return NextResponse.json({ ok: false, error: "محتوى الملف لا يطابق صيغة الصورة" }, { status: 400 });
  }
  if (!isSupabaseConfigured) {
    return NextResponse.json(
      { ok: false, error: "وضع العرض فقط: يتطلب Supabase. قم بتهيئة بيانات الاعتماد للرفع" },
      { status: 503 },
    );
  }

  const ext = imageFileExtension(file.type);
  const folder = "catalog/" + crypto.randomUUID();
  const files: [string, File][] = [];
  const hasVariants = form?.has("small") || form?.has("medium");
  if (hasVariants) {
    for (const [size, limit] of [["small", 70], ["medium", 120]] as const) {
      const variant = form?.get(size);
      if (!(variant instanceof File) || variant.type !== file.type || variant.size > limit * 1024 ||
          !(await hasImageSignature(variant))) {
        return NextResponse.json({ ok: false, error: "تعذّر التحقق من نسخ الصورة." }, { status: 400 });
      }
      files.push([folder + "/" + size + "." + ext, variant]);
    }
  }
  // Publish the returned original only after both derivatives exist.
  const path = hasVariants ? folder + "/large." + ext : folder + "/original." + ext;
  files.push([path, file]);
  try {
    const origin = process.env.CATALOG_MEDIA_ORIGIN;
    if (origin) {
      const media = new URL(origin);
      if (media.protocol !== "https:" || media.origin !== origin) throw new Error("Invalid catalog media origin");
      const { getCloudflareContext } = await import("@opennextjs/cloudflare");
      const context = await getCloudflareContext({ async: true });
      const bucket = (context.env as { CATALOG_MEDIA?: {
        put(key: string, data: ArrayBuffer, options: { httpMetadata: { contentType: string; cacheControl: string } }): Promise<unknown>
      } }).CATALOG_MEDIA;
      if (!bucket) throw new Error("Missing CATALOG_MEDIA binding");
      for (const [key, image] of files) {
        await bucket.put(key, await image.arrayBuffer(), { httpMetadata: { contentType: image.type, cacheControl: "public, max-age=31536000, immutable" } });
      }
      return NextResponse.json({ ok: true, url: new URL(path, media).href });
    }
    const storage = supabaseAdmin().storage.from("products");
    for (const [key, image] of files) {
      const { error } = await storage.upload(key, await image.arrayBuffer(), {
        contentType: image.type, cacheControl: "31536000", upsert: false,
      });
      if (error) throw error;
    }
    return NextResponse.json({ ok: true, url: storage.getPublicUrl(path).data.publicUrl });
  } catch {
    return NextResponse.json({ ok: false, error: "تعذر رفع الصورة حالياً" }, { status: 503 });
  }
}
