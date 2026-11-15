import { getCounterparties, getCustomerAbc } from "@/lib/reports";
import { monthStartYmd, monthEndYmd, todayYmd, daysAgoYmd, ymdParam } from "@/lib/tashkent";
import { CrmView } from "@/components/views/CrmView";

export const revalidate = 0;

export default async function CrmPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  const sp = await searchParams;
  const from = ymdParam(sp.from, monthStartYmd());
  const to = ymdParam(sp.to, monthEndYmd());
  const [rows, abc] = await Promise.all([getCounterparties(), getCustomerAbc(from, to)]);
  return (
    <CrmView
      rows={rows}
      abc={abc}
      from={from}
      to={to}
      today={todayYmd()}
      oneMonthAgo={daysAgoYmd(30)}
      threeMonthsAgo={daysAgoYmd(89)}
    />
  );
}
