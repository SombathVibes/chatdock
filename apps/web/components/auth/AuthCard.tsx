import { AlertCircle, Eye, EyeOff } from 'lucide-react';
import { useState } from 'react';

/** Centered card used by the login and change-password pages. */
export function AuthCard({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: React.ReactNode;
}) {
  return (
    <main className="relative flex min-h-screen items-center justify-center overflow-hidden bg-[var(--bg)] p-6">
      {/* Soft brand glow behind the card. */}
      <div className="pointer-events-none absolute top-[-20%] left-1/2 h-[520px] w-[820px] -translate-x-1/2 rounded-full bg-gradient-to-br from-[var(--accent)] to-[var(--accent-2)] opacity-[0.14] blur-3xl" />
      <div className="chat-pattern pointer-events-none absolute inset-0 opacity-60 [mask-image:radial-gradient(ellipse_at_center,black_20%,transparent_70%)]" />

      <div className="relative w-full max-w-[380px] animate-in">
        <div className="mb-7 flex flex-col items-center text-center">
          <div className="flex size-12 items-center justify-center rounded-2xl bg-gradient-to-br from-[var(--accent)] to-[var(--accent-2)] text-base font-bold tracking-tight text-white shadow-lg shadow-violet-500/30">
            DL
          </div>
          <h1 className="mt-5 text-2xl font-semibold tracking-tight">{title}</h1>
          <p className="mt-1.5 text-sm text-[var(--muted)]">{subtitle}</p>
        </div>
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-xl shadow-black/[0.04]">
          {children}
        </div>
      </div>
    </main>
  );
}

export function Field({
  label,
  type = 'text',
  value,
  onChange,
  autoComplete,
  autoFocus,
  hint,
}: {
  label: string;
  type?: 'text' | 'password';
  value: string;
  onChange: (v: string) => void;
  autoComplete?: string;
  autoFocus?: boolean;
  hint?: string;
}) {
  const [show, setShow] = useState(false);
  const isPassword = type === 'password';
  return (
    <label className="block">
      <span className="mb-1.5 block text-[13px] font-medium">{label}</span>
      <span className="flex items-center rounded-xl border border-[var(--border)] bg-[var(--surface-2)] transition focus-within:border-[var(--accent)] focus-within:ring-4 focus-within:ring-[var(--accent-soft)]">
        <input
          type={isPassword && !show ? 'password' : 'text'}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoComplete={autoComplete}
          autoFocus={autoFocus}
          autoCapitalize="none"
          spellCheck={false}
          required
          className="w-full bg-transparent px-3.5 py-2.5 text-[14.5px] outline-none"
        />
        {isPassword && (
          <button
            type="button"
            onClick={() => setShow((s) => !s)}
            aria-label={show ? 'Hide password' : 'Show password'}
            className="px-3 text-[var(--muted)] hover:text-[var(--text)]"
          >
            {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
          </button>
        )}
      </span>
      {hint && <span className="mt-1.5 block text-xs text-[var(--muted)]">{hint}</span>}
    </label>
  );
}

export function FormError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <div role="alert" className="flex animate-in items-start gap-2 rounded-xl bg-rose-500/10 px-3 py-2.5 text-[13px] text-rose-600 dark:text-rose-400">
      <AlertCircle className="mt-0.5 size-4 shrink-0" />
      {message}
    </div>
  );
}

export function SubmitButton({ busy, children }: { busy: boolean; children: React.ReactNode }) {
  return (
    <button
      type="submit"
      disabled={busy}
      className="w-full rounded-xl bg-gradient-to-br from-[var(--accent)] to-[var(--accent-2)] py-2.5 text-sm font-semibold text-white shadow-md shadow-violet-500/25 transition hover:brightness-110 disabled:opacity-60"
    >
      {busy ? 'Please wait…' : children}
    </button>
  );
}
