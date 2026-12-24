// The browser only talks to this web app; next.config.ts forwards /api and /socket.io
// to the API. One origin means the login cookie just works and CORS stays closed.

export type ChannelType = 'telegram' | 'facebook';
export type Role = 'owner' | 'admin' | 'agent';
/** Features an owner or admin can switch on or off for one person. */
export type Permission = 'reply' | 'media' | 'stickers' | 'channels' | 'team';

export interface Channel {
  id: string;
  type: ChannelType;
  name: string;
  externalId: string;
  /** A personal Telegram account rather than the bot itself. */
  business: boolean;
  /** false = disconnected; only its old chats are left. */
  active: boolean;
}

export interface FacebookStatus {
  /** The "Connect Facebook Pages" button can be used. */
  loginReady: boolean;
  pages: { id: string; name: string }[];
}

export interface Conversation {
  id: string;
  type: 'private' | 'group';
  title: string;
  externalId: string;
  lastMessageAt: string | null;
  lastMessagePreview: string | null;
  unreadCount: number;
  /** The person's photo in a private chat, when we have one. */
  avatarRef: string | null;
  channel: { id: string; type: ChannelType; name: string; business: boolean };
}

export interface Message {
  id: string;
  conversationId: string;
  direction: 'in' | 'out';
  type: 'text' | 'photo' | 'sticker' | 'file' | 'voice' | 'video' | 'system' | 'location' | 'other';
  text: string | null;
  mediaRef: string | null;
  /** Locations and venues: coordinates and place name. */
  meta?: {
    latitude?: number;
    longitude?: number;
    title?: string;
    address?: string;
    live?: boolean;
    stickerFormat?: 'static' | 'video' | 'animated';
    stickerSet?: string;
    fileName?: string;
    fileSize?: number;
  } | null;
  sentAt: string;
  sender: { name: string; username: string | null } | null;
  /** For replies sent from the inbox: the team member who sent it. */
  sentBy?: { id: string; displayName: string } | null;
  /** Client-only: optimistic message still being sent, or failed. */
  status?: 'sending' | 'failed';
  /** Local recording shown while a voice message is still uploading. */
  localUrl?: string;
}

export interface ChannelItem {
  /** business: a personal Telegram account connected to the bot. */
  kind: 'facebook' | 'telegram' | 'business';
  /** Facebook and personal accounts: the channel id. Telegram groups: the conversation id. */
  id: string;
  externalId: string;
  name: string;
  chats: number;
  unread: number;
  lastMessageAt: string | null;
  removable: boolean;
  /** Personal accounts: something the owner must fix in Telegram. */
  problem?: 'disconnected' | 'read-only';
}

export interface ChannelsOverview {
  telegram: { connected: boolean; username: string | null; businessMode: boolean };
  /** Personal accounts waiting for approval. */
  requests: { id: string; name: string; username: string | null }[];
  facebook: { loginReady: boolean };
  items: ChannelItem[];
}

export interface Me {
  id: string;
  username: string;
  displayName: string;
  role: Role;
  permissions: Record<Permission, boolean>;
  mustChangePassword: boolean;
  teamName: string;
}

/** The teams this person can switch between. */
export interface MyTeams {
  /** Id of the open team. */
  current: string;
  canCreate: boolean;
  teams: { id: string; name: string; role: Role; unread: number }[];
}

export interface Invite {
  id: string;
  role: Role;
  expiresAt: string;
  createdBy: string;
}

/** Pages people use before they have an account. */
const OPEN_PAGES = ['/login', '/signup', '/invite'];

export interface TeamMember extends Me {
  disabledAt: string | null;
  lastLoginAt: string | null;
  createdAt: string;
}

export const PAGE_SIZE = 50;

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
  }
}

/** Send the browser to the right auth page when the API says so. */
function redirectForAuth(err: ApiError) {
  if (typeof window === 'undefined') return;
  const path = window.location.pathname;
  if (err.status === 401 && !OPEN_PAGES.includes(path)) window.location.replace('/login');
  if (err.code === 'PASSWORD_CHANGE_REQUIRED' && path !== '/change-password') {
    window.location.replace('/change-password');
  }
}

async function request<T>(path: string, init?: RequestInit & { noRedirect?: boolean }): Promise<T> {
  const res = await fetch(`/api${path}`, {
    ...init,
    // Fastify rejects an empty body labelled as JSON, so only set it when sending one.
    headers: { ...(init?.body ? { 'Content-Type': 'application/json' } : {}), ...init?.headers },
  });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    const message = Array.isArray(body?.message) ? body.message.join(', ') : body?.message;
    const err = new ApiError(message ?? `Request failed (${res.status})`, res.status, body?.code);
    if (!init?.noRedirect) redirectForAuth(err);
    throw err;
  }
  return res.status === 204 ? (undefined as T) : res.json();
}

const post = (body?: unknown): RequestInit => ({
  method: 'POST',
  body: body === undefined ? undefined : JSON.stringify(body),
});

/** Vercel refuses requests over 4.5 MB; bigger files go through Cloudflare when ChatDock runs there. */
const DIRECT_UPLOAD_MAX = 4 * 1024 * 1024;

/** Upload to the file store and return its id, or null when the API takes big files itself. */
async function uploadFirst(file: File) {
  const { upload, maxSize } = await request<{ upload: { id: string; url: string } | null; maxSize: number | null }>('/uploads', {
    method: 'POST',
  });
  if (!upload) return null;
  if (maxSize && file.size > maxSize) {
    throw new ApiError(`This file is too big. The limit is ${Math.floor(maxSize / 1024 / 1024)} MB.`, 413);
  }
  const res = await fetch(upload.url, { method: 'PUT', body: file }).catch(() => null);
  if (!res?.ok) throw new ApiError('The file could not be uploaded. Please try again.', res?.status ?? 0);
  return upload.id;
}

export interface StickerItem {
  fileId: string;
  thumbId: string | null;
  emoji: string | null;
  format: 'static' | 'video' | 'animated';
}
export interface StickerSetData {
  name: string;
  title: string;
  stickers: StickerItem[];
}
export interface DiscoverSet {
  name: string;
  title: string;
  count: number;
  preview: StickerItem[];
  added: boolean;
}
export interface StickerPickerData {
  recent: StickerItem[];
  sets: StickerSetData[];
}

export interface LinkPreviewData {
  url: string;
  title: string | null;
  description: string | null;
  image: string | null;
  siteName: string | null;
  favicon: string | null;
}

export const api = {
  linkPreview: (url: string) =>
    request<{ preview: LinkPreviewData | null }>(`/link-preview?url=${encodeURIComponent(url)}`).then((r) => r.preview),
  // Inbox
  channels: () => request<Channel[]>('/channels'),
  /** Admins only. */
  facebookStatus: () => request<FacebookStatus>('/channels/facebook/status'),
  disconnectFacebookPage: (pageId: string) =>
    request<void>(`/channels/facebook/pages/${encodeURIComponent(pageId)}`, { method: 'DELETE' }),
  /** Admins only: every connected Facebook Page and Telegram group. */
  channelsOverview: () => request<ChannelsOverview>('/channels/overview'),
  connectTelegramBot: (token: string) =>
    request<{ username: string; privacyMode: boolean }>('/channels/telegram/bot', post({ token })),
  disconnectTelegramBot: () => request<void>('/channels/telegram/bot', { method: 'DELETE' }),
  approveTelegramAccount: (channelId: string) => request<void>(`/channels/telegram/accounts/${channelId}/approve`, post()),
  removeTelegramAccount: (channelId: string) => request<void>(`/channels/telegram/accounts/${channelId}`, { method: 'DELETE' }),
  leaveTelegramGroup: (conversationId: string) =>
    request<void>(`/channels/telegram/groups/${conversationId}`, { method: 'DELETE' }),
  conversations: () => request<Conversation[]>('/conversations'),
  messages: (id: string, before?: string) =>
    request<Message[]>(`/conversations/${id}/messages?limit=${PAGE_SIZE}${before ? `&before=${before}` : ''}`),
  markRead: (id: string) => request<void>(`/conversations/${id}/read`, post()),
  send: (id: string, text: string) => request<Message>(`/conversations/${id}/messages`, post({ text })),
  sendSticker: (id: string, fileId: string) => request<Message>(`/conversations/${id}/sticker`, post({ fileId })),
  sendMedia: async (id: string, file: File, caption?: string) => {
    const path = `/conversations/${id}/media?name=${encodeURIComponent(file.name)}&type=${encodeURIComponent(file.type)}${
      caption ? `&caption=${encodeURIComponent(caption)}` : ''
    }`;
    const upload = file.size > DIRECT_UPLOAD_MAX ? await uploadFirst(file) : null;
    if (upload) return request<Message>(`${path}&upload=${upload}`, { method: 'POST' });
    return request<Message>(path, { method: 'POST', body: file, headers: { 'Content-Type': 'application/octet-stream' } });
  },
  /** Where to connect for live updates (null = Socket.IO on this server). */
  live: () => request<{ url: string | null }>('/live'),
  stickers: () => request<StickerPickerData>('/stickers'),
  stickerSet: (name: string) => request<StickerSetData & { added: boolean }>(`/stickers/sets/${encodeURIComponent(name)}`),
  discoverStickers: () => request<DiscoverSet[]>('/stickers/discover'),
  addStickerSet: (link: string) => request<StickerSetData>('/stickers/sets', post({ link })),
  removeStickerSet: (name: string) => request<void>(`/stickers/sets/${encodeURIComponent(name)}`, { method: 'DELETE' }),
  sendVoice: (id: string, audio: Blob, duration: number) =>
    request<Message>(`/conversations/${id}/voice?duration=${duration}`, {
      method: 'POST',
      body: audio,
      headers: { 'Content-Type': audio.type || 'audio/webm' },
    }),

  // Auth
  login: (username: string, password: string) =>
    request<Me>('/auth/login', { ...post({ username, password }), noRedirect: true }),
  /** What the login page may offer. */
  authOptions: () => request<{ signup: boolean }>('/auth/options', { noRedirect: true }),
  signup: (input: { teamName: string; username: string; displayName: string; password: string }) =>
    request<Me>('/auth/signup', { ...post(input), noRedirect: true }),
  checkInvite: (token: string) =>
    request<{ teamName: string; role: Role }>('/auth/invite/check', { ...post({ token }), noRedirect: true }),
  acceptInvite: (input: { token: string; username: string; displayName: string; password: string }) =>
    request<Me>('/auth/invite/accept', { ...post(input), noRedirect: true }),
  joinWithLogin: (input: { token: string; username: string; password: string }) =>
    request<Me>('/auth/invite/login', { ...post(input), noRedirect: true }),
  /** Join with the account that is logged in here. */
  joinTeam: (token: string) => request<Me>('/auth/invite/join', { ...post({ token }), noRedirect: true }),
  /** Who is logged in, or null. Never sends anyone to the login page. */
  session: () => request<Me>('/auth/me', { noRedirect: true }).catch(() => null),
  logout: () => request<void>('/auth/logout', { ...post(), noRedirect: true }),
  me: () => request<Me>('/auth/me'),
  changePassword: (currentPassword: string, newPassword: string) =>
    request<void>('/auth/password', post({ currentPassword, newPassword })),

  // The person's own teams. Each change opens another team: load the page again after it.
  teams: () => request<MyTeams>('/teams'),
  createTeam: (name: string) => request<Me>('/teams', post({ name })),
  openTeam: (id: string) => request<Me>(`/teams/${id}/open`, post()),
  leaveTeam: () => request<Me>('/teams/leave', post()),

  // Team
  users: () => request<TeamMember[]>('/users'),
  invites: () => request<Invite[]>('/invites'),
  createInvite: (role: Role) => request<{ token: string; role: Role; expiresAt: string }>('/invites', post({ role })),
  cancelInvite: (id: string) => request<void>(`/invites/${id}`, { method: 'DELETE' }),
  updateUser: (
    id: string,
    patch: { displayName?: string; role?: Role; disabled?: boolean; permissions?: Partial<Record<Permission, boolean>> },
  ) => request<Me>(`/users/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  resetPassword: (id: string) => request<{ temporaryPassword: string }>(`/users/${id}/reset-password`, post()),
};

export function mediaUrl(message: Message) {
  return message.localUrl ?? refUrl(message.mediaRef);
}

/** Address of a saved file. */
export function refUrl(ref: string | null | undefined) {
  if (!ref) return null;
  // "local:<id>" = a copy kept on our server (Facebook media); anything else is a Telegram file_id.
  if (ref.startsWith('local:')) return `/api/media/local/${ref.slice(6)}`;
  return `/api/media/telegram/${ref}`;
}
