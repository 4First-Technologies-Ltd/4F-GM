import type { Prisma } from '@prisma/client';
import { prisma } from '../prisma';
import { mapLimit, readWebsite } from './enrich';
import { maxCallsFor, searchPlaces } from './places';
import { cityFromQuery, matchVendor, scoreProspect } from './rules';

/**
 * One lead-finder search: Google Places, then each business's own website for contacts,
 * then a fit score, then matched against existing vendors and prospects. Results are saved
 * as Prospect rows for staff to review. Nothing is sent to anyone.
 *
 * Spend: PROSPECTING_DAILY_REQUEST_CAP (default 50) paid Google requests per 24 hours.
 * A search reserves its worst case before starting.
 */

export class ProspectingError extends Error {
  constructor(
    message: string,
    readonly status = 400
  ) {
    super(message);
  }
}

export const dailyCap = () => {
  const n = Number(process.env.PROSPECTING_DAILY_REQUEST_CAP);
  return Number.isFinite(n) && n > 0 ? n : 50;
};

export async function callsUsedToday(now = new Date()): Promise<number> {
  const agg = await prisma.prospectSearch.aggregate({
    where: { createdAt: { gte: new Date(now.getTime() - 24 * 60 * 60_000) } },
    _sum: { calls: true }
  });
  return agg._sum.calls ?? 0;
}

export async function runProspectSearch(query: string, maxResults: number, byName: string) {
  const q = query.trim();
  if (q.length < 3) throw new ProspectingError('Describe what to look for, e.g. "gas plants in Ikeja"');
  const reserve = maxCallsFor(maxResults);
  const used = await callsUsedToday();
  if (used + reserve > dailyCap()) {
    throw new ProspectingError(`Today's search allowance is used up (${used} of ${dailyCap()} requests). Try again tomorrow.`, 429);
  }

  const { places, calls } = await searchPlaces(q, maxResults);
  await prisma.prospectSearch.create({ data: { query: q, results: places.length, calls, byName } });

  const [vendors, known] = await Promise.all([
    prisma.vendorProfile.findMany({ select: { id: true, businessName: true, city: true, phone: true } }),
    prisma.prospect.findMany({ where: { placeId: { in: places.map((p) => p.placeId) } }, select: { placeId: true } })
  ]);
  const seen = new Set(known.map((k) => k.placeId));
  const fresh = places.filter((p) => !seen.has(p.placeId));
  const target = { city: cityFromQuery(q) };

  const enriched = await mapLimit(fresh, 4, async (p) => ({ p, site: p.website ? await readWebsite(p.website) : null }));
  let created = 0;
  for (const { p, site } of enriched) {
    const emails = site?.emails ?? [];
    const { score, reasons } = scoreProspect(
      {
        name: p.name,
        types: p.types,
        city: p.city,
        rating: p.rating,
        reviewCount: p.reviewCount,
        phone: p.phone ?? site?.phones[0] ?? null,
        emails,
        whatsapp: site?.whatsapp ?? null,
        website: p.website,
        businessStatus: p.businessStatus,
        mentionsDelivery: site?.mentionsDelivery ?? false,
        mentionsLpg: site?.mentionsLpg ?? false
      },
      target
    );
    const matchedVendorId = matchVendor({ name: p.name, city: p.city, phone: p.phone }, vendors);
    try {
      await prisma.prospect.create({
        data: {
          placeId: p.placeId,
          name: p.name,
          address: p.address,
          city: p.city,
          area: p.area,
          lat: p.lat,
          lng: p.lng,
          phone: p.phone ?? site?.phones[0] ?? null,
          website: p.website,
          mapsUrl: p.mapsUrl,
          rating: p.rating,
          reviewCount: p.reviewCount,
          emails,
          whatsapp: site?.whatsapp ?? null,
          instagram: site?.instagram ?? null,
          facebook: site?.facebook ?? null,
          score,
          reasons: reasons as unknown as Prisma.InputJsonValue,
          status: matchedVendorId ? 'ALREADY_VENDOR' : 'NEW',
          matchedVendorId,
          searchQuery: q,
          foundByName: byName
        }
      });
      created++;
    } catch (err) {
      if ((err as { code?: string }).code !== 'P2002') throw err; // found by a parallel search
    }
  }
  return { found: places.length, created, alreadyKnown: places.length - fresh.length, calls };
}

/**
 * Unactioned prospects are deleted after PROSPECT_RETENTION_DAYS (180); dismissed ones keep
 * only their name and place id so they stay dismissed. Called by the daily retention sweep.
 */
export async function pruneProspects(now = new Date()): Promise<number> {
  const n = Number(process.env.PROSPECT_RETENTION_DAYS);
  const days = Number.isFinite(n) && n >= 30 ? n : 180;
  const before = new Date(now.getTime() - days * 86_400_000);
  const deleted = await prisma.prospect.deleteMany({ where: { status: { in: ['NEW', 'ALREADY_VENDOR'] }, createdAt: { lt: before } } });
  await prisma.prospect.updateMany({
    where: { status: 'DISMISSED', createdAt: { lt: before }, OR: [{ phone: { not: null } }, { website: { not: null } }] },
    data: { phone: null, website: null, emails: [], whatsapp: null, instagram: null, facebook: null, address: null }
  });
  return deleted.count;
}
