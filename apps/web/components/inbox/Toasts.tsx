'use client';

import { AlertCircle, X } from 'lucide-react';

export interface Toast {
  id: number;
  message: string;
}

export function Toasts({ toasts, onDismiss }: { toasts: Toast[]; onDismiss: (id: number) => void }) {
  return (
    <div className="pointer-events-none fixed right-5 bottom-5 z-50 flex w-[360px] flex-col gap-2">
      {toasts.map((t) => (
        <div
          key={t.id}
          role="alert"
          className="pointer-events-auto flex animate-in items-start gap-3 rounded-xl bg-[var(--surface)] p-3.5 text-sm shadow-xl ring-1 ring-[var(--border)]"
        >
          <AlertCircle className="mt-0.5 size-4 shrink-0 text-rose-500" />
          <p className="flex-1">{t.message}</p>
          <button onClick={() => onDismiss(t.id)} aria-label="Dismiss" className="text-[var(--muted)] hover:text-[var(--text)]">
            <X className="size-4" />
          </button>
        </div>
      ))}
    </div>
  );
}
