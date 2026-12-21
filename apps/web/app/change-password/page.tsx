'use client';

import { useEffect, useState } from 'react';
import { AuthCard, Field, FormError, SubmitButton } from '@/components/auth/AuthCard';
import { api, type Me } from '@/lib/api';

export default function ChangePasswordPage() {
  const [me, setMe] = useState<Me | null>(null);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.me().then(setMe).catch(() => {});
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (next !== confirm) return setError("The two new passwords don't match.");
    setBusy(true);
    setError(null);
    try {
      await api.changePassword(current, next);
      window.location.replace('/');
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  const forced = me?.mustChangePassword ?? false;

  return (
    <AuthCard
      title={forced ? 'Choose your password' : 'Change password'}
      subtitle={
        forced
          ? `Hi ${me?.displayName ?? ''}, replace the temporary password you were given.`
          : 'Other devices will be logged out.'
      }
    >
      <form onSubmit={submit} className="space-y-4">
        {/* Lets password managers save the new password under the right username. */}
        <input type="text" name="username" autoComplete="username" value={me?.username ?? ''} readOnly hidden />
        <Field
          label={forced ? 'Temporary password' : 'Current password'}
          type="password"
          value={current}
          onChange={setCurrent}
          autoComplete="current-password"
          autoFocus
        />
        <Field label="New password" type="password" value={next} onChange={setNext} autoComplete="new-password" />
        <Field label="Confirm new password" type="password" value={confirm} onChange={setConfirm} autoComplete="new-password" />
        <FormError message={error} />
        <SubmitButton busy={busy}>Save password</SubmitButton>
      </form>
      {!forced && (
        <button onClick={() => window.history.back()} className="mt-4 w-full text-center text-xs text-[var(--muted)] hover:text-[var(--text)]">
          Cancel
        </button>
      )}
    </AuthCard>
  );
}
