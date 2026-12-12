import { describe, expect, it } from "vitest";
import { postLoginDestination } from "@/lib/auth/post-login-destination";

describe("postLoginDestination vendor application return link", () => {
  it("preserves /customer/profile/register-vendor strictly for pure customers", () => {
    expect(postLoginDestination("customer", "/customer/profile/register-vendor"))
      .toBe("/customer/profile/register-vendor");
  });

  it("keeps approved vendors and internal staff on their fixed role home pages", () => {
    expect(postLoginDestination("vendor_owner", "/customer/profile/register-vendor"))
      .toBe("/vendor/dashboard");
    expect(postLoginDestination("outlet_manager", "/customer/profile/register-vendor"))
      .toBe("/vendor/dashboard");
    expect(postLoginDestination("event_vendor", "/customer/profile/register-vendor"))
      .toBe("/vendor/events");
    expect(postLoginDestination("admin", "/customer/profile/register-vendor", true))
      .toBe("/admin/dashboard");
    expect(postLoginDestination("super_admin", "/customer/profile/register-vendor", true))
      .toBe("/admin/dashboard");
    expect(postLoginDestination("approver", "/customer/profile/register-vendor", true))
      .toBe("/admin/withdrawals");
    expect(postLoginDestination("staff", "/customer/profile/register-vendor", true))
      .toBe("/staff");
  });
});
