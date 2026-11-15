import { getAnalyticsData } from "@/lib/reports";
import { monthStartYmd, monthEndYmd, ymdParam } from "@/lib/tashkent";
import { AnalyticsView } from "@/components/views/AnalyticsView";

export const revalidate = 0;

export default async function AnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  const sp = await searchParams;
  const from = ymdParam(sp.from, monthStartYmd());
  const to = ymdParam(sp.to, monthEndYmd());
  const data = await getAnalyticsData(from, to);
  return <AnalyticsView data={data} from={from} to={to} />;
}
