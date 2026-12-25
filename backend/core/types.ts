import type { AppLocale } from "@/lib/i18n/locale";
import type { CustomerCapabilitySnapshot } from "@/lib/auth/customer-capabilities";
import type { VerificationFacts } from "@/lib/entitlements/types";

// Shared domain types — the integration contract every member's code imports.
// Ownership: each seed/repo file below is owned by one member (see README).
// Read the type, not the DB shape, when consuming another domain.

export type Role =
  | "customer"
  | "vendor_owner"
  | "outlet_manager"
  | "event_vendor"
  | "admin"
  | "approver"
  | "staff"
  | "super_admin";

export interface User {
  id: string;
  name: string;
  email: string;
  role: Role;
  avatarInitial: string;
  avatarUrl?: string | null;
  city?: string;
  country?: string;
  preferredLocale?: AppLocale;
  phone?: string;
  status?: "active" | "suspended" | "deleted";
  verificationTier: "email_unverified" | "email_verified" | "phone_verified" | "profile_complete" | "kyc_verified";
  verificationFacts?: VerificationFacts;
  entitlementGeneration?: number;
  staffRoleNames?: string[];
  staffPermissionKeys?: import("@/lib/staff-permissions/types").StaffPermissionKey[];
  staffModules?: import("@/lib/staff-permissions/types").StaffModule[];
  vendorId?: string; // set for vendor_owner
  vendorName?: string;
  vendorKind?: "shop" | "event";
  vendorLogoUrl?: string | null;
  outletId?: string; // set for outlet_manager
}

// ─── Contract #1: AuthContext shape ────────────────────────────────────────
export interface AuthState {
  currentUser: User | null;
  roles: Role[];
  activeVendorId?: string;
  activeVendorKind?: "shop" | "event";
  activeOutletIds?: string[];
  capabilities: CustomerCapabilitySnapshot;
  verificationFacts: VerificationFacts | null;
  entitlementGeneration: number;
  staffRoleNames: string[];
  staffPermissionKeys: import("@/lib/staff-permissions/types").StaffPermissionKey[];
  staffModules: import("@/lib/staff-permissions/types").StaffModule[];
}

// ─── Catalogue domain (P2 — Vendor/Outlet/Catalogue) ───────────────────────
export interface VendorSummary {
  id: string;
  name: string;
  status: string; // "pending" | "approved" | "rejected"
  logoUrl: string | null;
  coverUrl: string | null;
  /** "event" vendors sell only at events: never in normal partner lists, only as "Event partners". Absent = shop. */
  kind?: "shop" | "event";
  outlets: {
    id: string;
    name: string;
    city: string;
    state: string;
    operatingHours?: OperatingHours | null;
    currentlyOpen?: boolean;
    badgeSlugs?: string[];
  }[];
}

export interface Outlet {
  id: string;
  vendorId: string;
  vendorName?: string;
  name: string;
  /** Published outlet shop image; absent when the shop has not added one. */
  coverUrl?: string | null;
  /** Curated logo for the outlet's vendor, when available. */
  vendorLogoUrl?: string | null;
  category: string;
  state: string;
  city: string;
  address: string;
  lat: number;
  lng: number;
  hours: string;
  operatingHours?: OperatingHours | null;
  currentlyOpen?: boolean;
  phone?: string;
  verified: boolean;
  open: boolean;
  rating: number;
  reviews: number;
  wheelchairAccessible?: boolean | null; // null = vendor hasn't specified
  petFriendly?: boolean | null;
  foodServiceModes?: ("dine_in" | "takeaway")[];
  badgeSlugs?: string[];
  accommodationTypeSlugs?: string[];
}

export const OPERATING_HOUR_WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
export type OperatingHourWeekday = (typeof OPERATING_HOUR_WEEKDAYS)[number];
export interface OperatingHoursPeriod {
  open?: string;
  close?: string;
}
export interface OperatingHoursDay extends OperatingHoursPeriod {
  closed?: boolean;
  allDay?: boolean;
  periods?: OperatingHoursPeriod[];
}
/** Weekly hours, plus one-off days keyed by Malaysia date ("2026-12-25") that replace that date's weekday. */
export type OperatingHours = Partial<Record<OperatingHourWeekday, OperatingHoursDay>> & { [date: `${number}-${number}-${number}`]: OperatingHoursDay | undefined };

export interface Variant {
  id: string;
  label: string; // e.g. "Adult", "Child"
  priceDelta: number; // added to base price
}

export interface PriceRule {
  id: string;
  productId: string;
  /** The outlet that set the rule; missing on old rules that apply everywhere. */
  outletId?: string;
  ruleType: "date_range" | "group_size" | "weekend" | "peak" | "off_peak" | "bundle" | "tiered";
  label?: string;
  multiplier?: number;
  fixedAmount?: number;
  validFrom?: string;
  validUntil?: string;
  minQuantity?: number;
  bundleProductIds?: string[];
  priority: number;
  createdAt?: string;
  isActive: boolean;
}

export interface BookingSlot {
  id: string;
  activityId: string;
  outletId?: string;
  startsAt: string; // ISO datetime
  endsAt?: string; // ISO datetime
  capacity: number;
  booked: number;
  status?: "available" | "full" | "expired" | string;
  priceOverride?: number;
}

/**
 * A place-bound product's own destination — independent of the outlet that
 * sells it. Only nature/cultural/adventure products carry this; everything
 * else is found through its outlet's location instead. See
 * docs/plans/2026-08-03-0237-dev-explore-discovery-map.md.
 */
export interface PlaceLocation {
  state: string;
  district?: string;
  lat: number;
  lng: number;
}

// ─── Contract #2: Catalogue DTO ────────────────────────────────────────────
export interface Activity {
  id: string;
  vendorId?: string;
  /**
   * Representative outlet. For a product sold at several outlets this is the
   * one chosen for the card (nearest, else cheapest) — `offers` holds them all.
   */
  outletId: string;
  /**
   * Every outlet selling this product, each with its own price. Empty for a
   * single-outlet product, which still uses `outletId` / `price` directly.
   */
  offers?: OutletOffer[];
  name: string;
  category: string;
  description: string;
  image: string | null;
  price: number; // RM base price
  rating: number;
  reviews: number;
  duration: string;
  requiresBooking: boolean;
  variants: Variant[];
  priceRules?: PriceRule[];
  availableStock?: number;
  stockByOutlet?: Record<string, number>;
  /** Outlet id, then variant id. One size can be sold out while another is not. */
  stockByVariant?: Record<string, Record<string, number>>;
  lowStockThreshold?: number;
  aiTag?: string; // static label for now; AI scoring deferred
  hot?: boolean;
  tags?: string[];
  categorySlug?: string; // categories.slug — one of the 4: food/activity/accommodation/retail
  typeSlugs?: string[];  // products.type_slugs — the second taxonomy level (e.g. "nature", "chinese")
  createdAt?: string;    // products.created_at — recency signal
  attributes?: Record<string, unknown>; // category-specific detail fields — see lib/customer/category-details.ts
  isHiddenGem?: boolean;
  isFamilyFriendly?: boolean;
  isCoupleFriendly?: boolean;
  /** The product's own destination coordinate, when it has one — see PlaceLocation. */
  place?: PlaceLocation;
}

/** One outlet's actual listing of a shared vendor product: its own price and state. */
export interface OutletOffer {
  outletId: string;
  price: number;
  status: string;
}

export interface ComputedActivity extends Activity {
  outlet: Outlet;
  distanceKm?: number;
  salesSummary?: { outletCount: number; fromPrice: number };
  /** Set only under Explore's Open now filter: outlets matching the other filters vs. those open now. */
  openNowSummary?: { totalOutletCount: number; openOutletCount: number };
}

/** Trip discovery includes a server-verified purchase eligibility decision. */
export type TripDiscoveryActivity = ComputedActivity & { tripDiscoveryAvailable: boolean };

export interface DiscoveryPropertySummary {
  roomTypeCount: number;
  fromPrice: number;
}

export type SponsoredPlacement = {
  id: string;
  productId: string;
  state: string | null;
  categorySlug: string | null;
  startsAt: string;
  endsAt: string;
  priority: number;
  status: "draft" | "pending_approval" | "approved" | "rejected" | "paused" | "archived";
};

export type DiscoveryResult = ComputedActivity & {
  sponsorship: { placementId: string; label: "Sponsored" } | null;
  property?: DiscoveryPropertySummary;
};

export interface ProductReview {
  id: string;
  rating: number;
  title?: string;
  body?: string;
  createdAt: string;
  authorName: string;
  verifiedPurchase: boolean;
}

// ─── Places domain (Penang place-first navigation) ─────────────────────────
// See docs/plans/2026-08-12-2152-penang-place-model-and-data-reset.md.
// Independent of vendors/outlets/products — places and vendors are two trees
// joined by geography, not a parent/child hierarchy (plan §2 D1).
export type PlaceLevel = "state" | "region" | "poi";
export type PlaceRelation = "admission" | "guide_service" | "addon";
export type PlaceAccessType = "free_public_access" | "free_activity";
export type PlaceInformationalActivityType = "informational_activity" | "informational_paid_activity";

export interface Place {
  id: string;
  parentId: string | null;
  level: PlaceLevel;
  name: string;
  slug: string;
  tagline: string | null;
  intro: string | null;
  imageUrl: string | null;
  state: string;
  district: string | null;
  lat: number;
  lng: number;
  entryFee: number | null; // null = n/a, 0 = free, >0 = RM
  managedByVendorId: string | null;
  detail: { difficulty?: string; duration?: string; bestTime?: string; gettingThere?: string } | null;
}

/** One vendor's product available at a place, with how it relates to the place. */
export interface PlaceProduct {
  product: Activity;
  vendor: VendorSummary;
  relation: PlaceRelation;
}

/** A source-backed free activity at a real place, with no vendor checkout path. */
export interface PlaceAccess {
  id: string;
  placeId: string;
  slug: string;
  title: string;
  description: string;
  accessType: PlaceAccessType;
  sourceTitle: string;
  sourceUrl: string;
  imageSourceUrl: string | null;
  /** Unique bucket-hosted media for this activity; never inherited from the place hero. */
  imageUrl: string | null;
}

/** A source-backed attraction activity with no MYLawatan vendor checkout path. */
export interface PlaceInformationalActivity {
  id: string;
  placeId: string;
  slug: string;
  title: string;
  description: string;
  activityType: PlaceInformationalActivityType;
  priceLabel: string | null;
  sourceTitle: string;
  sourceUrl: string;
  imageSourceUrl: string | null;
  /** Unique bucket-hosted media for this activity; never inherited from the place hero. */
  imageUrl: string | null;
}

/** Customer-safe local discussion attached to a state, region, or place. */
export interface PlaceComment {
  id: string;
  placeId: string;
  body: string;
  createdAt: string;
  authorName: string;
  authorAvatarUrl?: string | null;
  authorInitial: string;
  authorCity?: string | null;
  isAnonymous: boolean;
  canDelete: boolean;
}

export interface PlaceCommentsPage {
  items: PlaceComment[];
  total: number;
}

// ─── Commerce domain (P4 — Cart/Order/Booking/Wallet) ──────────────────────
export type OrderStatus = "DRAFT" | "PENDING_PAYMENT" | "PAID" | "COMPLETED" | "CANCELLED" | "REFUNDED";

export interface CartItem {
  /** Persisted cart_items.id; absent only before the line has been saved. */
  cartItemId?: string;
  activityId: string;
  variantId: string;
  slotId?: string;
  /**
   * Which outlet this line is bought from. A product can be sold at several
   * outlets at different prices, so the outlet is part of the line's identity —
   * without it, "2 laksa from A" and "2 laksa from B" would merge into one line.
   */
  outletId?: string;
  qty: number;
  /** Stay length in nights; only accommodation lines carry more than 1. */
  nights?: number;
  priceOverride?: number;
  /** Required for newly added accommodation lines; null for legacy rows. */
  stayDetails?: StayBookingDetails | null;
}

export interface Voucher {
  platformCap?: number;
  id: string;
  vendorId?: string;
  outletId?: string;
  code: string;
  name?: string;
  type: "percent" | "fixed" | "bogo";
  value: number;
  minSpend: number;
  usageCap: number;
  usageCount: number;
  perCustomerLimit?: number;
  expiresAt: string; // ISO date
  productId?: string;
  buyQuantity?: number;
  freeQuantity?: number;
  claimId?: string;
}

/** Why a voucher takes nothing off. */
export type VoucherProblemCode =
  | "minSpend"
  | "noItems"
  /** Too few pieces for a buy-X-get-Y voucher. */
  | "needMore"
  | "usedUp"
  | "customerLimit"
  | "expired"
  | "coversOrder"
  | "duplicate"
  | "unavailable";
export type VoucherProblem = { code: VoucherProblemCode; missingRm?: number };
export type PricedVoucher = { voucher: Voucher; discount: number; problem?: VoucherProblem };

export interface OrderItem {
  activityId: string;
  activityName: string; // snapshot
  imageUrl?: string; // snapshot
  variantLabel: string; // snapshot
  slotStartsAt?: string; // snapshot
  nights?: number; // stay length; only accommodation lines carry more than 1
  categorySlug?: string;
  stayDetails?: StayBookingDetails;
  unitPrice: number; // snapshot
  qty: number;
  outletId: string;
}

export type StayArrivalWindow = "unknown" | "15:00-18:00" | "18:00-21:00" | "after-21:00";

/** Guest-provided details for one accommodation cart/order line. */
export interface StayBookingDetails {
  primaryGuestName: string;
  additionalGuestNames?: string[];
  adults: number;
  estimatedArrival: StayArrivalWindow;
  specialRequest?: string | null;
}

/** Read-only shape kept for historical orders created before line-level details. */
export interface LegacyStayBookingDetails {
  adults: number;
  estimatedArrival: StayArrivalWindow;
  secondGuestName?: string | null;
  specialRequest?: string | null;
}

export interface Order {
  id: string;
  displayId?: string | null;
  userId: string | null;
  contact?: { email: string | null; name: string | null; phone: string | null };
  stayDetails?: LegacyStayBookingDetails;
  items: OrderItem[];
  subtotal: number;
  discount: number;
  total: number;
  voucherCode?: string;
  status: OrderStatus;
  createdAt: string;
  paymentMethod?: string;
}

export interface Booking {
  id: string;
  orderId: string;
  activityId: string;
  activityName: string;
  outletId: string;
  slotStartsAt?: string;
  nights?: number;
  categorySlug?: string;
  qty: number;
  status: "confirmed" | "checked_in" | "no_show" | "cancelled" | "in_use";
  qrCode: string; // booking id retained as a compatibility payload; customer UI renders a real QR
  passToken?: string;
  policy?: "single_entry" | "multi_entry" | "group_entry";
  entryLimit?: number;
  entriesUsed?: number;
  validFrom?: string;
  validUntil?: string;
}

export type KycSubmissionStatus = "draft" | "pending" | "info_requested" | "approved" | "rejected" | "superseded" | "withdrawn";

export interface CustomerKycSubmission {
  id: string;
  status: KycSubmissionStatus;
  docType: string;
  queuePosition: number | null;
  submittedAt: string;
  reviewedAt: string | null;
  reviewReasonCode: string | null;
  reviewReasonDetail: string | null;
  reviewVersion?: number;
  livenessRequired?: boolean;
}

/** Safe identity fields for displaying another user on a public surface. */
export interface PublicUser {
  id: string;
  name: string;
  avatarUrl?: string;
  city?: string;
  country?: string;
  bio?: string;
  isVerifiedContributor: boolean;
}

export interface ProfileSummary {
  id: string;
  email: string;
  fullName: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  bio: string | null;
  phone: string | null;
  maskedPhone: string | null;
  city: string | null;
  country: string | null;
  cityId: string | null;
  countryCode: string | null;
  citySource: "manual" | "catalogue";
  status: "active" | "suspended" | "deleted";
  tier: User["verificationTier"];
  kycStatus: "unverified" | "pending" | "approved" | "rejected";
  emailVerified: boolean;
  phoneVerified: boolean;
  profileComplete: boolean;
  verification: {
    complete: boolean;
    percentage: 0 | 33 | 67 | 100;
    completedSteps: Array<"identity" | "avatar" | "bio">;
    currentStep: "identity" | "avatar" | "bio" | null;
  };
  profileRichness: {
    percentage: 0 | 20 | 40 | 60 | 80 | 100;
    missing: Array<"full_name" | "avatar" | "bio" | "city" | "country">;
    complete: boolean;
  };
  survey: {
    interests: string[];
    travelStyle: string | null;
    budgetRange: string | null;
    mobilityNeeds: string | null;
    preferredRadiusKm: number | null;
  } | null;
  latestKycReview: {
    status: string;
    reasonCode: string | null;
    reasonDetail: string | null;
    reviewedAt: string | null;
  } | null;
}

export interface AdminKycSubmission {
  id: string;
  userId: string;
  docType: string;
  status: KycSubmissionStatus;
  queuePosition: number | null;
  submittedAt: string;
  reviewedAt: string | null;
  reviewedBy: string | null;
  reviewReasonCode: string | null;
  reviewReasonDetail: string | null;
  documents: { side: "front" | "back" }[];
  ocr: {
    status: "matched" | "mismatch" | "unreadable" | "unavailable";
    holderName: string | null;
    documentNumberLast4: string | null;
    expiryDate: string | null;
    confidence: number | null;
    mismatchFields: string[];
    issuerCountry?: string | null;
    nationality?: string | null;
    mrzStatus?: "valid" | "invalid" | "unreadable" | "unsupported" | null;
    visualComparisonStatus?: "consistent" | "conflict" | "incomplete" | null;
    processedAt: string;
  } | null;
}

export interface AdminKycSubmissionDetail extends AdminKycSubmission {
  precheck?: { status: string; outcome: string | null; updatedAt: string } | null;
  assignedTo: string | null;
  claimedAt: string | null;
  legalIdentity: {
    fullName: string | null;
    email: string | null;
    phone: string | null;
    capturedAt: string | null;
  };
  liveness?: {
    required: boolean;
    status: "not_required" | "missing" | "issued" | "uploaded" | "bound" | "expired" | "abandoned" | "purged";
    challengeVersion: string | null;
    promptSteps: Array<
      | { type: "turn_head"; direction: "left" | "right" }
      | { type: "show_fingers"; count: 2 | 3 | 4 | 5 }
    >;
    recordedAt: string | null;
    mimeType: "video/webm" | "video/mp4" | null;
    byteSize: number | null;
    durationMs: number | null;
    videoAvailable: boolean;
    purgedAt: string | null;
  } | null;
}

export interface AdminKycReviewDetail {
  submission: AdminKycSubmissionDetail;
  customer: {
    id: string;
    name: string;
    email: string;
    avatarInitial: string;
  };
  assignment: {
    reviewVersion: number;
    assignedTo: string | null;
    claimedAt: string | null;
    isAssignedToCurrentUser: boolean;
    canDecide: boolean;
  };
  reviewEvents: Array<{
    id: string;
    fromStatus: string;
    toStatus: string;
    action: 'approve' | 'reject' | 'request_info';
    actorId: string | null;
    actorRole: string;
    reasonCategory: string | null;
    internalNote: string | null;
    customerMessage: string | null;
    createdAt: string;
  }>;
}

/** @deprecated Use CustomerKycSubmission or AdminKycSubmission at the relevant boundary. */
export type KycSubmission = AdminKycSubmission;

// ─── Identity/Chat domain (P1) ──────────────────────────────────────────────
export interface ChatThread {
  id: string;
  customerId: string;
  outletId: string;
  vendorId: string;
  lastMessageAt: string;
}

export interface ChatMessage {
  id: string;
  threadId: string;
  senderId: string;
  senderRole: "customer" | "vendor";
  text: string;
  sentAt: string;
  /** Storage path in the chat-attachments bucket, not a URL — sign it before rendering. */
  attachmentUrl?: string;
  /** Id of the message this one is quoting, if any. */
  replyToId?: string;
  /** Product/activity this message references — set on the "Re: <activity>" context chip. */
  contextProductId?: string;
  /** Server-built display snapshot for a context card (product being inquired about, or an order a vendor attached). */
  context?: ChatMessageContext;
}

export interface ChatMessageContext {
  type: "product" | "order";
  id: string;
  title: string;
  subtitle?: string;
  imageUrl?: string | null;
  href?: string;
  /** Order cards only: lets each reader see the line in their own language. Cards sent before this exist without it. */
  order?: { items: number; total: number; status: string };
}

export interface Notification {
  id: string;
  userId: string;
  text: string;
  read: boolean;
  createdAt: string;
}

export interface SupportTicket {
  id: string;
  userId: string;
  category: string;
  subject: string;
  status: "open" | "resolved";
  createdAt: string;
}

export interface AuditLog {
  id: string;
  actorId: string;
  action: string;
  targetType: string;
  targetId: string;
  note?: string;
  before?: unknown;
  after?: unknown;
  createdAt: string;
}

// ─── Discovery/Growth domain (P3) ───────────────────────────────────────────
export interface VendorRecommendation {
  id: string;
  submittedBy: string;
  name: string;
  category: string;
  state: string;
  status: "pending" | "changes_requested" | "approved" | "invited" | "claimed" | "onboarding" | "vendor_pending_review" | "rejected" | "converted";
  qualityScore: number;
  duplicate: boolean;
  /** Present when the public author is still active and visible. */
  author?: PublicUser;
}

export interface WithdrawalRequest {
  id: string;
  userId: string;
  amount: number;
  destination: string;
  status: "pending" | "pending_second_approval" | "approved" | "rejected" | "processing" | "hold" | "overdue" | "completed" | "failed" | "paid";
  requiresDualApproval: boolean;
  createdAt: string;
}

export interface WalletTransaction {
  id: string;
  userId: string;
  walletId: string | null;
  orderId: string | null;
  /** The number shops and customers see, such as ORD-1061. */
  orderReference?: string | null;
  withdrawalId: string | null;
  type: string;
  amount: number;
  bucket: string;
  direction: "credit" | "debit";
  note: string | null;
  createdAt: string;
}

// ─── Domain event helper (Contract #5) ──────────────────────────────────────
export type DomainEventName =
  | "order.paid"
  | "order.completed"
  | "withdrawal.reviewed"
  | "recommendation.converted";

export interface DomainEvent<T = unknown> {
  name: DomainEventName;
  payload: T;
  at: string;
}
