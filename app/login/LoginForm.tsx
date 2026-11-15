"use client";

import Image from "next/image";
import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import { Lock, User } from "lucide-react";
import { useLanguage } from "@/lib/i18n/context";
import { LanguageSwitch } from "@/components/LanguageSwitch";
import { loginAction, type LoginState } from "./actions";

function SubmitButton() {
  const { pending } = useFormStatus();
  const { t } = useLanguage();
  return (
    <button
      type="submit"
      disabled={pending}
      className="w-full rounded-2xl bg-brand-500 px-4 py-3 text-sm font-semibold text-white shadow-soft transition-colors hover:bg-brand-600 disabled:opacity-60"
    >
      {pending ? t.auth.submitting : t.auth.submit}
    </button>
  );
}

export function LoginForm({ next }: { next: string }) {
  const { t } = useLanguage();
  const [state, formAction] = useActionState<LoginState, FormData>(loginAction, null);

  const errorText =
    state?.error === "invalid"
      ? t.auth.errInvalid
      : state?.error === "disabled"
        ? t.auth.errDisabled
        : state?.error === "locked"
          ? t.auth.errLocked
          : state?.error === "server"
          ? t.auth.errServer
          : null;

  return (
    <div className="flex min-h-[80vh] items-center justify-center">
      <div className="w-full max-w-sm rounded-3xl bg-white p-6 shadow-card sm:p-8">
        <div className="mb-6 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Image src="/logo.png" alt="Ummed" width={40} height={40} className="h-10 w-10 rounded-2xl shadow-soft" priority />
            <span className="text-lg font-bold tracking-tight text-ink-900">
              UMMED <span className="text-brand-500">Analytics</span>
            </span>
          </div>
          <LanguageSwitch />
        </div>

        <h1 className="text-xl font-bold text-ink-900">{t.auth.title}</h1>
        <p className="mt-1 text-sm text-ink-500">{t.auth.subtitle}</p>

        <form action={formAction} className="mt-6 space-y-3">
          <input type="hidden" name="next" value={next} />
          <label className="flex items-center gap-2 rounded-2xl bg-surface px-4 py-3 focus-within:ring-2 focus-within:ring-brand-400">
            <User size={16} className="text-ink-400" />
            <input
              name="username"
              key={state?.username ?? ""}
              defaultValue={state?.username ?? ""}
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              required
              placeholder={t.auth.username}
              className="w-full bg-transparent text-sm text-ink-900 outline-none placeholder:text-ink-400"
            />
          </label>
          <label className="flex items-center gap-2 rounded-2xl bg-surface px-4 py-3 focus-within:ring-2 focus-within:ring-brand-400">
            <Lock size={16} className="text-ink-400" />
            <input
              name="password"
              type="password"
              autoComplete="current-password"
              required
              placeholder={t.auth.password}
              className="w-full bg-transparent text-sm text-ink-900 outline-none placeholder:text-ink-400"
            />
          </label>
          {errorText && <p className="text-sm font-medium text-red-600">{errorText}</p>}
          <SubmitButton />
        </form>
      </div>
    </div>
  );
}
