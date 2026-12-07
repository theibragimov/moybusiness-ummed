"use client";

import { useRouter } from "next/navigation";
import { startTransition } from "react";
import { AlertTriangle, RotateCw } from "lucide-react";
import { useLanguage } from "@/lib/i18n/context";

/** "Couldn't load" card with a Retry button that re-runs the server render. */
export function LoadError({ onReset, compact = false }: { onReset?: () => void; compact?: boolean }) {
  const { t } = useLanguage();
  const router = useRouter();

  const retry = () =>
    startTransition(() => {
      router.refresh();
      onReset?.();
    });

  return (
    <div
      className={`flex flex-col items-center gap-4 rounded-3xl bg-white px-6 text-center shadow-card ${
        compact ? "py-8" : "py-12"
      }`}
    >
      <span className="flex h-12 w-12 items-center justify-center rounded-full bg-red-50 text-red-500">
        <AlertTriangle size={22} />
      </span>
      <div className="space-y-1">
        <h2 className="text-lg font-bold text-ink-900">{t.common.loadFailed}</h2>
        <p className="max-w-md text-sm text-ink-500">{t.common.loadFailedHint}</p>
      </div>
      <button
        type="button"
        onClick={retry}
        className="flex items-center gap-2 rounded-full bg-brand-500 px-5 py-2.5 text-sm font-medium text-white shadow-soft hover:bg-brand-600"
      >
        <RotateCw size={16} />
        {t.common.retry}
      </button>
    </div>
  );
}
