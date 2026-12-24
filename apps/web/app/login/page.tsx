'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { AuthCard, Field, FormError, SubmitButton } from '@/components/auth/AuthCard';
import { api } from '@/lib/api';

export default function LoginPage() {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [signup, setSignup] = useState(false);

  useEffect(() => {
    // Already logged in here.
    void api.session().then((me) => me && window.location.replace(me.mustChangePassword ? '/change-password' : '/'));
    api
      .authOptions()
      .then((o) => setSignup(o.signup))
      .catch(() => {});
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const me = await api.login(username, password);
      window.location.replace(me.mustChangePassword ? '/change-password' : '/');
    } catch (err) {
      setError((err as Error).message);
      setPassword('');
      setBusy(false);
    }
  }

  return (
    <AuthCard title="Welcome back" subtitle="Log in to your team inbox">
      <form onSubmit={submit} className="space-y-4">
        <Field label="Username" value={username} onChange={setUsername} autoComplete="username" autoFocus />
        <Field label="Password" type="password" value={password} onChange={setPassword} autoComplete="current-password" />
        <FormError message={error} />
        <SubmitButton busy={busy}>Log in</SubmitButton>
      </form>
      <p className="mt-5 text-center text-xs text-[var(--muted)]">
        {signup ? (
          <>
            New here?{' '}
            <Link href="/signup" className="font-medium text-[var(--accent)] hover:underline">
              Create a team
            </Link>
            . Joining a team? Ask its owner for an invite link.
          </>
        ) : (
          'No account? Ask the owner of your team for an invite link.'
        )}
      </p>
    </AuthCard>
  );
}
