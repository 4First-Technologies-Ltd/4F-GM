import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../lib/asyncHandler';
import { geocodeAddress, geocodingConfigured } from '../lib/geocode';
import { geocodeLimiter } from '../lib/security';

/**
 * Address search for the map pickers (vendor sign-up, branches): a typed Nigerian address
 * becomes a point to centre the map on; the person then drags the map so the pin sits on
 * the shop, and the form saves those coordinates. Public because vendor sign-up on the
 * website happens before the account has a token; rate-limited per IP and cached in
 * lib/geocode.ts. Nothing is stored and the text is never logged.
 *
 * `available: false` = no geocoding key on the server: clients hide the search box and
 * the person moves the map by hand or uses their device location.
 */
const router = Router();

const schema = z.object({
  q: z.string().trim().min(5, 'Type a longer address').max(250),
  /** Narrows the search ("Ikeja" alone matches places in several states). */
  city: z.string().trim().max(80).optional(),
  state: z.string().trim().max(80).optional()
});

router.get('/config', (_req, res) => res.json({ available: geocodingConfigured() }));

router.post(
  '/',
  geocodeLimiter,
  asyncHandler(async (req, res) => {
    if (!geocodingConfigured()) return res.json({ available: false, point: null });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    const { q, city, state } = parsed.data;
    // Add the city and state unless the typed address already names them.
    const extra = [city, state].filter((part): part is string => !!part && !q.toLowerCase().includes(part.toLowerCase()));
    const text = [q, ...extra].join(', ');
    const point = await geocodeAddress(text);
    return res.json({ available: true, point });
  })
);

export default router;
