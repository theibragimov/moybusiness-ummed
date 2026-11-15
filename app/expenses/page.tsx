import { getExpensesData } from "@/lib/reports";
import { monthStartYmd, monthEndYmd, ymdParam } from "@/lib/tashkent";
import { ExpensesView } from "@/components/views/ExpensesView";

export const revalidate = 0;

export default async function ExpensesPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  const sp = await searchParams;
  const from = ymdParam(sp.from, monthStartYmd());
  const to = ymdParam(sp.to, monthEndYmd());
  const data = await getExpensesData(from, to);
  return <ExpensesView data={data} from={from} to={to} />;
}
