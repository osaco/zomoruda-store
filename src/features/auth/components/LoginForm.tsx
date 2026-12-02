"use client";

import { useActionState } from "react";
import { Loader2 } from "lucide-react";
import { Input } from "@/components/ui/Input";
import { login, type LoginState } from "../server/actions";

export function LoginForm({ demo, mfa }: { demo: boolean; mfa?: boolean }) {
  const [state, action, pending] = useActionState<LoginState, FormData>(login, {});
  return (
    <form action={action} className="card w-full max-w-sm space-y-4 p-6">
      <h1 className="text-center font-heading text-2xl font-bold text-primary">لوحة تحكم زُمُرّدة</h1>
      <Input
        name="username"
        type="text"
        label="اسم المستخدم"
        dir="ltr"
        autoComplete="username"
        required
      />
      {demo && <p className="rounded-input bg-accent/10 p-3 text-xs text-ink">وضع تجريبي: بيانات الدخول مضبوطة في ADMIN_LOGIN_USERNAME وADMIN_LOGIN_PASSWORD.</p>}
      <Input name="password" type="password" label="كلمة المرور" dir="ltr" autoComplete="current-password" required />
      {mfa && <Input name="otp" label="رمز تطبيق المصادقة" inputMode="numeric" autoComplete="one-time-code" maxLength={6} required dir="ltr" />}
      {state.error && <p role="alert" className="text-sm text-danger">{state.error}</p>}
      <button disabled={pending} className="btn-primary w-full">
        {pending && <Loader2 className="h-4 w-4 animate-spin" />} دخول
      </button>
    </form>
  );
}
