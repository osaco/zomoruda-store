import { cookies } from "next/headers";
import { sign, verify } from "@/lib/signing";
import { z } from "zod";
import { NextResponse } from "next/server";
import { validUploadChallenge } from "@/features/uploads/verify-challenge";
import { env, isSupabaseConfigured } from "@/lib/env";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { getRequestIp, isRateLimited } from "@/lib/rate-limit";
import { hasImageSignature, imageFileExtension, readUploadForm, isBodyTooLarge } from "@/lib/image-upload";

const MAX_BYTES = 4 * 1024 * 1024;
const ALLOWED = ["image/jpeg", "image/png", "image/webp", "image/avif", "image/heic", "image/heif"];

const MAX_UPLOADS_PER_WINDOW = 15;

/** Customer uploads (transfer receipts, photos to print) -> private "uploads" bucket. */
export async function POST(request: Request) {
  if (isBodyTooLarge(request, MAX_BYTES)) {
    return NextResponse.json({ ok: false, error: "الحجم الأقصى 4 ميجابايت" }, { status: 413 });
  }
  let ip: string;
  try {
    ip = await getRequestIp(request.headers);
    if (await isRateLimited("upload-ip", ip, MAX_UPLOADS_PER_WINDOW, 10 * 60)) {
      return NextResponse.json(
        { ok: false, error: "تم تجاوز الحد المسموح لرفع الملفات، يرجى المحاولة لاحقاً" },
        { status: 429 },
      );
    }
  } catch {
    return NextResponse.json({ ok: false, error: "تعذر التحقق من طلب الرفع" }, { status: 503 });
  }

  const form = await readUploadForm(request, MAX_BYTES);
  if (form === "too-large") return NextResponse.json({ ok: false, error: "الملف كبير جداً" }, { status: 413 });
  const file = form?.get("file");
  const kindValue = form?.get("kind");
  if (kindValue !== "receipt" && kindValue !== "photo") {
    return NextResponse.json({ ok: false, error: "نوع الملف غير صالح" }, { status: 400 });
  }
  const kind = kindValue === "receipt" ? "receipts" : "photos";
  if (!(file instanceof File)) return NextResponse.json({ ok: false, error: "ملف مرفوع غير صالـح" }, { status: 400 });
  if (!ALLOWED.includes(file.type)) return NextResponse.json({ ok: false, error: "صيغة الملف غير مدعومة" }, { status: 400 });
  if (file.size <= 0 || file.size > MAX_BYTES) {
    return NextResponse.json({ ok: false, error: "الحجم الأقصى 4 ميجابايت" }, { status: 400 });
  }
  if (!(await hasImageSignature(file))) {
    return NextResponse.json({ ok: false, error: "محتوى الملف لا يطابق صيغة الصورة" }, { status: 400 });
  }

  const draft = z.uuid().safeParse(form?.get("draftId"));
  if (!draft.success) return NextResponse.json({ ok: false, error: "هوية السلة مطلوبة" }, { status: 400 });
  const ext = imageFileExtension(file.type);
  const path = `${kind}/draft/${sign("upload:" + draft.data)}/${crypto.randomUUID()}.${ext}`;

  if (!isSupabaseConfigured) {
    return NextResponse.json({ ok: true, path: `demo/${path}` });
  }

  try {
    if (!await validUploadChallenge(form?.get("challenge") ?? null, new URL(env.NEXT_PUBLIC_SITE_URL).hostname)) {
      return NextResponse.json({ ok: false, error: "أعيدي التحقق قبل رفع المرفق." }, { status: 403 });
    }
    const jar = await cookies();
    const [id, signature] = (jar.get("zm-upload-session")?.value ?? "").split(".");
    const sessionId = id && verify("upload-session:" + id, signature) ? id : crypto.randomUUID();
    if (sessionId !== id) jar.set("zm-upload-session", sessionId + "." + sign("upload-session:" + sessionId), {
      path: "/api/upload", httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict", maxAge: 172800,
    });
    if (await isRateLimited("upload-session", sessionId, 24, 86400)) {
      return NextResponse.json({ ok: false, error: "تجاوزتِ حد المرفقات اليومي." }, { status: 429 });
    }
    const db = supabaseAdmin();
    const quota = await db.rpc("reserve_cart_upload", { p_cart: sign("upload:" + draft.data), p_bytes: file.size });
    if (quota.error) throw quota.error;
    if (!quota.data) return NextResponse.json({ ok: false, error: "حد مرفقات السلة 12 ملفاً ومجموع 16 ميجابايت خلال يومين." }, { status: 429 });
    const { error } = await db
      .storage.from("uploads")
      .upload(path, Buffer.from(await file.arrayBuffer()), { contentType: file.type, upsert: false });
    if (error) return NextResponse.json({ ok: false, error: "فشل حفظ الملف المرفق" }, { status: 500 });
  } catch {
    return NextResponse.json({ ok: false, error: "تعذر حفظ الملف المرفق حالياً" }, { status: 503 });
  }
  return NextResponse.json({ ok: true, path });
}
