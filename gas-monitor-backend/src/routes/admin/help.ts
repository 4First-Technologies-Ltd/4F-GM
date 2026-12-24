import { Router } from 'express';
import { z } from 'zod';
import { requireAdmin, requireOperations } from '../../middleware/requireAdmin';
import { prisma } from '../../lib/prisma';
import { asyncHandler } from '../../lib/asyncHandler';
import { writeAuditLog } from '../../lib/audit';
import {
  HELP_AUDIENCES,
  MAX_HELP_BODY,
  MAX_HELP_CATEGORY,
  MAX_HELP_SUMMARY,
  MAX_HELP_TITLE,
  SCREEN_RE,
  SLUG_RE,
  ensureHelpSeeded
} from '../../lib/help';
import { helpAiEnabled } from '../../lib/helpAi';

/**
 * Help centre articles, mounted at /api/admin/help. Reads are every admin; changes are OPERATIONS
 * (`help.manage`) and audited as HELP_CHANGED. Seeded articles can be edited or unpublished but not
 * deleted (they would come back on the next release); articles written here can be deleted.
 */
const router = Router();

const fields = {
  slug: z.string().trim().toLowerCase().min(2).max(80).regex(SLUG_RE, 'Use lower-case words joined by hyphens'),
  audience: z.enum(HELP_AUDIENCES),
  category: z.string().trim().min(1).max(MAX_HELP_CATEGORY),
  title: z.string().trim().min(3).max(MAX_HELP_TITLE),
  summary: z.string().trim().min(3).max(MAX_HELP_SUMMARY),
  body: z.string().trim().min(10).max(MAX_HELP_BODY),
  screen: z.string().trim().regex(SCREEN_RE, 'Use a screen key like vendor.listings').nullable(),
  keywords: z.array(z.string().trim().toLowerCase().min(1).max(40)).max(20),
  sortOrder: z.number().int().min(0).max(10_000),
  published: z.boolean()
};
const createSchema = z.object({ ...fields, screen: fields.screen.optional(), keywords: fields.keywords.optional(), sortOrder: fields.sortOrder.optional(), published: fields.published.optional() });
const patchSchema = z.object(fields).partial().omit({ slug: true });

router.get(
  '/',
  requireAdmin,
  asyncHandler(async (_req, res) => {
    await ensureHelpSeeded();
    const articles = await prisma.helpArticle.findMany({ orderBy: [{ audience: 'asc' }, { category: 'asc' }, { sortOrder: 'asc' }] });
    return res.json({
      articles,
      assistant: { enabled: helpAiEnabled() },
      limits: { title: MAX_HELP_TITLE, summary: MAX_HELP_SUMMARY, body: MAX_HELP_BODY, category: MAX_HELP_CATEGORY }
    });
  })
);

/**
 * What to write next: searches and questions the articles did not answer, and the articles people
 * found unhelpful. The words are as typed (lower-cased); no account is attached.
 */
router.get(
  '/gaps',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const days = Math.min(Math.max(parseInt(String(req.query.days ?? '30'), 10) || 30, 1), 90);
    const since = new Date(Date.now() - days * 86_400_000);
    const [missed, unanswered, totals, askTotals, articles] = await Promise.all([
      prisma.helpSearch.groupBy({ by: ['query'], where: { createdAt: { gte: since }, resultCount: 0 }, _count: { _all: true }, orderBy: { _count: { query: 'desc' } }, take: 30 }),
      prisma.helpQuestion.groupBy({ by: ['question'], where: { createdAt: { gte: since }, answered: false }, _count: { _all: true }, orderBy: { _count: { question: 'desc' } }, take: 30 }),
      prisma.helpSearch.count({ where: { createdAt: { gte: since } } }),
      prisma.helpQuestion.groupBy({ by: ['answered'], where: { createdAt: { gte: since } }, _count: { _all: true } }),
      prisma.helpArticle.findMany({ where: { helpfulNo: { gt: 0 } }, select: { id: true, slug: true, title: true, helpfulYes: true, helpfulNo: true }, orderBy: { helpfulNo: 'desc' }, take: 10 })
    ]);
    const asked = (flag: boolean) => askTotals.find((g) => g.answered === flag)?._count._all ?? 0;
    return res.json({
      days,
      searches: { total: totals, noResults: missed.reduce((n, g) => n + g._count._all, 0) },
      questions: { answered: asked(true), notCovered: asked(false) },
      missedSearches: missed.map((g) => ({ text: g.query, count: g._count._all })),
      unansweredQuestions: unanswered.map((g) => ({ text: g.question, count: g._count._all })),
      unhelpful: articles
    });
  })
);

router.post(
  '/',
  requireOperations,
  asyncHandler(async (req, res) => {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid request', code: 'VALIDATION', issues: parsed.error.issues });
    const exists = await prisma.helpArticle.findUnique({ where: { slug: parsed.data.slug }, select: { id: true } });
    if (exists) return res.status(409).json({ error: 'An article with that address already exists', code: 'SLUG_IN_USE' });
    const article = await prisma.helpArticle.create({
      data: { ...parsed.data, screen: parsed.data.screen ?? null, keywords: parsed.data.keywords ?? [], origin: 'CUSTOM', updatedBy: req.admin?.name ?? null }
    });
    await writeAuditLog(req, { action: 'HELP_CHANGED', resource: 'helpArticle', resourceId: article.id, summary: `Help article written: ${article.title}` });
    return res.status(201).json({ article });
  })
);

router.patch(
  '/:id',
  requireOperations,
  asyncHandler(async (req, res) => {
    const parsed = patchSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid request', code: 'VALIDATION', issues: parsed.error.issues });
    const current = await prisma.helpArticle.findUnique({ where: { id: req.params.id }, select: { id: true, title: true } });
    if (!current) return res.status(404).json({ error: 'Article not found', code: 'NOT_FOUND' });
    const article = await prisma.helpArticle.update({ where: { id: current.id }, data: { ...parsed.data, updatedBy: req.admin?.name ?? null } });
    const what = parsed.data.published !== undefined && Object.keys(parsed.data).length === 1 ? (parsed.data.published ? 'published' : 'unpublished') : 'edited';
    await writeAuditLog(req, { action: 'HELP_CHANGED', resource: 'helpArticle', resourceId: article.id, summary: `Help article ${what}: ${article.title}` });
    return res.json({ article });
  })
);

router.delete(
  '/:id',
  requireOperations,
  asyncHandler(async (req, res) => {
    const a = await prisma.helpArticle.findUnique({ where: { id: req.params.id }, select: { id: true, title: true, origin: true } });
    if (!a) return res.status(404).json({ error: 'Article not found', code: 'NOT_FOUND' });
    if (a.origin !== 'CUSTOM') {
      return res.status(409).json({ error: 'Built-in articles cannot be deleted. Unpublish it instead.', code: 'BUILT_IN' });
    }
    await prisma.helpArticle.delete({ where: { id: a.id } });
    await writeAuditLog(req, { action: 'HELP_CHANGED', resource: 'helpArticle', resourceId: a.id, summary: `Help article deleted: ${a.title}` });
    return res.json({ ok: true });
  })
);

export default router;
