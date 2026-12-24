import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  duplicateOutletPageBlock,
  getBuilderConfirmationCopy,
  getBuilderBlockLabel,
  getBuilderPreviewLabel,
  getBuilderViewportConfig,
  getPublishedOutletFeedback,
  isOutletBuilderBusy,
} from "@/components/vendor/outlet-builder-ui";
import {
  BUILDER_PALETTE_GROUPS,
  BUILDER_PALETTE,
} from "@/components/vendor/outlet-builder-palette";

describe("outlet builder UI rules", () => {
  it("keeps preview, add-elements, and edit panels available as mobile tabs", () => {
    const source = readFileSync(resolve(process.cwd(), "components/vendor/outlet-page-builder.tsx"), "utf8");

    expect(source).toContain('value="preview"');
    expect(source).toContain('value="blocks"');
    expect(source).toContain('value="edit"');
    expect(source).toContain('setMobilePanel("edit")');
    expect(source).toContain('void saveDraft("manual")');
    expect(source).toContain('setConfirmationAction("publish")');
  });

  it("uses explicit preview widths for desktop, tablet, and mobile", () => {
    expect(getBuilderViewportConfig("desktop").width).toBe(1120);
    expect(getBuilderViewportConfig("tablet").width).toBe(768);
    expect(getBuilderViewportConfig("mobile").width).toBe(390);
    expect(getBuilderViewportConfig("mobile").label).toBe("Mobile 390px");
  });

  it("duplicates a block with a fresh id while retaining its content", () => {
    const source = {
      id: "text-original",
      type: "text" as const,
      title: "Our story",
      body: "A local experience.",
      x: 0,
      y: 0,
      w: 6,
      h: 2,
    };

    const duplicate = duplicateOutletPageBlock(source);

    expect(duplicate).toMatchObject({
      type: "text",
      title: "Our story",
      body: "A local experience.",
    });
    expect(duplicate.id).not.toBe(source.id);
  });

  it("labels draft and published previews clearly", () => {
    expect(getBuilderPreviewLabel("draft")).toBe("Draft preview");
    expect(getBuilderPreviewLabel("published")).toBe("Published version");
  });

  it("explains publish, reset, and discard confirmations in the UI", () => {
    expect(getBuilderConfirmationCopy("publish")).toEqual({
      title: "Publish this draft?",
      body: "Customers will see these changes immediately on the public shop.",
      confirm: "Publish now",
    });
    expect(getBuilderConfirmationCopy("reset").confirm).toBe("Reset draft");
    expect(getBuilderConfirmationCopy("discard").confirm).toBe("Discard draft");
  });

  it("exposes dedicated Photo card and Photo & story tools", () => {
    expect(BUILDER_PALETTE.filter((item) => ["image", "image_text"].includes(item.type))).toEqual([
      expect.objectContaining({ type: "image", label: "Photo card" }),
      expect.objectContaining({ type: "image_text", label: "Photo & story" }),
    ]);
    expect(getBuilderBlockLabel("image")).toBe("Photo card");
    expect(getBuilderBlockLabel("image_text")).toBe("Photo card");
  });

  it("organizes builder tools into Story & Media, Commerce, Destination & Trust, and Utilities", () => {
    expect(BUILDER_PALETTE_GROUPS.map((group) => group.label)).toEqual([
      "Story & Media",
      "Commerce",
      "Destination & Trust",
      "Utilities",
    ]);
    expect(BUILDER_PALETTE_GROUPS[0].defaultOpen).toBe(true);
    expect(BUILDER_PALETTE_GROUPS.flatMap((group) => group.items).length).toBe(
      BUILDER_PALETTE.length,
    );
  });

  it("keeps the builder busy while publishing so close cannot interrupt it", () => {
    expect(isOutletBuilderBusy({ saving: false, publishing: true, discarding: false, closing: false })).toBe(true);
    expect(isOutletBuilderBusy({ saving: false, publishing: false, discarding: false, closing: false })).toBe(false);
  });

  it("creates a clear global message for a published outlet page", () => {
    expect(getPublishedOutletFeedback("KLCC", "12")).toBe(
      "KLCC shop page published successfully. Customer shop now uses version 12.",
    );
  });

  it("keeps all three desktop panes visible without Radix TabsContent data-[state=inactive]:hidden collapse", () => {
    const builderSource = readFileSync(
      resolve(process.cwd(), "components/vendor/outlet-page-builder.tsx"),
      "utf8",
    );
    expect(builderSource).not.toContain("data-[state=inactive]:hidden");
    expect(builderSource).toContain("studio-workbench");
    expect(builderSource).toContain("lg:flex lg:w-[256px]");
    expect(builderSource).toContain("lg:flex lg:w-[300px]");
  });

  it("never triggers setState inside SortableCanvasBlock ref registration", () => {
    const canvasSource = readFileSync(
      resolve(process.cwd(), "components/vendor/outlet-builder-canvas.tsx"),
      "utf8",
    );
    expect(canvasSource).not.toContain("setSelectedAnchor(");
    expect(canvasSource).toContain("onRegisterNode={registerBlockNode}");
    expect(canvasSource).toContain("hideSelectionRing");
  });

  it("guards floating toolbar against zero-rect anchors and header overlap", () => {
    const toolbarSource = readFileSync(
      resolve(process.cwd(), "components/outlet-studio/studio-floating-toolbar.tsx"),
      "utf8",
    );
    expect(toolbarSource).toContain("rect.width <= 0 || rect.height <= 0");
    expect(toolbarSource).toContain("hide(");
    expect(toolbarSource).toContain("refs.setReference");
  });

  it("wraps useSearchParams in a Suspense boundary on the standalone Studio route", () => {
    const studioPageSource = readFileSync(
      resolve(process.cwd(), "app/vendor/outlets/studio/page.tsx"),
      "utf8",
    );
    expect(studioPageSource).toContain("<Suspense");
  });

  it("uses CSS.Translate (not CSS.Transform) in SortableCanvasBlock to prevent drag distortion", () => {
    const canvasSource = readFileSync(
      resolve(process.cwd(), "components/vendor/outlet-builder-canvas.tsx"),
      "utf8",
    );
    expect(canvasSource).toContain("CSS.Translate.toString");
    expect(canvasSource).not.toContain("CSS.Transform.toString");
  });

  it("clamps narrow Product Showcase columns and binds live heading typography", () => {
    const rendererSource = readFileSync(
      resolve(process.cwd(), "components/outlet/outlet-block-renderer.tsx"),
      "utf8",
    );
    expect(rendererSource).toContain("maxProductColsForSpan");
    expect(rendererSource).toContain("resolveHeadingFontCss");
  });

  it("lets global Theme card framing cascade without template or default surface framing lock-in", () => {
    const templatesSource = readFileSync(
      resolve(process.cwd(), "lib/vendor/outlet-page-templates.ts"),
      "utf8",
    );
    const inspectorSource = readFileSync(
      resolve(process.cwd(), "components/vendor/outlet-builder-inspector.tsx"),
      "utf8",
    );
    expect(templatesSource).not.toContain("framing:");
    expect(inspectorSource).not.toContain("framing: theme.cardStyle");
  });

  it("prioritizes viewport-rendered column span and stretches equal-height cards without inline height:auto gaps", () => {
    const rendererSource = readFileSync(
      resolve(process.cwd(), "components/outlet/outlet-block-renderer.tsx"),
      "utf8",
    );
    const canvasSource = readFileSync(
      resolve(process.cwd(), "components/vendor/outlet-builder-canvas.tsx"),
      "utf8",
    );
    const builderSource = readFileSync(
      resolve(process.cwd(), "components/vendor/outlet-page-builder.tsx"),
      "utf8",
    );

    expect(rendererSource).toContain("const effectiveColSpan = w ?? fullBlock.colSpan");
    expect(rendererSource).not.toContain("height: 'auto'");
    expect(canvasSource).toContain("w={renderedBlockCols}");
    expect(canvasSource).toContain("selectedEffectiveMobileSpan");
    expect(builderSource).toContain("unlockSectionForCustomWidth");
  });

  it("hydrates live hotel profile (pending ?? live), scopes outlet vouchers, and wires canvas image drop uploads", () => {
    const builderSource = readFileSync(
      resolve(process.cwd(), "components/vendor/outlet-page-builder.tsx"),
      "utf8",
    );
    const canvasSource = readFileSync(
      resolve(process.cwd(), "components/vendor/outlet-builder-canvas.tsx"),
      "utf8",
    );
    const paletteSource = readFileSync(
      resolve(process.cwd(), "components/vendor/outlet-builder-palette.tsx"),
      "utf8",
    );

    expect(builderSource).toContain("hotelData?.pending ?? hotelData?.live");
    expect(builderSource).toContain("shopStay");
    expect(builderSource).toContain("!item.outlet_id || item.outlet_id === outletId");
    expect(builderSource).toContain("handleDropImageFile");
    expect(builderSource).toContain("onDropImageFile={(blockId, file) => void handleDropImageFile(blockId, file)}");
    expect(builderSource).toContain("sectionLayout={selectedSectionLayout}");
    expect(canvasSource).toContain("onDropImageFile");
    expect(canvasSource).toContain("selectedMoveState");
    expect(paletteSource).not.toContain("Page background presets");
  });

  it("prevents non-hotel Studio back-navigation loops and threads full outlet metadata", () => {
    const studioPageSource = readFileSync(
      resolve(process.cwd(), "app/vendor/outlets/studio/page.tsx"),
      "utf8",
    );
    const outletsPageSource = readFileSync(
      resolve(process.cwd(), "app/vendor/outlets/page.tsx"),
      "utf8",
    );

    expect(studioPageSource).toContain("outlet?.isAccommodationOutlet");
    expect(studioPageSource).toContain("outletEmail");
    expect(studioPageSource).toContain("outletOperatingHours");
    expect(outletsPageSource).toContain("wheelchair_accessible");
    expect(outletsPageSource).toContain("pet_friendly");
  });

  it("supports DB voucher enum types, 0% hero scrim removal, and reactive Shop media save toggle", () => {
    const rendererSource = readFileSync(
      resolve(process.cwd(), "components/outlet/outlet-block-renderer.tsx"),
      "utf8",
    );
    const pickerSource = readFileSync(
      resolve(process.cwd(), "components/outlet-studio/shop-media-picker-modal.tsx"),
      "utf8",
    );

    expect(rendererSource).toContain("voucher.voucher_type === 'percent'");
    expect(rendererSource).toContain("voucher.voucher_type === 'fixed'");
    expect(rendererSource).toContain("voucher.voucher_type === 'bogo'");
    expect(rendererSource).toContain("overlayOpacity > 0");
    expect(pickerSource).toContain("alsoSaveOverride ?? canSaveToShopPhotos");
  });

  it("syncs Inspector effective width & dark-surface badge, renders section styling, and binds vouchers in Shop Preview & Public Shop", () => {
    const inspectorSource = readFileSync(
      resolve(process.cwd(), "components/vendor/outlet-builder-inspector.tsx"),
      "utf8",
    );
    const pageRendererSource = readFileSync(
      resolve(process.cwd(), "components/outlet/outlet-page-renderer.tsx"),
      "utf8",
    );
    const shopPreviewSource = readFileSync(
      resolve(process.cwd(), "components/vendor/outlet-shop-preview.tsx"),
      "utf8",
    );
    const publicOutletSource = readFileSync(
      resolve(process.cwd(), "components/outlet/public-outlet-page.tsx"),
      "utf8",
    );
    const hotelEditorSource = readFileSync(
      resolve(process.cwd(), "components/vendor/hotel-profile-editor.tsx"),
      "utf8",
    );

    expect(inspectorSource).toContain("effectiveColSpan");
    expect(inspectorSource).toContain("Dark surface · White text");
    expect(inspectorSource).not.toContain("Auto dark text");
    expect(pageRendererSource).toContain("section.background");
    expect(pageRendererSource).toContain("section.paddingY");
    expect(shopPreviewSource).toContain("vouchers={vouchers}");
    // A page that was never published previews without the default blocks, as on the public page.
    expect(shopPreviewSource).toContain("published={preview.isPublished && preview.document.blocks.length > 0}");
    expect(readFileSync(resolve(process.cwd(), "components/vendor/outlet-page-builder.tsx"), "utf8").match(/<OutletPageRenderer\s+published\s/g)).toHaveLength(2);
    expect(shopPreviewSource).toContain("hotel.phone ?? outlet.phone");
    expect(publicOutletSource).toContain('from("vouchers")');
    expect(publicOutletSource).toContain("vouchers={publicVouchers}");
    expect(hotelEditorSource).toContain("CSS.Translate.toString");
    expect(hotelEditorSource).not.toContain("CSS.Transform.toString");
    expect(hotelEditorSource).toContain('role="alert"');
  });

  it("aligns Studio Product showcase cards with shared CardFrame / OutletMenu design (4 cols, PhotoRatingBadge, borderless, opt-in description)", () => {
    const rendererSource = readFileSync(
      resolve(process.cwd(), "components/outlet/outlet-block-renderer.tsx"),
      "utf8",
    );
    const builderSource = readFileSync(
      resolve(process.cwd(), "components/vendor/outlet-page-builder.tsx"),
      "utf8",
    );
    const schemaSource = readFileSync(
      resolve(process.cwd(), "lib/vendor/outlet-page-schema.ts"),
      "utf8",
    );
    const templatesSource = readFileSync(
      resolve(process.cwd(), "lib/vendor/outlet-page-templates.ts"),
      "utf8",
    );

    expect(rendererSource).toContain("<PhotoRatingBadge");
    expect(rendererSource).toContain("getOptionalDiscoveryCategoryLabelKey");
    expect(rendererSource).toContain("fullBlock.productShowDescription === true");
    expect(rendererSource).toContain("fullBlock.productShowBookingTag === true");
    expect(builderSource).toContain("ratingKnown: true");
    expect(schemaSource).toContain("base.productColumns = 4");
    expect(schemaSource).toContain("base.productShowDescription = false");
    expect(templatesSource).not.toContain("productColumns: 3");
  });

  it("uses full available width in Shop Preview instead of squeezing into max-w-[1160px]", () => {
    const shopPreviewSource = readFileSync(
      resolve(process.cwd(), "components/vendor/outlet-shop-preview.tsx"),
      "utf8",
    );
    expect(shopPreviewSource).not.toContain("max-w-[1160px]");
    expect(shopPreviewSource).toContain('className="w-full space-y-5"');
  });

  it("allows bottom and bottom-right corner resizing on content blocks to shrink compactly", () => {
    const canvasSource = readFileSync(
      resolve(process.cwd(), "components/vendor/outlet-builder-canvas.tsx"),
      "utf8",
    );
    const schemaSource = readFileSync(
      resolve(process.cwd(), "lib/vendor/outlet-page-schema.ts"),
      "utf8",
    );
    expect(canvasSource).toContain("canResizeVertically = block.type !== 'divider'");
    expect(canvasSource).toContain("alignSelf: previewBlock.heightMode === 'compact' ? 'start' : undefined");
    expect(schemaSource).toContain("heightMode: rawBlock.heightMode === 'compact' || rawBlock.heightMode === 'tall' ? rawBlock.heightMode : 'auto'");
  });

  it("portals non-standalone Studio to window.document.body inside .vendor-portal and locks background scroll", () => {
    const builderSource = readFileSync(
      resolve(process.cwd(), "components/vendor/outlet-page-builder.tsx"),
      "utf8",
    );
    expect(builderSource).toContain('import { createPortal } from "react-dom"');
    expect(builderSource).toContain("window.document.body");
    expect(builderSource).toContain('<div className="vendor-portal">{surface}</div>');
    expect(builderSource).toContain('window.document.body.style.overflow = "hidden"');
    expect(builderSource).not.toContain("createPortal(<div className=\"vendor-portal\">{surface}</div>, document.body)");
  });
});
