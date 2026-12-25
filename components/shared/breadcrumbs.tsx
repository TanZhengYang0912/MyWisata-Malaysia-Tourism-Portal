import Link from "next/link";
import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";

export type BreadcrumbItem = { label: ReactNode; href?: string };

export function Breadcrumbs({ items, label, className = "" }: { items: readonly BreadcrumbItem[]; label: string; className?: string }) {
  if (!items.length) return null;
  return <nav aria-label={label} className={`block text-xs text-muted-foreground ${className}`}>
    {items.map((item, index) => <span key={index} className="inline-block max-w-full break-words">
      {index > 0 && <ChevronRight size={12} aria-hidden="true" className="mx-1 inline align-[-2px]" />}
      {index === items.length - 1 ? <span aria-current="page" className="font-semibold text-foreground">{item.label}</span>
        : item.href ? <Link href={item.href} className="py-px font-medium hover:text-foreground">{item.label}</Link> : <span>{item.label}</span>}
    </span>)}
  </nav>;
}
