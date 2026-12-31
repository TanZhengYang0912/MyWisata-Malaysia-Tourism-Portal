"use client";

import { useCallback, useEffect, useMemo, useState, useRef } from "react";
import { Star, Plus, CheckCircle2, Clock, XCircle, ImagePlus, X, ChevronDown } from "lucide-react";
import { useAuth } from "@/components/providers/auth";
import { createClient } from "@/lib/supabase/client";
import { getDiscoveryCategoryLabel, normalizeCategoryRows, type CanonicalCategoryOption } from "@/lib/customer/discovery-categories";
import { Button } from "@/components/ui/button";
import { StatusBadge, STATUS_LABEL_KEYS } from "@/components/shared/status-badge";
import { VerifiedContributorBadge } from "@/components/shared/verified-contributor-badge";
import type { VendorRecommendation } from "@/backend/core/types";
import { useActionFeedback } from "@/components/providers/action-feedback";
import { useAppDialog } from "@/components/providers/app-dialog";
import { RECOMMENDATION_STATUSES, groupRecommendations } from "@/lib/customer/recommendation-status";
import Link from "next/link";
import { CustomerField, CustomerPageShell, CustomerPageTitle, CustomerPanel } from "@/components/customer/customer-page-shell";
import { GooglePlacePicker, type RecommendationLocation } from "@/components/recommendations/google-place-picker";
import { allowRecommendationImageSelection, appendSelectedRecommendationImages, partitionRecommendationImages, type EditableRecommendation } from "@/lib/recommendations/submission";
import {
  BUSINESS_TYPE_TO_CATEGORY_SLUG,
  CATEGORY_SLUG_TO_DEFAULT_BUSINESS_TYPE,
  isVendorBusinessType,
  VENDOR_BUSINESS_TYPE_OPTION_KEYS,
  VENDOR_BUSINESS_TYPES,
  type VendorBusinessType,
} from "@/lib/validation/vendor-schemas";
import { unicodeCharLength } from "@/lib/verification/eligibility";
import { useTranslation } from "react-i18next";
import { useCustomerCapabilityGate } from "@/components/customer/use-customer-capability-gate";
import { CUSTOMER_CAPABILITY } from "@/lib/auth/customer-capabilities";
import { RecommendationEarningsPanel } from "@/components/customer/recommendation-earnings-panel";
import { UnderlineTabs } from "@/components/vendor/vendor-primitives";

import { Pagination } from "@/components/shared/pagination";
import { requestErrorMessage } from "@/lib/request-error-message";

type RecommendationResponse = {
  id: string;
  vendor_name: string;
  status: VendorRecommendation["status"];
  state: string | null;
  business_type?: string | null;
  categories: { name: string; slug: string | null } | null;
  author: {
    id: string;
    name: string;
    avatarUrl: string | null;
    city: string | null;
    country: string | null;
    isVerifiedContributor: boolean;
  } | null;
};

function recommendationErrorMessage(body: unknown, fallback: string, translate: (key: string) => string) {
  if (!body || typeof body !== "object") return fallback;
  const error = (body as { error?: { message?: unknown; details?: unknown } }).error;
  const details = error?.details as { fieldErrors?: Record<string, string[]>; formErrors?: string[] } | undefined;
  const fields = Object.keys(details?.fieldErrors ?? {});
  if (fields.includes("vendorName")) return translate("ui.recommendations.vendorNameMin");
  if (fields.includes("description")) return translate("ui.recommendations.descriptionMin");
  if (fields.includes("whyRecommend")) return translate("ui.recommendations.reasonMin");
  if (fields.includes("categoryId")) return translate("ui.recommendations.selectCategory");
  if (fields.includes("location")) return translate("ui.recommendations.selectLocation");
  if (fields.includes("stagedImageIds")) return translate("ui.recommendations.addPhoto");
  if (fields.includes("contact")) return translate("ui.recommendations.addContact");
  if (fields.includes("imageAttested")) return translate("ui.recommendations.attestPhotos");
  return translate("ui.recommendations.incomplete");
}

export default function RecommendationsPage() {
  const { currentUser } = useAuth();
  return <RecommendationsContent key={currentUser?.id ?? "guest"} />;
}

function RecommendationsContent() {
  const { t: tCustomer } = useTranslation("customer");
  const { t: tCommon } = useTranslation("common");
  const { t: tVendor } = useTranslation("vendor");
  const { currentUser } = useAuth();
  const gate = useCustomerCapabilityGate();
  const { showFeedback } = useActionFeedback();
  const { confirm } = useAppDialog();
  const [recs, setRecs] = useState<VendorRecommendation[] | null>(null);
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState("all");
  const [refresh, setRefresh] = useState(0);
  const [list, setList] = useState({ key: "", total: 0, pages: 1, error: false });
  const stagedImages = useRef(new Map<File, string>());
  const submission = useRef<AbortController | null>(null);
  useEffect(() => () => submission.current?.abort(), []);
  const requestKey = JSON.stringify([currentUser?.id, page, statusFilter, refresh]);
  const loading = Boolean(currentUser) && list.key !== requestKey;
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<{ id: string; version: string } | null>(null);
  const [retainedImages, setRetainedImages] = useState<EditableRecommendation["images"]>([]);
  const editorRequest = useRef<AbortController | null>(null);
  const requestedEdit = useRef<string | null>(null);
  const [editingLoading, setEditingLoading] = useState(false);
  const [categories, setCategories] = useState<CanonicalCategoryOption[]>([]);
  const [form, setForm] = useState({
    name: "",
    description: "",
    whyRecommend: "",
    category: "",
    phone: "",
    email: "",
    website: "",
    imageAttested: false,
  });
  const [location, setLocation] = useState<RecommendationLocation | null>(null);
  const [images, setImages] = useState<File[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [photoError, setPhotoError] = useState("");
  const imagePreviews = useMemo(() => images.map((image) => ({ file: image, url: URL.createObjectURL(image) })), [images]);
  useEffect(() => () => imagePreviews.forEach(({ url }) => URL.revokeObjectURL(url)), [imagePreviews]);

  const supabase = useMemo(() => createClient(), []);
  useEffect(() => {
    supabase.from("categories").select("id,name,slug").eq("is_active", true).order("sort_order").then(({ data }) => setCategories(normalizeCategoryRows((data ?? []) as { id: string; name: string; slug: string | null }[])));
  }, [supabase]);
  useEffect(() => {
    if (!currentUser) return;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 10_000);
    let active = true;
    fetch(`/api/recommendations?page=${page}&status=${encodeURIComponent(statusFilter)}`, { signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        const body = await response.json() as { data?: { items: RecommendationResponse[]; total: number; totalPages: number } };
        if (!response.ok || !body.data || !Array.isArray(body.data.items)) throw new Error("recommendations_unavailable");
        if (!active) return;
        if (page > body.data.totalPages) { setPage(body.data.totalPages); return; }
        setRecs(body.data.items.map((r) => ({
          id: r.id, submittedBy: currentUser.id, name: r.vendor_name,
          category: isVendorBusinessType(r.business_type)
            ? tVendor(VENDOR_BUSINESS_TYPE_OPTION_KEYS[r.business_type])
            : r.categories?.slug ? getDiscoveryCategoryLabel(r.categories.slug) : r.categories?.name ?? "",
          state: r.state ?? "", status: r.status, qualityScore: 0, duplicate: false,
          author: r.author ? { id: r.author.id, name: r.author.name, avatarUrl: r.author.avatarUrl ?? undefined,
            city: r.author.city ?? undefined, country: r.author.country ?? undefined, isVerifiedContributor: Boolean(r.author.isVerifiedContributor) } : undefined,
        })));
        setList({ key: requestKey, total: body.data.total, pages: body.data.totalPages, error: false });
      }).catch(() => { if (active) { setRecs([]); setList({ key: requestKey, total: 0, pages: 1, error: true }); } })
      .finally(() => window.clearTimeout(timeout));
    return () => { active = false; controller.abort(); window.clearTimeout(timeout); };
  }, [currentUser, page, statusFilter, requestKey, tVendor]);

  const openEditor = useCallback(async (id: string) => {
    if (!currentUser?.id) return;
    editorRequest.current?.abort();
    const controller = new AbortController();
    editorRequest.current = controller;
    setEditingLoading(true);
    setError("");
    try {
      const response = await fetch(`/api/recommendations/${encodeURIComponent(id)}`, { signal: controller.signal, cache: "no-store" });
      const body = await response.json() as { data?: { id: string; name: string; description: string; whyRecommend: string; editable: EditableRecommendation | null } };
      if (controller.signal.aborted) return;
      if (!response.ok || !body.data?.editable) throw new Error(tCustomer("ui.recommendations.editUnavailable"));
      const detail = body.data;
      const value = detail.editable!;
      setEditing({ id: detail.id, version: value.version });
      const editCategorySlug = categories.find((category) => category.id === value.categoryId)?.slug;
      const initialBusinessType = isVendorBusinessType(value.businessType)
        ? value.businessType
        : editCategorySlug && editCategorySlug in CATEGORY_SLUG_TO_DEFAULT_BUSINESS_TYPE
          ? CATEGORY_SLUG_TO_DEFAULT_BUSINESS_TYPE[editCategorySlug as keyof typeof CATEGORY_SLUG_TO_DEFAULT_BUSINESS_TYPE]
          : "";
      setForm({ name: detail.name, description: detail.description ?? "", whyRecommend: detail.whyRecommend ?? "", category: initialBusinessType, phone: value.contact.phone ?? "", email: value.contact.email ?? "", website: value.contact.website ?? "", imageAttested: false });
      setLocation(value.location);
      setImages([]);
      setRetainedImages(value.images);
      stagedImages.current.clear();
      setShowForm(true);
    } catch {
      if (!controller.signal.aborted) {
        if (requestedEdit.current === id) requestedEdit.current = null;
        setError(tCustomer("ui.recommendations.editUnavailable"));
      }
    } finally {
      if (!controller.signal.aborted) setEditingLoading(false);
    }
  }, [categories, currentUser?.id, tCustomer]);

  useEffect(() => {
    const id = new URL(window.location.href).searchParams.get("edit");
    if (id && categories.length > 0 && requestedEdit.current !== id) { requestedEdit.current = id; void openEditor(id); }
  }, [categories.length, openEditor]);
  useEffect(() => () => editorRequest.current?.abort(), []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!gate(CUSTOMER_CAPABILITY.RECOMMENDATION_SUBMIT, "/customer/recommendations")) return;
    if (!currentUser) return;
    setError("");

    if (unicodeCharLength(form.name.trim()) < 3) { setError(tCustomer("ui.recommendations.vendorNameMin")); return; }
    if (unicodeCharLength(form.description.trim()) < 20 || unicodeCharLength(form.whyRecommend.trim()) < 20) { setError(tCustomer("ui.recommendations.descriptionMin")); return; }
    const selectedBusinessType = isVendorBusinessType(form.category) ? form.category : null;
    const mappedSlug = selectedBusinessType ? BUSINESS_TYPE_TO_CATEGORY_SLUG[selectedBusinessType] : null;
    const selectedCategory = mappedSlug
      ? categories.find((category) => category.slug === mappedSlug)
      : undefined;
    if (!selectedBusinessType || !selectedCategory) { setError(tCustomer("ui.recommendations.selectCategory")); return; }
    if (!location) { setError(tCustomer("ui.recommendations.selectLocation")); return; }
    if (images.length + retainedImages.length < 1 || images.length + retainedImages.length > 5) { setError(tCustomer("ui.recommendations.addPhoto")); return; }
    if (!form.phone.trim() && !form.email.trim() && !form.website.trim()) { setError(tCustomer("ui.recommendations.addContact")); return; }
    if (!form.imageAttested) { setError(tCustomer("ui.recommendations.attestPhotos")); return; }

    async function checkSubmittedRecommendation(vendorName: string): Promise<boolean> {
      try {
        const verifyRes = await fetch("/api/recommendations?page=1&status=all", { cache: "no-store" });
        if (!verifyRes.ok) return false;
        const verifyBody = await verifyRes.json().catch(() => ({})) as {
          data?: { items?: Array<{ vendor_name?: string; status?: string }> };
        };
        const normalized = vendorName.trim().toLowerCase();
        return Boolean(verifyBody.data?.items?.some(
          (entry) => entry.status !== "rejected" && (entry.vendor_name ?? "").trim().toLowerCase() === normalized,
        ));
      } catch {
        return false;
      }
    }

    function resetSubmittedForm() {
      stagedImages.current.clear();
      setPage(1); setStatusFilter("all"); setRefresh((value) => value + 1);
      setShowForm(false);
      setForm({ name: "", description: "", whyRecommend: "", category: "", phone: "", email: "", website: "", imageAttested: false });
      setLocation(null); setImages([]); setRetainedImages([]); setEditing(null);
    }

    setSubmitting(true);
    const controller = new AbortController();
    submission.current = controller;
    let submitDispatched = false;
    const submittedVendorName = form.name.trim();
    try {
      const stagedImageIds: string[] = [];
      for (const image of images) {
        const cached = stagedImages.current.get(image);
        if (cached) { stagedImageIds.push(cached); continue; }
        const upload = await fetch('/api/recommendations/images', { method: 'POST', signal: controller.signal, body: (() => { const data = new FormData(); data.append('image', image); return data; })() });
        const uploadBody = await upload.json().catch(() => ({}));
        if (!upload.ok) throw new Error(uploadBody?.error?.message ?? tCustomer("ui.recommendations.uploadError"));
        const id = uploadBody.data.stagedImageId as string;
        stagedImages.current.set(image, id); stagedImageIds.push(id);
      }
      submitDispatched = true;
      const res = await fetch(editing ? `/api/recommendations/${editing.id}` : '/api/recommendations', {
        method: editing ? 'PATCH' : 'POST', signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          vendorName:  submittedVendorName,
          description: form.description.trim(),
          whyRecommend: form.whyRecommend.trim(),
          categoryId:  selectedCategory.id,
          businessType: selectedBusinessType,
          location,
          contact: { phone: form.phone.trim() || undefined, email: form.email.trim() || undefined, website: form.website.trim() || undefined },
          stagedImageIds,
          ...(editing ? { expectedVersion: editing.version, retainedImageIds: retainedImages.map((image) => image.id) } : {}),
          imageAttested: form.imageAttested,
        }),
      });
      if (await gate.handleResponse(res, "/customer/recommendations")) return;
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (!editing && res.status >= 500) {
          const confirmed = await checkSubmittedRecommendation(submittedVendorName);
          if (confirmed) {
            resetSubmittedForm();
            showFeedback("success", tCustomer("ui.recommendations.submitUncertainSaved", { name: submittedVendorName }));
            return;
          }
          setError(tCustomer("ui.recommendations.submitUncertainUnverified"));
          return;
        }
        setError(res.status === 409
          ? (editing ? tCustomer("ui.recommendations.editConflict") : tCustomer("ui.recommendations.duplicateName"))
          : recommendationErrorMessage(body, tCustomer("ui.recommendations.submitError"), (key) => tCustomer(key)));
        return;
      }
      resetSubmittedForm();
      showFeedback("success", tCustomer(editing ? "ui.recommendations.resubmitted" : "ui.recommendations.submitted"));
    } catch (err) {
      if (!editing && submitDispatched && !(err instanceof DOMException && err.name === "AbortError")) {
        const confirmed = await checkSubmittedRecommendation(submittedVendorName);
        if (confirmed) {
          resetSubmittedForm();
          showFeedback("success", tCustomer("ui.recommendations.submitUncertainSaved", { name: submittedVendorName }));
          return;
        }
        const message = tCustomer("ui.recommendations.submitUncertainUnverified");
        setError(message);
        showFeedback("error", message);
        return;
      }
      const message = requestErrorMessage(err, tCustomer("ui.recommendations.submitError"));
      setError(message);
      showFeedback("error", message);
    } finally {
      setSubmitting(false);
    }
  }

  function removeImage(index: number) {
    setImages((current) => current.filter((_, imageIndex) => imageIndex !== index));
  }

  function confirmPhotoReplacement() {
    return confirm(tCustomer("ui.recommendations.photoReplacementConfirm"));
  }

  async function handlePhotoSelection(event: React.ChangeEvent<HTMLInputElement>) {
    const selected = Array.from(event.currentTarget.files ?? []);
    const { accepted, rejected } = partitionRecommendationImages(selected);
    setPhotoError(rejected.length > 0 ? tCustomer("ui.recommendations.photoRejected", { names: rejected.join(", ") }) : "");
    const allowed = await allowRecommendationImageSelection(images.length + retainedImages.length, accepted.length, confirmPhotoReplacement);
    if (allowed) {
      if (images.length + retainedImages.length + accepted.length > 5) setRetainedImages([]);
      appendSelectedRecommendationImages(accepted, setImages);
    }
    event.currentTarget.value = "";
  }

  const visibleRecs = !loading && !list.error && list.key === requestKey ? recs ?? [] : [];
  const groups = groupRecommendations(visibleRecs);
  const pending = [...groups.action_required, ...groups.in_review];
  const reviewed = [...groups.decided, ...groups.converted];

  const statusOptions = [
    { value: "all", label: tCustomer("ui.recommendations.allStatuses") },
    ...RECOMMENDATION_STATUSES.map((status) => ({
      value: status,
      label: STATUS_LABEL_KEYS[status] ? tCommon(STATUS_LABEL_KEYS[status]) : status,
    })),
  ];

  const fieldLabelClass = "text-sm font-medium text-foreground";
  const fieldInputClass = "h-10 w-full rounded-xl border border-slate-200/90 bg-white px-3.5 text-sm text-foreground outline-none transition focus:border-primary/60 focus:ring-4 focus:ring-primary/10 dark:border-border dark:bg-background";
  const fieldTextareaClass = "w-full resize-y rounded-xl border border-slate-200/90 bg-white px-3.5 py-2.5 text-sm text-foreground outline-none transition focus:border-primary/60 focus:ring-4 focus:ring-primary/10 dark:border-border dark:bg-background";

  return (
    <>
      <CustomerPageTitle
        eyebrow={tCustomer("ui.recommendations.community")}
        title={tCustomer("ui.recommendations.title")}
        actions={
          <Button
            onClick={() => {
              if (gate(CUSTOMER_CAPABILITY.RECOMMENDATION_SUBMIT, "/customer/recommendations")) {
                if (editing) {
                  setEditing(null);
                  setRetainedImages([]);
                  setImages([]);
                  setLocation(null);
                  setForm({ name: "", description: "", whyRecommend: "", category: "", phone: "", email: "", website: "", imageAttested: false });
                }
                setShowForm((v) => !v);
              }
            }}
            className="h-10 px-4 font-semibold"
          >
            <Plus size={15} aria-hidden="true" /> {tCustomer("ui.recommendations.recommend")}
          </Button>
        }
      />

      <CustomerPageShell wide className="pt-0 sm:pt-0">
        {currentUser && <RecommendationEarningsPanel showEmpty />}

        <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between sm:gap-4 sm:border-b sm:border-border">
          <UnderlineTabs
            options={statusOptions}
            value={statusFilter}
            onChange={(next) => { setStatusFilter(next); setPage(1); }}
            ariaLabel={tCustomer("ui.recommendations.historyStatus")}
            borderless
            className="-mt-[calc((2.75rem-1cap)/2)] min-w-0 flex-1 border-b border-border text-sm sm:border-b-0"
            tabClassName="min-h-11 [&>span]:trim-text"
          />
          <p role="status" className="shrink-0 pb-1 text-xs font-medium tabular-nums text-muted-foreground sm:-mt-1 sm:pb-3">
            {loading ? tCustomer("ui.recommendations.historyLoading") : tCustomer("ui.recommendations.historyTotal", { total: list.total })}
          </p>
        </div>

        {!loading && list.error && (
          <div role="alert" className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/25 bg-white px-4 py-3 text-sm text-destructive dark:bg-card">
            <span>{tCustomer("ui.recommendations.historyError")}</span>
            <Button size="sm" variant="outline" onClick={() => setRefresh((value) => value + 1)}>
              {tCustomer("ui.recommendations.historyRetry")}
            </Button>
          </div>
        )}

        {(editingLoading || (!showForm && error)) && (
          <p role="status" className="mb-4 text-sm text-muted-foreground">
            {editingLoading ? tCustomer("ui.states.loading") : error}
          </p>
        )}

        {showForm && (
          <form
            onSubmit={handleSubmit}
            className="mb-6 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_1px_3px_rgba(15,23,42,0.04)] sm:p-6 dark:border-border dark:bg-card dark:shadow-none"
          >
            <div className="mb-6 flex items-center justify-between gap-3 border-b border-slate-100 pb-4 dark:border-border">
              <h2 className="text-base font-semibold tracking-tight text-foreground">
                {tCustomer(editing ? "ui.recommendations.editTitle" : "ui.recommendations.new")}
              </h2>
              <Button
                type="button"
                variant="icon"
                size="sm"
                onClick={() => setShowForm(false)}
                aria-label={tCustomer("ui.actions.cancel")}
                className="size-8 p-0"
              >
                <X size={16} aria-hidden="true" />
              </Button>
            </div>

            <div className="space-y-6">
              <div className="grid gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)] lg:items-start">
                <div className="min-w-0 space-y-4">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <CustomerField>
                      <label htmlFor="recommendation-name" className={fieldLabelClass}>
                        {tCustomer("ui.recommendations.vendorBusinessName")}
                      </label>
                      <input
                        id="recommendation-name"
                        required
                        value={form.name}
                        onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                        placeholder={tCustomer("ui.recommendations.vendorNamePlaceholder")}
                        className={fieldInputClass}
                      />
                    </CustomerField>

                    <CustomerField>
                      <label htmlFor="recommendation-category" className={fieldLabelClass}>
                        {tCustomer("ui.recommendations.category")}
                      </label>
                      <div className="relative">
                        <select
                          id="recommendation-category"
                          required
                          value={form.category}
                          onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}
                          disabled={categories.length === 0}
                          style={{ WebkitAppearance: "none", appearance: "none" }}
                          className="w-full appearance-none rounded-xl border border-slate-200/90 bg-white px-3.5 py-2.5 pr-9 text-sm leading-5 text-foreground outline-none transition focus:border-primary/60 focus:ring-4 focus:ring-primary/10 dark:border-border dark:bg-background"
                        >
                          <option value="">{tCustomer("ui.recommendations.selectCategoryOption")}</option>
                          {VENDOR_BUSINESS_TYPES.map((businessType: VendorBusinessType) => (
                            <option key={businessType} value={businessType}>
                              {tVendor(VENDOR_BUSINESS_TYPE_OPTION_KEYS[businessType])}
                            </option>
                          ))}
                        </select>
                        <ChevronDown size={16} aria-hidden="true" className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                      </div>
                      {categories.length === 0 && <p className="text-xs text-destructive">{tCustomer("ui.recommendations.noCategories")}</p>}
                    </CustomerField>
                  </div>

                  <CustomerField>
                    <label htmlFor="recommendation-description" className={fieldLabelClass}>
                      {tCustomer("ui.recommendations.descriptionLabel")}
                    </label>
                    <textarea
                      id="recommendation-description"
                      required
                      value={form.description}
                      onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
                      placeholder={tCustomer("ui.recommendations.descriptionPlaceholder")}
                      rows={4}
                      className={fieldTextareaClass}
                    />
                    <p className="text-right text-xs tabular-nums text-muted-foreground">{unicodeCharLength(form.description)}/2000</p>
                  </CustomerField>

                  <CustomerField>
                    <label htmlFor="why-recommend" className={fieldLabelClass}>
                      {tCustomer("ui.recommendations.why")}
                    </label>
                    <textarea
                      id="why-recommend"
                      required
                      value={form.whyRecommend}
                      onChange={(e) => setForm((f) => ({ ...f, whyRecommend: e.target.value }))}
                      placeholder={tCustomer("ui.recommendations.whyPlaceholder")}
                      rows={4}
                      className={fieldTextareaClass}
                    />
                    <p className="text-right text-xs tabular-nums text-muted-foreground">{unicodeCharLength(form.whyRecommend)}/500</p>
                  </CustomerField>

                  <CustomerField>
                    <p className={fieldLabelClass}>{tCustomer("ui.recommendations.contact")}</p>
                    <div className="grid gap-4 sm:grid-cols-3">
                      <input aria-label={tCustomer("ui.recommendations.phone")} value={form.phone} onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))} placeholder={tCustomer("ui.recommendations.phone")} className={fieldInputClass} />
                      <input aria-label={tCustomer("ui.recommendations.email")} value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} placeholder={tCustomer("ui.recommendations.email")} type="email" className={fieldInputClass} />
                      <input aria-label={tCustomer("ui.recommendations.website")} value={form.website} onChange={(e) => setForm((f) => ({ ...f, website: e.target.value }))} placeholder={tCustomer("ui.recommendations.website")} type="url" className={fieldInputClass} />
                    </div>
                  </CustomerField>
                </div>

                <div className="min-w-0 space-y-4">
                  <GooglePlacePicker value={location} onChange={setLocation} />

                  <CustomerField>
                    <p className={fieldLabelClass}>{tCustomer("ui.recommendations.photos")}</p>
                    <label className="group flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-slate-300/90 bg-slate-50/40 px-4 py-5 text-center transition hover:border-primary/50 hover:bg-primary/[0.02] dark:border-border dark:bg-muted/25">
                      <span className="mb-2 flex size-10 items-center justify-center rounded-xl bg-white text-primary ring-1 ring-slate-200/80 transition-transform group-hover:scale-105 dark:bg-secondary dark:ring-border">
                        <ImagePlus size={20} aria-hidden="true" />
                      </span>
                      <span className="text-sm font-medium text-foreground">{tCustomer("ui.recommendations.choosePhotos")}</span>
                      <span className="mt-1 text-xs text-muted-foreground">{tCustomer("ui.recommendations.photoHint")}</span>
                      <input aria-label={tCustomer("ui.recommendations.photosLabel")} type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={handlePhotoSelection} className="sr-only" />
                    </label>
                    {retainedImages.length > 0 && (
                      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
                        {retainedImages.map((image) => (
                          <div key={image.id} className="relative overflow-hidden rounded-xl border border-slate-200/80 dark:border-border">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={image.url} alt={tCustomer("ui.recommendations.photos")} className="h-24 w-full object-cover" />
                            <Button
                              type="button"
                              size="icon"
                              variant="iconDanger"
                              className="bg-card absolute right-1.5 top-1.5 size-7"
                              aria-label={tCustomer("ui.recommendations.removePhoto", { name: tCustomer("ui.recommendations.photos") })}
                              onClick={() => setRetainedImages((current) => current.filter((entry) => entry.id !== image.id))}
                            >
                              <X size={13} />
                            </Button>
                          </div>
                        ))}
                      </div>
                    )}
                    {imagePreviews.length > 0 && (
                      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
                        {imagePreviews.map(({ file, url }, index) => (
                          <div key={`${file.name}-${index}`} className="group relative min-w-0 overflow-hidden rounded-xl border border-slate-200/80 bg-slate-50 dark:border-border dark:bg-secondary">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={url} alt={file.name} className="h-24 w-full object-cover" />
                            <button
                              type="button"
                              onClick={() => removeImage(index)}
                              aria-label={tCustomer("ui.recommendations.removePhoto", { name: file.name })}
                              className="absolute right-1.5 top-1.5 rounded-full bg-foreground/80 p-1.5 text-background opacity-0 transition group-hover:opacity-100 focus:opacity-100"
                            >
                              <X size={13} aria-hidden="true" />
                            </button>
                            <p className="break-all px-2 py-1.5 text-[11px] leading-tight text-muted-foreground">{file.name}</p>
                          </div>
                        ))}
                      </div>
                    )}
                    <p className="text-xs text-muted-foreground">
                      {images.length > 0
                        ? tCustomer("ui.recommendations.photosSelected", { count: images.length, suffix: images.length === 1 ? "" : "s" })
                        : tCustomer("ui.recommendations.uploadHint")}
                    </p>
                    {photoError && <p role="alert" className="text-xs font-medium text-destructive">{photoError}</p>}
                  </CustomerField>

                  <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-slate-200/80 bg-slate-50/50 px-3.5 py-3 text-xs leading-5 text-muted-foreground dark:border-border dark:bg-muted/25">
                    <input
                      aria-label={tCustomer("ui.recommendations.imagePermission")}
                      type="checkbox"
                      checked={form.imageAttested}
                      onChange={(e) => setForm((f) => ({ ...f, imageAttested: e.target.checked }))}
                      className="mt-0.5 rounded"
                    />
                    <span>{tCustomer("ui.recommendations.imagePermission")}</span>
                  </label>
                </div>
              </div>

              {error && <p role="alert" aria-live="assertive" className="text-xs font-medium text-destructive">{error}</p>}

              <div className="flex flex-col-reverse gap-2.5 border-t border-slate-100 pt-5 sm:flex-row sm:items-center sm:justify-end dark:border-border">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setShowForm(false)}
                  className="h-10 px-5"
                >
                  {tCustomer("ui.actions.cancel")}
                </Button>
                <Button
                  type="submit"
                  disabled={submitting || editingLoading || categories.length === 0}
                  className="h-10 px-6 font-semibold"
                >
                  {submitting ? tCustomer("ui.states.submitting") : tCustomer("ui.recommendations.submit")}
                </Button>
              </div>
            </div>
          </form>
        )}

        {pending.length > 0 && (
          <CustomerPanel className="mb-6 overflow-hidden !p-0 sm:!p-0">
            <div className="flex items-center gap-2 border-b border-slate-100 px-5 py-4 dark:border-border">
              <Clock size={15} aria-hidden="true" className="text-amber-600 dark:text-amber-400" />
              <h2 className="text-sm font-semibold text-foreground">
                {tCustomer("ui.recommendations.pendingReview", { count: pending.length })}
              </h2>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-border">
              {pending.map((r) => (
                <div key={r.id} className="flex items-center justify-between gap-4 px-5 py-4 transition-colors hover:bg-slate-50/60 dark:hover:bg-muted/30">
                  <div className="min-w-0">
                    <Link href={`/customer/recommendations/${r.id}`} className="text-sm font-semibold text-foreground hover:text-primary hover:underline">
                      {r.name}
                    </Link>
                    <p className="mt-0.5 text-xs text-muted-foreground">{r.category} · {r.state || "—"}</p>
                    <p className="mt-1 text-xs text-muted-foreground">{tCustomer(`ui.recommendations.status.${r.status}`)}</p>
                    {r.status === "pending" && <p className="mt-0.5 text-xs text-muted-foreground">{tCustomer("ui.recommendations.notEditable")}</p>}
                    {r.status === "changes_requested" && (
                      <button type="button" onClick={() => void openEditor(r.id)} className="mt-1.5 text-xs font-semibold text-primary hover:underline">
                        {tCustomer("ui.recommendations.updateDetails")}
                      </button>
                    )}
                    {r.author && (
                      <div className="mt-1.5 flex items-center gap-2">
                        <Link href={`/customer/profile/${r.author.id}`} className="text-xs font-medium text-primary hover:underline">
                          {tCustomer("ui.recommendations.viewContributor")}
                        </Link>
                        <VerifiedContributorBadge verified={r.author.isVerifiedContributor} />
                      </div>
                    )}
                  </div>
                  <div className="shrink-0">
                    <StatusBadge status={r.status} />
                  </div>
                </div>
              ))}
            </div>
          </CustomerPanel>
        )}

        <CustomerPanel className="overflow-hidden !p-0 sm:!p-0">
          <div className="border-b border-slate-100 px-5 py-4 dark:border-border">
            <h2 className="text-sm font-semibold text-foreground">{tCustomer("ui.recommendations.myRecommendations")}</h2>
          </div>
          {loading || list.error ? null : visibleRecs.length === 0 ? (
            <div className="px-5 py-12 text-center">
              <div className="mx-auto mb-3 flex size-11 items-center justify-center rounded-2xl bg-slate-100 text-muted-foreground dark:bg-secondary">
                <Star size={20} aria-hidden="true" />
              </div>
              <p className="text-sm text-muted-foreground">{tCustomer("ui.recommendations.noneYet")}</p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => { if (gate(CUSTOMER_CAPABILITY.RECOMMENDATION_SUBMIT, "/customer/recommendations")) setShowForm(true); }}
                className="mt-4 px-4 text-xs font-semibold"
              >
                {tCustomer("ui.recommendations.makeFirst")}
              </Button>
            </div>
          ) : reviewed.length === 0 ? (
            <div className="px-5 py-8 text-center text-sm text-muted-foreground">{tCustomer("ui.recommendations.noneReviewed")}</div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-border">
              {reviewed.map((r) => (
                <div key={r.id} className="flex items-center justify-between gap-4 px-5 py-4 transition-colors hover:bg-slate-50/60 dark:hover:bg-muted/30">
                  <div className="flex min-w-0 items-start gap-3">
                    {r.status === "approved" || r.status === "converted" ? (
                      <CheckCircle2 size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <XCircle size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-rose-500 dark:text-rose-400" />
                    )}
                    <div className="min-w-0">
                      <Link href={`/customer/recommendations/${r.id}`} className="text-sm font-semibold text-foreground hover:text-primary hover:underline">
                        {r.name}
                      </Link>
                      <p className="mt-0.5 text-xs text-muted-foreground">{r.category} · {r.state || "—"}</p>
                      <p className="mt-1 text-xs text-muted-foreground">{tCustomer(`ui.recommendations.status.${r.status}`)}</p>
                      {r.author && (
                        <div className="mt-1.5 flex items-center gap-2">
                          <Link href={`/customer/profile/${r.author.id}`} className="text-xs font-medium text-primary hover:underline">
                            {tCustomer("ui.recommendations.viewContributor")}
                          </Link>
                          <VerifiedContributorBadge verified={r.author.isVerifiedContributor} />
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="shrink-0">
                    <StatusBadge status={r.status} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </CustomerPanel>

        {!loading && !list.error && (
          <Pagination
            ariaLabel={tCustomer("ui.recommendations.myRecommendations")}
            currentPage={page}
            onPageChange={setPage}
            pageSize={25}
            totalItems={list.total}
            totalPages={list.pages}
          />
        )}
      </CustomerPageShell>
    </>
  );
}
