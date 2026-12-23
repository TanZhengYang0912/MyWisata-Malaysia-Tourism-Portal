import React, { act } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { installTestDom, type TestDocument, type TestElement } from "@/components/shared/__tests__/render-test-dom";

type Subscription = { event: string; table: string; filter?: string; handler: () => void };

const mocks = vi.hoisted(() => ({
  useAuth: vi.fn(),
  fetch: vi.fn(),
  subscriptions: [] as Subscription[],
  subscribed: undefined as ((status: string) => void) | undefined,
}));

vi.mock("@/components/providers/auth", () => ({ useAuth: mocks.useAuth }));
vi.mock("@/backend/supabase", () => ({
  supabase: {
    channel: () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const channel: any = {
        on: (_type: string, config: Omit<Subscription, "handler">, handler: () => void) => {
          mocks.subscriptions.push({ ...config, handler });
          return channel;
        },
        subscribe: (callback?: (status: string) => void) => {
          mocks.subscribed = callback;
          return channel;
        },
      };
      return channel;
    },
    removeChannel: () => undefined,
  },
}));

import { SupportChatProvider } from "@/components/providers/support-chat";

let createRoot: typeof import("react-dom/client").createRoot;
let root: ReturnType<typeof import("react-dom/client").createRoot> | undefined;
let document: TestDocument;
let container: TestElement;

function unreadCountRequests() {
  return mocks.fetch.mock.calls.filter(([url]) => url === "/api/chat/unread-count").length;
}

describe("SupportChatProvider unread realtime", () => {
  beforeAll(async () => {
    document = installTestDom();
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    ({ createRoot } = await import("react-dom/client"));
  });

  beforeEach(async () => {
    vi.useFakeTimers();
    mocks.subscriptions.length = 0;
    mocks.fetch.mockReset();
    mocks.fetch.mockResolvedValue({ ok: true, json: async () => ({ data: { count: 0 } }) });
    vi.stubGlobal("fetch", mocks.fetch);
    mocks.useAuth.mockReturnValue({ currentUser: { id: "customer-1" } });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container as unknown as Element);
    await act(async () => {
      root?.render(<SupportChatProvider>{null}</SupportChatProvider>);
      await Promise.resolve();
    });
  });

  afterEach(() => {
    act(() => root?.unmount());
    root = undefined;
    document.body.removeChild(container);
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("scopes every database subscription to the signed-in customer", () => {
    expect(mocks.subscriptions.length).toBeGreaterThan(0);
    for (const subscription of mocks.subscriptions) {
      expect(subscription.filter).toMatch(/^(customer_id|user_id)=eq\.customer-1$/);
    }
  });

  it("refreshes the badge when one of the customer's threads receives a message", async () => {
    const threadUpdates = mocks.subscriptions.find((subscription) => subscription.table === "chat_threads");
    expect(threadUpdates).toMatchObject({ event: "UPDATE", filter: "customer_id=eq.customer-1" });
    const before = unreadCountRequests();

    await act(async () => {
      threadUpdates?.handler();
      await vi.advanceTimersByTimeAsync(300);
    });

    expect(unreadCountRequests()).toBe(before + 1);
  });

  async function signInAs(currentUser: { id: string; name?: string }) {
    mocks.useAuth.mockReturnValue({ currentUser });
    await act(async () => {
      root?.render(<SupportChatProvider>{null}</SupportChatProvider>);
      await vi.advanceTimersByTimeAsync(300);
    });
  }

  it("does not refetch or resubscribe when the same user's profile reloads", async () => {
    const requests = unreadCountRequests();
    const subscriptions = mocks.subscriptions.length;

    await signInAs({ id: "customer-1", name: "New name" });

    expect(unreadCountRequests()).toBe(requests);
    expect(mocks.subscriptions).toHaveLength(subscriptions);
  });

  it("refetches when a different user signs in", async () => {
    const requests = unreadCountRequests();

    await signInAs({ id: "customer-2" });

    expect(unreadCountRequests()).toBe(requests + 1);
    expect(mocks.subscriptions.at(-1)?.filter).toBe("user_id=eq.customer-2");
  });

  it("catches up after the socket reconnects, but not on the first connection", async () => {
    const requests = unreadCountRequests();
    const connect = () => act(async () => {
      mocks.subscribed?.("SUBSCRIBED");
      await vi.advanceTimersByTimeAsync(300);
    });

    await connect();
    expect(unreadCountRequests()).toBe(requests);
    await connect();
    expect(unreadCountRequests()).toBe(requests + 1);
  });
});
