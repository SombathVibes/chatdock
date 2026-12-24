import type { Permission, UserRole } from '../db/schema.js';

export type Permissions = Record<Permission, boolean>;

/** What a role can do until an owner or admin changes it for one person. Owners can always do everything. */
const DEFAULTS: Record<UserRole, Permissions> = {
  owner: { reply: true, media: true, stickers: true, channels: true, team: true },
  admin: { reply: true, media: true, stickers: true, channels: true, team: true },
  agent: { reply: true, media: true, stickers: true, channels: false, team: false },
};

export const PERMISSIONS = Object.keys(DEFAULTS.owner) as Permission[];

/** `saved` holds only what was changed for this person. */
export function permissionsOf(role: UserRole, saved: Partial<Permissions> | null): Permissions {
  const result = { ...DEFAULTS[role] };
  if (role === 'owner') return result;
  for (const p of PERMISSIONS) if (typeof saved?.[p] === 'boolean') result[p] = saved[p];
  // Managing people needs the admin role: agents would otherwise manage each other.
  if (role === 'agent') result.team = false;
  // Files, voice and stickers are replies too.
  if (!result.reply) result.media = false;
  return result;
}
