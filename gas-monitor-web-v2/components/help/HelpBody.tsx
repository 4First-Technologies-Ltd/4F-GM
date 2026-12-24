import { boldParts, parseHelpBody } from '@/lib/help';

function Inline({ text }: { text: string }) {
  return (
    <>
      {boldParts(text).map((p, i) => (p.bold ? <strong key={i}>{p.text}</strong> : <span key={i}>{p.text}</span>))}
    </>
  );
}

/** Renders the help body format as real elements (never as HTML), so what an admin types cannot inject markup. */
export function HelpBody({ body }: { body: string }) {
  return (
    <div className="space-y-4 text-[15px] leading-7">
      {parseHelpBody(body).map((b, i) => {
        if (b.type === 'h') return <h2 key={i} className="pt-2 text-lg font-semibold">{b.text}</h2>;
        if (b.type === 'p') return <p key={i}><Inline text={b.text} /></p>;
        const List = b.type === 'ul' ? 'ul' : 'ol';
        return (
          <List key={i} className={`space-y-1.5 pl-6 ${b.type === 'ul' ? 'list-disc' : 'list-decimal'}`}>
            {b.items.map((t, j) => (
              <li key={j}><Inline text={t} /></li>
            ))}
          </List>
        );
      })}
    </div>
  );
}
