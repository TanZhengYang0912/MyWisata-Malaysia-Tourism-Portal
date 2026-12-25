'use client';

import { useTranslation } from 'react-i18next';
import { StatusBadge as BaseStatusBadge } from '@/components/ui/badge';

/** Vendor portal badge: the same look as the base badge, with the status written in the reader's language. */
export function StatusBadge({ status, label, className }: { status: string; label?: string; className?: string }) {
  const { t, i18n } = useTranslation('vendor');
  const key = `ui.status.${status.trim().toLowerCase()}`;
  return <BaseStatusBadge status={status} label={label ?? (i18n.exists(key, { ns: 'vendor' }) ? t(key) : undefined)} className={className} />;
}
