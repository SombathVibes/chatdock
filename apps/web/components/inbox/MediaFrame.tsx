'use client';

import { Download, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

// Telegram-like display box for photos and videos.
const MAX_W = 400;
const MAX_H = 400;
const MIN_W = 260;
const MIN_H = 140;

/** Fit the picture in the max box; keep the frame at least MIN size (the blurred copy fills the rest). */
function frameSize(w: number, h: number) {
  const scale = Math.min(MAX_W / w, MAX_H / h, 1.5);
  const iw = w * scale;
  const ih = h * scale;
  return { width: Math.round(Math.max(iw, MIN_W)), height: Math.round(Math.max(ih, MIN_H)) };
}

/** Full-screen photo viewer, like Telegram's. Esc or click outside closes it. */
function Lightbox({ src, onClose }: { src: string; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Photo"
      onClick={onClose}
      className="fixed inset-0 z-50 flex animate-in items-center justify-center bg-black/85 p-8 backdrop-blur-sm"
    >
      <div className="absolute top-4 right-4 flex gap-2" onClick={(e) => e.stopPropagation()}>
        <a
          href={src}
          download
          aria-label="Download"
          className="flex size-10 items-center justify-center rounded-full bg-white/10 text-white transition hover:bg-white/20"
        >
          <Download className="size-5" />
        </a>
        <button
          onClick={onClose}
          aria-label="Close"
          className="flex size-10 items-center justify-center rounded-full bg-white/10 text-white transition hover:bg-white/20"
        >
          <X className="size-5" />
        </button>
      </div>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={src}
        alt="photo"
        onClick={(e) => e.stopPropagation()}
        className="max-h-full max-w-full rounded-lg object-contain shadow-2xl"
      />
    </div>,
    document.body,
  );
}

/**
 * Photo or video shown the Telegram way: a rounded frame sized to the picture,
 * the whole picture visible, and a blurred copy filling any empty sides.
 * `time` is drawn on the picture when there's no caption.
 */
export function MediaFrame({
  src,
  kind,
  time,
  flush,
}: {
  src: string;
  kind: 'photo' | 'video';
  time?: React.ReactNode;
  /** Inside a bubble with a caption: square bottom corners, full bubble width. */
  flush?: boolean;
}) {
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const box = size ?? { width: 300, height: 220 };
  const radius = flush ? 'rounded-t-2xl' : 'rounded-2xl';

  if (failed) {
    return (
      <a href={src} target="_blank" rel="noreferrer" className={`block px-4 py-3 text-sm underline ${radius}`}>
        Can&apos;t show this {kind}. Open it
      </a>
    );
  }

  return (
    <div
      className={`relative overflow-hidden bg-[var(--surface-2)] ${radius} ${size ? '' : 'skeleton'} ${flush ? 'w-full' : 'shadow-sm'}`}
      style={{
        width: flush ? undefined : box.width,
        minWidth: flush ? `min(${box.width}px, 100%)` : undefined,
        aspectRatio: `${box.width} / ${box.height}`,
        maxWidth: '100%',
      }}
    >
      {kind === 'photo' ? (
        <>
          {/* Blurred fill for the empty sides */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={src} alt="" aria-hidden className="absolute inset-0 size-full scale-125 object-cover opacity-80 blur-2xl" />
          <button onClick={() => setOpen(true)} className="relative block size-full cursor-zoom-in" aria-label="Open photo">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={src}
              alt="photo"
              loading="lazy"
              onLoad={(e) => setSize(frameSize(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight))}
              onError={() => setFailed(true)}
              className="size-full object-contain"
            />
          </button>
        </>
      ) : (
        <video
          src={src}
          controls
          preload="metadata"
          playsInline
          onLoadedMetadata={(e) => setSize(frameSize(e.currentTarget.videoWidth || 16, e.currentTarget.videoHeight || 9))}
          onError={() => setFailed(true)}
          className="size-full bg-black object-contain"
        />
      )}

      {time && (
        <span
          className={`pointer-events-none absolute right-2 flex items-center gap-1 rounded-full bg-black/45 px-2 py-0.5 text-[11px] text-white tabular-nums backdrop-blur-sm ${
            kind === 'video' ? 'top-2' : 'bottom-2'
          }`}
        >
          {time}
        </span>
      )}

      {open && <Lightbox src={src} onClose={() => setOpen(false)} />}
    </div>
  );
}
