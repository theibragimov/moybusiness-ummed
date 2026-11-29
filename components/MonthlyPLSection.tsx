"use client";

import { useCallback, useEffect, useState } from "react";
import { getDashboardMonthPLAction } from "@/app/actions";
import { MonthlyPLChart } from "@/components/charts/MonthlyPLChart";
import { useLanguage } from "@/lib/i18n/context";
import type { MonthlyPLRow } from "@/lib/reports";

// Must match DASHBOARD_TREND_MONTHS in lib/reports.ts (a server-only module).
const MONTHS = 12;

/**
 * Loads the 12-month trend one month per request, after the dashboard has
 * shown. Each month is a few seconds and cached on its own, so no request
 * comes near the serverless time limit and a retry only redoes what failed.
 */
export function MonthlyPLSection() {
  const { t } = useLanguage();
  const [rows, setRows] = useState<(MonthlyPLRow | null)[]>(() => Array(MONTHS).fill(null));
  const [failed, setFailed] = useState(false);
  const [done, setDone] = useState(false);

  const load = useCallback(async (have: (MonthlyPLRow | null)[]) => {
    setFailed(false);
    window.__msPlLoading = true;
    const next = [...have];
    try {
      // Newest first, so the months people look at most fill in first. One at a
      // time: MoySklad rejects overlapping requests from the same account.
      for (let i = MONTHS - 1; i >= 0; i--) {
        if (next[i]) continue;
        for (let attempt = 0; attempt < 2 && !next[i]; attempt++) {
          next[i] = await getDashboardMonthPLAction(i).catch(() => null);
        }
        setRows([...next]);
      }
      if (next.every(Boolean)) setDone(true);
      else setFailed(true);
    } finally {
      window.__msPlLoading = false;
      window.dispatchEvent(new Event("ms:pl-done"));
    }
  }, []);

  useEffect(() => {
    load(Array(MONTHS).fill(null));
  }, [load]);

  if (done) return <MonthlyPLChart data={rows as MonthlyPLRow[]} />;

  const loaded = rows.filter(Boolean).length;
  if (failed) {
    return (
      <div className="flex h-64 flex-col items-center justify-center gap-3 text-sm text-ink-500">
        <p>
          {t.common.error} ({loaded}/{MONTHS})
        </p>
        <button
          onClick={() => load(rows)}
          className="rounded-full bg-surface px-4 py-2 text-xs font-semibold text-ink-700 hover:text-ink-900"
        >
          {t.common.retry}
        </button>
      </div>
    );
  }

  return (
    <div className="flex h-64 animate-pulse items-center justify-center rounded-xl bg-surface text-sm text-ink-400">
      {t.common.loading} {loaded}/{MONTHS}
    </div>
  );
}
