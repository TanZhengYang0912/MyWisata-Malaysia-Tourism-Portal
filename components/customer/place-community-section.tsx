"use client";

import { ArrowDownUp, MapPin, PenLine, Send, Shield, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useRouter } from "next/navigation";
import { useAuth } from "@/components/providers/auth";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/components/utils";
import { Pagination } from "@/components/shared/pagination";
import { CustomerSectionHeader } from "@/components/customer/customer-page-shell";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { FeedbackCollection, type FeedbackTipItem } from "@/components/customer/feedback/feedback-collection";
import type { PlaceComment, PlaceCommentsPage } from "@/backend/core/types";

const PAGE_SIZE = 6;

function formatRelativeTime(
  dateString: string,
  t: (key: string, options?: Record<string, unknown>) => string,
): string {
  const now = Date.now();
  const then = new Date(dateString).getTime();
  const diffSec = Math.floor((now - then) / 1000);

  if (diffSec < 60) return t("ui.place.localNotes.justNow");
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return t("ui.place.localNotes.minutesAgo", { count: diffMin });
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return t("ui.place.localNotes.hoursAgo", { count: diffHours });
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 30) return t("ui.place.localNotes.daysAgo", { count: diffDays });
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date(dateString));
}

/** Delete asks once in place before calling `onDelete`; Cancel only closes the question. */
export function DeleteNoteAction({ onDelete }: { onDelete: () => void }) {
  const { t } = useTranslation("customer");
  const [isConfirming, setIsConfirming] = useState(false);
  if (!isConfirming) {
    return (
      <Button type="button" variant="danger" size="sm" onClick={() => setIsConfirming(true)}>
        <Trash2 size={13} aria-hidden="true" /> {t("ui.place.localNotes.delete")}
      </Button>
    );
  }
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      <p className="text-sm font-semibold text-foreground">{t("ui.place.localNotes.deleteConfirm")}</p>
      <Button type="button" variant="outline" size="sm" onClick={() => setIsConfirming(false)}>{t("ui.actions.cancel")}</Button>
      <Button type="button" variant="destructive" size="sm" onClick={() => { setIsConfirming(false); onDelete(); }}>{t("ui.place.localNotes.deleteNote")}</Button>
    </div>
  );
}

export function PlaceCommunitySection({ placeId }: { placeId: string }) {
  const { t, i18n } = useTranslation("customer");
  const { currentUser } = useAuth();
  const router = useRouter();
  const [comments, setComments] = useState<PlaceComment[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [body, setBody] = useState("");
  const [isAnonymous, setIsAnonymous] = useState(false);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [isComposerExpanded, setIsComposerExpanded] = useState(false);
  const [sortOrder, setSortOrder] = useState<"newest" | "oldest">("newest");
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Each page replaces the list; the API returns the exact total for the pager.
  async function loadComments(targetPage: number, targetSort = sortOrder) {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(`/api/places/${placeId}/comments?page=${targetPage}&pageSize=${PAGE_SIZE}&sort=${targetSort}`, { cache: "no-store" });
      const payload = await response.json() as { data?: PlaceCommentsPage; error?: { message?: string } };
      if (!response.ok || !payload.data) throw new Error(payload.error?.message ?? "Could not load local notes");
      setComments(payload.data.items);
      setTotal(payload.data.total);
      setPage(targetPage);
    } catch {
      setError(t("ui.place.localNotes.loadError"));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    // Defer the request so this effect subscribes to a new place rather than
    // synchronously driving a render during React's effect flush.
    void Promise.resolve().then(() => loadComments(1, "newest"));
  // Loading needs to restart only when the displayed place changes.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [placeId]);

  async function submitNote(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!currentUser) {
      router.push("/login");
      return;
    }
    if (body.trim().length < 8) {
      setValidationError(t("ui.place.localNotes.required"));
      return;
    }
    setSending(true);
    setError(null);
    setValidationError(null);
    try {
      const response = await fetch(`/api/places/${placeId}/comments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body, isAnonymous }),
      });
      const payload = await response.json() as { data?: PlaceComment; error?: { message?: string } };
      if (!response.ok || !payload.data) throw new Error(payload.error?.message ?? "Could not publish local note");
      setTotal((previous) => previous + 1);
      setBody("");
      setIsComposerExpanded(false);
      await loadComments(1, sortOrder);
    } catch {
      setError(t("ui.place.localNotes.publishError"));
    } finally {
      setSending(false);
    }
  }

  async function deleteNote(commentId: string) {
    setError(null);
    try {
      const response = await fetch(`/api/places/${placeId}/comments`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ commentId }),
      });
      if (!response.ok) throw new Error("Could not delete local note");
      // Refetch so the page fills up again; step back when its last note was removed.
      await loadComments(comments.length === 1 && page > 1 ? page - 1 : page, sortOrder);
    } catch {
      setError(t("ui.place.localNotes.deleteError"));
    }
  }

  function toggleComposer() {
    const next = !isComposerExpanded;
    setIsComposerExpanded(next);
    if (next) window.requestAnimationFrame(() => textareaRef.current?.focus());
  }

  const tipPresentation = (comment: PlaceComment): FeedbackTipItem => {
    const displayName = comment.isAnonymous ? t("ui.place.localNotes.anonymousVisitor") : comment.authorName;
    const fullDateTime = new Date(comment.createdAt).toLocaleString(i18n.language, { dateStyle: "medium", timeStyle: "short" });
    return {
      id: comment.id,
      anchorId: `local-note-${comment.id}`,
      author: displayName,
      date: <time dateTime={comment.createdAt} title={fullDateTime} className="text-sm text-muted-foreground">{formatRelativeTime(comment.createdAt, t)}</time>,
      preview: comment.body,
      content: comment.body,
      avatar: comment.isAnonymous ? (
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground ring-1 ring-border"><Shield size={18} aria-hidden="true" /></div>
      ) : (
        <Avatar className="h-10 w-10 shrink-0 ring-1 ring-border">
          {comment.authorAvatarUrl ? <AvatarImage src={comment.authorAvatarUrl} alt={displayName} /> : null}
          <AvatarFallback className="bg-primary/10 text-xs font-bold text-primary">{comment.authorInitial}</AvatarFallback>
        </Avatar>
      ),
      metadata: (
        <>
          {comment.isAnonymous && <span className="rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">{t("ui.place.localNotes.anonymousBadge")}</span>}
          {comment.authorCity && !comment.isAnonymous && <span className="inline-flex items-center gap-1 rounded-md bg-primary/5 px-2 py-0.5 text-[11px] font-medium text-primary"><MapPin size={10} aria-hidden="true" />{t("ui.place.localNotes.fromCity", { city: comment.authorCity })}</span>}
        </>
      ),
      actions: comment.canDelete ? <DeleteNoteAction onDelete={() => void deleteNote(comment.id)} /> : undefined,
    };
  };

  return (
    <section className="rounded-2xl border border-border bg-card p-4 shadow-sm sm:p-6" aria-labelledby="local-notes-heading">
      <CustomerSectionHeader
        id="local-notes-heading"
        title={t("ui.place.localNotes.title")}
        className="flex-nowrap items-center pb-3.5 max-sm:pb-2.5"
        action={
          <>
            {total >= 2 && (
              <Select value={sortOrder} onValueChange={(value) => {
                const nextSort = value as "newest" | "oldest";
                setSortOrder(nextSort);
                void loadComments(1, nextSort);
              }}>
                {/* Below sm both actions are round icon buttons (D11); the label stays for screen readers. */}
                <SelectTrigger aria-label={t("ui.place.localNotes.sortBy")} className={cn(buttonVariants({ variant: "outline" }), "w-auto max-sm:size-11 max-sm:px-0 max-sm:data-[size=default]:h-11 max-sm:justify-center max-sm:rounded-full max-sm:shadow-none max-sm:[&>svg:last-child]:hidden")}>
                  <ArrowDownUp size={14} className="text-current" aria-hidden="true" />
                  <span className="max-sm:sr-only"><SelectValue /></span>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="newest">{t("ui.place.localNotes.newest")}</SelectItem>
                  <SelectItem value="oldest">{t("ui.place.localNotes.oldest")}</SelectItem>
                </SelectContent>
              </Select>
            )}
            <Button
              type="button"
              variant="outline"
              aria-expanded={isComposerExpanded}
              aria-controls="local-note-form"
              onClick={toggleComposer}
              className="max-sm:size-11 max-sm:rounded-full max-sm:px-0 max-sm:shadow-none"
            >
              <PenLine size={14} aria-hidden="true" />
              <span className="max-sm:sr-only">{t("ui.place.localNotes.shareTip")}</span>
            </Button>
          </>
        }
      />

      {isComposerExpanded && (
        <form id="local-note-form" onSubmit={submitNote} className="rounded-2xl border border-border bg-secondary/25 p-3 sm:p-4">
          <label htmlFor="local-note" className="sr-only">{t("ui.place.localNotes.shareTip")}</label>
          <textarea
            ref={textareaRef}
            id="local-note"
            value={body}
            onChange={(event) => {
              setBody(event.target.value);
              if (validationError) setValidationError(null);
            }}
            minLength={8}
            maxLength={600}
            aria-invalid={Boolean(validationError)}
            aria-describedby={validationError ? "local-note-error" : undefined}
            placeholder={t("ui.place.localNotes.placeholder")}
            className="mt-2 min-h-20 w-full resize-y rounded-xl border border-border bg-background px-3 py-2.5 text-sm text-foreground outline-none transition placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-primary/40 sm:min-h-24"
          />
          {validationError && <p id="local-note-error" className="mt-2 text-xs font-semibold text-destructive">{validationError}</p>}

          <div className="mt-2 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-muted-foreground">{t("ui.place.localNotes.guidance")}</p>
            <span className={`text-xs ${body.length > 0 && body.length < 8 ? "font-semibold text-amber-600 dark:text-amber-300" : "text-muted-foreground"}`}>
              {body.length > 0 && body.length < 8
                ? t("ui.place.localNotes.minCharWarning", { current: body.length })
                : t("ui.place.localNotes.charCount", { current: body.length, max: 600 })}
            </span>
          </div>

          {currentUser && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-border/60 pt-3">
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-2 text-xs font-medium text-foreground">
                  {isAnonymous ? (
                    <div className="flex h-6 w-6 items-center justify-center rounded-full bg-muted text-muted-foreground ring-1 ring-border">
                      <Shield size={13} aria-hidden="true" />
                    </div>
                  ) : (
                    <Avatar className="h-6 w-6 ring-1 ring-border">
                      <AvatarFallback className="bg-primary/10 text-[10px] font-bold text-primary">
                        {currentUser.avatarInitial}
                      </AvatarFallback>
                    </Avatar>
                  )}
                  <span>
                    {isAnonymous
                      ? t("ui.place.localNotes.postingAsAnonymous")
                      : t("ui.place.localNotes.postingAs", { name: currentUser.name })}
                  </span>
                </div>

                <label className="flex cursor-pointer select-none items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 py-1 text-xs font-medium text-foreground transition hover:bg-secondary">
                  <input
                    type="checkbox"
                    checked={isAnonymous}
                    onChange={(event) => setIsAnonymous(event.target.checked)}
                    className="h-3.5 w-3.5 rounded border-border text-primary focus:ring-primary/40"
                  />
                  <span>{t("ui.place.localNotes.postAnonymously")}</span>
                </label>
              </div>

              <Button
                type="submit"
                size="sm"
                disabled={sending || (body.trim().length > 0 && body.trim().length < 8)}
                className="px-4 font-bold"
              >
                <Send size={14} aria-hidden="true" /> {t("ui.place.localNotes.publish")}
              </Button>
            </div>
          )}

          {!currentUser && (
            <div className="mt-3 flex items-center justify-end border-t border-border/60 pt-3">
              <Button type="submit" size="sm" className="px-4 font-bold" formNoValidate>
                <Send size={14} aria-hidden="true" /> {t("ui.place.localNotes.signInToShare")}
              </Button>
            </div>
          )}
        </form>
      )}

      {error && <p role="alert" className="mt-6 text-sm font-semibold text-destructive">{error}</p>}

      <div className="mt-6 grid gap-4 md:grid-cols-2" aria-live="polite" aria-busy={loading}>
        {loading && comments.length === 0 ? (
          <p className="text-sm text-muted-foreground md:col-span-2">{t("ui.place.localNotes.loading")}</p>
        ) : (
          <div className="md:col-span-2">
            <FeedbackCollection
              mode="tips"
              items={comments.map(tipPresentation)}
              emptyState={<p className="rounded-xl border border-dashed border-border px-4 py-6 text-sm text-muted-foreground">{t("ui.place.localNotes.empty")}</p>}
            />
          </div>
        )}
      </div>

      <Pagination
        currentPage={page}
        totalPages={Math.ceil(total / PAGE_SIZE)}
        totalItems={total}
        pageSize={PAGE_SIZE}
        onPageChange={(nextPage) => void loadComments(nextPage, sortOrder)}
        ariaLabel={t("ui.place.localNotes.pages")}
        disabled={loading}
        className="mt-6"
      />
    </section>
  );
}
