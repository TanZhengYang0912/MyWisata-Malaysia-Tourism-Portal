import Link from "next/link";
import { notFound } from "next/navigation";
import { getServerTranslation } from "@/lib/i18n/server";
import { ArrowLeft, MapPin, UserCircle } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { mapPublicProfile, type PublicProfileRow } from "@/lib/profile/public-profile";
import { databaseUuidSchema } from "@/lib/validation/schemas";
import { CustomerPageShell, CustomerPageTitle } from "@/components/customer/customer-page-shell";
import { VerifiedContributorBadge } from "@/components/shared/verified-contributor-badge";

const PUBLIC_USER_SELECT = "id,full_name,display_name,avatar_url,city,country,bio,is_verified_contributor,created_at";

export default async function PublicCustomerProfilePage({ params }: { params: Promise<{ userId: string }> }) {
  const { t } = await getServerTranslation("customer");
  const { userId } = await params;
  if (!databaseUuidSchema.safeParse(userId).success) notFound();
  const db = await createClient();
  const { data, error } = await db
    .from("public_users")
    .select(PUBLIC_USER_SELECT)
    .eq("id", userId)
    .maybeSingle();
  if (error || !data) notFound();
  const profile = mapPublicProfile(data as unknown as PublicProfileRow);

  return (
    <>
      <CustomerPageShell className="pb-0 pt-6 sm:pb-0 sm:pt-6">
        <Link href="/customer/recommendations" className="inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground">
          <ArrowLeft size={15} aria-hidden="true" />
          {t("ui.recommendations.title")}
        </Link>
      </CustomerPageShell>
      <CustomerPageTitle
        eyebrow={t("ui.profile.contributorProfile")}
        title={profile.name}
        actions={profile.isVerifiedContributor && <VerifiedContributorBadge verified />}
      />
      <CustomerPageShell>
      <section className="max-w-2xl rounded-3xl border border-border bg-card p-4 shadow-sm sm:p-6">
        <div className="flex items-start gap-4">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {profile.avatarUrl ? <img src={profile.avatarUrl} alt="" className="h-20 w-20 rounded-full object-cover" /> : <div className="flex h-20 w-20 items-center justify-center rounded-full bg-secondary text-primary"><UserCircle size={38} /></div>}
          <div className="min-w-0 pt-1"><p className="flex items-center gap-1 text-sm text-muted-foreground"><MapPin size={14} /> {[profile.city, profile.country].filter(Boolean).join(", ") || t("ui.labels.malaysia")}</p></div>
        </div>
        <p className="mt-6 text-sm text-foreground">{profile.bio || t("ui.profile.publicBioEmpty")}</p>
      </section>
      </CustomerPageShell>
    </>
  );
}
