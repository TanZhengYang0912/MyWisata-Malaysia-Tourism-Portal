import VendorLoading from '@/app/vendor/loading';
import { getVendorAnalyticsData, type AnalyticsFilter } from '@/lib/vendor/analytics';
import { normalizeDashboardSalesMode } from '@/lib/vendor/dashboard-metrics';
import { VendorAnalyticsWorkspace } from '@/components/vendor/vendor-analytics-workspace';
import DashboardRealtime from '@/components/vendor/dashboard-realtime';

interface Props {
  searchParams?: Promise<{ filter?: string; outlet?: string; sales?: string }>;
}

function normalizeFilter(value: string | undefined): AnalyticsFilter {
  return value === '7d' || value === '12m' ? value : '30d';
}

export default async function VendorAnalyticsPage({ searchParams }: Props) {
  const params = await searchParams;
  // Same default sales scope as the Dashboard, so one period never shows two different revenues.
  const data = await getVendorAnalyticsData(normalizeFilter(params?.filter), params?.outlet, normalizeDashboardSalesMode(params?.sales));
  // A reload cannot name the shop of the tab. VendorAccessGate asks again as soon as it knows it.
  if (!data) return <VendorLoading />;

  // Same refresh strategy as the Dashboard: vendor-scoped Realtime events plus
  // a visible-tab fallback re-render, so both pages update from one data source.
  return (
    <>
      {data.vendorId && <DashboardRealtime vendorId={data.vendorId} />}
      <VendorAnalyticsWorkspace data={data} generatedAt={new Date().toISOString()} />
    </>
  );
}
