"use client";

import Link from "next/link";
import { SquareArrowRightUpIcon } from "@solar-icons/react/linear/square-arrow-right-up";
import { Pen2Icon } from "@solar-icons/react/linear/pen-2";
import { Shop2Icon } from "@solar-icons/react/linear/shop-2";
import { PaletteIcon } from "@solar-icons/react/linear/palette";
import { useEffect, useState } from "react";
import { OutletPageRenderer } from "@/components/outlet/outlet-page-renderer";
import type {
  OutletRendererOutlet,
  OutletRendererVoucher,
} from "@/components/outlet/outlet-block-types";
import { getOutletShopHref } from "@/lib/customer/shop-navigation";
import { relationOne, resolveStaySearch, selectPublicOutletPreviewProducts } from "@/lib/customer/outlet-shop";
import { loadOutletPreviewProductPages } from "@/lib/vendor/outlet-preview-products";
import { useTranslation } from "react-i18next";
import { isAppLocale } from "@/lib/i18n/locale";
import { formatDateTime } from "@/lib/i18n/format";
import {
  createDefaultOutletPageDocument,
  type OutletPageDocument,
} from "@/lib/vendor/outlet-page-schema";
import type { HotelProfile } from "@/lib/validation/vendor-schemas";
import { requestErrorMessage } from "@/lib/request-error-message";

interface HotelAmenityOption {
  code: string;
  label_en: string;
  label_ms: string;
  label_zh: string;
  icon: string;
}

interface HotelProfileResponse {
  isHotel: boolean;
  live: HotelProfile;
  pending: HotelProfile | null;
  lastRejection: { note: string | null; reviewedAt: string | null } | null;
  amenities: HotelAmenityOption[];
}

interface HotelProfilePreview {
  profile: HotelProfile;
  amenities: HotelAmenityOption[];
  state: "live" | "pending" | "rejected";
  rejectionNote: string | null;
}

interface OutletPreviewData {
  document: OutletPageDocument;
  isPublished: boolean;
  publishedAt: string | null;
  hotelProfile: HotelProfilePreview | null;
}

interface Product {
  id: string;
  name: string;
  base_price: number;
  status: string;
  review_status: string;
  cover_url?: string | null;
  description?: string | null;
  requires_booking?: boolean;
  categories?: { name?: string | null; slug?: string | null } | { name?: string | null; slug?: string | null }[] | null;
  category?: string | null;
  category_slug?: string | null;
}

interface Props {
  vendorId: string;
  outlet: {
    id: string;
    name: string;
    address: string | null;
    city: string | null;
    state: string | null;
    phone?: string | null;
    email?: string | null;
    operating_hours?: unknown;
    wheelchair_accessible?: boolean | null;
    pet_friendly?: boolean | null;
    isAccommodationOutlet?: boolean;
    isClosed?: boolean;
  };
  onEdit: () => void;
}

export default function OutletShopPreview({ vendorId, outlet, onEdit }: Props) {
  const { t, i18n } = useTranslation("vendor");
  const locale = isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : "en";
  const [preview, setPreview] = useState<OutletPreviewData | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [vouchers, setVouchers] = useState<OutletRendererVoucher[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const studioHref = `/vendor/outlets/studio?outletId=${encodeURIComponent(outlet.id)}`;

  useEffect(() => {
    let active = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true);
    setError("");

    Promise.all([
      fetch(`/api/vendors/${vendorId}/outlets/${outlet.id}/page`, {
        cache: "no-store",
      }).then(async (response) => {
        const payload = await response.json();
        if (!response.ok)
          throw new Error(payload.error?.message || t("shopPreview.loadPageFailed"));
        return payload.data;
      }),
      outlet.isAccommodationOutlet
        ? fetch(`/api/vendors/${vendorId}/outlets/${outlet.id}/hotel-profile`, {
            cache: "no-store",
          }).then(async (response): Promise<HotelProfileResponse | null> => {
            if (response.status === 409) return null;
            const payload = await response.json();
            if (!response.ok || !payload.data?.isHotel)
              throw new Error(payload.error?.message || t("shopPreview.loadPageFailed"));
            return payload.data as HotelProfileResponse;
          })
        : Promise.resolve(null),
      loadOutletPreviewProductPages<Product>(async (page) => {
        const query = new URLSearchParams({
          outlet_id: outlet.id,
          status: "active",
          review_status: "approved",
          page: String(page),
          pageSize: "24",
        });
        const response = await fetch(
          `/api/vendors/${vendorId}/products?${query.toString()}`,
          { cache: "no-store" },
        );
        const payload = await response.json();
        if (!response.ok)
          throw new Error(payload.error?.message || t("shopPreview.loadProductsFailed"));
        return {
          items: payload.data?.items || [],
          totalPages: Number(payload.data?.pagination?.totalPages),
        };
      }),
      fetch(`/api/vendors/${vendorId}/vouchers?page=1&pageSize=20&status=active`, {
        cache: "no-store",
      })
        .then(async (response) => {
          if (!response.ok) return [] as OutletRendererVoucher[];
          const payload = (await response.json()) as {
            data?: { items?: Array<Record<string, unknown>> };
          };
          const items = Array.isArray(payload.data?.items) ? payload.data.items : [];
          return items
            .filter((item) => !item.outlet_id || item.outlet_id === outlet.id)
            .map((item): OutletRendererVoucher => {
              const discountVal = Number(item.discount_value);
              const minSpendVal = Number(item.min_spend);
              return {
                id: String(item.id ?? ""),
                code: typeof item.code === "string" ? item.code : "",
                name:
                  typeof item.name === "string"
                    ? item.name
                    : typeof item.code === "string"
                      ? item.code
                      : "",
                voucher_type: typeof item.voucher_type === "string" ? item.voucher_type : null,
                discount_value: Number.isFinite(discountVal) ? discountVal : null,
                min_spend: Number.isFinite(minSpendVal) ? minSpendVal : null,
                valid_until: typeof item.valid_until === "string" ? item.valid_until : null,
              };
            })
            .filter((voucher) => Boolean(voucher.id));
        })
        .catch(() => [] as OutletRendererVoucher[]),
    ])
      .then(([page, hotelProfileData, productItems, voucherItems]) => {
        if (!active) return;
        const hotelProfile = hotelProfileData
          ? {
              profile: hotelProfileData.pending ?? hotelProfileData.live,
              amenities: hotelProfileData.amenities,
              state: hotelProfileData.pending ? "pending" as const : hotelProfileData.lastRejection ? "rejected" as const : "live" as const,
              rejectionNote: hotelProfileData.lastRejection?.note ?? null,
            }
          : null;
        setPreview({
          document:
            page?.isPublished && page.published
              ? page.published
              : page?.draft || createDefaultOutletPageDocument(outlet.name),
          isPublished: Boolean(page?.isPublished),
          publishedAt: page?.publishedAt || null,
          hotelProfile,
        });
        setProducts(
          selectPublicOutletPreviewProducts(productItems).map((product) => ({
            ...product,
            base_price: Number(product.base_price),
            category: relationOne(product.categories)?.name ?? product.category ?? null,
            category_slug: relationOne(product.categories)?.slug ?? null,
          })),
        );
        setVouchers(voucherItems);
      })
      .catch((reason) => {
        if (!active) return;
        setError(requestErrorMessage(reason, t("shopPreview.loadPageFailed")));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [outlet.id, outlet.isAccommodationOutlet, outlet.name, t, vendorId]);

  if (loading)
    return (
      <div className="w-full space-y-5">
        <div className="h-24 animate-pulse rounded-2xl bg-[#EEF0F4]" />
        <div className="h-[520px] animate-pulse rounded-2xl bg-[#EEF0F4]" />
      </div>
    );

  if (error)
    return (
      <div className="w-full rounded-2xl border border-[#FECACA] bg-[#FEF2F2] px-5 py-4 text-sm text-[#B91C1C]">
        {error}
      </div>
    );

  if (!preview) return null;

  const hotelProfile = preview.hotelProfile;
  // A closed outlet is not shown to customers, whatever the page itself says.
  const isLive = preview.isPublished && !outlet.isClosed;
  const hotel = hotelProfile?.profile;
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kuala_Lumpur" });
  const staySearch = resolveStaySearch({}, today);
  const rendererOutlet: OutletRendererOutlet = hotelProfile && hotel ? {
    ...outlet,
    address: hotel.address ?? outlet.address,
    city: hotel.city ?? outlet.city,
    state: hotel.state ?? outlet.state,
    country: hotel.country ?? undefined,
    phone: hotel.phone ?? outlet.phone ?? undefined,
    email: hotel.email ?? outlet.email ?? undefined,
    shopPhotos: hotel.photos,
    stay: {
      ...staySearch,
      checkInTime: hotel.checkInTime || null,
      checkOutTime: hotel.checkOutTime || null,
      policies: hotel.policies || null,
      about: hotel.about.trim() || null,
      photos: hotel.photos.map((url) => ({ url })),
      amenities: hotelProfile.amenities
        .filter((amenity) => hotel.amenityCodes.includes(amenity.code))
        .map((amenity) => ({
          code: amenity.code,
          label: locale === "ms" ? amenity.label_ms : locale === "zh-CN" ? amenity.label_zh : amenity.label_en,
          icon: amenity.icon,
        })),
      rating: 0,
      reviews: 0,
    },
  } : outlet;

  return (
    <div className="w-full space-y-5">
      <header className="flex flex-col gap-4 rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] p-5 sm:p-6 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <div className="mb-1.5 inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.16em] text-[#0F1B4C]">
            <Shop2Icon size={15} /> {t("shopPreview.title")}
          </div>
          <h1 className="break-words text-2xl font-bold tracking-tight text-[#111827]">
            {outlet.name}
          </h1>
          <div className="mt-2.5 flex flex-wrap items-center gap-3 text-xs text-[#6B7280]">
            <span className="inline-flex items-center gap-1.5 font-medium text-[#111827]">
              <span
                className={`size-1.5 rounded-full ${isLive ? "bg-[#10B981]" : "bg-[#D97706]"}`}
                aria-hidden="true"
              />
              {outlet.isClosed ? t("shopPreview.closed") : preview.isPublished ? t("shopPreview.published") : t("shopPreview.previewOnly")}
            </span>
            {hotelProfile && (
              <span className="inline-flex items-center gap-1.5 font-medium text-[#4B5563]">
                <span
                  className={`size-1.5 rounded-full ${
                    hotelProfile.state === "pending"
                      ? "bg-[#D97706]"
                      : hotelProfile.state === "rejected"
                        ? "bg-[#DC2626]"
                        : "bg-[#10B981]"
                  }`}
                  aria-hidden="true"
                />
                {t(`shopPreview.hotelProfileStatus.${hotelProfile.state}`)}
              </span>
            )}
            {preview.publishedAt && (
              <span className="tabular-nums">
                {t("shopPreview.liveSince", { date: formatDateTime(preview.publishedAt, locale) })}
              </span>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:justify-end">
          {preview.isPublished ? (
            <a
              href={getOutletShopHref(outlet.id)}
              target="_blank"
              rel="noreferrer"
              className="vp-btn-secondary inline-flex h-10 flex-1 items-center justify-center gap-1.5 px-3.5 text-sm font-semibold sm:flex-none"
            >
              {t("shopPreview.viewPublicShop")} <SquareArrowRightUpIcon size={15} />
            </a>
          ) : (
            <span className="inline-flex h-10 flex-1 items-center justify-center rounded-full border border-[#EEF0F4] bg-[#F8FAFC] px-3.5 text-xs font-medium text-[#6B7280] sm:flex-none">
              {t("shopPreview.publishToGoLive")}
            </span>
          )}
          {hotelProfile && (
            <Link
              href={studioHref}
              className="vp-btn-secondary inline-flex h-10 flex-1 items-center justify-center gap-1.5 px-3.5 text-sm font-semibold text-[#0F1B4C] sm:flex-none"
            >
              <PaletteIcon size={15} aria-hidden="true" />
              {t("shopPreview.openOutletStudio")}
            </Link>
          )}
          <button
            type="button"
            onClick={onEdit}
            className="vp-btn-primary order-first inline-flex h-10 w-full items-center justify-center gap-2 px-4 text-sm font-semibold sm:order-last sm:w-auto"
          >
            <Pen2Icon size={15} />{" "}
            {hotelProfile ? t("shopPreview.editHotelProfile") : t("shopPreview.editShopPage")}
          </button>
        </div>
      </header>

      {!preview.isPublished && (
        <div className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-4 py-3 text-sm text-[#92400E]">
          {t("shopPreview.privatePreview")}
        </div>
      )}

      <section className="overflow-hidden rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF]">
        <div className="flex flex-col gap-1 border-b border-[#EEF0F4] bg-[#F8FAFC] px-5 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#0F1B4C]">
            {t("shopPreview.customerPreview")}
          </p>
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#6B7280]">
            <span className={`size-1.5 rounded-full ${isLive ? "bg-[#10B981]" : "bg-[#D97706]"}`} aria-hidden="true" />
            {outlet.isClosed ? t("shopPreview.closed") : preview.isPublished ? t("shopPreview.liveVersion") : t("shopPreview.draftVersion")}
          </span>
        </div>
        <div className="theme-light w-full bg-[#FFFFFF] text-foreground">
          <OutletPageRenderer
            document={preview.document}
            outlet={rendererOutlet}
            products={products}
            vouchers={vouchers}
            mode="public"
            previewOnly={Boolean(hotelProfile)}
            published={preview.isPublished && preview.document.blocks.length > 0}
          />
        </div>
      </section>
    </div>
  );
}
