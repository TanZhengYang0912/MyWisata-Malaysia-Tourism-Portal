'use client';

import { useEffect, useMemo, useRef } from 'react';
import { GalleryIcon } from '@solar-icons/react/linear/gallery';
import { RefreshIcon } from '@solar-icons/react/linear/refresh';
import { TrashBinTrashIcon } from '@solar-icons/react/linear/trash-bin-trash';
import { UploadMinimalisticIcon } from '@solar-icons/react/linear/upload-minimalistic';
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
      className={`rounded-xl border border-dashed p-3 transition-colors ${error ? 'border-destructive/50 bg-destructive/[0.03]' : 'border-border bg-background hover:border-primary/30'}`}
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
          <div className="flex size-20 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-card">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={previewUrl} alt={t('registration.images.previewAlt', { label })} className="h-full w-full object-contain" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-foreground">{file.name}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">{t('registration.images.selected')}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => inputRef.current?.click()} disabled={disabled}>
                <RefreshIcon aria-hidden="true" /> {t('registration.images.replace')}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => { onFileChange(null); onError(null); }}
                disabled={disabled}
                aria-label={t('registration.images.removeLabel', { label })}
              >
                <TrashBinTrashIcon aria-hidden="true" /> {t('registration.images.remove')}
              </Button>
            </div>
          </div>
        </div>
      ) : (
        <div className="flex min-h-24 items-center gap-3">
          <span aria-hidden="true" className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-secondary text-primary">
            <GalleryIcon size={20} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-foreground">{t('registration.images.emptyTitle')}</p>
            <p id={`${id}-help`} className="mt-1 text-xs leading-5 text-muted-foreground">
              {t('registration.images.formats')}
            </p>
            <ImageShapeHint shape={shape} className="mt-1 text-xs leading-5 text-muted-foreground" />
          </div>
          <Button type="button" variant="outline" size="sm" onClick={() => inputRef.current?.click()} disabled={disabled}>
            <UploadMinimalisticIcon aria-hidden="true" /> {t('registration.images.choose')}
          </Button>
        </div>
      )}

      {file && <p id={`${id}-help`} className="mt-2 text-xs leading-5 text-muted-foreground">{t('registration.images.formats')}</p>}
      {error && <p id={`${id}-error`} role="alert" className="mt-2 text-xs font-medium text-destructive">{error}</p>}
      {cropDialog}
    </div>
  );
}
