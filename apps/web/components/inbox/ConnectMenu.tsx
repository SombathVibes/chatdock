'use client';

import { Check, ChevronRight, Link2, Plus, UsersRound } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api, type Channel, type FacebookStatus } from '@/lib/api';
import { FacebookMark, TelegramMark } from './Avatar';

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

/** Facebook Pages: connect with Facebook Login, share each Messenger link, disconnect. */
function FacebookSection({ channels, onManage }: { channels: Channel[]; onManage?: () => void }) {
  const [status, setStatus] = useState<FacebookStatus | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  // Status is for owners/admins; others just see the Pages we already know.
  useEffect(() => {
    api
      .facebookStatus()
      .then(setStatus)
      .catch(() => {});
  }, []);
  const isAdmin = status !== null;
  const pages =
    status?.pages ?? channels.filter((c) => c.type === 'facebook' && c.active).map((c) => ({ id: c.externalId, name: c.name }));

  function copy(id: string) {
    void navigator.clipboard.writeText(`https://m.me/${id}`);
    setCopied(id);
    setTimeout(() => setCopied(null), 1500);
  }

  const row = 'flex w-full items-start gap-3 rounded-lg p-2 text-left transition hover:bg-[var(--surface-2)]';
  const icon = 'flex size-8 shrink-0 items-center justify-center rounded-lg';

  // Agents: the Pages' Messenger links, in a short scrolling list.
  if (!isAdmin) {
    return pages.length === 0 ? (
      <p className="px-2 py-1.5 text-xs text-[var(--muted)]">No Facebook Pages yet. An owner or admin can connect them here.</p>
    ) : (
      <div className="max-h-56 overflow-y-auto">
        {pages.map((page) => (
          <button key={page.id} onClick={() => copy(page.id)} className={row}>
            <span className={`${icon} bg-facebook text-white`}>
              {copied === page.id ? <Check className="size-4" /> : <FacebookMark className="size-4" />}
            </span>
            <span className="min-w-0">
              <span className="block truncate text-[13px] font-semibold">{copied === page.id ? 'Link copied' : page.name}</span>
              <span className="block truncate text-xs text-[var(--muted)]">
                Copy Messenger link: <span className="font-mono">m.me/{page.id}</span>
              </span>
            </span>
          </button>
        ))}
      </div>
    );
  }

  // Owners/admins: a one-line summary. The full list lives on the Channels page.
  return (
    <>
      {pages.length > 0 && (
        <button onClick={onManage} className={row}>
          <span className={`${icon} bg-facebook text-white`}>
            <FacebookMark className="size-4" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[13px] font-semibold">
              {pages.length} {pages.length === 1 ? 'Page' : 'Pages'} connected
            </span>
            <span className="block truncate text-xs text-[var(--muted)]">{pages.map((p) => p.name).join(', ')}</span>
          </span>
          <span className="flex items-center gap-0.5 self-center text-xs font-semibold text-[var(--accent)]">
            Manage <ChevronRight className="size-3.5" />
          </span>
        </button>
      )}
      {status.loginReady ? (
        <a href="/api/channels/facebook/connect" className={row}>
          <span className={`${icon} bg-[var(--accent-soft)] text-[var(--accent)]`}>
            <Plus className="size-4" />
          </span>
          <span>
            <span className="block text-[13px] font-semibold">
              {pages.length ? 'Add Facebook Pages' : 'Connect Facebook Pages'}
            </span>
            <span className="block text-xs text-[var(--muted)]">Log in with Facebook and tick the Pages to show here.</span>
          </span>
        </a>
      ) : (
        <div className={row}>
          <span className={`${icon} bg-facebook text-white`}>
            <FacebookMark className="size-4" />
          </span>
          <span className="min-w-0">
            <span className="block text-[13px] font-semibold">Connect Facebook Pages</span>
            <span className="block text-xs text-[var(--muted)]">Not available on this server yet.</span>
          </span>
        </div>
      )}
    </>
  );
}

export function ConnectMenu({ channels, onManage }: { channels: Channel[]; onManage?: () => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const telegram = channels.filter((c) => c.type === 'telegram' && !c.business && c.active);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    // Capture phase + stop: Esc closes only this menu, not the open chat behind it.
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopImmediatePropagation();
      setOpen(false);
    };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', esc, true);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', esc, true);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-label="Connect channels and share chat links"
        title="Connect channels and share chat links"
        className={`flex size-8 items-center justify-center rounded-lg transition ${
          open
            ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
            : 'text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]'
        }`}
      >
        <Plus className="size-[18px]" />
      </button>

      {open && (
        <div className="absolute top-10 right-0 z-30 w-[min(340px,calc(100vw-2rem))] animate-in rounded-xl border border-[var(--border)] bg-[var(--surface)] p-1.5 shadow-xl">
          <p className="flex items-center gap-1.5 px-2 pt-1.5 pb-0.5 text-[11px] font-semibold tracking-wide text-[var(--muted)] uppercase">
            <TelegramMark className="size-3 text-telegram" /> Telegram
          </p>
          {telegram.length === 0 && (
            <p className="px-2 py-1.5 text-xs text-[var(--muted)]">
              No Telegram bot yet.{' '}
              {onManage ? (
                <button
                  onClick={() => {
                    setOpen(false);
                    onManage();
                  }}
                  className="font-semibold text-[var(--accent)]"
                >
                  Connect one on the Channels page
                </button>
              ) : (
                'An owner or admin can connect one.'
              )}
            </p>
          )}
          {telegram.map((channel) => (
            <div key={channel.id}>
              {telegram.length > 1 && <p className="px-2 pt-2 pb-1 text-xs font-semibold text-[var(--muted)]">{channel.name}</p>}
              <TelegramLinks channel={channel} compact />
            </div>
          ))}
          <div className="my-1 border-t border-[var(--border)]" />
          <p className="flex items-center gap-1.5 px-2 pt-1 pb-0.5 text-[11px] font-semibold tracking-wide text-[var(--muted)] uppercase">
            <FacebookMark className="size-3 text-facebook" /> Facebook
          </p>
          <FacebookSection
            channels={channels}
            onManage={
              onManage &&
              (() => {
                setOpen(false);
                onManage();
              })
            }
          />
        </div>
      )}
    </div>
  );
}
