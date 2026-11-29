import { getMonthReport, type MonthReportMode } from "@/lib/reports";
import { MonthlyReportView } from "@/components/views/MonthlyReportView";

export const revalidate = 0;

export default async function MonthlyPage({ searchParams }: { searchParams: Promise<{ m?: string }> }) {
  const sp = await searchParams;
  const mode: MonthReportMode = sp.m === "prev" ? "prev" : "cur";
  const data = await getMonthReport(mode);
  return <MonthlyReportView data={data} />;
}
