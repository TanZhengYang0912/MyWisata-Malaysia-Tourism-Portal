"use client";

// P4 — Member 4: Admin AI assistant. CLAUDE-ADMIN-AI.md Part 2.
// Capability 1 (ask) reuses the customer chatbot widget's interaction shape
// (message bubbles, input + send) as a full panel rather than a floating
// bubble — admin analytics answers read better with room, and this page
// sits inside the admin shell already. Capability 3 (AI review) lives on
// the recommendations screen itself, not here.
//
// Capability 2 (a generic "draft a staff message" panel) was removed
// 2026-08-21 — since built, that drafting need has been mounted directly
// into its own real flows instead (lib/vendors/approval-draft.ts on the
// vendor approval/rejection screen, lib/recommendations/invite-draft.ts on
// the recommendation invite flow), each with real context already loaded
// rather than an admin re-typing it into a generic textarea here. See git
// history for the removed DraftPanel component, POST /api/admin-ai/draft,
// and lib/admin-ai/draft.ts if this generic version is ever needed again.

import { useEffect, useRef, useState } from "react";
import { Bot, Send, Shield, Trash2 } from "lucide-react";
import { useAuth } from "@/components/providers/auth";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useTranslation } from "react-i18next";
import { adminFilterControlClassName } from "@/components/admin/filter-bar";
import { AdminPageHeader, AdminPageShell } from "@/components/admin/admin-page-shell";
import { AdminAiMessage } from "@/components/admin/admin-ai-message";
import { AdminAiActionCard, AdminAiChoiceTable } from "@/components/admin/admin-ai-action-card";
import type { ChoiceList, ProposedAction } from "@/lib/admin-ai/actions";

interface ChatMessage {
  role: "user" | "bot";
  text: string;
  /** Confirm cards proposed with this reply; not restored with history. */
  actions?: ProposedAction[];
  /** On/off tables proposed with this reply; not restored with history. */
  choices?: ChoiceList[];
}

const SESSION_STORAGE_KEY = "mw_admin_ai_session";
const DRAFT_QUESTION_KEY = "mw_admin_ai_draft_question";

/** Synchronous localStorage read — lazy initializer, not an effect (matches components/shared/chatbot-widget.tsx). */
function readLocalStorage(key: string): string {
  return typeof window === "undefined" ? "" : (window.localStorage.getItem(key) ?? "");
}

function AskPanel() {
  const { t } = useTranslation("admin");
  const [sessionKey, setSessionKey] = useState<string | null>(() =>
    typeof window === "undefined" ? null : window.localStorage.getItem(SESSION_STORAGE_KEY),
  );
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  // Fix 4: the unsent question survives navigation — lazy-read on mount,
  // written to localStorage on every keystroke, cleared once actually sent.
  const [input, setInputState] = useState<string>(() => readLocalStorage(DRAFT_QUESTION_KEY));
  const [sending, setSending] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);

  function setInput(value: string) {
    setInputState(value);
    if (typeof window !== "undefined") window.localStorage.setItem(DRAFT_QUESTION_KEY, value);
  }

  // Fix 4: restore the conversation — an async DB fetch, so this needs an
  // effect (unlike the synchronous localStorage reads above). Inline async
  // IIFE per the repo's react-hooks/set-state-in-effect convention (see
  // activity-detail-client.tsx). Only runs once, for whatever session was
  // already in localStorage when this component first mounted.
  useEffect(() => {
    if (!sessionKey) return;
    (async () => {
      setLoadingHistory(true);
      try {
        const res = await fetch(`/api/admin-ai/session?sessionKey=${encodeURIComponent(sessionKey)}`);
        const body = (await res.json()) as { data: { messages: ChatMessage[] } | null };
        if (res.ok && body.data) setMessages(body.data.messages);
      } catch {
        // best-effort restore — an empty history just means the conversation starts fresh
      } finally {
        setLoadingHistory(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Runs on every messages change — including the restore effect above,
  // which set the whole history in one go without ever scrolling to it, so
  // reopening this page always showed the oldest message first instead of
  // the latest. Matches components/shared/chatbot-widget.tsx's same fix.
  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" });
  }, [messages]);

  async function send() {
    const question = input.trim();
    if (!question || sending) return;
    setSending(true);
    setMessages((m) => [...m, { role: "user", text: question }]);
    setInput("");

    try {
      const res = await fetch("/api/admin-ai/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionKey: sessionKey ?? undefined, question }),
      });
      const body = (await res.json()) as {
        data: { sessionKey: string; answer: string; actions?: ProposedAction[]; choices?: ChoiceList[] } | null;
        error: { message: string } | null;
      };
      if (!res.ok || !body.data) {
        setMessages((m) => [...m, { role: "bot", text: body.error?.message ?? t("aiAssistant.errors.unavailable") }]);
        return;
      }
      if (body.data.sessionKey && body.data.sessionKey !== sessionKey) {
        setSessionKey(body.data.sessionKey);
        window.localStorage.setItem(SESSION_STORAGE_KEY, body.data.sessionKey);
      }
      setMessages((m) => [...m, { role: "bot", text: body.data!.answer, actions: body.data!.actions, choices: body.data!.choices }]);
    } catch {
      setMessages((m) => [...m, { role: "bot", text: t("aiAssistant.errors.unavailable") }]);
    } finally {
      setSending(false); // the [messages] effect above handles scrolling to the new reply
    }
  }

  // Local reset only — abandons the current session key rather than
  // deleting it server-side, so the next question just starts a fresh
  // chatbot_sessions row (POST /api/admin-ai/ask already creates one
  // whenever no sessionKey is recognized). History isn't lost, just
  // unlinked from this tab.
  function clearChat() {
    setMessages([]);
    setSessionKey(null);
    setInputState("");
    if (typeof window !== "undefined") {
      window.localStorage.removeItem(SESSION_STORAGE_KEY);
      window.localStorage.removeItem(DRAFT_QUESTION_KEY);
    }
  }

  return (
    <Card className="w-full overflow-hidden border-border/80 shadow-[0_12px_32px_rgba(1,0,102,0.06)]">
      {/* Was min(800px, vh - 128px) — on a typical viewport that reserved far
          less than the admin top bar + page header actually take, so the
          composer sat below the fold and needed a page scroll to reach.
          12rem reserves the top bar and page header; admin is desktop-only, so
          the panel fills the rest of the screen with no fixed cap. The
          last-child override removes CardContent's default bottom padding,
          which left a blank strip under the composer. */}
      <CardContent className="flex min-h-[420px] flex-col p-0 [&:last-child]:pb-0" style={{ height: "calc(100vh - 12rem)" }}>
        <div className="flex items-center gap-2 border-b border-border bg-card px-5 py-4">
          <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <Bot size={16} />
          </span>
          <h2 className="text-sm font-bold text-foreground">{t("aiAssistant.ask.title")}</h2>
          {messages.length > 0 && (
            <Button variant="ghost" size="sm" className="ml-auto gap-1.5 text-xs text-muted-foreground hover:text-destructive" onClick={clearChat} disabled={sending}>
              <Trash2 size={13} /> {t("aiAssistant.ask.clear")}
            </Button>
          )}
        </div>
        <div ref={listRef} className="flex-1 overflow-y-auto bg-muted/20 px-5 py-5">
          <div className="w-full space-y-2">
            {loadingHistory && <p className="mx-auto w-full max-w-3xl text-xs text-muted-foreground">{t("aiAssistant.ask.restoring")}</p>}
            {!loadingHistory && messages.length === 0 && (
              <p className="mx-auto w-full max-w-3xl rounded-xl border border-dashed border-border bg-background/70 px-4 py-3 text-sm text-muted-foreground">
                {t("aiAssistant.ask.empty")}
              </p>
            )}
            {messages.map((m, i) => (
              <div key={i} className="space-y-2">
                <AdminAiMessage role={m.role} text={m.text} />
                {m.actions?.map((action) => <AdminAiActionCard key={action.id} action={action} />)}
                {m.choices?.map((list) => <AdminAiChoiceTable key={list.id} choices={list} />)}
              </div>
            ))}
          </div>
        </div>
        <div className="border-t border-border bg-card px-5 py-4">
          {/* Narrower than the max-w-3xl message column on purpose — a
              one-line question box stretched that wide read as oversized. */}
          <div className="mx-auto flex w-full max-w-xl items-center gap-2">
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && send()}
              placeholder={t("aiAssistant.ask.placeholder")}
              className={`${adminFilterControlClassName} flex-1`}
              disabled={sending}
            />
            <Button variant="icon" size="icon" className="h-9 w-9 shrink-0" onClick={send} disabled={sending || !input.trim()} aria-label={t("aiAssistant.ask.send")}>
              <Send size={14} />
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

export default function AdminAiAssistantPage() {
  const { currentUser, staffModules } = useAuth();
  const { t } = useTranslation("admin");
  const canAccess = !currentUser
    || currentUser.role === "super_admin"
    || (currentUser.staffModules ?? staffModules).some((module) => module.permissionKeys.includes("admin.ai_assistant.manage"));

  if (!canAccess) {
    return (
      <AdminPageShell>
        <AdminPageHeader title={t("aiAssistant.title")} />
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Shield size={16} /> {t("aiAssistant.restricted")}
        </div>
      </AdminPageShell>
    );
  }

  return (
    <AdminPageShell>
      <AdminPageHeader eyebrow={<span className="flex items-center gap-2"><Bot size={14} /> {t("aiAssistant.title")}</span>} title={t("aiAssistant.title")} />
      <AskPanel />
    </AdminPageShell>
  );
}
