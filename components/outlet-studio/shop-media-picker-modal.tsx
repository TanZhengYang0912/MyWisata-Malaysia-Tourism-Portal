"use client";

import NextImage from "next/image";

import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { CloseIcon } from "@solar-icons/react/linear/close";
import { GalleryAddIcon } from "@solar-icons/react/linear/gallery-add";
import { RefreshIcon } from "@solar-icons/react/linear/refresh";
import { CheckCircleIcon } from "@solar-icons/react/bold/check-circle";
import { requestErrorMessage } from "@/lib/request-error-message";

interface ShopMediaPickerModalProps {
  open: boolean;
  vendorId: string;
  outletId: string;
  shopPhotos: string[];
  studioMediaUrls: string[];
  selectedUrl?: string;
  canSaveToShopPhotos?: boolean;
  onSelect: (result: { url: string; assetId?: string }) => void;
  onSavedToShopPhotos?: (url: string) => void;
  onClose: () => void;
}

/**
 * Shared Photo Library modal for Outlet Studio.
 * Default tab: `Shop library` (lists official Shop photos with `Cover` badge on index 0
 * + existing Studio images). Second tab: `Upload new` with optional `Also save to Shop photos`.
 */
export function ShopMediaPickerModal({
  open,
  vendorId,
  outletId,
  shopPhotos,
  studioMediaUrls,
  selectedUrl,
  canSaveToShopPhotos = false,
  onSelect,
  onSavedToShopPhotos,
  onClose,
}: ShopMediaPickerModalProps) {
  const { t } = useTranslation("vendor");
  const [tab, setTab] = useState<"shop" | "upload">("shop");
  const [alsoSaveOverride, setAlsoSaveOverride] = useState<boolean | null>(null);
  const alsoSaveToShop = alsoSaveOverride ?? canSaveToShopPhotos;
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  if (!open) return null;

  const extraStudioUrls = studioMediaUrls.filter((url) => !shopPhotos.includes(url));

  async function handleUploadFile(file: File) {
    setUploading(true);
    setError("");
    try {
      const form = new FormData();
      form.append("file", file);
      if (alsoSaveToShop && canSaveToShopPhotos) {
        const response = await fetch(
          `/api/vendors/${vendorId}/outlets/${outletId}/hotel-profile/photos`,
          { method: "POST", body: form },
        );
        const payload = (await response.json()) as { data?: { url?: string }; error?: { message?: string } };
        if (!response.ok || !payload.data?.url) {
          throw new Error(payload.error?.message || "Upload failed");
        }
        onSavedToShopPhotos?.(payload.data.url);
        onSelect({ url: payload.data.url, assetId: `shop:${payload.data.url}` });
        onClose();
        return;
      }

      form.append("kind", "image");
      const response = await fetch(`/api/vendors/${vendorId}/media/upload`, {
        method: "POST",
        body: form,
      });
      const payload = (await response.json()) as { data?: { url?: string }; error?: { message?: string } };
      if (!response.ok || !payload.data?.url) {
        throw new Error(payload.error?.message || "Upload failed");
      }
      onSelect({ url: payload.data.url });
      onClose();
    } catch (reason) {
      setError(requestErrorMessage(reason, "Upload failed"));
    } finally {
      setUploading(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-[#0F1B4C]/40 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t("studio.mediaPicker.dialogLabel")}
        onClick={(event) => event.stopPropagation()}
        className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] shadow-2xl"
      >
        <header className="flex items-center justify-between border-b border-[#EEF0F4] px-5 py-3.5">
          <div>
            <h3 className="text-base font-semibold text-[#111827]">{t("studio.mediaPicker.title")}</h3>
            <p className="text-xs text-[#6B7280]">{t("studio.mediaPicker.subtitle")}</p>
          </div>
          <button
            type="button"
            aria-label={t("studio.mediaPicker.closeLabel")}
            onClick={onClose}
            className="grid size-8 place-items-center rounded-lg text-[#6B7280] transition hover:bg-[#F3F5F8] hover:text-[#111827]"
          >
            <CloseIcon size={16} aria-hidden="true" />
          </button>
        </header>

        {/* Dual Tabs */}
        <div className="flex gap-6 border-b border-[#EEF0F4] px-5">
          <button
            type="button"
            onClick={() => setTab("shop")}
            className={`relative py-2.5 text-sm font-semibold transition ${
              tab === "shop" ? "text-[#0F1B4C]" : "text-[#6B7280] hover:text-[#111827]"
            }`}
          >
            {t("studio.mediaPicker.shopLibraryTab", { count: shopPhotos.length })}
            {tab === "shop" && <span className="absolute inset-x-0 bottom-0 h-0.5 bg-[#0F1B4C]" />}
          </button>
          <button
            type="button"
            onClick={() => setTab("upload")}
            className={`relative py-2.5 text-sm font-semibold transition ${
              tab === "upload" ? "text-[#0F1B4C]" : "text-[#6B7280] hover:text-[#111827]"
            }`}
          >
            {t("studio.mediaPicker.uploadNewTab")}
            {tab === "upload" && <span className="absolute inset-x-0 bottom-0 h-0.5 bg-[#0F1B4C]" />}
          </button>
        </div>

        <div className="min-h-[280px] flex-1 overflow-y-auto p-5">
          {tab === "shop" ? (
            <div className="space-y-5">
              {shopPhotos.length > 0 ? (
                <div>
                  <p className="mb-2.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-[#6B7280]">
                    {t("studio.mediaPicker.officialShopPhotos")}
                  </p>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                    {shopPhotos.map((url, index) => {
                      const active = selectedUrl === url;
                      return (
                        <button
                          key={url}
                          type="button"
                          onClick={() => {
                            onSelect({ url, assetId: `shop:${index}:${url}` });
                            onClose();
                          }}
                          className={`group relative aspect-[4/3] overflow-hidden rounded-xl border text-left transition ${
                            active
                              ? "border-[#0F1B4C] ring-2 ring-[#0F1B4C]/25"
                              : "border-[#E5E7EB] hover:border-[#0F1B4C]"
                          }`}
                        >
                          <NextImage unoptimized width={800} height={800} src={url} alt={`Shop photo ${index + 1}`} className="h-full w-full object-cover" />
                          {index === 0 && (
                            <span className="absolute left-2 top-2 rounded-md bg-[#0F1B4C]/90 px-2 py-0.5 text-[10px] font-semibold text-white">
                              {t("studio.mediaPicker.cover")}
                            </span>
                          )}
                          {active && (
                            <span className="absolute right-2 top-2 rounded-full bg-white text-[#0F1B4C] shadow">
                              <CheckCircleIcon size={18} aria-hidden="true" />
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-[#D1D5DB] bg-[#F8FAFC] px-5 py-10 text-center">
                  <p className="text-sm font-semibold text-[#111827]">{t("studio.mediaPicker.noPhotosTitle")}</p>
                  <p className="mt-1 text-xs text-[#6B7280]">
                    {t("studio.mediaPicker.noPhotosDescription")}
                  </p>
                  <button
                    type="button"
                    onClick={() => setTab("upload")}
                    className="mt-4 inline-flex h-9 items-center rounded-lg bg-[#0F1B4C] px-4 text-xs font-semibold text-white hover:bg-[#19296B]"
                  >
                    {t("studio.mediaPicker.uploadPhotoAction")}
                  </button>
                </div>
              )}

              {extraStudioUrls.length > 0 && (
                <div>
                  <p className="mb-2.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-[#6B7280]">
                    {t("studio.mediaPicker.otherStudioPhotos")}
                  </p>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                    {extraStudioUrls.map((url, index) => (
                      <button
                        key={url}
                        type="button"
                        onClick={() => {
                          onSelect({ url });
                          onClose();
                        }}
                        className="relative aspect-[4/3] overflow-hidden rounded-xl border border-[#E5E7EB] transition hover:border-[#0F1B4C]"
                      >
                        <NextImage unoptimized width={800} height={800} src={url} alt={`Studio photo ${index + 1}`} className="h-full w-full object-cover" />
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              <input
                ref={inputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="sr-only"
                disabled={uploading}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (file) void handleUploadFile(file);
                }}
              />
              <button
                type="button"
                disabled={uploading}
                onClick={() => inputRef.current?.click()}
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => {
                  event.preventDefault();
                  const file = event.dataTransfer.files?.[0];
                  if (file) void handleUploadFile(file);
                }}
                className="flex min-h-[200px] w-full flex-col items-center justify-center gap-2.5 rounded-xl border border-dashed border-[#D1D5DB] bg-[#F8FAFC] px-6 py-8 text-center transition hover:border-[#0F1B4C] hover:bg-[#F3F5F8] disabled:opacity-60"
              >
                <span className="grid size-11 place-items-center rounded-full bg-white text-[#0F1B4C] shadow-sm">
                  {uploading ? <RefreshIcon size={20} className="animate-spin" aria-hidden="true" /> : <GalleryAddIcon size={20} aria-hidden="true" />}
                </span>
                <span className="text-sm font-semibold text-[#111827]">
                  {uploading ? "Uploading photo..." : "Drop an image here or click to browse"}
                </span>
                <span className="text-xs text-[#6B7280]">{t("studio.mediaPicker.formatsHint")}</span>
              </button>

              {canSaveToShopPhotos && (
                <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-[#E5E7EB] bg-[#F8FAFC] px-3.5 py-2.5 text-xs font-medium text-[#111827]">
                  <input
                    type="checkbox"
                    checked={alsoSaveToShop}
                    onChange={(event) => setAlsoSaveOverride(event.target.checked)}
                  />
                  <span>{t("studio.mediaPicker.alsoSaveToShopPhotos")}</span>
                </label>
              )}

              {error && (
                <p role="alert" className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C]">
                  {error}
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
