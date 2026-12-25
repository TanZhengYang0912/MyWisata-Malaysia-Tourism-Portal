"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useStudioLabel } from "@/lib/vendor/studio-labels";
import {
  SOLID_SURFACE_PRESETS,
  hexToHsv,
  hsvToHex,
  normalizeHex,
} from "@/lib/vendor/outlet-surface";

interface ColorPickerPopoverProps {
  value: string;
  opacity?: number;
  showOpacity?: boolean;
  label?: string;
  onChange: (hex: string, opacity?: number) => void;
  onChangeEnd?: () => void;
}

/**
 * Custom HSV color picker popover with curated harmonious swatches,
 * 2D saturation/value canvas, Hue & Opacity sliders, and #HEX input.
 * Replaces native `<input type="color">` everywhere in Outlet Studio.
 */
export function ColorPickerPopover({
  value,
  opacity = 1,
  showOpacity = false,
  label = "Color",
  onChange,
  onChangeEnd,
}: ColorPickerPopoverProps) {
  const { t } = useTranslation("vendor");
  const studioLabel = useStudioLabel();
  const normalized = normalizeHex(value, "#FFFFFF");
  const [open, setOpen] = useState(false);
  const [hexDraft, setHexDraft] = useState<string | null>(null);
  const [hueOverride, setHueOverride] = useState<number | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const svPlaneRef = useRef<HTMLDivElement>(null);
  const draggingSvRef = useRef(false);

  const derivedHsv = hexToHsv(normalized);
  const hsv = {
    h: hueOverride ?? derivedHsv.h,
    s: derivedHsv.s,
    v: derivedHsv.v,
  };
  const displayedHex = hexDraft ?? normalized;

  useEffect(() => {
    if (!open) return;
    const handleOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
        setHexDraft(null);
        setHueOverride(null);
        onChangeEnd?.();
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        setHexDraft(null);
        setHueOverride(null);
        onChangeEnd?.();
      }
    };
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [onChangeEnd, open]);

  const applyHsv = (nextH: number, nextS: number, nextV: number) => {
    const clampedS = Math.max(0, Math.min(1, nextS));
    const clampedV = Math.max(0, Math.min(1, nextV));
    const nextHex = hsvToHex(nextH, clampedS, clampedV);
    setHueOverride(nextH);
    setHexDraft(null);
    onChange(nextHex, opacity);
  };

  const updateSvFromPointer = (clientX: number, clientY: number) => {
    const plane = svPlaneRef.current;
    if (!plane) return;
    const rect = plane.getBoundingClientRect();
    const s = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const v = Math.max(0, Math.min(1, 1 - (clientY - rect.top) / rect.height));
    applyHsv(hsv.h, s, v);
  };

  return (
    <div ref={containerRef} className="relative space-y-2">
      {/* Harmonious 9-swatch palette */}
      <div className="flex flex-wrap items-center gap-1.5">
        {SOLID_SURFACE_PRESETS.map((preset) => {
          const active = normalized === preset.hex;
          return (
            <button
              key={preset.id}
              type="button"
              title={`${studioLabel(preset.label)} (${preset.hex})`}
              aria-label={t("studio.colorPicker.select", { color: studioLabel(preset.label) })}
              onClick={() => {
                onChange(preset.hex, opacity);
                onChangeEnd?.();
              }}
              className={`size-6 rounded-full border transition ${
                active
                  ? "scale-110 border-[#0F1B4C] ring-2 ring-[#0F1B4C]/25"
                  : "border-[#D1D5DB] hover:scale-105"
              }`}
              style={{ backgroundColor: preset.hex }}
            />
          );
        })}
        <button
          type="button"
          aria-expanded={open}
          aria-label={t("studio.colorPicker.openCustom", { name: label })}
          onClick={() => setOpen((current) => !current)}
          className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-[#D1D5DB] bg-[#FFFFFF] px-2 text-[11px] font-medium text-[#111827] transition hover:border-[#0F1B4C]"
        >
          <span
            className="size-3.5 rounded-sm border border-[#D1D5DB]"
            style={{ backgroundColor: normalized }}
          />
          <span className="font-mono tabular-nums">{normalized}</span>
        </button>
      </div>

      {/* Custom HSV Popover */}
      {open && (
        <div className="absolute left-0 right-0 top-[calc(100%+6px)] z-50 rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] p-3 shadow-xl">
          {/* Saturation / Brightness 2D Plane */}
          <div
            ref={svPlaneRef}
            onPointerDown={(event) => {
              event.currentTarget.setPointerCapture(event.pointerId);
              draggingSvRef.current = true;
              updateSvFromPointer(event.clientX, event.clientY);
            }}
            onPointerMove={(event) => {
              if (!draggingSvRef.current) return;
              updateSvFromPointer(event.clientX, event.clientY);
            }}
            onPointerUp={() => {
              draggingSvRef.current = false;
              onChangeEnd?.();
            }}
            onPointerCancel={() => {
              draggingSvRef.current = false;
              onChangeEnd?.();
            }}
            className="relative h-32 w-full cursor-crosshair overflow-hidden rounded-lg border border-[#E5E7EB]"
            style={{ backgroundColor: hsvToHex(hsv.h, 1, 1) }}
          >
            <div
              className="absolute inset-0"
              style={{ background: "linear-gradient(to right, #FFFFFF, transparent)" }}
            />
            <div
              className="absolute inset-0"
              style={{ background: "linear-gradient(to top, #000000, transparent)" }}
            />
            <span
              className="pointer-events-none absolute size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow"
              style={{
                left: `${hsv.s * 100}%`,
                top: `${(1 - hsv.v) * 100}%`,
                backgroundColor: normalized,
              }}
            />
          </div>

          {/* Hue slider */}
          <div className="mt-3 space-y-2">
            <label className="block text-[11px] font-medium text-[#6B7280]">
              {t("studio.colorPicker.hue")}
              <input
                type="range"
                min={0}
                max={359}
                value={hsv.h}
                onChange={(event) => applyHsv(Number(event.target.value), hsv.s, hsv.v)}
                onMouseUp={() => onChangeEnd?.()}
                onTouchEnd={() => onChangeEnd?.()}
                className="mt-1 h-2.5 w-full cursor-pointer appearance-none rounded-full"
                style={{
                  background: "linear-gradient(to right, #ef4444, #eab308, #22c55e, #06b6d4, #3b82f6, #a855f7, #ef4444)",
                }}
              />
            </label>

            {showOpacity && (
              <label className="block text-[11px] font-medium text-[#6B7280]">
                <span className="flex items-center justify-between">
                  <span>{t("studio.colorPicker.opacity")}</span>
                  <span className="tabular-nums">{Math.round(opacity * 100)}%</span>
                </span>
                <input
                  type="range"
                  min={10}
                  max={100}
                  value={Math.round(opacity * 100)}
                  onChange={(event) => onChange(normalized, Number(event.target.value) / 100)}
                  onMouseUp={() => onChangeEnd?.()}
                  onTouchEnd={() => onChangeEnd?.()}
                  className="mt-1 w-full accent-[#0F1B4C]"
                />
              </label>
            )}

            <div className="flex items-center gap-2 pt-1">
              <span className="text-[11px] font-medium text-[#6B7280]">{t("studio.colorPicker.hex")}</span>
              <input
                type="text"
                value={displayedHex}
                onChange={(event) => {
                  const val = event.target.value.toUpperCase();
                  setHexDraft(val);
                  if (/^#[0-9A-F]{6}$/.test(val)) {
                    setHueOverride(null);
                    onChange(val, opacity);
                  }
                }}
                onBlur={() => {
                  const fixed = normalizeHex(displayedHex, normalized);
                  setHexDraft(null);
                  setHueOverride(null);
                  onChange(fixed, opacity);
                  onChangeEnd?.();
                }}
                className="h-8 flex-1 rounded-md border border-[#D1D5DB] bg-white px-2 font-mono text-xs text-[#111827] outline-none focus:border-[#0F1B4C]"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
