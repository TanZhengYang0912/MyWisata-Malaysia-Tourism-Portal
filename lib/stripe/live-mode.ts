/** Whether Stripe is running against a live Stripe deployment key (standard or restricted). */
export function isStripeLiveDeployment(): boolean {
  const key = process.env.STRIPE_SECRET_KEY?.trim() ?? '';
  return key.startsWith('sk_live_') || key.startsWith('rk_live_');
}
