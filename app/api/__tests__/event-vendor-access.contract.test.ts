import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// Event vendors (vendors.kind = 'event') own their vendor row, so the
// ownership check in authorizeVendor would let them into every vendor route.
// authorizeVendor therefore rejects them unless a route opts in with
// { allowEventVendor: true }. This contract makes every opt-in deliberate.

/** Routes an event vendor needs: application documents, event registration, pickup, scan history, invitations, notifications. */
const EVENT_VENDOR_ALLOWED = [
  "app/api/notifications/read-all/route.ts",
  "app/api/notifications/route.ts",
  "app/api/vendors/[vendorId]/announcements/[id]/read/route.ts",
  "app/api/vendors/[vendorId]/announcements/read/route.ts",
  "app/api/vendors/[vendorId]/announcements/route.ts",
  "app/api/vendors/[vendorId]/campaign-listings/[listingId]/route.ts",
  "app/api/vendors/[vendorId]/campaign-registrations/[id]/route.ts",
  "app/api/vendors/[vendorId]/campaign-registrations/[id]/withdraw/route.ts",
  "app/api/vendors/[vendorId]/campaign-registrations/route.ts",
  "app/api/vendors/[vendorId]/event-orders/route.ts",
  "app/api/vendors/[vendorId]/event-promotions/upload/route.ts",
  "app/api/vendors/[vendorId]/event-staff/[locationId]/members/[memberId]/route.ts",
  "app/api/vendors/[vendorId]/event-staff/[locationId]/route.ts",
  "app/api/vendors/[vendorId]/onboarding/documents/route.ts",
  "app/api/vendors/[vendorId]/pickup-slots/[slotId]/route.ts",
  "app/api/vendors/[vendorId]/pickup-slots/route.ts",
  "app/api/vendors/[vendorId]/redemptions/route.ts",
  "app/api/vendors/[vendorId]/scanner/fulfil-event-pickup/route.ts",
  "app/api/vendors/[vendorId]/scanner/resolve/route.ts",
  "app/api/vendors/[vendorId]/suspension-appeal/route.ts",
];

/**
 * Vendor routes that do not go through authorizeVendor, with why an event
 * vendor reaching them is safe. New routes here need a reviewed reason.
 */
const NOT_AUTHORIZE_VENDOR = {
  "app/api/vendor/claim/route.ts": "claims an invite; picks the claim RPC from the invite's kind on the server",
  "app/api/vendor/revenue-assistant/route.ts": "read-only, scoped to the caller's own vendor",
  "app/api/vendor/settlements/route.ts": "the event vendor's own wallet settlements",
  "app/api/vendor/share-analytics/route.ts": "read-only, scoped to the caller's own vendor",
  "app/api/vendors/[vendorId]/reviews/route.ts": "public read-only: visible reviews and rating counts for an approved vendor page; no writes or private data",
  "app/api/vendors/route.ts": "registers a shop vendor; one vendor per owner is enforced by the RPC",
} as const;

const root = process.cwd();
const read = (file: string) => readFileSync(resolve(root, file), "utf8");

function routeFiles(directory: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(resolve(root, directory), { withFileTypes: true })) {
    const path = `${directory}/${entry.name}`;
    if (entry.isDirectory()) {
      if (entry.name !== "__tests__") files.push(...routeFiles(path));
    } else if (entry.name === "route.ts") {
      files.push(path);
    }
  }
  return files;
}

const apiRoutes = routeFiles("app/api");
const callsAuthorize = (source: string) => /\bauthorize(?:Vendor|Outlet)(?:ProductWrite)?\(/.test(source);

describe("event vendor API access contract", () => {
  it("opts in exactly the allowlisted routes", () => {
    const optedIn = apiRoutes.filter((file) => read(file).includes("allowEventVendor: true")).sort();
    expect(optedIn).toEqual([...EVENT_VENDOR_ALLOWED].sort());
  });

  it("keeps every allowlisted route behind authorizeVendor", () => {
    for (const file of EVENT_VENDOR_ALLOWED) {
      expect(callsAuthorize(read(file)), file).toBe(true);
    }
  });

  it("classifies every vendor route", () => {
    const vendorRoutes = apiRoutes.filter((file) => file.startsWith("app/api/vendors/") || file.startsWith("app/api/vendor/"));
    const unclassified = vendorRoutes.filter((file) => !callsAuthorize(read(file)) && !(file in NOT_AUTHORIZE_VENDOR));
    expect(unclassified).toEqual([]);
    for (const file of Object.keys(NOT_AUTHORIZE_VENDOR)) {
      expect(vendorRoutes, file).toContain(file);
    }
  });

  it("rejects event vendors in authorizeVendor unless the route opts in", () => {
    const source = read("lib/vendor-authorization.ts");
    expect(source).toMatch(/\.select\('id,owner_id,status,kind'\)/);
    expect(source).toMatch(/vendor\?\.kind === 'event' && !options\.allowEventVendor/);
    expect(source).toMatch(/scopedVendor\?\.kind === 'event' && !options\.allowEventVendor/);
  });
});

// A suspended vendor's owner may view the account and complete orders that
// customers already paid for. authorizeVendor refuses them on every handler
// that does not opt in, so a new write starts closed and a new read has to
// opt in or be listed here with its reason.
const SUSPENDED_OWNER_CLOSED_READS = {
  "vendors/[vendorId]/outlets/[outletId]/calendar.ics": "a feed for other calendars, off while the shop is closed",
} as const;

const SUSPENDED_OWNER_ALLOWED = [
  "PATCH notifications/[id]/read",
  "POST notifications/read-all",
  ...[
    // A suspended shop can answer the suspension
    "POST suspension-appeal",
    "POST onboarding/documents",
    // Mark as read
    "POST announcements/[id]/read",
    "POST announcements/read",
    // Paid orders, and leaving an event
    "POST batch",
    "POST bookings/[bookingId]/checkin",
    "POST campaign-registrations/[id]/withdraw",
    "POST orders/[orderItemId]/fulfil",
    "POST scanner/fulfil-event-pickup",
    "POST scanner/fulfil-food-order",
    "POST scanner/fulfil-retail-pickup",
    "POST scanner/resolve",
  ].map((handler) => handler.replace(" ", " vendors/[vendorId]/")),
];

describe("suspended vendor owner API access contract", () => {
  const routeName = (file: string) => file.replace("app/api/", "").replace("/route.ts", "");
  const split = (file: string) => read(file).split(/^export async function (?=(?:GET|POST|PUT|PATCH|DELETE)\b)/m);

  it("opts in exactly the allowlisted writes", () => {
    const optedIn = apiRoutes.flatMap((file) => {
      const [helpers, ...handlers] = split(file);
      expect(helpers, `${file}: opt in inside each handler, not in a shared helper`).not.toContain("allowSuspended");
      return handlers
        .filter((handler) => handler.includes("allowSuspended") && !handler.startsWith("GET"))
        .map((handler) => `${handler.match(/^[A-Z]+/)![0]} ${routeName(file)}`);
    });
    expect(optedIn.sort()).toEqual([...SUSPENDED_OWNER_ALLOWED].sort());
  });

  it("opts in every read, except the closed ones", () => {
    const closed = apiRoutes
      .filter((file) => callsAuthorize(read(file)) && /^export\b.*\bGET\b/m.test(read(file)))
      .filter((file) => !split(file).slice(1).some((handler) => handler.startsWith("GET") && handler.includes("allowSuspended: true")))
      .map((file) => `GET ${routeName(file)}`);
    expect(closed.sort()).toEqual(Object.keys(SUSPENDED_OWNER_CLOSED_READS).map((route) => `GET ${route}`).sort());
  });
});

// A page names its shop in a header that one module adds and one function reads. A second reader, or a
// choice shared by all tabs, would bring back saves that reach the shop of another tab.
describe("shop of a tab contract", () => {
  const sources = (directory: string): string[] => readdirSync(resolve(root, directory), { withFileTypes: true }).flatMap((entry) => {
    const path = `${directory}/${entry.name}`;
    if (entry.isDirectory()) return entry.name === "__tests__" ? [] : sources(path);
    return /\.tsx?$/.test(entry.name) && !entry.name.includes(".test.") ? [path] : [];
  });

  it("has one writer and one reader, and no shared cookie", () => {
    const files = ["app", "components", "hooks", "lib", "backend"].flatMap(sources);
    expect(files.filter((file) => /TAB_SHOP_HEADER|x-mw-shop/.test(read(file))).sort()).toEqual([
      "lib/vendor/tab-shop.ts", "lib/vendor/workspace-key.ts", "lib/vendor/workspace.ts",
    ]);
    expect(files.filter((file) => read(file).includes("mw_workspace"))).toEqual([]);
  });
});
