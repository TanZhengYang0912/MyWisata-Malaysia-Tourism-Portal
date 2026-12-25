import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const componentUrl = new URL("../customer-transaction-history.tsx", import.meta.url);
const source = existsSync(componentUrl) ? readFileSync(componentUrl, "utf8") : "";
const globalsSource = readFileSync(new URL("../../../../app/globals.css", import.meta.url), "utf8");
const rootTheme = globalsSource.match(/:root(?:,\s*\.dark \.theme-light)?\s*{([\s\S]*?)}/)?.[1] ?? "";
const darkTheme = globalsSource.match(/\.dark\s*{([\s\S]*?)}/)?.[1] ?? "";

describe("customer wallet transaction history display contract", () => {
  it("uses ledger visibility and signed-amount helpers", () => {
    expect(source).toContain("customerVisibleTransactions(transactions)");
    expect(source).toContain("signedTransactionAmount(transaction)");
  });

  it("uses the regular site font for transaction amounts", () => {
    expect(source).toContain("font-sans font-bold ${amountClass}");
    expect(source).not.toContain("font-[family-name:var(--font-mono)]");
  });

  it("keeps credits neutral and gives debits an accessible theme-aware blue", () => {
    expect(source).toContain('transaction.direction === "debit" ? "text-wallet-debit" : "text-foreground"');
    expect(rootTheme).toContain("--wallet-debit: #4f46e5;");
    expect(darkTheme).toContain("--wallet-debit: #7c8bff;");
    expect(globalsSource).toContain("--color-wallet-debit: var(--wallet-debit);");
  });

  it("uses localized transaction labels and dates", () => {
    expect(source).toContain('t(`ui.wallet.transactionType.${transaction.type}`');
    expect(source).not.toContain("defaultValue");
    expect(source).toContain('toLocaleDateString(locale, { timeZone: "Asia/Kuala_Lumpur" })');
  });

  it("aborts slow history reads and retains its existing retry state", () => {
    expect(source).toContain("const WALLET_READ_TIMEOUT_MS = 8_000");
    expect(source).toContain("getCustomerWalletTransactionPage(userId, filters, controller.signal)");
    expect(source).toContain("window.setTimeout(() => controller.abort(), WALLET_READ_TIMEOUT_MS)");
    expect(source).toContain("setAttempt((value) => value + 1)");
  });
});
