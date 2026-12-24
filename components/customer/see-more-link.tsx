"use client";

import Link from "next/link";
import { useTranslation } from "react-i18next";
import { cn } from "@/components/utils";

const BASE_CLASS = "inline-flex min-h-10 shrink-0 items-center text-sm font-bold text-primary transition-colors hover:text-accent active:text-accent focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/20";

/**
 * The one "See more" style for going to a fuller page: navy, yellow on hover/press, focus ring. `ariaLabel` names where it goes when a page has several.
 * `label` replaces the text and `className` lets a page override the colour
 * (e.g. white on a dark photo). An outside address opens in a new tab.
 */
export function SeeMoreLink({ href, ariaLabel, onClick, label: customLabel, className }: {
  href: string; ariaLabel?: string; onClick?: () => void; label?: string; className?: string;
}) {
  const { t } = useTranslation("customer");
  const label = customLabel ?? t("ui.actions.seeMore");
  const classes = cn(BASE_CLASS, className);
  // Trimmed, so the letters sit exactly in the middle of the 40px touch area.
  const text = <span className="trim-text">{label}</span>;
  // The accessible name starts with the visible text (WCAG 2.5.3), then says where it goes.
  const name = ariaLabel ? `${label}: ${ariaLabel}` : undefined;
  if (/^https?:\/\//.test(href)) {
    return <a href={href} target="_blank" rel="noopener noreferrer" onClick={onClick} aria-label={name} className={classes}>{text}</a>;
  }
  return (
    <Link href={href} onClick={onClick} aria-label={name} className={classes}>
      {text}
    </Link>
  );
}
