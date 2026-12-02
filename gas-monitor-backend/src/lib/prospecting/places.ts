/**
 * Lead finder: where businesses come from. Google Places Text Search (New) when
 * GOOGLE_PLACES_API_KEY is set; a stub, clearly marked TEST, for local development only
 * (PROSPECTING_PLACES_PROVIDER=stub, never in production).
 */

export interface Place {
  placeId: string;
  name: string;
  address: string | null;
  city: string | null;
  area: string | null;
  lat: number | null;
  lng: number | null;
  types: string[];
  rating: number | null;
  reviewCount: number | null;
  phone: string | null;
  website: string | null;
  mapsUrl: string | null;
  businessStatus: string | null;
}

export class PlacesError extends Error {}

const PAGE_SIZE = 20;
export const MAX_RESULTS = 60;

const FIELD_MASK = [
  'places.id',
  'places.displayName',
  'places.formattedAddress',
  'places.addressComponents',
  'places.location',
  'places.types',
  'places.rating',
  'places.userRatingCount',
  'places.nationalPhoneNumber',
  'places.internationalPhoneNumber',
  'places.websiteUri',
  'places.googleMapsUri',
  'places.businessStatus',
  'nextPageToken'
].join(',');

const usesStub = () => process.env.NODE_ENV !== 'production' && process.env.PROSPECTING_PLACES_PROVIDER === 'stub';

export const placesProvider = (): 'google' | 'stub' | null =>
  usesStub() ? 'stub' : process.env.GOOGLE_PLACES_API_KEY ? 'google' : null;

interface GoogleComponent {
  longText?: string;
  types?: string[];
}
interface GooglePlace {
  id: string;
  displayName?: { text?: string };
  formattedAddress?: string;
  addressComponents?: GoogleComponent[];
  location?: { latitude?: number; longitude?: number };
  types?: string[];
  rating?: number;
  userRatingCount?: number;
  nationalPhoneNumber?: string;
  internationalPhoneNumber?: string;
  websiteUri?: string;
  googleMapsUri?: string;
  businessStatus?: string;
}

const component = (cs: GoogleComponent[] | undefined, ...types: string[]) => {
  for (const t of types) {
    const hit = cs?.find((c) => c.types?.includes(t))?.longText;
    if (hit) return hit;
  }
  return null;
};

/** Pure: Google's shape to ours. Missing values stay null. */
export const fromGoogle = (g: GooglePlace): Place => ({
  placeId: g.id,
  name: g.displayName?.text?.trim() || 'Unnamed business',
  address: g.formattedAddress ?? null,
  city: component(g.addressComponents, 'locality', 'administrative_area_level_2', 'administrative_area_level_1'),
  area: component(g.addressComponents, 'sublocality_level_1', 'sublocality', 'neighborhood'),
  lat: g.location?.latitude ?? null,
  lng: g.location?.longitude ?? null,
  types: g.types ?? [],
  rating: typeof g.rating === 'number' ? g.rating : null,
  reviewCount: typeof g.userRatingCount === 'number' ? g.userRatingCount : null,
  phone: g.internationalPhoneNumber ?? g.nationalPhoneNumber ?? null,
  website: g.websiteUri ?? null,
  mapsUrl: g.googleMapsUri ?? null,
  businessStatus: g.businessStatus ?? null
});

async function searchGoogle(query: string, maxResults: number): Promise<{ places: Place[]; calls: number }> {
  const places: Place[] = [];
  let calls = 0;
  let pageToken: string | undefined;
  while (places.length < maxResults) {
    calls++;
    let data: { places?: GooglePlace[]; nextPageToken?: string };
    try {
      const res = await fetch('https://places.googleapis.com/v1/places:searchText', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': process.env.GOOGLE_PLACES_API_KEY!,
          'X-Goog-FieldMask': FIELD_MASK
        },
        body: JSON.stringify({ textQuery: query, regionCode: 'NG', languageCode: 'en', pageSize: PAGE_SIZE, ...(pageToken ? { pageToken } : {}) }),
        signal: AbortSignal.timeout(20_000)
      });
      data = (await res.json()) as typeof data & { error?: { message?: string } };
      if (!res.ok) throw new Error((data as { error?: { message?: string } }).error?.message ?? `HTTP ${res.status}`);
    } catch (err) {
      // Keep what earlier pages returned; only a failed first page fails the run.
      if (places.length) break;
      throw new PlacesError(`Google Places request failed: ${(err as Error).message}`);
    }
    places.push(...(data.places ?? []).map(fromGoogle));
    pageToken = data.nextPageToken;
    if (!pageToken) break;
  }
  return { places: places.slice(0, maxResults), calls };
}

/** Development only. Every name says TEST so a stub record can never be mistaken for a real business. */
function searchStub(query: string, maxResults: number): { places: Place[]; calls: number } {
  const slug = query.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40);
  const base = (i: number, o: Partial<Place>): Place => ({
    placeId: `stub-${slug}-${i}`,
    name: `TEST Business ${i}`,
    address: '1 Test Road, Ikeja, Lagos',
    city: 'Ikeja',
    area: 'Alausa',
    lat: 6.6018,
    lng: 3.3515,
    types: ['store'],
    rating: null,
    reviewCount: null,
    phone: null,
    website: null,
    mapsUrl: null,
    businessStatus: 'OPERATIONAL',
    ...o
  });
  const places = [
    base(1, { name: 'TEST Bright LPG Plant', types: ['gas_station'], rating: 4.6, reviewCount: 120, phone: '+234 803 000 0001' }),
    base(2, { name: 'TEST Mama Gas Refill', rating: 4.1, reviewCount: 18, phone: '0803 000 0002' }),
    base(3, { name: 'TEST No Details Store' }),
    base(4, { name: 'TEST Closed Gas Depot', rating: 4.8, reviewCount: 300, businessStatus: 'CLOSED_PERMANENTLY' })
  ];
  return { places: places.slice(0, maxResults), calls: 1 };
}

export async function searchPlaces(query: string, maxResults: number): Promise<{ places: Place[]; calls: number }> {
  const provider = placesProvider();
  if (!provider) throw new PlacesError('The lead finder needs GOOGLE_PLACES_API_KEY on the backend.');
  const limit = Math.min(MAX_RESULTS, Math.max(1, maxResults));
  return provider === 'stub' ? searchStub(query, limit) : searchGoogle(query, limit);
}

/** Paid requests a search of this size can use, checked against the daily cap first. */
export const maxCallsFor = (maxResults: number) => Math.ceil(Math.min(MAX_RESULTS, Math.max(1, maxResults)) / PAGE_SIZE);
