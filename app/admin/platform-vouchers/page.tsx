import { AdminPageShell } from "@/components/admin/admin-page-shell";
import { PlatformVouchers } from "../promotion-campaigns/platform-vouchers";

export default function PlatformVoucherPage() {
  return (
    <AdminPageShell>
      <PlatformVouchers />
    </AdminPageShell>
  );
}
