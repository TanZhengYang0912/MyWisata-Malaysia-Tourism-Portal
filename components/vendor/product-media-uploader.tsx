'use client';

import { useRef, useState } from 'react';
import { useActionFeedback } from '@/components/providers/action-feedback';
import { FileSendIcon } from '@solar-icons/react/linear/file-send';
import { RefreshIcon } from '@solar-icons/react/linear/refresh';
import { useTranslation } from 'react-i18next';
import { ImageShapeHint, useImageCrop } from '@/components/shared/image-crop-dialog';
import type { ImageShape } from '@/lib/media/image-aspect';

interface UploadedMedia {
  url: string;
  fileName: string;
  fileType: string;
  fileSize: number;
  kind: string;
}

interface Props {
  vendorId: string;
  productId?: string;
  kind?: 'image' | 'digital';
  /** Recommended shape for images; a photo of another shape is cropped before upload. */
  shape?: ImageShape;
  value?: string | null;
  successMessage?: string;
  onUploaded: (media: UploadedMedia) => void;
  onError?: (message: string) => void;
}

export default function ProductMediaUploader({ vendorId, productId, kind = 'image', shape, value, successMessage, onUploaded, onError }: Props) {
  const { t } = useTranslation('vendor');
  const { showFeedback } = useActionFeedback();
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const { cropToShape, cropDialog } = useImageCrop();

  async function upload(selected: File) {
    const file = kind === 'image' && shape ? await cropToShape(selected, shape) : selected;
    if (!file) {
      if (inputRef.current) inputRef.current.value = '';
      return;
    }
    setUploading(true);
    onError?.('');
    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('kind', kind);
      if (productId) formData.append('productId', productId);
      const response = await fetch('/api/vendors/' + vendorId + '/media/upload', { method: 'POST', body: formData });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error?.message || t('media.uploadFailed'));
      onUploaded(payload.data);
      showFeedback('success', successMessage || (kind === 'image' ? t('media.productImageUploaded') : t('media.digitalAssetUploaded')));
    } catch (error) {
      const message = error instanceof Error ? error.message : t('media.uploadFailed');
      onError?.(message);
      showFeedback('error', message);
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  return (
    <div
      className="rounded-xl border border-dashed border-border bg-background/80 p-3.5 transition-colors hover:border-primary/35 hover:bg-primary/[0.015]"
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        const file = event.dataTransfer.files?.[0];
        if (file && !uploading) void upload(file);
      }}
      aria-label={t('media.dropFile')}
    >
      <div className="flex items-center gap-4">
        {value ? (
          kind === 'image'
            // eslint-disable-next-line @next/next/no-img-element
            ? <img src={value} alt={t('media.uploadedPreview')} className="h-20 w-28 shrink-0 rounded-xl border border-border/80 object-cover" />
            : <div className="flex h-20 w-28 shrink-0 items-center justify-center rounded-xl border border-border bg-muted/40 text-xs font-semibold text-muted-foreground">{t('media.fileReady')}</div>
        ) : (
          <div className="flex h-20 w-28 shrink-0 items-center justify-center rounded-xl border border-dashed border-border bg-muted/35 text-muted-foreground/70">
            <FileSendIcon size={20} aria-hidden="true" />
          </div>
        )}
        <div className="min-w-0 flex-1 space-y-1.5">
          <input
            ref={inputRef}
            type="file"
            accept={kind === 'digital' ? '.pdf,.zip,application/pdf,application/zip' : 'image/jpeg,image/png,image/webp'}
            onChange={(event) => { const file = event.target.files?.[0]; if (file) void upload(file); }}
            className="sr-only"
          />
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              disabled={uploading}
              className="vp-btn-secondary group inline-flex h-8 cursor-pointer items-center gap-1.5 px-3.5 text-xs font-semibold outline-none disabled:opacity-50"
            >
              <RefreshIcon size={13} className={uploading ? 'animate-spin' : 'transition-transform duration-150 group-hover:scale-110 motion-reduce:transform-none'} aria-hidden="true" />
              {value ? t('media.replaceFile') : t('media.uploadFile')}
            </button>
            <span className="text-[11px] font-medium text-muted-foreground">{t('media.dragFileHint')}</span>
          </div>
          <p className="text-xs text-muted-foreground">{kind === 'digital' ? t('media.digitalFormats') : t('media.imageFormats')}</p>
          {kind === 'image' && shape && <ImageShapeHint shape={shape} className="text-[11px] leading-relaxed text-muted-foreground/85" />}
        </div>
      </div>
      {cropDialog}
    </div>
  );
}
