import { Suspense } from "react";
import { getMonthReport } from "@/lib/reports";
import { MonthlyReportView } from "@/components/views/MonthlyReportView";
import { PageSkeleton } from "@/components/PageSkeleton";

export const revalidate = 0;
// A cold report reads two months of sales, every customer's history and stock
// from MoySklad, which can take over a minute from the server.
export const maxDuration = 300;

async function MonthlyReport({ month }: { month?: string }) {
  const data = await getMonthReport(month);
  return <MonthlyReportView data={data} />;
}

export default async function MonthlyPage({ searchParams }: { searchParams: Promise<{ m?: string }> }) {
  const sp = await searchParams;
  // Only `?m=` changes when switching months, so loading.tsx would not show again and the old
  // month would stay on screen with no sign that anything is happening. Keying the boundary on
  // the month shows the skeleton straight away on every switch.
  return (
    <Suspense key={sp.m ?? "cur"} fallback={<PageSkeleton cards={7} />}>
      <MonthlyReport month={sp.m} />
    </Suspense>
  );
}
