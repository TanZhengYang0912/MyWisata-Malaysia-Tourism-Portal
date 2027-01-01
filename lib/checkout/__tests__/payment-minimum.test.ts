import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveCheckoutProvider } from "@/lib/payments/providers";
import { isBelowMinimumCharge } from "../payment-minimum";

describe("provider minimum charge", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it.each([["stripe", 199], ["toyyibpay", 99], ["stripe", 1]] as const)("refuses %s below its minimum: %i sen", (provider, sen) => {
    expect(isBelowMinimumCharge(provider, sen)).toBe(true);
  });

  it.each([
    ["stripe", 200],
    ["toyyibpay", 100],
    ["stripe", 0],
    ["toyyibpay", 0],
    ["platform_wallet", 1],
    ["tng_ewallet_simulator", 1],
  ] as const)("accepts %s at %i sen", (provider, sen) => {
    expect(isBelowMinimumCharge(provider, sen)).toBe(false);
  });

  it("names the same provider on every payment choice as the server resolves", async () => {
    vi.stubEnv("NEXT_PUBLIC_TOYYIBPAY_ENABLED", "true");
    const { PAYMENT_CHOICES } = await import("../payment-choices");
    expect(PAYMENT_CHOICES).toHaveLength(7);
    for (const choice of PAYMENT_CHOICES) {
      expect(choice.checkoutProvider).toBe(resolveCheckoutProvider(choice.paymentMethod, choice.paymentProvider ?? undefined));
    }
  });
});
