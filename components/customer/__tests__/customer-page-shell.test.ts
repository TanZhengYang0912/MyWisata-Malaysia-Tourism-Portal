import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const workspace = process.cwd();
const shellSource = readFileSync(resolve(workspace, "components/customer/customer-page-shell.tsx"), "utf8");
const requestedRoutes = [
  "app/customer/profile/page.tsx",
  "app/customer/notifications/page.tsx",
  "app/customer/preferences/page.tsx",
  "app/customer/wallet/page.tsx",
  "app/customer/kyc/page.tsx",
  "app/customer/support/page.tsx",
  "app/customer/affiliate/page.tsx",
  "app/customer/profile/register-vendor/page.tsx",
  "app/customer/recommendations/page.tsx",
];

describe("customer page dimensions", () => {
  it("defines the shared responsive page frame and panel scale", () => {
    expect(shellSource).toContain("max-w-7xl flex-col gap-6 px-4 pt-6 pb-12 sm:px-6");
    expect(shellSource).toContain("max-w-7xl px-4 pt-6 pb-6 sm:px-6");
    expect(shellSource).toContain("export function CustomerPageTitle");
    expect(shellSource).toContain("export function CustomerPageHeader");
    expect(shellSource).toContain("text-[26px] font-bold leading-tight tracking-tight");
    expect(shellSource).toContain("col-span-full border-b border-border lg:row-start-2");
    expect(shellSource).toContain("export function CustomerSectionHeader");
    expect(shellSource).toContain("mb-6 flex flex-wrap items-end justify-between gap-4 border-b border-border pb-6");
    expect(shellSource).toContain("rounded-2xl border border-border bg-card");
    expect(shellSource).toContain("p-4 shadow-[0_8px_24px_rgba(1,0,102,0.06)] sm:p-6");
  });

  it("keeps the title label optional, plain text without an icon, and gives Wallet one", () => {
    expect(shellSource.match(/eyebrow\?: string/g)).toHaveLength(2);
    expect(shellSource).not.toContain("eyebrow?: ReactNode");
    expect(shellSource).toContain("{eyebrow && ");
    const walletSource = readFileSync(resolve(workspace, "app/customer/wallet/page.tsx"), "utf8");
    expect(walletSource).toContain('<CustomerPageTitle\n        eyebrow={tCustomer("accountGroups.paymentsVerification")}\n        title={tCustomer("ui.wallet.title")}\n      />');
    expect(walletSource).not.toContain('description={tCustomer("ui.wallet.description")}');
    expect(walletSource).not.toContain('eyebrow={tCustomer("accountGroups.account")}');
  });

  it("uses the shared page frame on every requested customer route", () => {
    for (const route of requestedRoutes) {
      const source = readFileSync(resolve(workspace, route), "utf8");
      expect(source, route).toContain("CustomerPageShell");
      expect(source, route).toContain("CustomerPageTitle");
    }
  });
});
