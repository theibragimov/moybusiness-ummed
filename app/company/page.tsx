import { Suspense } from "react";
import { getDebtsData, getCompanyHealth, getNetProfitData } from "@/lib/reports";
import type { DebtsData, CompanyHealth, NetProfitData } from "@/lib/reports";
import { todayYmd, monthStartYmd, monthEndYmd, ymdParam } from "@/lib/tashkent";
import {
  CompanyHeader,
  CashSection,
  NetProfitSection,
  HealthSection,
  SectionSkeleton,
} from "@/components/views/CompanyView";
import { SectionBoundary } from "@/components/SectionBoundary";

export const revalidate = 0;
export const maxDuration = 300;

// Each section waits only for its own data and streams in as soon as it is
// ready, so one slow or failed MoySklad call no longer blanks the whole page.

async function Cash({ debts, health }: { debts: Promise<DebtsData>; health: Promise<CompanyHealth> }) {
  const [d, h] = await Promise.all([debts, health]);
  return <CashSection health={h} totalDebtByUs={d.totalDebtByUs} />;
}

async function NetProfit({ netProfit }: { netProfit: Promise<NetProfitData> }) {
  return <NetProfitSection data={await netProfit} />;
}

async function Health({ debts, health }: { debts: Promise<DebtsData>; health: Promise<CompanyHealth> }) {
  const [d, h] = await Promise.all([debts, health]);
  return <HealthSection health={h} totalDebtToUs={d.totalDebtToUs} totalDebtByUs={d.totalDebtByUs} />;
}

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

  const debts = getDebtsData();
  const health = getCompanyHealth(today, monthStart);
  const netProfit = getNetProfitData(from, to);
  // Rejections are rendered by each section's boundary; keep Node from
  // flagging them as unhandled before the section awaits them.
  for (const p of [debts, health, netProfit]) p.catch(() => {});

  return (
    <div className="space-y-6">
      <CompanyHeader />

      <SectionBoundary>
        <Suspense fallback={<SectionSkeleton cards={4} />}>
          <Cash debts={debts} health={health} />
        </Suspense>
      </SectionBoundary>

      <SectionBoundary key={`np:${from}:${to}`}>
        <Suspense fallback={<SectionSkeleton cards={3} />}>
          <NetProfit netProfit={netProfit} />
        </Suspense>
      </SectionBoundary>

      <SectionBoundary>
        <Suspense fallback={<SectionSkeleton cards={8} tall />}>
          <Health debts={debts} health={health} />
        </Suspense>
      </SectionBoundary>
    </div>
  );
}
