'use client';

import { useEffect, useState } from 'react';
import { Field, FormError, SubmitButton } from '@/components/auth/AuthCard';
import { api } from '@/lib/api';

/** Another team for the same account: its own people, bot, Pages and chats. */
export function NewTeamDialog({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.createTeam(name);
      window.location.replace('/');
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-40 flex items-start justify-center bg-black/40 p-6 pt-[18vh] backdrop-blur-sm"
      onMouseDown={onClose}
    >
      <form
        role="dialog"
        aria-label="New team"
        onSubmit={submit}
        onMouseDown={(e) => e.stopPropagation()}
        className="w-full max-w-sm animate-in space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 shadow-2xl"
      >
        <div>
          <h2 className="text-lg font-semibold tracking-tight">New team</h2>
          <p className="text-sm text-[var(--muted)]">
            It has its own people, Telegram bot, Facebook Pages and chats. You will be its owner.
          </p>
        </div>
        <Field label="Team or shop name" value={name} onChange={setName} autoComplete="off" autoFocus />
        <FormError message={error} />
        <SubmitButton busy={busy}>Create team</SubmitButton>
        <button type="button" onClick={onClose} className="w-full text-sm text-[var(--muted)] hover:text-[var(--text)]">
          Cancel
        </button>
      </form>
    </div>
  );
}
