import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { HelpBody } from "@/components/help/HelpBody";
import { ArticleFeedback } from "@/components/help/ArticleFeedback";
import type { HelpArticleFull, HelpCard } from "@/lib/api";

const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:9000";

// Articles are edited in the admin panel: pick up changes within a few minutes.
export const revalidate = 300;

async function load(slug: string): Promise<{ article: HelpArticleFull; related: HelpCard[] } | null> {
  try {
    const res = await fetch(`${API}/api/help/${encodeURIComponent(slug)}`, { next: { revalidate: 300 } });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null; // the backend being down must not crash the page
  }
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const data = await load(slug);
  if (!data) return { title: "Help centre" };
  return { title: data.article.title, description: data.article.summary, alternates: { canonical: `/help/${slug}` } };
}

export default async function HelpArticlePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const data = await load(slug);
  if (!data) notFound();
  const { article, related } = data;
  return (
    <main className="mx-auto max-w-3xl px-6 pb-24 pt-32">
      <Link href={`/help?audience=${article.audience === "ALL" ? "CONSUMER" : article.audience}`} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" aria-hidden /> Help centre
      </Link>
      <p className="mt-6 font-mono text-xs uppercase tracking-[0.28em] text-primary">{article.category}</p>
      <h1 className="mt-3 text-3xl font-semibold sm:text-4xl">{article.title}</h1>
      <p className="mt-3 text-muted-foreground">{article.summary}</p>
      <div className="mt-8">
        <HelpBody body={article.body} />
      </div>
      <ArticleFeedback slug={article.slug} />
      {related.length > 0 && (
        <section className="mt-10">
          <h2 className="font-semibold">More in {article.category}</h2>
          <ul className="mt-3 space-y-2">
            {related.map((r) => (
              <li key={r.slug}>
                <Link href={`/help/${r.slug}`} className="text-sm font-medium text-primary underline">{r.title}</Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
