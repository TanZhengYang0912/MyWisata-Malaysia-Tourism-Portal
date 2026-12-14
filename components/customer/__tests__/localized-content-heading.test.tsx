import React, { act, type ComponentType } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { findElements, findOne, installTestDom, TestEvent, type TestDocument, type TestElement } from "@/components/shared/__tests__/render-test-dom";

const { requestContentTranslation, localeState } = vi.hoisted(() => ({ requestContentTranslation: vi.fn(), localeState: { value: "en" } }));

vi.mock("@/lib/content-translations/client-batcher", () => ({ requestContentTranslation }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { resolvedLanguage: localeState.value },
  }),
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => <a href={href} {...props}>{children}</a>,
}));

import * as localizedContentModule from "@/components/customer/localized-content";

type LocalizedContentHeadingProps = {
  entityType: "product";
  entityId: string;
  field: "name";
  sourceText: string;
  href?: string;
  headingClassName?: string;
  linkClassName?: string;
  showTitleAttribute?: boolean;
};

const LocalizedContentHeading = (
  localizedContentModule as unknown as { LocalizedContentHeading?: ComponentType<LocalizedContentHeadingProps> }
).LocalizedContentHeading;
const LocalizedContent = (
  localizedContentModule as unknown as { LocalizedContent?: ComponentType<{ entityType: "product"; entityId: string; field: "description"; sourceText: string; requireTranslation?: boolean; pollPending?: boolean }> }
).LocalizedContent;

let document: TestDocument;
let container: TestElement;
let createRoot: typeof import("react-dom/client").createRoot;
let root: ReturnType<typeof import("react-dom/client").createRoot> | undefined;

async function render(props: LocalizedContentHeadingProps) {
  await act(async () => {
    root?.render(LocalizedContentHeading ? <LocalizedContentHeading {...props} /> : null);
    await Promise.resolve();
    await Promise.resolve();
  });
}

beforeAll(async () => {
  document = installTestDom();
  ({ createRoot } = await import("react-dom/client"));
});

beforeEach(() => {
  localeState.value = "en";
  requestContentTranslation.mockReset();
  requestContentTranslation.mockResolvedValue({ translatedText: "Translated title", pending: false });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
});

afterEach(() => {
  vi.useRealTimers();
  document.visibilityState = "visible";
  if (root) {
    act(() => root?.unmount());
    root = undefined;
  }
  document.body.removeChild(container);
});

if (!LocalizedContentHeading || !LocalizedContent) {
  it("exports the serializable localized heading adapter", () => {
    expect(LocalizedContentHeading).toBeTypeOf("function");
  });
} else {
  describe("LocalizedContentHeading", () => {
    it("keeps the title inside its link and translation controls outside it", async () => {
      await render({
        entityType: "product",
        entityId: "product-1",
        field: "name",
        sourceText: "Original title",
        href: "/customer/activity/product-1",
        linkClassName: "title-link",
        headingClassName: "title-heading",
        showTitleAttribute: true,
      });

      const link = findOne(container, (element) => element.tagName === "A");
      const heading = findOne(container, (element) => element.tagName === "H3");
      const toggle = findOne(container, (element) => element.tagName === "BUTTON");

      expect(link.getAttribute("href")).toBe("/customer/activity/product-1");
      expect(link.className).toBe("title-link");
      expect(heading.className).toBe("title-heading");
      expect(heading.textContent).toBe("Translated title");
      expect(link.getAttribute("title")).toBe("Translated title");
      expect(link.contains(heading)).toBe(true);
      expect(link.contains(toggle)).toBe(false);

      await act(async () => {
        toggle.dispatchEvent(new TestEvent("click", { bubbles: true }));
        await Promise.resolve();
      });

      expect(heading.textContent).toBe("Original title");
      expect(findElements(container, (element) => element.tagName === "BUTTON")).toHaveLength(1);
    });

    it("renders an unlinked heading when no destination is provided", async () => {
      await render({
        entityType: "product",
        entityId: "product-2",
        field: "name",
        sourceText: "Standalone title",
        headingClassName: "standalone-heading",
      });

      const heading = findOne(container, (element) => element.tagName === "H3");
      expect(heading.textContent).toBe("Translated title");
      expect(heading.className).toBe("standalone-heading");
      expect(findElements(container, (element) => element.tagName === "A")).toHaveLength(0);
    });
  });

  describe("required product description translations", () => {
    it("shows the source without a machine-translated note when the translation matches it", async () => {
      requestContentTranslation.mockResolvedValue({ translatedText: "Sabah", pending: false, status: "ready" });
      await render({ entityType: "product", entityId: "product-1", field: "name", sourceText: "Sabah" });

      expect(findOne(container, (element) => element.tagName === "H3").textContent).toBe("Sabah");
      expect(container.textContent).not.toContain("ui.contentTranslation.machineTranslated");
      expect(findElements(container, (element) => element.tagName === "BUTTON")).toHaveLength(0);
    });

    it("keeps the source hidden until the customer chooses it when translation is unavailable", async () => {
      requestContentTranslation.mockResolvedValue({ translatedText: null, pending: false, status: "unavailable" });
      await act(async () => {
        root?.render(<LocalizedContent entityType="product" entityId="product-9" field="description" sourceText="Original vendor description" requireTranslation />);
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(container.textContent).toContain("ui.contentTranslation.unavailable");
      expect(container.textContent).not.toContain("Original vendor description");
      await act(async () => {
        findOne(container, (element) => element.tagName === "BUTTON").dispatchEvent(new TestEvent("click", { bubbles: true }));
      });
      expect(container.textContent).toContain("Original vendor description");
    });

    it("checks a pending translation on request after three bounded polls", async () => {
      vi.useFakeTimers();
      requestContentTranslation.mockResolvedValue({ translatedText: null, pending: true, status: "pending" });
      await act(async () => {
        root?.render(<LocalizedContent entityType="product" entityId="product-9" field="description" sourceText="Original vendor description" requireTranslation pollPending />);
        await Promise.resolve();
        await Promise.resolve();
      });

      for (let attempt = 0; attempt < 3; attempt += 1) {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(4000);
        });
      }
      expect(requestContentTranslation).toHaveBeenCalledTimes(4);
      expect(container.textContent).toContain("ui.contentTranslation.check");

      requestContentTranslation.mockResolvedValueOnce({ translatedText: "译文商品说明", pending: false, status: "translated" });
      await act(async () => {
        const checkButton = findElements(container, (element) => element.tagName === "BUTTON").at(-1);
        checkButton?.dispatchEvent(new TestEvent("click", { bubbles: true }));
        checkButton?.dispatchEvent(new TestEvent("click", { bubbles: true }));
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(requestContentTranslation).toHaveBeenCalledTimes(5);
      expect(requestContentTranslation).toHaveBeenLastCalledWith("product", "product-9", "description", "en", { enqueue: false });
      expect(container.textContent).toContain("译文商品说明");
      vi.useRealTimers();
    });

    it("refreshes pending results when the page becomes visible", async () => {
      requestContentTranslation.mockResolvedValue({ translatedText: null, pending: true, status: "pending" });
      await act(async () => {
        root?.render(<LocalizedContent entityType="product" entityId="product-10" field="description" sourceText="Another description" requireTranslation pollPending />);
        await Promise.resolve();
        await Promise.resolve();
      });

      let resolveRefresh: ((value: { translatedText: string; pending: boolean; status: "translated" }) => void) | undefined;
      requestContentTranslation.mockImplementationOnce(() => new Promise((resolve) => { resolveRefresh = resolve; }));
      await act(async () => {
        document.dispatchEvent(new TestEvent("visibilitychange"));
        document.dispatchEvent(new TestEvent("visibilitychange"));
        await Promise.resolve();
      });

      expect(requestContentTranslation).toHaveBeenCalledTimes(2);
      expect(requestContentTranslation).toHaveBeenLastCalledWith("product", "product-10", "description", "en", { enqueue: false });
      await act(async () => {
        resolveRefresh?.({ translatedText: "详情译文", pending: false, status: "translated" });
        await Promise.resolve();
      });
      expect(container.textContent).toContain("详情译文");
    });

    it("cancels the scheduled poll while the page is hidden", async () => {
      vi.useFakeTimers();
      requestContentTranslation.mockResolvedValue({ translatedText: null, pending: true, status: "pending" });
      await act(async () => {
        root?.render(<LocalizedContent entityType="product" entityId="product-12" field="description" sourceText="Hidden-page description" requireTranslation pollPending />);
        await Promise.resolve();
        await Promise.resolve();
      });

      document.visibilityState = "hidden";
      await act(async () => {
        document.dispatchEvent(new TestEvent("visibilitychange"));
        await vi.advanceTimersByTimeAsync(4000);
      });
      expect(requestContentTranslation).toHaveBeenCalledTimes(1);

      document.visibilityState = "visible";
      await act(async () => {
        document.dispatchEvent(new TestEvent("visibilitychange"));
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(requestContentTranslation).toHaveBeenCalledTimes(2);
      expect(requestContentTranslation).toHaveBeenLastCalledWith("product", "product-12", "description", "en", { enqueue: false });
    });

    it("ignores an old locale response after the customer switches languages", async () => {
      let resolveEnglishCheck: ((value: { translatedText: string; pending: boolean; status: "translated" }) => void) | undefined;
      requestContentTranslation.mockImplementation((_entityType: string, _entityId: string, _field: string, locale: string, options?: { enqueue?: boolean }) => {
        if (locale === "zh-CN") return Promise.resolve({ translatedText: "中文译文", pending: false, status: "translated" as const });
        if (options?.enqueue === false) return new Promise((resolve) => { resolveEnglishCheck = resolve; });
        return Promise.resolve({ translatedText: null, pending: true, status: "pending" as const });
      });
      await act(async () => {
        root?.render(<LocalizedContent entityType="product" entityId="product-11" field="description" sourceText="Original description" pollPending />);
        await Promise.resolve();
        await Promise.resolve();
      });

      await act(async () => {
        document.dispatchEvent(new TestEvent("visibilitychange"));
        await Promise.resolve();
      });

      localeState.value = "zh-CN";
      await act(async () => {
        root?.render(<LocalizedContent entityType="product" entityId="product-11" field="description" sourceText="Original description" />);
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(requestContentTranslation).toHaveBeenCalledWith("product", "product-11", "description", "zh-CN");
      expect(container.textContent).toContain("中文译文");

      await act(async () => {
        resolveEnglishCheck?.({ translatedText: "English translation", pending: false, status: "translated" });
        await Promise.resolve();
      });
      expect(container.textContent).toContain("中文译文");
      expect(container.textContent).not.toContain("English translation");
    });

    it("offers immediate manual re-check with enqueue when an initial lookup returns unavailable under pollPending", async () => {
      localeState.value = "zh-CN";
      requestContentTranslation
        .mockResolvedValueOnce({ translatedText: null, pending: false, status: "unavailable" })
        .mockResolvedValueOnce({ translatedText: "已恢复翻译", pending: false, status: "translated" });

      await act(async () => {
        root?.render(<LocalizedContent entityType="product" entityId="product-12" field="description" sourceText="Original description" pollPending />);
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(container.textContent).toContain("ui.contentTranslation.unavailable");
      const retry = findOne(container, (element) => element.tagName === "BUTTON" && element.textContent === "ui.contentTranslation.check");

      await act(async () => {
        retry.dispatchEvent(new TestEvent("click", { bubbles: true }));
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(requestContentTranslation).toHaveBeenLastCalledWith("product", "product-12", "description", "zh-CN", { enqueue: true });
      expect(container.textContent).toContain("已恢复翻译");
      expect(container.textContent).toContain("ui.contentTranslation.showOriginal");
    });
  });
}
