import { createClient } from '@/lib/supabase/server';
import { getServerTranslation } from '@/lib/i18n/server';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { Store } from 'lucide-react';
import { ApprovedVendorRoleSync } from '@/components/providers/approved-vendor-role-sync';
import RegisterVendorForm from '@/components/vendor/register-vendor-form';
import VendorOnboardingDocumentsPanel from '@/components/vendor/vendor-onboarding-documents-panel';
import { CustomerPageShell, CustomerPageTitle, CustomerPanel, CustomerStack } from '@/components/customer/customer-page-shell';

export default async function RegisterVendorPage() {
  const { t } = await getServerTranslation('customer');
  const { t: tCommon } = await getServerTranslation('common');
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

    // RLS lets the owner read only their own review record.
    const { data: review } = vendor.status === 'pending' || vendor.status === 'rejected'
      ? await supabase.from('vendor_onboarding_profiles').select('status,review_note,review_reason_category').eq('vendor_id', vendor.id).maybeSingle()
      : { data: null };
    const needsInformation = vendor.status === 'pending' && review?.status === 'needs_information';
    const reviewNote = needsInformation || vendor.status === 'rejected' ? review?.review_note?.trim() : null;

    return (
      <>
        {vendor.status === 'approved' && <ApprovedVendorRoleSync />}
        <CustomerPageTitle
          eyebrow={t('ui.profile.vendorApplication')}
          title={vendor.name}
          description={t(`ui.profile.vendorStatus.${needsInformation && !isEventVendor ? 'needs_information' : vendor.status}`)}
          icon={<Store size={14} />}
        />
        <CustomerPageShell wide className="pt-0 sm:pt-0">
          <CustomerStack>
            <CustomerPanel>
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/15 bg-primary/[0.06] px-3 py-1 text-xs font-semibold text-primary">
                    <span className="size-1.5 rounded-full bg-primary" aria-hidden="true" />
                    {t(`ui.profile.vendorStatusLabel.${needsInformation ? 'needs_information' : vendor.status}`)}
                  </span>
                </div>
                {vendor.status === 'approved' && (
                  <Link
                    href={vendorPortalHref}
                    className="inline-flex h-10 items-center justify-center rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground shadow-sm transition hover:bg-primary/90"
                  >
                    {vendorPortalLabel}
                  </Link>
                )}
              </div>
              {reviewNote && (
                <div role="status" className="mt-4 rounded-xl bg-amber-50/90 px-4 py-3 text-sm leading-relaxed text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
                  <p className="font-semibold">{t('ui.profile.vendorReviewNote')}{review?.review_reason_category ? ` · ${tCommon(`reviewReasons.${review.review_reason_category}`)}` : ''}</p>
                  <p className="mt-1 whitespace-pre-line break-words">{reviewNote}</p>
                </div>
              )}
              {accountNote && (
                <p className="mt-4 text-sm leading-relaxed text-muted-foreground">
                  {accountNote}
                </p>
              )}
            </CustomerPanel>
            {vendor.kind !== 'event' && (vendor.status === 'pending' || vendor.status === 'rejected') && (
              <VendorOnboardingDocumentsPanel vendorId={vendor.id} />
            )}
          </CustomerStack>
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
      />

      <CustomerPageShell wide className="pt-0 sm:pt-0">

        <CustomerPanel>
          <div className="mb-6 flex items-start gap-3 rounded-xl border border-slate-200/80 bg-slate-50/75 px-4 py-3 text-sm leading-relaxed text-slate-600 dark:border-border dark:bg-muted/35 dark:text-muted-foreground">
            <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-primary/70" aria-hidden="true" />
            <p>{t('ui.profile.singleAccountNote')}</p>
          </div>
          <RegisterVendorForm />
        </CustomerPanel>
      </CustomerPageShell>
    </>
  );
}
