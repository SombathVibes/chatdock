'use client';

import { Field } from './AuthCard';

export interface NewAccount {
  displayName: string;
  username: string;
  password: string;
}

export const EMPTY_ACCOUNT: NewAccount = { displayName: '', username: '', password: '' };

/** Name, username and password: the same for a new team and an invited person. */
export function NewAccountFields({ value, onChange }: { value: NewAccount; onChange: (v: NewAccount) => void }) {
  return (
    <>
      <Field
        label="Your name"
        value={value.displayName}
        onChange={(displayName) => onChange({ ...value, displayName })}
        autoComplete="name"
      />
      <Field
        label="Username"
        value={value.username}
        onChange={(username) => onChange({ ...value, username: username.toLowerCase() })}
        autoComplete="username"
        hint="You log in with this. Letters, numbers, dot or underscore."
      />
      <Field
        label="Password"
        type="password"
        value={value.password}
        onChange={(password) => onChange({ ...value, password })}
        autoComplete="new-password"
      />
    </>
  );
}
