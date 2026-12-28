import React, { act } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { installTestDom, type TestDocument, type TestNode } from "@/components/shared/__tests__/render-test-dom";

const auth = vi.hoisted(() => ({ activeWorkspaceKey: null as string | null, workspaces: [] as unknown[] }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => auth }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("@/components/ui/button", () => ({ Button: ({ children, onClick }: { children: React.ReactNode; onClick?: () => void }) => <button type="button" onClick={onClick}>{children}</button> }));

import { WorkspaceGuard } from "../workspace-guard";

class Channel {
  static open = new Set<Channel>();
  private listener: (() => void) | null = null;
  constructor() { Channel.open.add(this); }
  addEventListener(_type: string, listener: () => void) { this.listener = listener; }
  close() { Channel.open.delete(this); }
  static announce() { for (const channel of Channel.open) channel.listener?.(); }
}

let createRoot: typeof import("react-dom/client").createRoot;
let dom: TestDocument;
let root: ReturnType<typeof createRoot>;
let container: HTMLElement;
let cookie = "";
const windowEvents = new Map<string, () => void>();

async function render() {
  await act(async () => { root.render(<WorkspaceGuard><p>Ipoh orders</p></WorkspaceGuard>); });
}
const isCovered = () => (container.textContent ?? "").includes("shell.choose.changed");

describe("a tab that shows another outlet than the browser holds", () => {
  beforeAll(async () => {
    dom = installTestDom();
    Object.defineProperty(dom, "cookie", { configurable: true, get: () => cookie });
    ({ createRoot } = await import("react-dom/client"));
  });

  beforeEach(() => {
    vi.stubGlobal("BroadcastChannel", Channel);
    vi.spyOn(window, "addEventListener").mockImplementation((type: string, listener: unknown) => { windowEvents.set(type, listener as () => void); });
    vi.spyOn(window, "removeEventListener").mockImplementation((type: string) => { windowEvents.delete(type); });
    auth.activeWorkspaceKey = "outlet:ipoh";
    auth.workspaces = [{}, {}];
    cookie = "mw_workspace=outlet%3Aipoh";
    container = dom.createElement("div") as unknown as HTMLElement;
    dom.body.appendChild(container as unknown as TestNode);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => { root.unmount(); });
    dom.body.removeChild(container as unknown as TestNode);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("is left alone while both agree", async () => {
    await render();
    expect(isCovered()).toBe(false);
    expect(container.textContent).toContain("Ipoh orders");
  });

  it("is covered at once when another tab switches", async () => {
    await render();
    cookie = "mw_workspace=outlet%3Apenang";
    await act(async () => { Channel.announce(); });
    expect(isCovered()).toBe(true);
  });

  it("is covered when the person comes back to it, also after signing out elsewhere", async () => {
    await render();
    cookie = "";
    await act(async () => { windowEvents.get("focus")?.(); });
    expect(isCovered()).toBe(true);
  });

  it("never covers someone with one shop", async () => {
    auth.workspaces = [{}];
    cookie = "";
    await render();
    expect(isCovered()).toBe(false);
  });
});
