import Link from 'next/link';
import VendorClaimForm from '@/components/vendor/vendor-claim-form';
import { getServerTranslation } from '@/lib/i18n/server';

function PartnerInvitationSeal() {
  return (
    <div className="mb-5 flex justify-center" aria-hidden="true">
      <div className="relative flex size-16 items-center justify-center">
        <svg
          viewBox="0 0 64 64"
          className="vp-seal-orbit size-16 animate-[spin_28s_linear_infinite] text-primary/35 motion-reduce:animate-none dark:text-sky-300/35"
          fill="none"
        >
          <circle cx="32" cy="32" r="29" stroke="currentColor" strokeWidth="1" strokeDasharray="3 4" />
          <circle cx="32" cy="32" r="23" stroke="currentColor" strokeWidth="0.75" strokeOpacity="0.55" />
        </svg>
        <div className="absolute flex size-10 items-center justify-center rounded-full bg-gradient-to-br from-[#0F1B4C] to-[#1D358A] text-amber-300 shadow-[0_8px_20px_-8px_rgba(15,27,76,0.55)] ring-1 ring-white/25">
          <svg viewBox="0 0 24 24" className="size-4.5" fill="currentColor">
            <path d="M12 2.75l2.35 5.42 5.9.52-4.46 3.88 1.34 5.77L12 15.27l-5.13 3.07 1.34-5.77-4.46-3.88 5.9-.52L12 2.75z" />
          </svg>
        </div>
      </div>
    </div>
  );
}

export default async function VendorRegisterPage({
  searchParams,
}: {
  searchParams: Promise<{ recommendation?: string }>;
}) {
  const { t } = await getServerTranslation('vendor');
  const { recommendation: token } = await searchParams;

  if (!token) {
    return (
      <div className="mx-auto mt-10 max-w-xl px-4">
        <div className="vp-stage-tint rounded-[22px] p-7">
          <PartnerInvitationSeal />
          <h1 className="text-[1.625rem] font-semibold leading-[1.16] tracking-[-0.03em] text-foreground sm:text-[1.875rem]">{t('ui.register.invitationNotFound')}</h1>
          <p className="mt-2.5 text-sm leading-6 text-muted-foreground">{t('ui.register.invitationNotFoundDescription')}</p>
          <Link href="/" className="vp-btn-secondary mt-6 inline-flex items-center px-4 py-2 text-xs font-semibold outline-none">{t('ui.register.returnHome')}</Link>
        </div>
      </div>
    );
  }

  return (
    <main className="mx-auto mt-10 mb-12 max-w-xl px-4">
      <PartnerInvitationSeal />
      <VendorClaimForm token={token} />
    </main>
  );
}
