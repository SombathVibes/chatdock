'use client';

import { MapPin, Navigation } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Message } from '@/lib/api';

const ZOOM = 16;
const TILE = 256;
const H = 176;

/** Follows the app's light/dark theme (the .dark class on <html>). */
function useDarkMode() {
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const root = document.documentElement;
    const update = () => setDark(root.classList.contains('dark'));
    update();
    const observer = new MutationObserver(update);
    observer.observe(root, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);
  return dark;
}

/** Web-Mercator pixel position of a coordinate at ZOOM. */
function toPixels(lat: number, lng: number) {
  const n = 2 ** ZOOM * TILE;
  const rad = (lat * Math.PI) / 180;
  return {
    x: ((lng + 180) / 360) * n,
    y: ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n,
  };
}

/**
 * Map preview from OpenStreetMap's free tiles, centered on the pin.
 * Colours are softened with CSS; dark mode uses an inverted "night" version.
 * For heavy production use, switch to a tile provider with an API key (MapTiler, Stadia).
 */
function MapPreview({ lat, lng, width }: { lat: number; lng: number; width: number }) {
  const dark = useDarkMode();
  const { x, y } = toPixels(lat, lng);
  // Pin tip sits a little below the center so the pin itself is centered.
  const cy = H / 2 + 14;
  const tiles: { tx: number; ty: number; left: number; top: number }[] = [];
  for (let tx = Math.floor((x - width / 2) / TILE); tx <= Math.floor((x + width / 2) / TILE); tx++) {
    for (let ty = Math.floor((y - cy) / TILE); ty <= Math.floor((y + (H - cy)) / TILE); ty++) {
      tiles.push({ tx, ty, left: tx * TILE - x + width / 2, top: ty * TILE - y + cy });
    }
  }

  return (
    <div className={`relative overflow-hidden ${dark ? 'bg-[#1b1b1f]' : 'bg-[#eae6df]'}`} style={{ height: H }}>
      {tiles.map((t) => (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          key={`${t.tx}-${t.ty}`}
          src={`https://tile.openstreetmap.org/${ZOOM}/${t.tx}/${t.ty}.png`}
          alt=""
          width={TILE}
          height={TILE}
          loading="lazy"
          draggable={false}
          className="absolute max-w-none select-none"
          style={{
            filter: dark
              ? 'invert(1) hue-rotate(180deg) brightness(0.92) contrast(0.88) saturate(0.55)'
              : 'saturate(0.7) contrast(0.96) brightness(1.03)', left: `calc(50% + ${t.left - width / 2}px)`, top: t.top, width: TILE, height: TILE }}
        />
      ))}

      {/* Pin: soft pulse on the spot, gradient marker above it. */}
      <div className="pointer-events-none absolute left-1/2" style={{ top: cy }}>
        <span className="absolute size-10 -translate-x-1/2 -translate-y-1/2 animate-ping rounded-full bg-[var(--accent)]/25 [animation-duration:2.2s]" />
        <span className="absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--accent)]/30 ring-2 ring-white/70" />
        <span className="absolute -translate-x-1/2 -translate-y-full drop-shadow-[0_6px_8px_rgba(0,0,0,0.3)]">
          <span className="flex size-9 items-center justify-center rounded-full rounded-br-none bg-gradient-to-br from-[var(--accent)] to-[var(--accent-2)] ring-[3px] ring-white [transform:rotate(45deg)]">
            <MapPin className="size-4 text-white [transform:rotate(-45deg)]" strokeWidth={2.4} />
          </span>
        </span>
      </div>

      {/* Fade into the card below. */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-black/10 to-transparent" />
      <span className="absolute top-1.5 right-1.5 rounded-md bg-white/80 px-1.5 py-0.5 text-[9px] font-medium text-zinc-600 backdrop-blur">
        © OpenStreetMap
      </span>
    </div>
  );
}

const WIDTH = 300;

export function LocationCard({
  meta,
  outgoing,
  footer,
}: {
  meta: NonNullable<Message['meta']>;
  outgoing: boolean;
  footer: string;
}) {
  const { latitude: lat, longitude: lng } = meta;
  if (lat === undefined || lng === undefined) return null;

  const directionsUrl = `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
  const title = meta.title ?? (meta.live ? 'Live location' : 'Shared location');
  const subtitle = meta.address ?? `${lat.toFixed(5)}, ${lng.toFixed(5)}`;

  return (
    // The whole card opens Google Maps directions to this spot.
    <a
      href={directionsUrl}
      target="_blank"
      rel="noopener noreferrer"
      title="Get directions in Google Maps"
      className={`group/loc block w-[300px] max-w-full overflow-hidden rounded-2xl shadow-sm transition hover:shadow-md ${
        outgoing ? 'ring-2 ring-[var(--accent)]/60' : 'ring-1 ring-[var(--border)]'
      } bg-[var(--bubble-in)]`}
    >
      <MapPreview lat={lat} lng={lng} width={WIDTH} />

      <div className="space-y-2 p-3.5 pb-2.5">
        <div className="flex items-start gap-2.5">
          <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent)]">
            <MapPin className="size-4" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-1.5 truncate text-[14px] leading-tight font-semibold">
              {title}
              {meta.live && (
                <span className="rounded bg-rose-500/15 px-1 text-[10px] font-bold tracking-wide text-rose-500 uppercase">Live</span>
              )}
            </p>
            <p className="mt-0.5 line-clamp-2 text-xs leading-snug text-[var(--muted)]">{subtitle}</p>
          </div>
          <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full text-[var(--muted)] transition group-hover/loc:bg-[var(--accent)] group-hover/loc:text-white">
            <Navigation className="size-4" />
          </span>
        </div>

        <p className="text-right text-[10.5px] text-[var(--muted)] tabular-nums">{footer}</p>
      </div>
    </a>
  );
}
