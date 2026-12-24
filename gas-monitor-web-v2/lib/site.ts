/** The public website's own address, for canonical links, the sitemap and structured data. */
export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL ?? 'https://www.4fgmonitor.com').replace(/\/$/, '');

export const SITE_NAME = '4FG Smart Gas Monitor';
export const COMPANY_NAME = '4First Technologies Limited';

/** Public pages that belong in the sitemap, with how often they change. */
export const PUBLIC_ROUTES: { path: string; changeFrequency: 'daily' | 'weekly' | 'monthly' | 'yearly'; priority: number }[] = [
  { path: '/', changeFrequency: 'weekly', priority: 1 },
  { path: '/product', changeFrequency: 'monthly', priority: 0.9 },
  { path: '/marketplace', changeFrequency: 'daily', priority: 0.9 },
  { path: '/services', changeFrequency: 'daily', priority: 0.8 },
  { path: '/partner', changeFrequency: 'monthly', priority: 0.7 },
  { path: '/pricing', changeFrequency: 'monthly', priority: 0.7 },
  { path: '/logistics-partners', changeFrequency: 'monthly', priority: 0.6 },
  { path: '/downloads', changeFrequency: 'monthly', priority: 0.6 },
  { path: '/newsletter', changeFrequency: 'weekly', priority: 0.5 },
  { path: '/help', changeFrequency: 'weekly', priority: 0.6 },
  { path: '/contact', changeFrequency: 'yearly', priority: 0.5 },
  { path: '/privacy', changeFrequency: 'yearly', priority: 0.2 },
  { path: '/terms', changeFrequency: 'yearly', priority: 0.2 },
];
