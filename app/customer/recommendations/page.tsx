"use client";

import { useCallback, useEffect, useMemo, useState, useRef } from "react";
import { Star, Plus, CheckCircle2, Clock, XCircle, ImagePlus, X } from "lucide-react";
import { useAuth } from "@/components/providers/auth";
import { createClient } from "@/lib/supabase/client";
import { getDiscoveryCategoryLabel, normalizeCategoryRows, type CanonicalCategoryOption } from "@/lib/customer/discovery-categories";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/shared/status-badge";
import { VerifiedContributorBadge } from "@/components/shared/verified-contributor-badge";
import type { VendorRecommendation } from "@/backend/core/types";
import { useActionFeedback } from "@/components/providers/action-feedback";
import { useAppDialog } from "@/components/providers/app-dialog";
import { RECOMMENDATION_STATUSES, groupRecommendations } from "@/lib/customer/recommendation-status";
import Link from "next/link";
import { CustomerPageShell, CustomerPageTitle, CustomerPanel } from "@/components/customer/customer-page-shell";
import { GooglePlacePicker, type RecommendationLocation } from "@/components/recommendations/google-place-picker";
import { allowRecommendationImageSelection, appendSelectedRecommendationImages, partitionRecommendationImages, type EditableRecommendation } from "@/lib/recommendations/submission";
import { useTranslation } from "react-i18next";
import { useCustomerCapabilityGate } from "@/components/customer/use-customer-capability-gate";
import { CUSTOMER_CAPABILITY } from "@/lib/auth/customer-capabilities";
import { RecommendationEarningsPanel } from "@/components/customer/recommendation-earnings-panel";

import { Pagination } from "@/components/shared/pagination";

type RecommendationResponse = {
  id: string;
  vendor_name: string;
  status: VendorRecommendation["status"];
  state: string | null;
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
          category: r.categories?.slug ? getDiscoveryCategoryLabel(r.categories.slug) : r.categories?.name ?? "",
          state: r.state ?? "", status: r.status, qualityScore: 0, duplicate: false,
          author: r.author ? { id: r.author.id, name: r.author.name, avatarUrl: r.author.avatarUrl ?? undefined,
            city: r.author.city ?? undefined, country: r.author.country ?? undefined, isVerifiedContributor: Boolean(r.author.isVerifiedContributor) } : undefined,
        })));
        setList({ key: requestKey, total: body.data.total, pages: body.data.totalPages, error: false });
      }).catch(() => { if (active) { setRecs([]); setList({ key: requestKey, total: 0, pages: 1, error: true }); } })
      .finally(() => window.clearTimeout(timeout));
    return () => { active = false; controller.abort(); window.clearTimeout(timeout); };
  }, [currentUser, page, statusFilter, requestKey]);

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
      setForm({ name: detail.name, description: detail.description ?? "", whyRecommend: detail.whyRecommend ?? "", category: value.categoryId ?? "", phone: value.contact.phone ?? "", email: value.contact.email ?? "", website: value.contact.website ?? "", imageAttested: false });
      setLocation(value.location);
      setImages([]);
      setRetainedImages(value.images);
      stagedImages.current.clear();
      setShowForm(true);
    } catch {
      if (!controller.signal.aborted) setError(tCustomer("ui.recommendations.editUnavailable"));
    } finally {
      if (!controller.signal.aborted) setEditingLoading(false);
    }
  }, [currentUser?.id, tCustomer]);

  useEffect(() => {
    const id = new URL(window.location.href).searchParams.get("edit");
    if (id && requestedEdit.current !== id) { requestedEdit.current = id; void openEditor(id); }
  }, [openEditor]);
  useEffect(() => () => editorRequest.current?.abort(), []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!gate(CUSTOMER_CAPABILITY.RECOMMENDATION_SUBMIT, "/customer/recommendations")) return;
    if (!currentUser) return;
    setError("");

    if (form.name.trim().length < 3) { setError(tCustomer("ui.recommendations.vendorNameMin")); return; }
    if (form.description.trim().length < 20 || form.whyRecommend.trim().length < 20) { setError(tCustomer("ui.recommendations.descriptionMin")); return; }
    const selectedCategory = categories.find((category) => category.id === form.category);
    if (!selectedCategory) { setError(tCustomer("ui.recommendations.selectCategory")); return; }
    if (!location) { setError(tCustomer("ui.recommendations.selectLocation")); return; }
    if (images.length + retainedImages.length < 1 || images.length + retainedImages.length > 5) { setError(tCustomer("ui.recommendations.addPhoto")); return; }
    if (!form.phone.trim() && !form.email.trim() && !form.website.trim()) { setError(tCustomer("ui.recommendations.addContact")); return; }
    if (!form.imageAttested) { setError(tCustomer("ui.recommendations.attestPhotos")); return; }

    setSubmitting(true);
    const controller = new AbortController();
    submission.current = controller;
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
      const res = await fetch(editing ? `/api/recommendations/${editing.id}` : '/api/recommendations', {
        method: editing ? 'PATCH' : 'POST', signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          vendorName:  form.name.trim(),
          description: form.description.trim(),
          whyRecommend: form.whyRecommend.trim(),
          categoryId:  selectedCategory.id,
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
        setError(res.status === 409 ? tCustomer("ui.recommendations.editConflict") : recommendationErrorMessage(body, tCustomer("ui.recommendations.submitError"), (key) => tCustomer(key)));
        return;
      }
      stagedImages.current.clear();
      setPage(1); setStatusFilter("all"); setRefresh((value) => value + 1);
      setShowForm(false);
      setForm({ name: "", description: "", whyRecommend: "", category: "", phone: "", email: "", website: "", imageAttested: false });
      setLocation(null); setImages([]); setRetainedImages([]); setEditing(null);
      showFeedback("success", tCustomer(editing ? "ui.recommendations.resubmitted" : "ui.recommendations.submitted"));
    } catch (err) {
      const message = err instanceof Error ? err.message : tCustomer("ui.recommendations.submitError");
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
    const input = event.currentTarget;
    const selected = Array.from(input.files ?? []);
    input.value = "";
    const { accepted, rejected } = partitionRecommendationImages(selected);
    setPhotoError(rejected.length > 0 ? tCustomer("ui.recommendations.photoRejected", { names: rejected.join(", ") }) : "");
    const allowed = await allowRecommendationImageSelection(images.length + retainedImages.length, accepted.length, confirmPhotoReplacement);
    if (allowed) {
      if (images.length + retainedImages.length + accepted.length > 5) setRetainedImages([]);
      appendSelectedRecommendationImages(accepted, setImages);
    }
  }

  const visibleRecs = !loading && !list.error && list.key === requestKey ? recs ?? [] : [];
  const groups = groupRecommendations(visibleRecs);
  const pending = [...groups.action_required, ...groups.in_review];
  const reviewed = [...groups.decided, ...groups.converted];

  return (
    <>
      <CustomerPageTitle
        eyebrow={tCustomer("ui.recommendations.community")}
        title={tCustomer("ui.recommendations.title")}
        icon={<Star size={14} className="text-accent" />}
        actions={<Button onClick={() => { if (gate(CUSTOMER_CAPABILITY.RECOMMENDATION_SUBMIT, "/customer/recommendations")) {
            if (editing) { setEditing(null); setRetainedImages([]); setImages([]); setLocation(null); setForm({ name: "", description: "", whyRecommend: "", category: "", phone: "", email: "", website: "", imageAttested: false }); }
            setShowForm((v) => !v);
          } }} className="flex items-center gap-2">
          <Plus size={15} aria-hidden="true" /> {tCustomer("ui.recommendations.recommend")}
        </Button>}
      />

      <CustomerPageShell wide className="pt-0 sm:pt-0">

      {currentUser && <RecommendationEarningsPanel showEmpty />}
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <label className="flex max-w-full flex-wrap items-center gap-2 text-sm text-muted-foreground">{tCustomer("ui.recommendations.historyStatus")}
          <select className="min-w-0 max-w-full rounded-xl border border-border bg-background px-3 py-2 text-foreground" value={statusFilter} onChange={(event) => { setStatusFilter(event.target.value); setPage(1); }}>
            <option value="all">{tCustomer("ui.recommendations.allStatuses")}</option>
            {RECOMMENDATION_STATUSES.map((status) => <option key={status} value={status}>{tCustomer(`ui.recommendations.status.${status}`)}</option>)}
          </select>
        </label>
        <p role="status" className="text-xs text-muted-foreground">{loading ? tCustomer("ui.recommendations.historyLoading") : tCustomer("ui.recommendations.historyTotal", { total: list.total })}</p>
        {!loading && list.error && <div role="alert" className="text-sm text-destructive">{tCustomer("ui.recommendations.historyError")} <Button variant="outline" onClick={() => setRefresh((value) => value + 1)}>{tCustomer("ui.recommendations.historyRetry")}</Button></div>}
      </div>

      {(editingLoading || (!showForm && error)) && <p role="status" className="mb-4 text-sm text-muted-foreground">{editingLoading ? tCustomer("ui.states.loading") : error}</p>}
      {showForm && (
        <form onSubmit={handleSubmit} className="mb-6 space-y-5 rounded-2xl border border-border bg-card p-5 shadow-[0_8px_24px_rgba(1,0,102,0.06)] sm:p-6">
          <h2 className="font-bold text-foreground">{tCustomer(editing ? "ui.recommendations.editTitle" : "ui.recommendations.new")}</h2>

          <div className="space-y-1">
            <label htmlFor="recommendation-name" className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">{tCustomer("ui.recommendations.vendorBusinessName")}</label>
            <input
              id="recommendation-name"
              required
              value={form.name}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              placeholder={tCustomer("ui.recommendations.vendorNamePlaceholder")}
              className="w-full px-3 py-2.5 text-sm rounded-xl border border-border bg-background text-foreground outline-none focus:ring-2 focus:ring-primary/30"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="recommendation-description" className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">{tCustomer("ui.recommendations.descriptionLabel")}</label>
            <textarea
              id="recommendation-description"
              required
              minLength={20}
              maxLength={2000}
              value={form.description}
              onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
              placeholder={tCustomer("ui.recommendations.descriptionPlaceholder")}
              rows={3}
              className="w-full px-3 py-2.5 text-sm rounded-xl border border-border bg-background text-foreground outline-none focus:ring-2 focus:ring-primary/30 resize-none"
            />
            <div className="flex items-center justify-between text-[11px]">
              <span className={form.description.trim().length > 0 && form.description.trim().length < 20 ? "text-amber-600 dark:text-amber-400" : "text-muted-foreground"}>
                {tCustomer("ui.recommendations.minCharactersHint")}
              </span>
              <span className="text-muted-foreground">{form.description.trim().length}/2000</span>
            </div>
          </div>

          <div className="space-y-1">
            <label htmlFor="why-recommend" className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">{tCustomer("ui.recommendations.why")}</label>
            <textarea id="why-recommend" required minLength={20} maxLength={2000} value={form.whyRecommend} onChange={(e) => setForm((f) => ({ ...f, whyRecommend: e.target.value }))} placeholder={tCustomer("ui.recommendations.whyPlaceholder")} rows={3} className="w-full resize-none rounded-xl border border-border bg-background px-3 py-2.5 text-sm text-foreground outline-none focus:ring-2 focus:ring-primary/30" />
            <div className="flex items-center justify-between text-[11px]">
              <span className={form.whyRecommend.trim().length > 0 && form.whyRecommend.trim().length < 20 ? "text-amber-600 dark:text-amber-400" : "text-muted-foreground"}>
                {tCustomer("ui.recommendations.minCharactersHint")}
              </span>
              <span className="text-muted-foreground">{form.whyRecommend.trim().length}/2000</span>
            </div>
          </div>

          <div className="space-y-1">
            <div className="space-y-1">
              <label htmlFor="recommendation-category" className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">{tCustomer("ui.recommendations.category")}</label>
              <select
                id="recommendation-category"
                required
                value={form.category}
                onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}
                disabled={categories.length === 0}
                className="w-full px-3 py-2.5 text-sm rounded-xl border border-border bg-background text-foreground outline-none focus:ring-2 focus:ring-primary/30"
              >
                <option value="">{tCustomer("ui.recommendations.selectCategoryOption")}</option>
                {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
              {categories.length === 0 && <p className="text-xs text-destructive">{tCustomer("ui.recommendations.noCategories")}</p>}
            </div>

          </div>

          <GooglePlacePicker value={location} onChange={setLocation} />

          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{tCustomer("ui.recommendations.photos")}</p>
            <label className="group flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-primary/30 bg-primary/[0.03] px-4 py-6 text-center transition hover:border-primary hover:bg-primary/[0.07]">
              <ImagePlus size={26} aria-hidden="true" className="mb-2 text-primary transition-transform group-hover:scale-110" />
              <span className="text-sm font-semibold text-primary">{tCustomer("ui.recommendations.choosePhotos")}</span>
              <span className="mt-1 text-xs text-muted-foreground">{tCustomer("ui.recommendations.photoHint")}</span>
              <input aria-label={tCustomer("ui.recommendations.photosLabel")} type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={handlePhotoSelection} className="sr-only" />
            </label>
            {retainedImages.length > 0 && <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-5">{retainedImages.map((image) => <div key={image.id} className="relative overflow-hidden rounded-xl border border-border">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={image.url} alt={tCustomer("ui.recommendations.photos")} className="h-28 w-full object-cover" />
              <Button type="button" size="icon" variant="outline" className="absolute right-1 top-1" aria-label={tCustomer("ui.recommendations.removePhoto", { name: tCustomer("ui.recommendations.photos") })} onClick={() => setRetainedImages((current) => current.filter((entry) => entry.id !== image.id))}><X size={14} /></Button>
            </div>)}</div>}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {imagePreviews.length > 0 && <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-5">{imagePreviews.map(({ file, url }, index) => <div key={`${file.name}-${index}`} className="group relative min-w-0 overflow-hidden rounded-xl border border-border bg-secondary"><img src={url} alt={file.name} className="h-28 w-full object-cover" /><button type="button" onClick={() => removeImage(index)} aria-label={tCustomer("ui.recommendations.removePhoto", { name: file.name })} className="absolute right-2 top-2 rounded-full bg-foreground/75 p-1.5 text-background opacity-0 transition group-hover:opacity-100 focus:opacity-100"><X size={14} aria-hidden="true" /></button><p className="break-words whitespace-normal px-2 py-1.5 text-[11px] text-muted-foreground">{file.name}</p></div>)}</div>}
            <p className="text-xs text-muted-foreground">{images.length > 0 ? tCustomer("ui.recommendations.photosSelected", { count: images.length, suffix: images.length === 1 ? "" : "s" }) : tCustomer("ui.recommendations.uploadHint")}</p>
            {photoError && <p role="alert" className="text-xs text-destructive">{photoError}</p>}
          </div>

          <div className="space-y-2"><p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">{tCustomer("ui.recommendations.contact")}</p><div className="grid gap-2 sm:grid-cols-3"><input aria-label={tCustomer("ui.recommendations.phone")} value={form.phone} onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))} placeholder={tCustomer("ui.recommendations.phone")} className="rounded-xl border border-border bg-background px-3 py-2.5 text-sm" /><input aria-label={tCustomer("ui.recommendations.email")} value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} placeholder={tCustomer("ui.recommendations.email")} type="email" className="rounded-xl border border-border bg-background px-3 py-2.5 text-sm" /><input aria-label={tCustomer("ui.recommendations.website")} value={form.website} onChange={(e) => setForm((f) => ({ ...f, website: e.target.value }))} placeholder={tCustomer("ui.recommendations.website")} type="url" className="rounded-xl border border-border bg-background px-3 py-2.5 text-sm" /></div></div>

          <label className="flex items-start gap-2 text-xs text-muted-foreground"><input aria-label={tCustomer("ui.recommendations.imagePermission")} type="checkbox" checked={form.imageAttested} onChange={(e) => setForm((f) => ({ ...f, imageAttested: e.target.checked }))} className="mt-0.5" /><span>{tCustomer("ui.recommendations.imagePermission")}</span></label>

          {error && <p role="alert" aria-live="assertive" className="text-xs text-red-500">{error}</p>}

          <div className="flex gap-2">
            <Button type="submit" disabled={submitting || editingLoading || categories.length === 0} className="flex-1">
              {submitting ? tCustomer("ui.states.submitting") : tCustomer("ui.recommendations.submit")}
            </Button>
            <Button type="button" variant="outline" onClick={() => setShowForm(false)}>{tCustomer("ui.actions.cancel")}</Button>
          </div>
        </form>
      )}

      {pending.length > 0 && (
        <CustomerPanel className="mb-6 overflow-hidden !p-0 sm:!p-0">
          <div className="px-5 py-4 border-b border-border flex items-center gap-2">
            <Clock size={14} aria-hidden="true" className="text-accent" />
            <h2 className="font-bold text-foreground text-sm">{tCustomer("ui.recommendations.pendingReview", { count: pending.length })}</h2>
          </div>
          <div className="divide-y divide-border">
            {pending.map((r) => (
              <div key={r.id} className="px-5 py-3.5 flex items-center justify-between gap-3">
                <div>
                  <Link href={`/customer/recommendations/${r.id}`} className="text-sm font-semibold text-foreground hover:text-primary hover:underline">{r.name}</Link>
                  <p className="text-xs text-muted-foreground">{r.category} · {r.state || "—"}</p>
                  <p className="mt-1 text-xs text-muted-foreground">{tCustomer(`ui.recommendations.status.${r.status}`)}</p>
                  {r.status === "pending" && <p className="mt-1 text-xs text-muted-foreground">{tCustomer("ui.recommendations.notEditable")}</p>}
                  {r.status === "changes_requested" && <button type="button" onClick={() => void openEditor(r.id)} className="mt-1 text-xs font-semibold text-primary hover:underline">{tCustomer("ui.recommendations.updateDetails")}</button>}
                  {r.author && <div className="mt-1 flex items-center gap-2"><Link href={`/customer/profile/${r.author.id}`} className="text-xs font-semibold text-primary hover:underline">{tCustomer("ui.recommendations.viewContributor")}</Link><VerifiedContributorBadge verified={r.author.isVerifiedContributor} /></div>}
                </div>
                <StatusBadge status={r.status} />
              </div>
            ))}
          </div>
        </CustomerPanel>
      )}

      <CustomerPanel className="overflow-hidden !p-0 sm:!p-0">
        <div className="px-5 py-4 border-b border-border">
          <h2 className="font-bold text-foreground text-sm">{tCustomer("ui.recommendations.myRecommendations")}</h2>
        </div>
        {loading || list.error ? null : visibleRecs.length === 0 ? (
          <div className="px-5 py-8 text-center">
            <Star size={32} aria-hidden="true" className="text-muted-foreground mx-auto mb-3 opacity-40" />
            <p className="text-sm text-muted-foreground">{tCustomer("ui.recommendations.noneYet")}</p>
            <button onClick={() => { if (gate(CUSTOMER_CAPABILITY.RECOMMENDATION_SUBMIT, "/customer/recommendations")) setShowForm(true); }} className="mt-3 text-sm font-semibold text-primary">
              {tCustomer("ui.recommendations.makeFirst")}
            </button>
          </div>
        ) : reviewed.length === 0 ? (
          <div className="px-5 py-5 text-center text-sm text-muted-foreground">{tCustomer("ui.recommendations.noneReviewed")}</div>
        ) : (
          <div className="divide-y divide-border">
            {reviewed.map((r) => (
              <div key={r.id} className="px-5 py-3.5 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  {r.status === "approved" || r.status === "converted" ? (
                    <CheckCircle2 size={16} aria-hidden="true" className="text-primary shrink-0" />
                  ) : (
                    <XCircle size={16} aria-hidden="true" className="text-destructive shrink-0" />
                  )}
                  <div>
                    <Link href={`/customer/recommendations/${r.id}`} className="text-sm font-semibold text-foreground hover:text-primary hover:underline">{r.name}</Link>
                    <p className="text-xs text-muted-foreground">{r.category} · {r.state || "—"}</p>
                    <p className="mt-1 text-xs text-muted-foreground">{tCustomer(`ui.recommendations.status.${r.status}`)}</p>
                    {r.author && <div className="mt-1 flex items-center gap-2"><Link href={`/customer/profile/${r.author.id}`} className="text-xs font-semibold text-primary hover:underline">{tCustomer("ui.recommendations.viewContributor")}</Link><VerifiedContributorBadge verified={r.author.isVerifiedContributor} /></div>}
                  </div>
                </div>
                <StatusBadge status={r.status} />
              </div>
            ))}
          </div>
        )}
      </CustomerPanel>
      {!loading && !list.error && <Pagination ariaLabel={tCustomer("ui.recommendations.myRecommendations")} currentPage={page} onPageChange={setPage} pageSize={25} totalItems={list.total} totalPages={list.pages} />}
      </CustomerPageShell>
    </>
  );
}
