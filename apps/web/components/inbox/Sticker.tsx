'use client';

import { useEffect, useRef, useState } from 'react';

type Format = 'static' | 'video' | 'animated';

/** Big emoji shown when a sticker can't be displayed. */
function Fallback({ emoji, size = 'size-36 text-7xl' }: { emoji: string | null; size?: string }) {
  return <div className={`flex items-center justify-center ${size}`}>{emoji ?? '🖼️'}</div>;
}

/** Animated Telegram sticker (.tgs = gzip-compressed Lottie JSON), drawn with lottie-web. */
function LottieSticker({ src, emoji, size }: { src: string; emoji: string | null; size: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let destroyed = false;
    let anim: { destroy: () => void; play: () => void; pause: () => void } | undefined;
    let observer: IntersectionObserver | undefined;

    (async () => {
      try {
        const res = await fetch(src);
        if (!res.ok || !res.body) throw new Error('download failed');
        const json = await new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).json();
        const lottie = (await import('lottie-web/build/player/lottie_light')).default;
        if (destroyed || !ref.current) return;
        anim = lottie.loadAnimation({
          container: ref.current,
          renderer: 'svg',
          loop: true,
          autoplay: true,
          animationData: json,
        });
        // Only animate while visible, to keep long chats smooth.
        observer = new IntersectionObserver(([entry]) => (entry.isIntersecting ? anim?.play() : anim?.pause()));
        observer.observe(ref.current);
      } catch {
        if (!destroyed) setFailed(true);
      }
    })();

    return () => {
      destroyed = true;
      observer?.disconnect();
      anim?.destroy();
    };
  }, [src]);

  if (failed) return <Fallback emoji={emoji} size={size.includes('text-') ? size : `${size} text-7xl`} />;
  return <div ref={ref} className={size} aria-label={emoji ?? 'sticker'} role="img" />;
}

/** Video sticker (.webm): plays silently on a loop while on screen. */
function VideoSticker({ src, emoji, size }: { src: string; emoji: string | null; size: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) void video.play().catch(() => {});
      else video.pause();
    });
    observer.observe(video);
    return () => observer.disconnect();
  }, []);

  if (failed) return <Fallback emoji={emoji} size={size.includes('text-') ? size : `${size} text-7xl`} />;
  return (
    <video
      ref={ref}
      src={src}
      autoPlay
      loop
      muted
      playsInline
      aria-label={emoji ?? 'sticker'}
      onError={() => setFailed(true)}
      className={`${size} object-contain`}
    />
  );
}

export function Sticker({
  src,
  format,
  emoji,
  size = 'size-36',
}: {
  src: string;
  format?: Format;
  emoji: string | null;
  /** Tailwind size classes; default is the chat size. */
  size?: string;
}) {
  const [failed, setFailed] = useState(false);
  if (format === 'video') return <VideoSticker src={src} emoji={emoji} size={size} />;
  if (format === 'animated') return <LottieSticker src={src} emoji={emoji} size={size} />;
  if (failed) return <Fallback emoji={emoji} size={size.includes('text-') ? size : `${size} text-7xl`} />;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={emoji ?? 'sticker'}
      loading="lazy"
      onError={() => setFailed(true)}
      className={`${size} object-contain drop-shadow-sm`}
    />
  );
}
