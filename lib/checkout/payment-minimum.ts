// The providers file uses node:crypto, so the browser may import only its types.
import type { CheckoutProviderName } from '@/lib/payments/providers';
import { STRIPE_TOP_UP_MINIMUM_RM } from '@/lib/stripe/top-up-limits';

/** Smallest amount each provider accepts, in sen. A new provider does not compile without its own entry. */
export const MINIMUM_CHARGE_SEN: Record<CheckoutProviderName, number> = {
  stripe: STRIPE_TOP_UP_MINIMUM_RM * 100,
  toyyibpay: 100,
  platform_wallet: 0,
  platform: 0,
  tng_ewallet_simulator: 0,
  grabpay_simulator: 0,
  bank_transfer_simulator: 0,
};

/** Zero is never too small: there is nothing left to charge. */
export function isBelowMinimumCharge(provider: CheckoutProviderName, amountSen: number): boolean {
  return amountSen > 0 && amountSen < MINIMUM_CHARGE_SEN[provider];
}
