"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { BedDouble, Bookmark, Check, Clock3, MapPin, Maximize2, Minus, Navigation, Plus, Users } from "lucide-react";
import type { GalleryItem, OutletPageDocument, OutletRendererOutlet, OutletRendererProduct, OutletShopExtras } from "@/components/outlet/outlet-block-types";
import type { StayBookingDetails } from "@/backend/core/types";
import { OutletFaq } from "@/components/outlet/outlet-faq";
import { SECTION_SCROLL_CLASS, useOutletHeader } from "@/components/outlet/outlet-header";
import { RoomDetailsDialog } from "@/components/outlet/room-details-dialog";
import { OutletMenu, OutletProductCard } from "@/components/outlet/outlet-menu";
import { CustomerCardGrid, CustomerSectionHeader, CustomerStack } from "@/components/customer/customer-page-shell";
import { LocalizedContent } from "@/components/customer/localized-content";
import { MerchantVouchers } from "@/components/customer/merchant-vouchers";
import { PhotoGallery, SHOP_PANEL_CLASS, SHOP_PANEL_TITLE_CLASS } from "@/components/customer/photo-gallery";
import { ShopHeader, type ShopFact } from "@/components/customer/shop-header";
import { StayGuestDetailsDialog } from "@/components/customer/stay-guest-details-dialog";
import { VendorReviewsList } from "@/components/customer/vendor-reviews-list";
import { ReferencePrice } from "@/components/shared/reference-price";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/components/utils";
import { useCart } from "@/components/providers/cart";
import { useOptionalWishlist } from "@/components/providers/wishlist";
import { useAppDialog } from "@/components/providers/app-dialog";
import { useCustomerCapabilityGate } from "@/components/customer/use-customer-capability-gate";
import { CUSTOMER_CAPABILITY } from "@/lib/auth/customer-capabilities";
import { addDays, firstStayDay, getMinimumRoomCount, getStayNightCount, MAX_STAY_NIGHTS } from "@/lib/customer/outlet-shop";
import type { OutletBlockFaqItem } from "@/lib/vendor/outlet-page-schema";

const FIELD_CLASS = "grid min-w-0 gap-2";
const FIELD_LABEL_CLASS = "trim-text text-sm font-semibold text-foreground";
const FIELD_BOX_CLASS = "h-12 rounded-[8px] border border-border bg-card dark:bg-card";
const NOTICE_CLASS = "rounded-2xl border border-border bg-secondary/50 px-4 py-3 text-sm text-foreground";
const BODY_TEXT_CLASS = "trim-text whitespace-pre-line break-words text-[15px] leading-[1.7] text-foreground";

function RoomCard({ outlet, room, adults, rooms, availabilityStale, onSetRoomCount }: {
  outlet: OutletRendererOutlet;
  room: OutletRendererProduct;
  adults: number;
  rooms: number;
  availabilityStale: boolean;
  onSetRoomCount(roomCount: number): void;
}) {
  const { t } = useTranslation("customer");
  const gate = useCustomerCapabilityGate();
  const { addItem, selectedKeys, setSelectedKeys } = useCart();
  const { alert } = useAppDialog();
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [guestDialogOpen, setGuestDialogOpen] = useState(false);
  const [guestDialogKey, setGuestDialogKey] = useState(0);
  const stay = outlet.stay!;
  const offer = room.stay!;
  const soldOut = offer.left < stay.rooms || !offer.checkInSlotId;
  const minimumRoomCount = offer.details.maxGuests ? getMinimumRoomCount(adults, offer.details.maxGuests) : null;
  const exceedsRoomLimit = minimumRoomCount !== null && minimumRoomCount > 10;
  const needsMoreRooms = minimumRoomCount !== null && minimumRoomCount > rooms && !exceedsRoomLimit;
  const cannotBook = soldOut || availabilityStale || needsMoreRooms || exceedsRoomLimit;
  const photo = offer.photos[0];

  function openGuestDetails() {
    if (cannotBook || !gate(CUSTOMER_CAPABILITY.CART_MUTATION)) return;
    setGuestDialogKey((key) => key + 1);
    setGuestDialogOpen(true);
  }

  async function addStayToCart(guestDetails: StayBookingDetails) {
    const line = { activityId: room.id, variantId: room.variant_id ?? "", slotId: offer.checkInSlotId!, outletId: outlet.id, nights: stay.nights };
    const key = await addItem({ ...line, qty: stay.rooms, priceOverride: offer.total, stayDetails: guestDetails });
    setSelectedKeys([...selectedKeys, key]);
    setGuestDialogOpen(false);
    await alert(t("ui.property.stayAdded"));
  }

  return (
    <article className="grid grid-cols-[112px_minmax(0,1fr)] gap-x-4 gap-y-3 rounded-2xl border border-border bg-card p-4 sm:grid-cols-[192px_minmax(0,1fr)_auto] sm:grid-rows-[auto_1fr] sm:gap-x-6 sm:gap-y-2 sm:p-6">
      <div className="aspect-square self-start overflow-hidden rounded-[8px] bg-secondary sm:row-span-2 sm:aspect-[4/3]">
        {photo ? (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img src={photo} alt={room.name} className="h-full w-full object-cover" />
        ) : (
          <div className="flex h-full items-center justify-center text-primary"><BedDouble size={28} aria-hidden="true" /></div>
        )}
      </div>
      <div className="min-w-0">
        <h3 className="break-words text-base font-bold text-foreground">{room.name}</h3>
        {(offer.details.maxGuests || offer.details.sizeSqm || offer.details.bedType) && (
          <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-muted-foreground [&_svg]:mt-[3px] [&_svg]:shrink-0">
            {offer.details.bedType && <span className="inline-flex items-start gap-1.5"><BedDouble size={14} aria-hidden="true" />{offer.details.bedType}</span>}
            {offer.details.maxGuests && <span className="inline-flex items-start gap-1.5"><Users size={14} aria-hidden="true" />{t("ui.hotel.sleepsCount", { count: offer.details.maxGuests })}</span>}
            {offer.details.sizeSqm && <span className="inline-flex items-start gap-1.5"><Maximize2 size={14} aria-hidden="true" />{offer.details.sizeSqm} {t("ui.hotel.areaUnit")}</span>}
          </p>
        )}
      </div>
      <div className="col-span-2 min-w-0 sm:col-span-1 sm:col-start-2 sm:row-start-2">
        <p className="break-words text-sm leading-6 text-foreground">{room.description || t("ui.property.roomFallback")}</p>
        <Button type="button" variant="link" className="-mb-2.5 h-10 p-0" onClick={() => setDetailsOpen(true)}>{t("ui.hotel.roomDetails")}</Button>
        {!soldOut && offer.left <= 3 && <p className="mt-3 text-sm font-semibold text-destructive">{t("ui.property.onlyLeft", { count: offer.left })}</p>}
        {needsMoreRooms && <div className={cn(NOTICE_CLASS, "mt-3")}>
          <p>{t("ui.hotel.minimumRoomsForAdults", { count: minimumRoomCount, adults, rooms: minimumRoomCount, maxGuests: offer.details.maxGuests })}</p>
          <Button type="button" variant="outline" className="mt-2 h-10" onClick={() => onSetRoomCount(minimumRoomCount)}>{t("ui.hotel.setMinimumRooms", { count: minimumRoomCount })}</Button>
        </div>}
        {exceedsRoomLimit && <p role="alert" className={cn(NOTICE_CLASS, "mt-3")}>
          {t("ui.hotel.exceedsRoomLimit", { count: adults, rooms: minimumRoomCount, maxRooms: 10 })}
        </p>}
      </div>
      <div className="col-span-2 flex items-center justify-between gap-4 border-t border-border pt-3 sm:col-span-1 sm:col-start-3 sm:row-span-2 sm:row-start-1 sm:flex-col sm:items-end sm:border-0 sm:pt-0 sm:text-right">
        <div className="min-w-0">
          <ReferencePrice amountMYR={Number(room.base_price)} className="text-base font-bold tabular-nums text-primary" />{" "}
          <span className="text-[13px] text-muted-foreground">{t("ui.property.perNight")}</span>
          {stay.nights * stay.rooms > 1 && (
            <p className="mt-1 text-[13px] tabular-nums text-muted-foreground">
              {t("ui.hotel.totalFor", { count: stay.nights, rooms: stay.rooms })} <ReferencePrice amountMYR={offer.total * stay.rooms} />
            </p>
          )}
        </div>
        <Button type="button" className="h-10" onClick={openGuestDetails} disabled={cannotBook}>
          {soldOut ? t("ui.property.soldOut") : t("ui.property.book")}
        </Button>
      </div>
      <RoomDetailsDialog room={room} open={detailsOpen} onOpenChange={setDetailsOpen} onSelect={() => { setDetailsOpen(false); openGuestDetails(); }} />
      <StayGuestDetailsDialog key={guestDialogKey} open={guestDialogOpen} onOpenChange={setGuestDialogOpen} adults={stay.adults} onSave={addStayToCart} />
    </article>
  );
}

function HotelSaveButton({ outlet, saved, onToggleSaved }: { outlet: OutletRendererOutlet; saved: boolean; onToggleSaved(): void }) {
  const { t } = useTranslation("customer");
  const gate = useCustomerCapabilityGate();
  return (
    <Button type="button" variant="onDark" size="icon" className="size-10" aria-pressed={saved} aria-label={t(saved ? "ui.activity.removeSaved" : "ui.activity.save", { name: outlet.name })}
      onClick={() => { if (gate(CUSTOMER_CAPABILITY.ACCOUNT_MUTATION)) void onToggleSaved(); }}>
      <Bookmark aria-hidden="true" fill={saved ? "currentColor" : "none"} />
    </Button>
  );
}

function CountField({ label, name, value, text, fewerLabel, moreLabel, min, max, onChange }: {
  label: string;
  name: string;
  value: number;
  text: string;
  fewerLabel: string;
  moreLabel: string;
  min: number;
  max: number;
  onChange(delta: number): void;
}) {
  const buttonClass = "size-10 border-transparent hover:text-accent hover:shadow-none active:text-accent";
  return (
    <div role="group" aria-label={label} className={FIELD_CLASS}>
      <p className={FIELD_LABEL_CLASS}>{label}</p>
      <div className={cn(FIELD_BOX_CLASS, "flex items-center justify-between px-[3px]")}>
        <Button type="button" size="icon" variant="icon" className={buttonClass} aria-label={fewerLabel} disabled={value <= min} onClick={() => onChange(-1)}><Minus aria-hidden="true" /></Button>
        <span className="min-w-0 text-center text-sm font-medium text-foreground">{text}</span>
        <Button type="button" size="icon" variant="icon" className={buttonClass} aria-label={moreLabel} disabled={value >= max} onClick={() => onChange(1)}><Plus aria-hidden="true" /></Button>
        <Input type="hidden" name={name} value={value} />
      </div>
    </div>
  );
}

/**
 * Fixed hotel layout (D1): every accommodation outlet looks the same; only its profile content differs. Without `shop`
 * it is a vendor portal preview: rooms are plain cards, and nothing needs a customer provider.
 * `children` are the manager's own published blocks.
 */
export function HotelPage({ document, outlet, rooms, previewProducts, additionalProducts, gallery, faqItems, shop, children }: {
  document: OutletPageDocument;
  outlet: OutletRendererOutlet;
  rooms: OutletRendererProduct[];
  previewProducts: OutletRendererProduct[];
  additionalProducts: OutletRendererProduct[];
  gallery: GalleryItem[];
  faqItems: OutletBlockFaqItem[];
  shop?: OutletShopExtras;
  children?: ReactNode;
}) {
  const { t } = useTranslation("customer");
  const { area, address, mapHref, vendorLink, facts } = useOutletHeader(outlet, shop);
  // Null in a vendor preview, which has no customer wishlist.
  const wishlist = useOptionalWishlist();
  const saved = wishlist?.savedOutletIds.has(outlet.id) ?? false;
  const stay = outlet.stay!;
  const serverSearchKey = JSON.stringify([outlet.id, stay.checkIn, stay.checkOut, stay.rooms, stay.adults]);
  const serverSearch = { serverSearchKey, checkIn: stay.checkIn, checkOut: stay.checkOut, roomCount: stay.rooms, adultCount: stay.adults };
  const [searchValues, setSearchValues] = useState(serverSearch);
  const [earliestCheckIn] = useState(() => firstStayDay(Date.now()));
  const activeSearch = searchValues.serverSearchKey === serverSearchKey ? searchValues : serverSearch;
  const { checkIn, checkOut, roomCount, adultCount } = activeSearch;
  const nightCount = getStayNightCount(checkIn, checkOut);
  const stayExceedsNightLimit = nightCount !== null && nightCount > MAX_STAY_NIGHTS;
  const availabilityStale = checkIn !== stay.checkIn || checkOut !== stay.checkOut || roomCount !== stay.rooms || adultCount !== stay.adults;
  const minimumCheckOut = (() => {
    try {
      const nextDay = addDays(checkIn, 1);
      return getStayNightCount(checkIn, nextDay) === 1 ? nextDay : undefined;
    } catch {
      return undefined;
    }
  })();
  const maximumCheckOut = (() => {
    try {
      const lastAllowedDay = addDays(checkIn, MAX_STAY_NIGHTS);
      return getStayNightCount(checkIn, lastAllowedDay) === MAX_STAY_NIGHTS ? lastAllowedDay : undefined;
    } catch {
      return undefined;
    }
  })();
  const displayedRooms = shop ? rooms : previewProducts;
  const hasRooms = displayedRooms.length > 0;
  const hasAdditionalProducts = additionalProducts.length > 0;
  const hasAbout = Boolean(stay.about || stay.amenities.length || stay.policies);
  const rating = shop?.rating ?? null;
  const tabs = [
    hasRooms && { id: "rooms", label: t("ui.property.rooms") },
    hasAdditionalProducts && { id: "full-menu", label: t("ui.outletMenu.moreFromOutlet") },
    hasAbout && { id: "overview", label: t("ui.product.about") },
    gallery.length > 0 && { id: "gallery", label: t("ui.shop.gallery") },
    faqItems.length > 0 && { id: "faq", label: t("ui.shop.faq") },
    rating && { id: "reviews", label: t("ui.shop.reviews") },
  ].filter((tab): tab is { id: string; label: string } => Boolean(tab));
  const factRows: Array<ShopFact | false | "" | null> = [
    address && { icon: <MapPin />, label: t("ui.hotel.location"), value: address },
    facts.hours,
    facts.rating,
    facts.phone,
    facts.email,
    hasRooms && { icon: <BedDouble />, label: t("ui.hotel.roomTypes"), value: displayedRooms.length },
    facts.goodFor,
    stay.checkInTime !== null && { icon: <Clock3 />, label: t("ui.property.checkIn"), value: t("ui.property.checkInFrom", { time: stay.checkInTime }) },
    stay.checkOutTime !== null && { icon: <Clock3 />, label: t("ui.property.checkOut"), value: t("ui.property.checkOutBy", { time: stay.checkOutTime }) },
    facts.goodToKnow,
  ];

  function updateSearchValues(update: Partial<Omit<typeof serverSearch, "serverSearchKey">>) {
    setSearchValues((current) => ({
      ...(current.serverSearchKey === serverSearchKey ? current : serverSearch),
      ...update,
    }));
  }

  function changeRoomCount(delta: number) {
    setSearchValues((current) => {
      const base = current.serverSearchKey === serverSearchKey ? current : serverSearch;
      const next = Math.min(10, Math.max(1, base.roomCount + delta));
      return { ...base, roomCount: next, adultCount: Math.max(base.adultCount, next) };
    });
  }

  function changeAdultCount(delta: number) {
    setSearchValues((current) => {
      const base = current.serverSearchKey === serverSearchKey ? current : serverSearch;
      return { ...base, adultCount: Math.min(20, Math.max(base.roomCount, base.adultCount + delta)) };
    });
  }

  function handleSearchSubmit(event: FormEvent<HTMLFormElement>) {
    if (nightCount === null || stayExceedsNightLimit) event.preventDefault();
  }

  function setMinimumRoomCount(roomCount: number) {
    setSearchValues((current) => {
      const base = current.serverSearchKey === serverSearchKey ? current : serverSearch;
      return { ...base, roomCount, adultCount: Math.max(base.adultCount, roomCount) };
    });
  }

  return (
    <div className="mx-auto w-full max-w-7xl bg-background px-4 pb-12 pt-6 text-foreground sm:px-6">
      <ShopHeader
        coverUrl={document.hero.imageUrl || null}
        logoUrl={outlet.logoUrl ?? null}
        name={<LocalizedContent entityType="outlet" entityId={outlet.id} field="name" sourceText={outlet.name} pollPending>{({ text }) => text}</LocalizedContent>}
        plainName={outlet.name}
        vendorName={outlet.vendorName}
        meta={<>
          {vendorLink}
          {area && <span className="inline-flex items-center gap-1.5"><MapPin size={14} aria-hidden="true" className="shrink-0" />{area}</span>}
        </>}
        facts={factRows.filter((fact): fact is ShopFact => Boolean(fact))}
        actions={shop && (
          <div className="grid grid-cols-[40px_minmax(0,1fr)_minmax(0,1.6fr)] gap-2 sm:grid-cols-[40px_minmax(0,1fr)] [&>[data-size=lg]]:min-w-0 [&>[data-size=lg]]:px-2">
            {wishlist ? <HotelSaveButton outlet={outlet} saved={saved} onToggleSaved={() => wishlist.toggleSavedOutlet(outlet.id)} /> : <span />}
            {shop.actions}
            <Button asChild variant="onDark" size="lg" className="sm:col-span-2">
              <a href={mapHref} target="_blank" rel="noreferrer"><Navigation aria-hidden="true" />{t("ui.actions.getDirections")}</a>
            </Button>
          </div>
        )}
        tabs={shop ? tabs : []}
      />
      <CustomerStack gap="section">
        {hasRooms && (
          <section id="rooms" aria-labelledby="rooms-title" className={SECTION_SCROLL_CLASS}>
            <CustomerSectionHeader
              id="rooms-title"
              title={<>{t("ui.property.rooms")}<span className="ml-2 font-[family-name:var(--font-sans)] text-[15px] font-medium text-muted-foreground">{displayedRooms.length}</span></>}
            />
            {!shop ? (
              <CustomerCardGrid className="grid-cols-2 gap-x-3.5 gap-y-6 lg:grid-cols-4 lg:gap-x-6 lg:gap-y-7">
                {previewProducts.map((product) => <OutletProductCard key={product.id} outlet={outlet} product={product} />)}
              </CustomerCardGrid>
            ) : (
              <div className="grid gap-4">
                <form method="get" onSubmit={handleSearchSubmit} aria-label={t("ui.hotel.yourStay")} className="grid grid-cols-2 items-end gap-4 rounded-2xl border border-border bg-card p-4 sm:p-6 lg:grid-cols-[repeat(4,minmax(0,1fr))_168px]">
                  <label className={FIELD_CLASS}><span className={FIELD_LABEL_CLASS}>{t("ui.property.checkIn")}</span><Input type="date" name="checkin" min={earliestCheckIn} value={checkIn} onChange={(event) => updateSearchValues({ checkIn: event.target.value })} required className={cn(FIELD_BOX_CLASS, "block")} /></label>
                  <label className={FIELD_CLASS}><span className={FIELD_LABEL_CLASS}>{t("ui.property.checkOut")}</span><Input type="date" name="checkout" min={minimumCheckOut} max={maximumCheckOut} value={checkOut} onChange={(event) => updateSearchValues({ checkOut: event.target.value })} required className={cn(FIELD_BOX_CLASS, "block")} /></label>
                  <CountField label={t("ui.property.rooms")} name="rooms" value={roomCount} text={t("ui.property.roomsCount", { count: roomCount })} fewerLabel={t("ui.hotel.fewerRooms")} moreLabel={t("ui.hotel.moreRooms")} min={1} max={10} onChange={changeRoomCount} />
                  <CountField label={t("ui.property.adults")} name="adults" value={adultCount} text={t("ui.hotel.adultsCount", { count: adultCount })} fewerLabel={t("ui.hotel.fewerAdults")} moreLabel={t("ui.hotel.moreAdults")} min={roomCount} max={20} onChange={changeAdultCount} />
                  <div className={cn(FIELD_CLASS, "col-span-2 lg:col-span-1")}>
                    {nightCount !== null && <p className="trim-text text-sm text-muted-foreground">{t("ui.property.nightsSummary", { count: nightCount })}</p>}
                    <Button type="submit" disabled={nightCount === null || stayExceedsNightLimit} className="h-12 w-full">{t("ui.hotel.checkAvailability")}</Button>
                  </div>
                  {nightCount === null && <p role="alert" className="col-span-full text-sm font-medium text-destructive">{t("ui.hotel.invalidDateRange")}</p>}
                  {stayExceedsNightLimit && <p role="alert" className="col-span-full text-sm font-medium text-destructive">{t("ui.hotel.stayExceedsNightLimit", { maxNights: MAX_STAY_NIGHTS })}</p>}
                </form>
                {availabilityStale && nightCount !== null && !stayExceedsNightLimit && <p role="status" aria-live="polite" className={cn(NOTICE_CLASS, "sm:px-6")}>{t("ui.hotel.availabilityNeedsRefresh")}</p>}
                {rooms.map((room) => <RoomCard key={room.id} outlet={outlet} room={room} adults={adultCount} rooms={roomCount} availabilityStale={availabilityStale || nightCount === null || stayExceedsNightLimit} onSetRoomCount={setMinimumRoomCount} />)}
              </div>
            )}
          </section>
        )}
        {shop && shop.claimableVouchers.length > 0 && <MerchantVouchers vouchers={shop.claimableVouchers} className="" />}
        {hasAdditionalProducts && <OutletMenu outlet={outlet} products={additionalProducts} groupByCategory />}
        {hasAbout && (
          <section id="overview" aria-labelledby="overview-title" className={cn(SHOP_PANEL_CLASS, SECTION_SCROLL_CLASS, "[&>div+div]:mt-6 [&>div+div]:border-t [&>div+div]:border-border [&>div+div]:pt-6")}>
            <h2 id="overview-title" className={cn(SHOP_PANEL_TITLE_CLASS, "mb-6")}>{t("ui.product.about")}</h2>
            {stay.about && <div><p className={BODY_TEXT_CLASS}>{stay.about}</p></div>}
            {stay.amenities.length > 0 && (
              <div>
                <h3 className="trim-text text-base font-bold text-foreground">{t("ui.hotel.amenities")}</h3>
                <div className="mt-4 flex flex-wrap gap-2">{stay.amenities.map((amenity) => <Badge key={amenity.code} className="gap-1.5 rounded-full bg-primary/10 px-3.5 py-1 text-sm font-medium text-primary"><Check size={12} aria-hidden="true" />{amenity.label}</Badge>)}</div>
              </div>
            )}
            {stay.policies && (
              <div id="policies" className={SECTION_SCROLL_CLASS}>
                <h3 className="trim-text text-base font-bold text-foreground">{t("ui.hotel.policies")}</h3>
                <p className={cn(BODY_TEXT_CLASS, "mt-4")}>{stay.policies}</p>
              </div>
            )}
          </section>
        )}
        {children}
        {gallery.length > 0 && <div id="gallery" className={SECTION_SCROLL_CLASS}><PhotoGallery photos={gallery} alt={t("ui.outlet.galleryAlt", { outlet: outlet.name })} titleId="hotel-gallery-title" readOnly={!shop} /></div>}
        {faqItems.length > 0 && <div id="faq" className={SECTION_SCROLL_CLASS}><OutletFaq items={faqItems} /></div>}
        {shop && rating && (
          <section id="reviews" className={SECTION_SCROLL_CLASS}>
            <VendorReviewsList
              reviews={shop.reviews}
              ratingBuckets={shop.reviewBuckets}
              totalReviews={rating.count}
              rating={rating.value}
              reviewsUrl={`/api/outlets/${outlet.id}/reviews?category=accommodation`}
              returnTo={`/customer/outlets/${outlet.id}`}
              hideProductLink
            />
          </section>
        )}
      </CustomerStack>
    </div>
  );
}
