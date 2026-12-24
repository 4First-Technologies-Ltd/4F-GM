'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowRight, LifeBuoy, Search, Sparkles } from 'lucide-react';
import { helpApi, type HelpAnswer, type HelpAudience, type HelpCard } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { HELP_AUDIENCES, audienceForRole, isHelpAudience } from '@/lib/help';

/**
 * The help centre: pick who you are, search the articles, or ask a question in your own words.
 * Ask answers only from the published articles (backend lib/helpAi.ts) and always names the ones it
 * used; if they do not cover it, it says so and points to support.
 */
export default function HelpCenter() {
  const router = useRouter();
  const params = useSearchParams();
  const { user } = useAuth();
  const fromUrl = params.get('audience');
  const [audience, setAudience] = useState<HelpAudience>(isHelpAudience(fromUrl) && fromUrl !== 'ALL' ? fromUrl : 'CONSUMER');
  const chosen = useRef(isHelpAudience(fromUrl));

  // Signed-in people start on their own role, unless they picked one.
  useEffect(() => {
    if (!chosen.current && user) setAudience(audienceForRole(user.role));
  }, [user]);

  const [articles, setArticles] = useState<HelpCard[] | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    let cancelled = false;
    setArticles(null);
    setError(false);
    helpApi
      .list(audience)
      .then((r) => !cancelled && setArticles(r.articles))
      .catch(() => !cancelled && setError(true));
    return () => {
      cancelled = true;
    };
  }, [audience]);

  const [q, setQ] = useState('');
  const [hits, setHits] = useState<HelpCard[] | null>(null);
  useEffect(() => {
    const text = q.trim();
    if (text.length < 3) {
      setHits(null);
      return;
    }
    let cancelled = false;
    const t = setTimeout(() => {
      helpApi
        .search(text, audience)
        .then((r) => !cancelled && setHits(r))
        .catch(() => !cancelled && setHits([]));
    }, 400);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [q, audience]);

  const grouped = useMemo(() => {
    const map = new Map<string, HelpCard[]>();
    for (const a of articles ?? []) map.set(a.category, [...(map.get(a.category) ?? []), a]);
    return Array.from(map.entries());
  }, [articles]);

  function pick(a: HelpAudience) {
    chosen.current = true;
    setAudience(a);
    setQ('');
    router.replace(`/help?audience=${a}`, { scroll: false });
  }

  return (
    <main className="mx-auto max-w-5xl px-6 pb-24 pt-32">
      <p className="font-mono text-xs uppercase tracking-[0.28em] text-primary">Help centre</p>
      <h1 className="mt-3 text-4xl font-semibold sm:text-5xl">How can we help?</h1>
      <p className="mt-4 max-w-2xl text-muted-foreground">
        Search the guides, or ask a question in your own words. The assistant answers only from these guides and tells you which ones it used.
      </p>

      <div className="mt-6 flex flex-wrap gap-2" role="tablist" aria-label="Who is asking">
        {HELP_AUDIENCES.map((a) => (
          <button
            key={a.id}
            type="button"
            role="tab"
            aria-selected={audience === a.id}
            onClick={() => pick(a.id)}
            className={`rounded-full border px-4 py-2 text-sm font-medium ${audience === a.id ? 'border-primary bg-primary text-primary-foreground' : 'border-border/70 bg-card/50 hover:border-primary/50'}`}
          >
            {a.label}
          </button>
        ))}
      </div>

      <AskBox audience={audience} />

      <form role="search" className="relative mt-8 max-w-xl" onSubmit={(e) => e.preventDefault()}>
        <Search className="absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <input
          type="search"
          aria-label="Search the guides"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search the guides, e.g. delivery PIN, refund, add branch"
          className="w-full rounded-lg border border-border/70 bg-card/50 py-3 pl-12 pr-4 text-sm focus:border-primary focus:outline-none"
        />
      </form>

      {hits ? (
        <section className="mt-6" aria-live="polite">
          <h2 className="text-sm font-semibold text-muted-foreground">{hits.length ? `${hits.length} guide${hits.length === 1 ? '' : 's'} found` : 'No guide matches'}</h2>
          {hits.length === 0 ? (
            <p className="mt-2 text-sm text-muted-foreground">
              Try other words, ask the assistant above, or <Link href="/contact" className="font-medium text-primary underline">contact support</Link>.
            </p>
          ) : (
            <ArticleList items={hits} />
          )}
        </section>
      ) : error ? (
        <p className="mt-8 text-sm text-destructive">The guides could not be loaded. Please try again.</p>
      ) : !articles ? (
        <p className="mt-8 text-sm text-muted-foreground">Loading guides…</p>
      ) : (
        <div className="mt-10 grid gap-8">
          {grouped.map(([category, items]) => (
            <section key={category}>
              <h2 className="text-lg font-semibold">{category}</h2>
              <ArticleList items={items} />
            </section>
          ))}
        </div>
      )}

      <div className="mt-14 flex items-start gap-3 rounded-2xl border border-border/70 bg-card/50 p-5">
        <LifeBuoy className="mt-0.5 h-5 w-5 text-primary" aria-hidden />
        <p className="text-sm">
          <strong>Still stuck?</strong> A person can help.{' '}
          <Link href="/contact" className="font-medium text-primary underline">Contact support</Link>. For a gas leak or fire, leave the area and call 112 first.
        </p>
      </div>
    </main>
  );
}

function ArticleList({ items }: { items: HelpCard[] }) {
  return (
    <ul className="mt-3 grid gap-3 sm:grid-cols-2">
      {items.map((a) => (
        <li key={a.slug}>
          <Link href={`/help/${a.slug}`} className="block h-full rounded-xl border border-border/70 bg-card/50 p-4 transition-colors hover:border-primary/50">
            <span className="flex items-start justify-between gap-2 font-medium">
              {a.title}
              <ArrowRight className="mt-1 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
            </span>
            <span className="mt-1 block text-sm text-muted-foreground">{a.summary}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function AskBox({ audience }: { audience: HelpAudience }) {
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<(HelpAnswer & { asked: string }) | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function ask(e: React.FormEvent) {
    e.preventDefault();
    const text = question.trim();
    if (text.length < 3 || busy) return;
    setBusy(true);
    setError(null);
    try {
      setResult({ ...(await helpApi.ask(text, audience)), asked: text });
    } catch (err) {
      setResult(null);
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mt-6 rounded-2xl border border-primary/30 bg-primary/5 p-5" aria-label="Ask the help assistant">
      <h2 className="flex items-center gap-2 font-semibold">
        <Sparkles className="h-4 w-4 text-primary" aria-hidden /> Ask a question
      </h2>
      <form onSubmit={ask} className="mt-3 flex flex-col gap-3 sm:flex-row">
        <input
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          maxLength={400}
          aria-label="Your question"
          placeholder="e.g. Why can't customers see my second branch?"
          className="min-w-0 flex-1 rounded-lg border border-border/70 bg-background px-4 py-3 text-sm focus:border-primary focus:outline-none"
        />
        <button type="submit" disabled={busy || question.trim().length < 3} className="rounded-lg bg-primary px-5 py-3 text-sm font-medium text-primary-foreground disabled:opacity-50">
          {busy ? 'Looking…' : 'Ask'}
        </button>
      </form>
      <p className="mt-2 text-xs text-muted-foreground">Please do not include passwords, PINs or card numbers.</p>

      <div aria-live="polite">
        {error && <p className="mt-3 text-sm text-destructive">{error}</p>}
        {result && (
          <div className="mt-4 rounded-xl border border-border/70 bg-background p-4">
            {result.answer ? (
              <p className="whitespace-pre-line text-sm leading-6">{result.answer}</p>
            ) : (
              <p className="text-sm">
                {result.articles.length ? 'These guides look closest to your question:' : 'We could not find a guide for that. Please contact support and a person will help.'}
              </p>
            )}
            {result.answer && !result.answered && (
              <p className="mt-2 text-sm">
                <Link href="/contact" className="font-medium text-primary underline">Contact support</Link> if this does not help.
              </p>
            )}
            {result.articles.length > 0 && (
              <div className="mt-3">
                <p className="text-xs font-medium text-muted-foreground">{result.answered ? 'Read more' : 'Related guides'}</p>
                <ul className="mt-1 space-y-1">
                  {result.articles.map((a) => (
                    <li key={a.slug}>
                      <Link href={`/help/${a.slug}`} className="text-sm font-medium text-primary underline">{a.title}</Link>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
