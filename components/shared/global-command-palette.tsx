'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslation } from 'react-i18next';
import { AddCircleIcon } from '@solar-icons/react/linear/add-circle';
import { MagnifierIcon } from '@solar-icons/react/linear/magnifier';
import { MoonIcon } from '@solar-icons/react/linear/moon';
import { Sun2Icon } from '@solar-icons/react/linear/sun-2';
import { TransferHorizontalIcon } from '@solar-icons/react/linear/transfer-horizontal';
import type { NavIcon } from '@/components/shared/nav-icon';
import { useTheme } from 'next-themes';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { getVendorNavigationSections } from '@/lib/vendor/navigation';

export interface CommandItem {
  id: string;
  title: string;
  category: string;
  href?: string;
  action?: () => void;
  icon: NavIcon;
  badge?: number | string;
  keywords?: string[];
}

interface Props {
  scope: 'admin' | 'vendor';
  material?: 'glass' | 'solid';
  isOutletManager?: boolean;
  /** Event vendors see only their event pages — no shop actions. */
  isEventVendor?: boolean;
  /** Dual-role vendors who also hold customer access can jump straight to Customer View. */
  canSwitchToCustomer?: boolean;
  navigationItems?: CommandItem[];
  triggerOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
}

export function GlobalCommandPalette({ scope, material, isOutletManager = false, isEventVendor = false, canSwitchToCustomer = false, navigationItems = [], triggerOpen, onOpenChange }: Props) {
  const [internalOpen, setInternalOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const returnFocus = useRef<HTMLElement | null>(null);
  const resultRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const router = useRouter();
  const { t: tCommon } = useTranslation('common');
  const { t: tVendor } = useTranslation('vendor');
  const { theme, setTheme } = useTheme();

  const isOpen = triggerOpen !== undefined ? triggerOpen : internalOpen;
  const setOpen = useCallback(
    (nextOpen: boolean) => {
      if (onOpenChange) {
        onOpenChange(nextOpen);
      } else {
        setInternalOpen(nextOpen);
      }
      if (!nextOpen) {
        setQuery('');
        setSelectedIndex(0);
      }
    },
    [onOpenChange]
  );

  // Global Cmd+K / Ctrl+K listener
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setOpen(!isOpen);
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, setOpen]);

  const items = useMemo<CommandItem[]>(() => {
    if (scope === 'admin') {
      const adminQueueActions = [
        { href: '/admin/kyc', titleKey: 'command.pendingQueue', keywords: ['pending', 'kyc'] },
        { href: '/admin/withdrawals', titleKey: 'command.pendingQueue', keywords: ['pending', 'withdrawal'] },
        { href: '/admin/support', titleKey: 'command.unreadQueue', keywords: ['unread', 'support', 'tickets'] },
      ].flatMap((shortcut) => {
        const queueItem = navigationItems.find((item) => item.href === shortcut.href && typeof item.badge === 'number' && item.badge > 0);
        if (!queueItem) return [];
        return [{
          ...queueItem,
          id: `admin-quick-${shortcut.href}`,
          title: tCommon(shortcut.titleKey, { name: queueItem.title }),
          category: tCommon('command.actions'),
          keywords: [...(queueItem.keywords ?? []), ...shortcut.keywords],
        }];
      });
      const adminItems = [...navigationItems, ...adminQueueActions];
      adminItems.push({
        id: 'toggle-theme',
        title: theme === 'dark' ? tCommon('theme.light') : tCommon('theme.dark'),
        category: tCommon('command.preferences'),
        action: () => setTheme(theme === 'dark' ? 'light' : 'dark'),
        icon: theme === 'dark' ? Sun2Icon : MoonIcon,
        keywords: ['theme', 'dark', 'light', 'mode'],
      });

      return adminItems;
    }

    const vendorNavigationItems = getVendorNavigationSections(isOutletManager, isEventVendor).flatMap((section) => section.items.map((item) => ({
      id: `vendor-navigation-${item.href}`,
      title: tVendor(`navigation.${item.label}`),
      category: tVendor(`navigationSections.${section.labelKey}`),
      href: item.href,
      icon: item.icon,
      keywords: [item.label, section.labelKey],
    })));
    const vendorActions: CommandItem[] = isEventVendor ? [] : [
      ...(isOutletManager ? [{
        id: 'vendor-action-product',
        title: tVendor('ui.products.addProduct'),
        category: tCommon('command.actions'),
        href: '/vendor/products?create=1',
        icon: AddCircleIcon,
        keywords: ['new product', 'create listing', 'add item'],
      }] : []),
      {
        id: 'vendor-action-slot',
        title: tVendor('ui.bookings.addSlot'),
        category: tCommon('command.actions'),
        href: '/vendor/bookings?create=1',
        icon: AddCircleIcon,
        keywords: ['new slot', 'operating hours', 'schedule', 'capacity'],
      },
      {
        id: 'vendor-action-voucher',
        title: tVendor('ui.vouchers.createVoucher'),
        category: tCommon('command.actions'),
        href: '/vendor/vouchers?create=1',
        icon: AddCircleIcon,
        keywords: ['new voucher', 'discount', 'promotion', 'coupon'],
      },
    ];

    return [
      ...vendorNavigationItems,
      ...vendorActions,
      ...(canSwitchToCustomer ? [{
        id: 'vendor-switch-to-customer',
        title: tVendor('shell.switchToCustomer'),
        category: tCommon('command.actions'),
        href: '/customer',
        icon: TransferHorizontalIcon,
        keywords: ['customer', 'switch', 'shop', 'explore', 'traveler', 'portal'],
      }] : []),
      {
        id: 'toggle-theme',
        title: theme === 'dark' ? tCommon('theme.light') : tCommon('theme.dark'),
        category: tCommon('command.preferences'),
        action: () => setTheme(theme === 'dark' ? 'light' : 'dark'),
        icon: theme === 'dark' ? Sun2Icon : MoonIcon,
        keywords: ['theme', 'dark', 'light', 'mode'],
      },
    ];
  }, [scope, isOutletManager, isEventVendor, canSwitchToCustomer, navigationItems, tVendor, tCommon, theme, setTheme]);

  // Filtered items
  const filtered = useMemo(() => {
    if (!query.trim()) return items;
    const clean = query.trim().toLowerCase();
    return items.filter((item) => {
      const matchTitle = item.title.toLowerCase().includes(clean);
      const matchCategory = item.category.toLowerCase().includes(clean);
      const matchKeywords = item.keywords?.some((k) => k.toLowerCase().includes(clean));
      return matchTitle || matchCategory || matchKeywords;
    });
  }, [items, query]);

  // Group filtered items by category while preserving flat keyboard-navigation indices
  const grouped = useMemo(() => {
    const groups: Array<{ category: string; entries: Array<{ item: CommandItem; index: number }> }> = [];
    const byCategory = new Map<string, Array<{ item: CommandItem; index: number }>>();
    filtered.forEach((item, index) => {
      let bucket = byCategory.get(item.category);
      if (!bucket) {
        bucket = [];
        byCategory.set(item.category, bucket);
        groups.push({ category: item.category, entries: bucket });
      }
      bucket.push({ item, index });
    });
    return groups;
  }, [filtered]);

  const activeIndex = selectedIndex >= filtered.length ? 0 : selectedIndex;

  useEffect(() => {
    if (isOpen && filtered.length > 0) {
      resultRefs.current[activeIndex]?.scrollIntoView({ block: 'nearest' });
    }
  }, [activeIndex, filtered.length, isOpen]);

  const executeItem = useCallback(
    (item: CommandItem) => {
      setOpen(false);
      if (item.action) {
        item.action();
      } else if (item.href) {
        router.push(item.href);
      }
    },
    [router, setOpen]
  );

  function handleKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setSelectedIndex((current) => (current + 1) % Math.max(1, filtered.length));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setSelectedIndex((current) => (current - 1 + Math.max(1, filtered.length)) % Math.max(1, filtered.length));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (filtered[activeIndex]) {
        executeItem(filtered[activeIndex]);
      }
    }
  }

  return (
    <Dialog open={isOpen} onOpenChange={setOpen}>
      <DialogContent
        hideCloseButton
        onOpenAutoFocus={scope === 'vendor' && material ? () => {
          returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        } : undefined}
        onCloseAutoFocus={scope === 'vendor' && material ? event => {
          event.preventDefault();
          const target = returnFocus.current;
          const fallback = document.querySelector<HTMLElement>('[data-vp-shell] [data-vp-command]');
          (target?.isConnected && target !== document.body ? target : fallback)?.focus({ preventScroll: true });
        } : undefined}
        data-vp-spotlight={scope === 'vendor' ? material : undefined}
        overlayClassName={scope === 'vendor' && material
          ? 'vp-command-overlay bg-primary/15'
          : 'bg-slate-950/25 backdrop-blur-[2px] dark:bg-black/55'}
        className="top-[16vh] translate-y-0 max-w-[540px] gap-0 overflow-hidden rounded-2xl border border-[#EAECF0] bg-white p-0 shadow-[0_20px_50px_-12px_rgba(15,23,42,0.18),0_4px_12px_rgba(15,23,42,0.06)] dark:border-border dark:bg-card dark:shadow-2xl"
      >
        <DialogTitle className="sr-only">
          {tCommon('command.title')}
        </DialogTitle>

        {/* Input Header */}
        <div className="flex items-center gap-3 border-b border-[#F1F3F7] px-4 py-3.5 dark:border-border">
          <MagnifierIcon size={18} className="shrink-0 text-muted-foreground" aria-hidden="true" />
          <input
            autoFocus={!(scope === 'vendor' && material)}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
            onKeyDown={handleKeyDown}
            placeholder={
              scope === 'admin'
                ? tCommon('command.searchAdminPlaceholder')
                : tCommon('command.searchVendorPlaceholder')
            }
            className="min-w-0 flex-1 bg-transparent text-[15px] text-foreground outline-none placeholder:text-muted-foreground/80"
          />
          <kbd
            onClick={() => setOpen(false)}
            title={tCommon('actions.close')}
            className="inline-flex shrink-0 cursor-pointer items-center rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-1.5 py-0.5 font-mono text-[10px] font-medium text-muted-foreground transition-colors hover:bg-[#F1F5F9] hover:text-foreground dark:border-border dark:bg-secondary/60 dark:hover:bg-secondary"
          >
            {tCommon('keyboard.esc')}
          </kbd>
        </div>

        {/* Grouped Results List */}
        <div className="thin-scrollbar max-h-[340px] overflow-y-auto px-2 py-2">
          {filtered.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-1.5 py-10 text-center">
              <MagnifierIcon size={20} className="text-muted-foreground/50" aria-hidden="true" />
              <p className="text-sm text-muted-foreground">{tCommon('command.noResults')}</p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {grouped.map((group) => (
                <div key={group.category} role="group" aria-label={group.category}>
                  <p className="px-3 pb-1 pt-0.5 text-[11px] font-semibold tracking-[0.04em] text-muted-foreground/75">
                    {group.category}
                  </p>
                  <div className="space-y-0.5">
                    {group.entries.map(({ item, index }) => {
                      const isSelected = index === activeIndex;
                      const Icon = item.icon;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          ref={(element) => {
                            resultRefs.current[index] = element;
                          }}
                          onClick={() => executeItem(item)}
                          onMouseEnter={() => setSelectedIndex(index)}
                          className={`flex w-full cursor-pointer items-center justify-between gap-3 rounded-xl px-3 py-2 text-left text-sm transition-colors duration-100 ${
                            isSelected
                              ? 'bg-primary/[0.08] font-medium text-[#0F1B4C] dark:bg-primary/20 dark:text-foreground'
                              : 'text-foreground/90 hover:bg-[#F6F7FB] dark:hover:bg-secondary/40'
                          }`}
                        >
                          <div className="flex min-w-0 items-center gap-2.5">
                            <Icon
                              size={16}
                              className={`shrink-0 transition-colors ${
                                isSelected ? 'text-[#0F1B4C] dark:text-primary' : 'text-muted-foreground/80'
                              }`}
                            />
                            <span className="truncate">{item.title}</span>
                            <span className="sr-only">{item.category}</span>
                          </div>

                          <div className="flex shrink-0 items-center gap-2">
                            {typeof item.badge === 'number' && item.badge > 0 && (
                              <span
                                className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${
                                  isSelected
                                    ? 'bg-[#0F1B4C]/12 text-[#0F1B4C] dark:bg-primary/30 dark:text-foreground'
                                    : 'bg-primary/10 text-primary'
                                }`}
                              >
                                {item.badge}
                              </span>
                            )}
                            {isSelected && (
                              <kbd
                                aria-hidden="true"
                                className="inline-flex items-center rounded-md border border-[#0F1B4C]/12 bg-white/90 px-1.5 py-0.5 font-mono text-[10px] leading-none text-[#0F1B4C]/75 dark:border-border dark:bg-card/80 dark:text-foreground/75"
                              >
                                ↵
                              </kbd>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Footer shortcuts hint */}
        <div className="flex items-center justify-between border-t border-[#F1F3F7] bg-[#F9FAFC] px-4 py-2.5 text-[11px] text-muted-foreground dark:border-border dark:bg-muted/30">
          <div className="flex items-center gap-4">
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-flex items-center gap-0.5">
                <kbd className="rounded border border-[#E2E8F0] bg-white px-1 py-0.5 font-mono text-[10px] leading-none text-foreground/75 dark:border-border dark:bg-card">↑</kbd>
                <kbd className="rounded border border-[#E2E8F0] bg-white px-1 py-0.5 font-mono text-[10px] leading-none text-foreground/75 dark:border-border dark:bg-card">↓</kbd>
              </span>
              <span>{tCommon('command.navigate')}</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <kbd className="rounded border border-[#E2E8F0] bg-white px-1.5 py-0.5 font-mono text-[10px] leading-none text-foreground/75 dark:border-border dark:bg-card">↵</kbd>
              <span>{tCommon('command.select')}</span>
            </span>
          </div>
          {query.trim().length > 0 && (
            <span className="tabular-nums text-muted-foreground/80">
              {filtered.length}
            </span>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
