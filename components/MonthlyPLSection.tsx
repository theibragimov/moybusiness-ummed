"use client";

import { useCallback, useEffect, useState } from "react";
import { getDashboardMonthlyPLAction } from "@/app/actions";
import { MonthlyPLChart } from "@/components/charts/MonthlyPLChart";
import { useLanguage } from "@/lib/i18n/context";
import type { MonthlyPLRow } from "@/lib/reports";

/**
 * Loads the 12-month trend in its own request, after the dashboard has shown.
 * A cold load fetches 12 slow MoySklad reports; each finished month is cached
 * as it arrives, so if one request runs out of time the retry picks up where
 * it stopped instead of starting over.
 */
export function MonthlyPLSection() {
  const { t } = useLanguage();
  const [data, setData] = useState<MonthlyPLRow[] | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    setFailed(false);
    window.__msPlLoading = true;
    try {
      let rows: MonthlyPLRow[] | null = null;
      for (let attempt = 0; attempt < 3 && !rows; attempt++) {
        rows = await getDashboardMonthlyPLAction().catch(() => null);
      }
      if (rows) setData(rows);
      else setFailed(true);
    } finally {
      window.__msPlLoading = false;
      window.dispatchEvent(new Event("ms:pl-done"));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (data) return <MonthlyPLChart data={data} />;

  if (failed) {
    return (
      <div className="flex h-64 flex-col items-center justify-center gap-3 text-sm text-ink-500">
        <p>{t.common.error}</p>
        <button
          onClick={load}
          className="rounded-full bg-surface px-4 py-2 text-xs font-semibold text-ink-700 hover:text-ink-900"
        >
          {t.common.retry}
        </button>
      </div>
    );
  }

  return (
    <div className="flex h-64 animate-pulse items-center justify-center rounded-xl bg-surface text-sm text-ink-400">
      {t.common.loading}
    </div>
  );
}
