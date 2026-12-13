"use client";

import { useTranslation } from "react-i18next";
import { SlidersHorizontal } from "lucide-react";
import { PreferencesEditor } from "@/components/profile/preferences-editor";
import { LanguageSwitcher } from "@/components/shared/language-switcher";
import { CustomerPageShell, CustomerPageTitle, CustomerPanel } from "@/components/customer/customer-page-shell";

export default function PreferencesPage() {
  const { t } = useTranslation("customer");
  const { t: tCommon } = useTranslation("common");
  return (
    <>
      <CustomerPageTitle
        eyebrow={t("ui.preferencesPage.eyebrow")}
        title={t("ui.preferencesPage.title")}
        description={t("ui.preferencesPage.description")}
        icon={<SlidersHorizontal size={14} />}
      />
      <CustomerPageShell wide className="pt-0 sm:pt-0">
        <div className="space-y-6">
          <CustomerPanel>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-base font-bold text-foreground">{tCommon("language.andRegion")}</h2>
                <p className="mt-1 text-sm text-muted-foreground">{t("profile.languageDescription")}</p>
              </div>
              <LanguageSwitcher />
            </div>
          </CustomerPanel>
          <CustomerPanel>
            <PreferencesEditor />
          </CustomerPanel>
        </div>
      </CustomerPageShell>
    </>
  );
}
