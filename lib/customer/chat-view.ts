type ChatPreviewMessage = {
  id: string;
  senderRole: 'customer' | 'vendor';
};

export function truncateChatMessage(text: string, maxLength = 72): string {
  const normalized = text.trim();
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, Math.max(1, maxLength - 1)).trimEnd()}…`;
}

export function countUnreadMessages(
  messages: ChatPreviewMessage[],
  readMessageIds: Set<string>,
  viewerRole: 'customer' | 'vendor' = 'customer',
): number {
  const counterpartRole = viewerRole === 'customer' ? 'vendor' : 'customer';
  return messages.filter((message) => message.senderRole === counterpartRole && !readMessageIds.has(message.id)).length;
}

type ChatPreviewSource = { body: string; attachmentUrl?: string | null; contextTitle?: string | null };

/** One line for a conversation list. A photo, file or card has no text of its own. */
export function chatPreview(source: ChatPreviewSource, attachmentLabel: string, maxLength: number): string {
  return truncateChatMessage(source.body.trim() || (source.attachmentUrl ? attachmentLabel : source.contextTitle ?? ''), maxLength);
}

export function formatChatTimestamp(value: string, locale = 'en', now = Date.now()): string {
  const timestamp = new Date(value).getTime();
  const minutes = Math.max(0, Math.floor((now - timestamp) / 60_000));
  if (locale !== 'en' && minutes < 1_440) {
    const relative = new Intl.RelativeTimeFormat(locale, { numeric: 'auto', style: 'short' });
    if (minutes < 1) return relative.format(0, 'second');
    return minutes < 60 ? relative.format(-minutes, 'minute') : relative.format(-Math.floor(minutes / 60), 'hour');
  }
  if (minutes < 1) return 'Now';
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 1_440) return `${Math.floor(minutes / 60)}h`;

  const date = new Date(timestamp);
  const dateLocale = locale === 'en' ? 'en-MY' : locale;
  return date.getFullYear() === new Date(now).getFullYear()
    ? date.toLocaleDateString(dateLocale, { day: 'numeric', month: 'short' })
    : date.toLocaleDateString(dateLocale, { day: 'numeric', month: 'short', year: 'numeric' });
}
