import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { resolvedLanguage: 'en' } }) }));
vi.mock('@/lib/i18n/server', () => ({ getServerTranslation: async () => ({ t: (key: string) => key, locale: 'en' }) }));
import SalesChart from '@/components/vendor/sales-chart';
import OutletPieChart from '@/components/vendor/outlet-pie-chart';
import PerformanceRankingCard from '@/components/vendor/performance-ranking-card';

describe('dashboard sales scope labels', () => {
  it('labels demo charts and their empty state without calling them live sales', () => {
    const markup = renderToStaticMarkup(<SalesChart data={[]} salesMode="demo" />);
    expect(markup).toContain('ui.dashboard.salesMode.demo');
    expect(markup).toContain('charts.sales.demoDescription');
    expect(markup).toContain('charts.sales.noDemoActivity');
    expect(markup).not.toContain('charts.sales.livePerformance');
  });

  it('labels demo product totals and empty distribution as simulated sales', () => {
    const markup = renderToStaticMarkup(<OutletPieChart data={[]} total={0} salesMode="demo" />);
    expect(markup).toContain('charts.sales.demoDescription');
    expect(markup).toContain('charts.sales.noDemoActivity');
    expect(markup).toContain('ui.dashboard.demoRevenue');
    expect(markup).not.toContain('charts.product.totalPaidRevenue');
  });

  it('labels the selling ranking as demo and keeps review rankings review-based', async () => {
    const selling = renderToStaticMarkup(await PerformanceRankingCard({ kind: 'selling', periodLabel: '30 days', items: [], href: '/vendor/products', salesMode: 'demo' }));
    expect(selling).toContain('ui.dashboard.salesMode.demo');
    const rated = renderToStaticMarkup(await PerformanceRankingCard({ kind: 'rated', periodLabel: '30 days', items: [], href: '/vendor/analytics', salesMode: 'demo' }));
    expect(rated).toContain('ranking.rated.eyebrow');
    expect(rated).not.toContain('ui.dashboard.salesMode.demo');
  });

  it('shows noPaidOrders instead of a percentage drop when averageOrder has no paid orders, and handles RM0 paid orders and null baselines', () => {
    const emptyAov = renderToStaticMarkup(
      <SalesChart
        data={[]}
        salesMode="all"
        metrics={{
          revenueLabel: 'Revenue',
          totalRevenue: 0,
          revenueGrowth: -100,
          totalOrders: 0,
          ordersGrowth: -100,
          averageOrder: 0,
          averageOrderGrowth: null,
          hasPaidOrders: false,
          repeatCustomerShare: null,
        }}
      />,
    );
    expect(emptyAov).toContain('ui.dashboard.home.kpi.noPaidOrders');
    expect(emptyAov.match(/100%/g)).toHaveLength(2);
    expect(emptyAov).not.toContain('bg-background/90');
    expect(emptyAov).not.toContain('bg-white/90');
    expect(emptyAov).not.toContain('data-vp-tab-count');

    const freePaidOrder = renderToStaticMarkup(
      <SalesChart
        data={[{ label: '20 Oct', revenue: 0, orders: 1 }]}
        salesMode="all"
        metrics={{
          revenueLabel: 'Revenue',
          totalRevenue: 0,
          revenueGrowth: 0,
          totalOrders: 1,
          ordersGrowth: null,
          averageOrder: 0,
          averageOrderGrowth: null,
          hasPaidOrders: true,
          repeatCustomerShare: 0,
        }}
      />,
    );
    expect(freePaidOrder).toContain('ui.dashboard.home.kpi.noPriorPeriod');
    expect(freePaidOrder).not.toContain('ui.dashboard.home.kpi.noPaidOrders');
  });
});
