'use client';

import { Bot, Check, Link2, LoaderCircle, LogOut, MessagesSquare, Search, Unplug, UserRound, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, type ChannelItem, type ChannelsOverview } from '@/lib/api';
import { listTime } from '@/lib/format';
import { Avatar, FacebookMark, TelegramMark } from './Avatar';
import { ConnectAccountDialog } from './ConnectAccountDialog';
import { ConnectBotDialog } from './ConnectBotDialog';

type Filter = 'all' | 'facebook' | 'telegram';

function plural(n: number, one: string, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`;
}

/** The tab an item belongs to: personal accounts are Telegram too. */
const platform = (i: ChannelItem) => (i.kind === 'facebook' ? 'facebook' : 'telegram');

const KIND_LABEL = { facebook: 'Facebook Page', telegram: 'Telegram group', business: 'Personal Telegram account' };

/** Every connected Facebook Page, Telegram group and personal account, with search and (bulk) remove. Owners and admins only. */
export function ChannelsPage({
  onOpen,
  onChanged,
  onError,
  reloadKey,
}: {
  /** Changes when the server reports a change: load the list again. */
  reloadKey: number;
  /** Show this Page's chats (or this group's chat) in the inbox. */
  onOpen: (item: ChannelItem) => void;
  /** Something was removed: reload the inbox's channel list. */
  onChanged: () => void;
  onError: (message: string) => void;
}) {
  const [data, setData] = useState<ChannelsOverview | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [copied, setCopied] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [botDialog, setBotDialog] = useState(false);

  const load = useCallback(
    () =>
      api
        .channelsOverview()
        .then(setData)
        .catch((e: Error) => onError(e.message)),
    [onError],
  );
  useEffect(() => {
    void load();
  }, [load, reloadKey]);

  const items = data?.items ?? [];
  const counts = useMemo(
    () => ({
      all: items.length,
      facebook: items.filter((i) => i.kind === 'facebook').length,
      telegram: items.filter((i) => platform(i) === 'telegram').length,
    }),
    [items],
  );

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items
      .filter(
        (i) =>
          (filter === 'all' || platform(i) === filter) &&
          (!q || i.name.toLowerCase().includes(q) || i.externalId.toLowerCase().includes(q)),
      )
      .sort((a, b) => (b.lastMessageAt ?? '').localeCompare(a.lastMessageAt ?? '') || a.name.localeCompare(b.name));
  }, [items, filter, query]);

  const removableVisible = visible.filter((i) => i.removable);
  const allChecked = removableVisible.length > 0 && removableVisible.every((i) => selected.has(i.id));

  function toggle(id: string) {
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    setSelected(allChecked ? new Set() : new Set(removableVisible.map((i) => i.id)));
  }

  function copy(item: ChannelItem) {
    void navigator.clipboard.writeText(`https://m.me/${item.externalId}`);
    setCopied(item.id);
    setTimeout(() => setCopied(null), 1500);
  }

  async function remove(list: ChannelItem[]) {
    if (!list.length) return;
    const pages = list.filter((i) => i.kind === 'facebook').length;
    const groups = list.filter((i) => i.kind === 'telegram').length;
    const accounts = list.length - pages - groups;
    const what = [
      pages && plural(pages, 'Facebook Page'),
      groups && plural(groups, 'Telegram group'),
      accounts && plural(accounts, 'personal account'),
    ]
      .filter(Boolean)
      .join(' and ');
    const name = list.length === 1 ? `"${list[0].name}"` : what;
    const lines = [
      pages ? 'New messages to removed Pages stop coming in.' : '',
      groups ? 'The bot leaves the group. To bring it back, add the bot to the group again.' : '',
      accounts
        ? 'New messages to removed personal accounts are ignored. To cut the link fully, also remove the bot in Telegram → Settings → Chat Automation.'
        : '',
      'Old chats stay in the inbox.',
    ].filter(Boolean);
    if (!confirm(`Remove ${name} from ChatDock?\n\n${lines.join('\n')}`)) return;

    setBusy(new Set(list.map((i) => i.id)));
    const failed: string[] = [];
    for (const item of list) {
      try {
        if (item.kind === 'facebook') await api.disconnectFacebookPage(item.externalId);
        else if (item.kind === 'business') await api.removeTelegramAccount(item.id);
        else await api.leaveTelegramGroup(item.id);
      } catch {
        failed.push(item.name);
      }
    }
    if (failed.length) onError(`Could not remove: ${failed.join(', ')}`);
    setSelected(new Set());
    await load();
    setBusy(new Set());
    onChanged();
  }

  async function answer(request: ChannelsOverview['requests'][number], approve: boolean) {
    const who = request.username ? `${request.name} (@${request.username})` : request.name;
    if (
      approve &&
      !confirm(
        `Approve ${who}?\n\nEveryone on your team will be able to read and answer the private chats this person shared with the bot.`,
      )
    )
      return;
    setBusy(new Set([request.id]));
    try {
      if (approve) await api.approveTelegramAccount(request.id);
      else await api.removeTelegramAccount(request.id);
    } catch (e) {
      onError((e as Error).message);
    }
    await load();
    setBusy(new Set());
    onChanged();
  }

  async function disconnectBot() {
    const name = `@${data?.telegram.username}`;
    if (
      !confirm(
        `Disconnect ${name} from ChatDock?\n\nNew Telegram messages stop coming in, and nobody can reply to old Telegram chats. Old chats stay in the inbox.`,
      )
    )
      return;
    setBusy(new Set(['bot']));
    try {
      await api.disconnectTelegramBot();
    } catch (e) {
      onError((e as Error).message);
    }
    await load();
    setBusy(new Set());
    onChanged();
  }

  const accountCount = items.filter((i) => i.kind === 'business').length;
  const filters: { id: Filter; label: string }[] = [
    { id: 'all', label: 'All' },
    { id: 'facebook', label: 'Facebook' },
    { id: 'telegram', label: 'Telegram' },
  ];
  const chosen = items.filter((i) => selected.has(i.id));
  const button = 'flex h-9 items-center gap-2 rounded-lg px-3 text-[13px] font-medium transition';

  return (
    <section className="flex min-h-0 w-full flex-1 flex-col bg-[var(--surface)]">
      <div className="mx-auto flex min-h-0 w-full max-w-4xl flex-1 flex-col">
        <header className="space-y-4 px-4 pt-5 pb-3 md:px-8 md:pt-8">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h1 className="text-xl font-semibold tracking-tight md:text-2xl">Channels</h1>
              <p className="mt-0.5 text-sm text-[var(--muted)]">
                {data
                  ? [
                      plural(counts.facebook, 'Facebook Page'),
                      plural(counts.telegram - accountCount, 'Telegram group'),
                      accountCount ? plural(accountCount, 'personal account') : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')
                  : 'Loading…'}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {data?.facebook.loginReady && (
                <a href="/api/channels/facebook/connect" className={`${button} bg-facebook text-white hover:brightness-110`}>
                  <FacebookMark className="size-4" /> Add Facebook Pages
                </a>
              )}
              {data && !data.telegram.username && (
                <button onClick={() => setBotDialog(true)} className={`${button} bg-telegram text-white hover:brightness-110`}>
                  <TelegramMark className="size-4" /> Connect Telegram bot
                </button>
              )}
              {data?.telegram.username && (
                <a
                  href={`https://t.me/${data.telegram.username}?startgroup=true`}
                  target="_blank"
                  rel="noreferrer"
                  className={`${button} bg-[var(--surface-2)] ring-1 ring-[var(--border)] hover:bg-[var(--surface)]`}
                >
                  <TelegramMark className="size-4 text-telegram" /> Add Telegram group
                </a>
              )}
              {data?.telegram.username && (
                <button
                  onClick={() => setConnecting(true)}
                  className={`${button} bg-[var(--surface-2)] ring-1 ring-[var(--border)] hover:bg-[var(--surface)]`}
                >
                  <UserRound className="size-4 text-telegram" /> Connect personal account
                </button>
              )}
            </div>
          </div>

          {data?.telegram.username && (
            <div className="flex items-center gap-2 text-[13px] text-[var(--muted)]">
              <Bot className="size-4 text-telegram" />
              <span className="min-w-0 truncate">
                Telegram bot: <b className="font-medium text-[var(--text)]">@{data.telegram.username}</b>
              </span>
              <button
                onClick={() => void disconnectBot()}
                disabled={busy.size > 0}
                className="rounded-lg px-2 py-1 text-xs font-medium hover:bg-rose-500/10 hover:text-rose-600 disabled:opacity-60"
              >
                Disconnect
              </button>
            </div>
          )}

          {data?.requests.map((r) => (
            <div
              key={r.id}
              className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3"
            >
              <Avatar name={r.name} channel="telegram" />
              <p className="min-w-0 flex-1 basis-48 text-[13px]">
                <b>{r.name}</b>
                {r.username && <span className="text-[var(--muted)]"> @{r.username}</span>} connected their Telegram account to
                your bot. Approve only if you know this person.
              </p>
              <div className="flex gap-2">
                <button
                  onClick={() => void answer(r, true)}
                  disabled={busy.size > 0}
                  className={`${button} bg-[var(--accent)] text-white hover:brightness-110 disabled:opacity-60`}
                >
                  Approve
                </button>
                <button
                  onClick={() => void answer(r, false)}
                  disabled={busy.size > 0}
                  className={`${button} bg-[var(--surface)] ring-1 ring-[var(--border)] disabled:opacity-60`}
                >
                  Refuse
                </button>
              </div>
            </div>
          ))}

          <div className="flex flex-col gap-2 sm:flex-row">
            <label className="flex flex-1 items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 transition focus-within:border-[var(--accent)] focus-within:ring-4 focus-within:ring-[var(--accent-soft)]">
              <Search className="size-4 text-[var(--muted)]" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search Pages and groups"
                className="w-full bg-transparent text-base outline-none placeholder:text-[var(--muted)] md:text-sm"
              />
              {query && (
                <button
                  onClick={() => setQuery('')}
                  aria-label="Clear search"
                  className="text-[var(--muted)] hover:text-[var(--text)]"
                >
                  <X className="size-3.5" />
                </button>
              )}
            </label>
            <div className="flex gap-1 rounded-xl bg-[var(--surface-2)] p-1">
              {filters.map((f) => (
                <button
                  key={f.id}
                  onClick={() => setFilter(f.id)}
                  className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap transition ${
                    filter === f.id
                      ? 'bg-[var(--surface)] text-[var(--text)] shadow-sm ring-1 ring-[var(--border)]'
                      : 'text-[var(--muted)] hover:text-[var(--text)]'
                  }`}
                >
                  {f.label}
                  <span className="text-[11px] text-[var(--muted)] tabular-nums">{counts[f.id]}</span>
                </button>
              ))}
            </div>
          </div>

          {removableVisible.length > 0 && (
            <div className="flex h-9 items-center gap-3 px-3">
              <input
                type="checkbox"
                checked={allChecked}
                onChange={toggleAll}
                aria-label="Select all"
                className="size-4 cursor-pointer accent-[var(--accent)]"
              />
              {chosen.length > 0 ? (
                <>
                  <span className="text-[13px] font-medium">{chosen.length} selected</span>
                  <button
                    onClick={() => void remove(chosen)}
                    disabled={busy.size > 0}
                    className="ml-auto flex h-8 items-center gap-1.5 rounded-lg bg-rose-500/10 px-3 text-xs font-semibold text-rose-600 transition hover:bg-rose-500/15 disabled:opacity-60 dark:text-rose-400"
                  >
                    {busy.size > 0 ? <LoaderCircle className="size-3.5 animate-spin" /> : <Unplug className="size-3.5" />}
                    Remove {chosen.length}
                  </button>
                  <button
                    onClick={() => setSelected(new Set())}
                    className="text-xs font-medium text-[var(--muted)] hover:text-[var(--text)]"
                  >
                    Cancel
                  </button>
                </>
              ) : (
                <span className="text-xs text-[var(--muted)]">Select several to remove them together</span>
              )}
            </div>
          )}
        </header>

        <ul className="flex-1 space-y-0.5 overflow-y-auto px-2 pb-6 md:px-6">
          {!data &&
            Array.from({ length: 6 }, (_, i) => (
              <li key={i} className="flex items-center gap-3 px-3 py-3">
                <div className="skeleton size-11 rounded-full" />
                <div className="flex-1 space-y-2">
                  <div className="skeleton h-3 w-1/3 rounded" />
                  <div className="skeleton h-2.5 w-1/2 rounded" />
                </div>
              </li>
            ))}

          {visible.map((item) => {
            const isBusy = busy.has(item.id);
            const kindLabel = KIND_LABEL[item.kind];
            const detail = [
              kindLabel,
              item.kind === 'telegram' ? null : plural(item.chats, 'chat'),
              item.lastMessageAt ? `last message ${listTime(item.lastMessageAt)}` : 'no messages yet',
            ]
              .filter(Boolean)
              .join(' · ');
            return (
              <li
                key={item.id}
                className={`flex items-center gap-3 rounded-xl px-3 py-2.5 transition ${
                  selected.has(item.id) ? 'bg-[var(--accent-soft)]' : 'hover:bg-[var(--surface-2)]'
                } ${isBusy ? 'opacity-60' : ''}`}
              >
                {item.removable ? (
                  <input
                    type="checkbox"
                    checked={selected.has(item.id)}
                    onChange={() => toggle(item.id)}
                    aria-label={`Select ${item.name}`}
                    className="size-4 shrink-0 cursor-pointer accent-[var(--accent)]"
                  />
                ) : (
                  <span className="size-4 shrink-0" />
                )}
                <button onClick={() => onOpen(item)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                  <Avatar name={item.name} channel={platform(item)} group={item.kind === 'telegram'} />
                  <span className="min-w-0">
                    <span className="flex items-center gap-2">
                      <span className="truncate text-[14px] font-semibold">{item.name}</span>
                      {item.unread > 0 && (
                        <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] px-1.5 text-[11px] font-semibold text-white tabular-nums">
                          {item.unread > 99 ? '99+' : item.unread}
                        </span>
                      )}
                    </span>
                    {item.problem ? (
                      <span className="block text-xs text-rose-600 dark:text-rose-400">
                        {item.problem === 'disconnected'
                          ? 'Disconnected in Telegram. Connect the bot again in Settings → Chat Automation.'
                          : 'Can only read. Allow replies in Telegram: Settings → Chat Automation.'}
                      </span>
                    ) : (
                      <span className="block truncate text-xs text-[var(--muted)]">{detail}</span>
                    )}
                  </span>
                </button>

                <div className="flex shrink-0 items-center gap-1">
                  <button
                    onClick={() => onOpen(item)}
                    title={
                      item.kind === 'facebook'
                        ? 'Show this Page’s chats'
                        : item.kind === 'business'
                          ? 'Show this account’s chats'
                          : 'Open this group'
                    }
                    aria-label={`Open ${item.name}`}
                    className="flex h-8 items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-[var(--muted)] transition hover:bg-[var(--surface)] hover:text-[var(--text)]"
                  >
                    <MessagesSquare className="size-3.5" />
                    <span className="hidden sm:inline">Chats</span>
                  </button>
                  {item.kind === 'facebook' && (
                    <button
                      onClick={() => copy(item)}
                      title="Copy the Messenger link for customers"
                      aria-label={`Copy Messenger link for ${item.name}`}
                      className="flex h-8 items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-[var(--muted)] transition hover:bg-[var(--surface)] hover:text-[var(--text)]"
                    >
                      {copied === item.id ? <Check className="size-3.5 text-emerald-500" /> : <Link2 className="size-3.5" />}
                      <span className="hidden sm:inline">{copied === item.id ? 'Copied' : 'Link'}</span>
                    </button>
                  )}
                  {item.removable && (
                    <button
                      onClick={() => void remove([item])}
                      disabled={busy.size > 0}
                      title={item.kind === 'telegram' ? 'The bot leaves this group' : 'Remove from ChatDock'}
                      aria-label={`Remove ${item.name}`}
                      className="flex h-8 items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-[var(--muted)] transition hover:bg-rose-500/10 hover:text-rose-600 disabled:opacity-60"
                    >
                      {isBusy ? (
                        <LoaderCircle className="size-3.5 animate-spin" />
                      ) : item.kind === 'telegram' ? (
                        <LogOut className="size-3.5" />
                      ) : (
                        <Unplug className="size-3.5" />
                      )}
                      <span className="hidden sm:inline">{item.kind === 'telegram' ? 'Leave' : 'Remove'}</span>
                    </button>
                  )}
                </div>
              </li>
            );
          })}

          {data && visible.length === 0 && (
            <li className="px-6 py-16 text-center text-sm text-[var(--muted)]">
              {query
                ? `Nothing matches “${query}”.`
                : filter === 'telegram'
                  ? data.telegram.username
                    ? 'No Telegram groups yet. Click “Add Telegram group” above.'
                    : 'No Telegram bot yet. Click “Connect Telegram bot” above.'
                  : filter === 'facebook'
                    ? 'No Facebook Pages yet. Click “Add Facebook Pages” above.'
                    : data.telegram.username
                      ? 'No groups or Pages yet. Use the buttons above.'
                      : 'Nothing connected yet. Use the buttons above.'}
            </li>
          )}
        </ul>
      </div>
      {botDialog && (
        <ConnectBotDialog
          onClose={() => setBotDialog(false)}
          onConnected={() => {
            void load();
            onChanged();
          }}
        />
      )}
      {connecting && data?.telegram.username && (
        <ConnectAccountDialog
          username={data.telegram.username}
          businessMode={data.telegram.businessMode}
          onClose={() => setConnecting(false)}
        />
      )}
    </section>
  );
}
