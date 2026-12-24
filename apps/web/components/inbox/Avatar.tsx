import { useState } from 'react';
import { refUrl, type ChannelType } from '@/lib/api';
import { gradientFor, initials } from '@/lib/format';

export function TelegramMark({ className = 'size-3' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden>
      <path d="M21.9 4.6 18.7 19.8c-.2 1.1-.9 1.3-1.8.8l-4.9-3.6-2.4 2.3c-.3.3-.5.5-1 .5l.3-5 9.1-8.2c.4-.4-.1-.6-.6-.2L6.2 13.5 1.4 12c-1-.3-1-1 .2-1.5L20.6 3.2c.9-.3 1.6.2 1.3 1.4Z" />
    </svg>
  );
}

export function FacebookMark({ className = 'size-3' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden>
      <path d="M14 8.5V6.8c0-.8.2-1.3 1.4-1.3H17V2.3A22 22 0 0 0 14.6 2C12.2 2 10.6 3.5 10.6 6.2v2.3H8V12h2.6v10H14V12h2.7l.4-3.5H14Z" />
    </svg>
  );
}

export const CHANNEL_META: Record<ChannelType, { label: string; bg: string; text: string; Mark: typeof TelegramMark }> = {
  telegram: { label: 'Telegram', bg: 'bg-telegram', text: 'text-telegram', Mark: TelegramMark },
  facebook: { label: 'Facebook', bg: 'bg-facebook', text: 'text-facebook', Mark: FacebookMark },
};

const SIZES = {
  xs: 'size-7 text-[10px]',
  sm: 'size-9 text-xs',
  md: 'size-11 text-sm',
  lg: 'size-20 text-2xl',
};

export function Avatar({
  name,
  size = 'md',
  channel,
  group,
  photo,
}: {
  name: string;
  size?: keyof typeof SIZES;
  channel?: ChannelType;
  group?: boolean;
  /** Saved photo; the initials show while it loads or if it fails. */
  photo?: string | null;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  const src = photo && photo !== failed ? refUrl(photo) : null;
  const meta = channel ? CHANNEL_META[channel] : null;
  return (
    <div className="relative shrink-0">
      <div
        className={`${SIZES[size]} relative flex items-center overflow-hidden justify-center bg-gradient-to-br font-semibold tracking-tight text-white shadow-sm ${gradientFor(name)} ${
          group ? 'rounded-[30%]' : 'rounded-full'
        }`}
      >
        {initials(name)}
        {src && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={src} alt="" onError={() => setFailed(photo!)} className="absolute inset-0 size-full object-cover" />
        )}
      </div>
      {meta && (
        <span
          title={meta.label}
          className={`absolute -right-0.5 -bottom-0.5 flex size-[18px] items-center justify-center rounded-full text-white ring-2 ring-[var(--surface)] ${meta.bg}`}
        >
          <meta.Mark className="size-2.5" />
        </span>
      )}
    </div>
  );
}
