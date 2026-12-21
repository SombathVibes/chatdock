'use client';

import { Check, Link2, Plus, UsersRound } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Channel } from '@/lib/api';
import { TelegramMark } from './Avatar';

export function telegramLinks(channel: Channel) {
  const username = channel.name.replace(/^@/, '');
  return {
    username,
    /** Opens Telegram's "choose a group" screen and adds the bot to the group picked. */
    addToGroup: `https://t.me/${username}?startgroup=true`,
    /** Customers click this to start a private chat with the bot. */
    chat: `https://t.me/${username}`,
  };
}

/** One-click links for each Telegram bot: add it to a group, or share a chat link. */
export function TelegramLinks({ channel, compact }: { channel: Channel; compact?: boolean }) {
  const [copied, setCopied] = useState(false);
  const links = telegramLinks(channel);

  function copy() {
    void navigator.clipboard.writeText(links.chat);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  const row = `flex w-full items-start gap-3 rounded-lg text-left transition hover:bg-[var(--surface-2)] ${compact ? 'p-2' : 'p-3'}`;
  const icon = 'flex size-8 shrink-0 items-center justify-center rounded-lg';

  return (
    <div className="space-y-0.5">
      <a href={links.addToGroup} target="_blank" rel="noreferrer" className={row}>
        <span className={`${icon} bg-telegram text-white`}>
          <UsersRound className="size-4" />
        </span>
        <span>
          <span className="block text-[13px] font-semibold">Add to a Telegram group</span>
          <span className="block text-xs text-[var(--muted)]">Opens Telegram. Pick a group and it appears here instantly.</span>
        </span>
      </a>
      <button onClick={copy} className={row}>
        <span className={`${icon} bg-[var(--accent-soft)] text-[var(--accent)]`}>
          {copied ? <Check className="size-4" /> : <Link2 className="size-4" />}
        </span>
        <span className="min-w-0">
          <span className="block text-[13px] font-semibold">{copied ? 'Link copied' : 'Copy chat link'}</span>
          <span className="block truncate text-xs text-[var(--muted)]">
            Share it so customers can message you: <span className="font-mono">t.me/{links.username}</span>
          </span>
        </span>
      </button>
    </div>
  );
}

export function ConnectMenu({ channels }: { channels: Channel[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const telegram = channels.filter((c) => c.type === 'telegram');

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', esc);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-label="Add a group or share a chat link"
        title="Add a group or share a chat link"
        className={`flex size-8 items-center justify-center rounded-lg transition ${
          open ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]'
        }`}
      >
        <Plus className="size-[18px]" />
      </button>

      {open && (
        <div className="absolute top-10 right-0 z-30 w-[320px] animate-in rounded-xl border border-[var(--border)] bg-[var(--surface)] p-1.5 shadow-xl">
          {telegram.length === 0 && (
            <p className="p-3 text-[13px] text-[var(--muted)]">
              No Telegram bot connected yet. Add <code className="font-mono">TELEGRAM_BOT_TOKEN</code> to the API settings.
            </p>
          )}
          {telegram.map((channel) => (
            <div key={channel.id}>
              {telegram.length > 1 && (
                <p className="flex items-center gap-1.5 px-2 pt-2 pb-1 text-xs font-semibold text-[var(--muted)]">
                  <TelegramMark className="size-3 text-telegram" /> {channel.name}
                </p>
              )}
              <TelegramLinks channel={channel} compact />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
