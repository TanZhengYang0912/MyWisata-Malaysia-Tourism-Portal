'use client';

import NextImage from "next/image";
// P2 — Member 2: Product creation/edit form (B2)

import { useState, useEffect } from 'react';
import { useForm, type FieldErrors, type Resolver } from 'react-hook-form';
import { vendorFormResolver } from '@/lib/validation/form-messages';
import { z } from 'zod';
import { OWNER_LISTING_FIELDS, productCreateBaseSchema, productUpdateBaseSchema, type ProductCreate } from '@/lib/validation/vendor-schemas';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { createClient } from '@/lib/supabase/client';
import { CheckIcon } from '@solar-icons/react/linear/check';
import { CloseIcon } from '@solar-icons/react/linear/close';
import { TrashBinTrashIcon } from '@solar-icons/react/linear/trash-bin-trash';
import {
  BOOKING_UNSUPPORTED_MESSAGE,
  buildProductFormDefaults,
  pickChangedFields,
  canProductKeepPrice,
  canProductRequireBooking,
  defaultRequiresBookingForType,
  normalizeProductTags,
  PRICE_REQUIRED_MESSAGE,
  usesBookingCapacity,
  usesStockInventory,
  dropHiddenProductFields,
  validateProductReviewReadiness,
} from '@/lib/vendor/product-form-helpers';
import { isRoutineListing } from '@/lib/vendor/moderation-policy';
import ProductMediaUploader from '@/components/vendor/product-media-uploader';
import { useActionFeedback } from '@/components/providers/action-feedback';
import AiWritingAssistant from '@/components/vendor/ai-writing-assistant';
import type { ListingSuggestion } from '@/lib/ai/listing-suggestions';
import { canonicalCategorySlug, normalizeCategoryRows, type CanonicalCategoryOption } from '@/lib/customer/discovery-categories';
import { isRealCategorySlug } from '@/lib/customer/discovery-categories';
import { catalogueErrorKey } from '@/lib/vendor/catalogue-error';
import { useTranslation } from 'react-i18next';
import { formatMYRNumber } from '@/lib/i18n/format';
import { ProductTypeSelector } from '@/components/vendor/product-type-selector';
import { useAiDraftOutcome } from '@/hooks/use-ai-draft-outcome';
import { requestErrorMessage } from '@/lib/request-error-message';

interface Props {
  vendorId: string;
  outletIds?: string[];
  initialData?: Partial<ProductCreate> & { id?: string; inventoryConfigured?: boolean; inventorySetupSingleEntry?: boolean; reviewStatus?: string; listingStatus?: string; soldElsewhere?: boolean; outletPrices?: { id: string; price?: number }[]; updateVersion?: string | null };
  /** Vendor owners edit the public content of a saved listing; every other field stays with the outlet manager. */
  contentOnly?: boolean;
  /** For an approved listing: whether it is in a routine category now, and the photos an open update adds (null without one). */
  approved?: { isRoutine: boolean; pendingPhotos: string[] | null };
  onSuccess?: () => void;
  onClose?: () => void;
}

type SuggestionField = 'name' | 'description' | 'tags' | 'category';
const SUGGESTION_FIELDS: SuggestionField[] = ['name', 'description', 'tags', 'category'];
const ALL_SUGGESTION_PICKS: Record<SuggestionField, boolean> = { name: true, description: true, tags: true, category: true };
const PRODUCT_TYPE_LABEL_KEYS = {
  product: 'productForm.types.product',
  activity: 'productForm.types.activity',
  experience: 'productForm.types.experience',
  food: 'productForm.types.food',
  digital: 'productForm.types.digital',
  service: 'productForm.types.service',
} as const;

const FIELD_CLASS =
  'scroll-my-24 h-10 w-full rounded-xl border border-input bg-card px-3.5 text-sm text-foreground shadow-none outline-none transition-colors placeholder:text-muted-foreground/70 hover:border-foreground/25 focus:border-primary focus:ring-2 focus:ring-primary/15 focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/15 dark:border-border dark:bg-background';
const TEXTAREA_CLASS =
  'min-h-[88px] w-full rounded-xl border border-input bg-card px-3.5 py-2.5 text-sm leading-relaxed text-foreground shadow-none outline-none transition-colors placeholder:text-muted-foreground/70 hover:border-foreground/25 focus:border-primary focus:ring-2 focus:ring-primary/15 dark:border-border dark:bg-background';
const LABEL_CLASS = 'mb-1.5 block text-xs font-medium text-foreground';

type ListingContent = Partial<Pick<ProductCreate, (typeof OWNER_LISTING_FIELDS)[number]>>;

/** The content fields that differ from the saved listing. Cleared text, tags and cover come back as empty values. */
function getChangedContent(saved: ListingContent, values: Record<string, unknown>, pendingPhotos: string[] = []): ListingContent {
  const savedPhotos = new Set(saved.gallery?.map((photo) => photo.url).filter((url) => !pendingPhotos.includes(url)));
  const read = (source: Record<string, unknown>): ListingContent => ({
    name: String(source.name || '').trim(),
    description: String(source.description || '').trim(),
    coverUrl: String(source.coverUrl || ''),
    // The route can only add photos, so only new ones and those of an open update count.
    gallery: ((source.gallery || []) as NonNullable<ListingContent['gallery']>).filter((photo) => !savedPhotos.has(photo.url)),
    tags: normalizeProductTags(source.tags),
    categoryId: String(source.categoryId || saved.categoryId || ''),
    typeSlugs: (source.typeSlugs || []) as string[],
  });
  const before = read(saved);
  const after = read(values);
  return Object.fromEntries(OWNER_LISTING_FIELDS
    .filter((field) => JSON.stringify(after[field]) !== JSON.stringify(before[field]))
    .map((field) => [field, after[field]]));
}

const READINESS_MESSAGE_KEYS: Record<string, string> = {
  coverUrl: 'formErrors.coverNeeded',
  availableStock: 'formErrors.stockNeeded',
  defaultCapacity: 'formErrors.capacityNeeded',
  digitalAssetUrl: 'formErrors.downloadNeeded',
};
const FIELDS_WITH_MESSAGE = new Set(['name', 'basePrice', 'categoryId', 'coverUrl', 'outletId', 'availableStock', 'lowStockThreshold', 'defaultCapacity', 'digitalAssetUrl']);

export default function ProductForm({ vendorId, outletIds, initialData, contentOnly = false, approved, onSuccess, onClose }: Props) {
  const { t } = useTranslation('vendor');
  const { t: tCommon } = useTranslation('common');
  const { showFeedback } = useActionFeedback();
  const [serverError, setServerError] = useState<string | null>(null);
  const [outlets, setOutlets] = useState<{ id: string; name: string; city?: string | null; state?: string | null }[]>([]);
  const [categories, setCategories] = useState<CanonicalCategoryOption[]>([]);
  const [suggesting, setSuggesting] = useState(false);
  const [suggestionMessage, setSuggestionMessage] = useState<string | null>(null);
  const [suggestionDraft, setSuggestionDraft] = useState<ListingSuggestion | null>(null);
  const [suggestionError, setSuggestionError] = useState<string | null>(null);
  const aiOutcome = useAiDraftOutcome(vendorId);
  // Which suggested fields the vendor chose to apply; nothing is written until Apply.
  const [suggestionPicks, setSuggestionPicks] = useState<Record<SuggestionField, boolean>>(ALL_SUGGESTION_PICKS);
  const [submitIntent, setSubmitIntent] = useState<'draft' | 'review'>('review');
  const [showCoverUrlInput, setShowCoverUrlInput] = useState(false);
  // A listing sold at several of the manager's outlets has a price at each one.
  const outletPrices = !contentOnly && initialData?.outletPrices && initialData.outletPrices.length > 1 ? initialData.outletPrices : null;
  const [priceOutletId, setPriceOutletId] = useState(initialData?.outletId);
  const savedPrice = outletPrices?.find((outlet) => outlet.id === priceOutletId)?.price ?? initialData?.basePrice;
  const supabase = createClient();
  const validationSchema = initialData?.id ? productUpdateBaseSchema : productCreateBaseSchema;
  const formSchema = validationSchema.extend({
    tags: z.union([z.string(), z.array(z.string().max(50)).max(20)]).optional(),
  }).superRefine((data, context) => {
    if (initialData?.id && data.basePrice !== undefined && !canProductKeepPrice(data.basePrice, savedPrice)) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['basePrice'], message: PRICE_REQUIRED_MESSAGE });
    }
    if (data.productType && data.requiresBooking === true && !canProductRequireBooking(data.productType)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['requiresBooking'],
        message: BOOKING_UNSUPPORTED_MESSAGE,
      });
    }
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const validateForm = vendorFormResolver(formSchema as any, t) as Resolver<any>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { register, handleSubmit, getValues, resetField, setValue, setFocus, watch, formState: { errors, isSubmitting, dirtyFields } } = useForm<any>({
    resolver: (values, context, options) => validateForm(dropHiddenProductFields(values), context, options),
    shouldFocusError: true,
    defaultValues: buildProductFormDefaults(initialData),
  });
  // eslint-disable-next-line react-hooks/incompatible-library
  const productType = watch('productType');
  const requiresBooking = watch('requiresBooking');
  const bookingSupported = canProductRequireBooking(productType);
  const effectiveRequiresBooking = bookingSupported && Boolean(requiresBooking);
  const showStockFields = usesStockInventory(productType, effectiveRequiresBooking);
  const showCapacityField = usesBookingCapacity(productType, effectiveRequiresBooking);
  const ticketEntryPolicy = watch('ticketEntryPolicy');
  const tags = normalizeProductTags(watch('tags'));
  const selectedCategoryId = watch('categoryId');
  const selectedCategory = categories.find((category) => category.id === selectedCategoryId);
  const isRoom = selectedCategory?.slug === 'accommodation';
  const typeSlugs = (watch('typeSlugs') || []) as string[];
  const gallery = (watch('gallery') || []) as { url: string; alt?: string }[];
  const coverUrl = watch('coverUrl');
  const pendingPhotos = approved?.pendingPhotos ?? [];
  const changedContent = contentOnly ? getChangedContent(initialData ?? {}, watch(), pendingPhotos) : null;
  const hasNoChanges = changedContent !== null && Object.keys(changedContent).length === 0;
  // Types, price and stock never wait for review; for the rest the route's own rule decides.
  const changedFieldNames = changedContent ? Object.keys(changedContent)
    : Object.keys(dirtyFields).filter((field) => !['basePrice', 'defaultCapacity', 'availableStock', 'lowStockThreshold', 'submissionMode'].includes(field));
  const isNextRoutine = isRoutineListing({ categorySlug: selectedCategory?.slug, productType, requiresBooking: effectiveRequiresBooking });
  const waitsForReview = approved !== undefined && !(approved.isRoutine && isNextRoutine) && changedFieldNames.some((field) => field !== 'typeSlugs');
  // A draft takes the listing off sale and drops its open update, so it is not offered where an update waits beside it.
  const canSaveDraft = !contentOnly && (!approved || (approved.isRoutine && !approved.pendingPhotos));

  useEffect(() => {
    let outletsQuery = supabase.from('outlets').select('id, name, city, state').eq('vendor_id', vendorId);
    if (outletIds?.length) outletsQuery = outletsQuery.in('id', outletIds);
    Promise.all([
      outletsQuery,
      supabase.from('categories').select('id, name, slug').eq('is_active', true).order('sort_order'),
    ]).then(([outletResult, categoryResult]) => {
      setOutlets(outletResult.data ?? []);
      setCategories(normalizeCategoryRows((categoryResult.data ?? []) as { id: string; name: string; slug: string | null }[]));
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vendorId, supabase, initialData?.outletId]);

  // A select shows blank when its value is set before the matching option exists, so wait for the options.
  useEffect(() => {
    if (categories.length && initialData?.categoryId) {
      setValue('categoryId', initialData.categoryId, { shouldDirty: false, shouldTouch: false });
    }
  }, [categories, initialData?.categoryId, setValue]);

  // A manager normally has one outlet, so there is nothing to choose.
  useEffect(() => {
    if (!initialData?.id && outlets.length === 1 && !getValues('outletId')) setValue('outletId', outlets[0].id);
  }, [getValues, initialData?.id, outlets, setValue]);

  async function suggestListing() {
    const values = getValues();
    const trimmedName = String(values.name || '').trim();
    if (trimmedName.length < 2) {
      setSuggestionMessage(null);
      setSuggestionError(t('productForm.aiNameRequired'));
      setFocus('name');
      return;
    }
    const outlet = outlets.find((item) => item.id === values.outletId);
    setSuggesting(true);
    setSuggestionMessage(null);
    setSuggestionError(null);
    try {
      const response = await fetch(`/api/vendors/${vendorId}/products/suggestions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: trimmedName,
          productType: values.productType,
          location: [outlet?.city, outlet?.state].filter(Boolean).join(', '),
          description: values.description,
          keywords: String(values.tags || '').split(',').map((tag) => tag.trim()).filter(Boolean),
          priceRange: values.basePrice ? `RM${formatMYRNumber(Number(values.basePrice))}` : undefined,
          // The server resolves the outlet's real name and location from this id within the caller's scope.
          outletId: values.outletId || undefined,
        }),
      });
      const payload = await response.json();
      if (!response.ok) {
        const detail = payload?.error?.details?.fieldErrors;
        const fieldMessage = detail && Object.values(detail).flat().find(Boolean);
        throw new Error(String(fieldMessage || payload?.error?.message || t('productForm.aiUnavailable')));
      }
      const suggestion = payload.data?.suggestion;
      if (!suggestion) throw new Error(t('productForm.aiNoSuggestion'));
      setSuggestionDraft(suggestion);
      aiOutcome.track(payload.data?.generationId);
      setSuggestionPicks(ALL_SUGGESTION_PICKS);
      setSuggestionMessage(t('productForm.draftReady'));
    } catch (error) {
      setSuggestionError(requestErrorMessage(error, t('productForm.aiDeferred')));
    } finally {
      setSuggesting(false);
    }
  }

  function matchSuggestedCategory(suggestion: ListingSuggestion) {
    const suggestedSlug = canonicalCategorySlug(suggestion.category);
    return categories.find((category) => category.slug === suggestedSlug || category.name.toLowerCase() === suggestion.category.toLowerCase());
  }

  function applySuggestion() {
    if (!suggestionDraft) return;
    // Only the fields the vendor ticked change; saving still goes through the normal product form submit.
    if (suggestionPicks.name) setValue('name', suggestionDraft.title, { shouldDirty: true, shouldValidate: true });
    if (suggestionPicks.description) setValue('description', suggestionDraft.description, { shouldDirty: true });
    if (suggestionPicks.tags) setValue('tags', suggestionDraft.tags.join(', '), { shouldDirty: true });
    const matchedCategory = suggestionPicks.category ? matchSuggestedCategory(suggestionDraft) : undefined;
    if (matchedCategory && matchedCategory.id !== selectedCategoryId) {
      setValue('categoryId', matchedCategory.id, { shouldDirty: true, shouldTouch: true, shouldValidate: true });
      setValue('typeSlugs', [], { shouldDirty: true, shouldValidate: true });
    }
    setSuggestionDraft(null);
    aiOutcome.settle('applied');
    setSuggestionMessage(t('productForm.draftApplied'));
  }

  function onInvalid(formErrors: FieldErrors) {
    // Fields marked below only need a pointer; anything without its own message is explained here.
    const hidden = Object.entries(formErrors).find(([field]) => !FIELDS_WITH_MESSAGE.has(field))?.[1] as { message?: string } | undefined;
    setServerError(hidden?.message || t('productForm.checkFields'));
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async function onSubmit(data: any, intent: 'draft' | 'review') {
    if (hasNoChanges) return;
    setServerError(null);
    const normalizedTags = normalizeProductTags(data.tags);
    const normalizedRequiresBooking = canProductRequireBooking(data.productType) && Boolean(data.requiresBooking);
    const normalizedUsesStock = usesStockInventory(data.productType, normalizedRequiresBooking);
    const normalizedUsesCapacity = usesBookingCapacity(data.productType, normalizedRequiresBooking);
    // An emptied field has to be sent, or the old text stays while the form says it was saved.
    const cleared = (field: string) => (initialData?.id && dirtyFields[field] ? '' : undefined);
    const normalizedData = {
      name: String(data.name || '').trim(),
      description: data.description ? String(data.description).trim() : cleared('description'),
      productType: data.productType,
      requiresBooking: normalizedRequiresBooking,
      ticketEntryPolicy: normalizedRequiresBooking ? data.ticketEntryPolicy : 'single_entry',
      ticketEntryLimit: normalizedRequiresBooking && data.ticketEntryPolicy !== 'single_entry'
        ? Number(data.ticketEntryLimit)
        : 1,
      ticketValidityDays: normalizedRequiresBooking && data.ticketEntryPolicy === 'multi_entry'
        ? Number(data.ticketValidityDays)
        : undefined,
      basePrice: Number(data.basePrice),
      categoryId: data.categoryId || undefined,
      typeSlugs: data.typeSlugs || [],
      coverUrl: data.coverUrl || undefined,
      tags: normalizedTags.length || (initialData?.id && dirtyFields.tags) ? normalizedTags : undefined,
      submissionMode: intent,
      availableStock: !normalizedUsesStock || data.availableStock === '' || data.availableStock == null ? undefined : Number(data.availableStock),
      lowStockThreshold: !normalizedUsesStock || data.lowStockThreshold === '' || data.lowStockThreshold == null ? undefined : Number(data.lowStockThreshold),
      defaultCapacity: !normalizedUsesCapacity || data.defaultCapacity === '' || data.defaultCapacity == null ? undefined : Number(data.defaultCapacity),
      digitalAssetUrl: data.productType === 'digital' && data.digitalAssetUrl ? data.digitalAssetUrl : undefined,
      digitalAssetName: data.productType === 'digital' ? (data.digitalAssetName || undefined) : undefined,
      digitalAssetType: data.productType === 'digital' ? (data.digitalAssetType || undefined) : undefined,
      digitalAssetSize: data.productType === 'digital' && data.digitalAssetSize != null ? Number(data.digitalAssetSize) : undefined,
      gallery: gallery.length || pendingPhotos.length ? gallery : undefined,
      ...(initialData?.id ? {} : { outletId: data.outletId }),
    };
    if (intent === 'review') {
      const readinessErrors = validateProductReviewReadiness({
        productType: normalizedData.productType,
        requiresBooking: normalizedData.requiresBooking,
        coverUrl: normalizedData.coverUrl,
        availableStock: normalizedData.availableStock,
        defaultCapacity: normalizedData.defaultCapacity,
        digitalAssetUrl: normalizedData.digitalAssetUrl,
      });
      // A new or draft listing must be complete. A published one may sell out, and older ones may miss a field; there only what was just emptied blocks saving.
      const isFirstSubmission = !initialData?.id || initialData.reviewStatus === 'draft';
      const hasStockElsewhere = Boolean(initialData?.inventoryConfigured && initialData.availableStock === undefined);
      const missing = Object.keys(readinessErrors).find((field) => (
        isFirstSubmission ? !(field === 'availableStock' && hasStockElsewhere) : (field !== 'availableStock' && (dirtyFields[field] || dirtyFields.productType || dirtyFields.requiresBooking))
      ));
      if (missing) {
        setServerError(t(READINESS_MESSAGE_KEYS[missing]));
        return;
      }
    }
    try {
      const isEdit = !!initialData?.id;
      const url = isEdit
        ? `/api/vendors/${vendorId}/products/${initialData.id}`
        : `/api/vendors/${vendorId}/products`;

      const contentFields = ['name', 'description', 'productType', 'requiresBooking', 'ticketEntryPolicy', 'ticketEntryLimit', 'ticketValidityDays', 'basePrice', 'categoryId', 'coverUrl', 'tags', 'defaultCapacity', 'digitalAssetUrl', 'digitalAssetName', 'digitalAssetType', 'digitalAssetSize', 'gallery'];
      const changedFields = Object.keys(dirtyFields).filter((field) => field !== 'typeSlugs' && field !== 'submissionMode');
      const taxonomyOnly = Boolean(isEdit && dirtyFields.typeSlugs && changedFields.length === 0);
      const inventoryOnlySetup = Boolean(initialData?.id && initialData.inventoryConfigured === false && initialData.inventorySetupSingleEntry !== false && !contentFields.some((field) => dirtyFields[field]));
      const requestData = contentOnly
        ? getChangedContent(initialData ?? {}, data, pendingPhotos)
        : taxonomyOnly
        ? { typeSlugs: normalizedData.typeSlugs }
        : inventoryOnlySetup
          ? {
              ...(normalizedData.availableStock !== undefined ? { availableStock: normalizedData.availableStock } : {}),
              ...(dirtyFields.lowStockThreshold && normalizedData.lowStockThreshold !== undefined ? { lowStockThreshold: normalizedData.lowStockThreshold } : {}),
            }
          : {
              // An edit sends only what the vendor changed. Values the form merely filled in (a cover address,
              // a default ticket validity) would otherwise count as new content and take the listing off sale.
              ...(isEdit ? pickChangedFields(normalizedData, dirtyFields) : normalizedData),
              // Stock moves with every sale, so an edit sends it only when the vendor changed it.
              ...(isEdit && !dirtyFields.availableStock ? { availableStock: undefined } : {}),
              ...(isEdit && !dirtyFields.lowStockThreshold ? { lowStockThreshold: undefined } : {}),
              ...(isEdit && dirtyFields.availableStock && initialData.inventoryConfigured && initialData.availableStock !== undefined
                ? { expectedAvailableStock: initialData.availableStock }
                : {}),
            };
      const res = await fetch(url, {
        method: isEdit ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(isEdit ? {
          ...requestData,
          ...(contentOnly ? {} : { outletId: priceOutletId }),
          expectedUpdateVersion: initialData.updateVersion,
        } : requestData),
      });

      const result = await res.json().catch(() => null);
      if (!res.ok) {
        const detail = result?.error?.details?.fieldErrors;
        const fieldMessage = detail && Object.values(detail).flat().find(Boolean);
        const errorKey = result?.error?.code === 'SHARED_LISTING_CONTENT' ? 'ui.products.sharedContent' : catalogueErrorKey(result?.error?.code);
        const message = errorKey
          ? t(errorKey)
          : String(fieldMessage || result?.error?.message || t('productForm.saveFailed'));
        setServerError(message);
        showFeedback('error', message);
        return;
      }
      const feedbackKey = result?.data?.update_in_review
        ? 'productForm.updateSubmitted'
        : result?.data?.review_status === 'pending_review'
        ? 'productForm.submitted'
        : result?.data?.review_status === 'draft'
          ? 'productForm.savedDraft'
          : initialData?.id ? 'productForm.updated' : 'productForm.created';
      showFeedback('success', t(feedbackKey));
      onSuccess?.();
    } catch (error) {
      console.error('Product save failed', error);
      setServerError(tCommon('errors.network'));
      showFeedback('error', t('productForm.saveNetworkError'));
    }
  }

  function submitForm(intent: 'draft' | 'review') {
    setSubmitIntent(intent);
    setValue('submissionMode', intent, { shouldDirty: true, shouldValidate: true });
    void handleSubmit((data) => onSubmit(data, intent), onInvalid)();
  }

  return (
    <form
      onSubmit={(event) => { event.preventDefault(); submitForm('review'); }}
      className="flex h-full min-h-0 flex-col"
    >
      {/* Pinned Drawer Header */}
      <header className="flex shrink-0 items-center justify-between gap-4 border-b border-border px-6 py-4">
        <h2 className="text-lg font-semibold tracking-[-0.015em] text-foreground">
          {initialData?.id ? t('productForm.editTitle') : t('productForm.addTitle')}
        </h2>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label={tCommon('actions.close')}
            className="group inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full border border-border bg-card text-muted-foreground transition-[background-color,color,transform] duration-150 hover:bg-muted hover:text-foreground active:scale-[0.95] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/35 motion-reduce:transform-none dark:bg-secondary dark:hover:text-foreground"
          >
            <CloseIcon size={17} className="transition-transform duration-150 group-hover:rotate-90 motion-reduce:transform-none" aria-hidden="true" />
          </button>
        )}
      </header>

      {/* Scrollable Form Body */}
      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-6 py-5">
        {!contentOnly && initialData?.soldElsewhere && !serverError && (
          <p role="note" className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100">
            {t('ui.products.sharedContent')}
          </p>
        )}
        {serverError && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200">
            {serverError}
          </div>
        )}

        <AiWritingAssistant
          label={t('assistant.listingLabel')}
          buttonLabel={t('assistant.suggestListing')}
          busy={suggesting}
          error={suggestionError}
          draft={suggestionDraft && (() => {
            const current = getValues();
            const matchedCategory = matchSuggestedCategory(suggestionDraft);
            const currentCategory = categories.find((category) => category.id === current.categoryId)?.name ?? '';
            const rows: { field: SuggestionField; label: string; before: string; after: string; disabled?: boolean }[] = [
              { field: 'name', label: t('productForm.nameRequired').replace(/\s*\*$/, ''), before: String(current.name || ''), after: suggestionDraft.title },
              { field: 'description', label: t('productForm.description'), before: String(current.description || ''), after: suggestionDraft.description },
              { field: 'tags', label: t('productForm.tags'), before: String(current.tags || ''), after: suggestionDraft.tags.join(', ') },
              // A category the catalogue does not offer cannot be applied, so it is shown but not selectable.
              { field: 'category', label: t('productForm.category'), before: currentCategory, after: matchedCategory?.name ?? suggestionDraft.category, disabled: !matchedCategory },
            ];
            return (
              <ul className="divide-y divide-[#F1F3F7] dark:divide-border">
                {rows.filter((row) => row.after.trim() && row.after.trim() !== row.before.trim()).map((row) => (
                  <li key={row.field} className="py-2 first:pt-0 last:pb-0">
                    <label className={`flex items-start gap-2.5 ${row.disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}`}>
                      <input
                        type="checkbox"
                        className="mt-1 size-4 shrink-0 accent-primary"
                        checked={!row.disabled && suggestionPicks[row.field]}
                        disabled={row.disabled}
                        onChange={(event) => setSuggestionPicks((prev) => ({ ...prev, [row.field]: event.target.checked }))}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block text-xs font-semibold text-muted-foreground">{row.label}</span>
                        {row.before && <span className="block break-words text-xs text-muted-foreground line-through decoration-muted-foreground/60">{row.before}</span>}
                        <span className="block break-words text-sm text-foreground">{row.after}</span>
                        {row.disabled && <span className="block text-xs text-amber-700 dark:text-amber-300">{t('productForm.aiCategoryUnavailable')}</span>}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            );
          })()}
          onGenerate={() => void suggestListing()}
          onApply={suggestionDraft && SUGGESTION_FIELDS.some((field) => suggestionPicks[field]) ? applySuggestion : undefined}
          onDiscard={suggestionDraft ? () => { setSuggestionDraft(null); aiOutcome.settle('discarded'); } : undefined}
        />
        {suggestionMessage && <p className="text-xs font-medium text-primary" role="status">{suggestionMessage}</p>}

        {/* Section 1: Core listing details */}
        <div className="space-y-4">
          <div>
            <label htmlFor="product-name" className={LABEL_CLASS}>{t('productForm.nameRequired')}</label>
            <Input
              id="product-name"
              {...register('name', {
                onChange: () => {
                  if (suggestionError) setSuggestionError(null);
                },
              })}
              placeholder={t('productForm.namePlaceholder')}
              className={FIELD_CLASS}
            />
            {errors.name && <p className="mt-1 text-xs text-rose-600 dark:text-rose-400">{typeof errors.name.message === "string" ? errors.name.message : null}</p>}
          </div>

          <div>
            <label htmlFor="product-description" className={LABEL_CLASS}>{t('productForm.description')}</label>
            <textarea
              id="product-description"
              {...register('description')}
              rows={3}
              className={TEXTAREA_CLASS}
              placeholder={t('productForm.descriptionPlaceholder')}
            />
          </div>

          <div className={contentOnly ? undefined : 'grid gap-4 sm:grid-cols-3'}>
            {outletPrices && (
              <div className="sm:col-span-full">
                <label htmlFor="product-priceOutlet" className={LABEL_CLASS}>{t('productForm.priceOutlet')}</label>
                <select
                  id="product-priceOutlet"
                  value={priceOutletId}
                  onChange={(event) => {
                    const next = outletPrices.find((outlet) => outlet.id === event.target.value);
                    setPriceOutletId(event.target.value);
                    resetField('basePrice', { defaultValue: next?.price });
                  }}
                  className={FIELD_CLASS}
                >
                  {outletPrices.map(({ id }) => <option key={id} value={id}>{outlets.find((outlet) => outlet.id === id)?.name ?? t('productForm.loadingOutlet')}</option>)}
                </select>
              </div>
            )}
            {!contentOnly && <div>
              <label htmlFor="product-productType" className={LABEL_CLASS}>{t('productForm.typeRequired')}</label>
              <select
                id="product-productType"
                {...register('productType', {
                  onChange: (event) => {
                    const nextType = String(event.target.value);
                    if (!canProductRequireBooking(nextType)) {
                      setValue('requiresBooking', false, { shouldDirty: true, shouldValidate: true });
                      setValue('ticketEntryPolicy', 'single_entry', { shouldDirty: true });
                      setValue('ticketEntryLimit', 1, { shouldDirty: true });
                      setValue('ticketValidityDays', 30, { shouldDirty: true });
                      setValue('defaultCapacity', undefined, { shouldDirty: true });
                    } else if (!canProductRequireBooking(productType)) {
                      setValue('requiresBooking', defaultRequiresBookingForType(nextType), { shouldDirty: true, shouldValidate: true });
                    }
                  },
                })}
                className={FIELD_CLASS}
              >
                <option value="product">{t('productForm.types.product')}</option>
                <option value="activity">{t('productForm.types.activity')}</option>
                <option value="experience">{t('productForm.types.experience')}</option>
                <option value="food">{t('productForm.types.food')}</option>
                {/* Customers have no page to download a file yet, so new listings cannot use this type. */}
                {initialData?.productType === 'digital' && <option value="digital">{t('productForm.types.digital')}</option>}
                <option value="service">{t('productForm.types.service')}</option>
              </select>
            </div>}
            {!contentOnly && <div>
              <label htmlFor="product-basePrice" className={LABEL_CLASS}>{t('productForm.basePrice')}</label>
              <Input id="product-basePrice" {...register('basePrice', { valueAsNumber: true })} type="number" step="0.01" className={FIELD_CLASS} />
              {errors.basePrice && <p className="mt-1 text-xs text-rose-600 dark:text-rose-400">{typeof errors.basePrice.message === "string" ? errors.basePrice.message : null}</p>}
            </div>}
            <div>
              <label htmlFor="product-categoryId" className={LABEL_CLASS}>{t('productForm.category')}</label>
              <select
                id="product-categoryId"
                {...register('categoryId', {
                  onChange: (event) => {
                    if (event.target.value !== selectedCategoryId) setValue('typeSlugs', [], { shouldDirty: true, shouldValidate: true });
                  },
                })}
                className={FIELD_CLASS}
              >
                {!(contentOnly && initialData?.categoryId) && <option value="">{t('productForm.selectCategory')}</option>}
                {categories.map((category) => <option key={category.id} value={category.id}>{isRealCategorySlug(category.slug) ? t(`productForm.categories.${category.slug}`) : category.name}</option>)}
              </select>
              {errors.categoryId && <p className="mt-1 text-xs text-rose-600 dark:text-rose-400">{typeof errors.categoryId.message === "string" ? errors.categoryId.message : t('productForm.categoryInvalid')}</p>}
            </div>
          </div>

          <ProductTypeSelector
            categorySlug={selectedCategory?.slug}
            value={typeSlugs}
            onChange={(next) => setValue('typeSlugs', next, { shouldDirty: true, shouldValidate: true })}
          />

          <div>
            <label htmlFor="product-tags" className={LABEL_CLASS}>{t('productForm.tags')}</label>
            <Input id="product-tags" {...register('tags')} placeholder={t('productForm.tagsPlaceholder')} className={FIELD_CLASS} />
            {tags.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {tags.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => setValue('tags', tags.filter((item) => item !== tag).join(', '), { shouldDirty: true })}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-primary/[0.07] px-2.5 py-1 text-xs font-medium text-primary transition-[background-color,scale] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-primary/[0.13] active:scale-[0.95] motion-reduce:active:scale-100 dark:bg-secondary dark:text-foreground"
                    title={t('productForm.removeTag', { tag })}
                  >
                    <span>{tag}</span>
                    <TrashBinTrashIcon size={11} aria-hidden="true" />
                  </button>
                ))}
              </div>
            )}
            <p className="mt-1.5 text-xs text-muted-foreground">{t('productForm.tagsHint')}</p>
          </div>
        </div>

        {/* Section 2: Media (flat hairline section, zero triple-redundant URL dumps) */}
        <div className="space-y-4 border-t border-[#F1F3F7] pt-5 dark:border-border">
          <div>
            <h3 className="text-sm font-semibold text-foreground">{t('productForm.media')}</h3>
            <p className="mt-0.5 text-xs text-muted-foreground">{t('productForm.coverRequired')}</p>
          </div>

          <div className="space-y-2.5">
            <ProductMediaUploader
              shape="photo"
              vendorId={vendorId}
              productId={initialData?.id}
              value={coverUrl}
              onUploaded={(media) => setValue('coverUrl', media.url, { shouldDirty: true, shouldValidate: true })}
              onError={(message) => setServerError(message || null)}
            />
            {showCoverUrlInput || errors.coverUrl ? (
              <Input
                {...register('coverUrl')}
                placeholder={t('productForm.imageUrlPlaceholder')}
                className={FIELD_CLASS}
              />
            ) : (
              <button
                type="button"
                onClick={() => setShowCoverUrlInput(true)}
                className="inline-flex cursor-pointer items-center rounded-full px-2.5 py-1 text-xs font-medium text-muted-foreground transition-[background-color,color,scale] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-muted hover:text-primary active:scale-[0.97] motion-reduce:active:scale-100"
              >
                {t('productForm.imageUrlPlaceholder')}
              </button>
            )}
            {errors.coverUrl && <p className="text-xs text-rose-600 dark:text-rose-400">{typeof errors.coverUrl.message === "string" ? errors.coverUrl.message : null}</p>}
          </div>

          <div className="space-y-2.5 pt-1">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-foreground">{t('productForm.gallery')}</span>
              <span className="text-xs tabular-nums text-muted-foreground">{gallery.length}/8 {t('productForm.images')}</span>
            </div>
            {gallery.length < 8 && (
              <ProductMediaUploader
                shape="photo"
                vendorId={vendorId}
                productId={initialData?.id}
                value={null}
                onUploaded={(media) => setValue('gallery', [...gallery, { url: media.url, alt: media.fileName }], { shouldDirty: true })}
                onError={(message) => setServerError(message || null)}
              />
            )}
            {gallery.length > 0 && (
              <div className="grid grid-cols-4 gap-2.5">
                {gallery.map((media, index) => (
                  <div key={media.url} className="group relative overflow-hidden rounded-xl border border-border">
                    <NextImage unoptimized width={800} height={800} src={media.url} alt={media.alt || t('productForm.galleryImageAlt', { count: index + 1 })} className="h-16 w-full object-cover" />
                    {!(contentOnly && initialData?.gallery?.some((saved) => saved.url === media.url && !pendingPhotos.includes(media.url))) && <button
                      type="button"
                      onClick={() => setValue('gallery', gallery.filter((_, itemIndex) => itemIndex !== index), { shouldDirty: true })}
                      className="absolute right-1 top-1 cursor-pointer rounded-full bg-foreground/75 p-1.5 text-background opacity-0 transition-[opacity,background-color,scale] duration-150 hover:bg-foreground hover:text-background active:scale-[0.9] group-hover:opacity-100 motion-reduce:active:scale-100"
                      aria-label={t('productForm.removeGalleryImage', { count: index + 1 })}
                    >
                      <TrashBinTrashIcon size={12} />
                    </button>}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Section 3: Outlet & booking */}
        {!contentOnly && <div className="space-y-4 border-t border-[#F1F3F7] pt-5 dark:border-border">
          <div className={bookingSupported ? 'grid gap-4 sm:grid-cols-2 sm:items-end' : 'space-y-4'}>
            <div>
              <label htmlFor="product-outletId" className={LABEL_CLASS}>{t('productForm.outletRequired')}</label>
              {initialData?.id ? (
                <div className="flex min-h-10 flex-col justify-center rounded-xl border border-border/70 bg-muted/35 px-3.5 py-2 text-sm text-foreground">
                  <span className="font-medium">{outlets.filter((outlet) => outletPrices ? outletPrices.some(({ id }) => id === outlet.id) : outlet.id === initialData.outletId).map((outlet) => outlet.name).join(', ') || t('productForm.loadingOutlet')}</span>
                  <span className="text-[11px] text-muted-foreground">{t('productForm.outletLocked')}</span>
                </div>
              ) : (
                <>
                  <select id="product-outletId" {...register('outletId')} className={FIELD_CLASS}>
                    <option value="">{t('productForm.selectOutlet')}</option>
                    {outlets.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
                  </select>
                  {errors.outletId && <p className="mt-1 text-xs text-rose-600 dark:text-rose-400">{typeof errors.outletId.message === "string" ? errors.outletId.message : null}</p>}
                </>
              )}
            </div>
            {bookingSupported && (
              <label className="flex h-10 cursor-pointer items-center gap-2.5 rounded-xl border border-input bg-card px-3.5 text-sm font-medium text-foreground transition-colors hover:border-foreground/25 dark:border-border dark:bg-background">
                <input type="checkbox" {...register('requiresBooking')} className="size-4 rounded border-border accent-primary" />
                <span>{t('productForm.requiresBooking')}</span>
              </label>
            )}
          </div>

          {effectiveRequiresBooking && (
            <div className="space-y-3 rounded-xl border border-border bg-muted/60 p-4 dark:bg-secondary/40">
              <div>
                <p className="text-sm font-semibold text-foreground">{t('productForm.ticketAdmission')}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">{t('productForm.ticketAdmissionHint')}</p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block">
                  <span className={LABEL_CLASS}>{t('productForm.entryPolicy')}</span>
                  <select {...register('ticketEntryPolicy')} className={FIELD_CLASS}>
                    <option value="single_entry">{t('productForm.singleEntry')}</option>
                    <option value="group_entry">{t('productForm.groupEntry')}</option>
                    <option value="multi_entry">{t('productForm.multiEntry')}</option>
                  </select>
                </label>
                {ticketEntryPolicy !== 'single_entry' && (
                  <label className="block">
                    <span className={LABEL_CLASS}>{ticketEntryPolicy === 'group_entry' ? t('productForm.entriesIncluded') : t('productForm.visitsIncluded')}</span>
                    <Input {...register('ticketEntryLimit', { valueAsNumber: true })} className={FIELD_CLASS} type="number" min="2" max="1000" step="1" />
                  </label>
                )}
                {ticketEntryPolicy === 'multi_entry' && (
                  <label className="block sm:col-span-2">
                    <span className={LABEL_CLASS}>{t('productForm.passValidityDays')}</span>
                    <Input {...register('ticketValidityDays', { valueAsNumber: true })} className={FIELD_CLASS} type="number" min="1" max="365" step="1" />
                    <span className="mt-1 block text-xs text-muted-foreground">{t('productForm.validityHint')}</span>
                  </label>
                )}
              </div>
              {ticketEntryPolicy === 'single_entry' && <p className="text-xs text-muted-foreground">{t('productForm.singleEntryHint')}</p>}
              {ticketEntryPolicy === 'group_entry' && <p className="text-xs text-muted-foreground">{t('productForm.groupEntryHint')}</p>}
              {ticketEntryPolicy === 'multi_entry' && <p className="text-xs text-muted-foreground">{t('productForm.multiEntryHint')}</p>}
            </div>
          )}
        </div>}

        {/* Section 4: Availability (flat hairline section, zero nested card box) */}
        {!contentOnly && <div className="space-y-4 border-t border-[#F1F3F7] pt-5 dark:border-border">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-sm font-semibold text-foreground">{t('productForm.availability')}</h3>
            <span className="rounded-full bg-muted px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground">
              {productType in PRODUCT_TYPE_LABEL_KEYS
                ? t(PRODUCT_TYPE_LABEL_KEYS[productType as keyof typeof PRODUCT_TYPE_LABEL_KEYS])
                : productType}
            </span>
          </div>

          {showStockFields && (
            initialData?.id && initialData.inventorySetupSingleEntry === false ? (
              <p className="rounded-xl bg-amber-50/90 px-3.5 py-2.5 text-xs leading-5 text-amber-900 dark:bg-amber-500/10 dark:text-amber-200" role="status">
                {t('productForm.variantStockHint')}
              </p>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2">
                {initialData?.id && initialData.inventoryConfigured === false && (
                  <p className="rounded-xl bg-amber-50/90 px-3.5 py-2.5 text-xs leading-5 text-amber-900 sm:col-span-2 dark:bg-amber-500/10 dark:text-amber-200" role="status">
                    {t('productForm.stockSetupHint')}
                  </p>
                )}
                <div>
                  <label htmlFor="product-availableStock" className={LABEL_CLASS}>{t('productForm.initialStock')}</label>
                  <Input
                    id="product-availableStock"
                    {...register('availableStock', { setValueAs: (value) => value === '' ? undefined : Number(value) })}
                    type="number"
                    min="0"
                    step="1"
                    placeholder={initialData?.id && initialData.inventoryConfigured === false ? t('productForm.stockQuantityPlaceholder') : '0'}
                    className={FIELD_CLASS}
                  />
                  {errors.availableStock && <p className="mt-1 text-xs text-rose-600 dark:text-rose-400">{typeof errors.availableStock.message === "string" ? errors.availableStock.message : null}</p>}
                </div>
                <div>
                  <label htmlFor="product-lowStockThreshold" className={LABEL_CLASS}>{t('productForm.lowStockAlert')}</label>
                  <Input
                    id="product-lowStockThreshold"
                    {...register('lowStockThreshold', { setValueAs: (value) => value === '' ? undefined : Number(value) })}
                    type="number"
                    min="0"
                    step="1"
                    placeholder="5"
                    className={FIELD_CLASS}
                  />
                  {errors.lowStockThreshold && <p className="mt-1 text-xs text-rose-600 dark:text-rose-400">{typeof errors.lowStockThreshold.message === "string" ? errors.lowStockThreshold.message : null}</p>}
                </div>
              </div>
            )
          )}

          {showCapacityField && (
            <div>
              <label htmlFor="product-defaultCapacity" className={LABEL_CLASS}>{t(isRoom ? 'productForm.roomCount' : 'productForm.defaultCapacity')}</label>
              <Input
                id="product-defaultCapacity"
                {...register('defaultCapacity', { setValueAs: (value) => value === '' ? undefined : Number(value) })}
                type="number"
                min="1"
                step="1"
                placeholder={t('productForm.capacityPlaceholder')}
                className={FIELD_CLASS}
              />
              {errors.defaultCapacity && <p className="mt-1 text-xs text-rose-600 dark:text-rose-400">{typeof errors.defaultCapacity.message === "string" ? errors.defaultCapacity.message : null}</p>}
              <p className="mt-1.5 text-xs text-muted-foreground">{t(isRoom ? 'productForm.roomCountHint' : 'productForm.capacityHint')}</p>
            </div>
          )}

          {productType === 'digital' && (
            <div className="space-y-2.5">
              <label className={LABEL_CLASS}>{t('productForm.downloadUrl')}</label>
              <ProductMediaUploader
                vendorId={vendorId}
                productId={initialData?.id}
                kind="digital"
                value={watch('digitalAssetUrl')}
                onUploaded={(media) => {
                  setValue('digitalAssetUrl', media.url, { shouldDirty: true, shouldValidate: true });
                  setValue('digitalAssetName', media.fileName, { shouldDirty: true });
                  setValue('digitalAssetType', media.fileType, { shouldDirty: true });
                  setValue('digitalAssetSize', media.fileSize, { shouldDirty: true });
                }}
                onError={(message) => setServerError(message || null)}
              />
              <Input {...register('digitalAssetUrl')} placeholder={t('productForm.downloadUrlPlaceholder')} className={FIELD_CLASS} />
              {errors.digitalAssetUrl && <p className="text-xs text-rose-600 dark:text-rose-400">{typeof errors.digitalAssetUrl.message === "string" ? errors.digitalAssetUrl.message : null}</p>}
              <p className="text-xs text-muted-foreground">{t('productForm.digitalAssetHint')}</p>
            </div>
          )}
        </div>}
      </div>

      {waitsForReview && (
        <p className="shrink-0 bg-amber-50/90 px-6 py-2.5 text-xs leading-5 text-amber-900 dark:bg-amber-500/10 dark:text-amber-200" role="status">
          {t('productForm.updateReviewNotice')}
        </p>
      )}

      {/* Pinned Drawer Footer */}
      <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2.5 border-t border-[#F1F3F7] bg-card px-6 py-4 dark:border-border">
        {onClose && (
          <Button type="button" variant="ghost" onClick={onClose} className="h-9 rounded-full px-4 text-xs font-semibold text-muted-foreground hover:text-foreground">
            {tCommon('actions.cancel')}
          </Button>
        )}
        {canSaveDraft && <Button type="button" variant="outline" disabled={isSubmitting} onClick={() => submitForm('draft')} className="h-9 rounded-full border-border px-4 text-xs font-semibold">
          {isSubmitting && submitIntent === 'draft' ? t('productForm.savingDraft') : t('productForm.saveDraft')}
        </Button>}
        <Button type="button" disabled={isSubmitting || hasNoChanges} onClick={() => submitForm('review')} className="h-9 rounded-full px-5 text-xs font-semibold">
          {isSubmitting && submitIntent === 'review' ? t('productForm.submitting') : <><CheckIcon size={14} aria-hidden="true" /> {t('productForm.submitReview')}</>}
        </Button>
      </footer>
    </form>
  );
}
