"use client";

import { useTranslation } from "react-i18next";
import { useEffect, useMemo, useRef, useState, type SyntheticEvent } from "react";
import Link from "next/link";
import { ArrowLeft, Bell, BellOff, Check, CheckCheck, FileText, Flag, Languages, MessageCircle, Mic, MicOff, Paperclip, Plus, Receipt, Reply, Send, Tag, X } from "lucide-react";
import { formatChatTimestamp, truncateChatMessage } from "@/lib/customer/chat-view";
import { CHAT_ATTACHMENT_MAX_SIZE, CHAT_ATTACHMENT_TYPES } from "@/lib/chat/attachment";
import { formatMYR } from "@/lib/i18n/format";
import { DEFAULT_LOCALE, isAppLocale } from "@/lib/i18n/locale";
import type { ChatMessage, ChatMessageContext } from "@/backend/core/types";
import type { PendingChatContext } from "@/components/providers/support-chat";
import AiWritingAssistant from "@/components/vendor/ai-writing-assistant";
import { useSpeechInput, resolveRecognitionLang, type SpeechInputErrorKind } from "@/hooks/use-speech-input";

// CLAUDE-CAMPAIGN-CLEARING-TRANSLATE.md Feature 3 — matches lib/chatbot/language.ts's
// vocabulary (kept as a literal union here, not imported, to avoid pulling a
// chatbot-module type into this file for one string type).
type TranslateTarget = "en" | "bm" | "zh";

interface TranslationState {
  text: string;
  loading: boolean;
  error: "generic" | "privacy" | null;
}

// CLAUDE-VOICE-INPUT.md Part 3. Same friendly copy as the chatbot widget's
// mic button (components/shared/chatbot-widget.tsx) — kept as a small local
// const rather than a shared export, since it's just four short strings.
const SPEECH_ERROR_KEY: Record<SpeechInputErrorKind, string> = {
  "permission-denied": "ui.support.voice.errors.permissionDenied",
  "no-speech": "ui.support.voice.errors.noSpeech",
  network: "ui.support.voice.errors.network",
  unknown: "ui.support.voice.errors.unknown",
};

const ORDER_STATUS_KEY: Readonly<Record<string, string>> = {
  draft: "statuses.draft",
  pending_payment: "statuses.pendingPayment",
  paid: "statuses.paid",
  completed: "statuses.completed",
  cancelled: "statuses.cancelled",
  refunded: "statuses.refunded",
};

const MAX_CHAT_TEXTAREA_HEIGHT = 120;

export function fitChatTextarea(textarea: Pick<HTMLTextAreaElement, "scrollHeight" | "style">) {
  textarea.style.height = "auto";
  textarea.style.height = String(Math.min(textarea.scrollHeight, MAX_CHAT_TEXTAREA_HEIGHT)) + "px";
}

const IMAGE_EXTENSIONS = new Set(["jpg", "jpeg", "png", "webp"]);
const REPORT_REASONS = [
  "scam",
  "abuse",
  "spam",
  "other",
] as const;

interface ChatThreadPanelProps {
  threadId: string;
  messages: ChatMessage[];
  currentUserId: string;
  /** Role of the current viewer — when set (e.g. "vendor" for team inboxes), messages with a matching `senderRole` render as outgoing even if sent by another team member. */
  viewerRole?: "customer" | "vendor";
  /** Who the viewer is talking to — a vendor/outlet for a customer, a traveller for a vendor. */
  counterpart: { name: string; subtitle?: string; badge?: string; online?: boolean };
  /** Persists the message (RLS insert for customers, service-role API for vendors). `contextProductId` is passed on the first message of a product enquiry. */
  onSend?: (text: string, replyToId?: string, contextProductId?: string) => Promise<ChatMessage>;
  onMessageSent?: (message: ChatMessage) => void;
  /** The product the customer opened this chat to ask about — shows a dismissible "you're inquiring about this" banner above the composer until the next message is sent. */
  pendingContext?: PendingChatContext | null;
  onDismissContext?: () => void;
  /** Vendor inbox only — opens the "attach an order" picker (renders a Receipt button in the composer row). */
  onAttachOrder?: () => void;
  /** Shows a persistent "reported — under review" line under the header (reporter + admin only, never the reported party). */
  underReview?: boolean;
  /** Present only where chat is its own route (customer); vendor's inbox is a single page, no back link. */
  backHref?: string;
  /** Ids of my messages the counterpart has already read — renders the blue ✓✓ receipt. */
  readByOthers?: Set<string>;
  /** Ids of my messages the counterpart's client has received — renders the grey ✓✓ receipt. */
  deliveredByOthers?: Set<string>;
  aiReply?: { draft: string | null; busy: boolean; error: string | null; onGenerate: () => void; onApply: () => void; onDiscard: () => void };
  /** Admin moderation view: hides the composer and report action. */
  readOnly?: boolean;
  /** CLAUDE-SUPPORT-MUTE-REPORT.md Feature 2 — current user's own mute state for this thread. Omit both to hide the toggle entirely (e.g. readOnly admin view). */
  isMuted?: boolean;
  onToggleMute?: () => void;
}

export function ChatThreadPanel({
  threadId,
  messages,
  currentUserId,
  viewerRole,
  counterpart,
  onSend,
  onMessageSent,
  pendingContext,
  onDismissContext,
  onAttachOrder,
  underReview,
  backHref,
  readByOthers,
  deliveredByOthers,
  aiReply,
  readOnly = false,
  isMuted,
  onToggleMute,
}: ChatThreadPanelProps) {
  const { t, i18n } = useTranslation("customer");
  const locale = isAppLocale(i18n?.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE;
  const productContext = pendingContext?.type === "product" ? pendingContext : null;
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [signedUrls, setSignedUrls] = useState<Record<string, string>>({});
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState<(typeof REPORT_REASONS)[number]>(REPORT_REASONS[0]);
  const [reportDetails, setReportDetails] = useState("");
  const [reportState, setReportState] = useState<"idle" | "sending" | "sent">("idle");
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [pendingPreviewUrl, setPendingPreviewUrl] = useState<string | null>(null);
  const [replyingTo, setReplyingTo] = useState<ChatMessage | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const messageInputRef = useRef<HTMLTextAreaElement>(null);
  const reportRef = useRef<HTMLDivElement>(null);
  const composerActionsRef = useRef<HTMLDetailsElement>(null);

  // Feature 3: per-message translation cache (client-side, this session
  // only — the server already caches by messageId+targetLang, so a remount
  // just re-fetches once from that cache, no LLM call). One shared target
  // language per viewer: the language they chose for the site.
  const [translations, setTranslations] = useState<Record<string, TranslationState>>({});
  const [showTranslated, setShowTranslated] = useState<Record<string, boolean>>({});
  const targetLang = useMemo<TranslateTarget>(() => {
    if (locale === "ms") return "bm";
    return locale === "zh-CN" ? "zh" : "en";
  }, [locale]);

  // CLAUDE-VOICE-INPUT.md Part 3: same shared hook as the chatbot widget
  // (Part 2), reusing the browser-locale signal Feature 3 already computes
  // above — no separate language detection. onTranscriptChange populates
  // the composer directly (the idiomatic non-effect pattern — see the
  // hook's own doc comment), never auto-sends.
  const speech = useSpeechInput({ lang: resolveRecognitionLang(targetLang), onTranscriptChange: setText });

  useEffect(() => {
    const textarea = messageInputRef.current;
    if (textarea) fitChatTextarea(textarea);
  }, [text]);

  async function toggleTranslate(message: ChatMessage) {
    if (showTranslated[message.id]) {
      setShowTranslated((s) => ({ ...s, [message.id]: false }));
      return;
    }
    if (translations[message.id]?.text) {
      setShowTranslated((s) => ({ ...s, [message.id]: true }));
      return;
    }
    setTranslations((t) => ({ ...t, [message.id]: { text: "", loading: true, error: null } }));
    try {
      const response = await fetch("/api/chat/translate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messageId: message.id, targetLang }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.data) {
        const error = payload.error?.code === "TRANSLATION_PRIVACY_BLOCKED" ? "privacy" : "generic";
        setTranslations((t) => ({ ...t, [message.id]: { text: "", loading: false, error } }));
        return;
      }
      setTranslations((t) => ({ ...t, [message.id]: { text: payload.data.translatedText, loading: false, error: null } }));
      setShowTranslated((s) => ({ ...s, [message.id]: true }));
    } catch {
      setTranslations((t) => ({ ...t, [message.id]: { text: "", loading: false, error: "generic" } }));
    }
  }

  const messagesById = useMemo(() => new Map(messages.map((m) => [m.id, m])), [messages]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length]);

  /** A photo gets its height only once loaded, which would push the newest message out of view. */
  function keepNewestInView(event: SyntheticEvent<HTMLImageElement>) {
    const list = endRef.current?.parentElement;
    if (list && list.scrollHeight - list.scrollTop - list.clientHeight <= event.currentTarget.offsetHeight + 160) {
      endRef.current?.scrollIntoView({ block: "end" });
    }
  }

  useEffect(() => {
    if (!pendingFile) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setPendingPreviewUrl(null);
      return;
    }
    const extension = pendingFile.name.split(".").pop()?.toLowerCase() ?? "";
    if (!IMAGE_EXTENSIONS.has(extension)) {
      setPendingPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(pendingFile);
    setPendingPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [pendingFile]);

  useEffect(() => {
    const missing = messages.filter((m) => m.attachmentUrl && !signedUrls[m.id]);
    if (missing.length === 0) return;
    let cancelled = false;
    Promise.all(missing.map(async (m) => {
      const response = await fetch(`/api/chat/${threadId}/attachments?path=${encodeURIComponent(m.attachmentUrl!)}`);
      const payload = await response.json().catch(() => ({}));
      return response.ok ? [m.id, payload.data?.signedUrl as string] as const : null;
    })).then((results) => {
      if (cancelled) return;
      const resolved = results.filter((r): r is readonly [string, string] => r !== null && !!r[1]);
      if (resolved.length === 0) return;
      setSignedUrls((previous) => ({ ...previous, ...Object.fromEntries(resolved) }));
    });
    return () => {
      cancelled = true;
    };
  }, [messages, signedUrls, threadId]);

  async function send() {
    if (sending || uploading) return;
    const messageText = text.trim();

    if (pendingFile) {
      await sendAttachment(pendingFile, messageText);
      return;
    }

    if (!messageText || !onSend) return;
    setSending(true);
    setError(null);
    try {
      const message = await onSend(messageText, replyingTo?.id, productContext?.productId);
      setText("");
      setReplyingTo(null);
      onMessageSent?.(message);
    } catch {
      setError(t("strictMigration.chat.sendFailedRetry"));
    } finally {
      setSending(false);
    }
  }

  async function sendAttachment(file: File, caption: string) {
    setUploading(true);
    setError(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      if (caption) formData.append("caption", caption);
      if (replyingTo) formData.append("replyToId", replyingTo.id);
      const response = await fetch(`/api/chat/${threadId}/attachments`, { method: "POST", body: formData });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        // 400/413/422 mean the file itself is refused: sending it again can never work.
        setError(t([400, 413, 422].includes(response.status) ? "strictMigration.chat.attachmentRefused" : "strictMigration.chat.attachmentFailed"));
        return;
      }
      const { signedUrl, ...message } = payload.data as ChatMessage & { signedUrl: string | null };
      if (signedUrl) setSignedUrls((previous) => ({ ...previous, [message.id]: signedUrl }));
      onMessageSent?.(message);
      setText("");
      setPendingFile(null);
      setReplyingTo(null);
    } catch {
      setError(t("strictMigration.chat.attachmentFailed"));
    } finally {
      setUploading(false);
    }
  }

  async function handleReport() {
    if (reportState === "sending") return;
    setReportState("sending");
    try {
      const response = await fetch(`/api/chat/${threadId}/report`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: reportReason, details: reportDetails }),
      });
      if (!response.ok) throw new Error(t("strictMigration.chat.reportFailed"));
      setReportState("sent");
    } catch {
      setReportState("idle");
      setError(t("strictMigration.chat.reportFailed"));
    }
  }

  // The report box lies over the conversation: a click outside or Escape puts it away.
  useEffect(() => {
    if (!reportOpen) return;
    const close = (event: MouseEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent ? event.key === "Escape" : !reportRef.current?.contains(event.target as Node)) setReportOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [reportOpen]);

  function closeComposerActions() {
    if (composerActionsRef.current) composerActionsRef.current.open = false;
  }

  function handleFileSelected(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || uploading) return;
    if (!CHAT_ATTACHMENT_TYPES.has(file.type) || file.size > CHAT_ATTACHMENT_MAX_SIZE) {
      setError(t("strictMigration.chat.attachmentRefused"));
      return;
    }
    setError(null);
    setPendingFile(file);
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void send();
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void send();
    }
  }

  const counterpartInitial = counterpart.name.trim().slice(0, 1).toUpperCase() || "?";
  const hasComposerContent = Boolean(text.trim() || pendingFile);
  const showSpeechAction = speech.isSupported && (speech.isListening || !hasComposerContent);
  const speechActionVisibility = showSpeechAction ? "flex" : "hidden md:flex";
  const sendActionVisibility = showSpeechAction ? "hidden md:flex" : "flex";
  const isOwnMessage = (message: ChatMessage) =>
    viewerRole ? message.senderRole === viewerRole : message.senderId === currentUserId;
  // The card stores the shop's own link; a customer opens the same order on their side.
  const contextHref = (context: ChatMessageContext) =>
    context.type === "order" && viewerRole !== "vendor" ? `/customer/orders/${context.id}` : context.href ?? "#";
  const contextLine = (context: ChatMessageContext) => context.order
    ? [
        t("ui.orders.itemCount", { count: context.order.items }),
        formatMYR(context.order.total, locale),
        ORDER_STATUS_KEY[context.order.status] ? t(ORDER_STATUS_KEY[context.order.status], { ns: "common" }) : "",
      ].filter(Boolean).join(" · ")
    : context.subtitle;
  const showAiDraftPanel = Boolean(aiReply && (aiReply.draft || aiReply.error));

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-card">
      {!readOnly && (
      <header className="shrink-0 border-b border-border bg-card px-5 py-3.5 sm:px-6">
        <div className="flex items-center gap-3">
          {backHref && (
            <Link
              href={backHref}
              className="flex h-8.5 w-8.5 shrink-0 items-center justify-center rounded-full border border-input bg-card text-muted-foreground transition-colors hover:border-foreground/25 hover:bg-muted hover:text-foreground dark:border-border dark:bg-secondary md:hidden"
              aria-label={t("actions.back", { ns: "common" })}
            >
              <ArrowLeft size={16} />
            </Link>
          )}
          <div className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary text-sm font-semibold text-primary-foreground">
            {counterpartInitial}
            {counterpart.online !== undefined && (
              <span
                className={`absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full border-2 border-card ${counterpart.online ? "bg-emerald-500" : "bg-slate-300 dark:bg-slate-600"}`}
              />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="truncate text-[15px] font-semibold tracking-[-0.01em] text-foreground">{counterpart.name}</h2>
              {isMuted && (
                <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold text-muted-foreground" title={t("strictMigration.chat.mutedTitle")}>
                  <BellOff size={10} /> {t("strictMigration.chat.muted")}
                </span>
              )}
              {counterpart.badge && (
                <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.1em] text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-200">
                  {counterpart.badge}
                </span>
              )}
            </div>
            {counterpart.online !== undefined ? (
              <p className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                <span>{t(counterpart.online ? "strictMigration.chat.online" : "strictMigration.chat.offline")}</span>
                {counterpart.subtitle && <span className="truncate">· {counterpart.subtitle}</span>}
              </p>
            ) : counterpart.subtitle && <p className="mt-0.5 truncate text-xs text-muted-foreground">{counterpart.subtitle}</p>}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {onToggleMute && (
              <button
                type="button"
                onClick={onToggleMute}
                className="flex h-8.5 w-8.5 shrink-0 cursor-pointer items-center justify-center rounded-full border border-input bg-card text-muted-foreground shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-colors hover:border-foreground/25 hover:bg-muted hover:text-foreground dark:border-border dark:bg-secondary dark:shadow-none"
                aria-label={t(isMuted ? "strictMigration.chat.unmuteConversation" : "strictMigration.chat.muteConversation")}
                title={t(isMuted ? "strictMigration.chat.unmute" : "strictMigration.chat.muteNotifications")}
              >
                {isMuted ? <BellOff size={15} /> : <Bell size={15} />}
              </button>
            )}
            <div ref={reportRef} className="relative">
              <button
                type="button"
                onClick={() => setReportOpen((open) => !open)}
                className="flex h-8.5 w-8.5 shrink-0 cursor-pointer items-center justify-center rounded-full border border-input bg-card text-muted-foreground shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-colors hover:border-destructive/40 hover:bg-destructive/5 hover:text-destructive dark:border-border dark:bg-secondary dark:shadow-none"
                aria-label={t("strictMigration.chat.reportConversation")}
              >
                <Flag size={15} />
              </button>
              {reportOpen && (
                <div className="absolute right-0 top-10 z-20 w-64 rounded-2xl border border-border bg-card p-4 shadow-lg">
                  {reportState === "sent" ? (
                    <p className="text-sm font-medium text-foreground">{t("ui.chat.reportSubmitted")}</p>
                  ) : (
                    <>
                      <p className="mb-2 text-sm font-semibold text-foreground">{t("ui.chat.reportConversation")}</p>
                      <select
                        value={reportReason}
                        onChange={(event) => setReportReason(event.target.value as (typeof REPORT_REASONS)[number])}
                        className="mb-2 w-full rounded-xl border border-input bg-card px-3 py-2 text-sm text-foreground outline-none focus:border-primary dark:border-border dark:bg-secondary"
                      >
                        {REPORT_REASONS.map((reason) => <option key={reason} value={reason}>{t(`strictMigration.chat.reportReasons.${reason}`)}</option>)}
                      </select>
                      <textarea
                        value={reportDetails}
                        onChange={(event) => setReportDetails(event.target.value)}
                        placeholder={t("strictMigration.chat.detailsOptional")}
                        rows={2}
                        className="mb-2 w-full resize-none rounded-xl border border-input bg-card px-3 py-2 text-sm text-foreground outline-none focus:border-primary dark:border-border dark:bg-secondary"
                      />
                      <button
                        type="button"
                        onClick={handleReport}
                        disabled={reportState === "sending"}
                        className="w-full cursor-pointer rounded-full bg-destructive px-3 py-2 text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
                      >
                        {reportState === "sending" ? t("ui.actions.submitting") : t("ui.actions.submit")}
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </header>
      )}

      {underReview && (
        <p className="flex shrink-0 items-center gap-2 border-b border-amber-200 bg-amber-50 px-5 py-2 text-xs text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200 sm:px-6">
          <Flag size={12} className="shrink-0" /> {t("ui.chat.underReview")}
        </p>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto bg-muted/75 px-5 py-5 dark:bg-background/60 sm:px-6">
        {messages.length === 0 ? (
          <div className="flex h-full min-h-64 flex-col items-center justify-center text-center">
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full border border-border bg-card text-primary">
              <MessageCircle size={20} />
            </div>
            <p className="text-sm font-semibold text-foreground">{t("ui.chat.startConversation")}</p>
            <p className="mt-1 max-w-xs text-xs leading-5 text-muted-foreground">
              {t("ui.chat.startConversationHint")}
            </p>
          </div>
        ) : (
          <div className="flex w-full flex-col gap-3.5">
            {messages.map((message) => {
              const isMine = isOwnMessage(message);
              const extension = message.attachmentUrl?.split(".").pop()?.toLowerCase() ?? "";
              const isImage = IMAGE_EXTENSIONS.has(extension);
              const attachmentSrc = message.attachmentUrl ? signedUrls[message.id] : undefined;
              const quoted = message.replyToId ? messagesById.get(message.replyToId) : undefined;
              const replyButton = !readOnly && (
                <button
                  type="button"
                  onClick={() => setReplyingTo(message)}
                  className="mb-5 flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground opacity-0 transition-[opacity,background-color,color] duration-150 hover:bg-card hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100 dark:hover:bg-secondary"
                  aria-label={t("strictMigration.chat.replyMessage")}
                >
                  <Reply size={14} />
                </button>
              );
              return (
                <div key={message.id} className={`group flex items-end gap-1.5 ${isMine ? "justify-end" : "justify-start"}`}>
                  {isMine && replyButton}
                  <div className={`max-w-[min(78%,540px)] ${isMine ? "items-end" : "items-start"} flex min-w-0 flex-col gap-1`}>
                    {message.replyToId && (
                      <div className="max-w-full truncate rounded-lg border-l-2 border-primary/40 bg-card/85 px-2.5 py-1 text-xs text-muted-foreground dark:bg-secondary">
                        {quoted ? truncateChatMessage(quoted.text || (quoted.attachmentUrl ? t("strictMigration.chat.attachment") : ""), 60) : t("strictMigration.chat.originalMessage")}
                      </div>
                    )}
                    {message.attachmentUrl && (
                      isImage ? (
                        attachmentSrc ? (
                          <a href={attachmentSrc} target="_blank" rel="noreferrer">
                            {/* eslint-disable-next-line @next/next/no-img-element -- signed URL, not an optimizable static asset */}
                            <img src={attachmentSrc} alt={t("strictMigration.chat.attachment")} onLoad={keepNewestInView} className="max-h-64 rounded-2xl border border-border object-cover" />
                          </a>
                        ) : (
                          <div className="flex h-32 w-48 items-center justify-center rounded-2xl border border-border bg-card text-xs text-muted-foreground">
                            {t("ui.states.loading")}
                          </div>
                        )
                      ) : (
                        <a
                          href={attachmentSrc ?? "#"}
                          target="_blank"
                          rel="noreferrer"
                          className={`flex items-center gap-2 rounded-2xl border border-border bg-card px-4 py-3 text-sm ${attachmentSrc ? "hover:bg-secondary" : "pointer-events-none opacity-60"}`}
                        >
                          <FileText size={16} className="text-primary" /> {t("strictMigration.chat.document")}
                        </a>
                      )
                    )}
                    {message.context ? (
                      <Link
                        href={contextHref(message.context)}
                        className="flex max-w-[280px] items-center gap-2.5 rounded-xl border border-border bg-card p-2 transition-colors hover:bg-secondary/60"
                      >
                        {message.context.imageUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element -- remote signed/CDN URL, not an optimizable static asset
                          <img src={message.context.imageUrl} alt="" className="h-11 w-11 shrink-0 rounded-lg object-cover" />
                        ) : (
                          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                            {message.context.type === "order" ? <Receipt size={16} /> : <Tag size={16} />}
                          </span>
                        )}
                        <span className="min-w-0 flex-1">
                          <span className="block break-words whitespace-normal text-xs font-semibold text-foreground">{message.context.title}</span>
                          {contextLine(message.context) && <span className="block break-words whitespace-normal text-[0.6875rem] text-muted-foreground">{contextLine(message.context)}</span>}
                          <span className="mt-0.5 block text-[0.625rem] font-semibold text-primary">{t("ui.chat.contextCard.view")}</span>
                        </span>
                      </Link>
                    ) : message.contextProductId && !message.text ? (
                      <Link
                        href={`/customer/products/${message.contextProductId}`}
                        className="inline-flex items-center gap-1.5 rounded-full border border-primary/25 bg-card px-3 py-1.5 text-xs font-semibold text-primary transition-colors hover:bg-primary/5"
                      >
                        <Tag size={12} /> {t("ui.chat.contextCard.view")}
                      </Link>
                    ) : null}
                    {message.text && (
                      <div
                        className={`max-w-full whitespace-pre-line rounded-2xl px-4 py-2.5 text-[14px] leading-[1.55] [overflow-wrap:anywhere] ${
                          isMine
                            ? "rounded-br-[6px] bg-primary text-primary-foreground shadow-[0_1px_2px_rgba(15,23,42,0.08)] dark:shadow-none"
                            : "rounded-bl-[6px] border border-border bg-card text-foreground shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:shadow-none"
                        }`}
                      >
                        {showTranslated[message.id] && translations[message.id]?.text ? translations[message.id].text : message.text}
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 px-1 text-[11px] text-muted-foreground">
                      <span className="tabular-nums">{formatChatTimestamp(message.sentAt, locale)}</span>
                      {isMine ? (
                        readByOthers?.has(message.id) ? (
                          <CheckCheck size={13} className="text-primary" aria-label={t("strictMigration.chat.read")} />
                        ) : deliveredByOthers?.has(message.id) ? (
                          <CheckCheck size={13} aria-label={t("strictMigration.chat.delivered")} />
                        ) : (
                          <Check size={13} aria-label={t("strictMigration.chat.sent")} />
                        )
                      ) : message.text ? (
                        <>
                          <span aria-hidden="true" className="text-border">·</span>
                          {translations[message.id]?.loading ? (
                            <span>{t("ui.chat.translate.working")}</span>
                          ) : translations[message.id]?.error ? (
                            <span className="text-destructive">
                              {translations[message.id].error === "privacy" ? t("ui.chat.translate.privacyBlocked") : t("ui.chat.translate.failed")}
                              {translations[message.id].error !== "privacy" && (
                                <button type="button" onClick={() => toggleTranslate(message)} className="ml-1.5 cursor-pointer font-semibold underline">
                                  {t("ui.chat.translate.retry")}
                                </button>
                              )}
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => toggleTranslate(message)}
                              className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-muted-foreground/85 transition-colors hover:text-foreground"
                            >
                              <Languages size={11} />
                              {showTranslated[message.id] ? t("ui.chat.translate.showOriginal") : t("ui.chat.translate.action")}
                            </button>
                          )}
                        </>
                      ) : null}
                    </div>
                  </div>
                  {!isMine && replyButton}
                </div>
              );
            })}
            <div ref={endRef} />
          </div>
        )}
      </div>

      {!readOnly && (
        <div className="shrink-0 border-t border-border bg-card px-4 py-3 sm:px-6 sm:py-3.5">
          {error && <p className="mb-2 text-xs text-destructive">{error}</p>}
          {speech.error && <p className="mb-2 text-xs text-destructive">{t(SPEECH_ERROR_KEY[speech.error])}</p>}
          {productContext && (
            <div className="mb-2.5 flex items-center gap-3 rounded-xl border border-border bg-muted/70 px-3 py-2">
              {productContext.imageUrl ? (
                // eslint-disable-next-line @next/next/no-img-element -- remote URL, not an optimizable static asset
                <img src={productContext.imageUrl} alt="" className="h-10 w-10 shrink-0 rounded-lg object-cover" />
              ) : (
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-card text-muted-foreground"><Tag size={15} /></span>
              )}
              <div className="min-w-0 flex-1">
                <p className="text-[0.6875rem] font-semibold text-muted-foreground">{t("ui.chat.inquiryBanner.title")}</p>
                <p className="break-words whitespace-normal text-xs font-semibold text-foreground">{productContext.title}</p>
                {productContext.subtitle && <p className="break-words whitespace-normal text-[0.6875rem] text-muted-foreground">{productContext.subtitle}</p>}
              </div>
              {onDismissContext && (
                <button type="button" onClick={onDismissContext} className="shrink-0 cursor-pointer text-muted-foreground hover:text-foreground" aria-label={t("ui.chat.inquiryBanner.dismiss")}>
                  <X size={15} />
                </button>
              )}
            </div>
          )}
          {replyingTo && (
            <div className="mb-2.5 flex items-center justify-between gap-2 rounded-xl border border-border bg-muted/70 px-3 py-2 text-xs">
              <div className="min-w-0">
                <p className="font-semibold text-foreground">
                  {t("strictMigration.chat.replyingTo", { name: isOwnMessage(replyingTo) ? t("strictMigration.chat.yourself") : counterpart.name })}
                </p>
                <p className="truncate text-muted-foreground">
                  {truncateChatMessage(replyingTo.text || (replyingTo.attachmentUrl ? t("strictMigration.chat.attachment") : ""), 80)}
                </p>
              </div>
              <button type="button" onClick={() => setReplyingTo(null)} className="shrink-0 cursor-pointer text-muted-foreground hover:text-foreground" aria-label={t("strictMigration.chat.cancelReply")}>
                <X size={15} />
              </button>
            </div>
          )}
          {pendingFile && (
            <div className="mb-2.5 flex items-center gap-3 rounded-xl border border-border bg-muted/70 px-3 py-2 text-xs">
              {pendingPreviewUrl ? (
                // eslint-disable-next-line @next/next/no-img-element -- local object URL preview, not an optimizable static asset
                <img src={pendingPreviewUrl} alt="" className="h-11 w-11 shrink-0 rounded-lg object-cover" />
              ) : (
                <FileText size={20} className="shrink-0 text-primary" />
              )}
              <span className="min-w-0 flex-1 truncate text-foreground">{pendingFile.name}</span>
              <button type="button" onClick={() => setPendingFile(null)} className="shrink-0 cursor-pointer text-muted-foreground hover:text-foreground" aria-label={t("strictMigration.chat.removeAttachment")}>
                <X size={15} />
              </button>
            </div>
          )}
          {showAiDraftPanel && aiReply && (
            <div className="mb-2.5">
              <AiWritingAssistant
                compact
                label={t("strictMigration.chat.aiReplyAssistant")}
                buttonLabel={t("strictMigration.chat.suggestReply")}
                draft={aiReply.draft}
                busy={aiReply.busy}
                error={aiReply.error}
                onGenerate={aiReply.onGenerate}
                onApply={() => { if (aiReply.draft) { setText(aiReply.draft); aiReply.onApply(); } }}
                onDiscard={aiReply.onDiscard}
              />
            </div>
          )}
          <form
            onSubmit={handleSubmit}
            className="w-full min-w-0 rounded-2xl border border-input bg-card shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-[border-color,box-shadow] focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/12 dark:border-border dark:bg-secondary/50 dark:shadow-none"
          >
            <label className="sr-only" htmlFor="chat-message">
              {t("strictMigration.chat.messagePerson", { name: counterpart.name })}
            </label>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,application/pdf"
              onChange={handleFileSelected}
              className="hidden"
            />
            <textarea
              ref={messageInputRef}
              id="chat-message"
              value={text}
              onChange={(event) => setText(event.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={pendingFile ? t("strictMigration.chat.addCaption") : t("strictMigration.chat.messagePerson", { name: counterpart.name })}
              rows={1}
              className="min-h-11 max-h-30 w-full min-w-0 resize-none overflow-y-auto bg-transparent px-4 pb-1.5 pt-3 text-sm leading-5 text-foreground outline-none! placeholder:text-muted-foreground"
            />
            <div className="flex items-center justify-between gap-2 px-2.5 pb-2 pt-1">
              <div className="flex min-w-0 items-center gap-1">
                <details
                  ref={composerActionsRef}
                  className="relative shrink-0 md:hidden"
                  onBlur={(event) => {
                    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                      event.currentTarget.open = false;
                    }
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Escape" && event.currentTarget.open) {
                      event.preventDefault();
                      event.currentTarget.open = false;
                      event.currentTarget.querySelector("summary")?.focus();
                    }
                  }}
                >
                  <summary
                    aria-label={t("ui.chat.moreActions")}
                    title={t("ui.chat.moreActions")}
                    className="flex h-8.5 w-8.5 cursor-pointer list-none items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground [&::-webkit-details-marker]:hidden"
                  >
                    <Plus size={16} />
                  </summary>
                  <div className="absolute bottom-full left-0 z-20 mb-2 min-w-48 rounded-2xl border border-border bg-card p-2 shadow-lg">
                    <button
                      type="button"
                      onClick={() => {
                        closeComposerActions();
                        fileInputRef.current?.click();
                      }}
                      disabled={uploading}
                      className="flex min-h-10 w-full cursor-pointer items-center gap-3 rounded-xl px-3 text-left text-sm text-foreground transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40"
                      aria-label={t("strictMigration.chat.attachFile")}
                    >
                      <Paperclip size={16} />
                      {t("strictMigration.chat.attachFile")}
                    </button>
                    {onAttachOrder && (
                      <button
                        type="button"
                        onClick={() => {
                          closeComposerActions();
                          onAttachOrder();
                        }}
                        className="flex min-h-10 w-full cursor-pointer items-center gap-3 rounded-xl px-3 text-left text-sm text-foreground transition-colors hover:bg-muted"
                        aria-label={t("ui.chat.attachOrder")}
                      >
                        <Receipt size={16} />
                        {t("ui.chat.attachOrder")}
                      </button>
                    )}
                  </div>
                </details>
                <div className="hidden shrink-0 items-center gap-0.5 md:flex">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={uploading}
                    className="flex h-8.5 w-8.5 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
                    aria-label={t("strictMigration.chat.attachFile")}
                    title={t("strictMigration.chat.attachFile")}
                  >
                    <Paperclip size={16} />
                  </button>
                  {onAttachOrder && (
                    <button
                      type="button"
                      onClick={onAttachOrder}
                      className="flex h-8.5 w-8.5 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                      aria-label={t("ui.chat.attachOrder")}
                      title={t("ui.chat.attachOrder")}
                    >
                      <Receipt size={16} />
                    </button>
                  )}
                </div>
                {aiReply && (
                  <button
                    type="button"
                    onClick={aiReply.onGenerate}
                    disabled={aiReply.busy}
                    className="ml-1 inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full bg-primary/[0.06] px-3 text-xs font-semibold text-primary transition-[background-color,transform] duration-150 hover:bg-primary/[0.12] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 dark:bg-primary/25 dark:text-foreground dark:hover:bg-primary/35"
                  >
                    <svg viewBox="0 0 16 16" width="13" height="13" fill="none" aria-hidden="true" className={aiReply.busy ? "animate-spin" : ""}>
                      <path d="M8 1.5L9.55 6.45L14.5 8L9.55 9.55L8 14.5L6.45 9.55L1.5 8L6.45 6.45L8 1.5Z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
                    </svg>
                    <span>{aiReply.busy ? "..." : t("strictMigration.chat.suggestReply")}</span>
                  </button>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {speech.isSupported && (
                  <button
                    type="button"
                    onClick={() => (speech.isListening ? speech.stop() : speech.start())}
                    disabled={sending || uploading}
                    aria-label={t(speech.isListening ? "common:chatbot.voice.stop" : "common:chatbot.voice.start")}
                    title={t(speech.isListening ? "common:chatbot.voice.stop" : "common:chatbot.voice.start")}
                    className={speechActionVisibility + " h-8.5 w-8.5 shrink-0 cursor-pointer items-center justify-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-40 " + (
                      speech.isListening
                        ? "bg-destructive/12 text-destructive animate-pulse"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground"
                    )}
                  >
                    {speech.isListening ? <MicOff size={16} /> : <Mic size={16} />}
                  </button>
                )}
                <button
                  type="submit"
                  disabled={sending || uploading || !hasComposerContent}
                  className={sendActionVisibility + " h-8.5 w-8.5 shrink-0 cursor-pointer items-center justify-center rounded-full bg-primary text-primary-foreground transition-[opacity,transform] duration-150 enabled:hover:opacity-90 enabled:active:scale-[0.96] disabled:cursor-not-allowed disabled:opacity-35"}
                  aria-label={t("ui.actions.send")}
                >
                  <Send size={15} />
                </button>
              </div>
            </div>
          </form>
          <p className="mt-2 text-[11px] leading-4 text-muted-foreground/85">
            {t("strictMigration.chat.safetyNotice")}
          </p>
        </div>
      )}
    </div>
  );
}
