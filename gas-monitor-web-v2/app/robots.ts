import type { MetadataRoute } from 'next';
import { SITE_URL } from '@/lib/site';

// Private, account and checkout pages stay out of search. Which crawlers are let in at all
// (for example PerplexityBot) is decided at Cloudflare, not here.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: '*',
        allow: '/',
        disallow: [
          '/dashboard', '/cart', '/checkout', '/sign-in', '/sign-up', '/forgot-password', '/verify-email',
          '/accept-invite', '/become', '/delete-account', '/testers', '/api/',
          '/company-pending', '/rider-pending', '/vendor-pending', '/services/requests/',
        ],
      },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
