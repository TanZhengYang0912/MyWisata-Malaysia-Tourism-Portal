"use client";

import Image from "next/image";
import { useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, ImageOff } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { isOptimizableImageUrl, storageImageLoader } from "@/lib/storage/optimizable-image";

const VISIBLE_THUMBS = 5;
// Arrows sit on the thumbnails; the one that leads nowhere disappears.
const ARROW = "absolute top-1/2 size-10 -translate-y-1/2 bg-card disabled:opacity-0";

/** The square product photo, its thumbnails (five in view) and the round actions under them. */
export function ProductGallery({ images, alt, actions }: { images: string[]; alt: string; actions: ReactNode }) {
  const { t } = useTranslation("customer");
  const listRef = useRef<HTMLUListElement>(null);
  const [index, setIndex] = useState(0);
  const [edge, setEdge] = useState({ start: true, end: false });
  const src = images[index] ?? images[0];

  const scrollThumbs = (direction: 1 | -1) => {
    const list = listRef.current;
    if (list) list.scrollLeft += direction * list.clientWidth;
  };

  return (
    <div className="mx-auto w-full min-w-0 max-w-[440px]">
      <div className="relative aspect-square overflow-hidden rounded-[8px] bg-secondary">
        {src ? (
          <Image src={src} alt={alt} fill sizes="(min-width: 640px) 440px, 100vw" loading="eager" fetchPriority="high" unoptimized={!isOptimizableImageUrl(src)} loader={storageImageLoader(src)} className="object-cover" />
        ) : (
          <div className="flex h-full items-center justify-center text-primary"><ImageOff size={32} strokeWidth={1.5} aria-hidden="true" /></div>
        )}
      </div>
      {images.length > 1 && (
        <div className="relative mt-3">
          <ul
            ref={listRef}
            onScroll={(event) => {
              const { scrollLeft, clientWidth, scrollWidth } = event.currentTarget;
              setEdge({ start: scrollLeft <= 1, end: scrollLeft + clientWidth >= scrollWidth - 1 });
            }}
            className="hide-scrollbar -m-0.5 flex gap-2.5 overflow-x-auto p-0.5 motion-safe:scroll-smooth"
          >
            {images.map((image, position) => (
              <li key={image} className="shrink-0 basis-[calc((100%-2.5rem)/5)]">
                <button
                  type="button"
                  aria-label={t("ui.product.photo", { number: position + 1 })}
                  aria-pressed={position === index}
                  onClick={() => setIndex(position)}
                  className="relative block aspect-square w-full cursor-pointer overflow-hidden rounded-[8px] shadow-[0_0_0_1px_var(--border)] outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-pressed:shadow-[0_0_0_2px_var(--primary)]"
                >
                  <Image src={image} alt="" fill sizes="80px" unoptimized={!isOptimizableImageUrl(image)} loader={storageImageLoader(image)} className="object-cover" />
                </button>
              </li>
            ))}
          </ul>
          {images.length > VISIBLE_THUMBS && <>
            <Button variant="icon" size="icon" className={`${ARROW} left-1`} disabled={edge.start} aria-label={t("ui.product.previousPhotos")} onClick={() => scrollThumbs(-1)}><ChevronLeft aria-hidden="true" /></Button>
            <Button variant="icon" size="icon" className={`${ARROW} right-1`} disabled={edge.end} aria-label={t("ui.product.nextPhotos")} onClick={() => scrollThumbs(1)}><ChevronRight aria-hidden="true" /></Button>
          </>}
        </div>
      )}
      <div className="mt-4 flex justify-center lg:mt-5">{actions}</div>
    </div>
  );
}
