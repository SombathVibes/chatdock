'use client';

import { CircleCheck, TriangleAlert, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Field, FormError, SubmitButton } from '@/components/auth/AuthCard';
import { api } from '@/lib/api';

/** Connect the team's own Telegram bot with its token from @BotFather. */
export function ConnectBotDialog({ onClose, onConnected }: { onClose: () => void; onConnected: () => void }) {
  const [token, setToken] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ username: string; privacyMode: boolean } | null>(null);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      setDone(await api.connectTelegramBot(token));
      setToken('');
      onConnected();
    } catch (err) {
      setError((err as Error).message);
    }
    setBusy(false);
  }

  const botFather = (
    <a href="https://t.me/BotFather" target="_blank" rel="noreferrer" className="font-semibold text-[var(--accent)]">
      @BotFather
    </a>
  );
  const steps = [
    <>
      In Telegram, open {botFather} and send <code>/newbot</code>. Choose a name for your bot.
    </>,
    <>
      Send <code>/setprivacy</code>, pick your bot, then <b>Disable</b>. This lets it see every group message.
    </>,
    <>Copy the token @BotFather gave you and paste it here.</>,
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-3 backdrop-blur-sm sm:items-center"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Connect a Telegram bot"
        className="max-h-full w-full max-w-md animate-in overflow-y-auto rounded-2xl bg-[var(--surface)] p-5 shadow-2xl ring-1 ring-[var(--border)]"
      >
        <div className="flex items-start justify-between gap-3">
          <h2 className="text-lg font-semibold tracking-tight">{done ? 'Your bot is connected' : 'Connect your Telegram bot'}</h2>
          <button
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1.5 text-[var(--muted)] hover:bg-[var(--surface-2)]"
          >
            <X className="size-4" />
          </button>
        </div>

        {done ? (
          <div className="mt-3 space-y-4 text-sm">
            <p className="flex items-start gap-2">
              <CircleCheck className="mt-0.5 size-4 shrink-0 text-emerald-500" />
              <span>
                <b>@{done.username}</b> now sends its messages here. Write to it in Telegram to try it.
              </span>
            </p>
            {done.privacyMode && (
              <p className="flex items-start gap-2 rounded-xl bg-amber-500/10 p-3 text-[13px]">
                <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-600" />
                <span>
                  This bot can&apos;t see normal group messages yet. In {botFather}, send <b>/setprivacy</b>, pick the bot, then{' '}
                  <b>Disable</b>. If it is already in a group, remove it and add it again.
                </span>
              </p>
            )}
            <button
              onClick={onClose}
              className="w-full rounded-xl bg-[var(--surface-2)] py-2.5 text-sm font-semibold ring-1 ring-[var(--border)]"
            >
              Done
            </button>
          </div>
        ) : (
          <>
            <ol className="mt-4 space-y-2.5">
              {steps.map((step, i) => (
                <li
                  key={i}
                  className="flex gap-3 text-sm [&_code]:rounded [&_code]:bg-[var(--surface-2)] [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[12px] [&_code]:ring-1 [&_code]:ring-[var(--border)]"
                >
                  <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[11px] font-semibold text-[var(--accent)]">
                    {i + 1}
                  </span>
                  <span>{step}</span>
                </li>
              ))}
            </ol>
            <form onSubmit={submit} className="mt-5 space-y-4">
              <Field
                label="Bot token"
                type="password"
                value={token}
                onChange={setToken}
                autoComplete="off"
                autoFocus
                hint="Saved encrypted. If another program uses this bot, it stops getting messages."
              />
              <FormError message={error} />
              <SubmitButton busy={busy}>Connect bot</SubmitButton>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
