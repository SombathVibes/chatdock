'use client';

import { useEffect, useState } from 'react';
import { AuthCard, Field, FormError, SubmitButton } from '@/components/auth/AuthCard';
import { EMPTY_ACCOUNT, NewAccountFields } from '@/components/auth/NewAccountFields';
import { api, type Me } from '@/lib/api';

/** joined: the account logged in here · login: another existing account · new: make an account. */
type Way = 'joined' | 'login' | 'new';

/** Opened from an invite link: /invite#<secret>. */
export default function InvitePage() {
  const [token, setToken] = useState('');
  const [teamName, setTeamName] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [way, setWay] = useState<Way>('new');
  const [account, setAccount] = useState(EMPTY_ACCOUNT);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const secret = window.location.hash.slice(1);
    setToken(secret);
    // Wait for both, so the form does not change while someone is typing.
    void Promise.all([api.checkInvite(secret), api.session()])
      .then(([invite, user]) => {
        if (user && !user.mustChangePassword) {
          setMe(user);
          setWay('joined');
        }
        setTeamName(invite.teamName);
      })
      .catch((e: Error) => setProblem(e.message));
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (way === 'joined') await api.joinTeam(token);
      else if (way === 'login') await api.joinWithLogin({ token, username: account.username, password: account.password });
      else await api.acceptInvite({ token, ...account });
      window.location.replace('/');
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  function choose(next: Way) {
    setWay(next);
    setError(null);
    setAccount(EMPTY_ACCOUNT);
  }

  const other = 'font-medium text-[var(--accent)] hover:underline';

  return (
    <AuthCard
      title={problem ? 'This link does not work' : teamName ? `Join ${teamName}` : 'Opening your invite…'}
      subtitle={
        problem || !teamName
          ? 'ChatDock'
          : way === 'joined'
            ? 'You keep your other teams and can switch any time'
            : way === 'login'
              ? 'Log in with the account you already have'
              : 'Choose a username and password'
      }
    >
      {problem ? (
        <p className="text-center text-sm">{problem}</p>
      ) : !teamName ? (
        <div className="skeleton h-24 rounded-xl" />
      ) : (
        <form onSubmit={submit} className="space-y-4">
          {way === 'joined' && (
            <p className="text-center text-sm">
              You are logged in as <b>{me?.displayName}</b> (@{me?.username}).
            </p>
          )}
          {way === 'login' && (
            <>
              <Field
                label="Username"
                value={account.username}
                onChange={(username) => setAccount({ ...account, username })}
                autoComplete="username"
                autoFocus
              />
              <Field
                label="Password"
                type="password"
                value={account.password}
                onChange={(password) => setAccount({ ...account, password })}
                autoComplete="current-password"
              />
            </>
          )}
          {way === 'new' && <NewAccountFields value={account} onChange={setAccount} />}
          <FormError message={error} />
          <SubmitButton busy={busy}>{way === 'joined' ? `Join as ${me?.displayName}` : 'Join team'}</SubmitButton>
        </form>
      )}
      {teamName && !problem && (
        <p className="mt-5 flex flex-wrap justify-center gap-x-4 gap-y-1 text-xs">
          {way !== 'new' && (
            <button type="button" onClick={() => choose('new')} className={other}>
              Make a new account
            </button>
          )}
          {way !== 'login' && (
            <button type="button" onClick={() => choose('login')} className={other}>
              {me ? 'Use another account' : 'I already have an account'}
            </button>
          )}
        </p>
      )}
    </AuthCard>
  );
}
