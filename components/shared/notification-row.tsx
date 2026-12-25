"use client";

import Link from "next/link";
import { Bag4Icon } from "@solar-icons/react/linear/bag-4";
import { BellIcon } from "@solar-icons/react/linear/bell";
import { BoxIcon } from "@solar-icons/react/linear/box";
import { CalendarMarkIcon } from "@solar-icons/react/linear/calendar-mark";
import { ChatRoundDotsIcon } from "@solar-icons/react/linear/chat-round-dots";
import { CheckIcon } from "@solar-icons/react/linear/check";
import { QuestionCircleIcon } from "@solar-icons/react/linear/question-circle";
import { ShieldCheckIcon } from "@solar-icons/react/linear/shield-check";
import { StarIcon } from "@solar-icons/react/linear/star";
import { WalletMoneyIcon } from "@solar-icons/react/linear/wallet-money";
import { formatDateTime } from "@/lib/i18n/format";
import type { AppLocale } from "@/lib/i18n/locale";
import { formatNotificationTime, humanizeNotificationText, type RelativeTimeTranslator } from "@/lib/notifications/format";

export type NotificationRowItem = {
  id: string;
  type?: string;
  title: string;
  body: string;
  metadata?: Record<string, unknown>;
  link: string | null;
  category: string;
  readAt: string | null;
  createdAt: string;
};

function NotificationCategoryIcon({ category, type, size }: { category: string; type?: string; size: number }) {
  if (type === "chat_message") return <ChatRoundDotsIcon size={size} aria-hidden />;
  if (type?.startsWith("withdrawal_") || type?.startsWith("wallet_") || type?.includes("payout")) {
    return <WalletMoneyIcon size={size} aria-hidden />;
  }
  if (type?.includes("booking")) return <CalendarMarkIcon size={size} aria-hidden />;
  if (type?.includes("order")) return <Bag4Icon size={size} aria-hidden />;

  switch (category) {
    case "vendor_orders":
    case "bookings_purchases":
      return <Bag4Icon size={size} aria-hidden />;
    case "vendor_bookings":
      return <CalendarMarkIcon size={size} aria-hidden />;
    case "vendor_products":
      return <BoxIcon size={size} aria-hidden />;
    case "vendor_wallet":
    case "wallet":
    case "withdrawal_approval_task":
      return <WalletMoneyIcon size={size} aria-hidden />;
    case "messages":
      return <ChatRoundDotsIcon size={size} aria-hidden />;
    case "recommendations_affiliate":
      return <StarIcon size={size} aria-hidden />;
    case "support":
      return <QuestionCircleIcon size={size} aria-hidden />;
    case "vendor_account":
    case "account_security":
      return <ShieldCheckIcon size={size} aria-hidden />;
    default:
      return <BellIcon size={size} aria-hidden />;
  }
}

export function NotificationRow({
  item,
  title,
  body,
  locale,
  translate,
  markAsReadLabel,
  onMarkRead,
  onNavigate,
  markingRead = false,
  variant = "popover",
}: {
  item: NotificationRowItem;
  title: string;
  body: string;
  locale: AppLocale;
  translate: RelativeTimeTranslator;
  markAsReadLabel: string;
  onMarkRead: (id: string) => void;
  onNavigate?: (item: NotificationRowItem) => void;
  markingRead?: boolean;
  variant?: "popover" | "page";
}) {
  const isUnread = !item.readAt;
  const cleanBody = humanizeNotificationText(body);
  const relativeTime = formatNotificationTime(item.createdAt, locale, translate);
  const fullTime = formatDateTime(item.createdAt, locale);
  const isPage = variant === "page";

  const content = (
    <>
      <span
        aria-hidden="true"
        className={`mt-0.5 flex shrink-0 items-center justify-center rounded-xl transition-colors ${
          isPage ? "size-9" : "size-8"
        } ${
          isUnread
            ? "bg-primary/[0.09] text-primary dark:bg-primary/20 dark:text-primary"
            : "bg-muted/80 text-muted-foreground dark:bg-secondary/70"
        }`}
      >
        <NotificationCategoryIcon category={item.category} type={item.type} size={isPage ? 17 : 15} />
      </span>

      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-2.5">
          <span
            className={`min-w-0 flex-1 line-clamp-2 break-words ${
              isPage ? "text-sm" : "text-[13px]"
            } leading-snug ${
              isUnread ? "font-semibold text-foreground" : "font-medium text-foreground/85"
            }`}
          >
            {title}
          </span>
          <time
            dateTime={item.createdAt}
            title={fullTime}
            className="shrink-0 text-[11px] font-medium tabular-nums text-muted-foreground/85"
          >
            {relativeTime || fullTime}
          </time>
        </span>

        <span
          className={`mt-0.5 block leading-relaxed text-muted-foreground ${
            isPage ? "text-[13px] line-clamp-3" : "text-xs line-clamp-2"
          }`}
        >
          {cleanBody}
        </span>
      </span>
    </>
  );

  const rowSurfaceClass = `group relative flex items-start gap-3 transition-colors duration-150 ${
    isPage ? "px-5 py-4" : "px-4 py-3"
  } ${
    isUnread
      ? "bg-primary/[0.03] hover:bg-primary/[0.055] dark:bg-primary/[0.08] dark:hover:bg-primary/[0.12]"
      : "hover:bg-muted/55 dark:hover:bg-secondary/45"
  }`;

  const interactiveClass = "flex min-w-0 flex-1 cursor-pointer items-start gap-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-primary/40 rounded-lg";

  return (
    <div data-notification-item="true" data-unread={isUnread ? "true" : "false"} className={rowSurfaceClass}>
      {item.link ? (
        <Link
          href={item.link}
          onClick={() => onNavigate?.(item)}
          className={interactiveClass}
        >
          {content}
        </Link>
      ) : (
        <button
          type="button"
          disabled={markingRead}
          onClick={() => {
            if (isUnread && !markingRead) onMarkRead(item.id);
          }}
          className={interactiveClass}
        >
          {content}
        </button>
      )}

      {isUnread && (
        <div className="mt-1 flex shrink-0 items-center self-start pl-0.5">
          <button
            type="button"
            disabled={markingRead}
            onClick={(event) => {
              event.stopPropagation();
              if (!markingRead) onMarkRead(item.id);
            }}
            title={markAsReadLabel}
            aria-label={markAsReadLabel}
            className="relative flex size-6 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-primary/10 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:pointer-events-none disabled:opacity-50"
          >
            <span
              aria-hidden="true"
              className="size-2 rounded-full bg-primary transition-opacity duration-150 group-hover:opacity-0 group-focus-within:opacity-0"
            />
            <CheckIcon
              size={13}
              aria-hidden
              className="absolute opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100"
            />
          </button>
        </div>
      )}
    </div>
  );
}
