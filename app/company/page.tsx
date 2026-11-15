import { getDebtsData, getCompanyHealth, getNetProfitData } from "@/lib/reports";
import { todayYmd, monthStartYmd, monthEndYmd, ymdParam } from "@/lib/tashkent";
import { CompanyView } from "@/components/views/CompanyView";

export const revalidate = 0;

export default async function CompanyPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  const sp = await searchParams;
  const today = todayYmd();
  const monthStart = monthStartYmd();
  const from = ymdParam(sp.from, monthStart);
  const to = ymdParam(sp.to, monthEndYmd());
  const [data, health, netProfit] = await Promise.all([
    getDebtsData(),
    getCompanyHealth(today, monthStart),
    getNetProfitData(from, to),
  ]);
  return <CompanyView data={data} health={health} netProfit={netProfit} />;
}
