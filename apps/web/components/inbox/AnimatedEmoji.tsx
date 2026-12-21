'use client';

import { useEffect, useState } from 'react';
import type { StickerItem } from '@/lib/api';
import { Sticker } from './Sticker';

const MAX_EMOJI = 10;
const segmenter = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter('en', { granularity: 'grapheme' }) : null;
const EMOJI_RE = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20E3/u;

/** The emoji of a message made only of emoji (up to 10), or null for any other text. */
export function emojiOnly(text: string | null): string[] | null {
  if (!text || !segmenter) return null;
  const compact = text.replace(/\s+/g, '');
  if (!compact || compact.length > 120) return null;
  const parts = Array.from(segmenter.segment(compact), (s) => s.segment);
  if (parts.length > MAX_EMOJI || !parts.every((p) => EMOJI_RE.test(p))) return null;
  return parts;
}

// Telegram's animated emoji, loaded once per session.
let mapPromise: Promise<Record<string, StickerItem>> | null = null;
function loadMap() {
  mapPromise ??= fetch('/api/stickers/emoji')
    .then((r) => (r.ok ? r.json() : {}))
    .catch(() => {
      mapPromise = null;
      return {};
    });
  return mapPromise;
}

function lookup(map: Record<string, StickerItem>, emoji: string) {
  const key = emoji.replace(/\uFE0F/g, '');
  // Skin-tone versions fall back to the plain emoji.
  return map[key] ?? map[key.replace(/[\u{1F3FB}-\u{1F3FF}]/gu, '')];
}

/** An emoji-only message, drawn big and animated without a bubble, like Telegram. */
export function EmojiMessage({ emojis }: { emojis: string[] }) {
  const [map, setMap] = useState<Record<string, StickerItem> | null>(null);
  useEffect(() => {
    let alive = true;
    loadMap().then((m) => alive && setMap(m));
    return () => {
      alive = false;
    };
  }, []);

  // Telegram sizes: one emoji is huge, a few are big, more are medium.
  const size = emojis.length === 1 ? 'size-28 text-[88px]' : emojis.length <= 3 ? 'size-20 text-6xl' : 'size-12 text-4xl';

  return (
    <div className="flex flex-wrap items-center" aria-label={emojis.join('')} role="img">
      {emojis.map((emoji, i) => {
        const item = map && lookup(map, emoji);
        return item ? (
          <Sticker key={i} src={`/api/media/telegram/${item.fileId}`} format={item.format} emoji={emoji} size={size} />
        ) : (
          <span key={i} className={`flex items-center justify-center leading-none ${size}`}>
            {emoji}
          </span>
        );
      })}
    </div>
  );
}
