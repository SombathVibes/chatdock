import { CircleCheck, MessagesSquare } from 'lucide-react';
import type { Channel } from '@/lib/api';
import { CHANNEL_META } from './Avatar';
import { TelegramLinks } from './ConnectMenu';

const TELEGRAM_STEPS = [
  <>Open <b>@BotFather</b> in Telegram, send <code>/newbot</code>, copy the token.</>,
  <>In @BotFather: <code>/setprivacy</code> → your bot → <b>Disable</b>.</>,
  <>Paste it into <code>apps/api/.env</code> as <code>TELEGRAM_BOT_TOKEN</code>.</>,
  <>Add the bot to a group and say hello.</>,
];

function Kbd({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="rounded-md border border-[var(--border)] bg-[var(--surface)] px-1.5 py-0.5 font-mono text-[11px] shadow-sm">
      {children}
    </kbd>
  );
}

export function EmptyState({ channels }: { channels: Channel[] }) {
  const hasTelegram = channels.some((c) => c.type === 'telegram');
  const telegram = channels.filter((c) => c.type === 'telegram' && !c.business);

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
            <span><Kbd>⌘K</Kbd> search</span>
            <span><Kbd>Alt ↑↓</Kbd> switch chat</span>
            <span><Kbd>Esc</Kbd> close</span>
          </div>
          {telegram.map((c) => (
            <div key={c.id} className="mt-8 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-2 text-left shadow-sm">
              <TelegramLinks channel={c} />
            </div>
          ))}
        </div>
      </div>
    );
  }

  const tg = CHANNEL_META.telegram;
  const fb = CHANNEL_META.facebook;
  return (
    <div className="chat-pattern hidden flex-1 md:flex items-center justify-center overflow-y-auto p-8">
      <div className="w-full max-w-lg">
        <h2 className="text-2xl font-semibold tracking-tight">Connect your first channel</h2>
        <p className="mt-1 text-sm text-[var(--muted)]">Messages appear here the moment they arrive.</p>

        <div className="mt-6 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 shadow-sm">
          <div className="flex items-center gap-3">
            <span className={`flex size-10 items-center justify-center rounded-xl text-white ${tg.bg}`}>
              <tg.Mark className="size-5" />
            </span>
            <div className="flex-1">
              <h3 className="font-semibold">Telegram bot</h3>
              <p className="text-xs text-[var(--muted)]">Groups and private chats · works on localhost</p>
            </div>
            {hasTelegram && <CircleCheck className="size-5 text-emerald-500" />}
          </div>
          <ol className="mt-4 space-y-2.5">
            {TELEGRAM_STEPS.map((step, i) => (
              <li key={i} className="flex gap-3 text-sm [&_code]:rounded [&_code]:bg-[var(--surface-2)] [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[12px] [&_code]:ring-1 [&_code]:ring-[var(--border)]">
                <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[11px] font-semibold text-[var(--accent)]">
                  {i + 1}
                </span>
                <span className="text-[var(--text)]/90">{step}</span>
              </li>
            ))}
          </ol>
        </div>

        <div className="mt-3 flex items-center gap-3 rounded-2xl border border-dashed border-[var(--border)] p-5 opacity-70">
          <span className={`flex size-10 items-center justify-center rounded-xl text-white ${fb.bg}`}>
            <fb.Mark className="size-5" />
          </span>
          <div className="flex-1">
            <h3 className="font-semibold">Facebook Pages</h3>
            <p className="text-xs text-[var(--muted)]">Coming next</p>
          </div>
        </div>
      </div>
    </div>
  );
}
