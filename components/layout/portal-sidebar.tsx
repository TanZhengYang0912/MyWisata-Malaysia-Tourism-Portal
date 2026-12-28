"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Fragment, useEffect, useRef, useState } from "react";
import { ChevronDown, Menu } from "lucide-react";
import { AltArrowRightIcon } from "@solar-icons/react/linear/alt-arrow-right";
import { HamburgerMenuIcon } from "@solar-icons/react/linear/hamburger-menu";
import { TransferHorizontalIcon } from "@solar-icons/react/linear/transfer-horizontal";
import type { NavIcon } from "@/components/shared/nav-icon";
import type { ReactNode } from "react";

import { cn } from "@/components/utils";
import { MyLawatanMark } from "@/components/shared/mylawatan-logo";
import { HEADER_ICON_BUTTON_CLASS } from "@/components/shared/header-icon-button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { useVerticalSlider } from "@/components/vendor/use-sliding-indicator";

export type PortalSidebarItem = {
  href: string;
  activeHref?: string;
  /** Additional route prefixes represented by this entry (e.g. merged Hub tabs). */
  activePaths?: string[];
  label: ReactNode;
  icon: NavIcon;
  /** Calm variant only: solid glyph shown while the item is the current page. */
  activeIcon?: NavIcon;
  count?: number;
  countLabel?: string;
};

export type PortalSidebarSection = {
  key?: string;
  label: ReactNode;
  collapsible?: boolean;
  defaultCollapsed?: boolean;
  items: PortalSidebarItem[];
};

export type PortalSidebarProps = {
  portalName: ReactNode;
  brandName: ReactNode;
  navigationLabel: string;
  /** Primary workspace line: who or what this session is working as (e.g. the vendor name, or the staff role). */
  contextLabel: ReactNode;
  contextDetail?: ReactNode;
  /** Optional workspace/vendor logo URL rendered in the calm-variant footer badge before falling back to initials. */
  contextAvatarUrl?: string | null;
  sections: PortalSidebarSection[];
  /** Optional localStorage key for persisting collapsible section states across reloads. */
  storageKey?: string;
  /** Optional cross-portal shortcut pill rendered above the footer in calm mode (e.g. Customer View). */
  portalSwitchLink?: { href: string; label: ReactNode; icon?: NavIcon };
  /** Same look, above it: another shop or outlet of the same person. */
  workspaceSwitchLink?: { href: string; label: ReactNode; icon?: NavIcon };
  /** Small links under the menu (e.g. privacy and terms); open in a new tab so the portal stays put. */
  footerLinks?: { href: string; label: ReactNode }[];
  /** Fixed desktop sidebar; below the lg breakpoint it becomes a menu button that opens the same content as a drawer. */
  fixed?: boolean;
  /** Accessible name of the phone menu button. */
  menuLabel?: string;
  /** "calm": softer rail with the workspace shown as an account card at the bottom (Vendor Portal). */
  variant?: "default" | "calm";
  className?: string;
};

function itemPaths(item: PortalSidebarItem): string[] {
  const candidates = item.activePaths && item.activePaths.length > 0
    ? item.activePaths
    : [item.activeHref ?? item.href];
  return candidates.map((candidate) => candidate.split(/[?#]/)[0].replace(/\/+$/, "") || "/");
}

function isActive(pathname: string, item: PortalSidebarItem) {
  const cleanPath = pathname.split(/[?#]/)[0].replace(/\/+$/, "") || "/";
  return itemPaths(item).some((path) => cleanPath === path || cleanPath.startsWith(`${path}/`));
}

const UNSAFE_STORAGE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export function sectionStorageKey(section: PortalSidebarSection, index: number): string {
  const raw = section.key
    ? section.key
    : typeof section.label === "string"
      ? section.label
      : `section-${index}`;
  return UNSAFE_STORAGE_KEYS.has(raw) ? `section-${index}` : raw;
}

export function isSectionCollapsed(
  section: PortalSidebarSection,
  index: number,
  persistedState: Readonly<Record<string, boolean>>,
  pathname: string,
): boolean {
  if (!section.collapsible) return false;
  if (section.items.some((item) => isActive(pathname, item))) return false;
  const key = sectionStorageKey(section, index);
  return Object.prototype.hasOwnProperty.call(persistedState, key)
    ? persistedState[key]
    : Boolean(section.defaultCollapsed);
}

export function collapsedSectionBadgeCount(section: PortalSidebarSection): number {
  return section.items.reduce(
    (sum, item) => sum + (typeof item.count === "number" && Number.isFinite(item.count) && item.count > 0 ? Math.trunc(item.count) : 0),
    0,
  );
}

export function workspaceInitials(label: ReactNode) {
  if (typeof label !== "string") return "";
  return label.split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0]).join("").toUpperCase();
}

function SidebarBody({
  portalName,
  brandName,
  navigationLabel,
  contextLabel,
  contextDetail,
  contextAvatarUrl,
  sections,
  storageKey,
  portalSwitchLink,
  workspaceSwitchLink,
  footerLinks,
  variant = "default",
  inDrawer = false,
  onNavigate,
}: Omit<PortalSidebarProps, "fixed" | "menuLabel" | "className"> & { inDrawer?: boolean; onNavigate?: () => void }) {
  const isCalm = variant === "calm";
  const isCalmDesktop = isCalm && !inDrawer;
  const pathname = usePathname();
  const navRef = useRef<HTMLElement>(null);
  const activeLinkRef = useRef<HTMLAnchorElement>(null);
  const visibleSections = sections.filter((section) => section.items.length > 0);
  const [persistedCollapsed, setPersistedCollapsed] = useState<Record<string, boolean>>({});
  const [failedAvatarUrl, setFailedAvatarUrl] = useState<string | null>(null);
  const normalizedContextAvatarUrl = contextAvatarUrl?.trim() || null;
  const showContextAvatar = Boolean(normalizedContextAvatarUrl && failedAvatarUrl !== normalizedContextAvatarUrl);

  useEffect(() => {
    if (!storageKey || typeof window === "undefined") return;
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (!raw) return;
      const parsed = JSON.parse(raw) as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return;
      const clean: Record<string, boolean> = {};
      for (const [key, val] of Object.entries(parsed)) {
        if (!UNSAFE_STORAGE_KEYS.has(key) && typeof val === "boolean") clean[key] = val;
      }
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setPersistedCollapsed(clean);
    } catch {
      // Ignore corrupt localStorage entries.
    }
  }, [storageKey]);

  function toggleSection(section: PortalSidebarSection, index: number) {
    if (!section.collapsible) return;
    const key = sectionStorageKey(section, index);
    const current = isSectionCollapsed(section, index, persistedCollapsed, pathname);
    const next = { ...persistedCollapsed, [key]: !current };
    setPersistedCollapsed(next);
    if (storageKey && typeof window !== "undefined") {
      try {
        window.localStorage.setItem(storageKey, JSON.stringify(next));
      } catch {
        // Ignore storage quota errors.
      }
    }
  }
  // Session data arrives after the first paint and can swap the menu or grow the context block above it,
  // so the "keep the current page in view" pass also reruns when either changes, not only on navigation.
  const menuShapeKey = `${visibleSections.map((section) => section.items.map((item) => item.href).join(",")).join("|")}#${contextDetail ? 1 : 0}`;
  const collapsedShapeKey = visibleSections
    .map((section, index) => (isSectionCollapsed(section, index, persistedCollapsed, pathname) ? "1" : "0"))
    .join("");
  const slider = useVerticalSlider(
    navRef,
    isCalm ? '[aria-current="page"]' : '[data-never-match]',
    [pathname, menuShapeKey, collapsedShapeKey, isCalm],
  );

  // Long menus (admin) can push the current page below the fold; keep it in view so the rail answers "where am I".
  useEffect(() => {
    const activeLink = activeLinkRef.current;
    if (activeLink && typeof activeLink.scrollIntoView === "function") activeLink.scrollIntoView({ block: "nearest" });
  }, [pathname, menuShapeKey]);

  return (
    <>
      {/* The drawer's close button sits top-right, so leave room for it beside the brand. */}
      <div
        className={cn(
          "flex items-center gap-2.5 px-5 pb-4 pt-5",
          isCalm && "px-4 py-3.5",
          isCalmDesktop && "h-14 py-2",
          inDrawer && "pr-14",
        )}
      >
        {/* The navy mark disappears on the dark card, so it gets a white backing in dark mode only. */}
        <span
          className={cn(
            "flex shrink-0 items-center justify-center dark:rounded-md dark:bg-white dark:p-1",
            isCalm && "dark:rounded-lg dark:bg-white/95 dark:px-1.5 dark:py-1",
          )}
        >
          <MyLawatanMark size={isCalm ? (isCalmDesktop ? 23 : 26) : 25} />
        </span>
        <div className="min-w-0 leading-tight">
          <p className={cn("truncate text-[0.9375rem] font-bold tracking-tight text-foreground", isCalm && "font-semibold tracking-[-0.02em]")}>{brandName}</p>
          <p className={cn("truncate text-xs text-muted-foreground", isCalm && "text-[11px] font-medium text-muted-foreground/85", isCalmDesktop && "leading-tight")}>{portalName}</p>
        </div>
      </div>

      {!isCalm && (
        <div data-portal-sidebar-context className="mx-3 rounded-lg bg-muted px-3 py-2.5">
          <p className="whitespace-normal break-words text-sm font-semibold leading-snug text-foreground">{contextLabel}</p>
          {contextDetail && <p className="mt-0.5 whitespace-normal break-words text-xs text-foreground/70">{contextDetail}</p>}
        </div>
      )}

      <nav
        ref={navRef}
        aria-label={navigationLabel}
        className={cn(
          "relative min-h-0 flex-1 overflow-y-auto overscroll-contain scroll-py-3 px-3 pb-6 pt-4 [scrollbar-color:var(--border)_transparent] [scrollbar-width:thin]",
          isCalm && "px-3 pb-4 pt-3",
          isCalmDesktop && "pb-2 pt-2",
        )}
      >
        {isCalm && slider.ready && (
          <span
            aria-hidden="true"
            className={cn(
              "pointer-events-none absolute left-0 top-0 z-0 rounded-xl bg-card shadow-[0_1px_2px_rgba(17,24,39,0.055)] ring-1 ring-black/[0.05] dark:bg-[#1f222b] dark:ring-white/[0.09] dark:shadow-none",
              slider.animate && "transition-[transform,width,height] duration-[260ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
            )}
            style={{
              transform: `translate3d(${slider.left}px, ${slider.top}px, 0)`,
              width: `${slider.width}px`,
              height: `${slider.height}px`,
            }}
          />
        )}
        {visibleSections.map((section, sectionIndex) => {
          const collapsed = isSectionCollapsed(section, sectionIndex, persistedCollapsed, pathname);
          const sectionKey = sectionStorageKey(section, sectionIndex);
          const collapsedCount = collapsed ? collapsedSectionBadgeCount(section) : 0;
          return (
          <div
            key={sectionKey}
            data-sidebar-section={sectionIndex === 0 ? "first" : "group"}
            className={cn(
              sectionIndex > 0 &&
                (isCalmDesktop
                  ? "mt-3.5"
                  : isCalm
                    ? "mt-4"
                    : "mt-5"),
            )}
          >
            <h2
              data-sidebar-category-heading="true"
              className={cn(
                "px-3 pb-1.5 text-xs font-medium text-muted-foreground",
                isCalm && "px-3 pb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.09em] text-muted-foreground/75 dark:text-muted-foreground",
                isCalmDesktop && "pb-1 leading-4",
              )}
            >
              {section.collapsible ? (
                <button
                  type="button"
                  data-sidebar-section-toggle={sectionKey}
                  aria-expanded={!collapsed}
                  onClick={() => toggleSection(section, sectionIndex)}
                  className={cn(
                    "flex w-full cursor-pointer items-center justify-between gap-2 rounded-md py-0.5 text-left transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    isCalm && "uppercase tracking-[0.09em] focus-visible:ring-primary/30",
                    inDrawer && "py-1",
                  )}
                >
                  <span className="truncate">{section.label}</span>
                  <span className="inline-flex shrink-0 items-center gap-1.5">
                    {collapsedCount > 0 && (
                      <span
                        data-sidebar-section-badge={sectionKey}
                        className={cn(
                          "inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-full px-1.5 text-[10px] font-semibold tabular-nums",
                          isCalm
                            ? "bg-black/[0.06] text-foreground/75 dark:bg-primary/25 dark:text-secondary-foreground"
                            : "bg-secondary text-secondary-foreground",
                        )}
                      >
                        {collapsedCount}
                      </span>
                    )}
                    <ChevronDown
                      size={13}
                      aria-hidden="true"
                      className={cn("opacity-75 transition-transform duration-150", collapsed && "-rotate-90")}
                    />
                  </span>
                </button>
              ) : (
                section.label
              )}
            </h2>
            {!collapsed && (
            <div className={cn("space-y-0.5", isCalmDesktop && "space-y-0.5")}>
              {section.items.map((item) => {
                const active = isActive(pathname, item);
                const CalmIcon = active && item.activeIcon ? item.activeIcon : item.icon;
                return (
                  <Link
                    key={item.href}
                    ref={active ? activeLinkRef : undefined}
                    href={item.href}
                    onClick={onNavigate}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "group relative z-10 flex min-h-9 items-center gap-3 rounded-lg px-3 py-1.5 text-sm transition-colors duration-150 outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card",
                      isCalm &&
                        "gap-2.5 rounded-xl px-3 transition-[background-color,color,box-shadow,transform] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.98] focus-visible:ring-primary/30 focus-visible:ring-offset-1 focus-visible:ring-offset-sidebar motion-reduce:transform-none",
                      isCalmDesktop && "min-h-8.5 py-1.5",
                      inDrawer && "min-h-11",
                      active
                        ? isCalm
                          ? slider.ready
                            ? "font-semibold text-primary dark:text-[#c7d2fe]"
                            : "bg-card font-semibold text-primary shadow-[0_1px_2px_rgba(17,24,39,0.055)] ring-1 ring-black/[0.05] dark:bg-[#1f222b] dark:text-[#c7d2fe] dark:ring-white/[0.09] dark:shadow-none"
                          : "bg-secondary font-semibold text-secondary-foreground"
                        : isCalm
                          ? "font-medium text-foreground/75 hover:bg-black/[0.04] hover:text-foreground active:bg-black/[0.07] dark:text-foreground/75 dark:hover:bg-white/[0.05] dark:hover:text-foreground"
                          : "font-medium text-foreground/80 hover:bg-muted hover:text-foreground",
                    )}
                  >
                    {isCalm ? (
                      <CalmIcon
                        size={18}
                        className={cn(
                          "shrink-0 transition-[color,transform] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transform-none",
                          active
                            ? "text-primary dark:text-[#c7d2fe]"
                            : "text-muted-foreground group-hover:translate-x-[1px] group-hover:text-foreground dark:group-hover:text-foreground",
                        )}
                        aria-hidden="true"
                      />
                    ) : (
                      <item.icon
                        size={17}
                        className={cn(
                          "shrink-0 transition-colors duration-150",
                          active ? "text-primary" : "text-muted-foreground group-hover:text-foreground",
                        )}
                        aria-hidden="true"
                      />
                    )}
                    <span
                      className={cn(
                        "min-w-0 flex-1 truncate",
                        isCalm && "transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:translate-x-[2px] motion-reduce:transform-none",
                      )}
                    >
                      {item.label}
                    </span>
                    {item.count != null && item.count > 0 && (
                      <span
                        className={cn(
                          isCalm
                            ? cn(
                                "inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full px-1.5 text-xs font-semibold leading-none tabular-nums transition-[background-color,color,transform] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-110 motion-reduce:transform-none",
                                active
                                  ? "bg-primary text-primary-foreground shadow-none"
                                  : "bg-black/[0.06] text-foreground/75 dark:bg-primary/25 dark:text-secondary-foreground",
                              )
                            : "inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-primary px-1.5 text-[0.6875rem] font-semibold tabular-nums text-primary-foreground",
                        )}
                        aria-label={item.countLabel ?? String(item.count)}
                      >
                        {item.count}
                      </span>
                    )}
                  </Link>
                );
              })}
            </div>
            )}
          </div>
          );
        })}
      </nav>

      {isCalm && (
        <>
          <div aria-hidden="true" className="mx-3.5 border-t border-border/80" />
          <div
            className={cn(
              "shrink-0 px-3 py-2",
              isCalmDesktop && "pb-1.5 pt-2.5",
            )}
          >
            <div
              data-portal-sidebar-context
              className="flex items-center gap-2.5 px-2.5 py-1.5"
            >
              <span
                aria-hidden="true"
                data-portal-sidebar-avatar="true"
                className={cn(
                  "flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-[10px] bg-primary/[0.09] text-[11px] font-semibold tracking-[-0.01em] text-primary ring-1 ring-inset ring-primary/[0.12] dark:bg-primary/20 dark:text-secondary-foreground dark:ring-white/10",
                  showContextAvatar && "bg-white dark:bg-white",
                )}
              >
                {showContextAvatar ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={normalizedContextAvatarUrl!}
                    alt=""
                    className="size-full object-cover"
                    onError={() => setFailedAvatarUrl(normalizedContextAvatarUrl)}
                  />
                ) : (
                  workspaceInitials(contextLabel)
                )}
              </span>
              <div className="min-w-0">
                <p className="line-clamp-2 break-words text-[13px] font-semibold leading-snug text-foreground" title={typeof contextLabel === "string" ? contextLabel : undefined}>{contextLabel}</p>
                {contextDetail && <p className="mt-0.5 truncate text-[11.5px] font-medium text-muted-foreground">{contextDetail}</p>}
              </div>
            </div>
            {[workspaceSwitchLink, portalSwitchLink].map((switchLink) => {
              if (!switchLink) return null;
              const SwitchIcon = switchLink.icon ?? TransferHorizontalIcon;
              return (
                <Link
                  key={switchLink.href}
                  href={switchLink.href}
                  onClick={onNavigate}
                  data-portal-sidebar-switch="true"
                  className="group mt-1 flex min-h-8.5 w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-[12.5px] font-medium text-muted-foreground transition-[background-color,color,box-shadow,transform] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-black/[0.045] hover:text-foreground active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 focus-visible:ring-offset-1 focus-visible:ring-offset-sidebar motion-reduce:transform-none dark:text-muted-foreground dark:hover:bg-white/[0.06] dark:hover:text-foreground"
                >
                  <SwitchIcon
                    size={15}
                    className="shrink-0 text-muted-foreground/80 transition-colors duration-200 group-hover:text-foreground group-focus-visible:text-foreground dark:group-hover:text-foreground dark:group-focus-visible:text-foreground"
                    aria-hidden="true"
                  />
                  <span className="min-w-0 flex-1 truncate">{switchLink.label}</span>
                  <AltArrowRightIcon
                    size={13}
                    className="shrink-0 opacity-50 transition-[translate,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:translate-x-0.5 group-hover:opacity-100 group-focus-visible:translate-x-0.5 group-focus-visible:opacity-100 motion-reduce:transform-none motion-reduce:translate-x-0"
                    aria-hidden="true"
                  />
                </Link>
              );
            })}
          </div>
        </>
      )}

      {footerLinks && footerLinks.length > 0 && (
        <div
          data-portal-sidebar-footer
          className={cn(
            "flex flex-wrap gap-x-4 gap-y-1.5 border-t border-border px-5 py-3.5 text-xs",
            isCalm && "items-center gap-x-1.5 gap-y-1 border-t-0 px-4 py-2",
            isCalmDesktop && "pb-3 pt-1.5",
          )}
        >
          {footerLinks.map((link, index) => (
            <Fragment key={link.href}>
              {index > 0 && isCalm && (
                <span aria-hidden="true" className="select-none text-[11px] text-muted-foreground/45">
                  ·
                </span>
              )}
              <Link
                href={link.href}
                target="_blank"
                rel="noopener"
                className={cn(
                  "rounded text-muted-foreground transition-colors duration-150 hover:text-foreground outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  isCalm && "whitespace-nowrap rounded-full text-[11px] text-muted-foreground/80 hover:text-primary dark:hover:text-secondary-foreground",
                )}
              >
                {link.label}
              </Link>
            </Fragment>
          ))}
        </div>
      )}
    </>
  );
}

export function PortalSidebar({ fixed = false, menuLabel = "Menu", className, ...body }: PortalSidebarProps) {
  const isCalm = body.variant === "calm";
  const [open, setOpen] = useState(false);

  return (
    <>
      {isCalm && (
        <style>{`@keyframes ps-drawer-in{from{opacity:0;transform:translate3d(-16px,0,0)}to{opacity:1;transform:translate3d(0,0,0)}}`}</style>
      )}
      <aside
        data-portal-sidebar="true"
        className={cn(
          "flex h-screen w-60 shrink-0 flex-col border-r border-border bg-card text-foreground",
          isCalm && "border-r-0 bg-sidebar shadow-none",
          fixed && "fixed inset-y-0 left-0 z-40 max-lg:hidden",
          className,
        )}
      >
        <SidebarBody {...body} />
      </aside>

      {/* Phones and tablets: the portal headers leave the top-left corner free for this button. */}
      {fixed && (
        <>
          <button
            type="button"
            data-portal-menu-button
            aria-label={menuLabel}
            aria-expanded={open}
            onClick={() => setOpen(true)}
            className={cn(
              HEADER_ICON_BUTTON_CLASS,
              "fixed left-4 top-3.5 z-50 border border-border bg-card shadow-sm lg:hidden",
              isCalm &&
                "rounded-full border-0 bg-card text-primary shadow-[0_1px_2px_rgba(1,0,102,0.06),0_4px_14px_-4px_rgba(1,0,102,0.16)] ring-1 ring-primary/[0.08] transition-[background-color,box-shadow,transform] duration-150 ease-[cubic-bezier(0.2,0,0,1)] hover:bg-secondary active:scale-[0.95] motion-reduce:transform-none dark:bg-secondary dark:text-secondary-foreground dark:ring-border dark:shadow-none",
            )}
          >
            {isCalm ? <HamburgerMenuIcon size={18} aria-hidden="true" /> : <Menu size={18} aria-hidden="true" />}
          </button>
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogContent
              data-portal-drawer
              aria-describedby={undefined}
              className={cn(
                "left-0 top-0 flex h-dvh w-72 max-w-[85vw] translate-x-0 translate-y-0 flex-col gap-0 rounded-none border-0 border-r border-border bg-card p-0 text-foreground sm:max-w-[85vw] lg:hidden",
                isCalm &&
                  "vendor-portal rounded-r-2xl border-r-0 bg-sidebar shadow-[0_16px_40px_-12px_rgba(15,23,42,0.18)] ring-1 ring-black/[0.06] animate-[ps-drawer-in_200ms_cubic-bezier(0.2,0,0,1)] motion-reduce:animate-none dark:ring-white/[0.08] dark:shadow-none",
              )}
            >
              <DialogTitle className="sr-only">{body.navigationLabel}</DialogTitle>
              <SidebarBody {...body} inDrawer onNavigate={() => setOpen(false)} />
            </DialogContent>
          </Dialog>
        </>
      )}
    </>
  );
}
