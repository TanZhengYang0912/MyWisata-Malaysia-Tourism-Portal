export type OrderRefundProviderOutcome = 'pending' | 'succeeded' | 'failed';

export interface MappedStripeRefundStatus {
  outcome: OrderRefundProviderOutcome;
  providerStatus: string;
  isTerminalFailure: boolean;
}

/**
 * Maps Stripe Refund statuses into our non-terminal/terminal order refund RPC outcomes.
 * Non-terminal states such as `pending`, `requires_action`, or unknown statuses stay
 * `pending` so a subsequent completion event is never blocked by premature rejection.
 */
export function mapStripeRefundStatusToOutcome(status: string | null | undefined): MappedStripeRefundStatus {
  const normalized = typeof status === 'string' && status.trim().length > 0 ? status.trim().toLowerCase() : 'unknown';
  if (normalized === 'succeeded') {
    return { outcome: 'succeeded', providerStatus: normalized, isTerminalFailure: false };
  }
  if (normalized === 'failed' || normalized === 'canceled') {
    return { outcome: 'failed', providerStatus: normalized, isTerminalFailure: true };
  }
  return { outcome: 'pending', providerStatus: normalized, isTerminalFailure: false };
}
