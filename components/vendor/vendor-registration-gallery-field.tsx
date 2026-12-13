'use client';

import { useEffect, useMemo, useRef } from 'react';
import { GalleryWideIcon } from '@solar-icons/react/linear/gallery-wide';
import { RefreshIcon } from '@solar-icons/react/linear/refresh';
import { TrashBinTrashIcon } from '@solar-icons/react/linear/trash-bin-trash';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { ImageShapeHint, useImageCrop } from '@/components/shared/image-crop-dialog';
import { MAX_VENDOR_GALLERY_IMAGES, validateVendorGalleryFiles } from '@/lib/vendor/gallery-files';

interface Props {
  id: string;
  label: string;
  files: File[];
  disabled?: boolean;
  error?: string | null;
  onFilesChange: (files: File[]) => void;
  onError: (message: string | null) => void;
}

export default function VendorRegistrationGalleryField({
  id,
  label,
  files,
  disabled = false,
  error,
  onFilesChange,
  onError,
}: Props) {
  const { t } = useTranslation('vendor');
  const inputRef = useRef<HTMLInputElement>(null);
  const previewUrls = useMemo(() => files.map((file) => URL.createObjectURL(file)), [files]);
  const { cropToShape, cropDialog } = useImageCrop();

  useEffect(() => () => previewUrls.forEach((url) => URL.revokeObjectURL(url)), [previewUrls]);

  function showValidationError(reason: 'count' | 'type' | 'size') {
    const messageKey = reason === 'count'
      ? 'registration.gallery.invalidCount'
      : reason === 'type'
        ? 'registration.gallery.invalidType'
        : 'registration.gallery.tooLarge';
    onError(t(messageKey));
  }

  async function selectFiles(list: FileList | readonly File[] | null) {
    const selected = Array.from(list ?? []);
    if (!selected.length) return;

    // Count and type are checked on the originals (cropping would convert other types);
    // size is checked after cropping, which can only make a photo smaller.
    const original = validateVendorGalleryFiles(selected, { allowEmpty: false });
    if (!original.ok && original.reason !== 'size') {
      showValidationError(original.reason);
      return;
    }
    const nextFiles: File[] = [];
    for (const file of selected) {
      const cropped = await cropToShape(file, 'photo');
      if (cropped) nextFiles.push(cropped);
    }
    if (!nextFiles.length) return;

    const validation = validateVendorGalleryFiles(nextFiles, { allowEmpty: false });
    if (!validation.ok) {
      showValidationError(validation.reason);
      return;
    }

    onError(null);
    onFilesChange(nextFiles);
  }

  return (
    <div
      role="group"
      aria-label={label}
      aria-describedby={`${id}-help${error ? ` ${id}-error` : ''}`}
      className={`group rounded-xl border border-dashed p-4 transition-colors ${
        error
          ? 'border-destructive/50 bg-destructive/[0.03]'
          : 'border-slate-300/90 bg-slate-50/40 hover:border-primary/50 hover:bg-primary/[0.02] dark:border-border dark:bg-muted/25'
      }`}
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        void selectFiles(event.dataTransfer.files);
      }}
    >
      <input
        ref={inputRef}
        id={id}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        multiple
        aria-label={label}
        aria-invalid={Boolean(error)}
        aria-describedby={`${id}-help${error ? ` ${id}-error` : ''}`}
        disabled={disabled}
        className="sr-only"
        onChange={(event) => {
          void selectFiles(event.target.files);
          event.target.value = '';
        }}
      />

      {files.length ? (
        <div className="space-y-3">
          <div className="grid grid-cols-3 gap-2.5">
            {files.map((file, index) => (
              <figure key={`${file.name}-${file.lastModified}-${index}`} className="min-w-0 overflow-hidden rounded-lg border border-slate-200/80 bg-white dark:border-border dark:bg-card">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={previewUrls[index]} alt={t('registration.gallery.previewAlt', { number: index + 1 })} className="aspect-[4/3] w-full object-cover" />
                <figcaption className="truncate px-2 py-1.5 text-[11px] text-muted-foreground">{file.name}</figcaption>
              </figure>
            ))}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-medium text-muted-foreground">
              {t('registration.gallery.selectedCount', { count: files.length, total: MAX_VENDOR_GALLERY_IMAGES })}
            </p>
            <div className="flex flex-wrap gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => inputRef.current?.click()}
                disabled={disabled}
                className="h-8 rounded-full border-slate-200/90 bg-white px-3 text-xs font-medium hover:bg-slate-50 dark:border-border dark:bg-card"
              >
                <RefreshIcon aria-hidden="true" /> {t('registration.images.replace')}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => { onFilesChange([]); onError(null); }}
                disabled={disabled}
                aria-label={t('registration.gallery.removeSelection')}
                className="h-8 rounded-full px-3 text-xs text-muted-foreground hover:text-destructive"
              >
                <TrashBinTrashIcon aria-hidden="true" /> {t('registration.images.remove')}
              </Button>
            </div>
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={disabled}
          className="flex w-full cursor-pointer flex-col items-center justify-center gap-1.5 py-2 text-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:cursor-not-allowed disabled:opacity-60"
        >
          <span aria-hidden="true" className="flex size-10 items-center justify-center rounded-xl bg-white text-primary ring-1 ring-slate-200/80 transition-colors group-hover:ring-primary/30 dark:bg-secondary dark:ring-border">
            <GalleryWideIcon size={19} />
          </span>
          <span className="mt-1 text-sm font-medium text-foreground">{t('registration.gallery.emptyTitle')}</span>
          <span id={`${id}-help`} className="text-xs leading-5 text-muted-foreground">
            {t('registration.gallery.help', { count: MAX_VENDOR_GALLERY_IMAGES })}
          </span>
          <ImageShapeHint shape="photo" className="text-xs leading-5 text-muted-foreground" />
        </button>
      )}

      {files.length > 0 && <p id={`${id}-help`} className="mt-2.5 text-xs leading-5 text-muted-foreground">{t('registration.gallery.help', { count: MAX_VENDOR_GALLERY_IMAGES })}</p>}
      {error && <p id={`${id}-error`} role="alert" className="mt-2 text-xs font-medium text-destructive">{error}</p>}
      {cropDialog}
    </div>
  );
}
