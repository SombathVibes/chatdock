'use client';

import {
  Check,
  Copy,
  KeyRound,
  Link2,
  LoaderCircle,
  Plus,
  ShieldCheck,
  SlidersHorizontal,
  UserX,
  UserCheck,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { api, type Invite, type Me, type Permission, type Role, type TeamMember } from '@/lib/api';
import { listTime } from '@/lib/format';
import { Avatar } from './Avatar';

const ROLE_INFO: Record<Role, { label: string; desc: string; className: string }> = {
  owner: {
    label: 'Owner',
    desc: 'Everything, including managing admins',
    className: 'bg-amber-500/15 text-amber-600 dark:text-amber-400',
  },
  admin: {
    label: 'Admin',
    desc: 'Read, reply, channels and agents',
    className: 'bg-violet-500/15 text-violet-600 dark:text-violet-400',
  },
  agent: { label: 'Agent', desc: 'Read and reply to chats', className: 'bg-zinc-500/15 text-zinc-600 dark:text-zinc-300' },
};

const FEATURES: { key: Permission; label: string; desc: string }[] = [
  { key: 'reply', label: 'Reply to chats', desc: 'Off: can only read' },
  { key: 'media', label: 'Send photos, files, voice and stickers', desc: 'Off: text only' },
  { key: 'stickers', label: 'Add and remove sticker sets', desc: 'For the whole team' },
  { key: 'channels', label: 'Manage channels', desc: 'Connect or remove the bot, Pages and groups' },
  { key: 'team', label: 'Manage agents', desc: 'Invite, disable, reset passwords, set permissions' },
];

/** Switches for what one person can do. Each one saves at once. */
function PermissionList({
  me,
  member,
  busy,
  onChange,
}: {
  me: Me;
  member: TeamMember;
  busy: boolean;
  onChange: (key: Permission, on: boolean) => void;
}) {
  return (
    <ul className="animate-in space-y-0.5 border-t border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-2">
      {FEATURES.filter((f) => f.key !== 'team' || member.role === 'admin').map((f) => {
        const on = member.permissions[f.key];
        const blocked = !me.permissions[f.key]
          ? "You don't have this yourself"
          : f.key === 'media' && !member.permissions.reply
            ? 'Turn on "Reply to chats" first'
            : null;
        return (
          <li key={f.key}>
            <label className={`flex items-center gap-3 py-1.5 ${blocked ? 'opacity-55' : 'cursor-pointer'}`}>
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] font-medium">{f.label}</span>
                <span className="block text-xs text-[var(--muted)]">{blocked ?? f.desc}</span>
              </span>
              <input
                type="checkbox"
                role="switch"
                className="peer sr-only"
                checked={on}
                disabled={busy || !!blocked}
                onChange={(e) => onChange(f.key, e.target.checked)}
              />
              <span
                aria-hidden
                className="relative h-[22px] w-9 shrink-0 rounded-full bg-zinc-400/50 transition peer-checked:bg-[var(--accent)] peer-focus-visible:ring-4 peer-focus-visible:ring-[var(--accent-soft)] after:absolute after:top-[3px] after:left-[3px] after:size-4 after:rounded-full after:bg-white after:shadow after:transition peer-checked:after:translate-x-[14px]"
              />
            </label>
          </li>
        );
      })}
    </ul>
  );
}

function RoleBadge({ role }: { role: Role }) {
  const r = ROLE_INFO[role];
  return <span className={`rounded-md px-1.5 py-0.5 text-[11px] font-semibold ${r.className}`}>{r.label}</span>;
}

/** Shown once after creating an invite link. */
function InviteCard({ url, role, onDone }: { url: string; role: Role; onDone: () => void }) {
  const [copied, setCopied] = useState(false);
  function copy() {
    void navigator.clipboard.writeText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }
  return (
    <div className="animate-in rounded-xl border border-emerald-500/30 bg-emerald-500/[0.07] p-4">
      <p className="flex items-center gap-1.5 text-sm font-semibold text-emerald-700 dark:text-emerald-400">
        <Link2 className="size-4" /> Send this link to one person
      </p>
      <p className="mt-0.5 text-xs text-[var(--muted)]">
        They choose their own username and password, and join as {ROLE_INFO[role].label}. It works once, for 2 days, and is shown
        only now.
      </p>
      <p className="mt-3 rounded-lg bg-[var(--surface)] p-3 font-mono text-[13px] break-all ring-1 ring-[var(--border)] select-all">
        {url}
      </p>
      <div className="mt-3 flex gap-2">
        <button
          onClick={copy}
          className="flex items-center gap-1.5 rounded-lg bg-[var(--surface)] px-3 py-1.5 text-xs font-medium ring-1 ring-[var(--border)] hover:bg-[var(--surface-2)]"
        >
          {copied ? <Check className="size-3.5 text-emerald-500" /> : <Copy className="size-3.5" />}
          {copied ? 'Copied' : 'Copy link'}
        </button>
        <button
          onClick={onDone}
          className="rounded-lg px-3 py-1.5 text-xs font-medium text-[var(--muted)] hover:text-[var(--text)]"
        >
          Done
        </button>
      </div>
    </div>
  );
}

/** Shown once after resetting a password. */
function CredentialsCard({ username, password, onDone }: { username: string; password: string; onDone: () => void }) {
  const [copied, setCopied] = useState(false);
  function copy() {
    void navigator.clipboard.writeText(`Username: ${username}\nTemporary password: ${password}`);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }
  return (
    <div className="animate-in rounded-xl border border-emerald-500/30 bg-emerald-500/[0.07] p-4">
      <p className="flex items-center gap-1.5 text-sm font-semibold text-emerald-700 dark:text-emerald-400">
        <ShieldCheck className="size-4" /> Give these to {username}
      </p>
      <p className="mt-0.5 text-xs text-[var(--muted)]">
        Shown only once. They must choose their own password when they first log in.
      </p>
      <div className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-lg bg-[var(--surface)] p-3 font-mono text-[13px] ring-1 ring-[var(--border)]">
        <span className="text-[var(--muted)]">Username</span>
        <span>{username}</span>
        <span className="text-[var(--muted)]">Password</span>
        <span className="select-all">{password}</span>
      </div>
      <div className="mt-3 flex gap-2">
        <button
          onClick={copy}
          className="flex items-center gap-1.5 rounded-lg bg-[var(--surface)] px-3 py-1.5 text-xs font-medium ring-1 ring-[var(--border)] hover:bg-[var(--surface-2)]"
        >
          {copied ? <Check className="size-3.5 text-emerald-500" /> : <Copy className="size-3.5" />}
          {copied ? 'Copied' : 'Copy both'}
        </button>
        <button
          onClick={onDone}
          className="rounded-lg px-3 py-1.5 text-xs font-medium text-[var(--muted)] hover:text-[var(--text)]"
        >
          Done
        </button>
      </div>
    </div>
  );
}

export function TeamPanel({ me, onClose, onError }: { me: Me; onClose: () => void; onError: (msg: string) => void }) {
  const [members, setMembers] = useState<TeamMember[] | null>(null);
  /** Whose permission switches are open. */
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [role, setRole] = useState<Role>('agent');
  const [invites, setInvites] = useState<Invite[] | null>(null);
  const [link, setLink] = useState<{ url: string; role: Role } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [credentials, setCredentials] = useState<{ username: string; password: string } | null>(null);

  const isOwner = me.role === 'owner';
  const assignable: Role[] = isOwner ? ['agent', 'admin', 'owner'] : ['agent'];

  function load() {
    Promise.all([api.users(), api.invites()])
      .then(([u, i]) => {
        setMembers(u);
        setInvites(i);
      })
      .catch((e: Error) => onError(e.message));
  }
  useEffect(load, [onError]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  async function run(key: string, fn: () => Promise<unknown>) {
    setBusy(key);
    try {
      await fn();
      load();
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  function invite() {
    void run('invite', async () => {
      const { token, role: invited } = await api.createInvite(role);
      // After "#": browsers never send this part to a server, so it stays out of logs.
      setLink({ url: `${window.location.origin}/invite#${token}`, role: invited });
      setAdding(false);
    });
  }

  const canManage = (m: TeamMember) => m.id !== me.id && (isOwner || m.role === 'agent');

  return (
    <div
      className="fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-black/40 p-6 pt-[8vh] backdrop-blur-sm"
      onMouseDown={onClose}
    >
      <div
        role="dialog"
        aria-label="Team"
        onMouseDown={(e) => e.stopPropagation()}
        className="w-full max-w-2xl animate-in rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-2xl"
      >
        <header className="flex items-start justify-between border-b border-[var(--border)] p-5">
          <div>
            <h2 className="text-lg font-semibold tracking-tight">{me.teamName}</h2>
            <p className="text-sm text-[var(--muted)]">Only these people can see your team&apos;s chats.</p>
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1.5 text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
          >
            <X className="size-4" />
          </button>
        </header>

        <div className="space-y-4 p-5">
          {link && <InviteCard url={link.url} role={link.role} onDone={() => setLink(null)} />}
          {credentials && (
            <CredentialsCard
              username={credentials.username}
              password={credentials.password}
              onDone={() => setCredentials(null)}
            />
          )}

          {adding ? (
            <div className="animate-in space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-4">
              <p className="text-sm font-medium">What can this person do?</p>
              <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${assignable.length}, 1fr)` }}>
                {assignable.map((r) => (
                  <button
                    type="button"
                    key={r}
                    aria-pressed={role === r}
                    onClick={() => setRole(r)}
                    className={`rounded-lg border p-2.5 text-left transition ${
                      role === r
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                        : 'border-[var(--border)] bg-[var(--surface)] hover:border-[var(--muted)]'
                    }`}
                  >
                    <span className="block text-[13px] font-semibold">{ROLE_INFO[r].label}</span>
                    <span className="block text-[11px] text-[var(--muted)]">{ROLE_INFO[r].desc}</span>
                  </button>
                ))}
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setAdding(false)}
                  className="rounded-lg px-3 py-2 text-sm text-[var(--muted)] hover:text-[var(--text)]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={invite}
                  disabled={busy === 'invite'}
                  className="rounded-lg bg-gradient-to-br from-[var(--accent)] to-[var(--accent-2)] px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
                >
                  {busy === 'invite' ? 'Creating…' : 'Create invite link'}
                </button>
              </div>
            </div>
          ) : (
            <button
              onClick={() => setAdding(true)}
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-[var(--border)] py-3 text-sm font-medium text-[var(--muted)] transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
            >
              <Plus className="size-4" /> Invite someone
            </button>
          )}

          {!!invites?.length && (
            <ul className="divide-y divide-[var(--border)] rounded-xl border border-dashed border-[var(--border)]">
              {invites.map((i) => (
                <li key={i.id} className="flex items-center gap-3 px-3.5 py-2.5 text-[13px]">
                  <Link2 className="size-4 text-[var(--muted)]" />
                  <span className="min-w-0 flex-1 truncate">
                    Unused invite link{' '}
                    <span className="text-xs text-[var(--muted)]">
                      by {i.createdBy} · until{' '}
                      {new Date(i.expiresAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}
                    </span>
                  </span>
                  <RoleBadge role={i.role} />
                  {(isOwner || i.role === 'agent') && (
                    <button
                      onClick={() => run(i.id, () => api.cancelInvite(i.id))}
                      disabled={!!busy}
                      className="rounded-lg px-2 py-1 text-xs font-medium text-[var(--muted)] hover:text-rose-500"
                    >
                      Cancel
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}

          <ul className="divide-y divide-[var(--border)] overflow-hidden rounded-xl border border-[var(--border)]">
            {!members && (
              <li className="flex justify-center p-6 text-[var(--muted)]">
                <LoaderCircle className="size-5 animate-spin" />
              </li>
            )}
            {members?.map((m) => {
              const disabled = !!m.disabledAt;
              return (
                <li key={m.id}>
                  <div
                    className={`flex flex-wrap items-center gap-x-3 gap-y-2 p-3.5 sm:flex-nowrap ${disabled ? 'opacity-55' : ''}`}
                  >
                    <Avatar name={m.displayName} size="sm" />
                    <div className="min-w-0 flex-1">
                      <p className="flex items-center gap-2 text-sm font-medium">
                        <span className="truncate">{m.displayName}</span>
                        {m.id === me.id && <span className="text-xs font-normal text-[var(--muted)]">(you)</span>}
                      </p>
                      <p className="truncate text-xs text-[var(--muted)]">
                        @{m.username} ·{' '}
                        {disabled
                          ? 'Disabled'
                          : m.mustChangePassword
                            ? 'Waiting for first login'
                            : m.lastLoginAt
                              ? `Last login ${listTime(m.lastLoginAt)}`
                              : 'Never logged in'}
                      </p>
                    </div>

                    {/* Phones: on their own line, so the name keeps its space. */}
                    <div
                      className={`flex items-center gap-3 ${canManage(m) ? 'w-full justify-between pl-11 sm:w-auto sm:pl-0' : ''}`}
                    >
                      {canManage(m) && isOwner ? (
                        <select
                          value={m.role}
                          disabled={busy === m.id}
                          onChange={(e) => run(m.id, () => api.updateUser(m.id, { role: e.target.value as Role }))}
                          className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-xs font-medium outline-none"
                          aria-label={`Role for ${m.username}`}
                        >
                          {(['agent', 'admin', 'owner'] as Role[]).map((r) => (
                            <option key={r} value={r}>
                              {ROLE_INFO[r].label}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <RoleBadge role={m.role} />
                      )}

                      {canManage(m) && (
                        <div className="flex gap-1">
                          {m.role !== 'owner' && (
                            <button
                              title="Permissions"
                              aria-label={`Permissions for ${m.username}`}
                              aria-expanded={editing === m.id}
                              onClick={() => setEditing(editing === m.id ? null : m.id)}
                              className={`rounded-lg p-2 hover:bg-[var(--surface-2)] ${editing === m.id ? 'text-[var(--accent)]' : 'text-[var(--muted)] hover:text-[var(--text)]'}`}
                            >
                              <SlidersHorizontal className="size-4" />
                            </button>
                          )}
                          <button
                            title="Reset password"
                            disabled={!!busy}
                            onClick={() =>
                              run(m.id, async () => {
                                const res = await api.resetPassword(m.id);
                                setCredentials({ username: m.username, password: res.temporaryPassword });
                              })
                            }
                            className="rounded-lg p-2 text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
                          >
                            <KeyRound className="size-4" />
                          </button>
                          <button
                            title={disabled ? 'Enable account' : 'Disable account (logs them out now)'}
                            disabled={!!busy}
                            onClick={() => run(m.id, () => api.updateUser(m.id, { disabled: !disabled }))}
                            className={`rounded-lg p-2 hover:bg-[var(--surface-2)] ${disabled ? 'text-emerald-500' : 'text-[var(--muted)] hover:text-rose-500'}`}
                          >
                            {disabled ? <UserCheck className="size-4" /> : <UserX className="size-4" />}
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                  {editing === m.id && canManage(m) && m.role !== 'owner' && (
                    <PermissionList
                      me={me}
                      member={m}
                      busy={!!busy}
                      onChange={(key, on) => run(m.id, () => api.updateUser(m.id, { permissions: { [key]: on } }))}
                    />
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </div>
  );
}
