'use client';

import { KeyRound, LogOut, Users } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Me } from '@/lib/api';
import { Avatar } from './Avatar';

const ROLE_LABEL = { owner: 'Owner', admin: 'Admin', agent: 'Agent' } as const;

export function UserMenu({ me, onTeam, onLogout }: { me: Me; onTeam: () => void; onLogout: () => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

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

  const item = 'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] hover:bg-[var(--surface-2)]';

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-label="Account menu"
        title={`${me.displayName} (@${me.username})`}
        className="rounded-full ring-2 ring-transparent transition hover:ring-[var(--accent-soft)]"
      >
        <Avatar name={me.displayName} size="sm" />
      </button>

      {open && (
        <div className="absolute right-0 bottom-[calc(100%+10px)] z-30 w-60 md:right-auto md:bottom-0 md:left-[calc(100%+12px)] animate-in rounded-xl border border-[var(--border)] bg-[var(--surface)] p-1.5 shadow-xl">
          <div className="flex items-center gap-2.5 px-2.5 py-2">
            <Avatar name={me.displayName} size="sm" />
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold">{me.displayName}</p>
              <p className="truncate text-xs text-[var(--muted)]">
                @{me.username} · {ROLE_LABEL[me.role]}
              </p>
            </div>
          </div>
          <div className="my-1 h-px bg-[var(--border)]" />
          {me.role !== 'agent' && (
            <button className={item} onClick={() => (setOpen(false), onTeam())}>
              <Users className="size-4 text-[var(--muted)]" /> Team
            </button>
          )}
          <a className={item} href="/change-password">
            <KeyRound className="size-4 text-[var(--muted)]" /> Change password
          </a>
          <button className={`${item} text-rose-600 dark:text-rose-400`} onClick={onLogout}>
            <LogOut className="size-4" /> Log out
          </button>
        </div>
      )}
    </div>
  );
}
