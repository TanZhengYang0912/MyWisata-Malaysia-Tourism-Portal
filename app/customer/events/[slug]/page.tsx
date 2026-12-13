import type { Metadata } from "next";
import { getRequestLocale, getServerTranslation } from "@/lib/i18n/server";
import { BRAND_NAME } from "@/lib/i18n/invariant-tokens";
import { createServiceClient } from "@/lib/supabase/service";
import { readCachedPublicTranslationsFromSources } from "@/lib/content-translations/server";
import type { PublicTranslationResult } from "@/lib/content-translations/contract";
import { getPublicPromotionCampaigns } from "@/lib/promotion-campaigns/public";
import { campaignSlugSchema } from "@/lib/promotion-campaigns/validation";
import { notFound } from "next/navigation";
import { PromotionCampaignDetailClient } from "./promotion-campaign-detail-client";

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const { t } = await getServerTranslation("customer");
  return { title: `${slug} — ${BRAND_NAME}`, description: t("ui.promotionCampaigns.pageDescription") };
}

export default async function CustomerEventDetailPage({ params }: Props) {
  const { slug } = await params;
  const parsedSlug = campaignSlugSchema.safeParse(slug);
  if (!parsedSlug.success) notFound();

  const [result, locale] = await Promise.all([
    getPublicPromotionCampaigns(parsedSlug.data),
    getRequestLocale().catch(() => "en" as const),
  ]);
  const campaign = result.campaigns[0] ?? null;
  const initialError = result.error ? "load" : campaign ? null : "missing";
  let initialTranslations: Record<string, PublicTranslationResult> | undefined;

  if (campaign) {
    try {
      const productMap = new Map<string, string>();
      for (const vendor of campaign.vendors) {
        for (const stall of vendor.stalls) {
          for (const product of stall.products) {
            if (!productMap.has(product.id)) productMap.set(product.id, product.name);
          }
        }
      }
      const cached = await readCachedPublicTranslationsFromSources(createServiceClient(), locale, [
        {
          entityType: "promotion_campaign",
          entityId: campaign.id,
          fields: [
            { field: "title", sourceText: campaign.title },
            { field: "description", sourceText: campaign.description },
          ],
        },
        ...[...productMap.entries()].map(([productId, productName]) => ({
          entityType: "product" as const,
          entityId: productId,
          fields: [{ field: "name" as const, sourceText: productName }],
        })),
      ]);
      if (cached.size > 0) {
        initialTranslations = Object.fromEntries(cached.entries());
      }
    } catch {
      // Keep event page rendering when translation cache read is unavailable.
    }
  }

  return (
    <PromotionCampaignDetailClient
      key={parsedSlug.data}
      slug={parsedSlug.data}
      initialCampaign={campaign}
      initialError={initialError}
      initialContentLocale={locale}
      initialTranslations={initialTranslations}
    />
  );
}
