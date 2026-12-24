'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { AuthCard, Field, FormError, SubmitButton } from '@/components/auth/AuthCard';
import { EMPTY_ACCOUNT, NewAccountFields } from '@/components/auth/NewAccountFields';
import { api } from '@/lib/api';

export default function SignupPage() {
  const [open, setOpen] = useState<boolean | null>(null);
  const [teamName, setTeamName] = useState('');
  const [account, setAccount] = useState(EMPTY_ACCOUNT);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api
      .authOptions()
      .then((o) => setOpen(o.signup))
      .catch(() => setOpen(true));
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.signup({ teamName, ...account });
      window.location.replace('/');
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <AuthCard title="Create your team" subtitle="Your own private inbox for Telegram and Facebook">
      {open === false ? (
        <p className="text-center text-sm">
          New teams can&apos;t be created here. Ask the owner of your team for an invite link.
        </p>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <Field label="Team or shop name" value={teamName} onChange={setTeamName} autoComplete="organization" autoFocus />
          <NewAccountFields value={account} onChange={setAccount} />
          <FormError message={error} />
          <SubmitButton busy={busy || open === null}>Create team</SubmitButton>
        </form>
      )}
      <p className="mt-5 text-center text-xs text-[var(--muted)]">
        <Link href="/login" className="font-medium text-[var(--accent)] hover:underline">
          Log in
        </Link>{' '}
        ·{' '}
        <Link href="/privacy" className="hover:underline">
          Privacy
        </Link>
      </p>
    </AuthCard>
  );
}
