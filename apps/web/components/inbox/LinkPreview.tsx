'use client';

import { useEffect, useState } from 'react';
import { api, type LinkPreviewData } from '@/lib/api';

// One request per link for the whole session, shared by every bubble that shows it.
const cache = new Map<string, Promise<LinkPreviewData | null>>();
function load(url: string) {
  let hit = cache.get(url);
  if (!hit) {
    hit = api.linkPreview(url).catch(() => null);
    cache.set(url, hit);
  }
  return hit;
}

/** Preview card under a message with a link: site, title, description and picture, like Telegram. */
export function LinkPreview({ url, outgoing }: { url: string; outgoing: boolean }) {
  const [data, setData] = useState<LinkPreviewData | null | undefined>(undefined);
  const [imageOk, setImageOk] = useState(true);
  const [iconOk, setIconOk] = useState(true);

  useEffect(() => {
    let alive = true;
    setData(undefined);
    load(url).then((d) => alive && setData(d));
    return () => {
      alive = false;
    };
  }, [url]);

  if (data === undefined) {
    // Loading: a slim placeholder so the bubble doesn't jump much.
    return (
      <div className={`mt-1.5 mb-1 h-12 w-[280px] max-w-full rounded-lg border-l-[3px] ${outgoing ? 'border-white/60 bg-white/10' : 'border-[var(--accent)] bg-[var(--surface-2)]'}`}>
        <div className="skeleton m-2.5 h-3 w-2/3 rounded" />
        <div className="skeleton mx-2.5 h-3 w-1/2 rounded" />
      </div>
    );
  }
  if (!data) return null;

  const showImage = data.image && imageOk;

  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer nofollow"
      className={`mt-1.5 mb-1 flex w-[300px] max-w-full items-start gap-2.5 overflow-hidden rounded-lg border-l-[3px] px-2.5 py-1.5 transition ${
        outgoing
          ? 'border-white/70 bg-white/12 hover:bg-white/18'
          : 'border-[var(--accent)] bg-[var(--accent-soft)]/60 hover:bg-[var(--accent-soft)]'
      }`}
    >
      <div className="min-w-0 flex-1">
        <p className={`flex items-center gap-1.5 text-[12px] font-semibold ${outgoing ? 'text-white' : 'text-[var(--accent)]'}`}>
          {data.favicon && iconOk && !showImage && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={data.favicon}
              alt=""
              width={14}
              height={14}
              referrerPolicy="no-referrer"
              onError={() => setIconOk(false)}
              className="size-3.5 rounded-sm"
            />
          )}
          <span className="truncate">{data.siteName}</span>
        </p>
        {data.title && <p className="line-clamp-1 text-[13px] leading-snug font-semibold">{data.title}</p>}
        {data.description && (
          <p className={`line-clamp-2 text-[12px] leading-snug ${outgoing ? 'text-white/80' : 'text-[var(--muted)]'}`}>
            {data.description}
          </p>
        )}
      </div>
      {showImage && (
        // Small square thumbnail, like Telegram's compact link preview.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={data.image!}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setImageOk(false)}
          className="mt-0.5 size-12 shrink-0 rounded-md bg-black/5 object-cover"
        />
      )}
    </a>
  );
}
