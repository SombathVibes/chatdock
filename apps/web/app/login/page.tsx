'use client';

import { useState } from 'react';
import { AuthCard, Field, FormError, SubmitButton } from '@/components/auth/AuthCard';
import { api } from '@/lib/api';

export default function LoginPage() {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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
      <p className="mt-5 text-center text-xs text-[var(--muted)]">No account? Ask the owner of this inbox to add you.</p>
    </AuthCard>
  );
}
