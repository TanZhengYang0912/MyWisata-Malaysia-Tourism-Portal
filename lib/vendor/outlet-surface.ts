import type React from 'react';

export type SurfaceMode = 'solid' | 'gradient' | 'photo';
export type CardFraming = 'bordered' | 'borderless' | 'elevated';
export type ButtonVisualStyle = 'solid' | 'outline' | 'link';
export type PhotoFitMode = 'cover' | 'contain';
export type PhotoOverlayMode = 'none' | 'dark' | 'light';

export interface OutletBlockSurface {
  mode: SurfaceMode;
  solidColor?: string;
  solidOpacity?: number;
  gradientPreset?: string;
  gradientFrom?: string;
  gradientTo?: string;
  gradientAngle?: number;
  photoUrl?: string;
  photoAssetId?: string;
  photoFit?: PhotoFitMode;
  focalX?: number;
  focalY?: number;
  overlayMode?: PhotoOverlayMode;
  overlayOpacity?: number;
  framing?: CardFraming;
  buttonStyle?: ButtonVisualStyle;
}

export interface SolidColorPreset {
  id: string;
  label: string;
  hex: string;
}

export interface GradientPreset {
  id: string;
  label: string;
  from: string;
  to: string;
  angle: number;
}

export const SOLID_SURFACE_PRESETS: SolidColorPreset[] = [
  { id: 'white', label: 'Pure white', hex: '#FFFFFF' },
  { id: 'ivory', label: 'Warm ivory', hex: '#FAF8F5' },
  { id: 'mist', label: 'Mist gray', hex: '#F3F5F8' },
  { id: 'sand', label: 'Warm sand', hex: '#F3ECE1' },
  { id: 'ice', label: 'Ice blue', hex: '#EDF2FA' },
  { id: 'navy', label: 'Brand navy', hex: '#0F1B4C' },
  { id: 'slate', label: 'Deep slate', hex: '#1E293B' },
  { id: 'charcoal', label: 'Charcoal', hex: '#111827' },
  { id: 'pine', label: 'Pine green', hex: '#133A2E' },
];

export const GRADIENT_SURFACE_PRESETS: GradientPreset[] = [
  { id: 'coastal-dawn', label: 'Coastal Dawn', from: '#F5F7FB', to: '#E6EEF8', angle: 135 },
  { id: 'warm-linen', label: 'Warm Linen', from: '#FAF8F5', to: '#EFE5D6', angle: 135 },
  { id: 'navy-silk', label: 'Navy Silk', from: '#0F1B4C', to: '#1D337A', angle: 135 },
  { id: 'forest-mist', label: 'Forest Mist', from: '#133A2E', to: '#1F5645', angle: 135 },
  { id: 'midnight-slate', label: 'Midnight Slate', from: '#111827', to: '#283548', angle: 145 },
  { id: 'sunset-sand', label: 'Sunset Sand', from: '#FBF4EC', to: '#F1DFC8', angle: 120 },
];

export function normalizeHex(input: string | undefined, fallback = '#FFFFFF'): string {
  if (!input) return fallback;
  const trimmed = input.trim();
  const shortMatch = /^#([0-9a-fA-F]{3})$/.exec(trimmed);
  if (shortMatch) {
    const [r, g, b] = shortMatch[1].split('');
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }
  const fullMatch = /^#([0-9a-fA-F]{6})$/.exec(trimmed);
  if (fullMatch) return `#${fullMatch[1].toUpperCase()}`;
  return fallback;
}

export function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = normalizeHex(hex, '#FFFFFF').slice(1);
  return {
    r: Number.parseInt(clean.slice(0, 2), 16),
    g: Number.parseInt(clean.slice(2, 4), 16),
    b: Number.parseInt(clean.slice(4, 6), 16),
  };
}

export function hexToRgba(hex: string, opacity = 1): string {
  const { r, g, b } = hexToRgb(hex);
  const clamped = Math.max(0, Math.min(1, opacity));
  return clamped >= 1 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${Number(clamped.toFixed(2))})`;
}

/**
 * WCAG 2.1 relative luminance (0 = pure black, 1 = pure white).
 */
export function computeRelativeLuminance(hex: string): number {
  const { r, g, b } = hexToRgb(hex);
  const linearize = (channel: number) => {
    const s = channel / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * linearize(r) + 0.7152 * linearize(g) + 0.0722 * linearize(b);
}

/**
 * Automatic WCAG contrast engine.
 * When relative luminance L < 0.35 (or a photo uses a dark overlay scrim),
 * returns 'dark' so blocks render `data-surface="dark"` with white headings,
 * soft translucent body text, and inverted white-on-navy primary buttons.
 */
export function resolveSurfaceContrast(
  surface?: OutletBlockSurface | null,
  legacyBackgroundColor?: string,
): 'dark' | 'light' {
  if (!surface) {
    if (legacyBackgroundColor) {
      return computeRelativeLuminance(legacyBackgroundColor) < 0.35 ? 'dark' : 'light';
    }
    return 'light';
  }

  if (surface.mode === 'photo') {
    const overlayMode = surface.overlayMode ?? 'dark';
    const overlayOpacity = surface.overlayOpacity ?? 0.45;
    if (overlayMode === 'light' && overlayOpacity >= 0.35) return 'light';
    if (overlayMode === 'dark' && overlayOpacity >= 0.15) return 'dark';
    return surface.photoUrl ? 'dark' : 'light';
  }

  if (surface.mode === 'gradient') {
    const fromL = computeRelativeLuminance(surface.gradientFrom || '#0F1B4C');
    const toL = computeRelativeLuminance(surface.gradientTo || '#1D337A');
    return (fromL + toL) / 2 < 0.35 ? 'dark' : 'light';
  }

  const hex = surface.solidColor || legacyBackgroundColor || '#FFFFFF';
  const opacity = surface.solidOpacity ?? 1;
  // Blend semi-transparent solid over pure white canvas to compute perceived luminance.
  const { r, g, b } = hexToRgb(hex);
  const blendedR = Math.round(r * opacity + 255 * (1 - opacity));
  const blendedG = Math.round(g * opacity + 255 * (1 - opacity));
  const blendedB = Math.round(b * opacity + 255 * (1 - opacity));
  const blendedHex = `#${blendedR.toString(16).padStart(2, '0')}${blendedG.toString(16).padStart(2, '0')}${blendedB.toString(16).padStart(2, '0')}`;
  return computeRelativeLuminance(blendedHex) < 0.35 ? 'dark' : 'light';
}

export function getSurfaceBackgroundStyle(
  surface?: OutletBlockSurface | null,
  legacyBackgroundColor?: string,
): React.CSSProperties {
  if (!surface) {
    return legacyBackgroundColor ? { backgroundColor: legacyBackgroundColor } : { backgroundColor: '#FFFFFF' };
  }

  if (surface.mode === 'gradient') {
    const angle = Number.isFinite(surface.gradientAngle) ? surface.gradientAngle : 135;
    const from = normalizeHex(surface.gradientFrom, '#F5F7FB');
    const to = normalizeHex(surface.gradientTo, '#E6EEF8');
    return { backgroundImage: `linear-gradient(${angle}deg, ${from}, ${to})` };
  }

  if (surface.mode === 'photo' && surface.photoUrl) {
    return { backgroundColor: '#0F1B4C' };
  }

  const color = normalizeHex(surface.solidColor || legacyBackgroundColor, '#FFFFFF');
  const opacity = surface.solidOpacity ?? 1;
  return { backgroundColor: hexToRgba(color, opacity) };
}

export function resolveBodyFontCss(
  fontFamily?: string,
  fontPairing?: 'modern-sans' | 'resort-editorial',
): string {
  void fontFamily;
  void fontPairing;
  return 'var(--font-plus-jakarta-sans), "Plus Jakarta Sans", system-ui, sans-serif';
}

export function resolveHeadingFontCss(
  fontPairing?: 'modern-sans' | 'resort-editorial',
  fontFamily?: string,
): string {
  if (fontPairing === 'resort-editorial' || fontFamily === 'Fraunces') {
    return 'var(--font-fraunces), "Fraunces", Georgia, serif';
  }
  return 'var(--font-plus-jakarta-sans), "Plus Jakarta Sans", system-ui, sans-serif';
}

export function getCardFramingClasses(framing: CardFraming = 'bordered', isDark = false): string {
  if (framing === 'borderless') return 'border border-transparent shadow-none';
  if (framing === 'elevated') {
    return isDark
      ? 'border border-white/12 shadow-[0_18px_40px_-14px_rgba(15,27,76,0.55),0_4px_12px_-4px_rgba(0,0,0,0.28)]'
      : 'border border-[#E5E7EB]/60 shadow-[0_14px_34px_-12px_rgba(15,27,76,0.16),0_2px_8px_-2px_rgba(15,27,76,0.06)]';
  }
  return isDark
    ? 'border border-white/18 shadow-none'
    : 'border border-[#E2E8F0] shadow-none';
}

export function getSurfaceButtonClasses(
  buttonStyle: ButtonVisualStyle = 'solid',
  isDark = false,
): string {
  if (buttonStyle === 'link') {
    return isDark
      ? 'inline-flex items-center gap-1.5 text-sm font-semibold text-white underline-offset-4 hover:underline'
      : 'inline-flex items-center gap-1.5 text-sm font-semibold text-[#0F1B4C] underline-offset-4 hover:underline';
  }
  if (buttonStyle === 'outline') {
    return isDark
      ? 'inline-flex items-center justify-center gap-2 rounded-lg border border-white/60 bg-transparent px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-white/10'
      : 'inline-flex items-center justify-center gap-2 rounded-lg border border-[#0F1B4C] bg-transparent px-4 py-2.5 text-sm font-semibold text-[#0F1B4C] transition-colors hover:bg-[#0F1B4C]/5';
  }
  return isDark
    ? 'inline-flex items-center justify-center gap-2 rounded-lg bg-white px-4 py-2.5 text-sm font-semibold text-[#0F1B4C] transition-colors hover:bg-white/90'
    : 'inline-flex items-center justify-center gap-2 rounded-lg bg-[#0F1B4C] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#19296B]';
}

export function hexToHsv(hex: string): { h: number; s: number; v: number } {
  const { r, g, b } = hexToRgb(hex);
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60;
    else if (max === gn) h = ((bn - rn) / d + 2) * 60;
    else h = ((rn - gn) / d + 4) * 60;
  }
  const s = max === 0 ? 0 : d / max;
  const v = max;
  return { h: Math.round(h), s, v };
}

export function hsvToHex(h: number, s: number, v: number): string {
  const hh = ((h % 360) + 360) % 360;
  const c = v * s;
  const x = c * (1 - Math.abs(((hh / 60) % 2) - 1));
  const m = v - c;
  let rn = 0;
  let gn = 0;
  let bn = 0;
  if (hh < 60) [rn, gn, bn] = [c, x, 0];
  else if (hh < 120) [rn, gn, bn] = [x, c, 0];
  else if (hh < 180) [rn, gn, bn] = [0, c, x];
  else if (hh < 240) [rn, gn, bn] = [0, x, c];
  else if (hh < 300) [rn, gn, bn] = [x, 0, c];
  else [rn, gn, bn] = [c, 0, x];
  const toByte = (val: number) => Math.round(Math.max(0, Math.min(1, val + m)) * 255).toString(16).padStart(2, '0');
  return `#${toByte(rn)}${toByte(gn)}${toByte(bn)}`.toUpperCase();
}
