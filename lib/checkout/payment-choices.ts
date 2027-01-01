import { CreditCard, Smartphone, Wallet } from "lucide-react";
import type { CheckoutProviderName } from "@/lib/payments/providers";

// Payment options offered at checkout; shared by the cart checkout page and
// the event reserve dialog so both offer exactly the same methods.

export type PaymentChoice = {
  id: string;
  labelKey: string;
  icon: typeof CreditCard;
  paymentMethod: "stripe_card" | "ewallet" | "bank_transfer" | "wallet" | "wallet_split";
  paymentProvider: "tng_ewallet_simulator" | "grabpay_simulator" | "bank_transfer_simulator" | "toyyibpay" | null;
  /** Who charges the customer, as the server resolves it; decides the minimum amount. */
  checkoutProvider: CheckoutProviderName;
  simulated?: boolean;
};

const TOYYIBPAY_ENABLED = process.env.NEXT_PUBLIC_TOYYIBPAY_ENABLED === "true";
export const TOYYIBPAY_SANDBOX = process.env.NEXT_PUBLIC_TOYYIBPAY_ENV !== "production";

const ALL_METHODS = [
  { id: "stripe_card", labelKey: "strictMigration.checkout.methods.stripeCard", icon: CreditCard, paymentMethod: "stripe_card", paymentProvider: null, checkoutProvider: "stripe" },
  { id: "tng_ewallet", labelKey: "strictMigration.checkout.methods.tng", icon: Smartphone, paymentMethod: "ewallet", paymentProvider: "tng_ewallet_simulator", checkoutProvider: "tng_ewallet_simulator", simulated: true },
  { id: "grabpay", labelKey: "strictMigration.checkout.methods.grabpay", icon: Smartphone, paymentMethod: "ewallet", paymentProvider: "grabpay_simulator", checkoutProvider: "grabpay_simulator", simulated: true },
  { id: "bank_transfer", labelKey: "strictMigration.checkout.methods.bankTransfer", icon: CreditCard, paymentMethod: "bank_transfer", paymentProvider: "bank_transfer_simulator", checkoutProvider: "bank_transfer_simulator", simulated: true },
  { id: "toyyibpay", labelKey: TOYYIBPAY_SANDBOX ? "strictMigration.checkout.methods.toyyibpaySandbox" : "strictMigration.checkout.methods.toyyibpay", icon: CreditCard, paymentMethod: "bank_transfer", paymentProvider: "toyyibpay", checkoutProvider: "toyyibpay" },
  { id: "wallet", labelKey: "strictMigration.checkout.methods.wallet", icon: Wallet, paymentMethod: "wallet", paymentProvider: null, checkoutProvider: "platform_wallet" },
  { id: "wallet_split", labelKey: "strictMigration.checkout.methods.walletSplit", icon: Wallet, paymentMethod: "wallet_split", paymentProvider: null, checkoutProvider: "stripe" },
] satisfies PaymentChoice[];

export const PAYMENT_CHOICES: PaymentChoice[] = ALL_METHODS.filter(
  (choice) => (choice.id !== "toyyibpay" || TOYYIBPAY_ENABLED)
    && (!choice.simulated || process.env.NODE_ENV !== "production"),
);

export function defaultPaymentChoiceId(choices: readonly PaymentChoice[] = PAYMENT_CHOICES): string {
  if (process.env.NEXT_PUBLIC_TOYYIBPAY_DEFAULT === "true") {
    const tp = choices.find((choice) => choice.id === "toyyibpay");
    if (tp) return tp.id;
  }
  return choices[0]?.id ?? "stripe_card";
}
