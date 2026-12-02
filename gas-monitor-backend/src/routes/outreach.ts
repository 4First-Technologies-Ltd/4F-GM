import express, { Router } from 'express';
import { asyncHandler } from '../lib/asyncHandler';
import { optOut } from '../lib/leadBroadcast';
import { prisma } from '../lib/prisma';

/**
 * Public opt-out for lead broadcasts (/api/outreach/stop/:code). GET only shows a confirm
 * page (link scanners must not opt people out); POST records it. Only the person can
 * opt back in, by contacting us.
 */
const router = Router();

const page = (title: string, body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>${title}</title></head>
<body style="font-family:-apple-system,Arial,sans-serif;background:#edf7ed;color:#1a2e1a;margin:0;padding:48px 16px;">
<main style="max-width:440px;margin:0 auto;background:#fff;border-radius:12px;padding:32px 24px;">
<p style="font-size:13px;font-weight:700;letter-spacing:.5px;color:#2d7450;text-transform:uppercase;margin:0 0 16px;">4FG Smart Gas Monitor</p>
${body}</main></body></html>`;

const valid = (code: string) => /^[A-Za-z0-9_-]{6,20}$/.test(code);

router.get(
  '/stop/:code',
  asyncHandler(async (req, res) => {
    const code = req.params.code;
    const lead = valid(code) ? await prisma.lead.findUnique({ where: { stopCode: code }, select: { optedOutAt: true } }) : null;
    if (!lead) return res.status(404).send(page('Link not valid', '<h1 style="font-size:20px;">This link is not valid</h1>'));
    if (lead.optedOutAt) return res.send(page('Done', '<h1 style="font-size:20px;">You will not hear from us again</h1>'));
    return res.send(
      page(
        'Stop messages',
        `<h1 style="font-size:20px;margin:0 0 12px;">Stop messages from 4FG?</h1>
<p style="line-height:1.5;">We will not contact your business by SMS or email again.</p>
<form method="post" action="/api/outreach/stop/${encodeURIComponent(code)}">
<button type="submit" style="background:#2d7450;color:#fff;border:0;border-radius:8px;padding:12px 20px;font-size:15px;cursor:pointer;">Stop messages</button>
</form>`
      )
    );
  })
);

router.post(
  '/stop/:code',
  express.urlencoded({ extended: false }),
  asyncHandler(async (req, res) => {
    const ok = valid(req.params.code) && (await optOut(req.params.code));
    if (!ok) return res.status(404).send(page('Link not valid', '<h1 style="font-size:20px;">This link is not valid</h1>'));
    return res.send(page('Done', '<h1 style="font-size:20px;margin:0 0 12px;">Done</h1><p>You will not hear from us again. Sorry for the bother.</p>'));
  })
);

export default router;
