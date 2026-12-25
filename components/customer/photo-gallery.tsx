"use client";

import Image from "next/image";
import { useRef, useState, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/components/utils";
import { isOptimizableImageUrl, storageImageLoader } from "@/lib/storage/optimizable-image";
import type { GalleryItem } from "@/lib/vendor/outlet-page-schema";

/** The titled panels of a shop page: gallery, FAQ and a hotel's About. */
export const SHOP_PANEL_CLASS = "min-w-0 rounded-2xl border border-border bg-card p-4 sm:p-6";
export const SHOP_PANEL_TITLE_CLASS = "trim-text font-[family-name:var(--font-display)] text-2xl font-bold text-foreground";

const PAGE_SIZE = 6;
const ARROW_CLASS = "size-10 border-transparent hover:text-accent hover:shadow-none active:text-accent";

/** A shop's photos, six a page; pressing one enlarges it. readOnly (vendor previews) shows the first six with nothing to press. */
export function PhotoGallery({ photos, alt, titleId, readOnly = false, className }: {
  photos: readonly GalleryItem[];
  /** For a photo without its own description. */
  alt: string;
  titleId: string;
  readOnly?: boolean;
  className?: string;
}) {
  const { t } = useTranslation("customer");
  const [page, setPage] = useState(0);
  const [isZoomed, setIsZoomed] = useState(false);
  const [zoomedIndex, setZoomedIndex] = useState(0);
  const openerRef = useRef<HTMLButtonElement | null>(null);

  if (!photos.length) return null;

  const totalPages = Math.ceil(photos.length / PAGE_SIZE);
  const pageStart = Math.min(page, totalPages - 1) * PAGE_SIZE;
  const zoomed = photos[Math.min(zoomedIndex, photos.length - 1)];
  const zoomedAlt = zoomed.alt || alt;

  function move(step: number) {
    setZoomedIndex((index) => (index + step + photos.length) % photos.length);
  }

  function handleKeyDown(event: KeyboardEvent) {
    if (event.key === "ArrowLeft") move(-1);
    else if (event.key === "ArrowRight") move(1);
  }

  return (
    <section aria-labelledby={titleId} className={cn(SHOP_PANEL_CLASS, className)}>
      <h2 id={titleId} className={SHOP_PANEL_TITLE_CLASS}>{t("ui.shop.gallery")}</h2>
      <div className="mt-6 grid grid-cols-3 gap-2.5">
        {photos.slice(pageStart, pageStart + PAGE_SIZE).map((photo, offset) => {
          const index = pageStart + offset;
          const image = <Image src={photo.url} alt={photo.alt || alt} fill sizes="(min-width: 1280px) 400px, 33vw" unoptimized={!isOptimizableImageUrl(photo.url)} loader={storageImageLoader(photo.url)} className="object-cover transition-transform duration-[450ms] ease-out motion-reduce:transition-none [@media(hover:hover)]:group-hover/photo:scale-[1.04] motion-reduce:group-hover/photo:scale-100" />;
          const frame = "relative aspect-[4/3] overflow-hidden rounded-[8px] bg-secondary";
          return readOnly ? <div key={index} className={frame}>{image}</div> : (
            <button
              key={index}
              type="button"
              aria-label={t("ui.shop.enlargePhoto", { number: index + 1 })}
              onClick={(event) => { openerRef.current = event.currentTarget; setZoomedIndex(index); setIsZoomed(true); }}
              className={cn(frame, "group/photo cursor-zoom-in focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-primary")}
            >
              {image}
            </button>
          );
        })}
      </div>
      {!readOnly && totalPages > 1 && (
        // The arrows have a 40px touch area but no visible box, so it reaches past the panel's padding.
        <div className="-mb-2.5 -mr-2.5 mt-2.5 flex items-center justify-end gap-1 text-sm font-bold text-primary">
          <Button type="button" variant="icon" size="icon" className={ARROW_CLASS} aria-label={t("ui.shop.previousPhotos")} disabled={pageStart === 0} onClick={() => setPage(pageStart / PAGE_SIZE - 1)}><ChevronLeft aria-hidden="true" /></Button>
          <span aria-live="polite">{`${pageStart / PAGE_SIZE + 1} / ${totalPages}`}</span>
          <Button type="button" variant="icon" size="icon" className={ARROW_CLASS} aria-label={t("ui.shop.nextPhotos")} disabled={pageStart + PAGE_SIZE >= photos.length} onClick={() => setPage(pageStart / PAGE_SIZE + 1)}><ChevronRight aria-hidden="true" /></Button>
        </div>
      )}
      {!readOnly && (
        <Dialog open={isZoomed} onOpenChange={setIsZoomed}>
          <DialogContent
            aria-describedby={undefined}
            hideCloseButton
            overlayClassName="bg-black/85"
            onKeyDown={handleKeyDown}
            onCloseAutoFocus={(event) => { event.preventDefault(); openerRef.current?.focus(); }}
            className="flex h-[min(86dvh,820px)] flex-col gap-0 rounded-none border-0 bg-transparent p-0 text-white shadow-none outline-none sm:max-w-[min(1100px,calc(100%-2rem))]"
          >
            <DialogTitle className="sr-only">{zoomedAlt}</DialogTitle>
            <div className="relative min-h-0 flex-1">
              <Image key={zoomed.url} src={zoomed.url} alt={zoomedAlt} fill sizes="(min-width: 1132px) 1100px, 100vw" unoptimized={!isOptimizableImageUrl(zoomed.url)} loader={storageImageLoader(zoomed.url)} className="object-contain" />
            </div>
            {photos.length > 1 && (
              <div className="flex h-14 shrink-0 items-center justify-center gap-3 text-sm">
                <Button type="button" variant="iconOnDark" size="icon" className="size-10 border-transparent hover:border-transparent" aria-label={t("ui.outlet.previousPhoto")} onClick={() => move(-1)}><ChevronLeft aria-hidden="true" /></Button>
                <span aria-live="polite">{`${zoomedIndex + 1} / ${photos.length}`}</span>
                <Button type="button" variant="iconOnDark" size="icon" className="size-10 border-transparent hover:border-transparent" aria-label={t("ui.outlet.nextPhoto")} onClick={() => move(1)}><ChevronRight aria-hidden="true" /></Button>
              </div>
            )}
            <DialogClose asChild>
              <Button type="button" variant="iconOnDark" size="icon" className="absolute right-2 top-2 size-10 border-transparent bg-black/55 hover:border-transparent" aria-label={t("common:actions.close")}><X aria-hidden="true" /></Button>
            </DialogClose>
          </DialogContent>
        </Dialog>
      )}
    </section>
  );
}
