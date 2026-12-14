import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ComputedActivity } from '@/backend/core/types';
import type { DiscoveryActivityData } from '@/backend/domains/catalogue';
import { prepareExternalText } from '@/lib/chatbot/pii';

const mocks = vi.hoisted(() => ({
  searchActivities: vi.fn(),
  searchExploreActivities: vi.fn(),
  callGemini: vi.fn(),
  getOpenMeteoForecast: vi.fn(),
}));
vi.mock('@/backend/supabase', () => ({ supabase: {} }));
vi.mock('@/backend/domains/catalogue', () => ({ searchActivities: mocks.searchActivities, searchExploreActivities: mocks.searchExploreActivities }));
vi.mock('@/lib/admin-ai/gemini', () => ({ callGemini: mocks.callGemini }));
vi.mock('@/lib/weather/open-meteo', () => ({ getOpenMeteoForecast: mocks.getOpenMeteoForecast }));

const { generateTripSuggestions, getTripCopilotCandidates, resolveTripSuggestionScope } = await import('../trip-copilot');

beforeEach(() => vi.clearAllMocks());

function activity(overrides: Partial<ComputedActivity> = {}): ComputedActivity {
  return {
    id: 'p1',
    outletId: 'o1',
    name: 'Penang Hill Funicular',
    category: 'Nature',
    categorySlug: 'activity',
    description: 'Ride to the summit.',
    image: 'https://example.com/hill.jpg',
    price: 30,
    rating: 4.6,
    reviews: 120,
    duration: '2h',
    requiresBooking: true,
    variants: [],
    isHiddenGem: false,
    outlet: { id: 'o1', vendorId: 'v1', name: 'Penang Hill', category: 'activity', state: 'Penang', city: 'George Town', address: '', lat: 5.4141, lng: 100.3288 } as ComputedActivity['outlet'],
    ...overrides,
  } as ComputedActivity;
}

describe('getTripCopilotCandidates', () => {
  it('maps real catalogue listings into candidates, filtered by state and sorted by rating', async () => {
    mocks.searchExploreActivities.mockResolvedValue([activity()]);

    const result = await getTripCopilotCandidates({ state: 'Penang' }, {} as never);

    expect(mocks.searchExploreActivities).toHaveBeenCalledWith({ state: 'Penang', categorySlug: null, sort: 'rating_desc' }, {});
    expect(result).toEqual([{
      productId: 'p1',
      outletId: 'o1',
      name: 'Penang Hill Funicular',
      category: 'Nature',
      categorySlug: 'activity',
      price: 30,
      rating: 4.6,
      reviews: 120,
      description: 'Ride to the summit.',
      image: 'https://example.com/hill.jpg',
      requiresBooking: true,
      state: 'Penang',
      isHiddenGem: false,
      lat: 5.4141,
      lng: 100.3288,
      weatherSensitivity: 'unknown',
    }]);
  });

  it('prefers the listing\'s own place state and coordinate over its outlet\'s', async () => {
    mocks.searchActivities.mockResolvedValue([activity({ place: { state: 'Langkawi', lat: 6.35, lng: 99.8 } })]);

    const [result] = await getTripCopilotCandidates({}, {} as never);

    expect(result.state).toBe('Langkawi');
    expect(result.lat).toBe(6.35);
    expect(result.lng).toBe(99.8);
  });

  it('classifies real weather sensitivity from the activity\'s own attributes/typeSlugs', async () => {
    mocks.searchActivities.mockResolvedValue([
      activity({ id: 'p-outdoor', attributes: { indoorOutdoor: 'outdoor' } }),
      activity({ id: 'p-indoor', attributes: { indoorOutdoor: 'indoor' } }),
    ]);

    const result = await getTripCopilotCandidates({}, {} as never);

    expect(result.find((c) => c.productId === 'p-outdoor')?.weatherSensitivity).toBe('weather_sensitive');
    expect(result.find((c) => c.productId === 'p-indoor')?.weatherSensitivity).toBe('not_weather_sensitive');
  });

  it('excludes listings already in the trip', async () => {
    mocks.searchActivities.mockResolvedValue([activity({ id: 'p1' }), activity({ id: 'p2', name: 'Other' })]);

    const result = await getTripCopilotCandidates({ excludeProductIds: ['p1'] }, {} as never);

    expect(result).toHaveLength(1);
    expect(result[0].productId).toBe('p2');
  });

  it('excludes catalogue entries without valid real coordinates from map batches', async () => {
    mocks.searchActivities.mockResolvedValue([
      activity({ id: 'valid' }),
      activity({ id: 'invalid', place: { state: 'Penang', lat: 91, lng: 100 } }),
    ]);

    const result = await getTripCopilotCandidates({}, {} as never);

    expect(result.map((candidate) => candidate.productId)).toEqual(['valid']);
  });

  it('caps candidates at 12 even if the catalogue query returns more', async () => {
    mocks.searchActivities.mockResolvedValue(Array.from({ length: 20 }, (_, i) => activity({ id: `p${i}`, name: `Listing ${i}` })));

    const result = await getTripCopilotCandidates({}, {} as never);

    expect(result).toHaveLength(12);
  });

  it('allows a bounded batch request to retrieve up to 30 grounded candidates', async () => {
    mocks.searchActivities.mockResolvedValue(Array.from({ length: 30 }, (_, i) => activity({ id: `p${i}`, name: `Listing ${i}` })));

    const result = await getTripCopilotCandidates({ limit: 30 }, {} as never);

    expect(result).toHaveLength(30);
  });

  it('splits one bounded catalogue result across requested categories', async () => {
    mocks.searchActivities.mockResolvedValue([
      activity({ id: 'activity-1', categorySlug: 'activity' }),
      activity({ id: 'food-1', category: 'Food', categorySlug: 'food' }),
      activity({ id: 'hotel-1', category: 'Accommodation', categorySlug: 'accommodation' }),
    ]);

    const result = await getTripCopilotCandidates({ categorySlugs: ['activity', 'food'], limit: 30 }, {} as never);

    expect(mocks.searchActivities).toHaveBeenCalledTimes(1);
    expect(result.map((candidate) => candidate.productId)).toEqual(['activity-1', 'food-1']);
  });

  it('returns an empty list when nothing real matches', async () => {
    mocks.searchExploreActivities.mockResolvedValue([]);

    const result = await getTripCopilotCandidates({ state: 'Sabah' }, {} as never);

    expect(result).toEqual([]);
  });

  it('uses outlet-scoped discovery when a state is explicit so shared products choose a matching outlet', async () => {
    mocks.searchExploreActivities.mockResolvedValue([activity()]);

    const result = await getTripCopilotCandidates({ state: 'Penang', categorySlug: 'food' }, {} as never);

    expect(mocks.searchExploreActivities).toHaveBeenCalledWith({ state: 'Penang', categorySlug: 'food', sort: 'rating_desc' }, {});
    expect(mocks.searchActivities).not.toHaveBeenCalled();
    expect(result[0].state).toBe('Penang');
  });

  it('searches near the current day anchor before ranking batch candidates', async () => {
    const near = { lat: 5.42, lng: 100.33 };
    mocks.searchActivities.mockResolvedValue([activity()]);

    await getTripCopilotCandidates({ near, categorySlug: 'food' }, {} as never);

    expect(mocks.searchActivities).toHaveBeenCalledWith({ state: null, categorySlug: 'food', sort: 'distance_asc', near }, {});
  });

  it('uses provided cached discovery data without calling DB loaders', async () => {
    const actualCatalogue = await vi.importActual<typeof import('@/backend/domains/catalogue')>('@/backend/domains/catalogue');
    mocks.searchExploreActivities.mockImplementationOnce(actualCatalogue.searchExploreActivities);
    mocks.searchActivities.mockImplementationOnce(actualCatalogue.searchActivities);

    const discoveryData: DiscoveryActivityData = {
      activities: [
        {
          id: 'cached-penang-food',
          vendorId: 'v1',
          outletId: 'o-penang',
          name: 'Char Kuey Teow',
          category: 'Food',
          categorySlug: 'food',
          description: 'Charcoal fried noodles.',
          image: null,
          price: 12,
          rating: 4.9,
          reviews: 88,
          duration: '1h',
          requiresBooking: false,
          variants: [],
          createdAt: '2026-01-01T00:00:00.000Z',
        },
        {
          id: 'cached-kl-activity',
          vendorId: 'v1',
          outletId: 'o-kl',
          name: 'KL Walk',
          category: 'Activities',
          categorySlug: 'activity',
          description: 'City tour.',
          image: null,
          price: 20,
          rating: 4.5,
          reviews: 20,
          duration: '2h',
          requiresBooking: false,
          variants: [],
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      ],
      outlets: [
        {
          id: 'o-penang',
          vendorId: 'v1',
          vendorName: 'Hawker',
          name: 'Penang Stall',
          category: 'Food',
          state: 'Penang',
          city: 'George Town',
          address: '',
          lat: 5.4141,
          lng: 100.3288,
          hours: '',
          currentlyOpen: true,
          verified: true,
          open: true,
          rating: 4.9,
          reviews: 88,
        },
        {
          id: 'o-kl',
          vendorId: 'v1',
          vendorName: 'Guide',
          name: 'KL Hub',
          category: 'Activities',
          state: 'Kuala Lumpur',
          city: 'Kuala Lumpur',
          address: '',
          lat: 3.14,
          lng: 101.69,
          hours: '',
          currentlyOpen: true,
          verified: true,
          open: true,
          rating: 4.5,
          reviews: 20,
        },
      ],
    };
    const throwingDb = {
      from: () => {
        throw new Error('DB loaders must not be called when discoveryData is provided');
      },
    } as never;

    const scoped = await getTripCopilotCandidates({ state: 'Penang', categorySlug: 'food' }, throwingDb, { discoveryData });
    expect(scoped.map((item) => item.productId)).toEqual(['cached-penang-food']);
    expect(mocks.searchExploreActivities).toHaveBeenCalledWith(
      { state: 'Penang', categorySlug: 'food', sort: 'rating_desc' },
      throwingDb,
      discoveryData,
    );

    const unscoped = await getTripCopilotCandidates({ categorySlug: 'activity' }, throwingDb, { discoveryData });
    expect(unscoped.map((item) => item.productId)).toEqual(['cached-kl-activity']);
    expect(mocks.searchActivities).toHaveBeenCalledWith(
      { state: null, categorySlug: 'activity', sort: 'rating_desc' },
      throwingDb,
      undefined,
      discoveryData,
    );
  });
});

describe('resolveTripSuggestionScope', () => {
  it.each([
    ['沙巴美食', 'Penang weekend', { state: 'Sabah', categorySlug: 'food', ambiguousStates: [] }],
    ['Sabah food', 'Penang weekend', { state: 'Sabah', categorySlug: 'food', ambiguousStates: [] }],
    ['makanan di Sabah', 'Penang weekend', { state: 'Sabah', categorySlug: 'food', ambiguousStates: [] }],
    ['', '沙巴之旅', { state: 'Sabah', categorySlug: null, ambiguousStates: [] }],
    ['沙巴与槟城美食', 'Penang weekend', { state: null, categorySlug: 'food', ambiguousStates: ['Penang', 'Sabah'] }],
  ])('resolves explicit scope from %s and title %s', (preference, tripName, expected) => {
    expect(resolveTripSuggestionScope(preference, tripName)).toEqual(expected);
  });

  it('lets an explicit preference state override a state inferred from the trip title', () => {
    expect(resolveTripSuggestionScope('Sabah hotel', 'Penang Weekend')).toMatchObject({ state: 'Sabah', categorySlug: 'accommodation' });
  });

  it('keeps an explicit selectedState when neither preference nor trip title names a state', () => {
    expect(resolveTripSuggestionScope('local food', 'Weekend Trip', 'Penang')).toEqual({
      state: 'Penang',
      categorySlug: 'food',
      ambiguousStates: [],
    });
  });
});

describe('generateTripSuggestions prompt aliasing & PII scrubbing', () => {
  it('sends opaque alias IDs instead of UUIDs, scrubs phone/address tokens, and maps back to real productIds', async () => {
    const uuidId = '12345678-1234-4123-8123-123456789012';
    mocks.getOpenMeteoForecast.mockResolvedValue({
      availability: 'unavailable',
      provider: 'open_meteo',
      latitude: 5.41,
      longitude: 100.33,
      timezone: 'Asia/Kuala_Lumpur',
      date: '2026-08-15',
      fetchedAt: new Date().toISOString(),
      stale: false,
      evidence: null,
      hours: [],
    });
    mocks.callGemini.mockResolvedValueOnce(JSON.stringify({
      suggestions: [{ productId: '1', message: 'Great heritage lunch stop.' }],
    }));

    const result = await generateTripSuggestions(
      { name: 'Penang Trip', startDate: '2026-08-15', endDate: '2026-08-15' },
      [{
        productId: uuidId,
        outletId: '87654321-4321-4321-8321-210987654321',
        name: 'Kopitiam Heritage',
        category: 'Food',
        categorySlug: 'food',
        price: 15,
        rating: 4.8,
        reviews: 95,
        description: 'Visit 12 Jalan Campbell, George Town 10100 or call 012-3456789 / 04-261 2345 for classic toast.',
        image: null,
        requiresBooking: false,
        state: 'Penang',
        isHiddenGem: false,
        lat: 5.4141,
        lng: 100.3288,
        weatherSensitivity: 'not_weather_sensitive',
      }],
      'en',
      'local food',
    );

    expect(mocks.callGemini).toHaveBeenCalledTimes(1);
    const [, userText] = mocks.callGemini.mock.calls[0];
    expect(userText).not.toContain(uuidId);
    expect(userText).not.toContain('012-3456789');
    expect(userText).not.toContain('04-261 2345');
    expect(userText).not.toContain('12 Jalan Campbell');
    expect(userText).not.toContain('10100');
    expect(prepareExternalText(userText).allowed).toBe(true);

    const payload = JSON.parse(userText);
    expect(payload.candidates[0].productId).toBe('1');
    expect(result).toEqual({
      mode: 'llm',
      suggestions: [{
        productId: uuidId,
        productName: 'Kopitiam Heritage',
        message: 'Great heritage lunch stop.',
      }],
    });
  });

  it('uses maxOutputTokens 1400 when limit exceeds 5', async () => {
    mocks.getOpenMeteoForecast.mockResolvedValue({
      availability: 'unavailable',
      provider: 'open_meteo',
      latitude: 5.41,
      longitude: 100.33,
      timezone: 'Asia/Kuala_Lumpur',
      date: '2026-08-15',
      fetchedAt: new Date().toISOString(),
      stale: false,
      evidence: null,
      hours: [],
    });
    const candidates = Array.from({ length: 6 }, (_, index) => ({
      productId: `12345678-1234-4123-8123-12345678901${index}`,
      outletId: `o-${index}`,
      name: `Spot ${index}`,
      category: 'Food',
      price: 10,
      rating: 4.5,
      reviews: 10,
      description: 'Tasty spot.',
      image: null,
      requiresBooking: false,
      state: 'Penang',
      isHiddenGem: false,
      lat: 5.41,
      lng: 100.33,
      weatherSensitivity: 'unknown' as const,
    }));
    mocks.callGemini.mockResolvedValueOnce(JSON.stringify({
      suggestions: candidates.map((_, index) => ({ productId: String(index + 1), message: 'Recommended.' })),
    }));

    await generateTripSuggestions(
      { name: 'Penang Trip', startDate: '2026-08-15', endDate: '2026-08-15' },
      candidates,
      'en',
      '',
      { limit: 8 },
    );

    expect(mocks.callGemini).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(String),
      expect.objectContaining({ maxOutputTokens: 1400 }),
    );
  });
});
