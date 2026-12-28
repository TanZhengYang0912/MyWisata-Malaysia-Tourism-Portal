import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (file: string) => readFileSync(resolve(process.cwd(), file), "utf8");

function flattenStrings(value: unknown, prefix = "", result: Record<string, string> = {}) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return result;
  for (const [key, child] of Object.entries(value)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (child && typeof child === "object" && !Array.isArray(child)) flattenStrings(child, path, result);
    else if (typeof child === "string") result[path] = child;
  }
  return result;
}

const INTENTIONAL_IDENTICAL_VALUES = {
  "zh-CN": new Set([
    "codes.stripe_connect",
    "codes.tng_direct_credit",
    "accessControl.staffRoles.invitationListEntry",
    "affiliate.noLimit",
    "eventPromotions.settings.currencyPrefix",
    "kyc.documents.national_id",
    "navigation.KYC Review",
    "ui.table.kyc",
    "ui.vendors.kyc",
    "email.draft.recipientPlaceholder",
    "recommendation.detail.localization.draftLabel",
    "userManagement.fields.kyc",
    "strictMigration.moderationFlagSummary",
    "strictMigration.recommendationPhotoStatus",
  ]),
  ms: new Set([
    "codes.debit",
    "codes.stripe_connect",
    "codes.tng_direct_credit",
    "share.actions.poster",
    "accessControl.staffRoles.invitationListEntry",
    "accessControl.audit.fieldLabels.status",
    "affiliate.noLimit",
    "navigation.Chatbot",
    "affiliate.columns.status",
    "affiliate.mobileStatusLine",
    "catalogue.entity.outlet",
    "catalogue.fields.vendor",
    "catalogue.submission.typeSlugs.nyonya",
    "chatbot.categories.vendor",
    "chatReports.fallback.outlet",
    "chatReports.fields.status",
    "chatReports.reasons.spam",
    "chatReports.roles.vendor",
    "eventPromotions.settings.currencyPrefix",
    "eventRegistrations.filters.status",
    "kyc.documents.national_id",
    "kyc.resolution.status",
    "managementReports.columns.median",
    "navigation.KYC Review",
    "ui.support.sort.status",
    "ui.support.statusLabel",
    "ui.table.bio",
    "ui.table.kyc",
    "moderationWords.table.status",
    "ui.table.status",
    "ui.table.vendor",
    "ui.vendors.kyc",
    "email.draft.recipientPlaceholder",
    "recommendation.detail.localization.draftLabel",
    "recommendation.aiReview.findingKinds.spam",
    "userManagement.fields.kyc",
    "withdrawals.accessibility.openRow",
    "withdrawals.detail.status",
    "withdrawals.enumValues.debit",
    "withdrawals.table.status",
    "refunds.providers.stripeSandbox",
    "refunds.table.status",
    "strictMigration.moderationFlagSummary",
    "strictMigration.recommendationEvidence",
    "strictMigration.recommendationFindingMeta",
    "strictMigration.recommendationPhotoStatus",
  ]),
} as const;

function adminRoutePageFiles(directory = "app/admin"): string[] {
  return readdirSync(resolve(process.cwd(), directory), { withFileTypes: true }).flatMap((entry) => {
    const path = `${directory}/${entry.name}`;
    if (entry.isDirectory()) return adminRoutePageFiles(path);
    return entry.name === "page.tsx" ? [path] : [];
  }).sort();
}

/** Every route file is covered, including aliases and routes that delegate UI. */
export const ADMIN_ROUTE_I18N_FILES = adminRoutePageFiles();

const ADMIN_ROUTE_TRANSLATION_DELEGATES: Record<string, string> = {
  "app/admin/catalogue/hotel-amenities/page.tsx": "app/admin/hotel-amenities/page.tsx",
  "app/admin/kyc/[submissionId]/page.tsx": "components/admin/kyc-review-detail.tsx",
  "app/admin/kyc/mfa/page.tsx": "components/admin/kyc-mfa.tsx",
  "app/admin/platform-vouchers/page.tsx": "app/admin/promotion-campaigns/platform-vouchers.tsx",
  "app/admin/orders/[orderId]/page.tsx": "app/admin/orders/[orderId]/page-client.tsx",
  "app/admin/recommendations/[id]/page.tsx": "components/admin/recommendation-detail-view.tsx",
};

/** The exclusive Task 9 component scope for this worker. */
export const ADMIN_I18N_FILES = [
  "components/admin/admin-mobile-actions.tsx",
  "components/admin/kyc-mfa.tsx",
  "components/admin/staff-step-up.tsx",
  "components/admin/hotel-profile-diff.tsx",
  "components/admin/hub-tabs.tsx",
  "components/admin/platform-funds-panel.tsx",
  "components/admin/access-control/access-control-tabs.tsx",
  "components/admin/access-control/overview-tab.tsx",
  "components/admin/access-control/capabilities-tab.tsx",
  "components/admin/access-control/policies-tab.tsx",
  "components/admin/access-control/assignments-tab.tsx",
  "components/admin/access-control/audit-log-tab.tsx",
  "components/admin/ai-draft-email-modal.tsx",
  "components/admin/approve-reject-bar.tsx",
  "components/admin/moderation-flags-panel.tsx",
  "components/admin/recommendation-ai-review-panel.tsx",
  "components/admin/recommendation-detail-view.tsx",
  "components/admin/staff-conduct-panel.tsx",
  "components/admin/user-management-drawer.tsx",
  "components/admin/vendor-reason-modal.tsx",
  "components/shared/affiliate-qr-code.tsx",
  "components/shared/share-button.tsx",
] as const;

/** These shared admin helpers are localized outside the exclusive Task 9 scope. */
export const PRIOR_TASK_FILES = [
  "components/admin/access-control/staff-employees-panel.tsx",
  "components/admin/access-control/jit-approvals-tab.tsx",
  "components/admin/access-control/staff-modules-panel.tsx",
  "components/admin/access-control/staff-roles-tab.tsx",
  "components/admin/access-control/types.ts",
  "components/admin/admin-ai-action-card.tsx",
  "components/admin/admin-ai-message.tsx",
  "components/admin/admin-page-shell.tsx",
  "components/admin/batch-action-bar.tsx",
  "components/admin/confirm-dialog.tsx",
  "components/admin/date-time-range-field.tsx",
  "components/admin/event-promotion-review.tsx",
  "components/admin/event-registration-review.tsx",
  "components/admin/filter-bar.tsx",
  "components/admin/kyc-review-detail.tsx",
  "components/admin/kyc-review-queue-row.tsx",
  "components/admin/review-decision-dialog.tsx",
  "components/admin/review-reason-select.tsx",
  "components/admin/review-refresh-status.tsx",
  "components/admin/review-wait.tsx",
  "components/admin/segmented-filter.tsx",
  "components/admin/sponsored-placements/impact-dialog.tsx",
  "components/admin/staff-conduct-filtering.ts",
  "components/admin/staff-jit-panel.tsx",
  "components/admin/withdrawal-review-detail.tsx",
  "components/admin/withdrawal-review-queue-row.tsx",
] as const;

/** Wrappers and pure helpers are inventoried but do not bind translations themselves. */
export const ADMIN_NON_RENDERING_FILES = [
  "components/admin/admin-mobile-record-card.tsx",
  "components/admin/staff-mfa.tsx",
  "components/admin/access-control/audit-log-presentation.ts",
  "components/admin/access-control/capability-label.ts",
] as const;

/** Non-rendering code is inventory-visible but does not need a translation hook. */
export const NON_RENDERING_HELPERS = [
  "FIELD_LABELS",
  "FINDING_KIND_LABELS",
  "SEVERITY_LABELS",
  "PHOTO_STATUS_LABELS",
  "FIELD_TARGETS",
  "fileNameFor",
  "DIRECT_PATH",
  "SHARE_IMAGE_TYPES",
  "statusClass",
] as const;

const expectedComponentInventory = [
  ...ADMIN_I18N_FILES,
  ...PRIOR_TASK_FILES,
  ...ADMIN_NON_RENDERING_FILES,
].sort();

const SURFACE_ASSERTIONS = {
  filters: ["components/admin/segmented-filter.tsx", "{item.label}"],
  counts: ["components/admin/recommendation-ai-review-panel.tsx", "issueCount"],
  pagination: ["app/admin/recommendations/page.tsx", "data.totalPages"],
  batch: ["components/admin/batch-action-bar.tsx", "batchActions."],
  actions: ["components/admin/approve-reject-bar.tsx", "actions.approve"],
  status: ["components/admin/user-management-drawer.tsx", "status"],
  moderation: ["components/admin/moderation-flags-panel.tsx", "moderation."],
  dialog: ["components/admin/ai-draft-email-modal.tsx", "alertdialog"],
  table: ["app/admin/users/page.tsx", "<table"],
  empty: ["components/admin/user-management-drawer.tsx", "auditHistory.length === 0"],
} as const;

function componentInventory(): string[] {
  const files: string[] = [];
  const visit = (directory: string) => {
    for (const entry of readdirSync(resolve(process.cwd(), directory), { withFileTypes: true })) {
      const path = `${directory}/${entry.name}`;
      if (entry.isDirectory()) {
        if (entry.name !== "__tests__") visit(path);
      } else if (/\.(?:ts|tsx)$/.test(entry.name)) {
        files.push(path);
      }
    }
  };
  visit("components/admin");
  files.push("components/shared/affiliate-qr-code.tsx", "components/shared/share-button.tsx");
  return files.sort();
}

function hasAdminTranslationBinding(source: string): boolean {
  return /useTranslation\(["']admin["']\)|getServerTranslation\(["']admin["']\)/.test(source);
}

function callsBoundTranslator(source: string): boolean {
  const bindings = [...source.matchAll(/\{\s*t(?:\s*:\s*([A-Za-z_$][\w$]*))?[^}]*\}\s*=\s*useTranslation\(/g)]
    .map((match) => match[1] ?? "t");
  return bindings.some((binding) => new RegExp(`\\b${binding}\\s*\\(`).test(source));
}

describe("admin component sitewide i18n contract", () => {
  it("covers every Admin route with its own or delegated translation binding", () => {
    expect(ADMIN_ROUTE_I18N_FILES).toHaveLength(48);
    for (const file of ADMIN_ROUTE_I18N_FILES) {
      const source = read(file);
      if (file === "app/admin/page.tsx") {
        expect(source).toContain("redirect('/admin/dashboard')");
      } else if (file === "app/admin/security/page.tsx") {
        expect(source).toContain("redirect(staffAuthenticatorSetupDestination(");
      } else if (file === "app/admin/notifications/page.tsx") {
        expect(source).toContain('useTranslation("common")');
        expect(source).toContain('<NotificationCenter scope="staff"');
        expect(callsBoundTranslator(source)).toBe(true);
      } else if (ADMIN_ROUTE_TRANSLATION_DELEGATES[file]) {
        if (file === "app/admin/catalogue/hotel-amenities/page.tsx") {
          expect(source).toContain("export { default } from '@/app/admin/hotel-amenities/page';");
        }
        if (file === "app/admin/kyc/[submissionId]/page.tsx") expect(source).toContain("<KycReviewDetail");
        if (file === "app/admin/kyc/mfa/page.tsx") expect(source).toContain("<KycMfa");
        if (file === "app/admin/recommendations/[id]/page.tsx") expect(source).toContain("<RecommendationDetailView");
        const componentSource = read(ADMIN_ROUTE_TRANSLATION_DELEGATES[file]);
        expect(hasAdminTranslationBinding(componentSource), `${file} delegated renderer must bind admin translations`).toBe(true);
        expect(callsBoundTranslator(componentSource), `${file} delegated renderer must call its bound translator`).toBe(true);
      } else {
        expect(hasAdminTranslationBinding(source), `${file} must bind admin translations`).toBe(true);
        expect(callsBoundTranslator(source), `${file} must call its bound translator`).toBe(true);
      }
    }
  });

  it("keeps the exact exclusive inventory and explicit prior-task boundary", () => {
    expect(componentInventory()).toEqual(expectedComponentInventory);
    for (const file of [...ADMIN_I18N_FILES, ...PRIOR_TASK_FILES, ...ADMIN_NON_RENDERING_FILES]) {
      expect(() => read(file), file).not.toThrow();
    }
    expect(PRIOR_TASK_FILES).toContain("components/admin/segmented-filter.tsx");
    expect(PRIOR_TASK_FILES).toContain("components/admin/batch-action-bar.tsx");
    expect(PRIOR_TASK_FILES).toContain("components/admin/confirm-dialog.tsx");
    expect(NON_RENDERING_HELPERS).toEqual(expect.arrayContaining(["FIELD_LABELS", "fileNameFor", "DIRECT_PATH"]));
  });

  it.each(ADMIN_I18N_FILES)("uses the admin translation runtime in %s", (file) => {
    const source = read(file);
    expect(hasAdminTranslationBinding(source), `${file} must bind admin translations`).toBe(true);
    expect(callsBoundTranslator(source), `${file} must call its bound translator`).toBe(true);
  });

  it("keeps targeted admin surface coverage visible in the contract", () => {
    for (const [surface, [file, marker]] of Object.entries(SURFACE_ASSERTIONS)) {
      expect(read(file), `${surface} surface marker`).toContain(marker);
    }
  });

  it("uses dedicated semantic key families for the exclusive renderers", () => {
    const expectations: Record<string, string[]> = {
      "components/admin/ai-draft-email-modal.tsx": ["email.draft."],
      "components/admin/approve-reject-bar.tsx": ["actions.approve", "actions.reject"],
      "components/admin/moderation-flags-panel.tsx": ["moderation.flags."],
      "components/admin/recommendation-ai-review-panel.tsx": ["recommendation.aiReview."],
      "components/admin/recommendation-detail-view.tsx": ["recommendation.detail."],
      "components/admin/user-management-drawer.tsx": ["userManagement."],
      "components/shared/affiliate-qr-code.tsx": ["affiliate.qr."],
      "components/shared/share-button.tsx": ["share.actions."],
    };

    for (const [file, markers] of Object.entries(expectations)) {
      const source = read(file);
      for (const marker of markers) {
        expect(source, `${file} must use ${marker}`).toContain(marker);
      }
    }
  });

  it("keeps translated admin values distinct except for intentional terms and brands", () => {
    const english = flattenStrings(JSON.parse(read("app/i18n/locales/en/admin.json")));
    for (const locale of ["zh-CN", "ms"] as const) {
      const localized = flattenStrings(JSON.parse(read(`app/i18n/locales/${locale}/admin.json`)));
      expect(Object.keys(localized).sort(), `${locale} admin key parity`).toEqual(Object.keys(english).sort());
      const identical = Object.keys(english).filter((key) => localized[key] === english[key]);
      expect(identical.sort(), `${locale} may only retain intentional identical values`).toEqual(
        [...INTENTIONAL_IDENTICAL_VALUES[locale]].sort(),
      );
    }
  });

  it("uses valid chatbot reindex result keys and locale-aware admin formatting", () => {
    const chatbot = read("app/admin/chatbot/page.tsx");
    expect(chatbot).toContain('t("chatbot.reindexResult"');
    expect(chatbot).toContain('t("chatbot.reindexErrors"');
    expect(chatbot).not.toContain("chatbot.reindex.result");

    for (const file of [
      "app/admin/catalogue/page.tsx",
      "app/admin/dashboard/page.tsx",
      "app/admin/kyc/page.tsx",
      "app/admin/users/page.tsx",
      "app/admin/wallet/settings/page.tsx",
      "app/admin/withdrawals/page.tsx",
    ]) {
      expect(read(file), `${file} must not force English-Malaysia formatting`).not.toContain('"en-MY"');
    }
  });

  it("keeps high-risk admin prompts, statuses, and accessibility copy semantic", () => {
    const catalogue = read("app/admin/catalogue/page.tsx");
    expect(catalogue).toContain('ariaLabel="catalogue.accessibility.itemType"');
    expect(catalogue).not.toContain('ariaLabel="Catalogue item type"');
    expect(catalogue).not.toContain("action === 'reject' ? 'Reject' : 'Request changes'");

    const chatReports = read("app/admin/chat-reports/page.tsx");
    expect(chatReports).toContain('chatReports.accessibility.selectReport');
    expect(chatReports).toContain('chatReports.status');
    expect(chatReports).not.toContain("Select chat report ${r.id}");
    expect(chatReports).not.toContain('RESOLUTION_REASONS.map((reason) => reason.value).join(", ")');

    const kyc = read("components/admin/kyc-review-detail.tsx");
    expect(kyc).toContain('kyc.ocr.status.${submission.ocr.status}');
    expect(kyc).toContain('kyc.reasons.${code}');
    expect(kyc).not.toContain('KYC_REVIEW_REASON_CODES.join(", ")');

    const affiliate = read("app/admin/affiliate/page.tsx");
    expect(affiliate).toContain('affiliate.flagTypes.${key}');
    expect(affiliate).toContain('affiliate.analytics.openPercentage');
    expect(affiliate).toContain('affiliate.status.${f.status}');
    expect(affiliate).toContain('affiliate.status.${r.status}');
    expect(affiliate).toContain('affiliate.mobileStatusLine');

    const vendors = read("app/admin/vendors/page.tsx");
    expect(vendors).toContain("ui.users.status.${owner.kyc_status ?? 'unverified'}");
    expect(vendors).toContain("ui.vendors.status.suspended");

    const refunds = read("app/admin/refunds/page.tsx");
    expect(refunds).toMatch(/knownStatuses[\s\S]*"processed"/);
    expect(refunds).toContain('knownStatuses.has(value) ? value : "unknown"');

    const withdrawals = read("components/admin/withdrawal-review-detail.tsx");
    expect(withdrawals).toContain('decisionReason(activeReasonAction, category)');
    expect(withdrawals).not.toContain('allowedReasons.join(", ")');
  });
});
