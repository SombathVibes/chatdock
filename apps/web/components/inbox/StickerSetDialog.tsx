'use client';

import { Check, LoaderCircle, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { api, type StickerItem, type StickerSetData } from '@/lib/api';
import { refreshStickers, Thumb } from './StickerPicker';

/**
 * A whole sticker set, like Telegram's "Add stickers" window.
 * Opened by clicking a sticker in the chat. Add/remove it from the picker, or click a sticker to send it.
 */
export function StickerSetDialog({
  name,
  onClose,
  onSend,
  canEdit,
}: {
  name: string;
  onClose: () => void;
  /** Missing when this person may not send stickers. */
  onSend?: (item: StickerItem) => void;
  /** May add and remove sets. */
  canEdit: boolean;
}) {
  const [set, setSet] = useState<(StickerSetData & { added: boolean }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api
      .stickerSet(name)
      .then(setSet)
      .catch((e: Error) => setError(e.message));
  }, [name]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  async function toggle() {
    if (!set) return;
    setBusy(true);
    try {
      if (set.added) await api.removeStickerSet(set.name);
      else await api.addStickerSet(set.name);
      refreshStickers();
      setSet({ ...set, added: !set.added });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Sticker set"
      onClick={onClose}
      className="fixed inset-0 z-50 flex animate-in items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[80vh] w-[420px] max-w-full flex-col overflow-hidden rounded-2xl bg-[var(--surface)] shadow-2xl ring-1 ring-[var(--border)]"
      >
        <div className="flex items-center gap-3 border-b border-[var(--border)] px-4 py-3">
          <div className="min-w-0 flex-1">
            <p className="truncate text-[15px] font-semibold">{set?.title ?? 'Stickers'}</p>
            {set && (
              <p className="text-xs text-[var(--muted)]">
                {set.stickers.length} stickers{onSend ? ' · click one to send it' : ''}
              </p>
            )}
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            className="flex size-8 items-center justify-center rounded-full text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-2">
          {!set && !error && (
            <div className="flex h-48 items-center justify-center text-[var(--muted)]">
              <LoaderCircle className="size-5 animate-spin" />
            </div>
          )}
          {error && <p className="p-6 text-center text-sm text-rose-500">{error}</p>}
          <div className="grid grid-cols-5 gap-1">
            {set?.stickers.map((item) => (
              <button
                key={item.fileId}
                disabled={!onSend}
                onClick={() => {
                  onSend?.(item);
                  onClose();
                }}
                title={item.emoji ?? undefined}
                className="flex aspect-square items-center justify-center rounded-xl transition hover:scale-110 hover:bg-[var(--surface-2)] active:scale-95"
              >
                <Thumb item={item} size="size-16" />
              </button>
            ))}
          </div>
        </div>

        {set && canEdit && (
          <div className="border-t border-[var(--border)] p-3">
            <button
              onClick={toggle}
              disabled={busy}
              className={`flex w-full items-center justify-center gap-2 rounded-xl py-2.5 text-sm font-semibold transition disabled:opacity-60 ${
                set.added
                  ? 'bg-[var(--surface-2)] text-rose-500 ring-1 ring-[var(--border)] hover:bg-rose-500/10'
                  : 'bg-gradient-to-br from-[var(--accent)] to-[var(--accent-2)] text-white shadow-md shadow-violet-500/25 hover:brightness-110'
              }`}
            >
              {busy ? (
                <LoaderCircle className="size-4 animate-spin" />
              ) : set.added ? (
                `Remove ${set.stickers.length} stickers`
              ) : (
                `Add ${set.stickers.length} stickers`
              )}
            </button>
            {set.added && !busy && (
              <p className="mt-1.5 flex items-center justify-center gap-1 text-[11px] text-[var(--muted)]">
                <Check className="size-3" /> In your sticker panel
              </p>
            )}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
