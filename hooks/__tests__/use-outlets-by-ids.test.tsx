import React, { act, useEffect } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { installTestDom, type TestDocument, type TestElement } from "@/components/shared/__tests__/render-test-dom";

const read = vi.hoisted(() => vi.fn());
vi.mock("@/backend/domains/catalogue", () => ({ getDiscoveryOutletsByIds: read }));

import { cartOutletIds, useOutletsByIds } from "@/hooks/use-outlets-by-ids";

let createRoot: typeof import("react-dom/client").createRoot;
let root: ReturnType<typeof import("react-dom/client").createRoot>;
let document: TestDocument;
let container: TestElement;
let latest: ReturnType<typeof useOutletsByIds>;

function Probe({ ids, onState }: { ids: string[]; onState: (state: typeof latest) => void }) {
  const state = useOutletsByIds(ids);
  useEffect(() => { onState(state); });
  return null;
}

const render = (ids: string[]) => act(async () => { root.render(<Probe ids={ids} onState={(state) => { latest = state; }} />); });
const names = () => latest.outlets.map((outlet) => outlet.id);

/** A read the test settles itself. */
function deferred() {
  let resolve!: (ids: string[]) => void;
  read.mockImplementationOnce(() => new Promise((done) => { resolve = (ids) => done(ids.map((id) => ({ id }))); }));
  return (ids: string[]) => act(async () => { resolve(ids); });
}

beforeAll(async () => {
  document = installTestDom();
  ({ createRoot } = await import("react-dom/client"));
});

beforeEach(() => {
  read.mockReset();
  read.mockImplementation(async (ids: string[]) => ids.map((id) => ({ id })));
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.removeChild(container);
});

describe("cartOutletIds", () => {
  it("takes the line's own outlet, else the product's, once each", () => {
    expect(cartOutletIds(
      [{ activityId: "a" }, { activityId: "b", outletId: "o1" }, { activityId: "a" }],
      [{ id: "a", outletId: "o2" }],
    )).toEqual(["o1", "o2"]);
  });

  it("skips a line whose outlet is unknown", () => {
    expect(cartOutletIds([{ activityId: "gone" }], [])).toEqual([]);
  });
});

describe("useOutletsByIds", () => {
  it("reads nothing when there are no ids", async () => {
    await render([]);
    expect(latest).toMatchObject({ outlets: [], status: "loaded" });
    expect(read).not.toHaveBeenCalled();
  });

  it("reads the given ids once, even when the array is new on every render", async () => {
    await render(["o1", "o2"]);
    await render(["o1", "o2"]);
    expect(read.mock.calls).toEqual([[["o1", "o2"]]]);
    expect(names()).toEqual(["o1", "o2"]);
    expect(latest.status).toBe("loaded");
  });

  it("keeps the previous outlets while new ones load", async () => {
    await render(["o1"]);
    const settle = deferred();
    await render(["o1", "o2"]);
    expect(latest.status).toBe("loading");
    expect(names()).toEqual(["o1"]);
    await settle(["o1", "o2"]);
    expect(latest.status).toBe("loaded");
    expect(names()).toEqual(["o1", "o2"]);
  });

  it("ignores an earlier read that answers last", async () => {
    const settleFirst = deferred();
    await render(["o1"]);
    await render(["o2"]);
    await settleFirst(["o1"]);
    expect(names()).toEqual(["o2"]);
  });

  it("reports a failed read and recovers on retry", async () => {
    read.mockRejectedValueOnce(new Error("network"));
    await render(["o1"]);
    expect(latest).toMatchObject({ outlets: [], status: "error" });
    await act(async () => { latest.retry(); });
    expect(latest.status).toBe("loaded");
    expect(names()).toEqual(["o1"]);
  });
});
