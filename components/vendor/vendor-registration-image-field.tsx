'use client';

import { useEffect, useMemo, useRef } from 'react';
import { GalleryIcon } from '@solar-icons/react/linear/gallery';
import { RefreshIcon } from '@solar-icons/react/linear/refresh';
import { TrashBinTrashIcon } from '@solar-icons/react/linear/trash-bin-trash';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { ImageShapeHint, useImageCrop } from '@/components/shared/image-crop-dialog';
import type { ImageShape } from '@/lib/media/image-aspect';
import { validateAvatarFileMetadata } from '@/lib/profile/avatar-validation';

interface Props {
  id: string;
  label: string;
  /** Recommended shape; a photo of another shape is cropped when chosen. */
  shape: ImageShape;
  file: File | null;
  disabled?: boolean;
  error?: string | null;
  onFileChange: (file: File | null) => void;
  onError: (message: string | null) => void;
}

export default function VendorRegistrationImageField({
  id,
  label,
  shape,
  file,
  disabled = false,
  error,
  onFileChange,
  onError,
}: Props) {
  const { t } = useTranslation('vendor');
  const inputRef = useRef<HTMLInputElement>(null);
  const { cropToShape, cropDialog } = useImageCrop();
  const previewUrl = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);

  useEffect(() => () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
  }, [previewUrl]);

  async function selectFile(nextFile: File | null) {
    if (!nextFile) return;
    // Reject unsupported types before cropping, which would otherwise convert them.
    const original = validateAvatarFileMetadata(nextFile);
    if (!original.ok && original.reason === 'type') {
      onError(t('registration.images.invalidType'));
      return;
    }
    const cropped = await cropToShape(nextFile, shape);
    if (!cropped) return;
    const validation = validateAvatarFileMetadata(cropped);
    if (!validation.ok) {
      onError(t(validation.reason === 'type' ? 'registration.images.invalidType' : 'registration.images.tooLarge'));
      return;
    }
    onError(null);
    onFileChange(cropped);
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
        void selectFile(event.dataTransfer.files?.[0] ?? null);
      }}
    >
      <input
        ref={inputRef}
        id={id}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        aria-label={label}
        aria-invalid={Boolean(error)}
        aria-describedby={`${id}-help${error ? ` ${id}-error` : ''}`}
        disabled={disabled}
        className="sr-only"
        onChange={(event) => {
          void selectFile(event.target.files?.[0] ?? null);
          event.target.value = '';
        }}
      />

      {file && previewUrl ? (
        <div className="flex items-center gap-3">
          <div className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-slate-200/80 bg-white dark:border-border dark:bg-card">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={previewUrl} alt={t('registration.images.previewAlt', { label })} className="h-full w-full object-contain" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium text-foreground">{file.name}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">{t('registration.images.selected')}</p>
            <div className="mt-2 flex flex-wrap gap-1.5">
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
                onClick={() => { onFileChange(null); onError(null); }}
                disabled={disabled}
                aria-label={t('registration.images.removeLabel', { label })}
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
            <GalleryIcon size={19} />
          </span>
          <span className="mt-1 text-sm font-medium text-foreground">{t('registration.images.emptyTitle')}</span>
          <span id={`${id}-help`} className="text-xs leading-5 text-muted-foreground">
            {t('registration.images.formats')}
          </span>
          <ImageShapeHint shape={shape} className="text-xs leading-5 text-muted-foreground" />
        </button>
      )}

      {file && <p id={`${id}-help`} className="mt-2.5 text-xs leading-5 text-muted-foreground">{t('registration.images.formats')}</p>}
      {error && <p id={`${id}-error`} role="alert" className="mt-2 text-xs font-medium text-destructive">{error}</p>}
      {cropDialog}
    </div>
  );
}
