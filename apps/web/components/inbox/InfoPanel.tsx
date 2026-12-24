'use client';

import { Check, Copy, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { Conversation, Message } from '@/lib/api';
import { Avatar, CHANNEL_META } from './Avatar';

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 py-2 text-[13px]">
      <span className="text-[var(--muted)]">{label}</span>
      <span className="min-w-0 truncate text-right font-medium">{children}</span>
    </div>
  );
}

export function InfoPanel({
  conversation,
  messages,
  onClose,
}: {
  conversation: Conversation;
  messages: Message[];
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const meta = CHANNEL_META[conversation.channel.type];

  const people = useMemo(() => {
    const counts = new Map<string, { name: string; username: string | null; count: number }>();
    for (const m of messages) {
      if (m.direction !== 'in' || !m.sender) continue;
      const key = m.sender.username ?? m.sender.name;
      const entry = counts.get(key) ?? { ...m.sender, count: 0 };
      entry.count++;
      counts.set(key, entry);
    }
    return [...counts.values()].sort((a, b) => b.count - a.count);
  }, [messages]);

  function copyId() {
    void navigator.clipboard.writeText(conversation.externalId);
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  }

  return (
    <aside className="fixed inset-y-0 right-0 z-40 flex w-full shrink-0 animate-in flex-col overflow-y-auto bg-[var(--surface)] shadow-2xl sm:w-[340px] sm:border-l sm:border-[var(--border)] xl:static xl:w-[300px] xl:shadow-none">
      <div className="flex justify-end p-3">
        <button onClick={onClose} aria-label="Close details" className="rounded-lg p-1.5 text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]">
          <X className="size-4" />
        </button>
      </div>

      <div className="flex flex-col items-center px-6 pb-6 text-center">
        <Avatar name={conversation.title} size="lg" group={conversation.type === 'group'} photo={conversation.avatarRef} />
        <h3 className="mt-3 text-lg font-semibold tracking-tight">{conversation.title}</h3>
        <span className={`mt-1.5 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium text-white ${meta.bg}`}>
          <meta.Mark className="size-3" />
          {meta.label} {conversation.type === 'group' ? 'group' : 'chat'}
        </span>
      </div>

      <div className="mx-4 divide-y divide-[var(--border)] rounded-xl border border-[var(--border)] px-3.5">
        <Row label="Account">{conversation.channel.name}</Row>
        <Row label="Type">{conversation.type === 'group' ? 'Group' : 'Direct message'}</Row>
        <Row label="Chat ID">
          <button onClick={copyId} className="inline-flex items-center gap-1.5 font-mono text-xs hover:text-[var(--accent)]">
            {conversation.externalId}
            {copied ? <Check className="size-3 text-emerald-500" /> : <Copy className="size-3 opacity-60" />}
          </button>
        </Row>
        <Row label="Loaded messages">{messages.length}</Row>
      </div>

      {people.length > 0 && (
        <div className="px-4 py-5">
          <h4 className="mb-2 px-1 text-xs font-semibold tracking-wide text-[var(--muted)] uppercase">
            People active here · {people.length}
          </h4>
          <ul className="space-y-0.5">
            {people.map((p) => (
              <li key={p.username ?? p.name} className="flex items-center gap-2.5 rounded-lg px-1 py-1.5">
                <Avatar name={p.name} size="xs" photo={conversation.avatarRef} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-medium">{p.name}</p>
                  {p.username && <p className="truncate text-[11px] text-[var(--muted)]">@{p.username}</p>}
                </div>
                <span className="text-[11px] text-[var(--muted)] tabular-nums">{p.count}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </aside>
  );
}
