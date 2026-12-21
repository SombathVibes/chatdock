import { Fragment } from 'react';

// http(s) links, "www." links, and Telegram links like t.me/someone.
const LINK_RE = /\b(?:https?:\/\/|www\.|t\.me\/)[^\s<>"']+/gi;
// Punctuation that usually ends a sentence rather than the link.
const TRAILING = /[.,!?;:)\]}'"”’»。、]+$/;

function href(raw: string) {
  return /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
}

function clean(raw: string) {
  const trail = raw.match(TRAILING)?.[0] ?? '';
  // Keep a closing bracket that belongs to the link, e.g. wikipedia.org/wiki/X_(Y)
  return trail && !(trail === ')' && raw.includes('(')) ? raw.slice(0, -trail.length) : raw;
}

/** First link in a message, as a full https:// URL (for the preview card). */
export function firstLink(text: string): string | null {
  const match = text.match(new RegExp(LINK_RE.source, 'i'));
  return match ? href(clean(match[0])) : null;
}

/** Plain text with URLs turned into clickable links (opened in a new tab). */
export function Linkify({ text, outgoing }: { text: string; outgoing: boolean }) {
  const parts: React.ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(LINK_RE)) {
    const url = clean(match[0]);
    const start = match.index!;
    if (start > last) parts.push(text.slice(last, start));
    parts.push(
      <a
        key={start}
        href={href(url)}
        target="_blank"
        rel="noopener noreferrer nofollow"
        className={`break-all underline underline-offset-2 ${outgoing ? 'decoration-white/60 hover:decoration-white' : 'text-[var(--accent)] decoration-[var(--accent)]/40 hover:decoration-[var(--accent)]'}`}
      >
        {url}
      </a>,
    );
    last = start + url.length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return <>{parts.map((p, i) => <Fragment key={i}>{p}</Fragment>)}</>;
}
