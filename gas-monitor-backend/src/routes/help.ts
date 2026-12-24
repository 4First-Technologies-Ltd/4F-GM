import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { asyncHandler } from '../lib/asyncHandler';
import { audienceWhere, ensureHelpSeeded, isAudience, rank } from '../lib/help';
import { MAX_QUESTION, MIN_QUESTION, answerQuestion, dailyCapReached, helpAiEnabled } from '../lib/helpAi';
import { helpAskLimiter, helpFeedbackLimiter, helpSearchLimiter } from '../lib/security';

/**
 * Help centre at /api/help. Public (no sign-in) so someone who cannot sign in can still read it.
 * Searches and questions are logged without any account id so the admin can see what is missing.
 */
const router = Router();

const card = (a: { slug: string; title: string; summary: string; category: string; audience: string; screen: string | null }) => ({
  slug: a.slug,
  title: a.title,
  summary: a.summary,
  category: a.category,
  audience: a.audience,
  screen: a.screen
});

const listSelect = { slug: true, title: true, summary: true, category: true, audience: true, screen: true, sortOrder: true } as const;
const searchSelect = { ...listSelect, body: true, keywords: true } as const;

/** Words only: never keep an email address or a phone-number-like string someone typed. */
function loggable(text: string): string | null {
  const q = text.trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 100);
  if (q.length < 3 || /@|\d{7,}/.test(q)) return null;
  return q;
}

const audienceOf = (v: unknown) => (typeof v === 'string' && isAudience(v) ? v : undefined);

router.get(
  '/',
  helpSearchLimiter,
  asyncHandler(async (req, res) => {
    await ensureHelpSeeded();
    const audience = audienceOf(req.query.audience);
    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 200) : '';
    const screen = typeof req.query.screen === 'string' ? req.query.screen.slice(0, 80) : '';
    const where = { published: true, ...audienceWhere(audience), ...(screen ? { screen } : {}) };

    if (q) {
      const rows = await prisma.helpArticle.findMany({ where, select: searchSelect });
      const hits = rank(rows, q, 20);
      const log = loggable(q);
      if (log) {
        // Fire and forget: a failed log must never break a search.
        void prisma.helpSearch.create({ data: { query: log, audience: audience ?? null, resultCount: hits.length } }).catch(() => undefined);
      }
      return res.json({ articles: hits.map(card), query: q });
    }

    const rows = await prisma.helpArticle.findMany({ where, select: listSelect, orderBy: [{ category: 'asc' }, { sortOrder: 'asc' }, { title: 'asc' }] });
    const categories = Array.from(new Set(rows.map((r) => r.category)));
    return res.json({ articles: rows.map(card), categories });
  })
);

const askSchema = z.object({
  question: z.string().trim().min(MIN_QUESTION).max(MAX_QUESTION),
  audience: z.string().optional()
});

router.post(
  '/ask',
  helpAskLimiter,
  asyncHandler(async (req, res) => {
    const parsed = askSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: `Ask in a few words (up to ${MAX_QUESTION} characters)`, code: 'VALIDATION' });
    }
    await ensureHelpSeeded();
    const audience = audienceOf(parsed.data.audience);
    const pool = await prisma.helpArticle.findMany({ where: { published: true, ...audienceWhere(audience) }, select: { slug: true, title: true, summary: true, body: true, category: true, keywords: true, audience: true } });

    if (helpAiEnabled() && dailyCapReached()) {
      return res.status(429).json({ error: 'The assistant is busy right now. Search the articles or contact support.', code: 'ASK_BUSY' });
    }
    const out = await answerQuestion(parsed.data.question, pool);

    const log = loggable(parsed.data.question);
    if (log) {
      void prisma.helpQuestion.create({ data: { question: log, audience: audience ?? null, answered: out.answered, sources: out.sources } }).catch(() => undefined);
    }
    const articles = out.related.map((slug) => pool.find((p) => p.slug === slug)).filter((a): a is NonNullable<typeof a> => !!a);
    return res.json({
      answered: out.answered,
      answer: out.answer,
      ai: out.ai,
      sources: out.sources,
      articles: articles.map((a) => ({ slug: a.slug, title: a.title, summary: a.summary, category: a.category, audience: a.audience, screen: null }))
    });
  })
);

router.get(
  '/:slug',
  asyncHandler(async (req, res) => {
    await ensureHelpSeeded();
    const a = await prisma.helpArticle.findFirst({ where: { slug: req.params.slug, published: true } });
    if (!a) return res.status(404).json({ error: 'Article not found', code: 'NOT_FOUND' });
    // A few neighbours in the same category, so a reader can keep going.
    const more = await prisma.helpArticle.findMany({
      where: { published: true, category: a.category, slug: { not: a.slug }, ...audienceWhere(a.audience) },
      select: listSelect,
      orderBy: { sortOrder: 'asc' },
      take: 4
    });
    return res.json({
      article: { ...card(a), body: a.body, updatedAt: a.updatedAt },
      related: more.map(card)
    });
  })
);

router.post(
  '/:slug/feedback',
  helpFeedbackLimiter,
  asyncHandler(async (req, res) => {
    const helpful = z.boolean().safeParse(req.body?.helpful);
    if (!helpful.success) return res.status(400).json({ error: 'Say whether it helped', code: 'VALIDATION' });
    const { count } = await prisma.helpArticle.updateMany({
      where: { slug: req.params.slug, published: true },
      data: helpful.data ? { helpfulYes: { increment: 1 } } : { helpfulNo: { increment: 1 } }
    });
    if (!count) return res.status(404).json({ error: 'Article not found', code: 'NOT_FOUND' });
    return res.json({ ok: true });
  })
);

export default router;
