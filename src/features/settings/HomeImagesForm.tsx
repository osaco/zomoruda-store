"use client";

import { useState } from "react";
import { EntityImageField } from "@/features/admin/entities/EntityForm";
import { saveHomeImages } from "./server/actions";

export function HomeImagesForm({ hero, box }: { hero: string; box: string }) {
  const [uploading, setUploading] = useState(false);
  return <form action={saveHomeImages} className="card mt-6 max-w-2xl space-y-4 p-5">
    <h2 className="font-heading font-bold">صور واجهة المتجر</h2>
    <p className="text-sm text-muted">إزالة الصورة تعيد الصورة الأصلية عند الحفظ.</p>
    {([["hero", "الصورة الرئيسية", hero], ["box", "صورة استوديو البوكس", box]] as const).map(([name, label, value]) =>
      <EntityImageField key={name} entity="banners" field={{ name, label, type: "url" }}
        value={value} uploading={uploading} setUploading={setUploading} />)}
    <button disabled={uploading} className="btn-primary">حفظ صور الواجهة</button>
  </form>;
}
