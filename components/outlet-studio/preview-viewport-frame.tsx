"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { BuilderViewport } from "@/components/vendor/outlet-builder-ui";
import { resolveBodyFontCss } from "@/lib/vendor/outlet-surface";

interface PreviewViewportFrameProps {
  viewport: BuilderViewport;
  backgroundColor?: string;
  fontFamily?: string;
  fontPairing?: "modern-sans" | "resort-editorial";
  children: ReactNode;
}

const TARGET_WIDTHS: Record<BuilderViewport, number> = {
  desktop: 1120,
  tablet: 768,
  mobile: 390,
};

/**
 * ResizeObserver-backed viewport container that renders the canvas at its true
 * target width (1120px / 768px / 390px) and scales smoothly when the stage is
 * narrower, synchronizing the outer height so there is zero horizontal overflow
 * and zero phantom whitespace below scaled canvases.
 */
export function PreviewViewportFrame({
  viewport,
  backgroundColor = "#F6F7F9",
  fontFamily,
  fontPairing,
  children,
}: PreviewViewportFrameProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [availableWidth, setAvailableWidth] = useState<number>(1120);
  const [contentHeight, setContentHeight] = useState<number>(0);

  const targetWidth = TARGET_WIDTHS[viewport];

  useEffect(() => {
    const host = hostRef.current;
    const content = contentRef.current;
    if (!host || !content || typeof ResizeObserver === "undefined") return;

    const measure = () => {
      const nextWidth = host.clientWidth;
      if (nextWidth > 0) {
        setAvailableWidth((prev) => (prev === nextWidth ? prev : nextWidth));
      }
      const nextHeight = content.scrollHeight;
      if (nextHeight > 0) {
        setContentHeight((prev) => (prev === nextHeight ? prev : nextHeight));
      }
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    observer.observe(content);
    return () => observer.disconnect();
  }, [viewport]);

  const scale = Math.min(1, availableWidth > 0 ? availableWidth / targetWidth : 1);
  const scaledHeight = contentHeight > 0 ? Math.ceil(contentHeight * scale) : undefined;
  const scaledWidth = Math.round(targetWidth * scale);

  const frameStyleClass =
    viewport === "mobile"
      ? "rounded-[36px] border-[9px] border-[#0F1B4C] shadow-[0_24px_60px_-20px_rgba(15,27,76,0.34)]"
      : viewport === "tablet"
        ? "rounded-[22px] border border-[#E2E8F0] shadow-[0_18px_46px_-18px_rgba(15,27,76,0.18)]"
        : "rounded-[18px] border border-[#E2E8F0] shadow-[0_14px_40px_-18px_rgba(15,27,76,0.14)]";

  return (
    <div ref={hostRef} className="w-full">
      <div
        className="relative mx-auto"
        style={{
          width: `${scaledWidth}px`,
          height: scaledHeight ? `${scaledHeight}px` : undefined,
        }}
      >
        <div
          ref={contentRef}
          data-viewport={viewport}
          data-scale={scale.toFixed(3)}
          className={`origin-top-left overflow-hidden transition-[background-color] duration-200 ${frameStyleClass}`}
          style={{
            width: `${targetWidth}px`,
            transform: scale < 0.999 ? `scale(${scale})` : undefined,
            backgroundColor,
            fontFamily: resolveBodyFontCss(fontFamily, fontPairing),
          }}
        >
          {children}
        </div>
      </div>
    </div>
  );
}
