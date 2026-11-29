"use client";

import { useEffect } from "react";
import { warmAllData } from "@/app/actions";

declare global {
  interface Window {
    __msWarmed?: boolean;
    __msPlLoading?: boolean;
  }
}

/**
 * Fires once per browser session, shortly after the dashboard paints, to
 * pre-load Analytics/Expenses/CRM data in the background. Renders nothing.
 */
export function CacheWarmer() {
  useEffect(() => {
    if (typeof window === "undefined" || window.__msWarmed) return;
    // Only from the dashboard. Elsewhere (e.g. the monthly report) the page's
    // own slow MoySklad requests would be queued behind the warm-up and could
    // run past the function time limit.
    if (window.location.pathname !== "/") return;
    window.__msWarmed = true;
    const warm = () => warmAllData().catch(() => {});
    const timer = setTimeout(() => {
      // On the dashboard, wait until its 12-month chart has loaded: MoySklad
      // rejects overlapping requests from one account, so warming in parallel
      // would slow the chart down (or make it fail) instead of helping.
      if (window.__msPlLoading) window.addEventListener("ms:pl-done", warm, { once: true });
      else warm();
    }, 800);
    return () => clearTimeout(timer);
  }, []);

  return null;
}
