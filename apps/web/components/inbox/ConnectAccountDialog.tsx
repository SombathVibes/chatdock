'use client';

import { Check, Copy, ShieldAlert, TriangleAlert, X } from 'lucide-react';
import { useEffect, useState } from 'react';

/** How to connect a personal Telegram account to the bot ("Secretary Mode"). */
export function ConnectAccountDialog({
  username,
  businessMode,
  onClose,
}: {
  /** The bot's username, without @. */
  username: string;
  /** Secretary Mode is on in @BotFather. */
  businessMode: boolean;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);

  function copy() {
    void navigator.clipboard.writeText(`@${username}`);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  const steps = [
    <>
      In Telegram, open <b>Settings → Chat Automation</b>. Older apps: <b>Settings → Telegram Business → Chatbots</b>.
    </>,
    <>
      Enter the bot:{' '}
      <button onClick={copy} className="inline-flex items-center gap-1 font-mono text-[13px] font-medium text-[var(--accent)]">
        @{username} {copied ? <Check className="size-3.5 text-emerald-500" /> : <Copy className="size-3.5" />}
      </button>
    </>,
    <>
      Choose <b>which chats</b> the bot can see, and allow it to <b>reply to messages</b>.
    </>,
    <>
      Come back to this page and click <b>Approve</b>. New messages appear from then on.
    </>,
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-3 backdrop-blur-sm sm:items-center"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Connect a personal Telegram account"
        className="max-h-full w-full max-w-md animate-in overflow-y-auto rounded-2xl bg-[var(--surface)] p-5 shadow-2xl ring-1 ring-[var(--border)]"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold tracking-tight">Connect a personal account</h2>
            <p className="mt-0.5 text-sm text-[var(--muted)]">
              Customers write to your own Telegram account, and your team replies as you from here.
            </p>
          </div>
          <button
            autoFocus
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1.5 text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
          >
            <X className="size-4" />
          </button>
        </div>

        {!businessMode && (
          <p className="mt-4 flex gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-[13px]">
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <span>
              <b>Do this first:</b> open @BotFather → your bot → turn on <b>Secretary Mode</b> (older name: Business Mode). Then
              reopen this window.
            </span>
          </p>
        )}

        <ol className="mt-4 space-y-3">
          {steps.map((step, i) => (
            <li key={i} className="flex gap-3 text-sm">
              <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[11px] font-semibold text-[var(--accent)]">
                {i + 1}
              </span>
              <span>{step}</span>
            </li>
          ))}
        </ol>

        <p className="mt-5 flex gap-2 rounded-xl bg-[var(--surface-2)] p-3 text-[13px] text-[var(--muted)]">
          <ShieldAlert className="mt-0.5 size-4 shrink-0" />
          <span>
            <b className="text-[var(--text)]">Everyone on your team can read the chats you share.</b> Leave out family and friends
            in step 3. Private chats only, and replies work within 24 hours of the customer&apos;s last message.
          </span>
        </p>
      </div>
    </div>
  );
}
