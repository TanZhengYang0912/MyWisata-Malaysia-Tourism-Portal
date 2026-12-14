import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import enVendor from "@/app/i18n/locales/en/vendor.json";
import zhVendor from "@/app/i18n/locales/zh-CN/vendor.json";
import msVendor from "@/app/i18n/locales/ms/vendor.json";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/components/providers/action-feedback", () => ({
  useActionFeedback: () => ({ showFeedback: vi.fn() }),
}));
vi.mock("@/components/shared/image-crop-dialog", () => ({
  useImageCrop: () => ({ cropToShape: vi.fn(), cropDialog: null }),
  ImageShapeHint: () => null,
}));

import ProductMediaUploader from "../product-media-uploader";

describe("ProductMediaUploader clickable dropzone", () => {
  it("renders the entire dashed box as an accessible clickable trigger without an inner pill button", () => {
    const markup = renderToStaticMarkup(
      <ProductMediaUploader vendorId="vendor-1" shape="photo" onUploaded={() => undefined} />,
    );

    expect(markup).toContain('role="button"');
    expect(markup).toContain('tabindex="0"');
    expect(markup).toContain('aria-disabled="false"');
    expect(markup).toContain('aria-label="media.dropFile"');
    expect(markup).toContain("cursor-pointer");
    expect(markup).toContain("media.uploadFile");
    expect(markup).toContain("media.dragFileHint");
    expect(markup).not.toContain("<button");
  });

  it("keeps the hidden file input and cropDialog outside the dropzone to avoid nested controls and bubbling", () => {
    const source = readFileSync(
      resolve(process.cwd(), "components/vendor/product-media-uploader.tsx"),
      "utf8",
    );

    expect(source).not.toContain("<button");
    expect(source).toContain("event.key === 'Enter' || event.key === ' '");
    const dropzoneEnd = source.lastIndexOf("</div>");
    const inputPos = source.indexOf("<input");
    const cropDialogPos = source.indexOf("{cropDialog}");
    expect(inputPos).toBeGreaterThan(dropzoneEnd);
    expect(cropDialogPos).toBeGreaterThan(dropzoneEnd);
  });
});

describe("ProductForm AI Listing Assistant validation guard", () => {
  it("guards against empty or short product names before calling the suggestions API and defines all locales", () => {
    const formSource = readFileSync(
      resolve(process.cwd(), "components/vendor/product-form.tsx"),
      "utf8",
    );

    expect(formSource).toContain("if (trimmedName.length < 2)");
    expect(formSource).toContain("setSuggestionError(t('productForm.aiNameRequired'))");
    expect(formSource).toContain("setFocus('name')");
    expect(enVendor.productForm.aiNameRequired.length).toBeGreaterThan(10);
    expect(zhVendor.productForm.aiNameRequired.length).toBeGreaterThan(10);
    expect(msVendor.productForm.aiNameRequired.length).toBeGreaterThan(10);
  });
});
