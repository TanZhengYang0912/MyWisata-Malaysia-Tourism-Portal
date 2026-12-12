import { createClient } from '@/lib/supabase/server';
import { getServerTranslation } from '@/lib/i18n/server';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { Store } from 'lucide-react';
import { ApprovedVendorRoleSync } from '@/components/providers/approved-vendor-role-sync';
import RegisterVendorForm from '@/components/vendor/register-vendor-form';
import VendorOnboardingDocumentsPanel from '@/components/vendor/vendor-onboarding-documents-panel';
import { CustomerPageShell, CustomerPageTitle, CustomerPanel } from '@/components/customer/customer-page-shell';

export default async function RegisterVendorPage() {
  const { t } = await getServerTranslation('customer');
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  // Check if they already have a vendor account
  const { data: vendor } = await supabase
    .from('vendors')
    .select('id,name,status,kind')
    .eq('owner_id', user.id)
    .maybeSingle();

  if (vendor) {
    const isEventVendor = vendor.kind === 'event';
    const vendorPortalHref = isEventVendor ? '/vendor/events' : '/vendor/dashboard';
    const vendorPortalLabel = isEventVendor
      ? t('ui.profile.openEventVendorPortal')
      : t('ui.profile.openVendorDashboard');
    const accountNote = vendor.status === 'approved'
      ? t('ui.profile.singleAccountApprovedNote')
      : vendor.status === 'pending' || vendor.status === 'rejected'
        ? t('ui.profile.singleAccountPendingNote')
        : null;

    return (
      <>
        {vendor.status === 'approved' && <ApprovedVendorRoleSync />}
        <CustomerPageTitle
          eyebrow={t('ui.profile.vendorApplication')}
          title={vendor.name}
          description={t(`ui.profile.vendorStatus.${vendor.status}`)}
          icon={<Store size={14} />}
        />
        <CustomerPageShell wide className="pt-0 sm:pt-0">
          <Link href="/customer/profile" className="mb-6 inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
            <span aria-hidden="true">←</span> {t('ui.profile.backToProfile')}
          </Link>
          <div className="space-y-5">
            <CustomerPanel className="p-6 md:p-8">
              <div className="flex flex-wrap items-center gap-3">
                <span className="rounded-full bg-primary/10 px-3 py-1.5 text-xs font-bold text-primary">
                  {t(`ui.profile.vendorStatusLabel.${vendor.status}`)}
                </span>
                {vendor.status === 'approved' && (
                  <Link href={vendorPortalHref} className="rounded-full bg-primary px-4 py-2 text-sm font-semibold text-white transition hover:bg-primary/90">
                    {vendorPortalLabel}
                  </Link>
                )}
              </div>
              {accountNote && (
                <p className="mt-4 text-sm leading-relaxed text-muted-foreground">
                  {accountNote}
                </p>
              )}
            </CustomerPanel>
            {vendor.kind !== 'event' && (vendor.status === 'pending' || vendor.status === 'rejected') && (
              <VendorOnboardingDocumentsPanel vendorId={vendor.id} />
            )}
          </div>
        </CustomerPageShell>
      </>
    );
  }

  return (
    <>
      <CustomerPageTitle
        eyebrow={t('ui.profile.vendorApplication')}
        title={t('accountItems.becomeVendor.label')}
        icon={<Store size={14} />}
        className="mb-6"
      />

      <CustomerPageShell wide className="pt-0 sm:pt-0">
        <Link
          href="/customer/profile"
          className="mb-5 inline-flex min-h-9 items-center gap-2 rounded-lg text-sm font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
        >
          <span aria-hidden="true">←</span> {t('ui.profile.backToProfile')}
        </Link>

        <CustomerPanel className="p-5 sm:p-7">
          <p className="mb-5 rounded-xl bg-muted/60 px-4 py-3 text-sm leading-relaxed text-muted-foreground">
            {t('ui.profile.singleAccountNote')}
          </p>
          <RegisterVendorForm />
        </CustomerPanel>
      </CustomerPageShell>
    </>
  );
}
