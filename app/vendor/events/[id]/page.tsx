'use client';

import NextImage from "next/image";

import { use, useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useTranslation } from 'react-i18next';
import { AddCircleIcon } from '@solar-icons/react/linear/add-circle';
import { ArrowLeftIcon } from '@solar-icons/react/linear/arrow-left';
import { CalendarIcon } from '@solar-icons/react/linear/calendar';
import { CheckIcon } from '@solar-icons/react/linear/check';
import { ClockCircleIcon } from '@solar-icons/react/linear/clock-circle';
import { GalleryAddIcon } from '@solar-icons/react/linear/gallery-add';
import { MagnifierIcon } from '@solar-icons/react/linear/magnifier';
import { MapPointIcon } from '@solar-icons/react/linear/map-point';
import { RefreshIcon } from '@solar-icons/react/linear/refresh';
import { TrashBinTrashIcon } from '@solar-icons/react/linear/trash-bin-trash';
import { useAuth } from '@/hooks/use-auth';
import { useVendorReadOnly } from '@/hooks/use-vendor-read-only';
import { useDebounce } from '@/hooks/use-debounce';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { StatusBadge } from '@/components/shared/status-badge';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { useActionFeedback } from '@/components/providers/action-feedback';
import { useAppDialog } from '@/components/providers/app-dialog';
import { UnderlineTabs } from '@/components/vendor/vendor-primitives';
import { formatDate, formatDateTime, formatMYR } from '@/lib/i18n/format';
import { DEFAULT_LOCALE, isAppLocale } from '@/lib/i18n/locale';
import { formatEventDateRange, formatEventHours } from '@/lib/promotion-campaigns/locations';
import { acceptsApplications, malaysiaToday } from '@/lib/promotion-campaigns/applications';
import type { PromotionCampaignPublic } from '@/lib/promotion-campaigns/types';
import { ImageUploadError, uploadVendorEventPoster } from '@/lib/media/prepare-image-upload';
import { EventListingsManager, type RegistrationListing } from './event-listings-manager';
import { PickupSlotsManager, type PickupSlot } from './pickup-slots-manager';
import { EventStaffManager } from './event-staff-manager';
import { requestErrorMessage } from '@/lib/request-error-message';

type ItemKind = 'product' | 'service';
type WorkbenchTab = 'menu' | 'pickup' | 'staff';

interface ProductPick {
  key: string;
  kind: 'existing' | 'new';
  productId: string | null;
  name: string;
  /** Event price for this location; NaN while the input is empty. */
  price: number;
  imageUrl: string | null;
  itemKind: ItemKind;
  /** How many the vendor brings per day; NaN while the input is empty. */
  dailyQuantity: number;
}

interface Registration {
  id: string;
  campaignId: string;
  locationId: string;
  stallNumber: string;
  requestedStallNumber?: string | null;
  stallDescription: string;
  stallPosterUrl: string;
  status: 'pending' | 'approved' | 'rejected' | 'changes_requested' | 'withdrawn' | 'removed';
  closedReason?: string | null;
  rejectionReason: string | null;
  changesRequestedReason: string | null;
  /** Removed because the shop was suspended: it may apply here again. */
  releasedBySuspension?: boolean;
  products: RegistrationListing[];
  pickupSlots: PickupSlot[];
}

interface ProductSearchResult {
  id: string;
  name: string;
  base_price: number;
  cover_url: string | null;
}

interface RegistrationDraft {
  savedAt: string;
  form: { stallNumber: string; stallDescription: string; stallPosterUrl: string | null };
  picks: ProductPick[];
  newProductName: string;
  newProductPrice: string;
  newProductImage: string | null;
}

/** JSON turns empty (NaN) inputs into null, and older drafts lack type and daily quantity. */
function normalizePick(pick: ProductPick): ProductPick {
  return {
    ...pick,
    price: pick.price ?? Number.NaN,
    itemKind: pick.itemKind ?? 'product',
    dailyQuantity: pick.dailyQuantity ?? Number.NaN,
  };
}

const isWholeQuantity = (value: number) => Number.isInteger(value) && value >= 1 && value <= 10000;

function eventDraftStorageKey(vendorId: string, campaignId: string, locationId: string) {
  return `vendor-event-registration-draft:${vendorId}:${campaignId}:${locationId}`;
}

const EMPTY_FORM = { stallNumber: '', stallDescription: '', stallPosterUrl: '' as string | null };

const FORM_INPUT_CLASS =
  'h-10 rounded-lg border-[#D1D5DB] bg-card text-sm text-foreground shadow-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/20 dark:border-border dark:bg-card';

type Phase = 'upcoming' | 'live' | 'ended';
const PHASE_BADGE: Record<Phase, string> = {
  live: 'bg-emerald-500/12 text-emerald-700 dark:bg-emerald-500/18 dark:text-emerald-300',
  upcoming: 'bg-primary/10 text-primary dark:bg-primary/20 dark:text-primary-foreground',
  ended: 'bg-foreground/[0.06] text-muted-foreground dark:bg-white/[0.08]',
};
const WORKBENCH_PHASE_BADGE: Record<Phase, string> = {
  live: 'bg-emerald-500/10 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300',
  upcoming: 'bg-primary/10 text-primary dark:bg-primary/20 dark:text-primary-foreground',
  ended: 'bg-foreground/[0.06] text-muted-foreground dark:bg-white/[0.08]',
};
const phaseOf = (startsOn: string, endsOn: string, today: string): Phase =>
  today < startsOn ? 'upcoming' : today > endsOn ? 'ended' : 'live';

/** Default selection priority: joined & live -> joined & upcoming -> any joined -> first open -> first not ended -> first stop. */
function pickDefaultLocationId(
  locations: PromotionCampaignPublic['locations'],
  regs: Registration[],
  today: string,
  now: number,
): string | null {
  if (locations.length === 0) return null;
  const regByLoc = new Map(regs.map((entry) => [entry.locationId, entry]));
  const isActiveJoined = (locId: string) => {
    const status = regByLoc.get(locId)?.status;
    return status === 'approved' || status === 'pending';
  };

  const joinedLive = locations.find(
    (loc) => isActiveJoined(loc.id) && phaseOf(loc.startsOn, loc.endsOn, today) === 'live',
  );
  if (joinedLive) return joinedLive.id;

  const joinedUpcoming = locations.find(
    (loc) => isActiveJoined(loc.id) && phaseOf(loc.startsOn, loc.endsOn, today) === 'upcoming',
  );
  if (joinedUpcoming) return joinedUpcoming.id;

  const anyJoined = locations.find((loc) => isActiveJoined(loc.id));
  if (anyJoined) return anyJoined.id;

  const firstOpen = locations.find((loc) => acceptsApplications(loc, now));
  if (firstOpen) return firstOpen.id;

  return (locations.find((loc) => loc.endsOn >= today) ?? locations[0]).id;
}

export default function VendorEventDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { t, i18n } = useTranslation('vendor');
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setClock(Date.now()), 60000);
    return () => clearInterval(timer);
  }, []);
  const locale = isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE;
  const { user, isEventVendor } = useAuth();
  const readOnly = useVendorReadOnly();
  const { showFeedback } = useActionFeedback();
  const { prompt } = useAppDialog();
  const vendorId = user?.activeVendorId;
  // Event staff links are owner-only (the API rejects outlet managers).
  const isVendorOwner = user?.roles.some((role) => role === 'vendor_owner' || role === 'event_vendor') ?? false;

  const [campaign, setCampaign] = useState<PromotionCampaignPublic | null>(null);
  const [registrations, setRegistrations] = useState<Registration[]>([]);
  const [releasedLocationIds, setReleasedLocationIds] = useState<string[]>([]);
  const [chosenLocationId, setChosenLocationId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<WorkbenchTab>('menu');
  const workbenchRef = useRef<HTMLDivElement>(null);

  const today = malaysiaToday(clock);
  const hasMultipleLocations = (campaign?.locations.length ?? 0) > 1;
  const selectedLocation = campaign?.locations.find((location) => location.id === chosenLocationId)
    ?? campaign?.locations[0]
    ?? null;
  const selectedLocationId = selectedLocation?.id ?? null;
  const registration = registrations.find((entry) => entry.locationId === selectedLocationId) ?? null;

  const canResubmit = !readOnly && registration?.status === 'changes_requested'
    && Boolean(selectedLocation?.intake?.approvalsCloseAt && Date.parse(selectedLocation.intake.approvalsCloseAt) > clock);
  const selectedLocationCanAcceptApplications = Boolean(selectedLocation && acceptsApplications(selectedLocation, clock));
  const canSubmitRegistration = selectedLocationCanAcceptApplications || canResubmit;

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [descriptionExpanded, setDescriptionExpanded] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [picks, setPicks] = useState<ProductPick[]>([]);
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<ProductSearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [productDropdownOpen, setProductDropdownOpen] = useState(false);
  const [newProductName, setNewProductName] = useState('');
  const [newProductPrice, setNewProductPrice] = useState('');
  const [newProductImage, setNewProductImage] = useState<string | null>(null);
  const [draftBanner, setDraftBanner] = useState<{ savedAt: string } | null>(null);
  const draftSaveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async () => {
    if (!vendorId) return;
    setLoading(true);
    setError(null);
    try {
      const [campaignsResponse, registrationsResponse] = await Promise.all([
        fetch('/api/customer/promotion-campaigns', { cache: 'no-store' }),
        fetch(`/api/vendors/${vendorId}/campaign-registrations`, { cache: 'no-store' }),
      ]);
      const campaignsBody = await campaignsResponse.json() as { data?: { campaigns?: PromotionCampaignPublic[] }; error?: { message?: string } };
      if (!campaignsResponse.ok || !campaignsBody.data) throw new Error(campaignsBody.error?.message ?? t('ui.events.loadError'));
      const registrationsBody = await registrationsResponse.json() as { data?: { registrations?: Registration[]; pausedCampaigns?: PromotionCampaignPublic[] } };
      const pausedCampaigns = registrationsResponse.ok ? registrationsBody.data?.pausedCampaigns ?? [] : [];
      const found = [...(campaignsBody.data.campaigns ?? []), ...pausedCampaigns].find((c) => c.id === id) ?? null;
      setCampaign(found);

      const own = registrationsResponse.ok
        ? (registrationsBody.data?.registrations ?? []).filter((r) => r.campaignId === id)
        : [];
      // A stall removed by a suspension is history: the shop can apply to that location again.
      const scopedRegistrations = own.filter((r) => !r.releasedBySuspension);
      setRegistrations(scopedRegistrations);
      setReleasedLocationIds(own.filter((r) => r.releasedBySuspension).map((r) => r.locationId));

      if (found) {
        const now = Date.now();
        const currentDay = malaysiaToday(now);
        setChosenLocationId((prev) => {
          if (prev && found.locations.some((loc) => loc.id === prev)) return prev;
          return pickDefaultLocationId(found.locations, scopedRegistrations, currentDay, now);
        });
      }
    } catch (err) {
      setError(requestErrorMessage(err, t('ui.events.loadError')));
    } finally {
      setLoading(false);
    }
  }, [vendorId, id, t]);

  useEffect(() => { (async () => { await load(); })(); }, [load]);

  // Pickups still to hand over at this event; feeds the Reservations shortcut.
  const hasApprovedRegistration = registrations.some((entry) => entry.status === 'approved');
  const [toCollectCount, setToCollectCount] = useState<number | null>(null);
  useEffect(() => {
    if (!vendorId || !hasApprovedRegistration) return;
    let active = true;
    void fetch(`/api/vendors/${vendorId}/event-orders?campaignId=${encodeURIComponent(id)}`, { cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) return;
        const body = await response.json() as { data?: { items?: Array<{ status: string }> } };
        if (active) setToCollectCount((body.data?.items ?? []).filter((item) => item.status !== 'fulfilled').length);
      })
      .catch(() => {});
    return () => { active = false; };
  }, [vendorId, id, hasApprovedRegistration]);

  useEffect(() => {
    if (!vendorId || !selectedLocationId) return;
    const key = eventDraftStorageKey(vendorId, id, selectedLocationId);
    const frame = window.requestAnimationFrame(() => {
      const raw = window.localStorage.getItem(key);
      try {
        const parsed: RegistrationDraft | null = raw ? JSON.parse(raw) : null;
        setDraftBanner(parsed?.savedAt ? { savedAt: parsed.savedAt } : null);
      } catch {
        window.localStorage.removeItem(key);
        setDraftBanner(null);
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [vendorId, id, selectedLocationId]);

  useEffect(() => {
    if (!vendorId || !editing || !selectedLocationId) return;
    if (draftSaveTimeoutRef.current) clearTimeout(draftSaveTimeoutRef.current);
    draftSaveTimeoutRef.current = setTimeout(() => {
      const draft: RegistrationDraft = { savedAt: new Date().toISOString(), form, picks, newProductName, newProductPrice, newProductImage };
      window.localStorage.setItem(eventDraftStorageKey(vendorId, id, selectedLocationId), JSON.stringify(draft));
    }, 600);
    return () => { if (draftSaveTimeoutRef.current) clearTimeout(draftSaveTimeoutRef.current); };
  }, [vendorId, id, selectedLocationId, editing, form, picks, newProductName, newProductPrice, newProductImage]);

  function resumeDraft() {
    if (!vendorId || !selectedLocationId) return;
    const raw = window.localStorage.getItem(eventDraftStorageKey(vendorId, id, selectedLocationId));
    setDraftBanner(null);
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw) as RegistrationDraft;
      setForm(parsed.form ?? EMPTY_FORM);
      setPicks((parsed.picks ?? []).map(normalizePick));
      setNewProductName(parsed.newProductName ?? '');
      setNewProductPrice(parsed.newProductPrice ?? '');
      setNewProductImage(parsed.newProductImage ?? null);
      setEditing(true);
    } catch {
      window.localStorage.removeItem(eventDraftStorageKey(vendorId, id, selectedLocationId));
    }
  }

  function clearDraft() {
    if (vendorId && selectedLocationId) window.localStorage.removeItem(eventDraftStorageKey(vendorId, id, selectedLocationId));
  }

  function discardDraft() {
    clearDraft();
    setDraftBanner(null);
  }

  function selectLocation(locationId: string) {
    if (locationId !== selectedLocationId) {
      setChosenLocationId(locationId);
      setActiveTab('menu');
      setEditing(false);
    }
    if (typeof window !== 'undefined' && window.innerWidth < 1024) {
      requestAnimationFrame(() => {
        workbenchRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    }
  }

  const focusFormHeading = useCallback((heading: HTMLHeadingElement | null) => heading?.focus(), []);

  function startForm(existing?: Registration) {
    if (existing) {
      setForm({ stallNumber: existing.requestedStallNumber ?? '', stallDescription: existing.stallDescription, stallPosterUrl: existing.stallPosterUrl });
      setPicks(existing.products.map((product) => ({
        key: product.id,
        kind: product.productId ? 'existing' : 'new',
        productId: product.productId,
        name: product.name,
        price: product.price,
        imageUrl: product.imageUrl,
        itemKind: product.itemKind,
        dailyQuantity: product.dailyQuantity,
      })));
    } else {
      setForm(EMPTY_FORM);
      setPicks([]);
    }
    setNewProductName('');
    setNewProductPrice('');
    setNewProductImage(null);
    setEditing(true);
  }

  function uploadErrorMessage(err: unknown): string {
    if (err instanceof ImageUploadError) {
      if (err.code === 'invalid_type') return t('ui.eventPromotions.uploadInvalidType');
      if (err.code === 'too_large') return t('ui.eventPromotions.uploadTooLarge');
      if (err.code === 'timeout') return t('ui.eventPromotions.uploadTimeout');
      return err.message || t('ui.events.uploadError');
    }
    return err instanceof Error && err.message ? err.message : t('ui.events.uploadError');
  }

  async function handlePosterChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !vendorId || uploading) return;
    setUploading(true);
    try {
      const result = await uploadVendorEventPoster(vendorId, file);
      setForm((prev) => ({ ...prev, stallPosterUrl: result.url }));
    } catch (err) {
      showFeedback('error', uploadErrorMessage(err));
    } finally {
      setUploading(false);
    }
  }

  async function handleNewProductImageChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !vendorId || uploading) return;
    setUploading(true);
    try {
      const result = await uploadVendorEventPoster(vendorId, file);
      setNewProductImage(result.url);
    } catch (err) {
      showFeedback('error', uploadErrorMessage(err));
    } finally {
      setUploading(false);
    }
  }

  const debouncedSearchQuery = useDebounce(searchQuery, 300);

  const loadProductOptions = useCallback(async (query: string) => {
    if (!vendorId) return;
    setSearching(true);
    try {
      const params = new URLSearchParams({ pageSize: '20', sort: 'name', status: 'active', review_status: 'approved' });
      if (query.trim()) params.set('q', query.trim());
      const response = await fetch(`/api/vendors/${vendorId}/products?${params.toString()}`, { cache: 'no-store' });
      const body = await response.json() as { data?: { items?: ProductSearchResult[] } };
      setSearchResults(response.ok ? body.data?.items ?? [] : []);
    } finally {
      setSearching(false);
    }
  }, [vendorId]);

  useEffect(() => {
    if (!productDropdownOpen) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadProductOptions(debouncedSearchQuery);
  }, [productDropdownOpen, debouncedSearchQuery, loadProductOptions]);

  function addExistingProduct(product: ProductSearchResult) {
    if (picks.some((pick) => pick.productId === product.id)) return;
    setPicks((prev) => [...prev, { key: `existing-${product.id}`, kind: 'existing', productId: product.id, name: product.name, price: Number(product.base_price), imageUrl: product.cover_url, itemKind: 'product', dailyQuantity: Number.NaN }]);
  }

  function addNewProduct() {
    const price = Number(newProductPrice);
    if (!newProductName.trim()) {
      showFeedback('error', t('ui.events.productNameRequired'));
      return;
    }
    if (!newProductPrice.trim() || !Number.isFinite(price) || price < 0 || price > 999999.99) {
      showFeedback('error', t('ui.events.productPriceInvalid'));
      return;
    }
    setPicks((prev) => [...prev, { key: `new-${Date.now()}`, kind: 'new', productId: null, name: newProductName.trim(), price, imageUrl: newProductImage, itemKind: 'product', dailyQuantity: Number.NaN }]);
    setNewProductName('');
    setNewProductPrice('');
    setNewProductImage(null);
  }

  function removePick(key: string) {
    setPicks((prev) => prev.filter((pick) => pick.key !== key));
  }

  function updatePick(key: string, patch: Partial<ProductPick>) {
    setPicks((prev) => prev.map((pick) => (pick.key === key ? { ...pick, ...patch } : pick)));
  }

  async function withdraw(registrationId: string) {
    if (!vendorId) return;
    const reason = await prompt(t('ui.events.withdraw.prompt'));
    if (reason === null) return;
    if (reason.trim().length < 5) {
      showFeedback('error', t('ui.events.withdraw.reasonRequired'));
      return;
    }
    setWithdrawing(true);
    try {
      const response = await fetch(`/api/vendors/${vendorId}/campaign-registrations/${registrationId}/withdraw`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: reason.trim() }),
      });
      const body = await response.json().catch(() => ({})) as { error?: { message?: string } };
      if (!response.ok) throw new Error(body.error?.message ?? t('ui.events.withdraw.error'));
      showFeedback('success', t('ui.events.withdraw.done'));
      await load();
    } catch (err) {
      showFeedback('error', requestErrorMessage(err, t('ui.events.withdraw.error')));
    } finally {
      setWithdrawing(false);
    }
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!vendorId || !selectedLocationId || submitting) return;
    if (!form.stallPosterUrl) {
      showFeedback('error', t('ui.events.posterRequired'));
      return;
    }
    if (picks.length === 0) {
      showFeedback('error', t('ui.events.productsRequired'));
      return;
    }
    if (picks.some((pick) => !Number.isFinite(pick.price) || pick.price < 0 || !isWholeQuantity(pick.dailyQuantity))) {
      showFeedback('error', t('ui.events.listing.incomplete'));
      return;
    }
    setSubmitting(true);
    try {
      const products = picks.map((pick) => {
        const listing = { price: Math.round(pick.price * 100) / 100, dailyQuantity: pick.dailyQuantity, itemKind: pick.itemKind };
        return pick.kind === 'existing'
          ? { kind: 'existing' as const, productId: pick.productId!, ...listing }
          : { kind: 'new' as const, name: pick.name, imageUrl: pick.imageUrl, ...listing };
      });
      const payload = {
        stallNumber: form.stallNumber.trim(),
        stallDescription: form.stallDescription.trim(),
        stallPosterUrl: form.stallPosterUrl,
        products,
      };
      const response = registration
        ? await fetch(`/api/vendors/${vendorId}/campaign-registrations/${registration.id}`, {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
        })
        : await fetch(`/api/vendors/${vendorId}/campaign-registrations`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...payload, locationId: selectedLocationId }),
        });
      const body = await response.json() as { error?: { code?: string; message?: string } };
      if (!response.ok) throw new Error(body.error?.code === 'PRODUCT_NOT_ON_SALE' ? t('ui.events.productNotOnSale') : body.error?.message ?? t('ui.events.submitError'));
      showFeedback('success', registration ? t('ui.events.resubmitSuccess') : t('ui.events.submitSuccess'));
      clearDraft();
      setEditing(false);
      await load();
    } catch (err) {
      showFeedback('error', requestErrorMessage(err, t('ui.events.submitError')));
    } finally {
      setSubmitting(false);
    }
  }

  if (!vendorId) {
    return <div className="p-8 text-sm text-muted-foreground">{t('ui.events.noVendor')}</div>;
  }

  const stallEnded = Boolean(selectedLocation && selectedLocation.endsOn < today);
  const selectedPhase = selectedLocation ? phaseOf(selectedLocation.startsOn, selectedLocation.endsOn, today) : 'upcoming';
  const selectedIntake = selectedLocation?.intake;
  const selectedSchedule = [
    { key: 'applicationDeadline', value: selectedIntake?.applicationsCloseAt },
    { key: 'approvalDeadline', value: selectedIntake?.approvalsCloseAt },
    { key: 'setupStarts', value: selectedIntake?.setupStartsAt },
  ].filter(({ value }) => value);
  const showSelectedSchedule = selectedSchedule.length > 0 && registration?.status !== 'approved' && !stallEnded;
  const showDraft = Boolean(!readOnly && draftBanner && !editing && !registration);
  const showApply = Boolean(!readOnly && !registration && selectedLocationCanAcceptApplications && !editing && !showDraft);
  const noConfirmedSpaces = selectedIntake?.remainingStalls === 0 && !registration && !stallEnded;
  const isJoinedActive = Boolean(
    registration && !stallEnded && (registration.status === 'pending' || registration.status === 'approved'),
  );

  function renderDangerZone(registrationId: string) {
    return (
      <div className="border-t border-border/75 pt-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 space-y-0.5">
            <h4 className="text-sm font-semibold text-foreground">
              {t('ui.events.withdraw.dangerZoneTitle')}
            </h4>
            <p className="text-xs text-muted-foreground">
              {t('ui.events.withdraw.dangerZoneDescription')}
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={withdrawing}
            onClick={() => void withdraw(registrationId)}
            className="h-9 shrink-0 rounded-full px-3.5 text-xs font-semibold text-destructive hover:bg-destructive/10 hover:text-destructive"
          >
            {t('ui.events.withdraw.action')}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full space-y-7 pb-8">
      <nav aria-label={t('ui.events.backToEvents')} className="flex items-center gap-2 text-sm">
        <Link
          href="/vendor/events"
          className="group inline-flex shrink-0 items-center gap-1.5 rounded-md font-medium text-muted-foreground outline-none transition-colors duration-150 hover:text-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/35"
        >
          <ArrowLeftIcon size={15} className="vp-ico-arrow-l" aria-hidden="true" />
          <span>{t('ui.events.title')}</span>
        </Link>
        {campaign && (
          <>
            <span className="text-muted-foreground/50" aria-hidden="true">/</span>
            <span className="min-w-0 truncate font-semibold text-foreground">{campaign.title}</span>
          </>
        )}
      </nav>

      {loading ? (
        <div role="status" aria-live="polite" aria-label={t('ui.events.loading')} className="space-y-4 animate-pulse">
          <div className="h-56 rounded-[20px] bg-[var(--vp-surface-tint,rgba(15,27,76,0.026))] dark:bg-white/[0.032]" />
          <div className="grid gap-5 lg:grid-cols-[330px_minmax(0,1fr)]">
            <div className="h-80 rounded-[20px] bg-[var(--vp-surface-tint,rgba(15,27,76,0.026))] dark:bg-white/[0.032]" />
            <div className="h-80 rounded-[20px] bg-[var(--vp-surface-tint,rgba(15,27,76,0.026))] dark:bg-white/[0.032]" />
          </div>
        </div>
      ) : error || !campaign ? (
        <p role="alert" className="rounded-2xl bg-destructive/8 p-3.5 text-sm text-destructive">
          {error ?? t('ui.events.notFound')}
        </p>
      ) : (
        <>
          {(() => {
            const startsOn = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kuala_Lumpur' }).format(new Date(campaign.startsAt));
            const endsOn = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kuala_Lumpur' }).format(new Date(campaign.endsAt));
            const phase = phaseOf(startsOn, endsOn, today);
            const joinedCount = campaign.locations.filter((location) => registrations.some((entry) => entry.locationId === location.id && entry.status === 'approved')).length;
            const bodyCopy = campaign.description || campaign.summary || '';
            const isLongDescription = bodyCopy.length > 165;
            return (
              <section
                aria-labelledby="event-detail-title"
                className="vp-stage-tint rounded-[22px] p-5 sm:p-6"
              >
                <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:gap-5">
                  <div className="relative size-20 shrink-0 overflow-hidden rounded-2xl bg-primary/10 sm:size-24">
                    {campaign.posterUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={campaign.posterUrl} alt="" className="size-full object-cover" />
                    ) : (
                      <div className="flex size-full items-center justify-center text-primary">
                        <CalendarIcon size={26} aria-hidden="true" />
                      </div>
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h1 id="event-detail-title" className="text-balance text-[1.375rem] font-semibold leading-tight tracking-[-0.028em] text-foreground sm:text-[1.625rem]">
                        {campaign.title}
                      </h1>
                      <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${PHASE_BADGE[phase]}`}>
                        {phase === 'live' && <span className="vp-live-dot" aria-hidden="true" />}
                        <span>{t(`ui.events.phase.${phase}`)}</span>
                      </span>
                      {campaign.isPaused && <StatusBadge status="paused" label={t('ui.status.paused')} />}
                    </div>
                    {campaign.isPaused && <p className="mt-2 text-sm text-foreground">{t('ui.events.pausedNote')}</p>}

                    <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
                      <div className="inline-flex items-center gap-1.5">
                        <CalendarIcon size={14} className="shrink-0 text-primary/75" aria-hidden="true" />
                        <span className="sr-only">{t('ui.events.facts.dates')}</span>
                        <span className="font-medium tabular-nums text-foreground/85">
                          {formatDate(campaign.startsAt, locale, { timeZone: 'Asia/Kuala_Lumpur' })} – {formatDate(campaign.endsAt, locale, { timeZone: 'Asia/Kuala_Lumpur' })}
                        </span>
                      </div>
                      <span aria-hidden="true" className="hidden text-border sm:inline">·</span>
                      <div className="inline-flex items-center gap-1.5">
                        <MapPointIcon size={14} className="shrink-0 text-primary/75" aria-hidden="true" />
                        <span className="sr-only">{t('ui.events.locations.title')}</span>
                        <span className="font-medium text-foreground/85">
                          {t('ui.events.locations.count', { count: campaign.locations.length })}
                        </span>
                      </div>
                      <span aria-hidden="true" className="hidden text-border sm:inline">·</span>
                      <div className="inline-flex items-center gap-1.5">
                        <CheckIcon size={14} className="shrink-0 text-primary/75" aria-hidden="true" />
                        <span className="sr-only">{t('ui.events.facts.yourStalls')}</span>
                        <span className="font-medium tabular-nums text-foreground/85">
                          {t('ui.events.locations.joined', { joined: joinedCount, total: campaign.locations.length })}
                        </span>
                      </div>
                      {hasApprovedRegistration && toCollectCount !== null && toCollectCount > 0 && (
                        <>
                          <span aria-hidden="true" className="hidden text-border sm:inline">·</span>
                          <Link
                            href={`/vendor/event-orders?event=${encodeURIComponent(id)}&eventName=${encodeURIComponent(campaign.title)}`}
                            className="rounded font-semibold tabular-nums text-primary underline-offset-4 outline-none hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/35"
                          >
                            {t('ui.eventOrders.toCollectCount', { count: toCollectCount })}
                          </Link>
                        </>
                      )}
                    </div>

                    {bodyCopy && (
                      <div className="mt-2.5">
                        <p className={`max-w-3xl whitespace-pre-line text-sm leading-relaxed text-muted-foreground ${isLongDescription && !descriptionExpanded ? 'line-clamp-2' : ''}`}>
                          {bodyCopy}
                        </p>
                        {isLongDescription && (
                          <button
                            type="button"
                            aria-expanded={descriptionExpanded}
                            onClick={() => setDescriptionExpanded((value) => !value)}
                            className="mt-1 cursor-pointer rounded text-xs font-semibold text-primary underline-offset-4 outline-none hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/35"
                          >
                            {descriptionExpanded ? t('ui.events.showLess') : t('ui.events.readMore')}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </section>
            );
          })()}

          <section aria-labelledby="event-locations-title" className="space-y-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div>
                <h2 id="event-locations-title" className="text-[1.0625rem] font-semibold leading-6 tracking-[-0.018em] text-foreground">
                  {t('ui.events.locations.title')}
                </h2>
                {hasMultipleLocations && (
                  <p className="mt-0.5 text-xs text-muted-foreground">{t('ui.events.locations.description')}</p>
                )}
              </div>
            </div>

            {campaign.locations.length === 0 ? (
              <p className="rounded-[20px] bg-[var(--vp-surface-tint,rgba(15,27,76,0.026))] px-5 py-8 text-center text-sm text-muted-foreground dark:bg-white/[0.032]">
                {t('ui.events.locations.empty')}
              </p>
            ) : (
              <div className={hasMultipleLocations ? 'grid grid-cols-1 gap-5 lg:grid-cols-[316px_minmax(0,1fr)] lg:items-start' : 'space-y-4'}>
                {hasMultipleLocations && (
                  <div className="vp-stage-tint rounded-[22px] p-2">
                    <ul role="list" className="space-y-0.5">
                      {campaign.locations.map((location) => {
                        const mine = registrations.find((entry) => entry.locationId === location.id);
                        const ended = location.endsOn < today;
                        const applicationsOpen = acceptsApplications(location, clock);
                        const selected = location.id === selectedLocationId;
                        const terminalStatus = mine?.status === 'withdrawn' || mine?.status === 'removed'
                          ? t(`ui.events.registrationStatus.${mine.status}`)
                          : undefined;

                        return (
                          <li key={location.id}>
                            <button
                              type="button"
                              data-vp-no-lift="true"
                              onClick={() => selectLocation(location.id)}
                              disabled={uploading || submitting || withdrawing}
                              aria-current={selected ? 'true' : undefined}
                              aria-label={t('ui.events.locations.selectAria', { name: location.name })}
                              className={`relative flex w-full cursor-pointer flex-col gap-0.5 rounded-xl py-3 pl-4 pr-3.5 text-left outline-none transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/35 disabled:cursor-not-allowed ${
                                selected
                                  ? 'bg-foreground/[0.05] before:absolute before:inset-y-2.5 before:left-1 before:w-[2.5px] before:rounded-full before:bg-primary dark:bg-white/[0.07]'
                                  : 'hover:bg-foreground/[0.025] dark:hover:bg-white/[0.035]'
                              }`}
                            >
                              <div className="flex items-baseline justify-between gap-2.5">
                                <span title={location.name} className={`min-w-0 flex-1 truncate text-sm leading-snug ${selected ? 'font-semibold text-primary dark:text-foreground' : 'font-semibold text-foreground'}`}>
                                  {location.name}
                                </span>
                                <span className="shrink-0">
                                  {mine?.status === 'approved' ? (
                                    <span className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-emerald-700 dark:text-emerald-300">
                                      <span className="size-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
                                      <span>
                                        {mine.stallNumber
                                          ? t('ui.events.locations.stallShort', { stall: mine.stallNumber })
                                          : t('ui.events.locations.badgeJoined')}
                                      </span>
                                    </span>
                                  ) : mine ? (
                                    <StatusBadge status={mine.status} label={terminalStatus} className="inline-flex text-[11px]" />
                                  ) : applicationsOpen ? (
                                    <span className="text-[11.5px] font-semibold text-primary dark:text-foreground">
                                      {t('ui.events.locations.badgeOpen')}
                                    </span>
                                  ) : (
                                    <span className="text-[11.5px] font-medium text-muted-foreground/75">
                                      {t(ended ? 'ui.events.locations.ended' : 'ui.events.locations.badgeClosed')}
                                    </span>
                                  )}
                                </span>
                              </div>

                              <p title={location.address ?? undefined} className="mt-0.5 truncate text-xs text-muted-foreground">
                                {location.address ?? t('ui.events.locations.addressTba')}
                              </p>
                              <p className="text-[11.5px] tabular-nums text-muted-foreground/75">
                                {formatEventDateRange(location.startsOn, location.endsOn, locale)}
                              </p>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}

                {selectedLocation && (
                  <div
                    ref={workbenchRef}
                    key={selectedLocation.id}
                    className="vp-panel-enter vp-stage-tint min-w-0 scroll-mt-20 overflow-hidden rounded-[22px]"
                  >
                    {/* Fixed location summary header */}
                    <header className="px-5 pb-3 pt-5 sm:px-6 sm:pt-6">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <h3 className="break-words text-[1.125rem] font-semibold leading-snug tracking-[-0.02em] text-foreground">
                            {selectedLocation.name}
                          </h3>
                          <p className="mt-1 flex items-start gap-1.5 text-sm text-muted-foreground">
                            <MapPointIcon size={15} className="mt-0.5 shrink-0 text-primary/80" aria-hidden="true" />
                            <span className="break-words">{selectedLocation.address ?? t('ui.events.locations.addressTba')}</span>
                          </p>
                        </div>

                        <div className="flex shrink-0 flex-wrap items-center gap-2">
                          {registration?.status === 'approved' ? (
                            <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${WORKBENCH_PHASE_BADGE[selectedPhase]}`}>
                              {selectedPhase === 'live' && <span className="vp-live-dot" aria-hidden="true" />}
                              <span>
                                {t(`ui.events.phase.${selectedPhase}`)}
                                {registration.stallNumber && ` · ${t('ui.events.locations.stallShort', { stall: registration.stallNumber })}`}
                              </span>
                            </span>
                          ) : registration ? (
                            <StatusBadge
                              status={registration.status}
                              label={
                                registration.status === 'withdrawn' || registration.status === 'removed'
                                  ? t(`ui.events.registrationStatus.${registration.status}`)
                                  : undefined
                              }
                            />
                          ) : (
                            <Badge
                              variant="secondary"
                              className={
                                selectedLocationCanAcceptApplications
                                  ? 'bg-primary/10 text-primary dark:bg-primary/25 dark:text-primary-foreground'
                                  : 'bg-slate-100 text-slate-600 dark:bg-muted dark:text-muted-foreground'
                              }
                            >
                              {t(stallEnded ? 'ui.events.locations.ended' : selectedLocationCanAcceptApplications ? 'ui.events.intakeOpen' : 'ui.events.intakeClosed')}
                            </Badge>
                          )}
                        </div>
                      </div>

                      <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-xs text-muted-foreground">
                        <span className="inline-flex items-center gap-1.5 tabular-nums">
                          <CalendarIcon size={14} className="shrink-0 text-primary/75" aria-hidden="true" />
                          {formatEventDateRange(selectedLocation.startsOn, selectedLocation.endsOn, locale)}
                        </span>
                        <span className="inline-flex items-center gap-1.5 tabular-nums">
                          <ClockCircleIcon size={14} className="shrink-0 text-primary/75" aria-hidden="true" />
                          {formatEventHours(selectedLocation.opensAt, selectedLocation.closesAt, locale)}
                        </span>
                      </div>

                      {registration && !editing && (
                        <div className="mt-3 space-y-1">
                          {registration.status !== 'approved' && (
                            <p className="text-xs text-muted-foreground">
                              {t('ui.events.fields.preferredStallNumber')}{' '}
                              <span className="font-semibold text-foreground">
                                {registration.requestedStallNumber || t('ui.events.adminAllocate')}
                              </span>
                            </p>
                          )}
                          {registration.stallDescription && (
                            <p className="max-w-3xl text-sm leading-relaxed text-foreground/80">
                              {registration.stallDescription}
                            </p>
                          )}
                        </div>
                      )}
                    </header>

                    {/* Workbench body: editing form, joined tabs, or unjoined/closed status */}
                    {editing ? (
                      <form onSubmit={(event) => void submit(event)} className="vp-panel-enter space-y-5 p-5 sm:p-6">
                        <h4 ref={focusFormHeading} tabIndex={-1} className="scroll-mt-24 text-sm font-semibold text-foreground outline-none">
                          {registration ? t('ui.events.editHeading') : t('ui.events.registerHeading')}
                        </h4>

                        <div className="grid gap-4 sm:grid-cols-2">
                          <div>
                            <label htmlFor="stall-number" className="mb-1.5 block text-xs font-medium text-muted-foreground">
                              {t('ui.events.fields.preferredStallNumber')}
                            </label>
                            <Input
                              id="stall-number"
                              value={form.stallNumber}
                              onChange={(e) => setForm((prev) => ({ ...prev, stallNumber: e.target.value }))}
                              maxLength={40}
                              className={FORM_INPUT_CLASS}
                            />
                          </div>
                          <div>
                            <span className="mb-1.5 block text-xs font-medium text-muted-foreground">
                              {t('ui.events.fields.poster')}
                            </span>
                            {form.stallPosterUrl ? (
                              <div className="flex items-center gap-3">
                                <button
                                  type="button"
                                  onClick={() => setPreviewUrl(form.stallPosterUrl)}
                                  className="cursor-pointer rounded-lg border border-[#D1D5DB] outline-none transition-transform duration-150 active:scale-[0.97] focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/35 motion-reduce:transform-none dark:border-border"
                                >
                                  <NextImage unoptimized width={800} height={800} src={form.stallPosterUrl} alt="" className="h-12 w-12 rounded-lg object-cover" />
                                </button>
                                <Button
                                  type="button"
                                  variant="destructive"
                                  size="sm"
                                  onClick={() => setForm((prev) => ({ ...prev, stallPosterUrl: '' }))}
                                >
                                  <TrashBinTrashIcon size={14} aria-hidden="true" /> {t('ui.events.fields.removeImage')}
                                </Button>
                              </div>
                            ) : (
                              <label className="vp-btn-secondary group inline-flex h-10 cursor-pointer items-center gap-2 px-4 text-sm font-semibold outline-none">
                                {uploading ? <RefreshIcon className="animate-spin" size={16} aria-hidden="true" /> : <GalleryAddIcon size={16} aria-hidden="true" />}
                                {t('ui.events.fields.chooseImage')}
                                <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(event) => void handlePosterChange(event)} disabled={uploading} />
                              </label>
                            )}
                          </div>
                        </div>

                        <div>
                          <label htmlFor="stall-description" className="mb-1.5 block text-xs font-medium text-muted-foreground">
                            {t('ui.events.fields.stallDescription')}
                          </label>
                          <Textarea
                            id="stall-description"
                            value={form.stallDescription}
                            onChange={(e) => setForm((prev) => ({ ...prev, stallDescription: e.target.value }))}
                            maxLength={2000}
                            rows={3}
                            required
                            className="rounded-lg border-[#D1D5DB] bg-card shadow-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/20 dark:border-border dark:bg-card"
                          />
                        </div>

                        <div className="border-t border-border pt-4">
                          <h4 className="text-sm font-semibold text-foreground">{t('ui.events.fields.products')}</h4>

                          {!isEventVendor && (
                            <div className="relative mt-3">
                              <label className="relative block">
                                <MagnifierIcon size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                                <Input
                                  value={searchQuery}
                                  onChange={(e) => setSearchQuery(e.target.value)}
                                  onFocus={() => setProductDropdownOpen(true)}
                                  onBlur={() => setProductDropdownOpen(false)}
                                  placeholder={t('ui.events.fields.searchProducts')}
                                  className={`${FORM_INPUT_CLASS} pl-9`}
                                />
                              </label>
                              {productDropdownOpen && (
                                <div onMouseDown={(e) => e.preventDefault()} className="absolute z-10 mt-1 max-h-60 w-full overflow-y-auto rounded-lg border border-border bg-card shadow-lg">
                                  {searching ? (
                                    <p className="flex items-center gap-2 p-3 text-xs text-muted-foreground">
                                      <RefreshIcon className="animate-spin" size={14} aria-hidden="true" /> {t('ui.events.loading')}
                                    </p>
                                  ) : searchResults.length === 0 ? (
                                    <p className="p-3 text-xs text-muted-foreground">{t('ui.events.fields.noProductsFound')}</p>
                                  ) : (
                                    <ul className="divide-y divide-border">
                                      {searchResults.map((product) => {
                                        const added = picks.some((pick) => pick.productId === product.id);
                                        return (
                                          <li key={product.id} className="flex items-center justify-between gap-2 p-2 text-sm">
                                            <span className="min-w-0 truncate">{product.name} — {formatMYR(product.base_price)}</span>
                                            <Button type="button" size="sm" variant={added ? 'ghost' : 'outline'} disabled={added} onClick={() => addExistingProduct(product)}>
                                              {added ? <CheckIcon size={14} aria-hidden="true" /> : <AddCircleIcon size={14} aria-hidden="true" />}
                                            </Button>
                                          </li>
                                        );
                                      })}
                                    </ul>
                                  )}
                                </div>
                              )}
                            </div>
                          )}

                          <div className="mt-4 border-t border-border pt-3.5">
                            <p className="text-xs font-semibold text-muted-foreground">{t('ui.events.fields.addNewProduct')}</p>
                            <div className="mt-2 grid gap-2.5 sm:grid-cols-2">
                              <Input
                                value={newProductName}
                                onChange={(e) => setNewProductName(e.target.value)}
                                placeholder={t('ui.events.fields.productName')}
                                maxLength={120}
                                className={FORM_INPUT_CLASS}
                              />
                              <Input
                                type="number"
                                min={0}
                                step={0.01}
                                value={newProductPrice}
                                onChange={(e) => setNewProductPrice(e.target.value)}
                                placeholder={t('ui.events.fields.productPrice')}
                                className={`${FORM_INPUT_CLASS} tabular-nums`}
                              />
                            </div>
                            <div className="mt-2.5 flex flex-wrap items-center gap-3">
                              {newProductImage ? (
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => setPreviewUrl(newProductImage)}
                                    className="cursor-pointer rounded-lg border border-border outline-none transition-transform duration-150 active:scale-[0.97] focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/35 motion-reduce:transform-none"
                                  >
                                    <NextImage unoptimized width={800} height={800} src={newProductImage} alt="" className="h-12 w-12 rounded-lg object-cover" />
                                  </button>
                                  <Button type="button" variant="destructive" size="sm" onClick={() => setNewProductImage(null)}>
                                    <TrashBinTrashIcon size={14} aria-hidden="true" /> {t('ui.events.fields.removeImage')}
                                  </Button>
                                </div>
                              ) : (
                                <label className="vp-btn-secondary group inline-flex h-9 cursor-pointer items-center gap-2 px-3.5 text-xs font-semibold outline-none">
                                  {uploading ? <RefreshIcon className="animate-spin" size={14} aria-hidden="true" /> : <GalleryAddIcon size={14} aria-hidden="true" />}
                                  {t('ui.events.fields.addPhoto')}
                                  <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(event) => void handleNewProductImageChange(event)} disabled={uploading} />
                                </label>
                              )}
                              <Button type="button" variant="outline" size="sm" className="h-9 px-3.5 text-xs font-semibold" onClick={addNewProduct}>
                                <AddCircleIcon size={15} className="vp-ico-plus" aria-hidden="true" /> {t('ui.events.actions.addProduct')}
                              </Button>
                            </div>
                          </div>

                          {picks.length > 0 && (
                            <ul className="mt-4 divide-y divide-border border-t border-border">
                              {picks.map((pick) => (
                                <li key={pick.key} className="space-y-2.5 py-3 text-sm last:pb-0">
                                  <div className="flex items-center justify-between gap-2">
                                    {pick.imageUrl && pick.kind === 'new' && (
                                      <button
                                        type="button"
                                        onClick={() => setPreviewUrl(pick.imageUrl)}
                                        className="shrink-0 cursor-pointer rounded-lg border border-border outline-none focus-visible:ring-2 focus-visible:ring-primary/35"
                                      >
                                        <NextImage unoptimized width={80} height={80} src={pick.imageUrl} alt={pick.name} className="size-9 rounded-lg object-cover" />
                                      </button>
                                    )}
                                    <span className="min-w-0 flex-1 truncate font-medium text-foreground">
                                      {pick.name}{' '}
                                      {pick.kind === 'new' && (
                                        <span className="text-xs font-normal text-muted-foreground">{t("common:format.aside", { text: t('ui.events.fields.newForEvent') })}</span>
                                      )}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => removePick(pick.key)}
                                      aria-label={t('ui.events.listing.remove', { name: pick.name })}
                                      className="inline-flex size-8 cursor-pointer items-center justify-center rounded-lg text-muted-foreground outline-none transition-colors hover:bg-destructive/10 hover:text-destructive focus:outline-none focus-visible:ring-2 focus-visible:ring-destructive/30"
                                    >
                                      <TrashBinTrashIcon size={14} aria-hidden="true" />
                                    </button>
                                  </div>
                                  <div className="grid gap-2.5 sm:grid-cols-3">
                                    <label className="text-xs font-medium text-muted-foreground">
                                      {t('ui.events.listing.price')}
                                      <Input
                                        type="number"
                                        min={0}
                                        max={999999.99}
                                        step={0.01}
                                        value={Number.isNaN(pick.price) ? '' : pick.price}
                                        onChange={(e) => updatePick(pick.key, { price: e.target.value === '' ? Number.NaN : Number(e.target.value) })}
                                        className="mt-1 h-9 rounded-lg border-[#D1D5DB] bg-card tabular-nums dark:border-border dark:bg-card"
                                        required
                                      />
                                    </label>
                                    <label className="text-xs font-medium text-muted-foreground">
                                      {t('ui.events.listing.perDay')}
                                      <Input
                                        type="number"
                                        min={1}
                                        max={10000}
                                        step={1}
                                        value={Number.isNaN(pick.dailyQuantity) ? '' : pick.dailyQuantity}
                                        onChange={(e) => updatePick(pick.key, { dailyQuantity: e.target.value === '' ? Number.NaN : Number(e.target.value) })}
                                        className="mt-1 h-9 rounded-lg border-[#D1D5DB] bg-card tabular-nums dark:border-border dark:bg-card"
                                        required
                                      />
                                    </label>
                                    <label className="text-xs font-medium text-muted-foreground">
                                      {t('ui.events.listing.kind')}
                                      <select
                                        value={pick.itemKind}
                                        onChange={(e) => updatePick(pick.key, { itemKind: e.target.value as ItemKind })}
                                        className="mt-1 h-9 w-full rounded-lg border border-[#D1D5DB] bg-card px-2.5 text-sm text-foreground outline-none focus:outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/20 dark:border-border dark:bg-card"
                                      >
                                        <option value="product">{t('ui.events.listing.kinds.product')}</option>
                                        <option value="service">{t('ui.events.listing.kinds.service')}</option>
                                      </select>
                                    </label>
                                  </div>
                                  {pick.price === 0 && <p className="text-xs text-muted-foreground">{t('ui.events.listing.freeHint')}</p>}
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>

                        <div className="vp-action-group flex flex-wrap items-center gap-2 border-t border-border pt-4">
                          <Button type="submit" disabled={submitting || uploading || !canSubmitRegistration} aria-describedby={!canSubmitRegistration ? 'registration-submit-unavailable' : undefined}>
                            {submitting ? t('ui.events.loading') : registration ? t('ui.events.actions.resubmit') : t('ui.events.actions.submitRegistration')}
                          </Button>
                          <Button type="button" variant="outline" onClick={() => { setEditing(false); clearDraft(); }}>
                            {t('ui.events.actions.cancel')}
                          </Button>
                        </div>
                        {!canSubmitRegistration && (
                          <p id="registration-submit-unavailable" role="status" className="text-sm text-muted-foreground">
                            {t('ui.events.draftSubmissionClosed')}
                          </p>
                        )}
                      </form>
                    ) : isJoinedActive && registration ? (
                      <>
                        <div className="border-b border-border px-5 pt-2.5 sm:px-6">
                          <UnderlineTabs<WorkbenchTab>
                            ariaLabel={t('ui.events.tabs.ariaLabel')}
                            borderless
                            value={activeTab}
                            onChange={setActiveTab}
                            options={[
                              { value: 'menu', label: t('ui.events.tabs.menuAndQuota'), count: registration.products.length },
                              { value: 'pickup', label: t('ui.events.tabs.pickupTimes'), count: (registration.pickupSlots ?? []).length },
                              { value: 'staff', label: t('ui.events.tabs.staffAndSettings') },
                            ]}
                          />
                        </div>

                        <div key={activeTab} className="vp-panel-enter p-5 sm:p-6">
                          {activeTab === 'menu' && (
                            <EventListingsManager vendorId={vendorId} listings={registration.products} onSaved={load} />
                          )}
                          {activeTab === 'pickup' && (
                            <PickupSlotsManager
                              vendorId={vendorId}
                              registrationId={registration.id}
                              slots={registration.pickupSlots ?? []}
                              location={selectedLocation}
                              onSaved={load}
                            />
                          )}
                          {activeTab === 'staff' && (
                            <div className="space-y-6">
                              {isVendorOwner && registration.status === 'approved' ? (
                                <EventStaffManager key={selectedLocation.id} vendorId={vendorId} locationId={selectedLocation.id} />
                              ) : (
                                <section className="space-y-1.5">
                                  <h3 className="text-xs font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                                    {t('ui.events.staff.title')}
                                  </h3>
                                  <p className="text-sm text-muted-foreground">
                                    {registration.status !== 'approved'
                                      ? t('ui.events.staff.pendingApprovalHint')
                                      : t('ui.events.staff.ownerOnly')}
                                  </p>
                                </section>
                              )}

                              {renderDangerZone(registration.id)}
                            </div>
                          )}
                        </div>
                      </>
                    ) : (
                      <div className="space-y-4 p-5 sm:p-6">
                        {stallEnded && (
                          <p role="status" className="text-sm text-muted-foreground">
                            {registration ? t('ui.events.stallEnded') : t('ui.events.locations.ended')}
                          </p>
                        )}

                        {showSelectedSchedule && (
                          <dl className="flex flex-wrap gap-x-8 gap-y-2.5">
                            {selectedSchedule.map(({ key, value }) => value && (
                              <div key={key}>
                                <dt className="text-xs font-medium text-muted-foreground">{t(`ui.events.${key}`)}</dt>
                                <dd className="mt-0.5 text-sm font-semibold tabular-nums text-foreground">
                                  <time dateTime={value}>{formatDateTime(value, locale, { timeZone: 'Asia/Kuala_Lumpur' })}</time>
                                </dd>
                              </div>
                            ))}
                          </dl>
                        )}

                        {noConfirmedSpaces && (
                          <p className="text-sm text-muted-foreground">{t('ui.events.noConfirmedSpaces')}</p>
                        )}

                        {!registration && releasedLocationIds.includes(selectedLocation.id) && (
                          <p className="rounded-xl bg-destructive/6 px-4 py-3 text-sm text-destructive">{t('ui.events.withdraw.closed.removed')}</p>
                        )}

                        {registration && (registration.status === 'withdrawn' || registration.status === 'removed') && (
                          <p className="rounded-xl bg-destructive/6 px-4 py-3 text-sm text-destructive">
                            {t(`ui.events.withdraw.closed.${registration.status}`)}
                          </p>
                        )}

                        {registration?.status === 'rejected' && registration.rejectionReason && (
                          <p className="rounded-xl bg-destructive/6 px-4 py-3 text-sm text-destructive">
                            {t('ui.events.rejectionNote', { note: registration.rejectionReason })}
                          </p>
                        )}

                        {registration?.status === 'changes_requested' && (
                          <div className="space-y-4">
                            {registration.changesRequestedReason && (
                              <p className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-900/20 dark:text-amber-300">
                                {t('ui.events.changesRequestedNote', { note: registration.changesRequestedReason })}
                              </p>
                            )}
                            {canResubmit ? (
                              <Button type="button" onClick={() => startForm(registration)}>
                                {t('ui.events.actions.editAndResubmit')}
                              </Button>
                            ) : (
                              <p className="text-sm text-muted-foreground">{t('ui.events.approvalWindowClosed')}</p>
                            )}
                            {!stallEnded && renderDangerZone(registration.id)}
                          </div>
                        )}

                        {showDraft && (
                          <div className="space-y-2.5">
                            <p role="status" className="text-sm text-foreground">{t('ui.events.draftFound')}</p>
                            <div className="flex flex-wrap gap-2">
                              <Button type="button" onClick={resumeDraft}>{t('ui.events.actions.resumeDraft')}</Button>
                              <Button type="button" variant="outline" onClick={discardDraft}>{t('ui.events.actions.discardDraft')}</Button>
                            </div>
                          </div>
                        )}

                        {showApply && (
                          <div>
                            <Button type="button" className="h-10 px-5" onClick={() => startForm()}>
                              {t('ui.events.actions.register')}
                            </Button>
                          </div>
                        )}

                        {!registration && !stallEnded && !selectedLocationCanAcceptApplications && (
                          <p className="text-sm text-muted-foreground">{t('ui.events.intakeClosed')}</p>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </section>

          <Dialog open={Boolean(previewUrl)} onOpenChange={(open) => { if (!open) setPreviewUrl(null); }}>
            <DialogContent className="sm:max-w-xl">
              <DialogTitle className="sr-only">{t('ui.events.fields.poster')}</DialogTitle>
              {previewUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={previewUrl} alt="" className="w-full rounded-lg object-contain" />
              )}
            </DialogContent>
          </Dialog>
        </>
      )}
    </div>
  );
}
