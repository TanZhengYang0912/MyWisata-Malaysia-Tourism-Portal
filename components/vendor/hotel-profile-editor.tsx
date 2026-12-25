"use client";

import NextImage from "next/image";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  rectSortingStrategy,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Buildings2Icon } from "@solar-icons/react/linear/buildings-2";
import { ClockCircleIcon } from "@solar-icons/react/linear/clock-circle";
import { GalleryIcon } from "@solar-icons/react/linear/gallery";
import { GalleryAddIcon } from "@solar-icons/react/linear/gallery-add";
import { RefreshIcon } from "@solar-icons/react/linear/refresh";
import { Pen2Icon } from "@solar-icons/react/linear/pen-2";
import { DocumentTextIcon } from "@solar-icons/react/linear/document-text";
import { StarsMinimalisticIcon } from "@solar-icons/react/linear/stars-minimalistic";
import { TrashBinTrashIcon } from "@solar-icons/react/linear/trash-bin-trash";
import { CloseIcon } from "@solar-icons/react/linear/close";
import { CropMinimalisticIcon } from "@solar-icons/react/linear/crop-minimalistic";
import { MenuDotsIcon } from "@solar-icons/react/linear/menu-dots";
import { StarIcon } from "@solar-icons/react/linear/star";
import { ArrowRightIcon } from "@solar-icons/react/linear/arrow-right";
import type { NavIcon } from "@/components/shared/nav-icon";
import { Checkbox } from "@/components/ui/checkbox";
import { useActionFeedback } from "@/components/providers/action-feedback";
import { ImageShapeHint, useImageCrop } from "@/components/shared/image-crop-dialog";
import ActionConfirmationDialog from "@/components/vendor/action-confirmation-dialog";
import type { HotelProfile } from "@/lib/validation/vendor-schemas";
import type { OutletPageDocument } from "@/lib/vendor/outlet-page-schema";
import {
  HOTEL_MAX_PHOTOS,
  countStudioPhotoReferences,
  getPhotoUploadSlotVariant,
  reduceHotelPhotos,
} from "@/lib/vendor/hotel-photo-reducer";
import { requestErrorMessage } from "@/lib/request-error-message";

type AmenityOption = { code: string; label_en: string; label_ms: string; label_zh: string; icon: string };
export type HotelProfileFormData = {
  isHotel: boolean;
  live: HotelProfile;
  pending: HotelProfile | null;
  lastRejection: { note: string | null; reviewedAt: string | null } | null;
  amenities: AmenityOption[];
};

const SECTION_CARD = "scroll-mt-24 rounded-2xl border border-[#E5E7EB] dark:border-border bg-[#FFFFFF] dark:bg-card p-5 sm:p-6";
const HALF_HOUR_OPTIONS = Array.from({ length: 48 }, (_, index) => {
  const hours = String(Math.floor(index / 2)).padStart(2, "0");
  const minutes = index % 2 === 0 ? "00" : "30";
  return `${hours}:${minutes}`;
});

function SectionHeading({
  id,
  icon: Icon,
  title,
  meta,
  action,
}: {
  id: string;
  icon: NavIcon;
  title: string;
  meta?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <h2 id={id} className="flex items-center gap-2.5 text-[15px] font-semibold text-[#111827] dark:text-foreground">
        <span className="grid size-8 place-items-center rounded-lg bg-[#F3F5F8] dark:bg-secondary text-[#0F1B4C]">
          <Icon size={16} aria-hidden="true" />
        </span>
        {title}
      </h2>
      <div className="flex items-center gap-3">
        {meta && <span className="text-xs font-medium tabular-nums text-[#6B7280] dark:text-muted-foreground">{meta}</span>}
        {action}
      </div>
    </div>
  );
}

/**
 * Editable 24-hour time field: 40px white bordered input, left-aligned tabular-nums,
 * right-aligned clock trigger opening a 30-minute interval dropdown, plus direct typing.
 */
function TimeIntervalInput({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (next: string) => void;
}) {
  const { t } = useTranslation("vendor");
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative">
      <label htmlFor={id} className="block text-xs font-medium text-[#374151] dark:text-foreground">
        {label}
      </label>
      <div className="relative mt-1.5">
        <input
          id={id}
          type="text"
          inputMode="numeric"
          pattern="^([01]\d|2[0-3]):[0-5]\d$"
          placeholder={t("hotelProfile.checkInPlaceholder")}
          value={value}
          required
          onChange={(event) => onChange(event.target.value)}
          onFocus={() => setOpen(true)}
          className="h-10 w-full rounded-[8px] border border-[#D1D5DB] dark:border-border bg-[#FFFFFF] dark:bg-card pl-3 pr-10 text-left text-sm font-medium tabular-nums text-[#111827] dark:text-foreground outline-none transition focus:border-[#0F1B4C] focus:ring-[3px] focus:ring-[#0F1B4C]/12"
        />
        <button
          type="button"
          aria-label={`Choose ${label}`}
          aria-expanded={open}
          onClick={() => setOpen((current) => !current)}
          className="absolute right-1.5 top-1/2 grid size-7 -translate-y-1/2 place-items-center rounded-md text-[#6B7280] dark:text-muted-foreground transition hover:bg-[#F3F5F8] dark:hover:bg-secondary hover:text-[#0F1B4C]"
        >
          <ClockCircleIcon size={16} aria-hidden="true" />
        </button>
      </div>
      {open && (
        <div
          role="listbox"
          aria-label={label}
          className="thin-scrollbar absolute left-0 right-0 top-[calc(100%+4px)] z-40 max-h-52 overflow-y-auto rounded-[10px] border border-[#E5E7EB] dark:border-border bg-[#FFFFFF] dark:bg-card p-1 shadow-lg"
        >
          {HALF_HOUR_OPTIONS.map((option) => {
            const active = option === value;
            return (
              <button
                key={option}
                type="button"
                role="option"
                aria-selected={active}
                onClick={() => {
                  onChange(option);
                  setOpen(false);
                }}
                className={`flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-sm tabular-nums transition ${
                  active
                    ? "bg-[#0F1B4C] font-semibold text-white"
                    : "text-[#111827] dark:text-foreground hover:bg-[#F3F5F8] dark:hover:bg-secondary"
                }`}
              >
                <span>{option}</span>
                {active && <span className="text-[10px] uppercase tracking-wider text-white/80">{t("hotelProfile.selected")}</span>}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function SortablePhotoCard({
  url,
  index,
  coverLabel,
  altText,
  onSetCover,
  onCrop,
  onDelete,
  busyCrop,
}: {
  url: string;
  index: number;
  coverLabel: string;
  altText: string;
  onSetCover: () => void;
  onCrop: () => void;
  onDelete: () => void;
  busyCrop: boolean;
}) {
  const { t } = useTranslation("vendor");
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: url });
  const [menuOpen, setMenuOpen] = useState(false);

  const style = {
    transform: CSS.Translate.toString(transform),
    transition,
  };

  return (
    <li
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...listeners}
      className={`group relative aspect-[4/3] cursor-grab overflow-hidden rounded-xl border border-[#E5E7EB] dark:border-border bg-[#F3F5F8] dark:bg-secondary active:cursor-grabbing ${
        isDragging ? "z-30 opacity-60 ring-2 ring-[#0F1B4C]" : ""
      }`}
    >
      <NextImage unoptimized width={800} height={800}
        src={url}
        alt={altText}
        draggable={false}
        className="h-full w-full object-cover transition duration-200 group-hover:scale-[1.02]"
      />

      {/* Cover badge ONLY on index === 0 */}
      {index === 0 && (
        <span className="pointer-events-none absolute left-2 top-2 z-10 inline-flex items-center rounded-md bg-[#0F1B4C]/90 px-2 py-0.5 text-[11px] font-semibold text-white backdrop-blur-sm">
          {coverLabel}
        </span>
      )}

      {/* Desktop hover / focus-within gradient overlay (no white footer bar, no up arrows) */}
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#0F1B4C]/80 via-[#0F1B4C]/20 to-transparent opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100" />
      <div
        className="absolute inset-x-2 bottom-2 z-10 hidden items-center justify-end gap-1.5 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100 sm:flex"
        onPointerDown={(event) => event.stopPropagation()}
      >
        {/* Strictly NEVER show Set as cover when index === 0 */}
        {index > 0 && (
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onSetCover();
            }}
            className="inline-flex h-7 items-center gap-1 rounded-md bg-white/95 px-2 text-[11px] font-semibold text-[#0F1B4C] shadow-sm transition hover:bg-white dark:bg-card"
          >
            <StarIcon size={12} aria-hidden="true" />
            {t("hotelProfile.setAsCover")}
          </button>
        )}
        <button
          type="button"
          disabled={busyCrop}
          onClick={(event) => {
            event.stopPropagation();
            onCrop();
          }}
          aria-label={t("hotelProfile.cropPhoto")}
          title={t("hotelProfile.crop")}
          className="inline-flex h-7 items-center gap-1 rounded-md bg-white/95 px-2 text-[11px] font-semibold text-[#111827] dark:text-foreground shadow-sm transition hover:bg-white dark:bg-card disabled:opacity-50"
        >
          <CropMinimalisticIcon size={12} aria-hidden="true" />
          {t("hotelProfile.crop")}
        </button>
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onDelete();
          }}
          aria-label={t("hotelProfile.deletePhoto")}
          title={t("hotelProfile.delete")}
          className="inline-flex size-7 items-center justify-center rounded-md bg-white/95 text-[#DC2626] shadow-sm transition hover:bg-[#FEF2F2]"
        >
          <TrashBinTrashIcon size={13} aria-hidden="true" />
        </button>
      </div>

      {/* Mobile / touch fallback ⋯ menu */}
      <div
        className="absolute right-2 top-2 z-20 sm:hidden"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <button
          type="button"
          aria-label={t("hotelProfile.photoActions")}
          onClick={(event) => {
            event.stopPropagation();
            setMenuOpen((current) => !current);
          }}
          className="grid size-7 place-items-center rounded-md bg-[#0F1B4C]/85 text-white backdrop-blur-sm"
        >
          <MenuDotsIcon size={14} aria-hidden="true" />
        </button>
        {menuOpen && (
          <div className="absolute right-0 top-8 z-30 w-36 rounded-lg border border-[#E5E7EB] dark:border-border bg-white dark:bg-card p-1 text-xs shadow-lg">
            {index > 0 && (
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onSetCover();
                }}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left font-medium text-[#111827] dark:text-foreground hover:bg-[#F3F5F8] dark:hover:bg-secondary"
              >
                <StarIcon size={13} aria-hidden="true" /> {t("hotelProfile.setAsCover")}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                onCrop();
              }}
              className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left font-medium text-[#111827] dark:text-foreground hover:bg-[#F3F5F8] dark:hover:bg-secondary"
            >
              <CropMinimalisticIcon size={13} aria-hidden="true" /> {t("hotelProfile.crop")}
            </button>
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                onDelete();
              }}
              className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left font-medium text-[#DC2626] hover:bg-[#FEF2F2]"
            >
              <TrashBinTrashIcon size={13} aria-hidden="true" /> {t("hotelProfile.delete")}
            </button>
          </div>
        )}
      </div>
    </li>
  );
}

/**
 * Presentational form: edits a copy of the pending profile (or the live one)
 * and submits it for review. These are hotel business facts (moderated);
 * the visual storefront is edited independently in Outlet Studio.
 */
export function HotelProfileForm({
  data,
  saving,
  uploading,
  studioHref,
  studioPublished,
  studioDocument,
  onSubmit,
  onUpload,
}: {
  data: HotelProfileFormData;
  saving: boolean;
  uploading: boolean;
  studioHref?: string;
  studioPublished?: boolean;
  studioDocument?: OutletPageDocument | null;
  onSubmit(profile: HotelProfile): void;
  onUpload(file: File, add: (url: string) => void): void;
}) {
  const { t, i18n } = useTranslation("vendor");
  const baseline = data.pending ?? data.live;
  const [profile, setProfile] = useState<HotelProfile>(baseline);
  const [activeSection, setActiveSection] = useState<string>("hotel-about");
  const [croppingUrl, setCroppingUrl] = useState<string | null>(null);
  const [dropActive, setDropActive] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<{ index: number; url: string; refCount: number } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const language = i18n.resolvedLanguage ?? i18n.language;
  const label = (amenity: AmenityOption) => (language === "ms" ? amenity.label_ms : language === "zh-CN" ? amenity.label_zh : amenity.label_en);
  const update = (patch: Partial<HotelProfile>) => setProfile((current) => ({ ...current, ...patch }));
  const { cropToShape, cropDialog } = useImageCrop();

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
  );

  const toggleAmenity = (code: string, on: boolean) =>
    update({ amenityCodes: on ? [...profile.amenityCodes, code] : profile.amenityCodes.filter((item) => item !== code) });

  const sectionDirtyMap = useMemo(() => ({
    "hotel-about": profile.about !== baseline.about,
    "hotel-amenities": JSON.stringify([...profile.amenityCodes].sort()) !== JSON.stringify([...baseline.amenityCodes].sort()),
    "hotel-stay": profile.checkInTime !== baseline.checkInTime || profile.checkOutTime !== baseline.checkOutTime,
    "hotel-policies": profile.policies !== baseline.policies,
    "hotel-photos": JSON.stringify(profile.photos) !== JSON.stringify(baseline.photos),
  }), [baseline, profile]);

  const dirtySectionCount = Object.values(sectionDirtyMap).filter(Boolean).length;
  const isDirty = dirtySectionCount > 0;
  const isRejected = Boolean(data.lastRejection && !data.pending);
  const status = data.pending
    ? t("hotelProfile.status.pending")
    : data.lastRejection
      ? t("hotelProfile.status.rejected", { note: data.lastRejection.note ?? "" })
      : t("hotelProfile.status.live");
  const statusTone = isRejected
    ? "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]"
    : data.pending
      ? "border-[#FDE68A] bg-[#FFFBEB] text-[#92400E]"
      : "border-[#E5E7EB] dark:border-border bg-[#FFFFFF] dark:bg-card text-[#374151] dark:text-foreground";

  const sections = useMemo(() => [
    { id: "hotel-about", label: t("hotelProfile.fields.about") },
    { id: "hotel-amenities", label: t("hotelProfile.fields.amenities") },
    { id: "hotel-stay", label: t("hotelProfile.sections.stay") },
    { id: "hotel-policies", label: t("hotelProfile.fields.policies") },
    { id: "hotel-photos", label: t("hotelProfile.fields.photos") },
  ], [t]);

  // Scroll-Spy TOC tracking
  useEffect(() => {
    if (typeof window === "undefined" || typeof IntersectionObserver === "undefined") return;
    const elements = sections
      .map((section) => document.getElementById(section.id))
      .filter((el): el is HTMLElement => Boolean(el));
    if (!elements.length) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]?.target.id) setActiveSection(visible[0].target.id);
      },
      { rootMargin: "-90px 0px -55% 0px", threshold: 0.05 },
    );
    elements.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [sections]);

  useEffect(() => {
    if (!isDirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [isDirty]);

  async function processIncomingFiles(fileList: FileList | File[]) {
    const files = Array.from(fileList).filter((file) => file.type.startsWith("image/"));
    if (!files.length) return;
    const remaining = Math.max(0, HOTEL_MAX_PHOTOS - profile.photos.length);
    for (const file of files.slice(0, remaining)) {
      const cropped = await cropToShape(file, "photo");
      if (cropped) {
        onUpload(cropped, (url) => {
          setProfile((current) => ({
            ...current,
            photos: reduceHotelPhotos(current.photos, { type: "ADD", urls: [url] }),
          }));
        });
      }
    }
  }

  async function handleRecropPhoto(index: number, url: string) {
    setCroppingUrl(url);
    try {
      const response = await fetch(url);
      const blob = await response.blob();
      const ext = blob.type === "image/png" ? "png" : blob.type === "image/webp" ? "webp" : "jpg";
      const file = new File([blob], `shop-photo-${index + 1}.${ext}`, { type: blob.type || "image/jpeg" });
      const cropped = await cropToShape(file, "photo", { force: true });
      if (cropped) {
        onUpload(cropped, (newUrl) => {
          setProfile((current) => ({
            ...current,
            photos: reduceHotelPhotos(current.photos, { type: "REPLACE", index, url: newUrl }),
          }));
        });
      }
    } catch {
      // If cross-origin fetch fails, ignore gracefully.
    } finally {
      setCroppingUrl(null);
    }
  }

  function handleRequestDeletePhoto(index: number, url: string) {
    const refCount = countStudioPhotoReferences(studioDocument, url);
    if (refCount > 0) {
      setPendingDelete({ index, url, refCount });
      return;
    }
    setProfile((current) => ({
      ...current,
      photos: reduceHotelPhotos(current.photos, { type: "DELETE", index }),
    }));
  }

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const fromIndex = profile.photos.indexOf(String(active.id));
    const toIndex = profile.photos.indexOf(String(over.id));
    if (fromIndex < 0 || toIndex < 0) return;
    setProfile((current) => ({
      ...current,
      photos: reduceHotelPhotos(current.photos, { type: "REORDER", fromIndex, toIndex }),
    }));
  }

  function handleDropFiles(event: DragEvent<HTMLElement>) {
    event.preventDefault();
    setDropActive(false);
    if (event.dataTransfer.files?.length) {
      void processIncomingFiles(event.dataTransfer.files);
    }
  }

  const uploadSlotVariant = getPhotoUploadSlotVariant(profile.photos.length, HOTEL_MAX_PHOTOS);
  const remainingPhotos = Math.max(0, HOTEL_MAX_PHOTOS - profile.photos.length);
  const policiesNearLimit = profile.policies.length > 1800;

  return (
    <form
      className="mx-auto max-w-[1160px] space-y-6"
      onSubmit={(event) => {
        event.preventDefault();
        if (isDirty) onSubmit(profile);
      }}
    >
      <p role="status" className={`flex items-center gap-2.5 rounded-xl border px-4 py-3 text-sm ${statusTone}`}>
        <span
          className={`size-2 shrink-0 rounded-full ${
            isRejected ? "bg-[#DC2626]" : data.pending ? "bg-[#D97706]" : "bg-[#10B981]"
          }`}
          aria-hidden="true"
        />
        <span>{status}</span>
      </p>

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_280px]">
        <div className="min-w-0 space-y-6">
          {/* About */}
          <section aria-labelledby="hotel-about" className={SECTION_CARD}>
            <SectionHeading
              id="hotel-about"
              icon={Buildings2Icon}
              title={t("hotelProfile.fields.about")}
              meta={
                <span className={profile.about.length > 1800 ? "text-amber-600" : undefined}>
                  {profile.about.length} / 2000
                </span>
              }
            />
            <textarea
              aria-labelledby="hotel-about"
              rows={5}
              maxLength={2000}
              value={profile.about}
              placeholder={t("hotelProfile.aboutPlaceholder")}
              onChange={(event) => update({ about: event.target.value })}
              className="studio-textarea min-h-[120px] w-full resize-y px-3 py-2.5 text-sm leading-6"
            />
          </section>

          {/* Amenities */}
          <fieldset aria-labelledby="hotel-amenities" className={SECTION_CARD}>
            <SectionHeading
              id="hotel-amenities"
              icon={StarsMinimalisticIcon}
              title={t("hotelProfile.fields.amenities")}
              meta={t("hotelProfile.selectedCount", { selected: profile.amenityCodes.length, total: data.amenities.length })}
            />
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {data.amenities.map((amenity) => (
                <label
                  key={amenity.code}
                  className="flex min-h-10 cursor-pointer items-center gap-2.5 rounded-lg border border-[#E5E7EB] dark:border-border bg-[#FFFFFF] dark:bg-card px-3 py-2 text-sm text-[#111827] dark:text-foreground transition-colors hover:border-[#0F1B4C]/35 has-[[data-state=checked]]:border-[#0F1B4C] has-[[data-state=checked]]:bg-[#EDF2FA]/55 has-[[data-state=checked]]:font-semibold"
                >
                  <Checkbox
                    checked={profile.amenityCodes.includes(amenity.code)}
                    onCheckedChange={(checked) => toggleAmenity(amenity.code, checked === true)}
                  />
                  <span className="min-w-0">{label(amenity)}</span>
                </label>
              ))}
            </div>
          </fieldset>

          {/* 5fr : 7fr equal-height Check-in & Check-out + Hotel Policies */}
          <div className="grid items-stretch gap-6 lg:grid-cols-[5fr_7fr]">
            <section aria-labelledby="hotel-stay" className={`${SECTION_CARD} flex flex-col`}>
              <SectionHeading
                id="hotel-stay"
                icon={ClockCircleIcon}
                title={t("hotelProfile.sections.stay")}
                meta="UTC+8 · Malaysia time"
              />
              <div className="grid flex-1 content-start gap-4 sm:grid-cols-2">
                <TimeIntervalInput
                  id="hotel-checkin-time"
                  label={t("hotelProfile.fields.checkIn")}
                  value={profile.checkInTime}
                  onChange={(next) => update({ checkInTime: next })}
                />
                <TimeIntervalInput
                  id="hotel-checkout-time"
                  label={t("hotelProfile.fields.checkOut")}
                  value={profile.checkOutTime}
                  onChange={(next) => update({ checkOutTime: next })}
                />
              </div>
              <p className="mt-4 border-t border-[#EEF0F4] dark:border-border pt-3 text-xs text-[#6B7280] dark:text-muted-foreground">
                {t("hotelProfile.malaysiaTime")}
              </p>
            </section>

            <section aria-labelledby="hotel-policies" className={`${SECTION_CARD} flex flex-col`}>
              <SectionHeading
                id="hotel-policies"
                icon={DocumentTextIcon}
                title={t("hotelProfile.fields.policies")}
                meta={
                  <span className={policiesNearLimit ? "font-semibold text-amber-600" : undefined}>
                    {profile.policies.length} / 2000
                  </span>
                }
              />
              <textarea
                aria-labelledby="hotel-policies"
                rows={5}
                maxLength={2000}
                value={profile.policies}
                placeholder={t("hotelProfile.policiesPlaceholder")}
                onChange={(event) => update({ policies: event.target.value })}
                className="studio-textarea min-h-[120px] w-full flex-1 resize-y px-3 py-2.5 text-sm leading-6"
              />
              <p className="mt-2 text-xs text-[#6B7280] dark:text-muted-foreground">
                {t("hotelProfile.policiesSyncNotice")}
              </p>
            </section>
          </div>

          {/* Photos Gallery: Zero white footer, zero up arrows, @dnd-kit reorder, Zero Orphan Holes */}
          <section
            aria-labelledby="hotel-photos"
            className={SECTION_CARD}
            onDragOver={(event) => {
              event.preventDefault();
              setDropActive(true);
            }}
            onDragLeave={() => setDropActive(false)}
            onDrop={handleDropFiles}
          >
            <SectionHeading
              id="hotel-photos"
              icon={GalleryIcon}
              title={t("hotelProfile.fields.photos")}
              meta={`${profile.photos.length} / ${HOTEL_MAX_PHOTOS}`}
              action={
                profile.photos.length < HOTEL_MAX_PHOTOS ? (
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#D1D5DB] dark:border-border bg-[#FFFFFF] dark:bg-card px-3 text-xs font-semibold text-[#0F1B4C] transition hover:border-[#0F1B4C] hover:bg-[#F3F5F8] dark:hover:bg-secondary disabled:opacity-50"
                  >
                    {uploading ? <RefreshIcon size={14} className="animate-spin" aria-hidden="true" /> : <GalleryAddIcon size={14} aria-hidden="true" />}
                    {t("hotelProfile.uploadPhotos")}
                  </button>
                ) : null
              }
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <ImageShapeHint shape="photo" className="text-xs text-[#6B7280] dark:text-muted-foreground" />
              {profile.photos.length > 1 && (
                <p className="text-xs text-[#6B7280] dark:text-muted-foreground">{t("hotelProfile.reorderHint")}</p>
              )}
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              multiple
              className="sr-only"
              disabled={uploading}
              onChange={(event) => {
                const files = event.target.files;
                if (files?.length) void processIncomingFiles(files);
                event.target.value = "";
              }}
            />

            {uploadSlotVariant === "empty" ? (
              <button
                type="button"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
                className={`mt-4 flex min-h-[180px] w-full flex-col items-center justify-center gap-2 rounded-xl border border-dashed px-6 py-8 text-center transition ${
                  dropActive
                    ? "border-[#0F1B4C] bg-[#EDF2FA]/60"
                    : "border-[#D1D5DB] dark:border-border bg-[#F8FAFC] dark:bg-secondary/60 hover:border-[#0F1B4C] hover:bg-[#F3F5F8] dark:hover:bg-secondary"
                }`}
              >
                <span className="grid size-10 place-items-center rounded-full bg-white dark:bg-card text-[#0F1B4C] shadow-sm">
                  {uploading ? <RefreshIcon size={18} className="animate-spin" aria-hidden="true" /> : <GalleryAddIcon size={18} aria-hidden="true" />}
                </span>
                <span className="text-sm font-semibold text-[#111827] dark:text-foreground">
                  {t("hotelProfile.emptyDropzone")}
                </span>
                <span className="text-xs text-[#6B7280] dark:text-muted-foreground">
                  {t("hotelProfile.emptyDropzoneHint", { max: HOTEL_MAX_PHOTOS })}
                </span>
              </button>
            ) : (
              <>
                <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
                  <SortableContext items={profile.photos} strategy={rectSortingStrategy}>
                    <ul className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                      {profile.photos.map((url, index) => (
                        <SortablePhotoCard
                          key={url}
                          url={url}
                          index={index}
                          coverLabel={t("hotelProfile.coverPhoto")}
                          altText={t("hotelProfile.photoAlt", { index: index + 1 })}
                          busyCrop={croppingUrl === url}
                          onSetCover={() =>
                            setProfile((current) => ({
                              ...current,
                              photos: reduceHotelPhotos(current.photos, { type: "SET_COVER", index }),
                            }))
                          }
                          onCrop={() => void handleRecropPhoto(index, url)}
                          onDelete={() => handleRequestDeletePhoto(index, url)}
                        />
                      ))}

                      {/* Inline 4:3 dashed tile ONLY when n % 4 !== 0 (Zero Orphan Holes!) */}
                      {uploadSlotVariant === "inline-tile" && (
                        <li>
                          <button
                            type="button"
                            disabled={uploading}
                            onClick={() => fileInputRef.current?.click()}
                            className={`flex aspect-[4/3] h-full w-full flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed text-xs font-semibold text-[#0F1B4C] transition ${
                              dropActive
                                ? "border-[#0F1B4C] bg-[#EDF2FA]/60"
                                : "border-[#D1D5DB] dark:border-border bg-[#F8FAFC] dark:bg-secondary/60 hover:border-[#0F1B4C] hover:bg-[#F3F5F8] dark:hover:bg-secondary"
                            }`}
                          >
                            {uploading ? <RefreshIcon size={17} className="animate-spin" aria-hidden="true" /> : <GalleryAddIcon size={17} aria-hidden="true" />}
                            <span>{t("hotelProfile.addPhoto")}</span>
                          </button>
                        </li>
                      )}
                    </ul>
                  </SortableContext>
                </DndContext>

                {/* Full-width 44px compact strip when n = 4, 8, 12, 16 (never an orphan 1/4 box!) */}
                {uploadSlotVariant === "compact-strip" && (
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => fileInputRef.current?.click()}
                    className={`mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-dashed px-4 text-xs font-medium text-[#4B5563] dark:text-muted-foreground transition ${
                      dropActive
                        ? "border-[#0F1B4C] bg-[#EDF2FA]/60 text-[#0F1B4C]"
                        : "border-[#D1D5DB] dark:border-border bg-[#F8FAFC] dark:bg-secondary/60 hover:border-[#0F1B4C] hover:text-[#0F1B4C]"
                    }`}
                  >
                    {uploading ? <RefreshIcon size={15} className="animate-spin" aria-hidden="true" /> : <GalleryAddIcon size={15} aria-hidden="true" />}
                    <span>
                      {t("hotelProfile.dropMoreHint", { remaining: remainingPhotos })}
                    </span>
                  </button>
                )}
              </>
            )}
            {cropDialog}
          </section>
        </div>

        {/* Single merged 280px Sticky Panel (Zero Card-in-Card: 1px #EEF0F4 hairlines) */}
        <aside className="hidden xl:sticky xl:top-[76px] xl:block">
          <div className="overflow-hidden rounded-2xl border border-[#E5E7EB] dark:border-border bg-[#FFFFFF] dark:bg-card">
            {/* 1. Review Submission */}
            <div className="p-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span
                    className={`size-2 rounded-full ${isDirty ? "bg-[#0F1B4C]" : "bg-[#10B981]"}`}
                    aria-hidden="true"
                  />
                  <span className="text-xs font-semibold text-[#111827] dark:text-foreground" aria-live="polite">
                    {isDirty
                      ? `${dirtySectionCount} ${dirtySectionCount === 1 ? "section" : "sections"} edited`
                      : t("hotelProfile.noChanges")}
                  </span>
                </div>
                {isDirty && (
                  <button
                    type="button"
                    onClick={() => setProfile(baseline)}
                    className="text-xs font-medium text-[#6B7280] dark:text-muted-foreground transition hover:text-[#111827] dark:hover:text-foreground hover:underline"
                  >
                    {t("hotelProfile.discard")}
                  </button>
                )}
              </div>
              <button
                type="submit"
                disabled={saving || !isDirty}
                className={`mt-3.5 inline-flex h-10 w-full items-center justify-center rounded-lg px-4 text-sm font-semibold transition ${
                  isDirty
                    ? "bg-[#0F1B4C] text-white hover:bg-[#19296B]"
                    : "cursor-not-allowed bg-[#F3F4F6] text-[#9CA3AF]"
                }`}
              >
                {saving ? t("hotelProfile.submitting") : t("hotelProfile.submit")}
              </button>
            </div>

            {/* 2. Scroll-Spy TOC */}
            <nav aria-label={t("hotelProfile.sectionsNav")} className="border-t border-[#EEF0F4] dark:border-border py-2">
              {sections.map((section) => {
                const isActive = activeSection === section.id;
                const sectionDirty = sectionDirtyMap[section.id as keyof typeof sectionDirtyMap];
                return (
                  <a
                    key={section.id}
                    href={`#${section.id}`}
                    onClick={() => setActiveSection(section.id)}
                    className={`relative flex items-center justify-between px-4 py-2 text-sm transition-colors ${
                      isActive
                        ? "bg-[#F8FAFC] dark:bg-secondary/60 font-semibold text-[#0F1B4C]"
                        : "font-medium text-[#4B5563] dark:text-muted-foreground hover:bg-[#F8FAFC] dark:hover:bg-secondary/70 hover:text-[#111827] dark:hover:text-foreground"
                    }`}
                  >
                    {isActive && (
                      <span
                        aria-hidden="true"
                        className="absolute bottom-1.5 left-0 top-1.5 w-[2px] rounded-r bg-[#0F1B4C]"
                      />
                    )}
                    <span>{section.label}</span>
                    {sectionDirty && (
                      <span
                        className="size-1.5 rounded-full bg-[#0F1B4C]"
                        aria-label={t("hotelProfile.modified")}
                      />
                    )}
                  </a>
                );
              })}
            </nav>

            {/* 3. Outlet Studio Bridge Footer */}
            {studioHref && (
              <div className="border-t border-[#EEF0F4] dark:border-border bg-[#F8FAFC] dark:bg-secondary/60 p-4">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#6B7280] dark:text-muted-foreground">
                    {t("hotelProfile.outletStudio")}
                  </p>
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#4B5563] dark:text-muted-foreground">
                    <span
                      className={`size-1.5 rounded-full ${studioPublished ? "bg-[#10B981]" : "bg-[#9CA3AF]"}`}
                      aria-hidden="true"
                    />
                    {studioPublished ? "Published" : "Draft"}
                  </span>
                </div>
                <p className="mt-1.5 text-xs leading-5 text-[#6B7280] dark:text-muted-foreground">
                  {t("hotelProfile.customizeStorefrontDesc")}
                </p>
                <Link
                  href={studioHref}
                  className="mt-3 inline-flex items-center gap-1.5 text-xs font-semibold text-[#0F1B4C] transition hover:text-[#19296B] hover:underline"
                >
                  {t("hotelProfile.customizeStorefront")}
                  <ArrowRightIcon size={14} aria-hidden="true" />
                </Link>
              </div>
            )}
          </div>
        </aside>
      </div>

      {/* Mobile bottom submit bar */}
      <div className="sticky bottom-20 z-40 -mx-4 mt-1 grid gap-2 border-t border-[#E5E7EB] dark:border-border bg-[#FFFFFF]/95 dark:bg-card/95 px-4 py-3 pb-[max(env(safe-area-inset-bottom),0.75rem)] backdrop-blur sm:static sm:mx-0 sm:flex sm:items-center sm:justify-end sm:gap-3 sm:border-0 sm:bg-transparent sm:p-0 sm:backdrop-blur-none xl:hidden">
        <p className={`text-xs font-semibold ${isDirty ? "text-[#0F1B4C]" : "text-[#6B7280] dark:text-muted-foreground"}`}>
          {isDirty ? t("hotelProfile.unsaved") : t("hotelProfile.noChanges")}
        </p>
        <button
          type="submit"
          disabled={saving || !isDirty}
          className={`inline-flex min-h-11 w-full items-center justify-center rounded-lg px-5 text-sm font-semibold transition sm:w-auto ${
            isDirty
              ? "bg-[#0F1B4C] text-white hover:bg-[#19296B]"
              : "cursor-not-allowed bg-[#F3F4F6] text-[#9CA3AF]"
          }`}
        >
          {saving ? t("hotelProfile.submitting") : t("hotelProfile.submit")}
        </button>
      </div>

      <ActionConfirmationDialog
        open={Boolean(pendingDelete)}
        title={t("hotelProfile.deleteUsedInStudioTitle")}
        description={
          pendingDelete
            ? `This photo is currently referenced by ${pendingDelete.refCount} ${
                pendingDelete.refCount === 1 ? "module" : "modules"
              } in Outlet Studio. Removing it from your Shop gallery may affect those blocks until updated.`
            : ""
        }
        confirmLabel={t("hotelProfile.deletePhoto")}
        tone="danger"
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          if (!pendingDelete) return;
          const idx = pendingDelete.index;
          setPendingDelete(null);
          setProfile((current) => ({
            ...current,
            photos: reduceHotelPhotos(current.photos, { type: "DELETE", index: idx }),
          }));
        }}
      />
    </form>
  );
}

/**
 * Keep hotel stay facts in their moderated profile form and bridge cleanly to the
 * independent fullscreen Outlet Studio route (`/vendor/outlets/studio`).
 */
export function HotelProfileEditor({
  vendorId,
  outletId,
  outletName,
  onClose,
  children,
}: {
  vendorId: string;
  outletId: string;
  outletName: string;
  onClose(): void;
  children: ReactNode | ((builderOnClose: () => void) => ReactNode);
}) {
  const { t } = useTranslation("vendor");
  const { showFeedback } = useActionFeedback();
  const [state, setState] = useState<"loading" | "hotel" | "notHotel" | "error">("loading");
  const [loadError, setLoadError] = useState("");
  const [data, setData] = useState<HotelProfileFormData | null>(null);
  const [studioMeta, setStudioMeta] = useState<{ isPublished: boolean; document: OutletPageDocument | null }>({
    isPublished: false,
    document: null,
  });
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const endpoint = `/api/vendors/${vendorId}/outlets/${outletId}/hotel-profile`;
  const studioHref = `/vendor/outlets/studio?outletId=${encodeURIComponent(outletId)}`;

  const load = useCallback(async () => {
    setLoadError("");
    try {
      const [profileResponse, pageResponse] = await Promise.all([
        fetch(endpoint, { cache: "no-store" }),
        fetch(`/api/vendors/${vendorId}/outlets/${outletId}/page`, { cache: "no-store" }).catch(() => null),
      ]);
      if (profileResponse.status === 409) {
        setState("notHotel");
        return;
      }
      const body = (await profileResponse.json().catch(() => ({}))) as {
        data?: HotelProfileFormData;
        error?: { message?: string };
      };
      if (!profileResponse.ok || !body.data) {
        throw new Error(body.error?.message || "Unable to load shop profile details.");
      }
      setData(body.data);
      if (pageResponse?.ok) {
        const pageBody = (await pageResponse.json().catch(() => ({}))) as {
          data?: { isPublished?: boolean; draft?: OutletPageDocument; published?: OutletPageDocument };
        };
        setStudioMeta({
          isPublished: Boolean(pageBody.data?.isPublished),
          document: pageBody.data?.draft ?? pageBody.data?.published ?? null,
        });
      }
      setState("hotel");
    } catch (error) {
      setLoadError(requestErrorMessage(error, "Unable to load shop profile details."));
      setState("error");
    }
  }, [endpoint, outletId, vendorId]);

  useEffect(() => {
    queueMicrotask(() => {
      void load();
    });
  }, [load]);

  async function submit(profile: HotelProfile) {
    setSaving(true);
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(profile),
      });
      const body = (await response.json()) as { error?: { message?: string } };
      if (!response.ok) throw new Error(body.error?.message ?? t("hotelProfile.errors.submit"));
      showFeedback("success", t("hotelProfile.submitted"));
      await load();
    } catch (error) {
      showFeedback("error", requestErrorMessage(error, t("hotelProfile.errors.submit")));
    } finally {
      setSaving(false);
    }
  }

  async function upload(file: File, add: (url: string) => void) {
    setUploading(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const response = await fetch(`${endpoint}/photos`, { method: "POST", body: form });
      const body = (await response.json()) as { data?: { url?: string }; error?: { message?: string } };
      if (!response.ok || !body.data?.url) throw new Error(body.error?.message ?? t("hotelProfile.errors.upload"));
      add(body.data.url);
    } catch (error) {
      showFeedback("error", requestErrorMessage(error, t("hotelProfile.errors.upload")));
    } finally {
      setUploading(false);
    }
  }

  if (state === "notHotel") return <>{typeof children === "function" ? children(onClose) : children}</>;

  return (
    <div className="w-full space-y-6">
      <header className="mx-auto flex max-w-[1160px] flex-col gap-3 border-b border-[#EEF0F4] dark:border-border pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <p className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.14em] text-[#0F1B4C]">
            <Buildings2Icon size={15} aria-hidden="true" />
            {t("hotelProfile.eyebrow")}
          </p>
          <h1 className="mt-1 truncate text-2xl font-bold tracking-tight text-[#111827] dark:text-foreground">{outletName}</h1>
        </div>
        <div className="flex items-center gap-2">
          <Link
            href={studioHref}
            className="inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-[#D1D5DB] dark:border-border bg-[#FFFFFF] dark:bg-card px-4 text-sm font-semibold text-[#0F1B4C] transition hover:border-[#0F1B4C] hover:bg-[#F3F5F8] dark:hover:bg-secondary"
          >
            <Pen2Icon size={15} aria-hidden="true" />
            {t("hotelProfile.openOutletStudio")}
          </Link>
          <button
            type="button"
            aria-label={t("hotelProfile.close")}
            onClick={onClose}
            className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg border border-[#E5E7EB] dark:border-border bg-[#FFFFFF] dark:bg-card text-[#4B5563] dark:text-muted-foreground transition hover:bg-[#F3F5F8] dark:hover:bg-secondary hover:text-[#111827] dark:hover:text-foreground"
          >
            <CloseIcon size={17} aria-hidden="true" />
          </button>
        </div>
      </header>
      {state === "error" ? (
        <div
          role="alert"
          className="mx-auto flex max-w-[1160px] flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#FECACA] bg-[#FEF2F2] px-5 py-4 text-sm text-[#B91C1C]"
        >
          <span>{loadError || "Unable to load shop profile details."}</span>
          <button
            type="button"
            onClick={() => {
              setState("loading");
              void load();
            }}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#FCA5A5] bg-white dark:bg-card px-3.5 text-xs font-semibold text-[#B91C1C] transition hover:bg-[#FEF2F2]"
          >
            <RefreshIcon size={13} aria-hidden="true" />
            {t("hotelProfile.retry")}
          </button>
        </div>
      ) : state === "loading" || !data ? (
        <p className="mx-auto flex max-w-[1160px] items-center gap-2 text-sm text-[#6B7280] dark:text-muted-foreground">
          <RefreshIcon size={15} className="animate-spin" aria-hidden="true" />
          {t("hotelProfile.loading")}
        </p>
      ) : (
        <HotelProfileForm
          key={JSON.stringify(data.pending ?? data.live)}
          data={data}
          saving={saving}
          uploading={uploading}
          studioHref={studioHref}
          studioPublished={studioMeta.isPublished}
          studioDocument={studioMeta.document}
          onSubmit={(profile) => void submit(profile)}
          onUpload={(file, add) => void upload(file, add)}
        />
      )}
    </div>
  );
}
