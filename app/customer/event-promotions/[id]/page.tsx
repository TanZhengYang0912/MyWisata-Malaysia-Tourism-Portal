import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Calendar, Sparkles, Store } from 'lucide-react';
import { createServiceClient } from '@/lib/supabase/service';
import { getRequestLocale, getServerTranslation } from '@/lib/i18n/server';
import { readCachedPublicTranslationsFromSources } from '@/lib/content-translations/server';
import type { PublicTranslationResult } from '@/lib/content-translations/contract';
import { getFeaturedEventPromotions } from '@/lib/customer/event-promotions';
import { formatDate } from '@/lib/i18n/format';
import { BRAND_NAME } from '@/lib/i18n/invariant-tokens';
import { CustomerPageShell, CustomerPageTitle } from '@/components/customer/customer-page-shell';
import { LocalizedContent } from '@/components/customer/localized-content';

export const dynamic = 'force-dynamic';

interface Props { params: Promise<{ id: string }> }

// Reuses getFeaturedEventPromotions (approved + upcoming only — same as the
// rail) rather than a separate query, so a direct link to an event never shows
// something not-yet-approved or already elapsed.
async function findPromotion(id: string) {
  const promotions = await getFeaturedEventPromotions(createServiceClient(), 200);
  return promotions.find((promotion) => promotion.id === id) ?? null;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const promotion = await findPromotion(id);
  if (!promotion) return { title: `${BRAND_NAME}` };
  const title = `${promotion.title} · ${BRAND_NAME}`;
  return { title, description: promotion.details.slice(0, 160), openGraph: { title, images: [promotion.posterUrl] } };
}

export default async function EventPromotionDetailPage({ params }: Props) {
  const { id } = await params;
  const { t } = await getServerTranslation('customer');
  const [promotion, locale] = await Promise.all([
    findPromotion(id),
    getRequestLocale().catch(() => 'en' as const),
  ]);
  if (!promotion) notFound();

  let initialTranslations = new Map<string, PublicTranslationResult>();
  try {
    initialTranslations = await readCachedPublicTranslationsFromSources(createServiceClient(), locale, [
      {
        entityType: 'vendor_event_promotion',
        entityId: promotion.id,
        fields: [
          { field: 'title', sourceText: promotion.title },
          { field: 'details', sourceText: promotion.details },
        ],
      },
    ]);
  } catch {
    // Keep promotion detail page rendering when translation cache read is unavailable.
  }
  const titleTranslation = initialTranslations.get(`vendor_event_promotion:${promotion.id}:title`);
  const detailsTranslation = initialTranslations.get(`vendor_event_promotion:${promotion.id}:details`);

  return (
    <>
      <CustomerPageTitle
        icon={<Sparkles size={14} className="text-highlight-yellow" aria-hidden="true" />}
        eyebrow={t('ui.eventPromotions.rail.badge')}
        title={<LocalizedContent entityType="vendor_event_promotion" entityId={promotion.id} field="title" sourceText={promotion.title} initialLocale={locale} initialResult={titleTranslation} pollPending />}
        description={(
          <span className="flex flex-wrap gap-x-4 gap-y-3.5">
            <span className="inline-flex items-center gap-1.5 [&>svg]:-my-1"><Store size={15} aria-hidden="true" /> <span className="trim-text">{promotion.vendorName}</span></span>
            <span className="inline-flex items-center gap-1.5 [&>svg]:-my-1">
              <Calendar size={15} aria-hidden="true" />
              <span className="trim-text">{promotion.startDate === promotion.endDate ? formatDate(promotion.startDate, locale) : `${formatDate(promotion.startDate, locale)} – ${formatDate(promotion.endDate, locale)}`}</span>
            </span>
          </span>
        )}
      />
      <CustomerPageShell>
        <div className="grid gap-6 md:grid-cols-[480px_1fr]">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={promotion.posterUrl} alt="" className="h-72 w-full rounded-2xl border border-border object-cover md:h-full" />
          <p className="whitespace-pre-wrap text-sm leading-relaxed text-foreground"><LocalizedContent entityType="vendor_event_promotion" entityId={promotion.id} field="details" sourceText={promotion.details} initialLocale={locale} initialResult={detailsTranslation} pollPending /></p>
        </div>
      </CustomerPageShell>
    </>
  );
}
