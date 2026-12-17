import { Suspense } from "react";
import { getYearlyReport, yearParam, YEARLY_FIRST_YEAR } from "@/lib/yearlyReport";
import { YearlyReportView } from "@/components/views/YearlyReportView";
import { PageSkeleton } from "@/components/PageSkeleton";
import { todayYmd } from "@/lib/tashkent";

export const revalidate = 0;
// A cold load reads a whole year of shipments and payments from MoySklad.
export const maxDuration = 300;

async function YearlyReport({ year }: { year: number }) {
  const data = await getYearlyReport(year);
  const current = Number(todayYmd().slice(0, 4));
  const years: number[] = [];
  for (let y = current; y >= YEARLY_FIRST_YEAR; y--) years.push(y);
  return <YearlyReportView data={data} years={years} />;
}

export default async function YearlyPage({ searchParams }: { searchParams: Promise<{ y?: string }> }) {
  const sp = await searchParams;
  const year = yearParam(sp.y);
  return (
    <Suspense key={year} fallback={<PageSkeleton cards={6} />}>
      <YearlyReport year={year} />
    </Suspense>
  );
}
