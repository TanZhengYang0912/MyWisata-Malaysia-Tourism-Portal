"use client";

// P4 — CLAUDE-SUPPORT-MUTE-REPORT.md Feature 1: lets any entry point under
// the customer layout (the floating bubble, the profile page's "Contact
// Support" button, outlet/activity "Message vendor" buttons, ...) open the
// SAME chat widget instance instead of each spawning its own chat surface.
// Mirrors the app's existing shared-state convention (TripProvider,
// WishlistProvider, ...).
//
// Widget merge (2026-09): the floating widget now covers both the AI
// support conversation and every vendor chat thread in one split view, so
// this provider carries "which conversation is selected" alongside
// open/closed — a plain selection value, not a navigation stack, since both
// panes render at once (see chatbot-widget.tsx).

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { useAuth } from "@/components/providers/auth";
import { supabase } from "@/backend/supabase";

export type SelectedChat = { kind: "support" } | { kind: "vendor"; threadId: string };

/** The product a customer opened a vendor chat to ask about — carried until the next message is sent or the banner is dismissed. */
export type PendingChatContext =
  | {
      type: "product";
      productId: string;
      title: string;
      subtitle?: string;
      imageUrl?: string | null;
      href: string;
    }
  | { type: "order"; orderId: string };

interface SupportChatContextValue {
  open: boolean;
  setOpen: Dispatch<SetStateAction<boolean>>;
  /** null = nothing picked yet (the split view's empty right pane). */
  selected: SelectedChat | null;
  /** Selects a conversation and opens the widget in one call; pass null to clear back to the empty state (used by the mobile-only back button). Pass a pendingContext to prime the "you're inquiring about this item" banner. */
  selectChat: (chat: SelectedChat | null, pendingContext?: PendingChatContext | null) => void;
  /** Set when a customer opened this chat from a product page; cleared on send/dismiss. */
  pendingContext: PendingChatContext | null;
  clearPendingContext: () => void;
  /** Total unread vendor-chat messages across all threads — badges the toggle bubble. Not ticket-reply unread (that stays separate, tracked in app/customer/layout.tsx). */
  unreadChatCount: number;
}

const SupportChatContext = createContext<SupportChatContextValue | null>(null);

/** `countUnread={false}` disables the widget's unread badge for callers without customer chat. */
export function SupportChatProvider({ children, countUnread = true }: { children: ReactNode; countUnread?: boolean }) {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<SelectedChat | null>(null);
  const [pendingContext, setPendingContext] = useState<PendingChatContext | null>(null);
  const [pendingContextUserId, setPendingContextUserId] = useState<string | null>(null);
  const { currentUser } = useAuth();
  const [unreadChatCount, setUnreadChatCount] = useState(0);

  const selectChat = useCallback((chat: SelectedChat | null, context: PendingChatContext | null = null) => {
    setSelected(chat);
    setPendingContext(context);
    setPendingContextUserId(context ? currentUser?.id ?? null : null);
    if (chat) setOpen(true);
  }, [currentUser?.id]);
  const clearPendingContext = useCallback(() => setPendingContext(null), []);

  // Deep-link: a chat notification's "Open" links to /customer?chat=<threadId>.
  // Open the widget straight to that thread once on mount, then drop the param.
  useEffect(() => {
    if (typeof window === "undefined" || !window.location || !currentUser) return;
    const threadId = new URLSearchParams(window.location.search).get("chat");
    if (!threadId) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-shot deep-link read on mount
    selectChat({ kind: "vendor", threadId });
    const url = new URL(window.location.href);
    url.searchParams.delete("chat");
    window.history.replaceState(window.history.state, "", url.toString());
  }, [currentUser, selectChat]);

  // Moved here from app/customer/layout.tsx's `unreadChats` state — same
  // fetch-once-then-realtime-refetch shape, just exposed through context now
  // so the widget's own toggle bubble can badge it instead of the account
  // avatar (vendor chat no longer has any affordance in the account menu).
  // Depends on the id: the profile object is replaced on every tab focus.
  const currentUserId = currentUser?.id;
  useEffect(() => {
    if (!currentUserId || !countUnread) return;
    let cancelled = false;
    let inFlight = false;
    let refreshPending = false;
    let refreshTimer: number | null = null;
    let connectedBefore = false;
    async function load() {
      if (cancelled) return;
      if (document.visibilityState !== "visible") {
        refreshPending = true;
        return;
      }
      if (inFlight) {
        refreshPending = true;
        return;
      }
      inFlight = true;
      try {
        const res = await fetch("/api/chat/unread-count");
        const body = (await res.json()) as { data: { count: number } | null };
        if (!cancelled && res.ok && body.data) setUnreadChatCount(body.data.count);
      } catch {
        // best-effort — a failed refresh just leaves the last-known count showing
      } finally {
        inFlight = false;
        if (!cancelled && refreshPending && document.visibilityState === "visible") {
          refreshPending = false;
          scheduleLoad();
        }
      }
    }
    function scheduleLoad() {
      if (refreshTimer !== null) window.clearTimeout(refreshTimer);
      refreshTimer = window.setTimeout(() => {
        refreshTimer = null;
        void load();
      }, 250);
    }
    function refreshWhenVisible() {
      if (document.visibilityState === "visible" && refreshPending) {
        refreshPending = false;
        void load();
      }
    }
    void load();
    // Every send path updates chat_threads.last_message_at, so a filtered
    // thread UPDATE signals a new message without making Realtime check
    // chat_messages RLS for every customer tab on every message platform-wide.
    const channel = supabase
      .channel(`nav-chat-unread-${currentUserId}`)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "chat_threads", filter: `customer_id=eq.${currentUserId}` }, scheduleLoad)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "chat_message_reads", filter: `user_id=eq.${currentUserId}` }, scheduleLoad)
      .subscribe((status) => {
        if (status !== "SUBSCRIBED") return;
        // Messages that arrived while the socket was down sent no event.
        if (connectedBefore) scheduleLoad();
        connectedBefore = true;
      });
    document.addEventListener("visibilitychange", refreshWhenVisible);
    return () => {
      cancelled = true;
      if (refreshTimer !== null) window.clearTimeout(refreshTimer);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
      void supabase.removeChannel(channel);
    };
  }, [currentUserId, countUnread]);

  const value = useMemo(
    () => ({ open, setOpen, selected, selectChat, pendingContext: pendingContextUserId === (currentUser?.id ?? null) ? pendingContext : null, clearPendingContext, unreadChatCount }),
    [open, selected, selectChat, pendingContext, pendingContextUserId, currentUser?.id, clearPendingContext, unreadChatCount],
  );

  return <SupportChatContext.Provider value={value}>{children}</SupportChatContext.Provider>;
}

export function useSupportChat() {
  const ctx = useContext(SupportChatContext);
  if (!ctx) throw new Error("useSupportChat must be used within SupportChatProvider");
  return ctx;
}
