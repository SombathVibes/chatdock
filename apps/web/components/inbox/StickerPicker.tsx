'use client';

import { Check, Clock, LoaderCircle, Plus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api, type DiscoverSet, type StickerItem, type StickerPickerData } from '@/lib/api';
import { Sticker } from './Sticker';

const media = (fileId: string) => `/api/media/telegram/${fileId}`;

// Loaded once per session; refreshed after adding/removing a set or sending a sticker.
let cached: Promise<StickerPickerData> | null = null;
export function refreshStickers() {
  cached = null;
}

export function Thumb({ item, size = 'size-14' }: { item: StickerItem; size?: string }) {
  // A still thumbnail keeps a grid of 40 stickers light; stickers without one are drawn for real.
  if (item.thumbId) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={media(item.thumbId)} alt={item.emoji ?? 'sticker'} loading="lazy" className={`${size} object-contain`} />
    );
  }
  return <Sticker src={media(item.fileId)} format={item.format} emoji={item.emoji} size={`${size} text-3xl`} />;
}

/** Telegram-style sticker panel: recent stickers and sticker sets, with tabs at the bottom. */
export function StickerPicker({
  onPick,
  onClose,
  canEdit,
}: {
  onPick: (item: StickerItem) => void;
  onClose: () => void;
  /** May add and remove sets. */
  canEdit: boolean;
}) {
  const [data, setData] = useState<StickerPickerData | null>(null);
  const [tab, setTab] = useState('recent');
  const [discover, setDiscover] = useState<DiscoverSet[] | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    cached ??= api.stickers();
    cached
      .then((d) => {
        setData(d);
        setTab((t) => (t === 'recent' && d.recent.length === 0 && d.sets[0] ? d.sets[0].name : t));
      })
      .catch(() => {
        cached = null;
        setError('Could not load stickers');
      });
  }, []);

  // Close on outside click or Esc.
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement;
      if (!boxRef.current?.contains(target) && !target.closest('[data-sticker-toggle]')) onClose();
    };
    // Capture phase + stop: Esc closes only the picker, not the whole chat.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [onClose]);

  // Discover tab: popular sets, loaded when first opened.
  useEffect(() => {
    if (tab !== 'discover' || discover) return;
    api
      .discoverStickers()
      .then(setDiscover)
      .catch(() => setError('Could not load sticker sets'));
  }, [tab, discover]);

  async function reload() {
    refreshStickers();
    cached = api.stickers();
    setData(await cached);
  }

  /** Add a set by name (Discover) or by pasted link. */
  async function addSet(nameOrLink: string, openAfter: boolean) {
    if (!nameOrLink.trim()) return;
    setPending(nameOrLink);
    setBusy(true);
    setError(null);
    try {
      const set = await api.addStickerSet(nameOrLink);
      await reload();
      setDiscover((list) => list?.map((d) => (d.name === set.name ? { ...d, added: true } : d)) ?? null);
      if (openAfter) setTab(set.name);
      setLink('');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      setPending(null);
    }
  }

  async function removeSet(name: string) {
    await api.removeStickerSet(name).catch(() => {});
    await reload();
    setDiscover((list) => list?.map((d) => (d.name === name ? { ...d, added: false } : d)) ?? null);
    setTab('recent');
  }

  const current = tab === 'recent' ? null : data?.sets.find((s) => s.name === tab);
  const items = tab === 'recent' ? (data?.recent ?? []) : (current?.stickers ?? []);

  return (
    <div
      ref={boxRef}
      role="dialog"
      aria-label="Stickers"
      className="absolute right-0 bottom-[calc(100%+10px)] z-30 flex h-[min(400px,60dvh)] w-[min(360px,100%)] lg:right-14 animate-in flex-col overflow-hidden rounded-2xl bg-[var(--surface)]/95 shadow-2xl ring-1 ring-[var(--border)] backdrop-blur-xl"
    >
      <div className="flex items-center justify-between px-3.5 pt-3 pb-1.5">
        <p className="truncate text-xs font-semibold tracking-wide text-[var(--muted)] uppercase">
          {tab === 'recent' ? 'Recent' : tab === 'discover' ? 'Add sticker sets' : current?.title}
        </p>
        {current && canEdit && (
          <button
            onClick={() => removeSet(current.name)}
            className="rounded-md px-1.5 py-0.5 text-[11px] text-[var(--muted)] hover:bg-rose-500/10 hover:text-rose-500"
          >
            Remove set
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto px-2 pb-2">
        {!data && !error && (
          <div className="flex h-full items-center justify-center text-[var(--muted)]">
            <LoaderCircle className="size-5 animate-spin" />
          </div>
        )}
        {tab === 'discover' && (
          <div className="space-y-1 pt-1">
            {!discover && !error && (
              <div className="flex h-40 items-center justify-center text-[var(--muted)]">
                <LoaderCircle className="size-5 animate-spin" />
              </div>
            )}
            {discover?.map((d) => (
              <div key={d.name} className="flex items-center gap-2 rounded-xl px-1.5 py-1.5 hover:bg-[var(--surface-2)]">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-semibold">{d.title}</p>
                  <p className="text-[11px] text-[var(--muted)]">{d.count} stickers</p>
                  <div className="mt-1 flex gap-0.5">
                    {d.preview.map((item) => (
                      <Thumb key={item.fileId} item={item} size="size-9" />
                    ))}
                  </div>
                </div>
                {d.added ? (
                  <button
                    onClick={() => setTab(d.name)}
                    className="flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 text-xs font-semibold text-[var(--accent)] hover:bg-[var(--accent-soft)]"
                  >
                    <Check className="size-3.5" /> Added
                  </button>
                ) : (
                  <button
                    onClick={() => void addSet(d.name, false)}
                    disabled={busy}
                    className="flex min-w-16 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[var(--accent)] to-[var(--accent-2)] px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:brightness-110 disabled:opacity-60"
                  >
                    {pending === d.name ? <LoaderCircle className="size-3.5 animate-spin" /> : 'Add'}
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
        {data && tab !== 'discover' && items.length === 0 && (
          <p className="px-6 pt-16 text-center text-sm text-[var(--muted)]">
            No stickers yet. Stickers people send in your chats show up here
            {canEdit ? (
              <>
                , or add sets with <b>+</b>
              </>
            ) : null}
            .
          </p>
        )}
        <div className="grid grid-cols-5 gap-1">
          {tab !== 'discover' &&
            items.map((item) => (
              <button
                key={item.fileId}
                onClick={() => onPick(item)}
                title={item.emoji ?? undefined}
                className="flex aspect-square items-center justify-center rounded-xl transition hover:scale-110 hover:bg-[var(--surface-2)] active:scale-95"
              >
                <Thumb item={item} />
              </button>
            ))}
        </div>
      </div>

      {tab === 'discover' && (
        <div className="border-t border-[var(--border)] p-2.5">
          <div className="flex gap-1.5">
            <input
              value={link}
              onChange={(e) => setLink(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void addSet(link, true);
              }}
              placeholder="Or paste a link: t.me/addstickers/…"
              className="min-w-0 flex-1 rounded-lg bg-[var(--surface-2)] px-2.5 py-1.5 text-sm ring-1 ring-[var(--border)] outline-none focus:ring-[var(--accent)]"
            />
            <button
              onClick={() => void addSet(link, true)}
              disabled={busy || !link.trim()}
              className="rounded-lg bg-[var(--accent)] px-3 text-sm font-medium text-white disabled:opacity-40"
            >
              {busy && pending === link ? <LoaderCircle className="size-4 animate-spin" /> : 'Add'}
            </button>
          </div>
          <p className="mt-1.5 text-[11px] text-[var(--muted)]">Tip: click any sticker in a chat to add its whole set.</p>
        </div>
      )}
      {error && <p className="px-3 pb-2 text-xs text-rose-500">{error}</p>}

      {/* Set tabs, like Telegram's bottom bar. */}
      <div className="flex items-center gap-1 overflow-x-auto border-t border-[var(--border)] px-2 py-1.5">
        <TabButton active={tab === 'recent'} onClick={() => setTab('recent')} title="Recent">
          <Clock className="size-5" />
        </TabButton>
        {data?.sets.map((set) => (
          <TabButton key={set.name} active={tab === set.name} onClick={() => setTab(set.name)} title={set.title}>
            {set.stickers[0] ? <Thumb item={set.stickers[0]} /> : set.title.slice(0, 2)}
          </TabButton>
        ))}
        {canEdit && (
          <TabButton active={tab === 'discover'} onClick={() => setTab('discover')} title="Add sticker sets">
            <Plus className="size-5" />
          </TabButton>
        )}
      </div>
    </div>
  );
}

function TabButton({
  active,
  onClick,
  title,
  children,
}: {
  active: boolean;
  onClick: () => void;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      title={title}
      className={`flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-xl transition [&_img]:size-8 [&>div]:scale-[0.6] ${
        active ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'text-[var(--muted)] hover:bg-[var(--surface-2)]'
      }`}
    >
      {children}
    </button>
  );
}
