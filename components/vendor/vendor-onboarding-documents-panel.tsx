'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslation } from 'react-i18next';
import { displayDateLocale } from '@/lib/i18n/format';
import { DocumentTextIcon } from '@solar-icons/react/linear/document-text';
import { RestartIcon } from '@solar-icons/react/linear/restart';
import { SquareArrowRightUpIcon } from '@solar-icons/react/linear/square-arrow-right-up';
import { UploadMinimalisticIcon } from '@solar-icons/react/linear/upload-minimalistic';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/use-auth';
import { requestErrorMessage } from '@/lib/request-error-message';

export const ONBOARDING_DOCUMENT_ACCEPTED_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
] as const;
export const ONBOARDING_DOCUMENT_MAX_BYTES = 10 * 1024 * 1024;
export const DEFAULT_BUSINESS_DOCUMENT_TYPE = 'ssm_certificate';

export type VendorOnboardingDocument = {
  id: string;
  document_type: string;
  original_name: string;
  mime_type?: string | null;
  file_size?: number | null;
  status: string;
  review_note?: string | null;
  created_at: string;
  url?: string | null;
};

export function validateOnboardingDocumentFile(file: Pick<File, 'type' | 'size'>) {
  if (!ONBOARDING_DOCUMENT_ACCEPTED_TYPES.includes(file.type as (typeof ONBOARDING_DOCUMENT_ACCEPTED_TYPES)[number])) {
    return { ok: false as const, key: 'registration.validation.businessDocument.invalidType' as const };
  }
  if (file.size <= 0 || file.size > ONBOARDING_DOCUMENT_MAX_BYTES) {
    return { ok: false as const, key: 'registration.validation.businessDocument.tooLarge' as const };
  }
  return { ok: true as const };
}

type InformationRequest = { note: string | null; dueAt: string; sent: boolean };
type DocumentsResponse = { items: VendorOnboardingDocument[]; request: InformationRequest | null };

interface Props {
  vendorId: string;
  readOnly?: boolean;
}

export default function VendorOnboardingDocumentsPanel({ vendorId, readOnly = false }: Props) {
  const { t, i18n } = useTranslation('vendor');
  const router = useRouter();
  const { refreshUser } = useAuth();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [documents, setDocuments] = useState<VendorOnboardingDocument[]>([]);
  const [request, setRequest] = useState<InformationRequest | null>(null);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const pendingUploadRef = useRef<{ file: File; uploadId: string } | null>(null);

  const fetchDocuments = useCallback(async () => {
    const response = await fetch(`/api/vendors/${vendorId}/onboarding/documents`, { cache: 'no-store' });
    const payload = await response.json().catch(() => ({})) as {
      data?: DocumentsResponse;
      error?: { message?: string };
    };
    if (!response.ok) throw new Error(payload.error?.message || t('registration.documents.loadFailed'));
    return payload.data ?? { items: [], request: null };
  }, [t, vendorId]);

  useEffect(() => {
    if (!vendorId) return;
    let active = true;
    fetchDocuments()
      .then((loaded) => {
        if (!active) return;
        setDocuments(loaded.items);
        setRequest(loaded.request);
        setError(null);
      })
      .catch((reason) => {
        if (!active) return;
        setError(requestErrorMessage(reason, t('registration.documents.loadFailed')));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [fetchDocuments, t, vendorId]);

  function getStableUploadId(file: File): string {
    const current = pendingUploadRef.current;
    if (
      current
      && current.file.name === file.name
      && current.file.size === file.size
      && current.file.lastModified === file.lastModified
    ) {
      return current.uploadId;
    }
    const uploadId = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `doc-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
    pendingUploadRef.current = { file, uploadId };
    return uploadId;
  }

  async function handleFileSelect(file: File | null) {
    if (!file || !vendorId) return;
    setError(null);
    setNotice(null);

    const check = validateOnboardingDocumentFile(file);
    if (!check.ok) {
      setError(t(check.key));
      return;
    }

    const uploadId = getStableUploadId(file);
    setUploading(true);
    try {
      const formData = new FormData();
      formData.set('documentType', DEFAULT_BUSINESS_DOCUMENT_TYPE);
      formData.set('uploadId', uploadId);
      formData.set('file', file);
      const response = await fetch(`/api/vendors/${vendorId}/onboarding/documents`, {
        method: 'POST',
        headers: { 'Idempotency-Key': uploadId },
        body: formData,
      });
      const payload = await response.json().catch(() => ({})) as { error?: { message?: string } };
      if (!response.ok) throw new Error(payload.error?.message || t('registration.documents.uploadFailed'));
      pendingUploadRef.current = null;
      setNotice(t('registration.documents.uploaded'));
      // The upload sends the application back to review, so the status shown around this panel changes too.
      router.refresh();
      void refreshUser();
      const refreshed = await fetchDocuments();
      setDocuments(refreshed.items);
      setRequest(refreshed.request);
    } catch (reason) {
      setError(requestErrorMessage(reason, t('registration.documents.uploadFailed')));
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  return (
    <section className="space-y-4 rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
        <div className="flex items-center gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-secondary text-primary">
            <DocumentTextIcon size={18} aria-hidden="true" />
          </span>
          <h2 className="text-base font-bold text-foreground">{t('registration.documents.panelTitle')}</h2>
        </div>
        {!readOnly && (
          <div>
            <input
              ref={fileInputRef}
              id={`onboarding-doc-upload-${vendorId}`}
              type="file"
              accept=".pdf,application/pdf,image/jpeg,image/png,image/webp"
              className="hidden"
              disabled={uploading}
              onChange={(event) => void handleFileSelect(event.target.files?.[0] ?? null)}
            />
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="max-lg:h-11"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
            >
              {uploading ? <RestartIcon size={14} className="animate-spin" aria-hidden="true" /> : <UploadMinimalisticIcon size={14} aria-hidden="true" />}
              {uploading ? t('registration.documents.uploading') : t('registration.documents.uploadNew')}
            </Button>
          </div>
        )}
      </div>

      {request && (
        <div role="status" className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100">
          {request.note && <p className="whitespace-pre-wrap break-words">{request.note}</p>}
          <p className="mt-1 text-xs font-semibold">
            {request.sent ? t('registration.documents.sent') : t('registration.documents.sendBy', {
              date: new Date(request.dueAt).toLocaleDateString(displayDateLocale(i18n?.language), { dateStyle: 'medium', timeZone: 'Asia/Kuala_Lumpur' }),
            })}
          </p>
        </div>
      )}
      {error && (
        <div role="alert" className="rounded-xl border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-xs font-medium text-destructive">
          {error}
        </div>
      )}
      {notice && (
        <div role="status" className="rounded-xl border border-primary/20 bg-secondary px-3.5 py-2.5 text-xs font-medium text-primary">
          {notice}
        </div>
      )}

      {loading ? (
        <p className="text-xs text-muted-foreground">{t('registration.documents.loading')}</p>
      ) : documents.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border bg-muted/40 px-4 py-4 text-xs text-muted-foreground">
          {t('registration.documents.empty')}
        </p>
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border">
          {documents.map((doc) => (
            <li key={doc.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
              <div className="flex min-w-0 items-center gap-2.5">
                <DocumentTextIcon size={16} className="shrink-0 text-primary" aria-hidden="true" />
                <div className="min-w-0">
                  <p className="truncate font-semibold text-foreground">{doc.original_name}</p>
                  <p className="text-xs text-muted-foreground">
                    {doc.document_type.replaceAll('_', ' ')} · {new Date(doc.created_at).toLocaleDateString(displayDateLocale(i18n?.language))}
                  </p>
                </div>
              </div>
              {doc.url && (
                <a
                  href={doc.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 text-xs max-lg:min-h-11 font-semibold text-primary hover:bg-secondary"
                >
                  {t('registration.documents.view')}
                  <SquareArrowRightUpIcon size={12} aria-hidden="true" />
                </a>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
