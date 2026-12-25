export type DashboardPayment = {
  status?: string | null;
  provider?: string | null;
  is_live?: boolean | null;
};

export type DashboardSaleClass = 'verified' | 'simulated' | 'unverified' | 'excluded';
export type DashboardSalesMode = 'all' | 'live' | 'demo';

export function normalizeDashboardSalesMode(value: unknown): DashboardSalesMode {
  if (value === 'all' || value === 'live' || value === 'demo') return value;
  return 'all';
}

export function matchesDashboardSalesMode(sale: DashboardSaleClass, mode: DashboardSalesMode): boolean {
  if (mode === 'all') return sale === 'verified' || sale === 'simulated';
  return sale === (mode === 'demo' ? 'simulated' : 'verified');
}
export type DashboardPaymentMode = 'live' | 'test' | 'demo' | 'mixed' | 'unknown';
export type DashboardPaymentProvider = 'demo' | 'stripe' | 'tng' | 'grabpay' | 'bank_transfer' | 'wallet' | 'other' | 'mixed' | 'unknown';

export type DashboardPaymentSummary = {
  status: string;
  mode: DashboardPaymentMode;
  provider: DashboardPaymentProvider;
};

/**
 * Select these with `order_settlements(*)`: naming `line_gross_sen` would fail on
 * a database that does not have migration 20261223150600 yet.
 */
export type OrderSettlementAmount = {
  gross_sen: number | string | null;
  /** Settled sen per order line; a merchant's own voucher only lowers its own lines. */
  line_gross_sen?: Record<string, number | string> | null;
};

export type DashboardRevenueLine = {
  id: string;
  order_id: string;
  line_total: number | string;
  orders?: {
    subtotal?: number | string | null;
    total_amount?: number | string | null;
    order_settlements?: OrderSettlementAmount[] | null;
  } | null;
};

/**
 * What the vendors on an order are paid for. A platform voucher lowers what the
 * customer pays (`total_amount`) but the platform covers the difference, so the
 * settlement gross is higher and is the sales figure vendors must see.
 */
function vendorOrderTotal(order: DashboardRevenueLine['orders']): number {
  const paid = Number(order?.total_amount);
  const settled = (order?.order_settlements ?? []).reduce((sum, row) => sum + (Number(row.gross_sen) || 0), 0) / 100;
  return Number.isFinite(paid) ? Math.max(paid, settled) : paid;
}

function paymentProviderKey(provider: string | null | undefined): DashboardPaymentProvider {
  const normalized = provider?.trim().toLowerCase();
  if (!normalized) return 'unknown';
  if (normalized === 'demo') return 'demo';
  if (normalized.includes('stripe')) return 'stripe';
  if (normalized.includes('tng')) return 'tng';
  if (normalized.includes('grabpay')) return 'grabpay';
  if (normalized.includes('bank_transfer')) return 'bank_transfer';
  // The platform itself moved the money: paid in full from the MYLawatan wallet.
  if (normalized === 'platform') return 'wallet';
  return 'other';
}

function paymentMode(payment: DashboardPayment): Exclude<DashboardPaymentMode, 'mixed'> {
  const provider = payment.provider?.trim().toLowerCase();
  if (!provider) return 'unknown';
  if (provider === 'demo') return 'demo';
  if (payment.is_live === true) return 'live';
  if (payment.is_live === false) return 'test';
  return 'unknown';
}

/** Summarizes successful payment provenance while retaining pending-only context. */
export function summarizeDashboardPayments(payments: DashboardPayment[] | null | undefined): DashboardPaymentSummary {
  const records = payments ?? [];
  const successfulPayments = records.filter((payment) => payment.status === 'succeeded');
  const relevantPayments = successfulPayments.length ? successfulPayments : records;
  if (!relevantPayments.length) return { status: 'not_recorded', mode: 'unknown', provider: 'unknown' };

  const statuses = [...new Set(relevantPayments.map((payment) => payment.status?.trim().toLowerCase()).filter(Boolean))];
  const providers = [...new Set(relevantPayments.map((payment) => paymentProviderKey(payment.provider)))];
  const modes = [...new Set(relevantPayments.map(paymentMode))];

  return {
    status: successfulPayments.length ? 'succeeded' : statuses.length === 1 ? statuses[0] || 'unknown' : 'mixed',
    mode: modes.length === 1 ? modes[0] : 'mixed',
    provider: providers.length === 1 ? providers[0] : 'mixed',
  };
}

/** Mirrors the payment-provenance rule used by vendor settlement records. */
export function classifyDashboardSale(orderStatus: string | null | undefined, payments: DashboardPayment[] | null | undefined): DashboardSaleClass {
  if (!['paid', 'completed'].includes(orderStatus ?? '')) return 'excluded';

  const successfulPayments = (payments ?? []).filter((payment) => payment.status === 'succeeded');
  if (!successfulPayments.length) return 'unverified';

  const modes = successfulPayments.map(paymentMode);
  if (modes.every((mode) => mode === 'live')) return 'verified';
  if (modes.every((mode) => mode === 'demo' || mode === 'test')) return 'simulated';

  // Unknown or mixed successful sources cannot safely attribute the full order
  // value to either view. Switching the display must not turn them into sales.
  return 'unverified';
}

/**
 * Uses the settled amount of each line. Orders without a settlement (unpaid, or
 * older records) fall back to an estimate: the order total across the visible
 * lines by their subtotal weight, preserving cents.
 */
export function allocateDashboardRevenue<T extends DashboardRevenueLine>(lines: T[]): Map<string, number> {
  const groups = new Map<string, T[]>();
  for (const line of lines) groups.set(line.order_id, [...(groups.get(line.order_id) ?? []), line]);

  const revenue = new Map<string, number>();
  for (const orderLines of groups.values()) {
    const settledSen: Record<string, number | string> = Object.assign({}, ...(orderLines[0]?.orders?.order_settlements ?? []).map((row) => row.line_gross_sen ?? {}));
    if (orderLines.every((line) => settledSen[line.id] !== undefined)) {
      for (const line of orderLines) revenue.set(line.id, Number(settledSen[line.id]) / 100);
      continue;
    }

    const subtotal = Number(orderLines[0]?.orders?.subtotal);
    const totalAmount = vendorOrderTotal(orderLines[0]?.orders);
    const weights = orderLines.map((line) => Math.max(0, Number(line.line_total) || 0));
    const visibleSubtotal = weights.reduce((sum, weight) => sum + weight, 0);
    if (!Number.isFinite(subtotal) || subtotal <= 0 || !Number.isFinite(totalAmount) || totalAmount < 0 || !visibleSubtotal) {
      for (const line of orderLines) revenue.set(line.id, 0);
      continue;
    }

    const targetCents = Math.round(totalAmount * (visibleSubtotal / subtotal) * 100);
    const allocations = weights.map((weight, index) => {
      const exactCents = targetCents * (weight / visibleSubtotal);
      const cents = Math.floor(exactCents);
      return { id: orderLines[index].id, cents, remainder: exactCents - cents };
    });
    let remainderCents = targetCents - allocations.reduce((sum, allocation) => sum + allocation.cents, 0);
    const byRemainder = [...allocations].sort((a, b) => b.remainder - a.remainder || a.id.localeCompare(b.id));
    for (const allocation of byRemainder) {
      if (remainderCents <= 0) break;
      allocation.cents += 1;
      remainderCents -= 1;
    }
    for (const allocation of allocations) revenue.set(allocation.id, allocation.cents / 100);
  }
  return revenue;
}

/**
 * One order's sales for the given lines, by the same rule as the Dashboard.
 * Orders without a usable subtotal keep the plain line total.
 */
export function orderSalesTotal(lines: DashboardRevenueLine[]): number {
  const itemsSen = lines.reduce((sum, line) => sum + Math.round(Number(line.line_total || 0) * 100), 0);
  const order = lines[0]?.orders;
  const hasTotals = Number(order?.subtotal) > 0 && order?.total_amount !== null && order?.total_amount !== undefined;
  if (!hasTotals) return itemsSen / 100;
  return [...allocateDashboardRevenue(lines).values()].reduce((sum, amount) => sum + Math.round(amount * 100), 0) / 100;
}
