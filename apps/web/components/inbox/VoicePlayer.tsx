'use client';

import { LoaderCircle, Pause, Play } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

function fmt(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const s = Math.floor(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// Only one voice message plays at a time, like Telegram.
let current: HTMLAudioElement | null = null;

const BARS = 40;
type Wave = { bars: number[]; duration: number };
const waves = new Map<string, Promise<Wave | null>>();

/**
 * Waveform bars (0..1) worked out from the audio itself; Telegram doesn't give bots the waveform.
 * Done once per file and cached for the session. Returns null if the browser can't decode it.
 */
function loadWave(src: string): Promise<Wave | null> {
  let hit = waves.get(src);
  if (!hit) {
    hit = (async () => {
      try {
        const res = await fetch(src);
        if (!res.ok) return null;
        const ctx = new OfflineAudioContext(1, 1, 48000);
        const audio = await ctx.decodeAudioData(await res.arrayBuffer());
        const data = audio.getChannelData(0);
        const size = Math.max(1, Math.floor(data.length / BARS));
        const raw: number[] = [];
        for (let b = 0; b < BARS; b++) {
          let sum = 0;
          const start = b * size;
          const end = Math.min(start + size, data.length);
          for (let i = start; i < end; i++) sum += data[i] * data[i];
          raw.push(Math.sqrt(sum / Math.max(1, end - start)));
        }
        const max = Math.max(...raw, 1e-6);
        // Square-root curve so quiet speech still shows, with a small minimum height.
        return { bars: raw.map((v) => Math.max(0.08, Math.sqrt(v / max))), duration: audio.duration };
      } catch {
        return null;
      }
    })();
    waves.set(src, hit);
  }
  return hit;
}

/** Placeholder bars (same shape every time for a file) while loading or if decoding fails. */
function placeholderBars(src: string) {
  let h = 0;
  for (const c of src) h = (h * 31 + c.charCodeAt(0)) | 0;
  return Array.from({ length: BARS }, () => {
    h = (h * 1103515245 + 12345) | 0;
    return 0.15 + ((h >>> 16) % 100) / 400;
  });
}

/** Compact voice/audio player that matches the chat bubble (light text on outgoing bubbles). */
export function VoicePlayer({ src, outgoing }: { src: string; outgoing: boolean }) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [failed, setFailed] = useState(false);
  const [wave, setWave] = useState<Wave | null>(null);
  const [hoverAt, setHoverAt] = useState<number | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);

  // Work out the waveform once the message is on screen.
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    let alive = true;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      loadWave(src).then((w) => {
        if (!alive || !w) return;
        setWave(w);
        setDuration((d) => (Number.isFinite(d) && d > 0 ? d : w.duration));
      });
    });
    observer.observe(el);
    return () => {
      alive = false;
      observer.disconnect();
    };
  }, [src]);

  useEffect(() => {
    const a = audioRef.current!;
    const onTime = () => setTime(a.currentTime);
    // Some browsers report Infinity for Ogg voice files: keep the decoded length then.
    const onMeta = () => Number.isFinite(a.duration) && a.duration > 0 && setDuration(a.duration);
    const onPlay = () => {
      if (current && current !== a) current.pause();
      current = a;
      setPlaying(true);
    };
    const onPause = () => setPlaying(false);
    const onEnd = () => {
      setPlaying(false);
      setTime(0);
    };
    const onWaiting = () => setLoading(true);
    const onReady = () => setLoading(false);
    const onError = () => {
      setFailed(true);
      setLoading(false);
    };
    a.addEventListener('timeupdate', onTime);
    a.addEventListener('loadedmetadata', onMeta);
    a.addEventListener('durationchange', onMeta);
    a.addEventListener('play', onPlay);
    a.addEventListener('pause', onPause);
    a.addEventListener('ended', onEnd);
    a.addEventListener('waiting', onWaiting);
    a.addEventListener('canplay', onReady);
    a.addEventListener('error', onError);
    return () => {
      a.pause();
      a.removeEventListener('timeupdate', onTime);
      a.removeEventListener('loadedmetadata', onMeta);
      a.removeEventListener('durationchange', onMeta);
      a.removeEventListener('play', onPlay);
      a.removeEventListener('pause', onPause);
      a.removeEventListener('ended', onEnd);
      a.removeEventListener('waiting', onWaiting);
      a.removeEventListener('canplay', onReady);
      a.removeEventListener('error', onError);
    };
  }, []);

  function toggle() {
    const a = audioRef.current!;
    if (a.paused) {
      setLoading(a.readyState < 3);
      void a.play().catch(() => setFailed(true));
    } else {
      a.pause();
    }
  }

  function seek(e: React.MouseEvent<HTMLDivElement> | React.KeyboardEvent<HTMLDivElement>) {
    const a = audioRef.current!;
    if (!duration) return;
    if ('key' in e) {
      if (e.key === 'ArrowRight') a.currentTime = Math.min(a.currentTime + 5, duration);
      if (e.key === 'ArrowLeft') a.currentTime = Math.max(a.currentTime - 5, 0);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    a.currentTime = Math.min(Math.max((e.clientX - rect.left) / rect.width, 0), 1) * duration;
  }

  const progress = duration ? Math.min(time / duration, 1) : 0;
  const bars = wave?.bars ?? placeholderBars(src);

  if (failed) {
    return (
      <a href={src} target="_blank" rel="noreferrer" className="my-1 block text-sm underline">
        Can&apos;t play here. Download the voice message
      </a>
    );
  }

  return (
    <div ref={boxRef} className="my-1 flex w-[260px] max-w-full items-center gap-3">
      <audio ref={audioRef} src={src} preload="metadata" />
      <button
        onClick={toggle}
        aria-label={playing ? 'Pause' : 'Play'}
        className={`flex size-10 shrink-0 items-center justify-center rounded-full transition active:scale-95 ${
          outgoing ? 'bg-white text-[var(--accent)]' : 'bg-gradient-to-br from-[var(--accent)] to-[var(--accent-2)] text-white shadow-md shadow-violet-500/25'
        }`}
      >
        {loading && playing ? (
          <LoaderCircle className="size-4 animate-spin" />
        ) : playing ? (
          <Pause className="size-4" fill="currentColor" />
        ) : (
          <Play className="ml-0.5 size-4" fill="currentColor" />
        )}
      </button>
      <div className="min-w-0 flex-1">
        <div
          role="slider"
          tabIndex={0}
          aria-label="Seek"
          aria-valuemin={0}
          aria-valuemax={Math.round(duration) || 0}
          aria-valuenow={Math.round(time)}
          onClick={seek}
          onKeyDown={seek}
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            setHoverAt((e.clientX - rect.left) / rect.width);
          }}
          onMouseLeave={() => setHoverAt(null)}
          className="flex h-7 cursor-pointer items-center justify-between"
        >
          {bars.map((v, i) => {
            const at = (i + 0.5) / bars.length;
            const played = at <= progress;
            const hovered = hoverAt !== null && at <= hoverAt && !played;
            return (
              <span
                key={i}
                className={`w-[3px] rounded-full transition-[height,background-color] duration-300 ${
                  played
                    ? outgoing ? 'bg-white' : 'bg-[var(--accent)]'
                    : hovered
                      ? outgoing ? 'bg-white/60' : 'bg-[var(--accent)]/45'
                      : outgoing ? 'bg-white/35' : 'bg-[var(--muted)]/35'
                } ${wave ? '' : 'opacity-60'}`}
                style={{ height: `${Math.round(v * 100)}%` }}
              />
            );
          })}
        </div>
        <div className={`text-[11px] tabular-nums ${outgoing ? 'text-white/80' : 'text-[var(--muted)]'}`}>
          {playing || time ? fmt(time) : fmt(duration)}
          {(playing || time > 0) && duration ? ` / ${fmt(duration)}` : ''}
        </div>
      </div>
    </div>
  );
}
