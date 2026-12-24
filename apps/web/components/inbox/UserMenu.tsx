'use client';

import { Check, DoorOpen, KeyRound, LoaderCircle, LogOut, Plus, Users } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api, type Me, type MyTeams } from '@/lib/api';
import { Avatar } from './Avatar';

const ROLE_LABEL = { owner: 'Owner', admin: 'Admin', agent: 'Agent' } as const;

export function UserMenu({
  me,
  onTeam,
  onNewTeam,
  onLogout,
  onError,
}: {
  me: Me;
  onTeam: () => void;
  onNewTeam: () => void;
  onLogout: () => void;
  onError: (msg: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [mine, setMine] = useState<MyTeams | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    api
      .teams()
      .then(setMine)
      .catch((e: Error) => onError(e.message));
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', esc);
    };
  }, [open, onError]);

  /** Another team is another inbox, so start the page fresh. */
  async function go(key: string, change: () => Promise<unknown>) {
    setBusy(key);
    try {
      await change();
      window.location.replace('/');
    } catch (e) {
      onError((e as Error).message);
      setBusy(null);
    }
  }

  function leave() {
    if (!confirm(`Leave ${me.teamName}?\n\nYou will not see its chats any more. To come back you need a new invite link.`))
      return;
    void go('leave', api.leaveTeam);
  }

  const item =
    'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] hover:bg-[var(--surface-2)] disabled:opacity-60';
  const line = <div className="my-1 h-px bg-[var(--border)]" />;

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-label="Account menu"
        title={`${me.displayName} (@${me.username}) · ${me.teamName}`}
        className="rounded-full ring-2 ring-transparent transition hover:ring-[var(--accent-soft)]"
      >
        <Avatar name={me.displayName} size="sm" />
      </button>

      {open && (
        <div className="absolute right-0 bottom-[calc(100%+10px)] z-30 w-64 md:right-auto md:bottom-0 md:left-[calc(100%+12px)] animate-in rounded-xl border border-[var(--border)] bg-[var(--surface)] p-1.5 shadow-xl">
          <div className="flex items-center gap-2.5 px-2.5 py-2">
            <Avatar name={me.displayName} size="sm" />
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold">{me.displayName}</p>
              <p className="truncate text-xs text-[var(--muted)]">
                @{me.username} · {ROLE_LABEL[me.role]}
              </p>
            </div>
          </div>
          {line}
          <p className="px-2.5 pt-1 pb-0.5 text-[11px] font-semibold tracking-wide text-[var(--muted)] uppercase">Your teams</p>
          <div className="max-h-[40dvh] overflow-y-auto">
            {(mine?.teams ?? [{ id: '', name: me.teamName, role: me.role, unread: 0 }]).map((t) => {
              const current = !mine || t.id === mine.current;
              return (
                <button
                  key={t.id}
                  className={item}
                  disabled={!!busy}
                  aria-current={current || undefined}
                  onClick={() => (current ? setOpen(false) : void go(t.id, () => api.openTeam(t.id)))}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{t.name}</span>
                    <span className="block text-xs text-[var(--muted)]">{ROLE_LABEL[t.role]}</span>
                  </span>
                  {busy === t.id ? (
                    <LoaderCircle className="size-4 animate-spin text-[var(--muted)]" />
                  ) : current ? (
                    <Check className="size-4 text-[var(--accent)]" />
                  ) : t.unread > 0 ? (
                    <span
                      aria-label={`${t.unread} unread`}
                      className="min-w-[18px] rounded-full bg-rose-500 px-1 text-center text-[10px] leading-[18px] font-semibold text-white"
                    >
                      {t.unread > 99 ? '99+' : t.unread}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
          {mine?.canCreate && (
            <button className={item} disabled={!!busy} onClick={() => (setOpen(false), onNewTeam())}>
              <Plus className="size-4 text-[var(--muted)]" /> New team
            </button>
          )}
          {line}
          {me.permissions.team && (
            <button className={item} onClick={() => (setOpen(false), onTeam())}>
              <Users className="size-4 text-[var(--muted)]" /> People and invites
            </button>
          )}
          {!!mine && mine.teams.length > 1 && (
            <button className={item} disabled={!!busy} onClick={leave}>
              <DoorOpen className="size-4 text-[var(--muted)]" /> Leave this team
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
