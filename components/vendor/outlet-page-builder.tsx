"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { arrayMove } from "@dnd-kit/sortable";
import { useTranslation } from "react-i18next";
import { useStudioLabel } from "@/lib/vendor/studio-labels";
import { ArrowLeftIcon } from "@solar-icons/react/linear/arrow-left";
import { MonitorIcon } from "@solar-icons/react/linear/monitor";
import { SmartphoneIcon } from "@solar-icons/react/linear/smartphone";
import { TabletIcon } from "@solar-icons/react/linear/tablet";
import { UndoLeftIcon } from "@solar-icons/react/linear/undo-left";
import { UndoRightIcon } from "@solar-icons/react/linear/undo-right";
import { SquareArrowRightUpIcon } from "@solar-icons/react/linear/square-arrow-right-up";
import { CloseIcon } from "@solar-icons/react/linear/close";
import { EyeIcon } from "@solar-icons/react/linear/eye";
import { MenuDotsIcon } from "@solar-icons/react/linear/menu-dots";
import { SidebarMinimalisticIcon } from "@solar-icons/react/linear/sidebar-minimalistic";
import { AltArrowDownIcon } from "@solar-icons/react/linear/alt-arrow-down";
import {
  duplicateOutletPageBlock,
  getBuilderBlockLabel,
  isOutletBuilderBusy,
  OUTLET_BUILDER_CLOSE_TRANSITION_MS,
  type BuilderConfirmationAction,
  type BuilderPreviewMode,
  type BuilderViewport,
} from "@/components/vendor/outlet-builder-ui";
import {
  getOutletBuilderDraftStorageKey,
  getOutletBuilderMediaUrls,
  OUTLET_BUILDER_AUTOSAVE_DELAY_MS,
  parseOutletBuilderLocalDraft,
  serializeOutletBuilderLocalDraft,
} from "@/components/vendor/outlet-builder-editing";
import { relationOne } from "@/lib/customer/outlet-shop";
import { getOutletShopHref } from "@/lib/customer/shop-navigation";
import {
  BLOCK_MIN_COL_SPAN,
  createDefaultOutletPageDocument,
  createOutletPageBlock,
  DEFAULT_OUTLET_THEME,
  migrateOutletLayout,
  reflowBlocksTo12Grid,
  type BlockHeightMode,
  type OutletPageBlock,
  type OutletPageBlockType,
  type OutletPageDocument,
  type OutletPageSection,
  type OutletPageTheme,
  type SectionLayoutMode,
} from "@/lib/vendor/outlet-page-schema";
import {
  applyStudioTemplate,
  type SectionPresetDefinition,
  type StudioTemplateId,
} from "@/lib/vendor/outlet-page-templates";
import type { AspectRatioPreset } from "@/lib/vendor/outlet-grid";
import { useAiDraftOutcome } from "@/hooks/use-ai-draft-outcome";
import { requestErrorMessage } from "@/lib/request-error-message";
import { AUTO_COVER_ASSET_ID } from "@/lib/vendor/outlet-cover";
import { hasBrokenOutletLink } from "@/lib/vendor/outlet-link";
import { sanitizeOutletPageProductSelections } from "@/lib/vendor/product-scope";
import {
  createHistory,
  isDocumentDirty,
  type History,
} from "@/components/vendor/outlet-builder-history";
import OutletBuilderCanvas from "@/components/vendor/outlet-builder-canvas";
import OutletBuilderInspector, {
  type HeroAiDraft,
} from "@/components/vendor/outlet-builder-inspector";
import OutletBuilderPalette, {
  type PaletteSidebarTab,
} from "@/components/vendor/outlet-builder-palette";
import { ShopMediaPickerModal } from "@/components/outlet-studio/shop-media-picker-modal";
import { OutletPageRenderer } from "@/components/outlet/outlet-page-renderer";
import type {
  OutletRendererOutlet,
  OutletRendererVoucher,
} from "@/components/outlet/outlet-block-types";
import { useActionFeedback } from "@/components/providers/action-feedback";
import { useAuth } from "@/hooks/use-auth";
import { useAppDialog } from "@/components/providers/app-dialog";
import { fetchAllPages } from "@/lib/export-csv";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";

/**
 * Custom PointerSensor that respects `data-no-dnd="true"` and native form/editing controls
 * so resize handles, inline text editing, and toolbar buttons never accidentally start drags.
 */
class StudioPointerSensor extends PointerSensor {
  static activators = [
    {
      eventName: "onPointerDown" as const,
      handler: ({ nativeEvent }: { nativeEvent: PointerEvent }) => {
        if (nativeEvent.button !== 0) return false;
        const target = nativeEvent.target as HTMLElement | null;
        if (!target) return true;
        if (
          target.closest(
            '[data-no-dnd="true"], input, textarea, select, button, a, [contenteditable="true"]',
          )
        ) {
          return false;
        }
        return true;
      },
    },
  ];
}

interface Props {
  vendorId: string;
  outletId: string;
  outletName: string;
  outletAddress?: string | null;
  outletCity?: string | null;
  outletState?: string | null;
  outletPhone?: string | null;
  outletEmail?: string | null;
  outletOperatingHours?: unknown;
  outletWheelchairAccessible?: boolean | null;
  outletPetFriendly?: boolean | null;
  standalone?: boolean;
  readOnly?: boolean;
  /** AI drafts of the outlet page are for the vendor owner. */
  canDraftWithAi: boolean;
  /** Where the back button leads: the manager's shop preview or the owner's outlet list. */
  backLabel?: "shop" | "outlets";
  onClose: () => void;
}

interface Product {
  id: string;
  name: string;
  description?: string | null;
  product_type?: string | null;
  requires_booking?: boolean;
  base_price: number;
  cover_url?: string | null;
  rating?: number;
  reviews?: number;
  ratingKnown?: boolean;
  categories?:
    | { name?: string | null; slug?: string | null }
    | { name?: string | null; slug?: string | null }[]
    | null;
  category?: string | null;
  category_slug?: string | null;
  status?: string | null;
  review_status?: string | null;
}

type MediaPickerTarget =
  | { kind: "hero" }
  | { kind: "block"; blockId: string }
  | { kind: "surface"; blockId: string }
  | { kind: "gallery"; index?: number };

const subscribeNoop = () => () => {};
const getIsClient = () => true;
const getIsServer = () => false;

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (target.isContentEditable) return true;
  return Boolean(target.closest('[contenteditable="true"]'));
}

function ensureSections(doc: OutletPageDocument): OutletPageSection[] {
  if (doc.sections && doc.sections.length > 0) return doc.sections;
  return [
    {
      id: "section-main",
      layout: "bento",
      blockIds: doc.blocks.map((b) => b.id),
      paddingY: "md",
    },
  ];
}

/**
 * When a merchant explicitly customizes a block's width while its parent section is
 * locked to `split` or `full-bleed`, atomically unlock that section to `bento` while
 * preserving sibling blocks at their current visible width (`6` for `split`, `12` for
 * `full-bleed`) so the edited block resizes immediately on the first click.
 */
function unlockSectionForCustomWidth(
  current: OutletPageDocument,
  blockId: string,
  onlyWhenFullBleed = false,
): { sections: OutletPageSection[]; blocks: OutletPageBlock[]; unlocked: boolean } {
  const sections = ensureSections(current);
  const owner = sections.find((section) => section.blockIds.includes(blockId));
  if (!owner || owner.layout === "bento") {
    return { sections, blocks: current.blocks, unlocked: false };
  }
  if (onlyWhenFullBleed && owner.layout !== "full-bleed") {
    return { sections, blocks: current.blocks, unlocked: false };
  }
  const siblingSpan = owner.layout === "split" ? 6 : 12;
  const ownerIds = new Set(owner.blockIds);
  const nextSections = sections.map((section) =>
    section.id === owner.id
      ? { ...section, layout: "bento" as SectionLayoutMode }
      : section,
  );
  const nextBlocks = current.blocks.map((block) => {
    if (block.id === blockId || !ownerIds.has(block.id)) return block;
    const minCol = BLOCK_MIN_COL_SPAN[block.type] ?? 3;
    const preservedSpan = Math.max(minCol, siblingSpan);
    return { ...block, colSpan: preservedSpan, w: preservedSpan };
  });
  return { sections: nextSections, blocks: nextBlocks, unlocked: true };
}

function resolveSafeSelection(
  doc: OutletPageDocument,
  currentId: string | null,
): string | null {
  if (!currentId) return null;
  if (currentId === doc.hero.id) return doc.hero.id;
  if (doc.blocks.some((block) => block.id === currentId)) return currentId;
  return doc.hero.id;
}

export default function OutletPageBuilder({
  vendorId,
  outletId,
  outletName,
  outletAddress,
  outletCity,
  outletState,
  outletPhone,
  outletEmail,
  outletOperatingHours,
  outletWheelchairAccessible,
  outletPetFriendly,
  standalone = false,
  readOnly = false,
  canDraftWithAi,
  backLabel = "shop",
  onClose,
}: Props) {
  const { t, i18n } = useTranslation("vendor");
  const { shopLabel, activeWorkspace } = useAuth();
  const studioLabel = useStudioLabel();
  const { t: tCommon } = useTranslation("common");

  const historyRef = useRef<History<OutletPageDocument> | null>(null);
  const [document, setDocument] = useState<OutletPageDocument>(() =>
    createDefaultOutletPageDocument(outletName),
  );
  const latestDocumentRef = useRef<OutletPageDocument>(document);
  useEffect(() => {
    latestDocumentRef.current = document;
  }, [document]);
  const [savedBaseline, setSavedBaseline] = useState<OutletPageDocument>(() =>
    createDefaultOutletPageDocument(outletName),
  );
  const [products, setProducts] = useState<Product[]>([]);
  // Customers only see approved, active listings, so the canvas and the picker offer the same ones.
  const liveProducts = useMemo(
    () => products.filter((product) => product.status === "active" && product.review_status === "approved"),
    [products],
  );
  const [vouchers, setVouchers] = useState<OutletRendererVoucher[]>([]);
  const [shopPhotos, setShopPhotos] = useState<string[]>([]);
  const [shopAbout, setShopAbout] = useState<string>("");
  const [shopStay, setShopStay] = useState<OutletRendererOutlet["stay"] | undefined>(undefined);
  const [hasHotelProfile, setHasHotelProfile] = useState(false);

  const [heroAiDraft, setHeroAiDraft] = useState<HeroAiDraft | null>(null);
  const [heroAiBusy, setHeroAiBusy] = useState(false);
  const [heroAiError, setHeroAiError] = useState<string | null>(null);
  const heroAiOutcome = useAiDraftOutcome(vendorId);

  const [selectedBlockId, setSelectedBlockId] = useState<string | null>("hero");
  const [view, setView] = useState<BuilderViewport>(() => {
    if (typeof window === "undefined") return "desktop";
    if (window.matchMedia("(max-width: 639px)").matches) return "mobile";
    if (window.matchMedia("(max-width: 1023px)").matches) return "tablet";
    return "desktop";
  });
  const [mobilePanel, setMobilePanel] = useState<"preview" | "blocks" | "edit">(
    "preview",
  );
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarTab, setSidebarTab] = useState<PaletteSidebarTab>("blocks");

  const [draftVersion, setDraftVersion] = useState(0);
  const [publishedDocument, setPublishedDocument] =
    useState<OutletPageDocument | null>(null);
  const [publishedAt, setPublishedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const [closing, setClosing] = useState(false);
  const [error, setError] = useState("");
  const [historyState, setHistoryState] = useState({
    canUndo: false,
    canRedo: false,
  });

  const [previewMode, setPreviewMode] = useState<BuilderPreviewMode | null>(
    null,
  );
  const [previewMenuOpen, setPreviewMenuOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [confirmationAction, setConfirmationAction] =
    useState<BuilderConfirmationAction | null>(null);
  const [mediaPickerTarget, setMediaPickerTarget] =
    useState<MediaPickerTarget | null>(null);
  const [quickInsertOpen, setQuickInsertOpen] = useState(false);
  const [portalContainer, setPortalContainer] = useState<HTMLDivElement | null>(
    null,
  );
  const [activeDragLabel, setActiveDragLabel] = useState<string | null>(null);
  const [deleteToast, setDeleteToast] = useState<{ label: string } | null>(null);
  const deleteToastTimerRef = useRef<number | null>(null);

  const draftStorageKey = getOutletBuilderDraftStorageKey(vendorId, outletId);
  const { showFeedback } = useActionFeedback();
  const { confirm } = useAppDialog();

  const sensors = useSensors(
    useSensor(StudioPointerSensor, {
      activationConstraint: { distance: 6 },
    }),
  );

  const dirty = useMemo(
    () => !loading && isDocumentDirty(document, savedBaseline),
    [document, loading, savedBaseline],
  );

  const outletContext = useMemo<OutletRendererOutlet>(
    () => ({
      id: outletId,
      name: outletName,
      address: outletAddress,
      city: outletCity,
      state: outletState,
      phone: outletPhone,
      email: outletEmail,
      operating_hours: outletOperatingHours,
      wheelchair_accessible: outletWheelchairAccessible,
      pet_friendly: outletPetFriendly,
      shopPhotos: shopPhotos.length ? shopPhotos : undefined,
      ...(shopStay ? { stay: shopStay } : {}),
    }),
    [
      outletAddress,
      outletCity,
      outletEmail,
      outletId,
      outletName,
      outletOperatingHours,
      outletPetFriendly,
      outletPhone,
      outletState,
      outletWheelchairAccessible,
      shopPhotos,
      shopStay,
    ],
  );

  function syncHistoryState() {
    setHistoryState({
      canUndo: Boolean(historyRef.current?.canUndo),
      canRedo: Boolean(historyRef.current?.canRedo),
    });
  }

  // Initial parallel data hydration: Page, Products, Vouchers, Official Shop Profile & Photos
  useEffect(() => {
    let active = true;
    Promise.all([
      fetch(`/api/vendors/${vendorId}/outlets/${outletId}/page`, {
        cache: "no-store",
      }).then(async (response) => {
        const payload = await response.json();
        if (!response.ok)
          throw new Error(payload.error?.message || t("builder.loadFailed"));
        return payload.data;
      }),
      fetchAllPages<Product>(`/api/vendors/${vendorId}/products`, new URLSearchParams({ outlet_id: outletId }))
        .then((items) => ({ data: { items }, error: false }))
        // The error keeps the saved product picks: an incomplete list must not remove them from the page.
        .catch(() => ({ data: { items: [] as Product[] }, error: true })),
      fetchAllPages<{ id: string }>(`/api/vendors/${vendorId}/vouchers`, new URLSearchParams({ status: "active" }))
        .then((items) => ({ data: { items } }))
        .catch(() => ({ data: { items: [] } })),
      fetch(`/api/vendors/${vendorId}/outlets/${outletId}/hotel-profile`, {
        cache: "no-store",
      })
        .then((response) => (response.ok ? response.json() : null))
        .catch(() => null),
    ])
      .then(([page, productPayload, voucherPayload, hotelPayload]) => {
        if (!active) return;

        const hotelData = hotelPayload?.data as
          | {
              isHotel?: boolean;
              live?: {
                about?: string;
                checkInTime?: string;
                checkOutTime?: string;
                policies?: string;
                photos?: unknown[];
                amenityCodes?: string[];
              };
              pending?: {
                about?: string;
                checkInTime?: string;
                checkOutTime?: string;
                policies?: string;
                photos?: unknown[];
                amenityCodes?: string[];
              } | null;
              amenities?: Array<{
                code: string;
                label_en: string;
                label_ms: string;
                label_zh: string;
                icon: string;
              }>;
              photos?: unknown[];
              about?: string;
            }
          | undefined;
        const isHotel = Boolean(hotelData?.isHotel);
        const activeProfile = isHotel ? (hotelData?.pending ?? hotelData?.live ?? null) : null;
        const rawPhotos = Array.isArray(activeProfile?.photos)
          ? activeProfile.photos
          : Array.isArray(hotelData?.photos)
            ? hotelData.photos
            : [];
        const loadedPhotos: string[] = rawPhotos.filter(
          (url: unknown): url is string => typeof url === "string" && Boolean(url),
        );
        const loadedAbout: string =
          typeof activeProfile?.about === "string"
            ? activeProfile.about
            : typeof hotelData?.about === "string"
              ? hotelData.about
              : "";
        const activeLang = i18n.resolvedLanguage ?? i18n.language;
        const selectedCodes = Array.isArray(activeProfile?.amenityCodes)
          ? activeProfile.amenityCodes
          : [];
        const localizedAmenities = Array.isArray(hotelData?.amenities)
          ? hotelData.amenities
              .filter((amenity) => selectedCodes.includes(amenity.code))
              .map((amenity) => ({
                code: amenity.code,
                label:
                  activeLang === "ms"
                    ? amenity.label_ms
                    : activeLang === "zh-CN"
                      ? amenity.label_zh
                      : amenity.label_en,
                icon: amenity.icon,
              }))
          : [];
        setShopPhotos(loadedPhotos);
        setShopAbout(loadedAbout);
        setHasHotelProfile(isHotel);
        setShopStay(
          isHotel && activeProfile
            ? {
                checkIn: "",
                checkOut: "",
                nights: 1,
                rooms: 1,
                adults: 2,
                checkInTime: activeProfile.checkInTime || null,
                checkOutTime: activeProfile.checkOutTime || null,
                policies: activeProfile.policies || null,
                about: loadedAbout.trim() || null,
                photos: loadedPhotos.map((url) => ({ url })),
                amenities: localizedAmenities,
                rating: 0,
                reviews: 0,
              }
            : undefined,
        );

        const loadedProducts: Product[] = (productPayload?.data?.items || []).map(
          (product: Product) => {
            const category = relationOne(product.categories);
            return {
              ...product,
              base_price: Number(product.base_price),
              category: category?.name ?? product.category ?? null,
              category_slug: category?.slug ?? product.category_slug ?? null,
              rating: Number(product.rating ?? 0),
              reviews: Number(product.reviews ?? 0),
              ratingKnown: true,
            };
          },
        );
        setProducts(loadedProducts);

        const loadedVouchers: OutletRendererVoucher[] = (
          voucherPayload?.data?.items || []
        )
          .filter(
            (item: Record<string, unknown> | null | undefined): item is Record<string, unknown> =>
              item != null && (!item.outlet_id || item.outlet_id === outletId),
          )
          .slice(0, 6)
          .map((item: Record<string, unknown>) => {
            const rawDiscount = item.discount_value != null ? Number(item.discount_value) : NaN;
            const rawMinSpend = item.min_spend != null ? Number(item.min_spend) : NaN;
            return {
              id: String(item.id || ""),
              code: String(item.code || ""),
              name: String(item.name || item.title || item.code || ""),
              voucher_type:
                typeof item.voucher_type === "string"
                  ? item.voucher_type
                  : typeof item.discount_type === "string"
                    ? item.discount_type
                    : null,
              discount_value: Number.isFinite(rawDiscount) ? rawDiscount : null,
              min_spend: Number.isFinite(rawMinSpend) ? rawMinSpend : null,
              valid_until:
                typeof item.valid_until === "string" ? item.valid_until : null,
              status: typeof item.status === "string" ? item.status : "active",
            };
          });
        setVouchers(loadedVouchers);

        const rawServerDraft = page?.draft;
        const serverDraftVersion = Number(page?.draftVersion || 0);
        const localDraft = parseOutletBuilderLocalDraft(
          window.localStorage.getItem(draftStorageKey),
        );
        const canRecover =
          localDraft?.pending === true &&
          localDraft.draftVersion === serverDraftVersion;

        let initialDoc: OutletPageDocument;
        if (canRecover && localDraft?.document) {
          initialDoc = migrateOutletLayout(localDraft.document);
        } else if (rawServerDraft) {
          initialDoc = migrateOutletLayout(rawServerDraft);
          // Prefill Hero Cover from official Shop library if missing
          if (!initialDoc.hero.imageUrl && loadedPhotos[0]) {
            initialDoc = {
              ...initialDoc,
              hero: { ...initialDoc.hero, imageUrl: loadedPhotos[0], assetId: AUTO_COVER_ASSET_ID },
            };
          }
        } else {
          // Zero blank start: pre-populate with live Shop real data
          initialDoc = applyStudioTemplate(
            "bento-grid-pro",
            {
              outletName,
              coverPhotoUrl: loadedPhotos[0],
              galleryUrls: loadedPhotos,
              about: loadedAbout,
              phone: outletPhone || undefined,
              address: outletAddress || undefined,
              city: outletCity || undefined,
              state: outletState || undefined,
              productIds: loadedProducts
                .filter((p) => p.status === "active" && p.review_status === "approved")
                .map((p) => p.id),
            },
            null,
            "replace",
          );
        }

        const canSanitizeProducts =
          !productPayload?.error && Array.isArray(productPayload?.data?.items);
        const safeDocument = canSanitizeProducts
          ? sanitizeOutletPageProductSelections(
              initialDoc,
              new Set(loadedProducts.map((p) => p.id)),
            )
          : initialDoc;

        const serverBaseline = rawServerDraft
          ? migrateOutletLayout(rawServerDraft)
          : safeDocument;

        setDocument(safeDocument);
        setSavedBaseline(canRecover ? serverBaseline : safeDocument);
        historyRef.current = createHistory(safeDocument);
        syncHistoryState();
        setDraftVersion(serverDraftVersion);
        setPublishedDocument(
          page?.isPublished && page.published
            ? migrateOutletLayout(page.published)
            : null,
        );
        setPublishedAt(page?.publishedAt || null);
        if (localDraft?.pending && !canRecover) {
          window.localStorage.removeItem(draftStorageKey);
        }
        setSelectedBlockId(safeDocument.hero.id);
      })
      .catch((reason) => {
        if (active) {
          setError(
            requestErrorMessage(reason, t("builder.loadFailed")),
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [
    draftStorageKey,
    i18n.language,
    i18n.resolvedLanguage,
    outletAddress,
    outletCity,
    outletId,
    outletName,
    outletPhone,
    outletState,
    t,
    vendorId,
  ]);

  // Local backup persistence while dirty
  useEffect(() => {
    if (readOnly || loading || !dirty) return;
    const timeout = window.setTimeout(() => {
      window.localStorage.setItem(
        draftStorageKey,
        serializeOutletBuilderLocalDraft(document, draftVersion),
      );
    }, 300);
    return () => window.clearTimeout(timeout);
  }, [document, draftStorageKey, draftVersion, dirty, loading, readOnly]);

  // Browser leave protection
  useEffect(() => {
    if (readOnly || !dirty) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [dirty, readOnly]);

  // Dismiss dropdown menus on outside click
  useEffect(() => {
    if (!previewMenuOpen && !moreMenuOpen) return;
    const closeMenus = () => {
      setPreviewMenuOpen(false);
      setMoreMenuOpen(false);
    };
    window.addEventListener("click", closeMenus);
    return () => window.removeEventListener("click", closeMenus);
  }, [moreMenuOpen, previewMenuOpen]);

  // Lock background page scroll while non-standalone Studio overlay is open
  useEffect(() => {
    if (standalone || typeof window === "undefined") return;
    const previousOverflow = window.document.body.style.overflow;
    window.document.body.style.overflow = "hidden";
    return () => {
      window.document.body.style.overflow = previousOverflow;
    };
  }, [standalone]);

  const commit = useCallback(
    (next: OutletPageDocument, coalesceKey?: string) => {
      if (readOnly) return;
      if (!historyRef.current) historyRef.current = createHistory(next);
      else historyRef.current.commit(next, coalesceKey);
      latestDocumentRef.current = next;
      syncHistoryState();
      setDocument(next);
      setError("");
    },
    [readOnly],
  );

  const updateDocument = useCallback(
    (
      updater: (current: OutletPageDocument) => OutletPageDocument,
      coalesceKey?: string,
    ) => {
      if (readOnly) return;
      const current = historyRef.current?.state ?? document;
      commit(updater(current), coalesceKey);
    },
    [commit, document, readOnly],
  );

  const endInlineEdit = useCallback(() => {
    historyRef.current?.endCoalescedCommit();
  }, []);

  const undo = useCallback(() => {
    if (!historyRef.current?.canUndo) return;
    const prev = historyRef.current.undo();
    setDocument(prev);
    setSelectedBlockId((sel) => resolveSafeSelection(prev, sel));
    syncHistoryState();
  }, []);

  const redo = useCallback(() => {
    if (!historyRef.current?.canRedo) return;
    const next = historyRef.current.redo();
    setDocument(next);
    setSelectedBlockId((sel) => resolveSafeSelection(next, sel));
    syncHistoryState();
  }, []);

  const addBlock = useCallback(
    (
      type: OutletPageBlockType,
      options?: {
        sectionId?: string;
        targetBlockId?: string;
        placement?: "before" | "after" | "left" | "right";
      },
    ) => {
      const created = createOutletPageBlock(type);
      // Prefill photo blocks with official Shop cover photo if available
      if ((type === "image" || type === "image_text") && shopPhotos[0]) {
        created.imageUrl = shopPhotos[0];
        created.image = shopPhotos[0];
        created.assetId = `shop:0:${shopPhotos[0]}`;
      }

      updateDocument((current) => {
        const sections = ensureSections(current).map((s) => ({
          ...s,
          blockIds: [...s.blockIds],
        }));

        let targetSection =
          sections.find((s) => s.id === options?.sectionId) ??
          (options?.targetBlockId
            ? sections.find((s) => s.blockIds.includes(options.targetBlockId!))
            : undefined) ??
          sections[sections.length - 1];

        if (!targetSection) {
          targetSection = {
            id: "section-main",
            layout: "bento",
            blockIds: [],
            paddingY: "md",
          };
          sections.push(targetSection);
        }

        let nextBlocks = [...current.blocks];
        const blockToInsert: OutletPageBlock = {
          ...created,
          sectionId: targetSection.id,
        };

        if (options?.targetBlockId) {
          const targetIdx = targetSection.blockIds.indexOf(options.targetBlockId);
          if (targetIdx >= 0) {
            // Magnetic side-by-side split (6 + 6) when dropped on left/right edge
            if (options.placement === "left" || options.placement === "right") {
              const targetBlock = nextBlocks.find(
                (b) => b.id === options.targetBlockId,
              );
              const targetMin = targetBlock
                ? BLOCK_MIN_COL_SPAN[targetBlock.type] ?? 3
                : 4;
              const newMin = BLOCK_MIN_COL_SPAN[blockToInsert.type] ?? 3;
              const targetCol = Math.max(targetMin, 6);
              const newCol = Math.max(newMin, Math.min(6, 12 - targetCol));
              nextBlocks = nextBlocks.map((b) =>
                b.id === options.targetBlockId
                  ? { ...b, colSpan: targetCol, w: targetCol }
                  : b,
              );
              blockToInsert.colSpan = newCol;
              blockToInsert.w = newCol;
            }
            const insertAt =
              options.placement === "before" || options.placement === "left"
                ? targetIdx
                : targetIdx + 1;
            targetSection.blockIds.splice(insertAt, 0, blockToInsert.id);
          } else {
            targetSection.blockIds.push(blockToInsert.id);
          }
        } else {
          targetSection.blockIds.push(blockToInsert.id);
        }

        const orderedBlocks = sections
          .flatMap((s) => s.blockIds)
          .map((id) =>
            id === blockToInsert.id
              ? blockToInsert
              : nextBlocks.find((b) => b.id === id),
          )
          .filter((b): b is OutletPageBlock => Boolean(b));

        return {
          ...current,
          sections,
          blocks: reflowBlocksTo12Grid(orderedBlocks),
        };
      });

      setSelectedBlockId(created.id);
      setMobilePanel("edit");
    },
    [shopPhotos, updateDocument],
  );

  const deleteBlock = useCallback(
    (blockId: string) => {
      const target = document.blocks.find((b) => b.id === blockId);
      if (!target) return;

      updateDocument((current) => {
        const remaining = current.blocks.filter((b) => b.id !== blockId);
        const sections = ensureSections(current).map((s) => ({
          ...s,
          blockIds: s.blockIds.filter((id) => id !== blockId),
        }));
        return {
          ...current,
          sections,
          blocks: reflowBlocksTo12Grid(remaining),
        };
      });

      if (selectedBlockId === blockId) {
        setSelectedBlockId(null);
      }

      if (deleteToastTimerRef.current) {
        window.clearTimeout(deleteToastTimerRef.current);
      }
      setDeleteToast({ label: getBuilderBlockLabel(target.type) });
      deleteToastTimerRef.current = window.setTimeout(() => {
        setDeleteToast(null);
      }, 5000);
    },
    [document.blocks, selectedBlockId, updateDocument],
  );

  const duplicateBlock = useCallback(
    (blockId: string) => {
      const source = document.blocks.find((b) => b.id === blockId);
      if (!source) return;
      const cloned = duplicateOutletPageBlock(source);

      updateDocument((current) => {
        const sections = ensureSections(current).map((s) => {
          const idx = s.blockIds.indexOf(blockId);
          if (idx < 0) return s;
          const nextIds = [...s.blockIds];
          nextIds.splice(idx + 1, 0, cloned.id);
          return { ...s, blockIds: nextIds };
        });

        const nextBlocks = [...current.blocks, cloned];
        const ordered = sections
          .flatMap((s) => s.blockIds)
          .map((id) => nextBlocks.find((b) => b.id === id))
          .filter((b): b is OutletPageBlock => Boolean(b));

        return {
          ...current,
          sections,
          blocks: reflowBlocksTo12Grid(ordered),
        };
      });
      setSelectedBlockId(cloned.id);
    },
    [document.blocks, updateDocument],
  );

  const moveBlockStep = useCallback(
    (blockId: string, direction: "up" | "down", activeViewport: BuilderViewport) => {
      updateDocument((current) => {
        if (activeViewport === "mobile") {
          // Non-destructive mobile order override
          const sorted = [...current.blocks].sort((a, b) => {
            const oa = a.mobile?.order ?? current.blocks.indexOf(a);
            const ob = b.mobile?.order ?? current.blocks.indexOf(b);
            return oa - ob;
          });
          const idx = sorted.findIndex((b) => b.id === blockId);
          const swapIdx = direction === "up" ? idx - 1 : idx + 1;
          if (idx < 0 || swapIdx < 0 || swapIdx >= sorted.length) return current;
          const reordered = arrayMove(sorted, idx, swapIdx);
          const orderById = new Map(reordered.map((b, i) => [b.id, i]));
          return {
            ...current,
            blocks: current.blocks.map((b) => ({
              ...b,
              mobile: { ...b.mobile, order: orderById.get(b.id) },
            })),
          };
        }

        const sections = ensureSections(current).map((s) => {
          const idx = s.blockIds.indexOf(blockId);
          if (idx < 0) return s;
          const swapIdx = direction === "up" ? idx - 1 : idx + 1;
          if (swapIdx < 0 || swapIdx >= s.blockIds.length) return s;
          return { ...s, blockIds: arrayMove(s.blockIds, idx, swapIdx) };
        });

        const ordered = sections
          .flatMap((s) => s.blockIds)
          .map((id) => current.blocks.find((b) => b.id === id))
          .filter((b): b is OutletPageBlock => Boolean(b));

        return {
          ...current,
          sections,
          blocks: reflowBlocksTo12Grid(ordered),
        };
      });
    },
    [updateDocument],
  );

  const resizeBlock = useCallback(
    (
      blockId: string,
      updates: {
        colSpan?: number;
        minHeightPx?: number;
        aspectRatio?: AspectRatioPreset;
        heightMode?: BlockHeightMode;
      },
    ) => {
      updateDocument((current) => {
        const { sections, blocks: baseBlocks } = updates.colSpan !== undefined
          ? unlockSectionForCustomWidth(current, blockId)
          : { sections: ensureSections(current), blocks: current.blocks };
        const nextBlocks = baseBlocks.map((block) => {
          if (block.id !== blockId) return block;
          const nextCol = updates.colSpan ?? block.colSpan ?? block.w;
          return {
            ...block,
            colSpan: nextCol,
            w: nextCol,
            ...(updates.minHeightPx !== undefined
              ? { minHeightPx: updates.minHeightPx }
              : {}),
            ...(updates.aspectRatio !== undefined
              ? { aspectRatio: updates.aspectRatio }
              : {}),
            ...(updates.heightMode !== undefined
              ? { heightMode: updates.heightMode }
              : {}),
          };
        });
        return {
          ...current,
          sections,
          blocks: reflowBlocksTo12Grid(nextBlocks),
        };
      });
    },
    [updateDocument],
  );

  const updateBlockById = useCallback(
    (
      blockId: string,
      updates: Partial<OutletPageBlock>,
      coalesceKey?: string,
    ) => {
      updateDocument((current) => {
        const desktopWidthChanged =
          updates.colSpan !== undefined || updates.w !== undefined;
        const mobileHalfRequested = updates.mobile?.span === "half";
        const unlockedState = desktopWidthChanged
          ? unlockSectionForCustomWidth(current, blockId, false)
          : mobileHalfRequested
            ? unlockSectionForCustomWidth(current, blockId, true)
            : { sections: current.sections, blocks: current.blocks, unlocked: false };
        const needsReflow = desktopWidthChanged || unlockedState.unlocked;
        const mapped = unlockedState.blocks.map((block) => {
          if (block.id !== blockId) return block;
          const colSpan = updates.colSpan ?? updates.w ?? block.colSpan ?? block.w;
          return {
            ...block,
            ...updates,
            colSpan,
            w: colSpan,
          };
        });
        return {
          ...current,
          ...(unlockedState.unlocked ? { sections: unlockedState.sections } : {}),
          blocks: needsReflow ? reflowBlocksTo12Grid(mapped) : mapped,
        };
      }, coalesceKey);
    },
    [updateDocument],
  );

  const updateHero = useCallback(
    (updates: Record<string, unknown>, coalesceKey?: string) => {
      updateDocument(
        (current) => ({
          ...current,
          hero: { ...current.hero, ...updates },
        }),
        coalesceKey,
      );
    },
    [updateDocument],
  );

  const updateTheme = useCallback(
    (updates: Partial<OutletPageTheme>) => {
      updateDocument(
        (current) => ({
          ...current,
          ...(updates.fontPairing
            ? {
                fontFamily:
                  updates.fontPairing === "resort-editorial"
                    ? "Fraunces"
                    : "Plus Jakarta Sans",
              }
            : {}),
          theme: {
            ...(current.theme ?? DEFAULT_OUTLET_THEME),
            ...updates,
          },
        }),
        `theme:${Object.keys(updates).sort().join(",")}`,
      );
    },
    [updateDocument],
  );

  const handleDropImageFile = useCallback(
    async (blockId: string, file: File) => {
      if (readOnly) return;
      const form = new FormData();
      form.append("file", file);
      form.append("kind", "image");
      try {
        const response = await fetch(`/api/vendors/${vendorId}/media/upload`, {
          method: "POST",
          body: form,
        });
        const payload = (await response.json().catch(() => ({}))) as {
          data?: { url?: string };
          error?: { message?: string };
        };
        if (!response.ok || !payload.data?.url) {
          throw new Error(payload.error?.message || t("studio.builder.imageUploadFailed"));
        }
        updateBlockById(blockId, {
          imageUrl: payload.data.url,
          image: payload.data.url,
        });
        showFeedback("success", t("studio.builder.photoUploaded"));
      } catch (reason) {
        showFeedback(
          "error",
          requestErrorMessage(reason, t("studio.builder.imageUploadFailed")),
        );
      }
    },
    [readOnly, showFeedback, t, updateBlockById, vendorId],
  );

  const updateDocumentMeta = useCallback(
    (
      updates: Partial<
        Pick<
          OutletPageDocument,
          "brandColour" | "fontFamily" | "seoTitle" | "seoDescription"
        >
      >,
    ) => {
      updateDocument(
        (current) => ({ ...current, ...updates }),
        `meta:${Object.keys(updates).sort().join(",")}`,
      );
    },
    [updateDocument],
  );

  const handleApplyTemplate = useCallback(
    (templateId: StudioTemplateId, mode: "remix" | "replace") => {
      updateDocument((current) =>
        applyStudioTemplate(
          templateId,
          {
            outletName,
            coverPhotoUrl: shopPhotos[0],
            galleryUrls: shopPhotos,
            about: shopAbout,
            phone: outletPhone || undefined,
            address: outletAddress || undefined,
            city: outletCity || undefined,
            state: outletState || undefined,
            productIds: liveProducts.map((p) => p.id),
          },
          current,
          mode,
        ),
      );
      setSelectedBlockId("hero");
    },
    [
      outletAddress,
      outletCity,
      outletName,
      outletPhone,
      outletState,
      liveProducts,
      shopAbout,
      shopPhotos,
      updateDocument,
    ],
  );

  const handleInsertSectionPreset = useCallback(
    (preset: SectionPresetDefinition) => {
      const seed = Date.now();
      const presetBlocks = preset.buildBlocks(seed, {
        outletName,
        coverPhotoUrl: shopPhotos[0],
        galleryUrls: shopPhotos,
        about: shopAbout,
        phone: outletPhone || undefined,
        address: outletAddress || undefined,
        city: outletCity || undefined,
        state: outletState || undefined,
      });
      const sectionId = `section-${preset.id}-${seed}`;
      const tagged = presetBlocks.map((b) => ({ ...b, sectionId }));

      updateDocument((current) => {
        const nextSections: OutletPageSection[] = [
          ...ensureSections(current),
          {
            id: sectionId,
            layout: preset.layout,
            blockIds: tagged.map((b) => b.id),
            paddingY: "md",
          },
        ];
        return {
          ...current,
          sections: nextSections,
          blocks: reflowBlocksTo12Grid([...current.blocks, ...tagged]),
        };
      });
      if (tagged[0]) setSelectedBlockId(tagged[0].id);
    },
    [
      outletAddress,
      outletCity,
      outletName,
      outletPhone,
      outletState,
      shopAbout,
      shopPhotos,
      updateDocument,
    ],
  );

  const handleSyncMobileWithDesktop = useCallback(() => {
    updateDocument((current) => ({
      ...current,
      blocks: current.blocks.map((block) => {
        if (!block.mobile) return block;
        const copy = { ...block };
        delete copy.mobile;
        return copy;
      }),
    }));
  }, [updateDocument]);

  // @dnd-kit drag handlers
  function handleDragStart(event: DragStartEvent) {
    const data = event.active.data.current as
      | { source?: string; blockType?: OutletPageBlockType; blockId?: string }
      | undefined;
    if (data?.source === "palette" && data.blockType) {
      setActiveDragLabel(getBuilderBlockLabel(data.blockType));
    } else if (data?.source === "canvas" && data.blockId) {
      const block = document.blocks.find((b) => b.id === data.blockId);
      setActiveDragLabel(block ? getBuilderBlockLabel(block.type) : "Block");
    }
  }

  function handleDragEnd(event: DragEndEvent) {
    setActiveDragLabel(null);
    const { active, over } = event;
    if (!over) return;

    const activeData = active.data.current as
      | { source?: string; blockType?: OutletPageBlockType; blockId?: string }
      | undefined;
    const overData = over.data.current as
      | { source?: string; sectionId?: string; blockId?: string }
      | undefined;

    // 1. Drag from Palette -> Canvas
    if (activeData?.source === "palette" && activeData.blockType) {
      if (overData?.source === "section" && overData.sectionId) {
        addBlock(activeData.blockType, { sectionId: overData.sectionId });
      } else if (overData?.source === "canvas" && overData.blockId) {
        addBlock(activeData.blockType, {
          targetBlockId: overData.blockId,
          placement: "after",
        });
      } else {
        addBlock(activeData.blockType);
      }
      return;
    }

    // 2. Reorder within Canvas
    if (activeData?.source === "canvas" && active.id !== over.id) {
      const activeId = String(active.id);
      const overId = String(over.id);

      updateDocument((current) => {
        if (view === "mobile" && overData?.source === "canvas") {
          const sorted = [...current.blocks].sort((a, b) => {
            const oa = a.mobile?.order ?? current.blocks.indexOf(a);
            const ob = b.mobile?.order ?? current.blocks.indexOf(b);
            return oa - ob;
          });
          const oldIndex = sorted.findIndex((b) => b.id === activeId);
          const newIndex = sorted.findIndex((b) => b.id === overId);
          if (oldIndex < 0 || newIndex < 0) return current;
          const reordered = arrayMove(sorted, oldIndex, newIndex);
          const orderById = new Map(reordered.map((b, i) => [b.id, i]));
          return {
            ...current,
            blocks: current.blocks.map((b) => ({
              ...b,
              mobile: { ...b.mobile, order: orderById.get(b.id) },
            })),
          };
        }

        const sections = ensureSections(current).map((s) => ({
          ...s,
          blockIds: [...s.blockIds],
        }));

        const sourceSection = sections.find((s) => s.blockIds.includes(activeId));
        if (!sourceSection) return current;

        let targetSection =
          overData?.source === "section"
            ? sections.find((s) => s.id === overData.sectionId)
            : sections.find((s) => s.blockIds.includes(overId));
        if (!targetSection) targetSection = sourceSection;

        if (sourceSection.id === targetSection.id && overData?.source === "canvas") {
          const oldIdx = sourceSection.blockIds.indexOf(activeId);
          const newIdx = sourceSection.blockIds.indexOf(overId);
          if (oldIdx >= 0 && newIdx >= 0) {
            sourceSection.blockIds = arrayMove(
              sourceSection.blockIds,
              oldIdx,
              newIdx,
            );
          }
        } else {
          sourceSection.blockIds = sourceSection.blockIds.filter(
            (id) => id !== activeId,
          );
          const insertIdx =
            overData?.source === "canvas"
              ? targetSection.blockIds.indexOf(overId)
              : targetSection.blockIds.length;
          targetSection.blockIds.splice(
            insertIdx >= 0 ? insertIdx : targetSection.blockIds.length,
            0,
            activeId,
          );
        }

        const sectionByBlock = new Map<string, string>();
        sections.forEach((s) => s.blockIds.forEach((id) => sectionByBlock.set(id, s.id)));

        const orderedBlocks = sections
          .flatMap((s) => s.blockIds)
          .map<OutletPageBlock | null>((id) => {
            const found = current.blocks.find((b) => b.id === id);
            return found ? { ...found, sectionId: sectionByBlock.get(id) } : null;
          })
          .filter((b): b is OutletPageBlock => Boolean(b));

        return {
          ...current,
          sections,
          blocks: reflowBlocksTo12Grid(orderedBlocks),
        };
      });
    }
  }

  // Save / Publish / Discard / Reset
  const sendDraft = useCallback(
    async (mode: "manual" | "auto", expectedDraftVersion: number): Promise<number | null> => {
      if (readOnly) return null;
      setSaving(true);
      setError("");
      const docToSave = migrateOutletLayout(latestDocumentRef.current);
      const sentSnapshot = JSON.stringify(docToSave);
      try {
        const response = await fetch(
          `/api/vendors/${vendorId}/outlets/${outletId}/page`,
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              document: docToSave,
              expectedDraftVersion,
            }),
          },
        );
        const payload = await response.json();
        if (!response.ok)
          throw new Error(payload.error?.message || t("builder.saveFailed"));
        const saved = payload.data?.draft
          ? migrateOutletLayout(payload.data.draft)
          : docToSave;
        const savedVersion = Number(
          payload.data?.draftVersion || expectedDraftVersion + 1,
        );
        const unchangedWhileSaving =
          JSON.stringify(migrateOutletLayout(latestDocumentRef.current)) ===
          sentSnapshot;
        if (unchangedWhileSaving) {
          latestDocumentRef.current = saved;
          setDocument(saved);
        }
        setSavedBaseline(saved);
        setDraftVersion(savedVersion);
        setPublishedAt(payload.data?.publishedAt || publishedAt);
        if (mode === "auto") {
          window.localStorage.setItem(
            draftStorageKey,
            serializeOutletBuilderLocalDraft(
              saved,
              savedVersion,
              Date.now(),
              false,
            ),
          );
        } else {
          window.localStorage.removeItem(draftStorageKey);
          showFeedback("success", t("builder.savedPublishHint"));
        }
        return savedVersion;
      } catch (reason) {
        setError(
          requestErrorMessage(reason, t("builder.saveFailed")),
        );
        return null;
      } finally {
        setSaving(false);
      }
    },
    [
      draftStorageKey,
      outletId,
      publishedAt,
      readOnly,
      showFeedback,
      t,
      vendorId,
    ],
  );

  // Saves go one after another: two sent together carry the same version, and the second is refused.
  const saveInFlight = useRef<Promise<number | null> | null>(null);
  const saveDraft = useCallback(
    (mode: "manual" | "auto" = "manual"): Promise<number | null> => {
      const earlier = saveInFlight.current;
      const run = (async () => sendDraft(mode, (earlier ? await earlier : null) ?? draftVersion))();
      saveInFlight.current = run;
      void run.finally(() => { if (saveInFlight.current === run) saveInFlight.current = null; });
      return run;
    },
    [draftVersion, sendDraft],
  );

  // Debounced autosave
  useEffect(() => {
    if (readOnly || loading || !dirty || saving || publishing) return;
    const timeout = window.setTimeout(() => {
      if (!saving) void saveDraft("auto");
    }, OUTLET_BUILDER_AUTOSAVE_DELAY_MS);
    return () => window.clearTimeout(timeout);
  }, [document, dirty, loading, publishing, readOnly, saveDraft, saving]);

  // Global keyboard shortcuts (never hijack native input/textarea undo/redo/delete)
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      const meta = event.metaKey || event.ctrlKey;
      const editingInput = isEditableElement(event.target);

      if (!readOnly && meta && event.key.toLowerCase() === "s") {
        event.preventDefault();
        if (!saving && !publishing) void saveDraft("manual");
        return;
      }

      if (event.key === "Escape") {
        if (mediaPickerTarget) {
          setMediaPickerTarget(null);
          return;
        }
        if (previewMode) {
          setPreviewMode(null);
          return;
        }
        if (confirmationAction) {
          setConfirmationAction(null);
          return;
        }
        if (quickInsertOpen) {
          setQuickInsertOpen(false);
          return;
        }
        if (previewMenuOpen || moreMenuOpen) {
          setPreviewMenuOpen(false);
          setMoreMenuOpen(false);
          return;
        }
        if (!editingInput && selectedBlockId) {
          setSelectedBlockId(null);
        }
        return;
      }

      if (readOnly || editingInput) return;

      if (meta && event.key.toLowerCase() === "z") {
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
        return;
      }

      if (meta && event.key.toLowerCase() === "y") {
        event.preventDefault();
        redo();
        return;
      }

      if (meta && event.key.toLowerCase() === "d") {
        if (selectedBlockId && selectedBlockId !== document.hero.id) {
          event.preventDefault();
          duplicateBlock(selectedBlockId);
        }
        return;
      }

      if (event.key === "/" && !meta && !event.altKey) {
        event.preventDefault();
        setQuickInsertOpen(true);
        return;
      }

      if (
        (event.key === "Delete" || event.key === "Backspace") &&
        selectedBlockId &&
        selectedBlockId !== document.hero.id
      ) {
        event.preventDefault();
        deleteBlock(selectedBlockId);
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    confirmationAction,
    deleteBlock,
    document.hero.id,
    duplicateBlock,
    mediaPickerTarget,
    moreMenuOpen,
    previewMenuOpen,
    previewMode,
    publishing,
    quickInsertOpen,
    readOnly,
    redo,
    saveDraft,
    saving,
    selectedBlockId,
    undo,
  ]);

  async function publish() {
    if (readOnly) return;
    if (hasBrokenOutletLink(latestDocumentRef.current)) {
      setError(t("builder.linkInvalidPublish"));
      return;
    }
    setPublishing(true);
    setError("");
    try {
      const savedVersion = await saveDraft("auto");
      if (savedVersion === null) return;
      const response = await fetch(
        `/api/vendors/${vendorId}/outlets/${outletId}/page/publish`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ expectedDraftVersion: savedVersion }),
        },
      );
      const payload = await response.json();
      if (!response.ok)
        throw new Error(payload.error?.message || t("builder.publishFailed"));
      const nextPublished = payload.data?.published
        ? migrateOutletLayout(payload.data.published)
        : document;
      const nextDraft = payload.data?.draft
        ? migrateOutletLayout(payload.data.draft)
        : document;
      setPublishedDocument(nextPublished);
      setDocument(nextDraft);
      setSavedBaseline(nextDraft);
      setDraftVersion(Number(payload.data?.draftVersion || savedVersion));
      setPublishedAt(payload.data?.publishedAt || new Date().toISOString());
      window.localStorage.removeItem(draftStorageKey);
      const publishedVersion = payload.data?.publishedVersion || "latest";
      showFeedback(
        "success",
        t("builder.published", { outlet: outletName, version: publishedVersion }),
        5000,
      );
    } catch (reason) {
      const publishError =
        requestErrorMessage(reason, t("builder.publishFailed"));
      setError(publishError);
      showFeedback("error", publishError);
    } finally {
      setPublishing(false);
    }
  }

  async function discardDraft() {
    if (readOnly) return;
    setDiscarding(true);
    setError("");
    try {
      const response = await fetch(
        `/api/vendors/${vendorId}/outlets/${outletId}/page`,
        { method: "DELETE" },
      );
      const payload = await response.json();
      if (!response.ok)
        throw new Error(payload.error?.message || t("builder.discardFailed"));
      const resetDoc = migrateOutletLayout(
        payload.data?.draft ||
          publishedDocument ||
          createDefaultOutletPageDocument(outletName),
      );
      historyRef.current = createHistory(resetDoc);
      syncHistoryState();
      setDocument(resetDoc);
      setSavedBaseline(resetDoc);
      setDraftVersion(Number(payload.data?.draftVersion || draftVersion + 1));
      setPublishedDocument(
        payload.data?.published
          ? migrateOutletLayout(payload.data.published)
          : publishedDocument,
      );
      setPublishedAt(payload.data?.publishedAt || publishedAt);
      setSelectedBlockId(resetDoc.hero.id);
      window.localStorage.removeItem(draftStorageKey);
      showFeedback("success", t("builder.discarded"));
    } catch (reason) {
      setError(
        requestErrorMessage(reason, t("builder.discardFailed")),
      );
    } finally {
      setDiscarding(false);
    }
  }

  function resetToPublishedLocal() {
    if (readOnly || !publishedDocument) return;
    commit(migrateOutletLayout(publishedDocument));
    setSelectedBlockId(publishedDocument.hero.id);
    showFeedback("success", t("studio.builder.restoredPublished"));
  }

  async function generateHeroAiDraft() {
    heroAiOutcome.settle("discarded");
    setHeroAiBusy(true);
    setHeroAiError(null);
    setHeroAiDraft(null);
    try {
      const response = await fetch(`/api/vendors/${vendorId}/ai/content`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          surface: "outlet_page",
          outletId,
          heroTitle: document.hero.title,
          heroBody: document.hero.body,
          seoDescription: document.seoDescription || undefined,
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok)
        throw new Error(payload.error?.message || t("assistant.unavailable"));
      setHeroAiDraft(payload.data?.draft || null);
      heroAiOutcome.track(payload.data?.generationId);
    } catch (reason) {
      setHeroAiError(
        requestErrorMessage(reason, t("assistant.unavailable")),
      );
    } finally {
      setHeroAiBusy(false);
    }
  }

  async function closeBuilder() {
    if (isOutletBuilderBusy({ saving, publishing, discarding, closing })) return;
    if (dirty && !(await confirm(t("builder.closeConfirm")))) return;
    setClosing(true);
    window.setTimeout(onClose, OUTLET_BUILDER_CLOSE_TRANSITION_MS);
  }

  async function confirmRequestedAction() {
    const action = confirmationAction;
    setConfirmationAction(null);
    if (action === "publish") await publish();
    if (action === "discard") await discardDraft();
    if (action === "reset") resetToPublishedLocal();
  }

  const selectedBlock =
    selectedBlockId && selectedBlockId !== document.hero.id
      ? document.blocks.find((block) => block.id === selectedBlockId) ?? null
      : null;
  const selectedSectionLayout: SectionLayoutMode =
    (selectedBlock
      ? ensureSections(document).find((section) =>
          section.blockIds.includes(selectedBlock.id),
        )?.layout
      : undefined) ?? "bento";

  // Status dot + plain text (never a button pill)
  const statusIndicator = readOnly
    ? { dot: "bg-amber-500", text: t("studio.builder.readOnlyStatus") }
    : saving
      ? { dot: "bg-[#0F1B4C] dark:bg-primary animate-pulse", text: t("studio.builder.saving") }
      : dirty
        ? { dot: "bg-[#0F1B4C] dark:bg-primary", text: t("studio.builder.unsavedChanges") }
        : publishedAt
          ? { dot: "bg-[#10B981]", text: t("studio.builder.publishedStatus") }
          : { dot: "bg-[#9CA3AF] dark:bg-muted-foreground", text: t("studio.builder.draftSaved") };

  const isClient = useSyncExternalStore(subscribeNoop, getIsClient, getIsServer);
  const portalTarget = !standalone && isClient ? window.document.body : null;
  const renderSurface = (surface: ReactNode) =>
    portalTarget
      ? createPortal(<div className="vendor-portal">{surface}</div>, portalTarget)
      : surface;

  if (loading) {
    return renderSurface(
      <div className="fixed inset-0 z-[60] flex h-screen w-screen items-center justify-center bg-[#F6F7F9] text-sm text-[#6B7280] dark:bg-background dark:text-muted-foreground">
        {t("builder.loading")}
      </div>,
    );
  }

  return renderSurface(
    <div
      className={`studio-workbench ${
        standalone ? "relative h-screen w-screen" : "fixed inset-0 z-[60] h-screen w-screen"
      } flex flex-col overflow-hidden bg-[#F6F7F9] text-[#111827] transition-opacity duration-150 dark:bg-background dark:text-foreground ${
        closing ? "pointer-events-none opacity-0" : "opacity-100"
      }`}
    >
      {/* Top-level Portal container for Floating Toolbar */}
      <div ref={setPortalContainer} />

      {/* ===================================================================== */}
      {/* 52px Single-Row Minimal Top Bar                                       */}
      {/* ===================================================================== */}
      <header className="relative z-50 flex h-[52px] shrink-0 items-center justify-between gap-3 border-b border-[#E5E7EB] bg-[#FFFFFF] px-3 sm:px-4 dark:border-border dark:bg-card">
        {/* Left: Back to Shop + Sidebar Toggle + Breadcrumb + Plain Status */}
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={() => void closeBuilder()}
            disabled={saving || publishing || discarding || closing}
            title={backLabel === "outlets" ? t("studio.backToOutlets") : t("studio.backToShop")}
            aria-label={backLabel === "outlets" ? t("studio.backToOutlets") : t("studio.backToShop")}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-[#374151] transition hover:bg-[#F3F5F8] hover:text-[#0F1B4C] disabled:opacity-40 dark:text-foreground dark:hover:bg-secondary dark:hover:text-foreground"
          >
            <ArrowLeftIcon size={16} aria-hidden="true" />
            <span className="hidden sm:inline">{backLabel === "outlets" ? t("ui.outlets.title") : t("studio.shop")}</span>
          </button>

          {!readOnly && (
            <>
              <span className="hidden h-4 w-px bg-[#E5E7EB] lg:inline-block dark:bg-border" aria-hidden="true" />

              <button
                type="button"
                onClick={() => setSidebarOpen((open) => !open)}
                title={sidebarOpen ? t("studio.builder.collapseSidebar") : t("studio.builder.expandSidebar")}
                aria-label={sidebarOpen ? t("studio.builder.collapseSidebar") : t("studio.builder.expandSidebar")}
                aria-pressed={sidebarOpen}
                className={`hidden size-8 place-items-center rounded-lg transition lg:grid ${
                  sidebarOpen
                    ? "bg-[#F3F5F8] text-[#0F1B4C] dark:bg-secondary dark:text-foreground"
                    : "text-[#6B7280] hover:bg-[#F3F5F8] hover:text-[#0F1B4C] dark:text-muted-foreground dark:hover:bg-secondary dark:hover:text-foreground"
                }`}
              >
                <SidebarMinimalisticIcon size={16} aria-hidden="true" />
              </button>
            </>
          )}

          <div className="flex min-w-0 items-center gap-2">
            <span className="min-w-0 truncate text-sm font-semibold text-[#111827] dark:text-foreground">
              {shopLabel && <span className="block truncate text-[11px] font-medium leading-tight text-[#6B7280] dark:text-muted-foreground">{activeWorkspace?.vendorName}</span>}
              {outletName}
            </span>
            <span className="hidden text-xs text-[#9CA3AF] md:inline dark:text-muted-foreground">/</span>
            <span className="hidden text-xs font-medium text-[#6B7280] md:inline dark:text-muted-foreground">
              {t("studio.outletStudio")}
            </span>
          </div>

          <span className="ml-1 hidden items-center gap-1.5 text-xs text-[#6B7280] sm:inline-flex dark:text-muted-foreground">
            <span className={`size-1.5 rounded-full ${statusIndicator.dot}`} aria-hidden="true" />
            <span>{statusIndicator.text}</span>
          </span>
        </div>

        {/* Center: Viewport Segmented Switcher + Vertical Divider + Undo / Redo */}
        <div className="hidden items-center gap-2 md:flex">
          <div
            role="group"
            aria-label={t("studio.builder.previewViewport")}
            className="flex items-center rounded-lg bg-[#F3F5F8] p-0.5 dark:bg-secondary"
          >
            {([
              { id: "desktop" as const, label: t("studio.builder.viewportDesktop"), px: "1120px", icon: MonitorIcon },
              { id: "tablet" as const, label: t("studio.builder.viewportTablet"), px: "768px", icon: TabletIcon },
              { id: "mobile" as const, label: t("studio.builder.viewportMobile"), px: "390px", icon: SmartphoneIcon },
            ]).map(({ id, label, px, icon: Icon }) => {
              const active = view === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setView(id)}
                  title={`${label} (${px})`}
                  aria-label={`${label} (${px})`}
                  aria-pressed={active}
                  className={`inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition ${
                    active
                      ? "bg-[#FFFFFF] text-[#0F1B4C] shadow-xs dark:bg-card dark:text-foreground"
                      : "text-[#6B7280] hover:text-[#111827] dark:text-muted-foreground dark:hover:text-foreground"
                  }`}
                >
                  <Icon size={14} aria-hidden="true" />
                  <span className="hidden xl:inline">{label}</span>
                </button>
              );
            })}
          </div>

          {!readOnly && (
            <>
              <span className="h-4 w-px bg-[#E5E7EB] dark:bg-border" aria-hidden="true" />

              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  onClick={undo}
                  disabled={!historyState.canUndo}
                  title={t("studio.builder.undoShortcut")}
                  aria-label={t("builder.undo")}
                  className="grid size-8 place-items-center rounded-lg text-[#4B5563] transition hover:bg-[#F3F5F8] hover:text-[#0F1B4C] disabled:cursor-not-allowed disabled:opacity-35 dark:text-muted-foreground dark:hover:bg-secondary dark:hover:text-foreground"
                >
                  <UndoLeftIcon size={16} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={redo}
                  disabled={!historyState.canRedo}
                  title={t("studio.builder.redoShortcut")}
                  aria-label={t("builder.redo")}
                  className="grid size-8 place-items-center rounded-lg text-[#4B5563] transition hover:bg-[#F3F5F8] hover:text-[#0F1B4C] disabled:cursor-not-allowed disabled:opacity-35 dark:text-muted-foreground dark:hover:bg-secondary dark:hover:text-foreground"
                >
                  <UndoRightIcon size={16} aria-hidden="true" />
                </button>
              </div>
            </>
          )}
        </div>

        {/* Right: Preview, plus More (⋯) and Publish when editable */}
        <div className="flex shrink-0 items-center gap-2">
          {/* 1. Preview Split / Dropdown */}
          <div className="relative" onClick={(event) => event.stopPropagation()}>
            <div className="inline-flex h-8 items-center overflow-hidden rounded-lg border border-[#E5E7EB] bg-white dark:border-border dark:bg-card">
              <button
                type="button"
                onClick={() => setPreviewMode("draft")}
                className="inline-flex h-full items-center gap-1.5 px-2.5 text-xs font-medium text-[#111827] transition hover:bg-[#F3F5F8] dark:text-foreground dark:hover:bg-secondary"
              >
                <EyeIcon size={14} aria-hidden="true" />
                <span className="hidden sm:inline">{t("studio.builder.preview")}</span>
              </button>
              <button
                type="button"
                aria-label={t("studio.builder.previewOptions")}
                aria-expanded={previewMenuOpen}
                onClick={() => {
                  setPreviewMenuOpen((open) => !open);
                  setMoreMenuOpen(false);
                }}
                className="grid h-full w-6 place-items-center border-l border-[#EEF0F4] text-[#6B7280] transition hover:bg-[#F3F5F8] hover:text-[#111827] dark:border-border dark:text-muted-foreground dark:hover:bg-secondary dark:hover:text-foreground"
              >
                <AltArrowDownIcon size={12} aria-hidden="true" />
              </button>
            </div>

            {previewMenuOpen && (
              <div
                role="menu"
                className="absolute right-0 top-[calc(100%+6px)] z-50 w-48 rounded-xl border border-[#E5E7EB] bg-white p-1 shadow-lg dark:border-border dark:bg-popover"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setPreviewMenuOpen(false);
                    setPreviewMode("draft");
                  }}
                  className="flex h-8 w-full items-center rounded-lg px-2.5 text-left text-xs font-medium text-[#111827] hover:bg-[#F3F5F8] dark:text-foreground dark:hover:bg-secondary"
                >
                  {t("studio.builder.cleanDraftPreview")}
                </button>
                {publishedDocument && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setPreviewMenuOpen(false);
                      setPreviewMode("published");
                    }}
                    className="flex h-8 w-full items-center rounded-lg px-2.5 text-left text-xs font-medium text-[#111827] hover:bg-[#F3F5F8] dark:text-foreground dark:hover:bg-secondary"
                  >
                    {t("studio.builder.publishedVersionPreview")}
                  </button>
                )}
                <div className="my-1 h-px bg-[#EEF0F4] dark:bg-border" />
                <Link
                  href={getOutletShopHref(outletId)}
                  target="_blank"
                  onClick={() => setPreviewMenuOpen(false)}
                  className="flex h-8 w-full items-center justify-between rounded-lg px-2.5 text-xs font-medium text-[#0F1B4C] hover:bg-[#F3F5F8] dark:text-primary dark:hover:bg-secondary"
                >
                  <span>{t("studio.builder.viewPublicShop")}</span>
                  <SquareArrowRightUpIcon size={13} aria-hidden="true" />
                </Link>
              </div>
            )}
          </div>

          {!readOnly && (
            <>
              {/* 2. More Menu (⋯): Save draft, Reset to published, divider, red Discard draft */}
              <div className="relative" onClick={(event) => event.stopPropagation()}>
                <button
                  type="button"
                  aria-label={t("studio.builder.moreActions")}
                  aria-expanded={moreMenuOpen}
                  onClick={() => {
                    setMoreMenuOpen((open) => !open);
                    setPreviewMenuOpen(false);
                  }}
                  className="grid size-8 place-items-center rounded-lg border border-[#E5E7EB] bg-white text-[#4B5563] transition hover:bg-[#F3F5F8] hover:text-[#111827] dark:border-border dark:bg-card dark:text-muted-foreground dark:hover:bg-secondary dark:hover:text-foreground"
                >
                  <MenuDotsIcon size={16} aria-hidden="true" />
                </button>

                {moreMenuOpen && (
                  <div
                    role="menu"
                    className="absolute right-0 top-[calc(100%+6px)] z-50 w-48 rounded-xl border border-[#E5E7EB] bg-white p-1 shadow-lg dark:border-border dark:bg-popover"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      disabled={saving || publishing}
                      onClick={() => {
                        setMoreMenuOpen(false);
                        void saveDraft("manual");
                      }}
                      className="flex h-8 w-full items-center justify-between rounded-lg px-2.5 text-left text-xs font-medium text-[#111827] hover:bg-[#F3F5F8] disabled:opacity-45 dark:text-foreground dark:hover:bg-secondary"
                    >
                      <span>{t("builder.saveDraft")}</span>
                      <span className="font-mono text-[10px] text-[#9CA3AF] dark:text-muted-foreground">{t("studio.builder.saveShortcut")}</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      disabled={!publishedDocument || saving || publishing}
                      onClick={() => {
                        setMoreMenuOpen(false);
                        setConfirmationAction("reset");
                      }}
                      className="flex h-8 w-full items-center rounded-lg px-2.5 text-left text-xs font-medium text-[#111827] hover:bg-[#F3F5F8] disabled:opacity-45 dark:text-foreground dark:hover:bg-secondary"
                    >
                      {t("studio.builder.resetToPublished")}
                    </button>
                    <div className="my-1 h-px bg-[#EEF0F4] dark:bg-border" />
                    <button
                      type="button"
                      role="menuitem"
                      disabled={!dirty || saving || publishing || discarding}
                      onClick={() => {
                        setMoreMenuOpen(false);
                        setConfirmationAction("discard");
                      }}
                      className="flex h-8 w-full items-center rounded-lg px-2.5 text-left text-xs font-medium text-[#DC2626] hover:bg-[#FEF2F2] disabled:opacity-40 dark:text-red-400 dark:hover:bg-red-950/40"
                    >
                      {discarding ? t("builder.discarding") : t("builder.discardDraft")}
                    </button>
                  </div>
                )}
              </div>

              {/* 3. Sole Primary Deep Navy Action Button */}
              <button
                type="button"
                onClick={() => setConfirmationAction("publish")}
                disabled={saving || publishing || discarding}
                className="inline-flex h-8 items-center justify-center rounded-lg bg-[#0F1B4C] px-3.5 text-xs font-semibold text-white transition hover:bg-[#19296B] disabled:opacity-50 dark:bg-primary dark:text-primary-foreground dark:hover:opacity-90"
              >
                {publishing ? t("builder.publishing") : t("builder.publish")}
              </button>
            </>
          )}
        </div>
      </header>

      {readOnly && (
        <div
          role="status"
          className="flex shrink-0 items-center justify-between border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs font-medium text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200"
        >
          <span>{t("studio.builder.readOnlyBanner")}</span>
        </div>
      )}

      {/* Inline error banner (only when an API error occurs) */}
      {error && (
        <div
          role="alert"
          className="flex shrink-0 items-center justify-between border-b border-[#FECACA] bg-[#FEF2F2] px-4 py-2 text-xs font-medium text-[#B91C1C] dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setError("")}
            className="text-xs font-semibold underline"
          >
            {t("studio.builder.dismiss")}
          </button>
        </div>
      )}

      {/* ===================================================================== */}
      {/* Main 3-Pane Studio Workspace wrapped in DndContext                    */}
      {/* ===================================================================== */}
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragStart={readOnly ? undefined : handleDragStart}
        onDragEnd={readOnly ? undefined : handleDragEnd}
        onDragCancel={() => setActiveDragLabel(null)}
      >
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {/* Mobile-only Studio sub-tabs (never wraps desktop panes so all 3 stay visible on lg+) */}
          {!readOnly && (
            <Tabs
              value={mobilePanel}
              onValueChange={(value) => {
                if (value === "preview" || value === "blocks" || value === "edit") {
                  setMobilePanel(value);
                }
              }}
              className="shrink-0 lg:hidden"
            >
              <TabsList
                aria-label={t("builder.studio")}
                className="grid h-10 w-full grid-cols-3 rounded-none border-b border-[#E5E7EB] bg-white p-0 dark:border-border dark:bg-card"
              >
                <TabsTrigger value="blocks" className="text-xs font-semibold">
                  {t("studio.builder.blocks")}
                </TabsTrigger>
                <TabsTrigger value="preview" className="text-xs font-semibold">
                  {t("studio.builder.canvas")}
                </TabsTrigger>
                <TabsTrigger value="edit" className="text-xs font-semibold">
                  {t("studio.builder.inspector")}
                </TabsTrigger>
              </TabsList>
            </Tabs>
          )}

          <div className="flex min-h-0 flex-1 overflow-hidden">
            {/* Left Collapsible 256px Flat Sidebar */}
            {!readOnly && (
              <div
                className={`${
                  mobilePanel === "blocks" ? "flex w-full" : "hidden"
                } min-h-0 shrink-0 flex-col overflow-hidden border-r border-[#EEF0F4] bg-white dark:border-border dark:bg-card ${
                  sidebarOpen ? "lg:flex lg:w-[256px]" : "lg:hidden"
                }`}
              >
              <OutletBuilderPalette
                activeTab={sidebarTab}
                onTabChange={setSidebarTab}
                document={document}
                onAddBlock={(type) => addBlock(type)}
                onSelectHero={() => {
                  setSelectedBlockId(document.hero.id);
                  setMobilePanel("edit");
                }}
                onApplyTemplate={handleApplyTemplate}
                onInsertSectionPreset={handleInsertSectionPreset}
                onUpdateTheme={updateTheme}
                onUpdateDocumentMeta={updateDocumentMeta}
                onCommitEnd={endInlineEdit}
              />
              </div>
            )}

            {/* Center Pure Elastic Bento Canvas */}
            <div
              className={`${
                readOnly || mobilePanel === "preview" ? "flex" : "hidden"
              } min-h-0 min-w-0 flex-1 flex-col overflow-y-auto lg:flex`}
            >
              {readOnly ? (
                <div className="min-h-full bg-[#F1F3F6] px-4 py-6 sm:px-8 sm:py-8 dark:bg-muted/30">
                  <div
                    className="mx-auto overflow-hidden rounded-2xl border border-[#E5E7EB] shadow-sm dark:border-border"
                    style={{
                      maxWidth:
                        view === "mobile" ? 390 : view === "tablet" ? 768 : 1120,
                    }}
                  >
                    <OutletPageRenderer
                      published
                      document={document}
                      outlet={outletContext}
                      products={liveProducts}
                      vouchers={vouchers}
                      mode="public"
                    />
                  </div>
                </div>
              ) : (
                <OutletBuilderCanvas
                document={document}
                outlet={outletContext}
                products={liveProducts}
                vouchers={vouchers}
                shopPhotos={shopPhotos}
                view={view}
                selectedBlockId={selectedBlockId}
                portalContainer={portalContainer}
                isDraggingGlobal={Boolean(activeDragLabel)}
                quickInsertOpen={quickInsertOpen}
                onQuickInsertOpenChange={setQuickInsertOpen}
                onSelect={(id) => {
                  setSelectedBlockId(id);
                  if (id) setMobilePanel("edit");
                }}
                onInsert={addBlock}
                onMoveBlockStep={moveBlockStep}
                onResizeBlock={resizeBlock}
                onResizeHero={(minHeightPx) => updateHero({ minHeightPx })}
                onDelete={deleteBlock}
                onDuplicate={duplicateBlock}
                onEditHero={(updates) =>
                  updateHero(
                    updates,
                    `inline:hero:${Object.keys(updates).sort().join(",")}`,
                  )
                }
                onEditBlock={(blockId, updates) =>
                  updateBlockById(
                    blockId,
                    updates,
                    `inline:${blockId}:${Object.keys(updates).sort().join(",")}`,
                  )
                }
                onEndInlineEdit={endInlineEdit}
                onOpenMediaPicker={(target) => setMediaPickerTarget(target)}
                onDropImageFile={(blockId, file) => void handleDropImageFile(blockId, file)}
                onUpdateSectionLayout={(sectionId, layout: SectionLayoutMode) =>
                  updateDocument((current) => ({
                    ...current,
                    sections: ensureSections(current).map((s) =>
                      s.id === sectionId ? { ...s, layout } : s,
                    ),
                  }))
                }
                onAddSection={() =>
                  updateDocument((current) => ({
                    ...current,
                    sections: [
                      ...ensureSections(current),
                      {
                        id: `section-${Date.now()}`,
                        layout: "bento",
                        blockIds: [],
                        paddingY: "md",
                      },
                    ],
                  }))
                }
                onDeleteSection={(sectionId) =>
                  updateDocument((current) => {
                    const currentSections = ensureSections(current);
                    if (currentSections.length <= 1) return current;
                    const target = currentSections.find((s) => s.id === sectionId);
                    const remainingSections = currentSections.filter(
                      (s) => s.id !== sectionId,
                    );
                    if (target?.blockIds.length) {
                      remainingSections[0] = {
                        ...remainingSections[0],
                        blockIds: [
                          ...remainingSections[0].blockIds,
                          ...target.blockIds,
                        ],
                      };
                    }
                    return {
                      ...current,
                      sections: remainingSections,
                    };
                  })
                }
                onSyncMobileWithDesktop={handleSyncMobileWithDesktop}
                />
              )}
            </div>

            {/* Right 300px Contextual Inspector */}
            {!readOnly && (
              <div
                className={`${
                  mobilePanel === "edit" ? "flex w-full" : "hidden"
                } min-h-0 shrink-0 flex-col overflow-hidden border-l border-[#EEF0F4] bg-white dark:border-border dark:bg-card lg:flex lg:w-[300px]`}
              >
              <OutletBuilderInspector
                vendorId={vendorId}
                outlet={outletContext}
                block={selectedBlock}
                sectionLayout={selectedSectionLayout}
                blocks={document.blocks}
                hero={
                  selectedBlockId === document.hero.id ? document.hero : null
                }
                coverUrl={document.hero.imageUrl}
                gallery={document.gallery}
                products={liveProducts}
                mediaUrls={getOutletBuilderMediaUrls(document)}
                theme={document.theme ?? DEFAULT_OUTLET_THEME}
                onSelectBlock={(id) => setSelectedBlockId(id)}
                onUpdateBlock={(updates) => {
                  if (!selectedBlockId || selectedBlockId === document.hero.id) {
                    return;
                  }
                  updateBlockById(
                    selectedBlockId,
                    updates,
                    `inspector:${selectedBlockId}:${Object.keys(updates).sort().join(",")}`,
                  );
                }}
                onUpdateHero={(updates) =>
                  updateHero(
                    updates,
                    `inspector:hero:${Object.keys(updates).sort().join(",")}`,
                  )
                }
                onUpdateGallery={(gallery) =>
                  updateDocument((current) => ({ ...current, gallery }))
                }
                onUpdateTheme={updateTheme}
                onOpenMediaPicker={(target) => setMediaPickerTarget(target)}
                onCommitEnd={endInlineEdit}
                heroAiDraft={heroAiDraft}
                seoDescription={document.seoDescription}
                heroAiBusy={heroAiBusy}
                heroAiError={heroAiError}
                onGenerateHeroAi={canDraftWithAi ? () => void generateHeroAiDraft() : undefined}
                onApplyHeroAi={(picked) => {
                  const { seoDescription: nextSeo, ...heroUpdates } = picked;
                  updateDocument((current) => ({
                    ...current,
                    hero: { ...current.hero, ...heroUpdates },
                    ...(nextSeo !== undefined ? { seoDescription: nextSeo } : {}),
                  }));
                  setHeroAiDraft(null);
                  heroAiOutcome.settle("applied");
                }}
                onDiscardHeroAi={() => {
                  setHeroAiDraft(null);
                  heroAiOutcome.settle("discarded");
                }}
              />
              </div>
            )}
          </div>
        </div>

        <DragOverlay dropAnimation={null}>
          {activeDragLabel ? (
            <div className="pointer-events-none inline-flex w-max max-w-[260px] items-center gap-2 rounded-xl border border-white/15 bg-[#0F1B4C] px-3.5 py-2 text-xs font-semibold text-white shadow-[0_14px_34px_-8px_rgba(15,27,76,0.55)]">
              <span className="size-1.5 shrink-0 rounded-full bg-white/75" aria-hidden="true" />
              <span className="truncate">{studioLabel(activeDragLabel)}</span>
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>

      {/* 5-second Undo Toast after Block Delete */}
      {deleteToast && (
        <div
          role="status"
          className="fixed bottom-5 left-1/2 z-[95] flex -translate-x-1/2 items-center gap-3 rounded-xl bg-[#0F1B4C] px-4 py-2.5 text-xs font-medium text-white shadow-xl"
        >
          <span>{t("studio.builder.removed")} {studioLabel(deleteToast.label)}</span>
          <button
            type="button"
            onClick={() => {
              undo();
              setDeleteToast(null);
            }}
            className="rounded-md bg-white/15 px-2.5 py-1 font-semibold text-white transition hover:bg-white/25"
          >
            {t("studio.builder.undo")}
          </button>
        </div>
      )}

      {/* Shared Photo Library Picker Modal */}
      <ShopMediaPickerModal
        open={Boolean(mediaPickerTarget)}
        vendorId={vendorId}
        outletId={outletId}
        shopPhotos={shopPhotos}
        studioMediaUrls={getOutletBuilderMediaUrls(document)}
        canSaveToShopPhotos={hasHotelProfile}
        selectedUrl={
          mediaPickerTarget?.kind === "hero"
            ? document.hero.imageUrl
            : mediaPickerTarget?.kind === "block"
              ? document.blocks.find((b) => b.id === mediaPickerTarget.blockId)
                  ?.imageUrl
              : mediaPickerTarget?.kind === "surface"
                ? document.blocks.find((b) => b.id === mediaPickerTarget.blockId)
                    ?.surface?.photoUrl
                : undefined
        }
        onSavedToShopPhotos={(url) =>
          setShopPhotos((prev) => (prev.includes(url) ? prev : [...prev, url]))
        }
        onSelect={({ url, assetId }) => {
          if (!mediaPickerTarget) return;
          if (mediaPickerTarget.kind === "hero") {
            updateHero({ imageUrl: url, assetId });
          } else if (mediaPickerTarget.kind === "block") {
            updateBlockById(mediaPickerTarget.blockId, {
              imageUrl: url,
              image: url,
              assetId,
            });
          } else if (mediaPickerTarget.kind === "surface") {
            const targetBlock = document.blocks.find(
              (b) => b.id === mediaPickerTarget.blockId,
            );
            updateBlockById(mediaPickerTarget.blockId, {
              surface: {
                ...(targetBlock?.surface ?? { mode: "photo" }),
                mode: "photo",
                photoUrl: url,
                photoAssetId: assetId,
                overlayMode: targetBlock?.surface?.overlayMode ?? "dark",
                overlayOpacity: targetBlock?.surface?.overlayOpacity ?? 0.45,
              },
            });
          } else if (mediaPickerTarget.kind === "gallery") {
            updateDocument((current) => ({
              ...current,
              gallery: [...current.gallery, { url, assetId }].slice(0, 50),
            }));
          }
        }}
        onClose={() => setMediaPickerTarget(null)}
      />

      {/* Confirmation Dialog for Publish / Reset / Discard */}
      {!readOnly && confirmationAction && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-[#0F1B4C]/40 p-4 backdrop-blur-[2px]"
          onClick={() => setConfirmationAction(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="outlet-builder-confirm-title"
            onClick={(event) => event.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-[#E5E7EB] bg-white p-6 shadow-2xl dark:border-border dark:bg-card"
          >
            <h3
              id="outlet-builder-confirm-title"
              className="text-lg font-semibold text-[#111827] dark:text-foreground"
            >
              {confirmationAction === "publish"
                ? t("builder.confirm.publishTitle")
                : confirmationAction === "reset"
                  ? t("studio.builder.resetTitle")
                  : t("builder.confirm.discardTitle")}
            </h3>
            <p className="mt-2 text-sm leading-6 text-[#6B7280] dark:text-muted-foreground">
              {confirmationAction === "publish"
                ? t("builder.confirm.publishBody")
                : confirmationAction === "reset"
                  ? t("studio.builder.resetBody")
                  : t("builder.confirm.discardBody")}
            </p>
            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmationAction(null)}
                className="h-9 rounded-lg border border-[#D1D5DB] bg-white px-4 text-sm font-medium text-[#374151] transition hover:bg-[#F3F5F8] dark:border-border dark:bg-card dark:text-foreground dark:hover:bg-secondary"
              >
                {tCommon("actions.cancel")}
              </button>
              <button
                type="button"
                onClick={() => void confirmRequestedAction()}
                className={`h-9 rounded-lg px-4 text-sm font-semibold text-white transition ${
                  confirmationAction === "discard"
                    ? "bg-[#DC2626] hover:bg-[#B91C1C]"
                    : "bg-[#0F1B4C] hover:bg-[#19296B] dark:bg-primary dark:text-primary-foreground"
                }`}
              >
                {confirmationAction === "publish"
                  ? t("builder.confirm.publish")
                  : confirmationAction === "reset"
                    ? t("studio.builder.resetConfirm")
                    : t("builder.confirm.discard")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Clean Fullscreen Preview Overlay */}
      {previewMode && (
        <div className="fixed inset-0 z-[95] flex flex-col bg-[#F6F7F9] dark:bg-background">
          <header className="flex h-[52px] shrink-0 items-center justify-between border-b border-[#E5E7EB] bg-white px-4 dark:border-border dark:bg-card">
            <div className="flex items-center gap-2 text-sm font-semibold text-[#111827] dark:text-foreground">
              <span>{outletName}</span>
              <span className="text-xs font-normal text-[#6B7280] dark:text-muted-foreground">
                ·{" "}
                {previewMode === "draft"
                  ? t("builder.draftPreview")
                  : t("builder.publishedVersion")}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <Link
                href={getOutletShopHref(outletId)}
                target="_blank"
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#0F1B4C] hover:bg-[#F3F5F8] dark:border-border dark:bg-card dark:text-primary dark:hover:bg-secondary"
              >
                {t("studio.builder.viewPublicShop")}
                <SquareArrowRightUpIcon size={13} aria-hidden="true" />
              </Link>
              <button
                type="button"
                onClick={() => setPreviewMode(null)}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#0F1B4C] px-3 text-xs font-semibold text-white hover:bg-[#19296B] dark:bg-primary dark:text-primary-foreground"
              >
                {t("builder.closePreview")}
                <CloseIcon size={14} aria-hidden="true" />
              </button>
            </div>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {previewMode === "published" && !publishedDocument ? (
              <div className="p-12 text-center text-sm text-[#6B7280] dark:text-muted-foreground">
                {t("builder.publishFirstHint")}
              </div>
            ) : (
              <OutletPageRenderer
                published
                document={
                  previewMode === "draft" ? document : publishedDocument!
                }
                outlet={outletContext}
                products={liveProducts}
                vouchers={vouchers}
                mode="public"
              />
            )}
          </div>
        </div>
      )}
    </div>,
  );
}
