'use client';

import { Check, ChevronDown, Search, X } from 'lucide-react';
import { forwardRef, useEffect, useRef, useState } from 'react';
import type { Channel, Conversation } from '@/lib/api';
import { listTime } from '@/lib/format';
import { Avatar, FacebookMark, TelegramMark } from './Avatar';
import { ConnectMenu } from './ConnectMenu';

export type Tab = 'all' | 'unread' | 'group' | 'private';

const TABS: { id: Tab; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'unread', label: 'Unread' },
  { id: 'group', label: 'Groups' },
  { id: 'private', label: 'Direct' },
];

interface Props {
  title: string;
  /** The open team, so nobody answers from the wrong one. */
  teamName: string;
  channels: Channel[];
  conversations: Conversation[];
  loading: boolean;
  selectedId: string | null;
  onSelect: (id: string) => void;
  tab: Tab;
  onTab: (t: Tab) => void;
  query: string;
  onQuery: (q: string) => void;
  unreadTotal: number;
  /** Hidden on phones while a chat is open. */
  hidden?: boolean;
  /** Facebook view: pick one Page. Telegram view: the bot or a personal account. Shown when there are two or more. */
  pages?: PageOption[];
  pageId?: string | null;
  onPage?: (id: string | null) => void;
  pageKind?: 'facebook' | 'telegram';
  onManage?: () => void;
}

export interface PageOption {
  id: string;
  name: string;
  unread: number;
}

/** "All Pages ▾": show only one Facebook Page's (or Telegram account's) chats. */
function PagePicker({
  pages,
  pageId,
  onPage,
  kind,
}: {
  kind: 'facebook' | 'telegram';
  pages: PageOption[];
  pageId: string | null;
  onPage: (id: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  const current = pages.find((p) => p.id === pageId);
  const all = kind === 'facebook' ? 'All Pages' : 'All accounts';

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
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

  const shown = pages.filter((p) => p.name.toLowerCase().includes(q.trim().toLowerCase()));
  const pick = (id: string | null) => {
    onPage(id);
    setOpen(false);
    setQ('');
  };
  const item =
    'flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left text-[13px] transition hover:bg-[var(--surface-2)]';

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center gap-2 rounded-xl border border-[var(--border)] px-3 py-2 text-left text-[13px] font-medium transition hover:bg-[var(--surface-2)]"
      >
        {kind === 'facebook' ? (
          <FacebookMark className="size-3.5 shrink-0 text-facebook" />
        ) : (
          <TelegramMark className="size-3.5 shrink-0 text-telegram" />
        )}
        <span className="min-w-0 flex-1 truncate">{current ? current.name : `${all} (${pages.length})`}</span>
        <ChevronDown className={`size-4 shrink-0 text-[var(--muted)] transition ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="absolute top-11 right-0 left-0 z-30 animate-in rounded-xl border border-[var(--border)] bg-[var(--surface)] p-1.5 shadow-xl">
          {pages.length > 6 && (
            <input
              autoFocus
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={kind === 'facebook' ? 'Find a Page' : 'Find an account'}
              className="mb-1 w-full rounded-lg bg-[var(--surface-2)] px-2.5 py-1.5 text-base outline-none placeholder:text-[var(--muted)] md:text-[13px]"
            />
          )}
          <div className="max-h-72 overflow-y-auto">
            {!q && (
              <button onClick={() => pick(null)} className={item}>
                <span className="flex-1 font-medium">{all}</span>
                {!pageId && <Check className="size-4 text-[var(--accent)]" />}
              </button>
            )}
            {shown.map((p) => (
              <button key={p.id} onClick={() => pick(p.id)} className={item}>
                <span className="min-w-0 flex-1 truncate">{p.name}</span>
                {p.unread > 0 && (
                  <span className="rounded-full bg-[var(--accent)] px-1.5 text-[11px] leading-5 font-semibold text-white tabular-nums">
                    {p.unread > 99 ? '99+' : p.unread}
                  </span>
                )}
                {pageId === p.id && <Check className="size-4 text-[var(--accent)]" />}
              </button>
            ))}
            {shown.length === 0 && <p className="px-2 py-3 text-center text-xs text-[var(--muted)]">Nothing matches.</p>}
          </div>
        </div>
      )}
    </div>
  );
}

export const ConversationList = forwardRef<HTMLInputElement, Props>(function ConversationList(
  {
    title,
    teamName,
    channels,
    conversations,
    loading,
    selectedId,
    onSelect,
    tab,
    onTab,
    query,
    onQuery,
    unreadTotal,
    hidden,
    pages,
    pageId,
    onPage,
    pageKind,
    onManage,
  },
  searchRef,
) {
  return (
    <section
      className={`${hidden ? 'hidden md:flex' : 'flex'} min-h-0 w-full flex-1 flex-col bg-[var(--surface)] md:w-[300px] md:flex-none md:shrink-0 md:border-r md:border-[var(--border)] lg:w-[340px]`}
    >
      <header className="space-y-3 px-4 pt-5 pb-3">
        <div className="flex items-center justify-between">
          <div className="min-w-0">
            <p className="truncate text-xs font-medium text-[var(--muted)]">{teamName}</p>
            <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
          </div>
          <div className="flex items-center gap-2">
            {unreadTotal > 0 && <span className="text-xs font-medium text-[var(--muted)]">{unreadTotal} unread</span>}
            <ConnectMenu channels={channels} onManage={onManage} />
          </div>
        </div>

        {pages && pages.length > 1 && onPage && (
          <PagePicker kind={pageKind ?? 'facebook'} pages={pages} pageId={pageId ?? null} onPage={onPage} />
        )}

        <label className="flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 transition focus-within:border-[var(--accent)] focus-within:ring-4 focus-within:ring-[var(--accent-soft)]">
          <Search className="size-4 text-[var(--muted)]" />
          <input
            ref={searchRef}
            value={query}
            onChange={(e) => onQuery(e.target.value)}
            placeholder="Search conversations"
            className="w-full bg-transparent text-base outline-none placeholder:text-[var(--muted)] md:text-sm"
          />
          {query ? (
            <button
              onClick={() => onQuery('')}
              aria-label="Clear search"
              className="text-[var(--muted)] hover:text-[var(--text)]"
            >
              <X className="size-3.5" />
            </button>
          ) : (
            <kbd className="hidden rounded-md border md:inline border-[var(--border)] px-1.5 font-mono text-[10px] text-[var(--muted)]">
              ⌘K
            </kbd>
          )}
        </label>

        <div className="flex gap-1 rounded-xl bg-[var(--surface-2)] p-1">
          {TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => onTab(t.id)}
              className={`flex-1 rounded-lg py-1.5 text-xs font-medium transition ${
                tab === t.id
                  ? 'bg-[var(--surface)] text-[var(--text)] shadow-sm ring-1 ring-[var(--border)]'
                  : 'text-[var(--muted)] hover:text-[var(--text)]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </header>

      <ul className="flex-1 space-y-0.5 overflow-y-auto px-2 pb-3">
        {loading &&
          Array.from({ length: 7 }, (_, i) => (
            <li key={i} className="flex items-center gap-3 px-3 py-3">
              <div className="skeleton size-11 rounded-full" />
              <div className="flex-1 space-y-2">
                <div className="skeleton h-3 w-2/3 rounded" />
                <div className="skeleton h-2.5 w-full rounded" />
              </div>
            </li>
          ))}

        {!loading &&
          conversations.map((c) => {
            const active = c.id === selectedId;
            const unread = c.unreadCount > 0;
            return (
              <li key={c.id}>
                <button
                  onClick={() => onSelect(c.id)}
                  className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition ${
                    active ? 'bg-[var(--accent-soft)]' : 'hover:bg-[var(--surface-2)]'
                  }`}
                >
                  <Avatar name={c.title} channel={c.channel.type} group={c.type === 'group'} photo={c.avatarRef} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className={`truncate text-[14px] ${unread ? 'font-semibold' : 'font-medium'}`}>{c.title}</span>
                      <span
                        className={`shrink-0 text-[11px] tabular-nums ${
                          unread ? 'font-medium text-[var(--accent)]' : 'text-[var(--muted)]'
                        }`}
                      >
                        {listTime(c.lastMessageAt)}
                      </span>
                    </div>
                    <div className="mt-0.5 flex items-center justify-between gap-2">
                      <span className={`truncate text-[13px] ${unread ? 'text-[var(--text)]' : 'text-[var(--muted)]'}`}>
                        {c.lastMessagePreview || 'No messages yet'}
                      </span>
                      {unread && (
                        <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] px-1.5 text-[11px] font-semibold text-white tabular-nums">
                          {c.unreadCount > 99 ? '99+' : c.unreadCount}
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              </li>
            );
          })}

        {!loading && conversations.length === 0 && (
          <li className="px-6 py-16 text-center text-sm text-[var(--muted)]">
            {query ? `No conversations match “${query}”.` : 'Nothing here yet.'}
          </li>
        )}
      </ul>
    </section>
  );
});
