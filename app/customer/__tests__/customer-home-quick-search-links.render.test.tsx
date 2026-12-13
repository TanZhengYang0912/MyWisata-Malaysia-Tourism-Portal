import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { MALAYSIA_DESTINATIONS } from "@/lib/customer/malaysia-destinations";

vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key === "ui.guest.discoverMalaysia" ? "Discover Malaysia" : key,
  }),
}));
vi.mock("@/components/providers/auth", () => ({ useAuth: () => ({ currentUser: null }) }));
vi.mock("@/components/providers/saved-destinations", () => ({
  useSavedDestinations: () => ({ savedStates: new Set<string>(["Penang"]), toggleSaved: vi.fn() }),
}));
vi.mock("@/components/customer/use-customer-capability-gate", () => ({
  useCustomerCapabilityGate: () => () => true,
}));
vi.mock("@/components/customer/activity-card", () => ({ ActivityCard: () => null }));
vi.mock("@/components/customer/save-toggle-button", () => ({
  SaveToggleButton: ({ children, appearance: _appearance, saved, iconSize: _iconSize, ...buttonProps }: React.ButtonHTMLAttributes<HTMLButtonElement> & { appearance?: string; saved?: boolean; iconSize?: number }) => <button {...buttonProps} type="button" aria-pressed={saved}>{children}</button>,
}));
vi.mock("@/components/customer/promotion-campaign-spotlight", () => ({ PromotionCampaignSpotlight: () => null }));

import {
  CustomerHomeClient,
  HOME_DESTINATION_IMAGE_OVERRIDES,
} from "@/app/customer/customer-home-client";

describe("customer home state row", () => {
  it("renders the state heading as the page title without an event and removes typed search and shortcut content", () => {
    const renderErrors: unknown[][] = [];
    const consoleError = vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
      renderErrors.push(args);
    });
    const markup = renderToStaticMarkup(
      <CustomerHomeClient highlightItems={[]} forYouItems={[]} />,
    );
    const unexpectedRenderErrors = renderErrors.filter(
      ([message, ...values]) => !(
        String(message).includes("non-boolean attribute") && values.includes("jsx")
      ),
    );
    consoleError.mockRestore();

    expect(unexpectedRenderErrors).toEqual([]);
    // No event hero: the states heading is the page h1.
    expect(markup).toMatch(/<h1 id="home-states-heading"[^>]*>ui\.home\.exploreByState<\/h1>/);
    expect(markup).not.toContain("Discover Malaysia");
    expect(markup).not.toContain("ui.home.exploreDestinations");
    expect(markup).not.toContain("ui.home.searchAria");
    expect(markup).not.toContain("ui.home.startExploring");
    expect(markup).not.toContain("ui.home.quickSearches");
    expect(markup).not.toContain("ui.home.destinationCount");
    expect(markup).not.toContain("ui.home.experienceCount");

    const destinationCarousel = markup.match(
      /<nav aria-label="ui\.home\.destinationCarousel"[\s\S]*?<\/nav>/,
    )?.[0] ?? "";
    const firstPageDestinations = ["Kuala Lumpur", "Penang", "Sabah", "Melaka"];
    const destinationPositions = firstPageDestinations.map((destination) =>
      destinationCarousel.indexOf(`>${destination}</span>`),
    );

    expect(destinationCarousel).not.toMatch(/>01<\/span> <span[^>]*>\/<\/span> 04/);
    expect(destinationCarousel).toContain('aria-label="ui.map.previous"');
    expect(destinationCarousel).toContain('aria-label="ui.map.next"');
    expect(destinationCarousel).toContain('aria-label="ui.home.destinationCarouselControls"');
    expect(destinationCarousel).not.toContain('aria-label="ui.home.viewDestination"');
    expect(destinationCarousel.match(/<a\b(?=[^>]*href="\/customer\/destination\/)(?=[^>]*class="group block)[^>]*>/g)).toHaveLength(MALAYSIA_DESTINATIONS.length);
    expect(destinationPositions.every((position) => position >= 0)).toBe(true);
    expect(destinationPositions).toEqual([...destinationPositions].sort((left, right) => left - right));
  });

  it("offers a direct Saved toggle on every visible state card", () => {
    const markup = renderToStaticMarkup(
      <CustomerHomeClient highlightItems={[]} forYouItems={[]} />,
    );
    const destinationCarousel = markup.match(
      /<nav aria-label="ui\.home\.destinationCarousel"[\s\S]*?<\/nav>/,
    )?.[0] ?? "";
    const saveLabels = Array.from(
      destinationCarousel.matchAll(/aria-label="(ui\.map\.(?:saveToAtlas|savedToAtlas))"/g),
      ([, label]) => label,
    );

    expect(saveLabels).toHaveLength(MALAYSIA_DESTINATIONS.length);
    expect(saveLabels[0]).toBe("ui.map.saveToAtlas");
    expect(saveLabels[1]).toBe("ui.map.savedToAtlas");
  });

  it("uses the refreshed local photography for the first four destinations", () => {
    const markup = renderToStaticMarkup(
      <CustomerHomeClient highlightItems={[]} forYouItems={[]} />,
    );

    expect(markup).toContain("kuala-lumpur-home.webp");
    expect(markup).toContain("penang-home.webp");
    expect(markup).toContain("sabah-home.webp");
    expect(markup).toContain("melaka-home.webp");
    expect(markup).not.toContain("penang-george-town.webp");
    expect(markup).not.toContain("sabah-mount-kinabalu.webp");
    expect(markup).not.toContain("melaka-a-famosa.webp");
  });

  it("maps every Malaysia destination to a storage homepage image", () => {
    const states = MALAYSIA_DESTINATIONS.map(({ state }) => state).sort();
    const mappedStates = Object.keys(HOME_DESTINATION_IMAGE_OVERRIDES).sort();

    expect(mappedStates).toEqual(states);

    for (const imagePath of Object.values(HOME_DESTINATION_IMAGE_OVERRIDES)) {
      expect(imagePath).toContain("/storage/v1/object/public/place-images/malaysia/");
      expect(imagePath).toMatch(/-home\.webp$/);
    }
  });

  it("requests every destination card image at its responsive rail width", () => {
    const markup = renderToStaticMarkup(
      <CustomerHomeClient highlightItems={[]} forYouItems={[]} />,
    );
    const destinationImages = Array.from(
      markup.matchAll(/<a\b(?=[^>]*href="\/customer\/destination\/)[^>]*><span[^>]*><img\b[^>]*>/g),
      ([image]) => image,
    );

    expect(destinationImages).toHaveLength(MALAYSIA_DESTINATIONS.length);
    expect(destinationImages.every((image) => image.includes(
      'sizes="(min-width: 1420px) 339px, (min-width: 1024px) calc(25vw - 16px), (min-width: 640px) calc(50vw - 48px), calc(50vw - 32px)"',
    ))).toBe(true);
  });
});
