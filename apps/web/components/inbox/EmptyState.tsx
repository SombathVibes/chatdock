import { MessagesSquare } from 'lucide-react';
import type { Channel } from '@/lib/api';
import { CHANNEL_META } from './Avatar';
import { TelegramLinks } from './ConnectMenu';

function Kbd({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="rounded-md border border-[var(--border)] bg-[var(--surface)] px-1.5 py-0.5 font-mono text-[11px] shadow-sm">
      {children}
    </kbd>
  );
}

export function EmptyState({
  channels,
  onConnect,
}: {
  channels: Channel[];
  /** Owners and admins: open the Channels page. */
  onConnect?: () => void;
}) {
  const telegram = channels.filter((c) => c.type === 'telegram' && !c.business && c.active);

  if (channels.length) {
    return (
      <div className="chat-pattern hidden flex-1 md:flex items-center justify-center p-8">
        <div className="max-w-sm text-center">
          <div className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-[var(--surface)] text-[var(--accent)] shadow-sm ring-1 ring-[var(--border)]">
            <MessagesSquare className="size-6" strokeWidth={1.8} />
          </div>
          <h2 className="mt-4 text-lg font-semibold tracking-tight">Pick a conversation</h2>
          <p className="mt-1 text-sm text-[var(--muted)]">Every Telegram group and Facebook Page in one place.</p>
          <div className="mt-5 flex flex-wrap justify-center gap-x-4 gap-y-2 text-xs text-[var(--muted)]">
            <span>
              <Kbd>⌘K</Kbd> search
            </span>
            <span>
              <Kbd>Alt ↑↓</Kbd> switch chat
            </span>
            <span>
              <Kbd>Esc</Kbd> close
            </span>
          </div>
          {telegram.map((c) => (
            <div
              key={c.id}
              className="mt-8 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-2 text-left shadow-sm"
            >
              <TelegramLinks channel={c} />
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="chat-pattern hidden flex-1 items-center justify-center overflow-y-auto p-8 md:flex">
      <div className="w-full max-w-md text-center">
        <h2 className="text-2xl font-semibold tracking-tight">Connect your first channel</h2>
        <p className="mt-1 text-sm text-[var(--muted)]">Messages appear here the moment they arrive.</p>
        <div className="mt-6 grid grid-cols-2 gap-3 text-left">
          {[
            { ...CHANNEL_META.telegram, title: 'Telegram bot', text: 'Groups and private chats' },
            { ...CHANNEL_META.facebook, title: 'Facebook Pages', text: 'Messenger chats of your Pages' },
          ].map((c) => (
            <div key={c.title} className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 shadow-sm">
              <span className={`flex size-10 items-center justify-center rounded-xl text-white ${c.bg}`}>
                <c.Mark className="size-5" />
              </span>
              <h3 className="mt-3 text-sm font-semibold">{c.title}</h3>
              <p className="text-xs text-[var(--muted)]">{c.text}</p>
            </div>
          ))}
        </div>
        {onConnect ? (
          <button
            onClick={onConnect}
            className="mt-5 w-full rounded-xl bg-gradient-to-br from-[var(--accent)] to-[var(--accent-2)] py-2.5 text-sm font-semibold text-white shadow-md shadow-violet-500/25 transition hover:brightness-110"
          >
            Open Channels
          </button>
        ) : (
          <p className="mt-5 text-sm text-[var(--muted)]">An owner or admin of your team can connect them.</p>
        )}
      </div>
    </div>
  );
}
