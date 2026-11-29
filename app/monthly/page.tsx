import { getMonthReport, type MonthReportMode } from "@/lib/reports";
import { MonthlyReportView } from "@/components/views/MonthlyReportView";

export const revalidate = 0;
// A cold report reads two months of sales, every customer's history and stock
// from MoySklad, which can take over a minute from the server.
export const maxDuration = 300;

export default async function MonthlyPage({ searchParams }: { searchParams: Promise<{ m?: string }> }) {
  const sp = await searchParams;
  const mode: MonthReportMode = sp.m === "prev" ? "prev" : "cur";
  const data = await getMonthReport(mode);
  return <MonthlyReportView data={data} />;
}
