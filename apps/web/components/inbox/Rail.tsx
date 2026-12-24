'use client';

import { Cable, Inbox as InboxIcon, Moon, Sun } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ChannelType, Me } from '@/lib/api';
import { Logo } from '@/components/Logo';
import { CHANNEL_META } from './Avatar';
import { UserMenu } from './UserMenu';

export type Source = 'all' | ChannelType;

function RailButton({
  active,
  label,
  badge,
  onClick,
  children,
}: {
  active?: boolean;
  label: string;
  badge?: number;
  onClick?: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      aria-label={label}
      title={label}
      className={`group relative flex size-11 items-center justify-center rounded-xl transition-all ${
        active
          ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
          : 'text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]'
      }`}
    >
      {active && <span className="absolute -left-3 hidden h-5 w-1 rounded-r-full bg-[var(--accent)] md:block" />}
      {children}
      {!!badge && (
        <span className="absolute -top-0.5 -right-0.5 min-w-[18px] rounded-full bg-rose-500 px-1 text-center text-[10px] leading-[18px] font-semibold text-white ring-2 ring-[var(--surface)]">
          {badge > 99 ? '99+' : badge}
        </span>
      )}
    </button>
  );
}

export function Rail({
  source,
  onSource,
  unread,
  connected,
  me,
  onTeam,
  onNewTeam,
  onLogout,
  onError,
  hidden,
  channelsOpen,
  onChannels,
}: {
  /** The Channels page is showing. */
  channelsOpen?: boolean;
  /** Owners and admins: open the Channels page. */
  onChannels?: () => void;
  /** Hidden on phones while a chat is open. */
  hidden?: boolean;
  me: Me;
  onTeam: () => void;
  onNewTeam: () => void;
  onLogout: () => void;
  onError: (msg: string) => void;
  source: Source;
  onSource: (s: Source) => void;
  unread: Record<Source, number>;
  connected: boolean;
}) {
  const [dark, setDark] = useState(false);
  useEffect(() => setDark(document.documentElement.classList.contains('dark')), []);

  function toggleTheme() {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle('dark', next);
    localStorage.setItem('theme', next ? 'dark' : 'light');
  }

  return (
    <nav
      className={`${hidden ? 'hidden md:flex' : 'flex'} order-last shrink-0 items-center justify-around gap-1 border-t border-[var(--border)] bg-[var(--surface)] px-2 pt-1.5 pb-[max(env(safe-area-inset-bottom),6px)] md:order-none md:w-[72px] md:flex-col md:justify-start md:gap-2 md:border-t-0 md:border-r md:px-0 md:py-4`}
    >
      <Logo className="mb-3 hidden size-10 rounded-[9px] shadow-lg shadow-violet-500/25 md:block" />

      <RailButton
        label="All inboxes"
        active={!channelsOpen && source === 'all'}
        badge={unread.all}
        onClick={() => onSource('all')}
      >
        <InboxIcon className="size-5" strokeWidth={1.8} />
      </RailButton>
      {(Object.keys(CHANNEL_META) as ChannelType[]).map((type) => {
        const { label, Mark } = CHANNEL_META[type];
        return (
          <RailButton
            key={type}
            label={label}
            active={!channelsOpen && source === type}
            badge={unread[type]}
            onClick={() => onSource(type)}
          >
            <Mark className="size-5" />
          </RailButton>
        );
      })}
      {onChannels && (
        <RailButton label="Channels: manage Pages and groups" active={channelsOpen} onClick={onChannels}>
          <Cable className="size-5" strokeWidth={1.8} />
        </RailButton>
      )}

      <div className="contents md:mt-auto md:flex md:flex-col md:items-center md:gap-2">
        <RailButton label={dark ? 'Light mode' : 'Dark mode'} onClick={toggleTheme}>
          {dark ? <Sun className="size-5" strokeWidth={1.8} /> : <Moon className="size-5" strokeWidth={1.8} />}
        </RailButton>
        <div
          title={connected ? 'Live: receiving messages in real time' : 'Reconnecting…'}
          className="my-1 hidden items-center justify-center md:flex"
        >
          <span className="relative flex size-2.5">
            {connected && <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-400 opacity-60" />}
            <span className={`relative inline-flex size-2.5 rounded-full ${connected ? 'bg-emerald-500' : 'bg-zinc-400'}`} />
          </span>
        </div>
        <UserMenu me={me} onTeam={onTeam} onNewTeam={onNewTeam} onLogout={onLogout} onError={onError} />
      </div>
    </nav>
  );
}
