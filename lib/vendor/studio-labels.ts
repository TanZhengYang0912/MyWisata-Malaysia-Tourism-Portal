import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';

/** "Dark surface · White text" -> studio.labels.dark_surface_white_text */
export function studioLabelKey(label: string): string {
  return `studio.labels.${label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')}`;
}

/**
 * Translates the short option names of the outlet page editor (block names, tabs, alignments, templates).
 * Those names live in plain config lists, so the English text is the lookup and the last resort.
 */
export function useStudioLabel() {
  const { t, i18n } = useTranslation('vendor');
  return useCallback((label: string) => {
    const columns = /^(\d+) cols$/.exec(label);
    if (columns) return t('studio.columnCount', { count: Number(columns[1]) });
    const key = studioLabelKey(label);
    return i18n.exists(key, { ns: 'vendor' }) ? t(key) : label;
  }, [i18n, t]);
}
